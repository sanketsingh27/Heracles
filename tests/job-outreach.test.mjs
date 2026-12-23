import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { after, test } from 'node:test';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false }, appType: 'custom' });
const { default: worker } = await vite.ssrLoadModule('/worker/index.ts');
const { dispatchJobOutreach } = await vite.ssrLoadModule('/worker/job-outreach-dispatch.ts');
const { outreachTimes } = await vite.ssrLoadModule('/shared/job-outreach-time.ts');
const runtime = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default {}', d1Databases: ['DB', 'UNMIGRATED'] }));
after(async () => { await runtime.dispose(); await vite.close(); });
const DB = await runtime.getD1Database('DB');
for (const name of (await readdir(new URL('../migrations/', import.meta.url))).sort()) {
  const sql = await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8');
  await DB.batch(sql.split(';').filter(statement => statement.trim()).map(statement => DB.prepare(statement)));
}

const sender = 'operator@example.test';
const recipient = 'recruiter@acme.test';
const base = '/api/job-outreach';
const env = {
  DB, JOB_OUTREACH_LOOKUP_ENABLED: '1', JOB_OUTREACH_DISPATCH_ENABLED: '1', MONID_API_KEY: 'test-monid',
  GMAIL_CLIENT_ID: 'test-client', GMAIL_CLIENT_SECRET: 'test-secret', GMAIL_FROM_EMAIL: sender,
  GMAIL_SEND_REFRESH_TOKEN: 'send-token', GMAIL_READ_REFRESH_TOKEN: 'do-not-use', GMAIL_DRAFT_REFRESH_TOKEN: 'do-not-use',
  OPENAI_API_KEY: 'test-openai',
};
const resumeText = [
  'Private Person, private@example.test', 'Built distributed platform services for Kubernetes and Postgres.',
  'Operated platform deployments, CI pipelines, and observability for cloud services.', 'Interests include pottery and chess.',
].join('\n');
const draft = { subject: 'Platform Engineer', body: 'I build platform services.\nThanks for your time.' };
const at = (id, action) => `${base}/${encodeURIComponent(id)}/${action}`;
const call = (path, body, options = {}) => worker.fetch(new Request(new URL(path, options.origin ?? 'http://127.0.0.1:5173'), body === undefined ? undefined : {
  method: options.method ?? 'POST', headers: { 'Content-Type': 'application/json', ...options.headers }, body: JSON.stringify(body),
}), { ...env, ...options.env });
const success = async request => {
  const response = await request;
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  return body;
};
const view = async id => (await success(call(base))).items.find(item => item.listingId === id);
const saveResume = text => success(call('/api/job-resume', { text }, { method: 'PUT' }));
const rank = (resumeId, listingIds) => success(call('/api/job-fit', { resumeId, listingIds }));

async function seed(suffix, overrides = {}) {
  const listing = {
    id: `job/${suffix}`, title: 'Platform Engineer', company: 'Acme', location: 'Bengaluru',
    postedOn: '2026-11-01', status: 'active', employmentTypes: ['full-time'], description: 'Build distributed platform services with Kubernetes.',
    applyUrl: 'https://jobs.example.test/posting', salary: null, ...overrides,
  };
  await DB.prepare(`INSERT INTO job_listings (provider, provider_job_id, posted_on, company_key, title_key, countries_json, employment_types_json, details_json, fetched_at)
    VALUES ('jobspipe', ?, ?, 'acme', 'platform engineer', '["IN"]', '["full-time"]', ?, 1)
    ON CONFLICT (provider, provider_job_id) DO UPDATE SET details_json = excluded.details_json`)
    .bind(listing.id, listing.postedOn, JSON.stringify(listing)).run();
  return listing.id;
}

