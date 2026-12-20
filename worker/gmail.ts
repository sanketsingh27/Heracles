import { z } from 'zod';
import { outreachAddress, type Approval } from '../shared/job-outreach';
import type { IntegrationEnv } from './env';
import { ApiError, json, providerJson, readBody, requireSetting } from './http';

const address = z.email().max(254).refine(value => !/[\r\n]/.test(value));
const draftInput = z.object({
  subject: z.string().trim().min(1).max(200).refine(value => !/[\r\n\x00-\x1f\x7f]/.test(value)),
  body: z.string().trim().min(1).max(100_000),
  recipient: address,
  artifactId: z.string().regex(/^[0-9a-f]{64}$/).optional(),
}).strict();
const followUpInput = draftInput.pick({ body: true, recipient: true });
const tokenResponse = z.object({ access_token: z.string().min(1) });
const draftResponse = z.object({ id: z.string().min(1), message: z.object({ threadId: z.string().min(1) }) });
const gmailMessage = z.object({
  id: z.string().min(1),
  labelIds: z.array(z.string()).default([]),
  payload: z.object({ headers: z.array(z.object({ name: z.string(), value: z.string() })).default([]) }).optional(),
});
const gmailThread = z.object({ id: z.string().min(1), messages: z.array(gmailMessage).default([]) });
type Message = z.infer<typeof gmailMessage>;
type DraftRow = { draft_id: string; thread_id: string; recipient: string; anchor_message_id: string; draft_message_id: string; kind: 'draft' | 'follow-up' };

function parseProvider<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ApiError(502, 'Gmail returned an invalid response.');
  return parsed.data;
}

async function accessToken(env: IntegrationEnv, kind: 'draft' | 'read') {
  const refresh = kind === 'draft'
    ? requireSetting(env.GMAIL_DRAFT_REFRESH_TOKEN, 'GMAIL_DRAFT_REFRESH_TOKEN')
    : requireSetting(env.GMAIL_READ_REFRESH_TOKEN, 'GMAIL_READ_REFRESH_TOKEN');
  const body = new URLSearchParams({
    client_id: requireSetting(env.GMAIL_CLIENT_ID, 'GMAIL_CLIENT_ID'),
    client_secret: requireSetting(env.GMAIL_CLIENT_SECRET, 'GMAIL_CLIENT_SECRET'),
    refresh_token: refresh,
    grant_type: 'refresh_token',
  });
  return parseProvider(tokenResponse, await providerJson('Google OAuth', 'https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
  })).access_token;
}

