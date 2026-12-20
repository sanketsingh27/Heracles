import { outreachApproval } from '../shared/job-outreach';
import { outreachTimes } from '../shared/job-outreach-time';
import type { IntegrationEnv } from './env';
import { authorizeOutreachSender, outreachSender, sendOutreachMessage } from './gmail';
import { currentOutreachFit, outreachFitGuard } from './job-fit';

type ScheduledRow = {
  listing_id: string;
  revision: number;
  recipient: string;
  subject: string;
  body: string;
  approval_json: string | null;
  send_at: number;
  fit_resume_id: string;
  fit_input_digest: string;
};

const windowMs = 15 * 60_000;
const leaseMs = 5 * 60_000;
const reviewReason = 'The send outcome is unknown. Check Gmail Sent before taking any action.';

export async function dispatchJobOutreach(env: IntegrationEnv, now?: number): Promise<void> {
  if (env.JOB_OUTREACH_DISPATCH_ENABLED !== '1') return;
  const clock = () => now ?? Date.now();
  const db = env.DB;
  await db.prepare(`UPDATE job_outreach SET status = 'needs_review', reason = ?
    WHERE status = 'sending' AND (claim_at IS NULL OR claim_at <= ?)`)
    .bind(reviewReason, clock() - leaseMs).run();
  const due = await db.prepare(`SELECT listing_id, revision, recipient, subject, body, approval_json, send_at,
    fit_resume_id, fit_input_digest FROM job_outreach WHERE status = 'scheduled' AND send_at <= ? ORDER BY send_at`)
    .bind(clock()).all<ScheduledRow>();

  for (const row of due.results) {
    const block = async (reason: string) => {
      await db.prepare(`UPDATE job_outreach SET status = 'blocked', reason = ?
        WHERE listing_id = ? AND status = 'scheduled' AND revision = ? AND approval_json IS ? AND send_at = ?`)
        .bind(reason, row.listing_id, row.revision, row.approval_json, row.send_at).run();
    };
    let value: unknown;
    try { value = JSON.parse(row.approval_json ?? 'null'); } catch { value = null; }
    const parsed = outreachApproval.safeParse(value);
    if (!parsed.success || parsed.data.revision !== row.revision || parsed.data.recipient !== row.recipient ||
      parsed.data.subject !== row.subject || parsed.data.body !== row.body || !parsed.data.subject.trim() || !parsed.data.body.trim() ||
      parsed.data.schedule.sendAt !== row.send_at || !outreachTimes(parsed.data.schedule).some(candidate =>
        candidate.sendAt === row.send_at && candidate.offsetMinutes === parsed.data.schedule.offsetMinutes)) {
      await block('The saved approval is invalid or no longer matches the draft. Review and approve again.');
      continue;
    }
    const approval = parsed.data;
    if (clock() - row.send_at > windowMs) {
      await block('The approved send time is more than 15 minutes overdue. Review and approve a new time.');
      continue;
    }
    const sender = outreachSender(env);
    if (!sender || sender.toLowerCase() !== approval.sender.toLowerCase()) {
      await block('The approved sender has changed. Reconnect the send-only account and approve again.');
      continue;
    }
    let token: string;
    try {
      token = await authorizeOutreachSender(env, approval.sender);
    } catch {
      await block('Reconnect the Gmail send-only account, then review and approve the message again.');
      continue;
    }
    const fit = await currentOutreachFit(db, row.listing_id);
    if (!fit || fit.resumeId !== row.fit_resume_id || fit.inputDigest !== row.fit_input_digest) {
      await block('The listing or strong-fit decision is no longer current. Review the job before approving again.');
      continue;
    }
    const claimAt = clock();
    if (claimAt < row.send_at) continue;
    if (claimAt - row.send_at > windowMs) {
      await block('The approved send time is more than 15 minutes overdue. Review and approve a new time.');
      continue;
    }
    const guard = outreachFitGuard(fit);
    const claim = await db.prepare(`UPDATE job_outreach SET status = 'sending', claim_at = ?, reason = NULL
      WHERE listing_id = ? AND status = 'scheduled' AND revision = ? AND approval_json = ? AND send_at = ?
        AND recipient = ? AND subject = ? AND body = ? AND fit_resume_id = ? AND fit_input_digest = ? AND ${guard.sql}`)
      .bind(claimAt, row.listing_id, row.revision, row.approval_json, row.send_at, row.recipient, row.subject, row.body,
        row.fit_resume_id, row.fit_input_digest, ...guard.bindings).run();
    if (claim.meta.changes !== 1) continue;
    const result = await sendOutreachMessage(token, approval);
    if (result.kind === 'sent') {
      await db.prepare(`UPDATE job_outreach SET status = 'sent', sent_at = ?, gmail_id = ?, reason = NULL
        WHERE listing_id = ? AND status = 'sending' AND revision = ? AND claim_at = ?`)
        .bind(clock(), result.messageId, row.listing_id, row.revision, claimAt).run();
    } else {
      await db.prepare(`UPDATE job_outreach SET status = ?, reason = ?
        WHERE listing_id = ? AND status = 'sending' AND revision = ? AND claim_at = ?`)
        .bind(result.kind, result.reason, row.listing_id, row.revision, claimAt).run();
    }
  }
}
