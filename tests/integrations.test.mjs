import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { after, test } from 'node:test';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false }, appType: 'custom' });
const { default: worker } = await server.ssrLoadModule('/worker/index.ts');
const runtime = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default {}', d1Databases: ['DB'], r2Buckets: ['ARTIFACTS'] }));
after(async () => { await runtime.dispose(); await server.close(); });
const DB = await runtime.getD1Database('DB');
const ARTIFACTS = await runtime.getR2Bucket('ARTIFACTS');
for (const name of (await readdir(new URL('../migrations/', import.meta.url))).sort()) {
  const sql = await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
  await DB.batch(sql.split(';').filter(statement => statement.trim()).map(statement => DB.prepare(statement)));
}

const origin = 'http://127.0.0.1:5173';
const call = (path, init, env) => worker.fetch(new Request(new URL(path, origin), init), { DB, ARTIFACTS, ...env });
const post = (body, headers = {}) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
async function company(id, qualified = true) {
  const response = await call('/api/funding/import', post({
    companies: [{ companyId: id, company: 'Example Startup', website: `https://${id}.example` }],
    rounds: [{ companyId: id, roundId: id, date: '2026-11', stage: 'Seed' }],
  }));
  assert.equal(response.status, 200, await response.text());
  const base = `/api/cases/${id}`;
  if (qualified) assert.deepEqual(await (await call(`${base}/qualification`, { method: 'POST' })).json(), { qualified: true });
  return base;
}

test('local mode reports missing keys and denies cross-origin changes', async () => {
  const missing = await call('/api/funding/sync', { method: 'POST' });
  assert.equal(missing.status, 503);
  assert.match((await missing.json()).error, /MINDCASE_API_KEY/);
  const base = await company('local', false);
  assert.equal((await call(`${base}/qualification`, { method: 'POST', headers: { Origin: 'https://elsewhere.test' } })).status, 403);
  assert.deepEqual(await (await call(`${base}/qualification`)).json(), { qualified: false });
  assert.equal((await call('https://share.example/api/cases', {}, { SHARE_ORIGIN: 'https://share.example' })).status, 404);
  assert.equal((await call('https://private.example/api/cases', {}, { OPERATOR_ORIGIN: 'https://private.example' })).status, 403);
});

