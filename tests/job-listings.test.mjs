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
const migration = await readFile(new URL('../migrations/0007_job_listings.sql', import.meta.url), 'utf8');
await DB.batch(migration.split(';').filter(statement => statement.trim()).map(statement => DB.prepare(statement)));

const origin = 'http://127.0.0.1:5173';
const endpoint = '/api/job-listings/search';
const fixtureToken = 'treg-test-token';
const filters = { country: 'IN', fromDate: '2026-10-01', toDate: '2026-10-31' };
const call = (path, init, bindings) => worker.fetch(new Request(new URL(path, origin), init), { DB, ...bindings });
const search = (params, bindings, headers) => call(endpoint, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify({ filters, page: 0, ...params }),
}, bindings);
const jobsPage = (data, nextCursor, total) => Response.json({
  data, metadata: { next_cursor: nextCursor, total_results: total },
}, { headers: { 'X-Treg-Cost-Micro': '1960' } });

const engineer = {
  id: 'fixture-123', job_title: 'Platform Engineer', company: 'Acme Technologies', location: 'Bengaluru',
  date_posted: '2026-10-31T23:00:00.000Z', status: 'active', country_code: 'IN', country_codes: ['IN'],
  sources: [{ provider: 'ashby' }],
  employment_statuses: ['full_time'], description: 'Work from our Bangalore office. Travel to Mumbai quarterly.', salary_string: '₹20 lakh per year',
  final_url: 'https://acme.example/careers/platform-engineer',
};
const designer = {
  id: 'fixture-123', job_title: 'Product Designer', company: 'Example Studio', location: 'Remote',
  date_posted: '2026-10-01T00:00:00.000Z', status: 'closed', country_code: 'GB', country_codes: ['GB', 'IN'],
  sources: [{ provider: 'workday' }],
  employment_statuses: ['contract'], description: 'Design tools used by customers.',
  final_url: 'https://studio.example/careers/designer',
};

