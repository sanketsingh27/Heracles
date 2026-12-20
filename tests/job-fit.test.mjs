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
for (const name of ['0007_job_listings.sql', '0008_job_fit.sql', '0009_job_resume.sql', '0010_drop_job_fit_runs.sql', '0011_job_fit_decisions.sql']) {
  const sql = await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
  await DB.batch(sql.split(';').filter(statement => statement.trim()).map(statement => DB.prepare(statement)));
}

const resume = 'Synthetic résumé: platform engineering and distributed systems.';
const env = { OPENAI_API_KEY: 'fixture-openai-key' };
const post = (body, headers = {}) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const call = (path, init, bindings = env) => worker.fetch(new Request(new URL(path, 'http://127.0.0.1:5173'), init), { DB, ...bindings });
const save = text => call('/api/job-resume', { ...post({ text }), method: 'PUT' });
const saveFixtureResume = async () => (await (await save(resume)).json()).resume.id;
const submit = (resumeId, listingIds, bindings = env) => call('/api/job-fit', post({ resumeId, listingIds }), bindings);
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

test('résumé is private, validated, and saved as a single content revision', async () => {
  const empty = await call('/api/job-resume');
  assert.equal(empty.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await empty.json(), { resume: null });
  const missing = await call('/api/job-fit', post({ resumeId: crypto.randomUUID(), listingIds: [listings[0].id] }));
  assert.equal(missing.status, 409);
  assert.match((await missing.json()).error, /refresh/i);
  for (const text of ['', '   ', 'x'.repeat(12001), 42]) assert.equal((await save(text)).status, 400);
  assert.equal((await call('/api/job-resume', { ...post({ text: resume }, { Origin: 'https://other.example' }), method: 'PUT' })).status, 403);
  const restricted = await worker.fetch(new Request('https://operator.example/api/job-resume'), {
    DB, ...env, OPERATOR_ORIGIN: 'https://operator.example', ACCESS_AUD: 'fixture',
  });
  assert.equal(restricted.status, 403);
  assert.equal(restricted.headers.get('Cache-Control'), 'no-store');
  const savedResponse = await save(`  ${resume}  `);
  assert.equal(savedResponse.headers.get('Cache-Control'), 'no-store');
  const saved = (await savedResponse.json()).resume;
  assert.equal(saved.text, resume);
  assert.match(saved.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(await (await call('/api/job-resume')).json(), { resume: saved });
  assert.deepEqual((await (await save(resume)).json()).resume, saved);
  const replacement = (await (await save('A different résumé')).json()).resume;
  assert.notEqual(replacement.id, saved.id);
  assert.deepEqual(await (await call('/api/job-resume')).json(), { resume: replacement });
  const stale = await submit(saved.id, [listings[0].id]);
  assert.equal(stale.status, 409);
  assert.match((await stale.json()).error, /refresh/i);
});

test('submission validates input, listings, and OpenAI configuration before calling the model', async () => {
  const [engineer, , closed] = listings;
  const resumeId = await saveFixtureResume();
  const disabled = await submit(resumeId, [engineer.id], {});
  assert.equal(disabled.status, 503);
  assert.match((await disabled.json()).error, /OPENAI_API_KEY/);
  assert.equal((await submit(resumeId, [closed.id])).status, 409);
  assert.equal((await submit(resumeId, ['missing-listing'])).status, 409);
  assert.equal((await submit(resumeId, [engineer.id, closed.id])).status, 409);
  assert.equal((await submit(resumeId, [engineer.id, engineer.id])).status, 400);
  assert.equal((await submit(resumeId, Array.from({ length: 26 }, (_, index) => String(index)))).status, 400);
  assert.equal((await submit('invalid', [engineer.id])).status, 400);
});

const responsesUrl = 'https://api.openai.com/v1/responses';
const judgments = [
  { index: 1, decision: 'strong', reason: 'Platform experience matches.' },
  { index: 0, decision: 'skip', reason: 'Design experience is not shown.' },
];
function modelOutput(text) {
  return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }] });
}
function stubModel(mock, reply) {
  const fetch = globalThis.fetch;
  mock.method(globalThis, 'fetch', (url, init) => url === responsesUrl ? reply(init) : fetch(url, init));
}

