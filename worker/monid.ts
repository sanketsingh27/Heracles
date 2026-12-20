import { z } from 'zod';
import { contact } from '../shared/contacts';
import type { IntegrationEnv } from './env';
import { ApiError, json, providerJson, readBody, requireSetting } from './http';

const requestSchema = z.object({ role: z.string().trim().min(1).max(200) });
const runSchema = z.object({
  runId: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  status: z.enum(['READY', 'RUNNING', 'COMPLETED', 'FAILED']),
  output: z.unknown().optional(),
  providerResponse: z.object({ httpStatus: z.number().int() }).nullable().optional(),
});
const personSchema = z.object({
  name: z.string().nullish(), title: z.string().nullish(), company: z.string().nullish(), linkedinUrl: z.string().nullish(), location: z.string().nullish(),
});
const searchSchema = z.object({ people: z.array(personSchema) });
const emailSchema = z.object({
  email: z.string().nullable(), verified: z.boolean(),
  employer: z.object({ domain: z.string().nullable() }).nullable(),
});

// Monid's public find-me-customers skill documents these inputs and output fields.
async function run(key: string, endpoint: '/free/linkedin/search' | '/free/people/enrich', input: object) {
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const signal = AbortSignal.timeout(90_000);
  let result = runSchema.safeParse(await providerJson('Monid', 'https://api.monid.ai/v1/run', {
    method: 'POST', headers, signal, body: JSON.stringify({ provider: 'sft', endpoint, input }),
  }));
  while (result.success && (result.data.status === 'READY' || result.data.status === 'RUNNING')) {
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 2000);
    await promise;
    if (signal.aborted) throw new ApiError(504, 'Monid lookup timed out. Try again.');
    result = runSchema.safeParse(await providerJson('Monid', `https://api.monid.ai/v1/runs/${result.data.runId}`, { headers, signal }));
  }
  if (result.success && result.data.providerResponse?.httpStatus === 429) {
    throw new ApiError(429, 'Monid free quota reached. Try again after the quota resets; no paid lookup was attempted.');
  }
  if (!result.success || result.data.status !== 'COMPLETED' || !result.data.providerResponse) {
    throw new ApiError(502, 'Monid did not return a completed result. Try again.');
  }
  const status = result.data.providerResponse.httpStatus;
  if (status === 404) return null;
  if (status !== 200) throw new ApiError(502, `Monid lookup failed (provider HTTP ${status}). Try again.`);
  return result.data.output;
}

