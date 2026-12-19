import { z } from 'zod';
import { fitInput, fitJudgments } from '../shared/job-fit';
import type { JobListing } from '../shared/job-listings';
import type { IntegrationEnv } from './env';
import { ApiError, json, readBody, requireSetting } from './http';
import { savedJobListings } from './job-listings';

const queueLifetimeMs = 15 * 60 * 1000;
const runLifetimeMs = 9 * 60 * 1000;
const failureMessages = {
  'runner-setup': 'The Codex runner could not prepare this ranking. Check the runner setup, then try again.',
  'codex-exit': 'Codex stopped before returning a ranking. Check the runner logs, then try again.',
  'managed-preferences': 'Codex could not load macOS managed preferences. Run the Codex runner from a logged-in Terminal session, then try again.',
  'invalid-output': 'GPT returned an incomplete or invalid ranking. Try ranking these jobs again.',
  'timeout': 'Codex took too long to rank these jobs. Try ranking again.',
};
const completion = z.discriminatedUnion('outcome', [
  z.strictObject({ id: z.uuid(), leaseToken: z.uuid(), outcome: z.literal('success'), result: z.strictObject({ judgments: fitJudgments }) }),
  z.strictObject({
    id: z.uuid(), leaseToken: z.uuid(), outcome: z.literal('failure'),
    error: z.custom<keyof typeof failureMessages>(value => typeof value === 'string' && Object.hasOwn(failureMessages, value)),
  }),
]);

type Snapshot = Pick<JobListing, 'id' | 'title' | 'company' | 'location' | 'description' | 'employmentTypes'>;
type PendingRow = { id: string; resume: string; listings_json: string; lease_token: string };
type RunRow = { id: string; status: 'queued' | 'running' | 'completed' | 'failed'; results_json: string | null; error: string | null };

async function expireRuns(db: D1Database) {
  await db.prepare(`UPDATE job_fit_runs SET status = 'failed', resume = NULL, listings_json = NULL,
    lease_token = NULL, error = ? WHERE status IN ('queued', 'running') AND expires_at <= ?`)
    .bind('The ranking expired before it could finish. Check that the Codex runner is running, then try again.', Date.now()).run();
}

export async function startJobFit(request: Request, env: IntegrationEnv): Promise<Response> {
  requireSetting(env.RUNNER_TOKEN, 'RUNNER_TOKEN');
  const parsed = fitInput.safeParse(await readBody(request));
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0].message);
  await expireRuns(env.DB);
  const { resume, listingIds } = parsed.data;
  const listings = new Map((await savedJobListings(env.DB, listingIds)).map(listing => [listing.id, listing]));
  const snapshot: Snapshot[] = [];
  for (const id of listingIds) {
    const listing = listings.get(id);
    if (!listing || listing.status !== 'active') throw new ApiError(409, 'One or more selected jobs are no longer available.');
    snapshot.push({ id, title: listing.title, company: listing.company, location: listing.location,
      description: listing.description?.slice(0, 4000) ?? null, employmentTypes: listing.employmentTypes });
  }
  const id = crypto.randomUUID();
  const now = Date.now();
  await env.DB.prepare(`INSERT INTO job_fit_runs (id, status, resume, listings_json, expires_at, created_at)
    VALUES (?, 'queued', ?, ?, ?, ?)`)
    .bind(id, resume, JSON.stringify(snapshot), now + queueLifetimeMs, now).run();
  return json({ id, status: 'queued' }, 202);
}

export async function readJobFit(id: string, db: D1Database): Promise<Response> {
  await expireRuns(db);
  const row = await db.prepare('SELECT id, status, results_json, error FROM job_fit_runs WHERE id = ?').bind(id).first<RunRow>();
  if (!row) throw new ApiError(404, 'Ranking not found.');
  if (row.status === 'completed') return json({ id: row.id, status: row.status, results: JSON.parse(row.results_json!) });
  if (row.status === 'failed') return json({ id: row.id, status: row.status, error: row.error });
  return json({ id: row.id, status: row.status });
}

export async function claimJobFit(db: D1Database): Promise<Response> {
  await expireRuns(db);
  const now = Date.now();
  const row = await db.prepare(`UPDATE job_fit_runs SET status = 'running', lease_token = ?, expires_at = ?
    WHERE id = (SELECT id FROM job_fit_runs WHERE status = 'queued' AND expires_at > ? ORDER BY created_at, id LIMIT 1)
    RETURNING id, resume, listings_json, lease_token`)
    .bind(crypto.randomUUID(), now + runLifetimeMs, now).first<PendingRow>();
  if (!row) return json({ job: null });
  const listings: Snapshot[] = JSON.parse(row.listings_json);
  return json({ job: { id: row.id, kind: 'fit', leaseToken: row.lease_token, resume: row.resume,
    listings: listings.map(({ id: _id, ...listing }) => listing) } });
}

export async function completeJobFit(request: Request, db: D1Database): Promise<Response> {
  const parsed = completion.safeParse(await readBody(request));
  if (!parsed.success) throw new ApiError(400, 'Invalid ranking result.');
  await expireRuns(db);
  const data = parsed.data;
  let results: string | null = null;
  if (data.outcome === 'success') {
    const snapshot = await db.prepare(`SELECT listings_json FROM job_fit_runs
      WHERE id = ? AND status = 'running' AND lease_token = ? AND expires_at > ?`)
      .bind(data.id, data.leaseToken, Date.now()).first<string>('listings_json');
    if (!snapshot) throw new ApiError(409, 'Ranking is no longer active.');
    const listings: Snapshot[] = JSON.parse(snapshot);
    const judgments = data.result.judgments.sort((a, b) => a.index - b.index);
    if (judgments.length !== listings.length || judgments.some((judgment, index) => judgment.index !== index)) {
      throw new ApiError(400, 'Invalid ranking result.');
    }
    results = JSON.stringify(judgments.map(({ index, decision, reason }) => ({ listingId: listings[index].id, decision, reason })));
  }
  const updated = await db.prepare(`UPDATE job_fit_runs SET status = ?, results_json = ?, error = ?,
    resume = NULL, listings_json = NULL, lease_token = NULL
    WHERE id = ? AND status = 'running' AND lease_token = ? AND expires_at > ? RETURNING id`)
    .bind(data.outcome === 'success' ? 'completed' : 'failed', results,
      data.outcome === 'failure' ? failureMessages[data.error] : null, data.id, data.leaseToken, Date.now()).first<string>('id');
  if (!updated) throw new ApiError(409, 'Ranking is no longer active.');
  return json({ ok: true });
}
