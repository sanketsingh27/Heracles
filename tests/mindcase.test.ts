import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'vite';

// Run with: node --test tests/mindcase.test.ts
const server = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false }, appType: 'custom' });
const { syncFunding } = await server.ssrLoadModule('/worker/mindcase.ts');
const { importFunding } = await server.ssrLoadModule('/worker/cases.ts');
const { fundingBatch } = await server.ssrLoadModule('/shared/cases.ts');
after(() => server.close());

function database() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('../migrations/0001_funding.sql', import.meta.url), 'utf8'));
  sql.exec(readFileSync(new URL('../migrations/0006_company_profiles.sql', import.meta.url), 'utf8'));
  const db = {
    prepare(query: string) {
      return { bind(...args: string[]) { return { query, args }; } };
    },
    async batch(statements: { query: string; args: string[] }[]) {
      sql.exec('BEGIN');
      try {
        const results = statements.map(({ query, args }) => ({ meta: { changes: Number(sql.prepare(query).run(...args).changes) } }));
        sql.exec('COMMIT');
        return results;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { db, sql };
}

const month = () => new Date().toISOString().slice(0, 7);
const round = (id: string, companyId = id) => ({ roundId: id, companyId, date: month(), stage: 'Seed', amountUsd: 1000 });
const company = (id: string) => ({ companyId: id, company: `Company ${id}`, status: 'live', hqCountry: 'India', sector: 'AI' });
const completed = (data: unknown[]) => ({ status: 'completed', row_count: data.length, data });

function mockResponses(responses: unknown[]) {
  const original = globalThis.fetch;
  const requests: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ url: String(input), init });
    assert.ok(responses.length, 'unexpected provider request');
    return Response.json(responses.shift());
  };
  return { requests, restore: () => { globalThis.fetch = original; } };
}

test('polls running jobs, retrieves truncated results, and joins only qualifying companies', async () => {
  const { db, sql } = database();
  const mock = mockResponses([
    { job_id: 'round job', status: 'queued' },
    { status: 'running', row_count: 0 },
    completed([round('r1', 'a'), round('r2', 'b')]),
    { job_id: 'companies', status: 'completed', truncated: true, data: [company('a')], row_count: 1 },
    completed([company('a')]),
    completed([]),
  ]);
  try {
    assert.deepEqual(await syncFunding(db, 'secret'), { roundsRead: 2, casesAdded: 1, refreshedCompanyIds: ['a'] });
    assert.equal(sql.prepare('SELECT count(*) AS n FROM outreach_cases').get()?.n, 1);
    assert.match(mock.requests[1].url, /jobs\/round%20job\/results$/);
    const body = JSON.parse(String(mock.requests[3].init?.body));
    assert.deepEqual(body.params.companyIds, ['a', 'b']);
    assert.equal(body.params.status, 'live');
    assert.equal(body.params.hqCountry, 'India');
    assert.match(mock.requests[5].url, /india-funding\/founders\/run/);
    assert.deepEqual(JSON.parse(String(mock.requests[5].init?.body)).params.companyIds, ['a']);
    const params = JSON.parse(String(mock.requests[0].init?.body)).params;
    const now = new Date();
    assert.equal(params.fromDate, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1)).toISOString().slice(0, 7));
    assert.equal(params.toDate, month());
    assert.deepEqual(params.stages, ['Seed', 'Pre-Series A', 'Series A']);
  } finally { mock.restore(); sql.close(); }
});

test('empty rounds and empty company joins succeed without writes', async () => {
  const { db, sql } = database();
  const mock = mockResponses([completed([]), completed([round('r')]), completed([])]);
  try {
    assert.deepEqual(await syncFunding(db, 'key'), { roundsRead: 0, casesAdded: 0, refreshedCompanyIds: [] });
    assert.deepEqual(await syncFunding(db, 'key'), { roundsRead: 1, casesAdded: 0, refreshedCompanyIds: [] });
    assert.equal(sql.prepare('SELECT count(*) AS n FROM companies').get()?.n, 0);
  } finally { mock.restore(); sql.close(); }
});

test('imports all results beyond the upload limit and remains idempotent', async () => {
  const { db, sql } = database();
  const rounds = Array.from({ length: 251 }, (_, i) => round(`r${i}`, `c${i}`));
  const companies = rounds.map(item => company(item.companyId));
  const mock = mockResponses([completed(rounds), completed(companies), completed([]), completed(rounds), completed(companies), completed([])]);
  try {
    const refreshedCompanyIds = companies.map(item => item.companyId);
    assert.deepEqual(await syncFunding(db, 'key'), { roundsRead: 251, casesAdded: 251, refreshedCompanyIds });
    assert.deepEqual(await syncFunding(db, 'key'), { roundsRead: 251, casesAdded: 0, refreshedCompanyIds });
    assert.equal(sql.prepare('SELECT count(*) AS n FROM funding_rounds').get()?.n, 251);
  } finally { mock.restore(); sql.close(); }
});