function normalized(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function websiteDomain(website: string | null) {
  if (!website) return null;
  try {
    return new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

const publicMailDomains: Record<string, true> = Object.fromEntries([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.co.uk', 'ymail.com',
  'hotmail.com', 'outlook.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'mac.com',
  'aol.com', 'proton.me', 'protonmail.com', 'pm.me', 'mail.com', 'gmx.com', 'gmx.net',
  'zoho.com', 'yandex.com', 'yandex.ru', 'qq.com', '163.com', 'fastmail.com', 'hey.com',
].map(domain => [domain, true]));

export async function findOutreachContact(key: string, company: string, domain: string, title: string, location: string | null) {
  if (publicMailDomains[domain]) return null;
  const terms = title.toLowerCase().match(/[a-z0-9+#.]{3,}/g)?.filter(word =>
    !['senior', 'junior', 'lead', 'staff', 'principal', 'associate', 'manager', 'remote', 'the', 'and', 'for'].includes(word)) ?? [];
  const searches = [
    { title: `${title} recruiter`, location, recruiter: true },
    { title: `${title} manager`, location: null, recruiter: false },
  ];
  let enrichments = 0;
  for (const search of searches) {
    const searchLimit = search.recruiter ? 3 : 6;
    const output = await run(key, '/free/linkedin/search', {
      title: search.title, company, ...(search.location ? { location: search.location } : {}), limit: 10,
    });
    if (output === null) continue;
    const people = searchSchema.safeParse(output);
    if (!people.success) throw new ApiError(502, 'Monid returned an unrecognized people search result.');
    for (const person of people.data.people.slice(0, 10)) {
      if (!person.name || !person.title || !person.company || !person.linkedinUrl ||
          normalized(person.company) !== normalized(company)) continue;
      const role = person.title.toLowerCase();
      if (search.recruiter ? !/\b(recruiter|recruiting|talent acquisition)\b/i.test(role) ||
        !(terms.some(term => role.includes(term)) || Boolean(location && person.location &&
          normalized(person.location).includes(normalized(location)))) :
        !/\b(manager|director|head|lead|vp|vice president)\b/i.test(role) || !terms.some(term => role.includes(term))) continue;
      const profile = contact.shape.profileUrl.safeParse(person.linkedinUrl);
      if (!profile.success) continue;
      if (enrichments >= searchLimit) break;
      enrichments++;
      const result = await run(key, '/free/people/enrich', { url: profile.data });
      if (result === null) continue;
      const email = emailSchema.safeParse(result);
      if (!email.success) throw new ApiError(502, 'Monid returned an unrecognized email result.');
      if (!email.data.verified || !email.data.email || !email.data.employer?.domain ||
          email.data.employer.domain.toLowerCase().replace(/^www\./, '') !== domain ||
          email.data.email.split('@')[1]?.toLowerCase() !== domain) continue;
      const verified = contact.safeParse({ name: person.name, role: person.title, email: email.data.email,
        profileUrl: profile.data, verifiedAt: new Date().toISOString() });
      if (verified.success) return verified.data;
    }
  }
  return null;
}

export async function contactRoute(request: Request, env: IntegrationEnv, companyId: string): Promise<Response> {
  const company = await env.DB.prepare(`
    SELECT c.name, c.website, o.qualified_at AS qualifiedAt, o.status
    FROM companies c JOIN outreach_cases o ON o.company_id = c.id WHERE c.id = ?
  `).bind(companyId).first<{ name: string; website: string | null; qualifiedAt: string | null; status: string }>();
  if (!company) throw new ApiError(404, 'Company case not found.');
  if (request.method === 'GET') {
    const stored = await env.DB.prepare(`
      SELECT name, role, email, profile_url AS profileUrl, verified_at AS verifiedAt
      FROM verified_contacts WHERE company_id = ?
    `).bind(companyId).first();
    return json(stored ? contact.parse(stored) : null);
  }
  if (request.method !== 'POST') throw new ApiError(405, 'Method not allowed.');
  if (!company.qualifiedAt || company.status === 'skipped') throw new ApiError(409, 'Qualify this company before looking up a contact.');
  const body = requestSchema.safeParse(await readBody(request));
  if (!body.success) throw new ApiError(400, 'Provide a non-empty role of at most 200 characters.');
  const domain = websiteDomain(company.website);
  if (!domain) throw new ApiError(409, 'Add a company website before looking up a verified work email.');
  const key = requireSetting(env.MONID_API_KEY, 'MONID_API_KEY');
  const search = await run(key, '/free/linkedin/search', { title: body.data.role, company: company.name, limit: 10 });
  if (search === null) return json(null);
  const people = searchSchema.safeParse(search);
  if (!people.success) throw new ApiError(502, 'Monid returned an unrecognized people search result.');
  for (const person of people.data.people) {
    if (!person.name || !person.title || !person.company || !person.linkedinUrl ||
        normalized(person.company) !== normalized(company.name) || normalized(person.title) !== normalized(body.data.role)) continue;
    const profile = contact.shape.profileUrl.safeParse(person.linkedinUrl);
    if (!profile.success) continue;
    const result = await run(key, '/free/people/enrich', { url: profile.data });
    if (result === null) continue;
    const email = emailSchema.safeParse(result);
    if (!email.success) throw new ApiError(502, 'Monid returned an unrecognized email result.');
    if (!email.data.verified || !email.data.email || !email.data.employer?.domain ||
        email.data.employer.domain.toLowerCase().replace(/^www\./, '') !== domain ||
        email.data.email.split('@')[1]?.toLowerCase() !== domain) continue;
    const verified = contact.safeParse({ name: person.name, role: person.title, email: email.data.email, profileUrl: profile.data, verifiedAt: new Date().toISOString() });
    if (!verified.success) continue;
    const saved = await env.DB.prepare(`
      INSERT INTO verified_contacts (company_id, name, role, email, profile_url, verified_at)
      SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (
        SELECT 1 FROM outreach_cases WHERE company_id = ? AND qualified_at IS NOT NULL AND status != 'skipped'
      )
      ON CONFLICT(company_id) DO UPDATE SET name = excluded.name, role = excluded.role,
        email = excluded.email, profile_url = excluded.profile_url, verified_at = excluded.verified_at
    `).bind(companyId, verified.data.name, verified.data.role, verified.data.email, verified.data.profileUrl, verified.data.verifiedAt, companyId).run();
    if (!saved.meta.changes) throw new ApiError(409, 'This company is no longer qualified.');
    return json(verified.data);
  }
  return json(null);
}