function base64(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
const encoded = (text: string) => base64(new TextEncoder().encode(text));
const urlEncoded = (text: string) => encoded(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const header = (message: Message, name: string) => message.payload?.headers.find(h => h.name.toLowerCase() === name.toLowerCase())?.value;

async function readThread(env: IntegrationEnv, id: string) {
  const token = await accessToken(env, 'read');
  const params = new URLSearchParams({ format: 'metadata', fields: 'id,messages(id,labelIds,payload(headers))' });
  for (const name of ['From', 'Date', 'Subject', 'Message-ID']) params.append('metadataHeaders', name);
  const result = parseProvider(gmailThread, await providerJson('Gmail', `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(id)}?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  }));
  if (result.id !== id) throw new ApiError(502, 'Gmail returned an unexpected thread.');
  return result;
}

function summary(thread: z.infer<typeof gmailThread>) {
  const bounded = (value: string | undefined, max: number) => value?.slice(0, max) ?? null;
  return { id: thread.id, messages: thread.messages.slice(-100).map(message => ({
    id: message.id,
    sent: message.labelIds.includes('SENT'),
    from: bounded(header(message, 'From'), 512),
    date: bounded(header(message, 'Date'), 128),
    subject: bounded(header(message, 'Subject'), 512),
  })) };
}

async function attachment(env: IntegrationEnv, companyId: string, id: string) {
  const approved = await env.DB.prepare('SELECT id FROM artifact_revisions WHERE id = ? AND company_id = ? AND approved_at IS NOT NULL').bind(id, companyId).first();
  if (!approved) throw new ApiError(404, 'Approved artifact not found.');
  const object = await env.ARTIFACTS.get(id);
  if (!object) throw new ApiError(404, 'Artifact file not found.');
  if (object.size > 2 * 1024 * 1024) throw new ApiError(413, 'PDF attachment exceeds 2 MiB.');
  return new Uint8Array(await object.arrayBuffer());
}

function mime(options: { from: string; to: string; subject: string; body: string; messageId: string; replyTo?: string; pdf?: Uint8Array }) {
  const { from, to, subject, body, messageId, replyTo, pdf } = options;
  const words = Array.from(subject).reduce<string[]>((parts, char, index) => {
    if (index % 10 === 0) parts.push(char);
    else parts[parts.length - 1] += char;
    return parts;
  }, []).map(part => `=?UTF-8?B?${encoded(part)}?=`).join('\r\n ');
  const headers = [`From: ${from}`, `To: ${to}`, `Subject: ${words}`, `Message-ID: ${messageId}`, 'MIME-Version: 1.0'];
  if (replyTo) headers.push(`In-Reply-To: ${replyTo}`, `References: ${replyTo}`);
  const text = encoded(body).match(/.{1,76}/g)?.join('\r\n') ?? '';
  if (!pdf) return [...headers, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', text].join('\r\n');
  const boundary = `heracles-${crypto.randomUUID()}`;
  return [...headers, `Content-Type: multipart/mixed; boundary="${boundary}"`, '',
    `--${boundary}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', text,
    `--${boundary}`, 'Content-Type: application/pdf; name="artifact.pdf"', 'Content-Disposition: attachment; filename="artifact.pdf"',
    'Content-Transfer-Encoding: base64', '', base64(pdf).match(/.{1,76}/g)?.join('\r\n') ?? '', `--${boundary}--`, ''].join('\r\n');
}

export function outreachSender(env: IntegrationEnv): string | null {
  const configured = env.GMAIL_FROM_EMAIL?.trim();
  if (!configured) return null;
  const parsed = outreachAddress.safeParse(configured);
  return parsed.success ? parsed.data : null;
}

export async function authorizeOutreachSender(env: IntegrationEnv, expectedSender: string): Promise<string> {
  const sender = outreachSender(env);
  if (!sender || sender.toLowerCase() !== expectedSender.toLowerCase()) {
    throw new ApiError(503, 'Configure the approved Gmail sender and reconnect its send-only account before approving again.');
  }
  const sendToken = tokenResponse.extend({ scope: z.literal('https://www.googleapis.com/auth/gmail.send') });
  try {
    const body = new URLSearchParams({
      client_id: requireSetting(env.GMAIL_CLIENT_ID, 'GMAIL_CLIENT_ID'),
      client_secret: requireSetting(env.GMAIL_CLIENT_SECRET, 'GMAIL_CLIENT_SECRET'),
      refresh_token: requireSetting(env.GMAIL_SEND_REFRESH_TOKEN, 'GMAIL_SEND_REFRESH_TOKEN'),
      grant_type: 'refresh_token',
    });
    return parseProvider(sendToken, await providerJson('Google OAuth', 'https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
    })).access_token;
  } catch {
    throw new ApiError(503, 'Reconnect the Gmail send-only account, then review and approve the message again.');
  }
}

export async function sendOutreachMessage(token: string, approval: Approval): Promise<
  { kind: 'sent'; messageId: string } | { kind: 'blocked' | 'needs_review'; reason: string }
> {
  const raw = urlEncoded(mime({
    from: approval.sender, to: approval.recipient, subject: approval.subject, body: approval.body,
    messageId: `<${crypto.randomUUID()}@heracles.local>`,
  }));
  let response: Response;
  try {
    response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw }), redirect: 'error', signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { kind: 'needs_review', reason: 'Gmail may have accepted this message. Check Gmail Sent before taking any action.' };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      return { kind: 'blocked', reason: `Gmail rejected the message (HTTP ${response.status}). Review the issue and approve again.` };
    }
    return { kind: 'needs_review', reason: 'Gmail may have accepted this message. Check Gmail Sent before taking any action.' };
  }
  try {
    const result = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]+$/) }).safeParse(await response.json());
    if (result.success) return { kind: 'sent', messageId: result.data.id };
  } catch {
    // The submission may already have succeeded.
  }
  return { kind: 'needs_review', reason: 'Gmail returned an uncertain response. Check Gmail Sent before taking any action.' };
}

export async function mailboxRoute(request: Request, env: IntegrationEnv, companyId: string, action: 'draft' | 'thread' | 'follow-up'): Promise<Response> {
  if (!((action === 'draft' && (request.method === 'GET' || request.method === 'POST')) ||
    (action === 'thread' && request.method === 'GET') || (action === 'follow-up' && request.method === 'POST'))) {
    throw new ApiError(405, 'Method not allowed.');
  }
  const qualified = await env.DB.prepare("SELECT company_id FROM outreach_cases WHERE company_id = ? AND qualified_at IS NOT NULL AND status != 'skipped'").bind(companyId).first();
  if (!qualified) throw new ApiError(403, 'A qualified, non-skipped case is required.');
  const lookup = env.DB.prepare('SELECT draft_id, thread_id, recipient, anchor_message_id, draft_message_id, kind FROM mailbox_drafts WHERE company_id = ?').bind(companyId);
  if (request.method === 'GET') {
    const row = await lookup.first<DraftRow>();
    if (action === 'draft') return json({ draft: row ? { id: row.draft_id, threadId: row.thread_id } : null });
    return json({ thread: row ? summary(await readThread(env, row.thread_id)) : null });
  }

  const parsed = (action === 'draft' ? draftInput : followUpInput).safeParse(await readBody(request));
  if (!parsed.success) throw new ApiError(422, 'Invalid draft input.');
  const lease = crypto.randomUUID();
  const { meta } = await env.DB.prepare(`
    INSERT INTO mailbox_write_leases (company_id, token, expires_at) VALUES (?, ?, unixepoch() + 120)
    ON CONFLICT(company_id) DO UPDATE SET token = excluded.token, expires_at = excluded.expires_at
    WHERE mailbox_write_leases.expires_at <= unixepoch()
  `).bind(companyId, lease).run();
  if (!meta.changes) throw new ApiError(409, 'A draft update is already running for this case.');
  try {
    return await saveDraft(env, companyId, parsed.data, await lookup.first<DraftRow>());
  } finally {
    await env.DB.prepare('DELETE FROM mailbox_write_leases WHERE company_id = ? AND token = ?').bind(companyId, lease).run();
  }
}