test('one submission ranks open jobs without a runner and maps judgments in requested order', async ({ mock }) => {
  const [engineer, designer] = listings;
  const calls = [];
  stubModel(mock, init => {
    calls.push(init);
    return modelOutput(JSON.stringify({ judgments }));
  });
  const response = await submit(await saveFixtureResume(), [designer.id, engineer.id]);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await response.json(), { results: [
    { listingId: designer.id, decision: 'skip', reason: 'Design experience is not shown.' },
    { listingId: engineer.id, decision: 'strong', reason: 'Platform experience matches.' },
  ] });
  assert.equal(calls.length, 1);
  const request = JSON.parse(calls[0].body);
  assert.equal(calls[0].headers.Authorization, `Bearer ${env.OPENAI_API_KEY}`);
  assert.equal(request.store, false);
  assert.deepEqual(JSON.parse(request.input), {
    resume,
    listings: [designer, engineer].map(({ title, company, location, description, employmentTypes }, index) => ({
      index, title, company, location, description, employmentTypes,
    })),
  });
});

test('invalid or failed model responses never expose a partial ranking or provider details', async ({ mock }) => {
  const [engineer, designer] = listings;
  const resumeId = (await (await save(`${resume} Invalid response fixture.`)).json()).resume.id;
  const providerResponses = [
    ...[[judgments[0]], [judgments[0], judgments[0]], [judgments[1], { ...judgments[0], index: 2 }]]
      .map(items => modelOutput(JSON.stringify({ judgments: items }))),
    modelOutput('not JSON'),
    Response.json({ status: 'incomplete', output: [] }),
    Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: resume }] }] }),
    new Response(resume, { status: 500 }),
  ];
  stubModel(mock, () => providerResponses.shift());
  const length = providerResponses.length;
  for (let i = 0; i < length; i++) {
    const response = await submit(resumeId, [designer.id, engineer.id]);
    assert.equal(response.status, 502);
    const body = await response.json();
    assert.deepEqual(Object.keys(body), ['error']);
    assert.equal(body.error.includes(resume), false);
  }
  assert.equal(providerResponses.length, 0);
});

test('repeat searches reuse fit decisions and send only changed ranking inputs to OpenAI', async ({ mock }) => {
  const [engineer, designer] = listings;
  const text = `${resume} Cache fixture.`;
  const resumeId = (await (await save(text)).json()).resume.id;
  const calls = [];
  stubModel(mock, init => {
    const input = JSON.parse(JSON.parse(init.body).input);
    calls.push(input.listings.map(listing => listing.description));
    return modelOutput(JSON.stringify({ judgments: input.listings.map(({ index, description }) => ({
      index, decision: 'possible', reason: description,
    })) }));
  });

  const rank = async (id, listingIds, bindings) => {
    const response = await submit(id, listingIds, bindings);
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()).results;
  };
  const [first] = await rank(resumeId, [engineer.id]);
  assert.deepEqual(await rank(resumeId, [engineer.id]), [first]);
  assert.deepEqual(calls, [[engineer.description]]);

  const [cached, fresh] = await rank(resumeId, [engineer.id, designer.id]);
  assert.deepEqual(cached, first);
  assert.equal(fresh.listingId, designer.id);
  assert.deepEqual(calls, [[engineer.description], [designer.description]]);

  await DB.prepare("UPDATE job_listings SET details_json = json_set(details_json, '$.salary', '₹20 lakh') WHERE provider_job_id = ?")
    .bind(designer.id).run();
  assert.deepEqual(await rank(resumeId, [designer.id, engineer.id], {}), [fresh, cached]);
  assert.equal(calls.length, 2);

  const updatedDescription = 'Design accessible design systems.';
  await DB.prepare("UPDATE job_listings SET details_json = json_set(details_json, '$.description', ?) WHERE provider_job_id = ?")
    .bind(updatedDescription, designer.id).run();
  const [updated, unchanged] = await rank(resumeId, [designer.id, engineer.id]);
  assert.equal(updated.reason, updatedDescription);
  assert.deepEqual(unchanged, cached);
  assert.deepEqual(calls.at(-1), [updatedDescription]);
  assert.equal(calls.length, 3);

  const nextResume = (await (await save(`${text} New skills.`)).json()).resume.id;
  assert.equal((await submit(resumeId, [engineer.id])).status, 409);
  await rank(nextResume, [engineer.id, designer.id]);
  assert.deepEqual(calls.at(-1), [engineer.description, updatedDescription]);
  assert.equal(calls.length, 4);
});
