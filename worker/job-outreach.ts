import { z } from 'zod';
import { editOutreachInput, outreachApproval, outreachContactInput, outreachItem, outreachList, outreachRevision, prepareOutreachInput, regenerateOutreachInput, outreachResult, type Approval } from '../shared/job-outreach';
import { outreachTimes } from '../shared/job-outreach-time';
import type { IntegrationEnv } from './env';
import { outreachSender, authorizeOutreachSender } from './gmail';
import { ApiError, json, readBody } from './http';
import { currentOutreachFit, outreachFitGuard, type OutreachFit } from './job-fit';
import { prepareOutreach, type GeneratedOutreach } from './job-outreach-prepare';
import { findOutreachContact } from './monid';

const rowSchema = z.object({
  listing_id: z.string(), job_title: z.string(), company: z.string(), domain: z.string().nullable(), apply_url: z.string().nullable(),
  contact_json: z.string().nullable(), recipient: z.string().nullable(), revision: z.string(), subject: z.string(), body: z.string(), notice: z.string().nullable(),
  status: z.string(), approval_json: z.string().nullable(), send_at: z.number().nullable(), fit_resume_id: z.string(), fit_input_digest: z.string(),
  claim_at: z.number().nullable(), sent_at: z.number().nullable(), gmail_id: z.string().nullable(), confirmed_at: z.number().nullable(), reason: z.string().nullable(),
});
type Row = z.infer<typeof rowSchema>;

function item(value: unknown) {
  const row = rowSchema.parse(value);
  return outreachItem.parse({
    listingId: row.listing_id, jobTitle: row.job_title, company: row.company, domain: row.domain, applyUrl: row.apply_url,
    contact: row.contact_json === null ? null : JSON.parse(row.contact_json), revision: row.revision, subject: row.subject, body: row.body, notice: row.notice,
    status: row.status, approval: row.approval_json === null ? null : JSON.parse(row.approval_json),
    reason: row.reason, sentAt: row.sent_at, gmailId: row.gmail_id, confirmedAt: row.confirmed_at,
  });
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ApiError(400, result.error.issues[0]?.message ?? 'Invalid outreach request.');
  return result.data;
}

async function find(db: D1Database, listingId: string): Promise<Row | null> {
  const row = await db.prepare('SELECT * FROM job_outreach WHERE listing_id = ?').bind(listingId).first();
  return row ? rowSchema.parse(row) : null;
}

function sameApproval(row: Row, approval: Approval) {
  return row.status === 'scheduled' && row.approval_json !== null &&
    JSON.stringify(outreachApproval.parse(JSON.parse(row.approval_json))) === JSON.stringify(approval);
}

const oldNoSkillsNotice = 'No matching skills were found in the saved résumé. You can write and save the draft yourself.';
const noCurrentFit = 'This job no longer has a current strong fit.';

function replaceDraft(db: D1Database, row: Row, fit: OutreachFit, generated: GeneratedOutreach) {
  const guard = outreachFitGuard(fit);
  return db.prepare(`UPDATE job_outreach SET subject = ?, body = ?, notice = ?, revision = ?,
    job_title = ?, apply_url = ?, fit_resume_id = ?, fit_input_digest = ?
    WHERE listing_id = ? AND revision = ? AND status = 'draft' AND ${guard.sql} RETURNING *`)
    .bind(generated.draft.subject, generated.draft.body, generated.notice, crypto.randomUUID(),
      fit.listing.title, fit.listing.applyUrl, fit.resumeId, fit.inputDigest,
      row.listing_id, row.revision, ...guard.bindings).first();
}

