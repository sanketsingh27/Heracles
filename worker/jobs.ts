import { z } from 'zod';
import { jobInput, jobList, jobResult, jobSummary } from '../shared/jobs';
import type { IntegrationEnv } from './env';
import { ApiError, json, readBody, requireSetting } from './http';
import { claimJobFit, completeJobFit } from './job-fit';

const completion = z.discriminatedUnion('outcome', [
  z.object({ id: z.uuid(), leaseToken: z.uuid(), outcome: z.literal('success'), result: jobResult }).strict(),
  z.object({ id: z.uuid(), leaseToken: z.uuid(), outcome: z.literal('failure'), error: z.string().trim().min(1).max(1000) }).strict(),
]);
const rowSchema = z.object({ id: z.string(), kind: z.enum(['research', 'artifact']), brief: z.string(), evidence: z.string(), status: z.enum(['queued', 'running', 'completed', 'failed']), result: z.string().nullable(), error: z.string().nullable(), createdAt: z.string(), completedAt: z.string().nullable() });
const columns = 'id, kind, brief, evidence, status, result, error, created_at AS createdAt, completed_at AS completedAt';
function summary(value: unknown) {
  const row = rowSchema.parse(value);
  return jobSummary.parse({ ...row, evidence: JSON.parse(row.evidence), result: row.result === null ? null : JSON.parse(row.result) });
}
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ApiError(400, 'Invalid job request.');
  return result.data;
}

export async function jobRoute(request: Request, env: IntegrationEnv, companyId: string): Promise<Response> {
  if (request.method === 'GET') {
    const rows = await env.DB.prepare(`SELECT ${columns} FROM jobs WHERE company_id = ? ORDER BY created_at DESC, id DESC`).bind(companyId).all();
    return json(jobList.parse(rows.results.map(summary)));
  }
  if (request.method !== 'POST') throw new ApiError(405, 'Method not allowed.');
  const input = parse(jobInput, await readBody(request));
  const id = crypto.randomUUID();
  const row = await env.DB.prepare(`INSERT INTO jobs (id, company_id, kind, brief, evidence)
    SELECT ?, company_id, ?, ?, ? FROM outreach_cases
    WHERE company_id = ? AND status != 'skipped' AND (? != 'artifact' OR qualified_at IS NOT NULL)
    RETURNING ${columns}`).bind(id, input.kind, input.brief, JSON.stringify(input.evidence), companyId, input.kind).first();
  if (!row) throw new ApiError(409, 'Case is missing, skipped, or not qualified for an artifact.');
  return json(summary(row), 201);
}

async function authenticate(request: Request, env: IntegrationEnv) {
  const secret = requireSetting(env.RUNNER_TOKEN, 'RUNNER_TOKEN');
  const supplied = request.headers.get('Authorization') ?? '';
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest('SHA-256', encoder.encode(supplied)), crypto.subtle.digest('SHA-256', encoder.encode(`Bearer ${secret}`))]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < x.length; i++) difference |= x[i] ^ y[i];
  if (difference !== 0) throw new ApiError(401, 'Invalid runner credentials.');
}

export async function fitRunnerRoute(request: Request, env: IntegrationEnv, action: 'fit-claim' | 'fit-complete') {
  await authenticate(request, env);
  return action === 'fit-claim' ? claimJobFit(env.DB) : completeJobFit(request, env.DB);
}

export async function runnerRoute(request: Request, env: IntegrationEnv, action: 'claim' | 'complete'): Promise<Response> {
  if (request.method !== 'POST') throw new ApiError(405, 'Method not allowed.');
  await authenticate(request, env);
  if (action === 'claim') {
    await env.DB.prepare(`UPDATE jobs SET status = 'failed', error = 'Job lease expired too many times.', completed_at = CURRENT_TIMESTAMP, lease_token = NULL, lease_expires_at = NULL
      WHERE status = 'running' AND lease_expires_at <= unixepoch() AND attempts >= 3`).run();
    const token = crypto.randomUUID();
    const row = await env.DB.prepare(`UPDATE jobs SET status = 'running', attempts = attempts + 1, lease_token = ?, lease_expires_at = unixepoch() + 600, error = NULL
      WHERE id = (SELECT j.id FROM jobs j JOIN outreach_cases c ON c.company_id = j.company_id
        WHERE (j.status = 'queued' OR (j.status = 'running' AND j.lease_expires_at <= unixepoch())) AND j.attempts < 3
        AND c.status != 'skipped' AND (j.kind != 'artifact' OR c.qualified_at IS NOT NULL)
        ORDER BY j.created_at, j.id LIMIT 1)
      RETURNING id, kind, brief, evidence`).bind(token).first();
    if (!row) return json({ job: null });
    const claimed = z.object({ id: z.uuid(), kind: jobInput.shape.kind, brief: jobInput.shape.brief, evidence: z.string() }).parse(row);
    return json({ job: { ...claimed, evidence: jobInput.shape.evidence.parse(JSON.parse(claimed.evidence)), leaseToken: token } });
  }
  const input = parse(completion, await readBody(request));
  const row = await env.DB.prepare('SELECT evidence FROM jobs WHERE id = ? AND status = ? AND lease_token = ? AND lease_expires_at > unixepoch()').bind(input.id, 'running', input.leaseToken).first();
  if (!row) throw new ApiError(409, 'Job lease is stale or already completed.');
  if (input.outcome === 'success') {
    const supplied = jobInput.shape.evidence.parse(JSON.parse(z.object({ evidence: z.string() }).parse(row).evidence));
    if (input.result.claims.some((claim) => claim.evidenceIndexes.some((index) => index >= supplied.length))) throw new ApiError(400, 'Result cites evidence that was not supplied.');
  }
  const result = await env.DB.prepare(`UPDATE jobs SET status = CASE WHEN ? = 'success' THEN 'completed' WHEN attempts >= 3 THEN 'failed' ELSE 'queued' END,
    result = ?, error = ?, completed_at = CASE WHEN ? = 'success' OR attempts >= 3 THEN CURRENT_TIMESTAMP ELSE NULL END,
    lease_token = NULL, lease_expires_at = NULL
    WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_expires_at > unixepoch()`).bind(
      input.outcome, input.outcome === 'success' ? JSON.stringify(input.result) : null,
      input.outcome === 'failure' ? input.error : null, input.outcome, input.id, input.leaseToken,
    ).run();
  if (!result.meta.changes) throw new ApiError(409, 'Job lease is stale or already completed.');
  return json({ ok: true });
}