function providers(t) {
  const cases = { contact: 'valid', sends: [], lookups: [], draftRequests: [], oauthCalls: 0, failOAuth: false, generate: () => draft, send: () => Response.json({ id: 'mail-accepted' }) };
  const completed = (output, httpStatus = 200) => Response.json({ runId: 'fixture', status: 'COMPLETED', providerResponse: { httpStatus }, output });
  const fetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === 'https://api.openai.com/v1/responses') {
      const request = JSON.parse(init.body);
      let result;
      if (request.text.format.name === 'job_fit') {
        const { listings } = JSON.parse(request.input);
        result = { judgments: listings.map(({ index }) => ({ index, decision: 'strong', reason: 'Platform engineering evidence matches.' })) };
      } else {
        cases.draftRequests.push(init.body);
        result = await cases.generate();
        if (result instanceof Response) return result;
      }
      return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(result) }] }] });
    }
    if (url === 'https://api.monid.ai/v1/run') {
      const request = JSON.parse(init.body);
      cases.lookups.push(request.endpoint);
      assert.equal(request.provider, 'sft');
      if (cases.contact === 'quota') return completed(null, 429);
      if (request.endpoint === '/free/linkedin/search') return completed({ people: cases.contact === 'missing' ? [] : [{
        name: 'Example Recruiter', title: 'Platform Engineering Recruiter', company: cases.contact === 'wrong-employer' ? 'Different Employer' : 'Acme',
        linkedinUrl: 'https://www.linkedin.com/in/example-recruiter',
      }] });
      assert.equal(request.endpoint, '/free/people/enrich');
      return completed({ email: cases.contact === 'personal' ? 'recruiter@gmail.com' : recipient, verified: cases.contact !== 'unverified',
        employer: { domain: cases.contact === 'wrong-domain' ? 'other.test' : cases.contact === 'personal' ? 'gmail.com' : 'acme.test' } });
    }
    if (url === 'https://oauth2.googleapis.com/token') {
      cases.oauthCalls++;
      assert.equal(init.body.get('refresh_token'), 'send-token');
      return cases.failOAuth ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : Response.json({ access_token: 'gmail-access', scope: 'https://www.googleapis.com/auth/gmail.send' });
    }
    if (url === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send') {
      assert.equal(init.headers.Authorization, 'Bearer gmail-access');
      cases.sends.push(Buffer.from(JSON.parse(init.body).raw, 'base64url').toString('utf8'));
      return cases.send();
    }
    if (/^https:\/\//.test(String(url))) assert.fail(`Unexpected external fetch: ${new URL(url).hostname}`);
    return fetch(url, init);
  });
  return cases;
}

const prepare = async (listingId, options) => {
  const result = await success(call(base, { listingId }, options));
  assert.equal(result.outcome, 'ready');
  return result.item;
};
const attachContact = (item, domain = 'acme.test', options) =>
  success(call(at(item.listingId, 'contact'), { revision: item.revision, domain }, options));
async function addressedDraft(id) {
  const result = await attachContact(await prepare(id));
  assert.equal(result.outcome, 'ready');
  return result.item;
}
const edit = (item, fields = draft) => success(call(at(item.listingId, 'edit'), { revision: item.revision, ...fields }));
function approval(item, sendAt = Math.ceil((Date.now() + 120_000) / 60_000) * 60_000) {
  const iso = new Date(sendAt).toISOString();
  return { revision: item.revision, sender, recipient, subject: item.subject, body: item.body,
    schedule: { date: iso.slice(0, 10), time: iso.slice(11, 16), zone: 'UTC', offsetMinutes: 0, sendAt } };
}

test('unmigrated outreach exposes a recovery message and a private diagnostic reference', async t => {
  const DB = await runtime.getD1Database('UNMIGRATED');
  const log = t.mock.method(console, 'error', () => {});
  const listingId = 'private-listing-test@example.test';
  const response = await call(`${base}?secret=private-query`, { listingId }, { env: { DB } });
  const body = await response.json();
  assert.equal(response.status, 503, body.error);
  assert.match(body.error, /apply the D1 migrations/i);
  assert.match(body.errorId, /^[\da-f-]{36}$/);
  const record = log.mock.calls[0]?.arguments[0];
  assert.equal(record.errorId, body.errorId);
  assert.equal(record.operation, 'job-outreach');
  assert.equal(record.reason, 'outreach_schema_missing');
  assert.doesNotMatch(JSON.stringify(record), /private-listing-test|private-query|example\.test/);
});

