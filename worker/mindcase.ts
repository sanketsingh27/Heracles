import { z } from 'zod';
import { founderProfile, fundingBatch, type FundingBatch } from '../shared/cases';
import { importFunding } from './cases';
import { ApiError, providerJson } from './http';

const api = 'https://api.mindcase.co/v1';
const stages = ['Seed', 'Pre-Series A', 'Series A'];
const job = z.object({
  job_id: z.string().min(1).optional(),
  status: z.enum(['queued', 'running', 'completed', 'failed', 'cancelled', 'rejected_balance']),
  stop_reason: z.string().nullish(),
  truncated: z.boolean().optional(),
  row_count: z.number().int().nonnegative().optional(),
  data: z.array(z.unknown()).optional(),
});
const round = z.object({
  roundId: z.string().trim().min(1).max(128),
  companyId: z.string().trim().min(1).max(128),
  date: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  stage: z.string().trim().min(1).max(160),
  amountUsd: z.number().nonnegative().max(Number.MAX_SAFE_INTEGER).nullish(),
});
const storedCompany = fundingBatch.shape.companies.element;
const company = storedCompany.extend({
  status: z.string(),
  hqCountry: z.string(),
  founders: z.array(founderProfile.shape.name).nullish(),
});
const founder = z.object({
  companyId: storedCompany.shape.companyId,
  founder: founderProfile.shape.name,
  linkedinUrl: founderProfile.shape.linkedin.optional(),
});

function invalid(): never {
  throw new ApiError(502, 'Mindcase returned an invalid or incomplete result.');
}

async function run(key: string, endpoint: string, params: object, deadline: number): Promise<unknown[]> {
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const request = async (url: string, init: RequestInit = {}) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new ApiError(504, 'Mindcase funding sync timed out.');
    const result = job.safeParse(await providerJson('Mindcase', url, {
      ...init, headers, signal: AbortSignal.timeout(Math.min(remaining, 20_000)),
    }));
    if (!result.success) return invalid();
    return result.data;
  };
  let result = await request(`${api}/data/india-funding/${endpoint}/run?wait=true&wait_timeout=15`, {
    method: 'POST', body: JSON.stringify({ params }),
  });
  const id = result.job_id;
  while (true) {
    if (result.status === 'failed' || result.status === 'cancelled' || result.status === 'rejected_balance') {
      throw new ApiError(502, `Mindcase funding job ${result.status}.`);
    }
    if (result.status === 'completed') {
      if (result.stop_reason && result.stop_reason !== 'completed' && result.stop_reason !== 'no_results') return invalid();
      if (!result.truncated) {
        if (!result.data || (result.row_count !== undefined && result.row_count !== result.data.length)) return invalid();
        return result.data;
      }
    }
    if (!id) return invalid();
    if (result.status !== 'completed') {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new ApiError(504, 'Mindcase funding sync timed out.');
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, Math.min(2_000, remaining));
      await promise;
    }
    result = await request(`${api}/jobs/${encodeURIComponent(id)}/results`);
    // The results endpoint returns all rows, never another truncated page.
    if (result.status === 'completed' && result.truncated) return invalid();
  }
}

async function fetchFounderProfiles(key: string, companies: Map<string, z.infer<typeof company>>, deadline: number) {
  try {
    const rows = z.array(founder).parse(await run(key, 'founders', { companyIds: [...companies.keys()] }, deadline));
    const byCompany = new Map<string, Map<string, z.infer<typeof founderProfile>>>();
    for (const [id, item] of companies) {
      byCompany.set(id, new Map(item.founders?.map(name => [name.toLowerCase(), { name, linkedin: null }])));
    }
    for (const row of rows) {
      const profiles = byCompany.get(row.companyId);
      if (!profiles) return invalid();
      const nameKey = row.founder.toLowerCase();
      if (row.linkedinUrl || !profiles.has(nameKey)) {
        profiles.set(nameKey, { name: row.founder, linkedin: row.linkedinUrl || null });
      }
    }
    return byCompany;
  } catch (error) {
    console.warn('Mindcase founder profiles could not be refreshed:', error instanceof Error ? error.name : typeof error);
    return null;
  }
}

export async function syncFunding(db: D1Database, key: string) {
  const now = new Date();
  const toDate = now.toISOString().slice(0, 7);
  const fromDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1)).toISOString().slice(0, 7);
  const deadline = Date.now() + 120_000;
  const parsedRounds = z.array(round).safeParse(await run(key, 'rounds', { fromDate, toDate, stages }, deadline));
  if (!parsedRounds.success) return invalid();
  const rounds = parsedRounds.data;
  const roundIds = new Set<string>();
  for (const item of rounds) {
    if (roundIds.has(item.roundId) || item.date < fromDate || item.date > toDate || !stages.some(stage => stage.toLowerCase() === item.stage.toLowerCase())) return invalid();
    roundIds.add(item.roundId);
  }
  if (!rounds.length) return { roundsRead: 0, casesAdded: 0, refreshedCompanyIds: [] };
  const companyIds = [...new Set(rounds.map(item => item.companyId))];
  const parsedCompanies = z.array(company).safeParse(await run(key, 'companies', { companyIds, status: 'live', hqCountry: 'India' }, deadline));
  if (!parsedCompanies.success) return invalid();
  const requested = new Set(companyIds);
  const companies = new Map<string, z.infer<typeof company>>();
  for (const item of parsedCompanies.data) {
    if (!requested.has(item.companyId) || companies.has(item.companyId) || item.status.toLowerCase() !== 'live' || item.hqCountry.toLowerCase() !== 'india') return invalid();
    companies.set(item.companyId, item);
  }
  const matchedRounds = rounds.filter(item => companies.has(item.companyId));
  const profiles = companies.size ? await fetchFounderProfiles(key, companies, deadline) : null;
  const batches: FundingBatch[] = [];
  for (let offset = 0; offset < matchedRounds.length; offset += 250) {
    const chunk = matchedRounds.slice(offset, offset + 250);
    const ids = new Set(chunk.map(item => item.companyId));
    const batch = fundingBatch.safeParse({
      companies: [...ids].map(id => {
        const saved = profiles?.get(id);
        return { ...companies.get(id), founderProfiles: saved?.size ? [...saved.values()] : undefined };
      }),
      rounds: chunk,
    });
    if (!batch.success) return invalid();
    batches.push(batch.data);
  }
  let casesAdded = 0;
  for (const batch of batches) casesAdded += (await importFunding(db, batch)).casesAdded;
  return { roundsRead: rounds.length, casesAdded, refreshedCompanyIds: [...companies.keys()] };
}