test('an India date-only search saves each page, resumes after an error, and replays completed pages from SQL', async t => {
  const requests = [];
  const responses = [
    jobsPage([engineer], 'next-cursor', 2),
    Response.json({ error: 'Temporary provider failure' }, { status: 502 }),
    jobsPage([designer], null, 2),
    jobsPage([{ ...engineer, job_title: 'Senior Platform Engineer' }], null, 1),
  ];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const request = new Request(input, init);
    assert.equal(new URL(request.url).origin, 'https://treg.to');
    assert.match(new URL(request.url).pathname, /^\/call\/jobspipe\.jobs\.search(?::free)?$/);
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.get('X-Treg-Token'), fixtureToken);
    requests.push({ body: await request.json(), key: request.headers.get('Idempotency-Key') });
    const response = responses.shift();
    assert.ok(response, 'An unexpected provider call was made');
    return response;
  });

  const bindings = { TREG_TOKEN: fixtureToken };
  const firstSearch = { searchId: crypto.randomUUID(), source: 'api' };
  const firstResponse = await search(firstSearch, bindings);
  assert.equal(firstResponse.status, 200, await firstResponse.clone().text());
  const first = await firstResponse.json();
  assert.equal(first.source, 'api');
  assert.equal(first.nextPage, 1);
  assert.equal(first.total, 2);
  assert.equal(first.costUsd, 0.00196);
  assert.equal(first.jobs[0].title, engineer.job_title);
  assert.deepEqual(first.jobs[0].employmentTypes, ['full-time']);

  const firstBody = requests[0].body;
  assert.deepEqual(firstBody.job_country_code_or, ['IN']);
  assert.equal(firstBody.posted_at_gte, filters.fromDate);
  assert.equal(firstBody.posted_at_lte, filters.toDate);
  assert.equal(firstBody.status, 'any');
  assert.equal(firstBody.include_total_results, true);
  assert.equal(firstBody.limit, 25);
  assert.ok(!('company_name_or' in firstBody));
  assert.ok(!('job_title_or' in firstBody));
  assert.ok(!('employment_type_or' in firstBody));

  const next = { ...firstSearch, page: first.nextPage };
  const changedFilters = await search({ ...next, filters: { ...filters, title: 'different title' } }, bindings);
  assert.equal(changedFilters.status, 409);
  assert.equal(requests.length, 1);
  const temporaryFailure = await search(next, bindings);
  assert.equal(temporaryFailure.status, 502);
  const stillSaved = await search({ source: 'sql' });
  assert.deepEqual((await stillSaved.json()).jobs.map(job => job.title), [engineer.job_title]);

  const secondResponse = await search(next, bindings);
  assert.equal(secondResponse.status, 200, await secondResponse.clone().text());
  const second = await secondResponse.json();
  assert.equal(second.source, 'api');
  assert.equal(second.nextPage, null);
  assert.equal(second.fetched, 2);
  assert.notEqual(second.jobs[0].id, first.jobs[0].id);
  assert.equal(second.jobs[0].status, 'closed');
  assert.equal(second.jobs[0].postedOn, filters.fromDate);
  assert.deepEqual(requests[1].body, { ...firstBody, cursor: 'next-cursor' });
  assert.deepEqual(requests[2], requests[1]);
  assert.ok(requests[1].key);
  assert.notEqual(requests[1].key, requests[0].key);

  const replay = await search(firstSearch);
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).source, 'sql');
  assert.equal(requests.length, 3);

  const savedDesigner = await search({ source: 'sql', filters: { ...filters, company: 'Example', title: 'designer', employmentType: 'contract' } });
  assert.equal(savedDesigner.status, 200, await savedDesigner.clone().text());
  const saved = await savedDesigner.json();
  assert.equal(saved.source, 'sql');
  assert.deepEqual(saved.jobs.map(job => job.title), [designer.job_title]);
  const noMatch = await search({ source: 'sql', filters: { ...filters, title: 'designer', employmentType: 'full-time' } });
  assert.deepEqual((await noMatch.json()).jobs, []);

  const roleTitles = ['platform engineer', 'product designer'];
  const refresh = await search({ ...firstSearch, searchId: crypto.randomUUID(), roleTitles }, bindings);
  assert.equal(refresh.status, 200);
  const refreshed = await refresh.json();
  assert.equal(refreshed.jobs[0].id, first.jobs[0].id);
  assert.equal(requests.length, 4);
  assert.deepEqual(requests[3].body.job_title_or, roleTitles);
  const savedResults = await search({ source: 'sql' });
  assert.deepEqual((await savedResults.json()).jobs.map(job => job.title), ['Senior Platform Engineer', designer.job_title]);
  const savedRoles = await search({ source: 'sql', roleTitles: ['PLATFORM ENGINEER', 'Product Designer'] });
  assert.equal(savedRoles.status, 200);
  assert.deepEqual((await savedRoles.json()).jobs.map(job => job.title), ['Senior Platform Engineer', designer.job_title]);
  const savedContract = await search({ source: 'sql', roleTitles, filters: { ...filters, employmentType: 'contract' } });
  assert.deepEqual((await savedContract.json()).jobs.map(job => job.title), [designer.job_title]);
  const noRolesMatch = await search({ source: 'sql', roleTitles: ['data scientist', 'accountant'] });
  assert.deepEqual((await noRolesMatch.json()).jobs, []);
  const detail = await call(`/api/job-listings/${encodeURIComponent(first.jobs[0].id)}`);
  assert.equal(detail.status, 200);
  const job = await detail.json();
  assert.equal(job.title, 'Senior Platform Engineer');
  assert.equal(job.description, engineer.description);
  assert.equal(job.location, 'Bengaluru');
  assert.deepEqual(job.indiaPlaces, [
    { kind: 'work', place: 'Bengaluru', evidence: 'Work from our Bangalore office.' },
    { kind: 'mention', place: 'Mumbai', evidence: 'Travel to Mumbai quarterly.' },
  ]);
  assert.equal(job.applyUrl, engineer.final_url);
  assert.equal(job.salary, engineer.salary_string);
});

test('job search validates dates, restricts cross-origin mutations, and requires a token for live results', async t => {
  t.mock.method(globalThis, 'fetch', async () => assert.fail('This request should not reach Treg'));
  const live = { searchId: crypto.randomUUID(), source: 'api' };
  const invalid = await search({ ...live, filters: { ...filters, fromDate: '2026-11-01' } });
  assert.ok(invalid.status === 400 || invalid.status === 422);
  assert.equal((await search(live, {}, { Origin: 'https://example.test' })).status, 403);
  const missing = await search(live);
  assert.equal(missing.status, 503);
  assert.match((await missing.json()).error, /TREG_TOKEN/);
});