test('drafting saves a private email without Monid or Gmail, and contact lookup is a separate action', async t => {
  const cases = providers(t);
  const id = await seed('prepare');
  const second = await seed('prepare-next');
  const { resume } = await saveResume(resumeText);
  await rank(resume.id, [id, second]);
  await success(call(`/api/job-listings/${encodeURIComponent(id)}`));
  assert.equal((await call(base, { listingId: id }, { headers: { Origin: 'https://untrusted.test' } })).status, 403);
  assert.equal((await call(base, undefined, { origin: 'https://private.test', env: { OPERATOR_ORIGIN: 'https://private.test' } })).status, 403);
  assert.deepEqual(cases.lookups, []);
  const created = await prepare(id, { env: {
    JOB_OUTREACH_LOOKUP_ENABLED: undefined, MONID_API_KEY: undefined, GMAIL_SEND_REFRESH_TOKEN: undefined,
  } });
  assert.equal(created.status, 'draft');
  assert.equal(created.contact, null);
  assert.equal(created.domain, null);
  assert.equal(created.subject, draft.subject);
  assert.deepEqual(await view(id), created);
  assert.equal((await call(at(id, 'approve'), approval(created))).status, 409);
  assert.deepEqual(cases.lookups, []);
  assert.equal(cases.oauthCalls, 0);
  assert.equal(cases.sends.length, 0);
  assert.equal(cases.draftRequests.length, 1);
  for (const privateText of [recipient, 'private@example.test', 'pottery and chess']) assert.ok(!cases.draftRequests[0].includes(privateText));
  assert.deepEqual(await prepare(id), created);
  assert.equal(cases.draftRequests.length, 1);
  const edited = await edit(created, { ...draft, subject: 'Edited before finding a recipient' });
  assert.deepEqual(await view(id), edited);
  assert.equal((await attachContact(edited, 'acme.test', { env: { JOB_OUTREACH_LOOKUP_ENABLED: undefined } })).outcome, 'unavailable');
  assert.deepEqual(cases.lookups, []);
  for (const failure of ['missing', 'wrong-employer', 'wrong-domain', 'unverified', 'personal', 'quota']) {
    cases.contact = failure;
    const start = cases.lookups.length;
    const result = await attachContact(edited, failure === 'personal' ? 'gmail.com' : 'acme.test');
    assert.equal(result.outcome, 'unavailable', failure);
    if (failure === 'quota') assert.equal(cases.lookups.length - start, 1);
    assert.deepEqual(await view(id), edited);
  }
  cases.contact = 'valid';
  const added = await attachContact(edited);
  assert.equal(added.outcome, 'ready');
  const addressed = added.item;
  assert.equal(addressed.contact.email, recipient);
  assert.equal(addressed.subject, edited.subject);
  assert.equal(addressed.body, edited.body);
  assert.equal(cases.draftRequests.length, 1);
  const manual = await prepare(second, { env: { OPENAI_API_KEY: undefined } });
  assert.equal(manual.domain, null);
  assert.equal(manual.subject, '');
  assert.match(manual.notice, /draft|write/i);
  assert.equal((await edit(manual)).notice, null);
  assert.notEqual(manual.listingId, created.listingId);
  const changed = await saveResume(`${resumeText}\nRevised.`);
  assert.equal((await call(at(id, 'approve'), approval(addressed))).status, 409);
  assert.equal((await success(call(base, { listingId: await seed('unranked') }))).outcome, 'unavailable');
  await rank(changed.resume.id, [id]);
  assert.equal((await call(at(id, 'approve'), approval(addressed))).status, 409);
  const reviewed = await edit(addressed);
  cases.failOAuth = true;
  assert.equal((await call(at(id, 'approve'), approval(reviewed))).status, 503);
  assert.equal((await view(id)).status, 'draft');
  cases.failOAuth = false;
  assert.equal((await success(call(at(id, 'approve'), approval(reviewed)))).status, 'scheduled');
  await success(call(at(id, 'cancel'), { revision: reviewed.revision }));
});

test('a strong fit outside the drafting skill list still gets a reviewable email', async t => {
  const cases = providers(t);
  const id = await seed('unlisted-skill', {
    title: 'Streaming Platform Engineer',
    description: 'Build and operate event pipelines using Kafka Streams.',
  });
  const { resume } = await saveResume('Built and operated event pipelines using Kafka Streams.');
  const { results } = await rank(resume.id, [id]);
  assert.equal(results[0].decision, 'strong');

  const created = await prepare(id);
  assert.match(created.subject, /Streaming Platform Engineer/, created.notice ?? undefined);
  assert.match(created.body, /Streaming Platform Engineer/);
  assert.doesNotMatch(created.body, /Kafka|built|operated|experience/i);
  assert.equal(cases.draftRequests.length, 0);
  assert.deepEqual(await view(id), created);
});