async function saveDraft(env: IntegrationEnv, companyId: string, input: z.infer<typeof draftInput> | z.infer<typeof followUpInput>, row: DraftRow | null) {
  const contact = await env.DB.prepare('SELECT email FROM verified_contacts WHERE company_id = ?').bind(companyId).first<{ email: string }>();
  const recipient = address.safeParse(contact?.email);
  if (!recipient.success) throw new ApiError(409, 'A verified work contact is required.');
  if (recipient.data !== input.recipient) throw new ApiError(409, 'The verified contact changed. Reopen the case and review the recipient.');
  const sender = address.safeParse(requireSetting(env.GMAIL_FROM_EMAIL, 'GMAIL_FROM_EMAIL'));
  if (!sender.success) throw new ApiError(503, 'GMAIL_FROM_EMAIL must be a valid email address.');
  const messageId = `<${crypto.randomUUID()}@heracles.local>`;
  let subject: string;
  let replyTo: string | undefined;
  let pdf: Uint8Array | undefined;
  let existingDraft: string | undefined;
  let anchor: string;
  if ('subject' in input) {
    if (row?.kind === 'follow-up') throw new ApiError(409, 'This case already has a follow-up draft.');
    subject = input.subject;
    anchor = messageId;
    existingDraft = row?.draft_id;
    if (input.artifactId) pdf = await attachment(env, companyId, input.artifactId);
  } else {
    if (!row) throw new ApiError(409, 'No linked draft exists.');
    if (recipient.data !== row.recipient) throw new ApiError(409, 'The verified contact changed after the original draft. Follow up in Gmail with the original recipient.');
    const thread = await readThread(env, row.thread_id);
    if (thread.messages.length > 100) throw new ApiError(409, 'Thread is too large to safely check for replies.');
    const sentIndex = thread.messages.findIndex(message => message.labelIds.includes('SENT') && header(message, 'Message-ID') === row.anchor_message_id);
    if (sentIndex < 0) throw new ApiError(409, 'The original message has not been observed as sent. Reconcile it in Gmail.');
    if (thread.messages.slice(sentIndex + 1).some(message => !message.labelIds.includes('SENT') && !message.labelIds.includes('DRAFT'))) {
      throw new ApiError(409, 'The thread has a reply; no follow-up draft was created.');
    }
    if (row.kind === 'follow-up' && thread.messages.some(message => message.labelIds.includes('SENT') && header(message, 'Message-ID') === row.draft_message_id)) {
      throw new ApiError(409, 'The follow-up has already been sent.');
    }
    const sentSubject = header(thread.messages[sentIndex], 'Subject');
    const validatedSubject = draftInput.shape.subject.safeParse(sentSubject);
    if (!validatedSubject.success) throw new ApiError(409, 'The sent message has no usable subject. Reconcile it in Gmail.');
    subject = validatedSubject.data;
    replyTo = row.anchor_message_id;
    anchor = row.anchor_message_id;
    existingDraft = row.kind === 'follow-up' ? row.draft_id : undefined;
  }
  const token = await accessToken(env, 'draft');
  const raw = urlEncoded(mime({ from: sender.data, to: recipient.data, subject, body: input.body, messageId, replyTo, pdf }));
  const result = parseProvider(draftResponse, await providerJson('Gmail', `https://gmail.googleapis.com/gmail/v1/users/me/drafts${existingDraft ? `/${encodeURIComponent(existingDraft)}` : ''}`, {
    method: existingDraft ? 'PUT' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { raw, ...(replyTo && row ? { threadId: row.thread_id } : {}) } }),
  }).catch(error => {
    if (error instanceof ApiError && error.status === 502) throw new ApiError(502, `${error.message} Check Gmail Drafts before retrying.`);
    throw error;
  }));
  if (replyTo && row && result.message.threadId !== row.thread_id) throw new ApiError(502, 'Gmail did not place the draft in the linked thread.');
  await env.DB.prepare(`INSERT INTO mailbox_drafts (company_id, draft_id, thread_id, recipient, anchor_message_id, draft_message_id, kind)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(company_id) DO UPDATE SET draft_id = excluded.draft_id,
    thread_id = excluded.thread_id, recipient = excluded.recipient, anchor_message_id = excluded.anchor_message_id,
    draft_message_id = excluded.draft_message_id, kind = excluded.kind`)
    .bind(companyId, result.id, result.message.threadId, recipient.data, anchor, messageId, replyTo ? 'follow-up' : 'draft').run();
  return json({ draft: { id: result.id, threadId: result.message.threadId } });
}