test('saved job details separate work locations from other Indian places without re-fetching the posting', async () => {
  const cases = [
    [
      'HQ: Bangalore. Location: Bengaluru or Pune, with travel to Mumbai. This role is not based in Chennai.',
      [['work', 'Bengaluru'], ['work', 'Pune'], ['mention', 'Mumbai'], ['mention', 'Chennai']],
    ],
    [
      'Location: Gurugram / Delhi-NCR. Support customers across Karnataka. Languages: Go and Hindi.',
      [['work', 'Gurugram'], ['work', 'Delhi NCR'], ['mention', 'Karnataka']],
    ],
    [
      'Remote within India. We have customers in Mumbai. Our headquarters are in Salem, Oregon.',
      [['remote-india'], ['mention', 'Mumbai']],
    ],
    [
      'Locations:\n- Cochin\n- Kolkata\nTravel to Pune once a quarter.',
      [['work', 'Kochi'], ['work', 'Kolkata'], ['mention', 'Pune']],
    ],
    [
      'This role is hybrid and requires you to work from the office in Bengaluru three days per week.',
      [['work', 'Bengaluru']],
    ],
    ['Location: Pune (no travel required).', [['work', 'Pune']]],
    ['Location: Salem, Tamil Nadu. Also available in Hyderabad, Pakistan.', [['work', 'Salem']]],
    ['Remote. This role is not remote within India. Our system handles Go allocations.', []],
    [null, []],
  ];

  for (const [index, [description, expected]] of cases.entries()) {
    const id = `saved-location-${index}`;
    const listing = { id, title: 'Engineer', company: 'Acme', location: 'Remote', status: 'active',
      postedOn: '2026-10-31', employmentTypes: [], applyUrl: null, description, salary: null };
    await DB.prepare(`
      INSERT INTO job_listings
        (provider, provider_job_id, posted_on, company_key, title_key, countries_json, employment_types_json, details_json, fetched_at)
      VALUES ('jobspipe', ?, ?, 'acme', 'engineer', '["IN"]', '[]', ?, 0)
    `).bind(id, listing.postedOn, JSON.stringify(listing)).run();
    const response = await call(`/api/job-listings/${id}`);
    assert.equal(response.status, 200);
    const detail = await response.json();
    assert.equal(detail.location, 'Remote');
    assert.deepEqual(detail.indiaPlaces?.map(place => place.kind === 'remote-india'
      ? [place.kind] : [place.kind, place.place]), expected, description ?? 'No description');
  }
});

test('saved city options come from workplaces and city search filters before pagination', async () => {
  const scoped = { country: 'IN', fromDate: '2026-09-01', toDate: '2026-09-30' };
  const insert = DB.prepare(`
    INSERT INTO job_listings
      (provider, provider_job_id, posted_on, company_key, title_key, countries_json, employment_types_json, details_json, fetched_at)
    VALUES ('jobspipe', ?, ?, 'acme', 'engineer', ?, '["full-time"]', ?, 0)
  `);
  const listing = (id, location, description, date = scoped.toDate, country = 'IN') => insert.bind(
    id, date, JSON.stringify([country]), JSON.stringify({
      id, title: 'Engineer', company: 'Acme', location, description, postedOn: date, status: 'active',
      employmentTypes: ['full-time'], applyUrl: null, salary: null,
    }),
  );
  await DB.batch([
    ...Array.from({ length: 101 }, (_, index) => listing(`city-pune-${index}`, 'Pune, Maharashtra', 'Travel to Delhi.')),
    listing('city-bangalore', 'Bangalore', null, '2026-09-02'),
    listing('city-multi', 'India', 'Location: Bengaluru or Kochi.', '2026-09-01'),
    listing('city-outside-period', 'Jaipur', null, '2026-08-31'),
    listing('city-outside-country', 'Hyderabad, Pakistan', null, scoped.toDate, 'PK'),
  ]);
  const suggestions = await call(`/api/job-listing-cities?${new URLSearchParams(scoped)}`);
  assert.equal(suggestions.status, 200);
  const { cities } = await suggestions.json();
  assert.deepEqual(cities.map(city => city.name), ['Bengaluru', 'Kochi', 'Pune']);
  assert.ok(cities[0].aliases.includes('Bangalore'));

  const response = await search({ source: 'sql', filters: scoped, city: 'Bengaluru' });
  assert.equal(response.status, 200);
  const page = await response.json();
  assert.equal(page.total, 2);
  assert.deepEqual(page.jobs.map(job => job.id), ['city-bangalore', 'city-multi']);
  assert.equal(page.nextPage, null);

  const first = await (await search({ source: 'sql', filters: scoped, city: 'Pune' })).json();
  const last = await (await search({ source: 'sql', filters: scoped, city: 'Pune', page: 4 })).json();
  assert.equal(first.nextPage, 1);
  assert.equal(last.total, 101);
  assert.equal(last.jobs.length, 1);
  assert.equal(last.nextPage, null);
  assert.equal((await search({ source: 'api', filters: scoped, city: 'Pune' })).status, 422);
});