test('legacy blank drafts recover and regeneration preserves saved work', { timeout: 5_000 }, async t => {
  const cases = providers(t);
  const id = await seed('legacy-no-skills', {
    title: 'Streaming Platform Engineer',
    description: 'Build and operate event pipelines using Kafka Streams.',
  });
  const privateResume = 'Private Person, private@example.test. Built and operated event pipelines using Kafka Streams.';
  const { resume } = await saveResume(privateResume);
  await rank(resume.id, [id]);
  const original = await prepare(id);
  const legacyNotice = 'No matching skills were found in the saved résumé. You can write and save the draft yourself.';
  await DB.prepare("UPDATE job_outreach SET subject = '', body = '', notice = ? WHERE listing_id = ?")
    .bind(legacyNotice, id).run();

  const recovered = await prepare(id);
  assert.notEqual(recovered.revision, original.revision);
  assert.equal(recovered.status, 'draft');
  assert.match(recovered.subject, /Streaming Platform Engineer/);
  assert.match(recovered.body, /Streaming Platform Engineer/);
  assert.deepEqual(await view(id), recovered);
  assert.equal(cases.draftRequests.length, 0);

  cases.generate = () => ({ subject: 'A revised introduction', body: 'I would welcome a conversation about the role.' });
  const regenerated = await success(call(at(id, 'regenerate'), { revision: recovered.revision, instructions: '  Keep it concise  ' }));
  assert.notEqual(regenerated.revision, recovered.revision);
  assert.equal(regenerated.subject, 'A revised introduction');
  assert.equal(regenerated.body, 'I would welcome a conversation about the role.');
  assert.deepEqual(await view(id), regenerated);
  const request = cases.draftRequests.at(-1);
  const input = JSON.parse(JSON.parse(request).input);
  assert.equal(input.writingInstructions, 'Keep it concise');
  assert.deepEqual(input.demonstratedSkills, []);
  assert.doesNotMatch(request, /private@example\.test|Kafka Streams/);

  const saved = await edit(regenerated, { subject: 'My saved subject', body: 'My saved message.' });
  cases.generate = () => Response.json({ error: 'unavailable' }, { status: 503 });
  assert.equal((await call(at(id, 'regenerate'), { revision: saved.revision })).status, 502);
  assert.equal('writingInstructions' in JSON.parse(JSON.parse(cases.draftRequests.at(-1)).input), false);
  assert.deepEqual(await view(id), saved);
  assert.equal((await call(at(id, 'regenerate'), { revision: regenerated.revision })).status, 409);

  const generating = Promise.withResolvers();
  const paused = Promise.withResolvers();
  cases.generate = async () => {
    generating.resolve();
    await paused.promise;
    return { subject: 'Late generated subject', body: 'Late generated message.' };
  };
  const pending = call(at(id, 'regenerate'), { revision: saved.revision });
  await generating.promise;
  const edited = await edit(saved, { subject: 'Edited while generating', body: 'Keep this operator edit.' }).finally(() => paused.resolve());
  assert.equal((await pending).status, 409);
  assert.deepEqual(await view(id), edited);
  assert.deepEqual(cases.lookups, []);
  assert.equal(cases.oauthCalls, 0);
  assert.deepEqual(cases.sends, []);
});