async function prepare(request: Request, env: IntegrationEnv) {
  const input = parse(prepareOutreachInput, await readBody(request));
  const existing = await find(env.DB, input.listingId);
  const legacyBlank = existing?.status === 'draft' && existing.subject === '' && existing.body === '' && existing.notice === oldNoSkillsNotice;
  if (existing && !legacyBlank) return json(outreachResult.parse({ outcome: 'ready', item: item(existing) }));
  const fit = await currentOutreachFit(env.DB, input.listingId);
  if (!fit || (existing && (fit.listing.company ?? '') !== existing.company)) {
    return json(outreachResult.parse({ outcome: 'unavailable', message: noCurrentFit }));
  }
  const prepared = await prepareOutreach(env, { fit });
  if (existing) {
    if (prepared.kind === 'unavailable') return json(outreachResult.parse({ outcome: 'unavailable', message: prepared.message }));
    const replaced = await replaceDraft(env.DB, existing, fit, prepared) ?? await find(env.DB, input.listingId);
    if (!replaced || replaced.revision === existing.revision) {
      return json(outreachResult.parse({ outcome: 'unavailable', message: 'The draft or its job fit changed. Open Outreach to review it.' }));
    }
    return json(outreachResult.parse({ outcome: 'ready', item: item(replaced) }));
  }
  const draft = prepared.kind === 'ready'
    ? { ...prepared.draft, notice: prepared.notice }
    : { subject: '', body: '', notice: `${prepared.message} You can write and save the draft yourself.` };
  const guard = outreachFitGuard(fit);
  const inserted = await env.DB.prepare(`INSERT INTO job_outreach
    (listing_id, job_title, company, domain, apply_url, contact_json, recipient, revision, subject, body, notice, status, fit_resume_id, fit_input_digest)
    SELECT ?, ?, ?, NULL, ?, NULL, NULL, ?, ?, ?, ?, 'draft', ?, ? WHERE ${guard.sql}
    ON CONFLICT(listing_id) DO NOTHING RETURNING *`).bind(
      input.listingId, fit.listing.title, fit.listing.company ?? '', fit.listing.applyUrl,
      crypto.randomUUID(), draft.subject, draft.body, draft.notice,
      fit.resumeId, fit.inputDigest, ...guard.bindings,
    ).first();
  const row = inserted ?? await find(env.DB, input.listingId);
  if (!row) return json(outreachResult.parse({ outcome: 'unavailable', message: noCurrentFit }));
  return json(outreachResult.parse({ outcome: 'ready', item: item(row) }));
}

async function regenerate(request: Request, env: IntegrationEnv, listingId: string) {
  const { revision, instructions } = parse(regenerateOutreachInput, await readBody(request));
  const row = await find(env.DB, listingId);
  if (!row) throw new ApiError(404, 'Outreach not found.');
  if (row.revision !== revision || row.status !== 'draft') {
    throw new ApiError(409, 'Only a current, unscheduled draft can be regenerated. Refresh and review it again.');
  }
  const fit = await currentOutreachFit(env.DB, listingId);
  if (!fit || (fit.listing.company ?? '') !== row.company) throw new ApiError(409, noCurrentFit);
  const prepared = await prepareOutreach(env, { fit, regeneration: { instructions } });
  if (prepared.kind === 'unavailable') throw new ApiError(502, prepared.message);
  const updated = await replaceDraft(env.DB, row, fit, prepared);
  if (!updated) throw new ApiError(409, 'The draft or its job fit changed. Refresh and review it again.');
  return json(item(updated));
}

async function contact(request: Request, env: IntegrationEnv, listingId: string) {
  const input = parse(outreachContactInput, await readBody(request));
  const row = await find(env.DB, listingId);
  if (!row) throw new ApiError(404, 'Outreach not found.');
  if (row.revision !== input.revision || row.status !== 'draft' || row.contact_json !== null || row.recipient !== null || row.domain !== null) {
    throw new ApiError(409, 'This draft has changed. Refresh and review it again.');
  }
  const fit = await currentOutreachFit(env.DB, listingId);
  if (!fit || fit.listing.company !== row.company || fit.resumeId !== row.fit_resume_id || fit.inputDigest !== row.fit_input_digest) {
    return json(outreachResult.parse({ outcome: 'unavailable', message: noCurrentFit }));
  }
  if (env.JOB_OUTREACH_LOOKUP_ENABLED !== '1' || !env.MONID_API_KEY?.trim()) {
    return json(outreachResult.parse({ outcome: 'unavailable', message: 'Contact lookup is not enabled.' }));
  }
  if (!row.company.trim()) return json(outreachResult.parse({ outcome: 'unavailable', message: 'This listing has no employer name for contact verification.' }));
  let found;
  try {
    found = await findOutreachContact(env.MONID_API_KEY.trim(), row.company, input.domain, fit.listing.title, fit.listing.location);
  } catch (error) {
    return json(outreachResult.parse({ outcome: 'unavailable', message: error instanceof ApiError ? error.message : 'Contact lookup failed. Try again.' }));
  }
  if (!found) return json(outreachResult.parse({ outcome: 'unavailable', message: 'No verified work contact was found for this employer and domain.' }));
  const guard = outreachFitGuard(fit);
  const updated = await env.DB.prepare(`UPDATE job_outreach SET domain = ?, contact_json = ?, recipient = ?, revision = ?
    WHERE listing_id = ? AND revision = ? AND status = 'draft' AND contact_json IS NULL AND recipient IS NULL AND domain IS NULL
    AND company = ? AND fit_resume_id = ? AND fit_input_digest = ? AND ${guard.sql} RETURNING *`)
    .bind(input.domain, JSON.stringify(found), found.email, crypto.randomUUID(), listingId, input.revision,
      row.company, fit.resumeId, fit.inputDigest, ...guard.bindings).first();
  if (!updated) throw new ApiError(409, 'This draft or its eligibility changed. Review it again.');
  return json(outreachResult.parse({ outcome: 'ready', item: item(updated) }));
}

