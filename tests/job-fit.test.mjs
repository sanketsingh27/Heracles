import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false }, appType: 'custom' });
const { default: worker } = await server.ssrLoadModule('/worker/index.ts');
const runtime = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default {}', d1Databases: ['DB'] }));
after(async () => { await runtime.dispose(); await server.close(); });
const DB = await runtime.getD1Database('DB');
for (const name of ['0007_job_listings.sql', '0008_job_fit.sql']) {
  const sql = await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
  await DB.batch(sql.split(';').filter(statement => statement.trim()).map(statement => DB.prepare(statement)));
}

const resume = 'Synthetic résumé: platform engineering and distributed systems.';
const env = { RUNNER_TOKEN: 'fixture-runner-token' };
const post = (body, headers = {}) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const call = (path, init, bindings = env) => worker.fetch(new Request(new URL(path, 'http://127.0.0.1:5173'), init), { DB, ...bindings });
const submit = (listingIds, bindings = env) => call('/api/job-fit', post({ resume, listingIds }), bindings);
const runner = (action, body, token = env.RUNNER_TOKEN) => call(`/api/runner/fit-${action}`, post(body, { Authorization: `Bearer ${token}` }));
const status = id => call(`/api/job-fit/${id}`);
const listings = [
  { id: '["fixture","engineer"]', title: 'Platform Engineer', company: 'Acme', location: 'Remote', description: 'Build distributed platforms.', status: 'active', employmentTypes: ['full-time'] },
  { id: '["fixture","designer"]', title: 'Product Designer', company: 'Studio', location: 'London', description: 'Design user interfaces.', status: 'active', employmentTypes: ['contract'] },
  { id: '["fixture","closed"]', title: 'Closed Role', company: 'Acme', location: null, description: 'No longer open.', status: 'closed', employmentTypes: [] },
];
for (const listing of listings) {
  const details = { ...listing, postedOn: '2026-10-01', applyUrl: null, salary: null };
  await DB.prepare(`INSERT INTO job_listings (provider, provider_job_id, posted_on, company_key, title_key, countries_json, employment_types_json, details_json, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind('jobspipe', listing.id, details.postedOn, 'fixture', listing.title.toLowerCase(), '["IN"]', JSON.stringify(listing.employmentTypes), JSON.stringify(details), 1).run();
}

test('submission validates input, listings, and runner configuration', async () => {
  const [engineer, , closed] = listings;
  assert.equal((await submit([engineer.id], {})).status, 503);
  assert.equal((await submit([closed.id])).status, 409);
  assert.equal((await submit(['missing-listing'])).status, 409);
  assert.equal((await submit([engineer.id, closed.id])).status, 409);
  assert.equal((await submit([engineer.id, engineer.id])).status, 400);
  assert.equal((await call('/api/job-fit', post({ resume: ' ', listingIds: [engineer.id] }))).status, 400);
  assert.equal((await status(crypto.randomUUID())).status, 404);
});

test('runner claims once and maps validated judgments to the requested listing order without exposing the résumé', async () => {
  const [engineer, designer] = listings;
  const created = await submit([designer.id, engineer.id]);
  assert.equal(created.status, 202);
  const queued = await created.json();
  assert.equal(queued.status, 'queued');
  assert.equal(typeof queued.id, 'string');
  assert.deepEqual(await (await status(queued.id)).json(), queued);
  assert.equal((await call('/api/runner/fit-claim', post({}))).status, 401);
  assert.equal((await runner('claim', {}, 'wrong-token')).status, 401);
  const claims = await Promise.all([runner('claim', {}), runner('claim', {})]);
  assert.deepEqual(claims.map(response => response.status), [200, 200]);
  const jobs = await Promise.all(claims.map(async response => (await response.json()).job));
  assert.equal(jobs.filter(Boolean).length, 1);
  const job = jobs.find(Boolean);
  assert.equal(job.id, queued.id);
  assert.equal(job.kind, 'fit');
  assert.equal(job.resume, resume);
  assert.deepEqual(job.listings, [designer, engineer].map(({ title, company, location, description, employmentTypes }) => ({ title, company, location, description, employmentTypes })));
  const running = await (await status(queued.id)).json();
  assert.deepEqual(running, { id: queued.id, status: 'running' });
  const judgment = (index, decision, reason) => ({ index, decision, reason });
  const judgments = [judgment(1, 'strong', 'Platform experience matches.'), judgment(0, 'skip', 'Design experience is not shown.')];
  const finish = (items, leaseToken = job.leaseToken) => runner('complete', { id: job.id, leaseToken, outcome: 'success', result: { judgments: items } });
  assert.equal((await runner('complete', { id: job.id, leaseToken: job.leaseToken, outcome: 'success', result: { judgments } }, 'wrong-token')).status, 401);
  assert.equal((await finish([judgments[0]])).status, 400);
  assert.equal((await finish([judgments[0], judgments[0]])).status, 400);
  assert.equal((await finish([judgments[0], judgment(2, 'possible', 'Unknown listing.')])).status, 400);
  assert.equal((await finish(judgments, crypto.randomUUID())).status, 409);
  const completed = await finish(judgments);
  assert.equal(completed.status, 200);
  assert.deepEqual(await completed.json(), { ok: true });
  assert.equal((await finish(judgments)).status, 409);
  const result = await (await status(queued.id)).json();
  assert.deepEqual(result, { id: queued.id, status: 'completed', results: [
    { listingId: designer.id, decision: 'skip', reason: 'Design experience is not shown.' },
    { listingId: engineer.id, decision: 'strong', reason: 'Platform experience matches.' },
  ] });
  assert.equal(JSON.stringify(result).includes(resume), false);
  assert.deepEqual(await (await runner('claim', {})).json(), { job: null });
});

test('a runner failure is surfaced without exposing the résumé', async () => {
  const created = await submit([listings[0].id]);
  assert.equal(created.status, 202);
  const { id } = await created.json();
  const { job } = await (await runner('claim', {})).json();
  const failure = error => runner('complete', { id, leaseToken: job.leaseToken, outcome: 'failure', error });
  assert.equal((await failure(resume)).status, 400);
  assert.equal((await (await status(id)).json()).status, 'running');
  const deniedPreferences = await failure('managed-preferences');
  assert.equal(deniedPreferences.status, 200);
  assert.deepEqual(await deniedPreferences.json(), { ok: true });
  const result = await (await status(id)).json();
  assert.deepEqual(result, { id, status: 'failed', error: 'Codex could not load macOS managed preferences. Run the Codex runner from a logged-in Terminal session, then try again.' });
  assert.equal(JSON.stringify(result).includes(resume), false);
});