test('approval is exact, at one future instant, and one claim wins against cancellation', async t => {
  const cases = providers(t);
  const ids = await Promise.all(['cancel-first', 'claim-first'].map(key => seed(key)));
  const { resume } = await saveResume(resumeText);
  await rank(resume.id, ids);
  const [first, second] = await Promise.all(ids.map(async id => edit(await addressedDraft(id))));
  const one = approval(first);
  const path = at(first.listingId, 'approve');
  const [left, right] = await Promise.all([success(call(path, one)), success(call(path, one))]);
  assert.deepEqual(left.approval, right.approval);
  assert.equal(left.status, 'scheduled');
  assert.equal((await call(path, { ...one, body: 'different' })).status, 409);
  const changed = await edit(left, { ...draft, body: 'Revised by the operator.' });
  assert.equal(changed.status, 'draft');
  assert.equal((await call(path, one)).status, 409);
  const scheduled = await success(call(path, approval(changed, one.schedule.sendAt)));
  assert.equal((await success(call(at(first.listingId, 'cancel'), { revision: scheduled.revision }))).status, 'cancelled');

  const two = approval(second, one.schedule.sendAt);
  await success(call(at(second.listingId, 'approve'), two));
  await dispatchJobOutreach(env, one.schedule.sendAt - 1);
  await dispatchJobOutreach({ ...env, JOB_OUTREACH_DISPATCH_ENABLED: undefined }, one.schedule.sendAt);
  assert.equal(cases.sends.length, 0);
  const accepted = Promise.withResolvers();
  const entered = Promise.withResolvers();
  cases.send = () => { entered.resolve(); return accepted.promise; };
  const firstClaim = dispatchJobOutreach(env, one.schedule.sendAt);
  const secondClaim = dispatchJobOutreach(env, one.schedule.sendAt);
  try {
    await Promise.race([entered.promise, Promise.all([firstClaim, secondClaim]).then(() => assert.fail('No Gmail submission'))]);
    assert.equal((await success(call(at(second.listingId, 'cancel'), { revision: second.revision }))).status, 'sending');
  } finally {
    accepted.resolve(Response.json({ id: 'mail-accepted' }));
    await Promise.all([firstClaim, secondClaim]);
  }
  assert.equal(cases.sends.length, 1);
  const [headers, body] = cases.sends[0].split('\r\n\r\n');
  assert.match(headers, /^From: operator@example\.test\r\nTo: recruiter@acme\.test\r\n/);
  assert.equal([...headers.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map(([, data]) => Buffer.from(data, 'base64').toString()).join(''), two.subject);
  assert.equal(Buffer.from(body, 'base64').toString(), two.body);
  assert.equal((await view(first.listingId)).status, 'cancelled');
  assert.equal((await view(second.listingId)).gmailId, 'mail-accepted');
});

test('uncertain and interrupted sends never retry; obsolete or rejected approvals are blocked', async t => {
  const cases = providers(t);
  const names = ['uncertain', 'interrupted', 'closed', 'overdue', 'rejected', 'changed-sender'];
  const ids = await Promise.all(names.map(key => seed(key)));
  const { resume } = await saveResume(resumeText);
  await rank(resume.id, ids);
  const sendAt = Math.ceil((Date.now() + 120_000) / 60_000) * 60_000;
  for (const [index, id] of ids.entries()) {
    const item = await edit(await addressedDraft(id));
    await success(call(at(id, 'approve'), approval(item, sendAt + index * 3_600_000)));
  }
  cases.send = () => Response.json({});
  await dispatchJobOutreach(env, sendAt);
  await dispatchJobOutreach(env, sendAt + 60_000);
  assert.equal(cases.sends.length, 1);
  const uncertain = await view(ids[0]);
  assert.equal(uncertain.status, 'needs_review');
  assert.equal((await call(at(ids[0], 'approve'), approval(uncertain))).status, 409);
  assert.equal((await success(call(at(ids[0], 'confirm-sent'), { revision: uncertain.revision }))).status, 'confirmed');

  await DB.prepare("UPDATE job_outreach SET status = 'sending', claim_at = ? WHERE listing_id = ?")
    .bind(sendAt + 3_600_000, ids[1]).run();
  await dispatchJobOutreach(env, sendAt + 3_600_000 + 10 * 60_000);
  assert.equal((await view(ids[1])).status, 'needs_review');
  await seed('closed', { status: 'closed' });
  await dispatchJobOutreach(env, sendAt + 2 * 3_600_000);
  assert.equal((await view(ids[2])).status, 'blocked');
  await dispatchJobOutreach(env, sendAt + 3 * 3_600_000 + 16 * 60_000);
  assert.equal((await view(ids[3])).status, 'blocked');
  assert.equal(cases.sends.length, 1);
  cases.send = () => Response.json({ error: 'not permitted' }, { status: 403 });
  await dispatchJobOutreach(env, sendAt + 4 * 3_600_000);
  assert.equal((await view(ids[4])).status, 'blocked');
  await dispatchJobOutreach({ ...env, GMAIL_FROM_EMAIL: 'other@example.test' }, sendAt + 5 * 3_600_000);
  assert.equal((await view(ids[5])).status, 'blocked');
  assert.equal(cases.sends.length, 2);
});

test('DST gaps and repeated local times have distinct resolutions', () => {
  assert.deepEqual(outreachTimes({ date: '2026-03-08', time: '02:30', zone: 'America/New_York' }), []);
  assert.deepEqual(outreachTimes({ date: '2026-11-01', time: '01:30', zone: 'America/New_York' }).map(item => [
    item.offsetMinutes, new Date(item.sendAt).toISOString(),
  ]), [[-240, '2026-11-01T05:30:00.000Z'], [-300, '2026-11-01T06:30:00.000Z']]);
});
