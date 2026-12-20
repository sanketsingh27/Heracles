import { fundingBatch } from '../shared/cases';
import { localWorkspace, operatorAllowed } from './access';
import { artifactRoute, downloadShare } from './artifacts';
import { importFunding, listCases } from './cases';
import type { IntegrationEnv } from './env';
import { mailboxRoute } from './gmail';
import { ApiError, json, readBody, requireSetting } from './http';
import { rankJobFit, readJobResume, saveJobResume } from './job-fit';
import { jobRoute, runnerRoute } from './jobs';
import { jobListingRoute, jobListingsSearchRoute, savedJobCitiesRoute } from './job-listings';
import { outreachRoute } from './job-outreach';
import { dispatchJobOutreach } from './job-outreach-dispatch';
import { syncFunding } from './mindcase';
import { contactRoute } from './monid';

async function route(request: Request, env: IntegrationEnv) {
  const url = new URL(request.url);
  const { pathname } = url;
  const { method } = request;
  const local = localWorkspace(url, env);
  const share = /^\/share\/([a-f0-9]{64})$/.exec(pathname);
  if ((local || (url.protocol === 'https:' && url.origin === env.SHARE_ORIGIN && url.origin !== env.OPERATOR_ORIGIN)) && share && method === 'GET') {
    return downloadShare(env, share[1]);
  }

  if (local || (url.protocol === 'https:' && url.origin === env.OPERATOR_ORIGIN)) {
    if (method === 'POST' && pathname === '/api/runner/claim') return runnerRoute(request, env, 'claim');
    if (method === 'POST' && pathname === '/api/runner/complete') return runnerRoute(request, env, 'complete');
  }
  if (!local && url.origin !== env.OPERATOR_ORIGIN) throw new ApiError(404, 'Route not found.');
  if (!await operatorAllowed(request, url, env)) throw new ApiError(403, 'Cloudflare Access sign-in is required.');

  if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
  const origin = request.headers.get('Origin');
  const site = request.headers.get('Sec-Fetch-Site');
  if (method !== 'GET' && ((origin !== null && origin !== url.origin) || (site && site !== 'same-origin' && site !== 'none'))) {
    throw new ApiError(403, 'Open Heracles to make this change.');
  }

  if (pathname === '/api/cases' && method === 'GET') return json(await listCases(env.DB));
  if (pathname === '/api/job-listings/search' && method === 'POST') return jobListingsSearchRoute(request, env);
  if (pathname === '/api/job-listing-cities' && method === 'GET') return savedJobCitiesRoute(url.searchParams, env.DB);
  if (pathname === '/api/job-resume' && method === 'GET') return readJobResume(env.DB);
  if (pathname === '/api/job-resume' && method === 'PUT') return saveJobResume(request, env.DB);
  if (pathname === '/api/job-fit' && method === 'POST') return rankJobFit(request, env);
  if (pathname === '/api/job-outreach' || pathname.startsWith('/api/job-outreach/')) return outreachRoute(request, env, pathname);
  const listingMatch = /^\/api\/job-listings\/([^/]+)$/.exec(pathname);
  if (listingMatch && method === 'GET') return jobListingRoute(listingMatch[1], env.DB);
  if (pathname === '/api/funding/sync' && method === 'POST') {
    return json(await syncFunding(env.DB, requireSetting(env.MINDCASE_API_KEY, 'MINDCASE_API_KEY')));
  }
  if (pathname === '/api/funding/import' && method === 'POST') {
    const parsed = fundingBatch.safeParse(await readBody(request));
    if (!parsed.success) {
      const problem = parsed.error.issues[0];
      throw new ApiError(422, `${problem.path.join('.') || 'Import'}: ${problem.message}`);
    }
    return json(await importFunding(env.DB, parsed.data));
  }

  const match = /^\/api\/cases\/([^/]+)\/(.+)$/.exec(pathname);
  if (match) {
    let companyId: string;
    try {
      companyId = decodeURIComponent(match[1]);
    } catch {
      throw new ApiError(400, 'Invalid company ID.');
    }
    const action = match[2];
    if (action === 'qualification') {
      const current = method === 'POST' ? await env.DB.prepare(`
        UPDATE outreach_cases SET qualified_at = COALESCE(qualified_at, CURRENT_TIMESTAMP)
        WHERE company_id = ? AND status != 'skipped' RETURNING qualified_at
      `).bind(companyId).first<{ qualified_at: string | null }>() : method === 'GET' ? await env.DB.prepare(`
        SELECT qualified_at FROM outreach_cases WHERE company_id = ?
      `).bind(companyId).first<{ qualified_at: string | null }>() : null;
      if (!current) throw new ApiError(404, 'No eligible case found.');
      return json({ qualified: current.qualified_at !== null });
    }
    if (action === 'contact') return contactRoute(request, env, companyId);
    if (action === 'jobs') return jobRoute(request, env, companyId);
    if (action === 'draft' || action === 'thread' || action === 'follow-up') return mailboxRoute(request, env, companyId, action);
    const artifact = /^artifacts(?:\/([a-f0-9]{64})(?:\/(approve|share))?)?$/.exec(action);
    if (artifact) return artifactRoute(request, url, env, companyId, artifact[1], artifact[2]);
  }
  throw new ApiError(404, 'Route not found.');
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      if (error instanceof ApiError) return json({ error: error.message }, error.status);
      console.error('Heracles request failed:', error instanceof Error ? error.name : typeof error);
      return json({ error: 'Heracles could not complete this request.' }, 500);
    }
  },
  async scheduled(_controller, env) {
    await dispatchJobOutreach(env);
  },
} satisfies ExportedHandler<IntegrationEnv>;