test('reports refreshed IDs and updates a known company without replacing its case', async () => {
  const { db, sql } = database();
  const mock = mockResponses([
    completed([round('r', 'a')]), completed([{
      ...company('a'), website: 'a.example', description: 'Builds health software.',
      companyLinkedin: 'https://www.linkedin.com/company/example', founders: ['Alex Rao', 'Sam Shah', 'Dev Sen'],
      founderLinkedins: ['https://www.linkedin.com/in/sam-shah'],
    }]),
    completed([
      { companyId: 'a', founder: 'Sam Shah', linkedinUrl: 'https://www.linkedin.com/in/sam-shah' },
      { companyId: 'a', founder: 'Alex Rao', linkedinUrl: '' },
    ]),
    completed([{ ...round('r', 'a'), amountUsd: 2000 }, round('r2', 'a'), round('r3', 'excluded')]),
    completed([{ ...company('a'), company: 'New name', sector: 'Health Tech', website: null }]),
    { status: 'failed' },
  ]);
  try {
    await syncFunding(db, 'key');
    sql.exec("UPDATE outreach_cases SET status = 'skipped' WHERE company_id = 'a'");
    assert.deepEqual(await syncFunding(db, 'key'), { roundsRead: 3, casesAdded: 0, refreshedCompanyIds: ['a'] });
    const legacyBatch = fundingBatch.parse({
      companies: [{ companyId: 'a', company: 'New name', founders: ['Sam Shah'] }],
      rounds: [round('r2', 'a')],
    });
    assert.equal((await importFunding(db, legacyBatch)).casesAdded, 0);
    const saved = sql.prepare('SELECT name, sector, website, description, company_linkedin, founders FROM companies WHERE id = ?').get('a');
    assert.deepEqual({ ...saved, founders: JSON.parse(String(saved?.founders)) }, {
      name: 'New name', sector: 'Health Tech', website: 'a.example', description: 'Builds health software.',
      company_linkedin: 'https://www.linkedin.com/company/example',
      founders: [
        { name: 'Alex Rao', linkedin: null },
        { name: 'Sam Shah', linkedin: 'https://www.linkedin.com/in/sam-shah' },
        { name: 'Dev Sen', linkedin: null },
      ],
    });
    assert.equal(sql.prepare('SELECT amount_usd FROM funding_rounds WHERE id = ?').get('r')?.amount_usd, 2000);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM funding_rounds').get()?.n, 2);
    assert.deepEqual(sql.prepare('SELECT status FROM outreach_cases').all().map(row => row.status), ['skipped']);
  } finally { mock.restore(); sql.close(); }
});

test('rejects partial jobs, invalid joins and invalid late rows before writing anything', async () => {
  const scenarios = [
    [completed([round('r')]), { status: 'completed', stop_reason: 'time_limit', data: [company('r')] }],
    [completed([round('r')]), completed([{ ...company('r'), hqCountry: 'Singapore' }])],
    [completed([round('r')]), completed([company('other')])],
    [completed([round('r')]), { job_id: 'x', status: 'completed', truncated: true }, { status: 'completed', truncated: true, data: [] }],
    [completed([...Array.from({ length: 250 }, (_, i) => round(`r${i}`)), { ...round('bad'), date: 'not-a-month' }])],
    [{ status: 'failed' }],
  ];
  for (const responses of scenarios) {
    const { db, sql } = database();
    const mock = mockResponses(responses);
    try {
      await assert.rejects(syncFunding(db, 'key'));
      assert.equal(sql.prepare('SELECT count(*) AS n FROM companies').get()?.n, 0);
    } finally { mock.restore(); sql.close(); }
  }
});

test('a job that exceeds the deadline cannot write partial results', async () => {
  const { db, sql } = database();
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  const start = originalNow();
  Date.now = () => start;
  globalThis.fetch = async () => {
    Date.now = () => start + 120_001;
    return Response.json({ job_id: 'slow', status: 'running' });
  };
  try {
    await assert.rejects(syncFunding(db, 'key'), (error: { status: number }) => error.status === 504);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM companies').get()?.n, 0);
  } finally { globalThis.fetch = originalFetch; Date.now = originalNow; sql.close(); }
});