test('Access verifies signature, audience, expiry, and end-user identity', async t => {
  const OPERATOR_ORIGIN = 'https://private.example';
  const ACCESS_TEAM_DOMAIN = 'https://example.cloudflareaccess.com';
  const ACCESS_AUD = 'test-audience';
  const env = { OPERATOR_ORIGIN, ACCESS_TEAM_DOMAIN, ACCESS_AUD };
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' };
  const keys = await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify']);
  const kid = 'fixture';
  const jwk = { ...await crypto.subtle.exportKey('jwk', keys.publicKey), kid };
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, `${ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
    return Response.json({ keys: [jwk] });
  });
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  async function callSigned(changes = {}, tamper = false) {
    const payload = { iss: ACCESS_TEAM_DOMAIN, aud: [ACCESS_AUD], exp: Math.floor(Date.now() / 1000) + 30, type: 'app', email: 'operator@example.test', ...changes };
    const data = `${encode({ alg: 'RS256', kid })}.${encode(payload)}`;
    const bytes = new Uint8Array(await crypto.subtle.sign(algorithm.name, keys.privateKey, new TextEncoder().encode(data)));
    if (tamper) bytes[0] ^= 1;
    return call(`${OPERATOR_ORIGIN}/api/cases`, { headers: { 'Cf-Access-Jwt-Assertion': `${data}.${Buffer.from(bytes).toString('base64url')}` } }, env);
  }
  assert.equal((await callSigned()).status, 200);
  for (const claims of [{ aud: ['other'] }, { exp: 0 }, { email: undefined }, { iss: 'https://other.cloudflareaccess.com' }]) {
    assert.equal((await callSigned(claims)).status, 403);
  }
  assert.equal((await callSigned({}, true)).status, 403);
});

test('R2 revisions stay private until approved; URLs rotate and revoke', async () => {
  const base = await company('artifact');
  const bytes = '%PDF-1.7\n%%EOF\n';
  const upload = `${base}/artifacts?filename=Research.pdf`;
  const init = { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: bytes };
  const first = await (await call(upload, init)).json();
  assert.match(first.id, /^[a-f0-9]{64}$/);
  assert.equal(first.approved, false);
  assert.equal((await (await call(upload, init)).json()).id, first.id);
  assert.equal((await (await call(`${base}/artifacts`)).json()).length, 1);
  assert.equal(await (await call(`${base}/artifacts/${first.id}`)).text(), bytes);
  assert.equal((await call(upload, { ...init, body: 'not pdf' })).status, 415);
  const publish = `${base}/artifacts/${first.id}/share`;
  assert.equal((await call(publish, { method: 'POST' })).status, 409);
  const approved = await (await call(`${base}/artifacts/${first.id}/approve`, { method: 'POST' })).json();
  assert.equal(approved.approved, true);
  assert.equal(approved.shared, false);
  const link = await (await call(publish, { method: 'POST' })).json();
  const download = await call(link.url);
  assert.equal(download.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(await download.text(), bytes);
  const rotated = await (await call(publish, { method: 'POST' })).json();
  assert.equal((await call(link.url)).status, 404);
  assert.equal((await call(rotated.url)).status, 200);
  assert.equal((await call(publish, { method: 'DELETE' })).status, 200);
  assert.equal((await call(rotated.url)).status, 404);
});

test('Codex jobs reject concurrent claims, stale completions, and invented citations', async () => {
  const base = await company('codex', false);
  const env = { RUNNER_TOKEN: 'fixture-token' };
  const run = (action, body) => call(`/api/runner/${action}`, post(body, { Authorization: 'Bearer fixture-token' }), env);
  const evidence = [{ url: 'https://codex.example/careers', excerpt: 'We are hiring an engineer.' }];
  assert.equal((await call(`${base}/jobs`, post({ kind: 'artifact', brief: 'A proposal', evidence }))).status, 409);
  assert.equal((await call(`${base}/jobs`, post({ kind: 'research', brief: 'Review fit', evidence }))).status, 201);
  assert.equal((await call('/api/runner/claim', { method: 'POST' }, env)).status, 401);
  const claims = await Promise.all([run('claim', {}), run('claim', {})].map(async promised => (await (await promised).json()).job));
  assert.equal(claims.filter(Boolean).length, 1);
  const job = claims.find(Boolean);
  const result = index => ({ title: 'Role fit', summary: 'Engineering role exists', claims: [{ text: 'Role advertised', evidenceIndexes: [index] }] });
  const finish = (leaseToken, index) => run('complete', { id: job.id, leaseToken, outcome: 'success', result: result(index) });
  assert.equal((await finish(job.leaseToken, 1)).status, 400);
  await DB.prepare('UPDATE jobs SET lease_expires_at = unixepoch() - 1 WHERE id = ?').bind(job.id).run();
  const reclaimed = (await (await run('claim', {})).json()).job;
  assert.equal(reclaimed.id, job.id);
  assert.equal((await finish(job.leaseToken, 0)).status, 409);
  assert.equal((await finish(reclaimed.leaseToken, 0)).status, 200);
  assert.equal((await finish(reclaimed.leaseToken, 0)).status, 409);
  assert.deepEqual((await (await call(`${base}/jobs`)).json())[0].result, result(0));
});

test('Monid stores verified work contacts only and never falls back to paid tools', async t => {
  const base = await company('contact', false);
  const env = { MONID_API_KEY: 'fixture-key' };
  const lookup = () => call(`${base}/contact`, post({ role: 'CTO' }), env);
  assert.equal((await lookup()).status, 409);
  await call(`${base}/qualification`, { method: 'POST' });
  const inputs = [];
  let verified = false;
  let quota = false;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://api.monid.ai/v1/run');
    const body = JSON.parse(init.body);
    inputs.push(body);
    assert.equal(body.provider, 'sft');
    const person = { name: 'Test Contact', title: 'CTO', company: 'Example Startup', linkedinUrl: 'https://www.linkedin.com/in/test-contact' };
    const output = body.endpoint === '/free/linkedin/search' ? { people: [person] } : { email: 'test@contact.example', verified, employer: { domain: 'contact.example' } };
    return Response.json({ runId: 'example', status: quota ? 'FAILED' : 'COMPLETED', providerResponse: { httpStatus: quota ? 429 : 200 }, output });
  });
  assert.equal(await (await lookup()).json(), null);
  verified = true;
  assert.equal((await (await lookup()).json()).email, 'test@contact.example');
  quota = true;
  assert.equal((await lookup()).status, 429);
  assert.equal((await (await call(`${base}/contact`)).json()).email, 'test@contact.example');
  assert.deepEqual(inputs.map(input => input.endpoint), ['/free/linkedin/search', '/free/people/enrich', '/free/linkedin/search', '/free/people/enrich', '/free/linkedin/search']);
});

test('Gmail writes MIME drafts only and blocks follow-ups for replies or a changed recipient', async t => {
  const base = await company('mail');
  const recipient = 'cto@mail.example';
  const env = { GMAIL_DRAFT_REFRESH_TOKEN: 'compose', GMAIL_READ_REFRESH_TOKEN: 'metadata', GMAIL_CLIENT_ID: 'id', GMAIL_CLIENT_SECRET: 'secret', GMAIL_FROM_EMAIL: 'operator@example.test' };
  const pdf = '%PDF-1.7\nGmail attachment fixture\n%%EOF\n';
  const upload = await call(`${base}/artifacts?filename=Private.pdf`, { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: pdf });
  const { id: artifactId } = await upload.json();
  const approval = await call(`${base}/artifacts/${artifactId}/approve`, { method: 'POST' });
  assert.equal((await approval.json()).shared, false);
  await DB.prepare(`INSERT INTO verified_contacts (company_id, name, role, email, profile_url, verified_at) VALUES ('mail', 'Test Contact', 'CTO', ?, 'https://linkedin.com/in/test-contact', '2026-12-01T00:00:00Z')`).bind(recipient).run();
  let anchor;
  let replied = false;
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: init.body.get('refresh_token') });
    if (url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/threads/thread1?')) {
      assert.equal(init.headers.Authorization, 'Bearer metadata');
      assert.equal(new URL(url).searchParams.get('format'), 'metadata');
      return Response.json({ id: 'thread1', messages: [
        { id: 'sent1', labelIds: ['SENT'], payload: { headers: [{ name: 'Message-ID', value: anchor }, { name: 'Subject', value: 'Hello' }] } },
        ...(replied ? [{ id: 'reply', labelIds: ['INBOX'] }] : []),
      ] });
    }
    assert.equal(url, 'https://gmail.googleapis.com/gmail/v1/users/me/drafts');
    assert.equal(init.headers.Authorization, 'Bearer compose');
    assert.equal(init.method, 'POST');
    const { message } = JSON.parse(init.body);
    const mime = Buffer.from(message.raw, 'base64url').toString();
    writes.push({ mime, thread: message.threadId });
    anchor ??= mime.match(/^Message-ID: (.+)\r$/m)[1];
    return Response.json({ id: `draft${writes.length}`, message: { threadId: 'thread1' } });
  });
  assert.equal((await call(`${base}/draft`, post({ subject: 'Hello', body: 'Nice to meet you', recipient: 'wrong@mail.example' }), env)).status, 409);
  assert.equal((await call(`${base}/draft`, post({ subject: 'Hello', body: 'Nice to meet you', recipient, artifactId }), env)).status, 200);
  assert.match(writes[0].mime, /To: cto@mail\.example\r\n/);
  assert.ok(writes[0].mime.includes(Buffer.from(pdf).toString('base64')));
  assert.equal((await (await call(`${base}/thread`, {}, env)).json()).thread.messages[0].sent, true);
  const followUp = (to = recipient) => call(`${base}/follow-up`, post({ body: 'Following up', recipient: to }), env);
  replied = true;
  assert.equal((await followUp()).status, 409);
  replied = false;
  await DB.prepare(`UPDATE verified_contacts SET email = 'other@mail.example' WHERE company_id = 'mail'`).run();
  assert.equal((await followUp('other@mail.example')).status, 409);
  await DB.prepare(`UPDATE verified_contacts SET email = ? WHERE company_id = 'mail'`).bind(recipient).run();
  assert.equal((await followUp()).status, 200);
  assert.equal(writes.length, 2);
  assert.equal(writes[1].thread, 'thread1');
  assert.ok(writes[1].mime.includes(`In-Reply-To: ${anchor}\r\n`));
});