async function approve(env: IntegrationEnv, row: Row, approval: Approval) {
  if (sameApproval(row, approval)) return json(item(row));
  if (row.revision !== approval.revision || row.status !== 'draft') throw new ApiError(409, 'This draft has changed. Review it again.');
  if (!row.contact_json || !row.recipient || !row.domain) throw new ApiError(409, 'Find a verified recipient before approving.');
  if (approval.subject !== row.subject || approval.body !== row.body || approval.recipient !== row.recipient ||
      !approval.subject.trim() || !approval.body.trim()) throw new ApiError(409, 'Review the saved draft and recipient before approving.');
  const sender = outreachSender(env);
  if (!sender || approval.sender !== sender) throw new ApiError(409, 'The outreach sender has changed or is not configured.');
  const { schedule } = approval;
  if (schedule.sendAt <= Date.now() || !outreachTimes(schedule).some(candidate =>
    candidate.sendAt === schedule.sendAt && candidate.offsetMinutes === schedule.offsetMinutes)) {
    throw new ApiError(400, 'Choose a valid future local time and offset.');
  }
  const fit = await currentOutreachFit(env.DB, row.listing_id);
  if (!fit || fit.resumeId !== row.fit_resume_id || fit.inputDigest !== row.fit_input_digest) {
    throw new ApiError(409, 'Rank this job again, then review and save the draft before approving.');
  }
  try {
    await authorizeOutreachSender(env, sender);
  } catch (error) {
    const current = await find(env.DB, row.listing_id);
    if (current && sameApproval(current, approval)) return json(item(current));
    throw error;
  }
  if (schedule.sendAt <= Date.now()) throw new ApiError(400, 'Choose a future send time.');
  const guard = outreachFitGuard(fit);
  const updated = await env.DB.prepare(`UPDATE job_outreach SET status = 'scheduled', approval_json = ?, send_at = ?, reason = NULL,
    claim_at = NULL, sent_at = NULL, gmail_id = NULL, confirmed_at = NULL
    WHERE listing_id = ? AND revision = ? AND status = 'draft' AND subject = ? AND body = ? AND recipient = ? AND ${guard.sql}
    RETURNING *`).bind(JSON.stringify(approval), schedule.sendAt, row.listing_id, row.revision, row.subject, row.body, row.recipient, ...guard.bindings).first();
  if (updated) return json(item(updated));
  const current = await find(env.DB, row.listing_id);
  if (current && sameApproval(current, approval)) return json(item(current));
  throw new ApiError(409, 'This draft or its eligibility changed. Review it again.');
}

async function mutate(request: Request, env: IntegrationEnv, listingId: string, action: string) {
  const body = await readBody(request);
  const approval = action === 'approve' ? parse(outreachApproval, body) : null;
  const draft = action === 'edit' ? parse(editOutreachInput, body) : null;
  const { revision } = approval ?? draft ?? parse(outreachRevision, body);
  const row = await find(env.DB, listingId);
  if (!row) throw new ApiError(404, 'Outreach not found.');
  if (approval) return approve(env, row, approval);
  if (action === 'cancel' && ['sending', 'sent', 'confirmed', 'needs_review', 'blocked'].includes(row.status)) return json(item(row));
  if (row.revision !== revision) throw new ApiError(409, 'This outreach has changed. Refresh and review it again.');
  let updated: unknown;
  if (draft) {
    const currentFit = await currentOutreachFit(env.DB, listingId);
    const fit = currentFit?.listing.company === row.company ? currentFit : null;
    const guard = fit ? outreachFitGuard(fit) : null;
    const updatedFit = guard ? `, fit_resume_id = ?, fit_input_digest = ?` : '';
    updated = await env.DB.prepare(`UPDATE job_outreach SET subject = ?, body = ?, revision = ?,
      notice = CASE WHEN ? THEN NULL ELSE notice END,
      status = 'draft', approval_json = NULL, send_at = NULL, claim_at = NULL, reason = NULL${updatedFit}
      WHERE listing_id = ? AND revision = ? AND status IN ('draft', 'scheduled', 'cancelled', 'blocked')
      ${guard ? `AND ${guard.sql}` : ''} RETURNING *`)
      .bind(draft.subject, draft.body, crypto.randomUUID(), draft.subject.trim() && draft.body.trim() ? 1 : 0, ...(fit ? [fit.resumeId, fit.inputDigest] : []),
        listingId, revision, ...(guard?.bindings ?? [])).first();
  } else if (action === 'cancel') {
    updated = await env.DB.prepare(`UPDATE job_outreach SET status = 'cancelled', revision = ?,
      approval_json = NULL, send_at = NULL, reason = NULL
      WHERE listing_id = ? AND revision = ? AND status = 'scheduled' RETURNING *`).bind(crypto.randomUUID(), listingId, revision).first();
  } else if (action === 'discard') {
    updated = await env.DB.prepare(`DELETE FROM job_outreach WHERE listing_id = ? AND revision = ? AND status IN ('draft', 'cancelled') RETURNING listing_id`)
      .bind(listingId, revision).first();
    if (updated) return json(null);
  } else if (action === 'confirm-sent') {
    updated = await env.DB.prepare(`UPDATE job_outreach SET status = 'confirmed', confirmed_at = ?, reason = NULL
      WHERE listing_id = ? AND revision = ? AND status = 'needs_review' RETURNING *`).bind(Date.now(), listingId, revision).first();
  } else {
    throw new ApiError(404, 'Route not found.');
  }
  if (updated) return json(item(updated));
  if (action === 'cancel') {
    const current = await find(env.DB, listingId);
    if (current && ['sending', 'sent', 'confirmed', 'needs_review', 'blocked'].includes(current.status)) return json(item(current));
  }
  throw new ApiError(409, 'This outreach changed or cannot be changed in its current state.');
}

export async function outreachRoute(request: Request, env: IntegrationEnv, pathname: string): Promise<Response> {
  if (pathname === '/api/job-outreach') {
    if (request.method === 'GET') {
      const rows = await env.DB.prepare('SELECT * FROM job_outreach ORDER BY CASE WHEN status = \'scheduled\' THEN 0 ELSE 1 END, send_at, listing_id').all();
      return json(outreachList.parse({ sender: outreachSender(env), lookupEnabled: env.JOB_OUTREACH_LOOKUP_ENABLED === '1' && !!env.MONID_API_KEY?.trim(), items: rows.results.map(item) }));
    }
    if (request.method === 'POST') return prepare(request, env);
    throw new ApiError(405, 'Method not allowed.');
  }
  const match = /^\/api\/job-outreach\/([^/]+)\/(edit|approve|cancel|discard|confirm-sent|contact|regenerate)$/.exec(pathname);
  if (!match) throw new ApiError(404, 'Route not found.');
  if (request.method !== 'POST') throw new ApiError(405, 'Method not allowed.');
  let listingId: string;
  try { listingId = decodeURIComponent(match[1]); } catch { throw new ApiError(400, 'Invalid listing ID.'); }
  if (match[2] === 'regenerate') return regenerate(request, env, listingId);
  return match[2] === 'contact' ? contact(request, env, listingId) : mutate(request, env, listingId, match[2]);
}
