import { z } from 'zod';
import { JOB_COST_USD, PAGE_SIZE, jobListing, jobRoleTitles, jobsPage, jobsSearchFilters, type CityOption, type JobListing, type JobSearchFilters, type JobsPage } from '../shared/job-listings';
import type { IntegrationEnv } from './env';
import { detectIndiaPlaces, indiaCity, jobCities } from './india-job-places';
import { ApiError, json, readBody, requireSetting } from './http';

const provider = 'jobspipe';
const listingPageRequest = z.object({
  source: z.enum(['api', 'sql']),
  filters: jobsSearchFilters,
  city: z.string().trim().min(1).max(100).optional(),
  roleTitles: jobRoleTitles.optional(),
  searchId: z.uuid().optional(),
  page: z.number().int().nonnegative().max(Math.floor(Number.MAX_SAFE_INTEGER / PAGE_SIZE)).default(0),
});

const optionalText = z.string().nullish();
const providerPage = z.object({
  data: z.array(z.object({
    id: z.union([z.string().min(1), z.number().int()]),
    job_title: z.string(),
    company: optionalText,
    location: optionalText,
    date_posted: z.string().transform(value => value.slice(0, 10)).pipe(z.iso.date()),
    status: z.enum(['active', 'closed']),
    country_code: optionalText,
    country_codes: z.array(z.string()).nullish(),
    employment_statuses: z.array(z.string()).nullish(),
    sources: z.array(z.object({ provider: optionalText })).nullish(),
    description: optionalText,
    final_url: optionalText,
    url: optionalText,
    source_url: optionalText,
    salary_string: optionalText,
    salary_currency: optionalText,
    min_annual_salary: z.number().nullish(),
    max_annual_salary: z.number().nullish(),
  })).max(PAGE_SIZE),
  metadata: z.object({
    next_cursor: z.string().min(1).nullish(),
    total_results: z.number().int().nonnegative().nullish(),
  }),
});

type ProviderJob = z.infer<typeof providerPage>['data'][number];
type SavedPage = { next_cursor: string | null; response_json: string };

function titlesForSearch(filters: JobSearchFilters, roleTitles: string[] | undefined) {
  return roleTitles ?? (filters.title ? [filters.title] : []);
}

function companyKey(name: string) {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/\s+(inc|llc|ltd|limited|corp|corporation|gmbh|plc|group|holdings)$/, '');
}

function safeLink(...values: (string | null | undefined)[]) {
  for (const value of values) {
    const url = value && URL.parse(value);
    if (url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  }
  return null;
}

function formatSalary(row: ProviderJob) {
  if (row.salary_string?.trim()) return row.salary_string.trim();
  const { min_annual_salary: min, max_annual_salary: max, salary_currency: currency } = row;
  if (min == null && max == null) return null;
  const amount = min != null && max != null && min !== max
    ? min.toLocaleString('en-IN') + '–' + max.toLocaleString('en-IN')
    : (min ?? max)?.toLocaleString('en-IN');
  return [currency, amount, 'per year'].filter(Boolean).join(' ');
}

function normalizeJob(row: ProviderJob) {
  const employmentTypes = [...new Set((row.employment_statuses ?? []).map(value => {
    const normalized = value.toLowerCase().replace(/[\s_]+/g, '-');
    if (normalized === 'intern') return 'internship';
    if (normalized === 'contractor') return 'contract';
    if (normalized === 'temp') return 'temporary';
    return normalized;
  }))];
  const countries = [...new Set([...(row.country_codes ?? []), row.country_code ?? ''].filter(Boolean).map(code => code.toUpperCase()))];
  const source = row.sources?.find(item => item.provider)?.provider;
  const upstreamId = String(row.id);
  const detail: JobListing = {
    id: source ? JSON.stringify([source, upstreamId]) : upstreamId,
    title: row.job_title,
    company: row.company ?? null,
    location: row.location ?? null,
    status: row.status,
    postedOn: row.date_posted,
    employmentTypes,
    applyUrl: safeLink(row.final_url, row.url, row.source_url),
    description: row.description ?? null,
    salary: formatSalary(row),
  };
  return { detail, countries };
}

const savedScope = `
  WHERE provider = ? AND posted_on BETWEEN ? AND ?
    AND EXISTS (SELECT 1 FROM json_each(countries_json) WHERE value = ?)
`;
const savedOrder = ' ORDER BY posted_on DESC, provider_job_id ASC';

async function* scanSavedListings(db: D1Database, conditions: string, args: (string | number)[]) {
  const select = 'SELECT posted_on, provider_job_id, details_json FROM job_listings ' + conditions;
  const first = db.prepare(select + savedOrder + ' LIMIT 100');
  const next = db.prepare(select +
    ' AND (posted_on < ? OR (posted_on = ? AND provider_job_id > ?))' + savedOrder + ' LIMIT 100');
  let statement = first.bind(...args);
  while (true) {
    const { results } = await statement.all<{ posted_on: string; provider_job_id: string; details_json: string }>();
    for (const row of results) yield jobListing.parse(JSON.parse(row.details_json));
    const last = results.at(-1);
    if (!last || results.length < 100) return;
    statement = next.bind(...args, last.posted_on, last.posted_on, last.provider_job_id);
  }
}

export async function savedJobCitiesRoute(params: URLSearchParams, db: D1Database) {
  const filters = jobsSearchFilters.safeParse(Object.fromEntries(params));
  if (!filters.success) throw new ApiError(422, filters.error.issues[0].message);
  const { country, fromDate, toDate } = filters.data;
  const found = new Map<string, CityOption>();
  if (country === 'IN') {
    for await (const listing of scanSavedListings(db, savedScope, [provider, fromDate, toDate, country])) {
      for (const name of jobCities(listing)) {
        const city = indiaCity(name);
        if (city) found.set(city.name, city);
      }
    }
  }
  return json({ cities: [...found.values()].sort((a, b) => a.name.localeCompare(b.name)) });
}

async function searchSaved(db: D1Database, filters: JobSearchFilters, titles: string[], page: number, city?: string): Promise<JobsPage> {
  const offset = page * PAGE_SIZE;
  const company = companyKey(filters.company);
  const titleTerms = JSON.stringify(titles.map(title => title.toLowerCase()));
  const conditions = savedScope + `
      AND (? = '' OR company_key = ? OR instr(company_key, ? || ' ') = 1)
      AND (? = 0 OR EXISTS (SELECT 1 FROM json_each(?) WHERE instr(title_key, value) > 0))
      AND (? = '' OR EXISTS (SELECT 1 FROM json_each(employment_types_json) WHERE value = ?))
  `;
  const args = [provider, filters.fromDate, filters.toDate, filters.country, company, company, company,
    titles.length, titleTerms, filters.employmentType, filters.employmentType];
  if (city) {
    const jobs: JobListing[] = [];
    let total = 0;
    for await (const listing of scanSavedListings(db, conditions, args)) {
      if (!jobCities(listing).has(city)) continue;
      if (total >= offset && jobs.length < PAGE_SIZE) jobs.push(listing);
      total++;
    }
    const fetched = Math.min(total, offset + jobs.length);
    return jobsPage.parse({ jobs, source: 'sql', total, page, fetched, costUsd: 0, nextPage: fetched < total ? page + 1 : null });
  }
  const [count, list] = await db.batch<{ total: number; details_json: string }>([
    db.prepare('SELECT count(*) AS total FROM job_listings ' + conditions).bind(...args),
    db.prepare('SELECT details_json FROM job_listings ' + conditions +
      savedOrder + ' LIMIT ? OFFSET ?').bind(...args, PAGE_SIZE, offset),
  ]);
  const total = count.results[0]?.total ?? 0;
  const fetched = Math.min(total, offset + list.results.length);
  return jobsPage.parse({
    jobs: list.results.map(row => JSON.parse(row.details_json)),
    source: 'sql', total, page, fetched, costUsd: 0, nextPage: fetched < total ? page + 1 : null,
  });
}

async function requestPage(env: IntegrationEnv, filters: JobSearchFilters, titles: string[], cursor: string | null, key: string) {
  const token = requireSetting(env.TREG_TOKEN, 'TREG_TOKEN');
  const headers = new Headers({
    'Content-Type': 'application/json',
    'Cache-Control': 'no-cache',
    'X-Treg-Token': token,
    'Idempotency-Key': key,
    'X-Treg-Route-Max-Cost': (PAGE_SIZE * JOB_COST_USD).toFixed(5),
  });
  if (env.TREG_ORG?.trim()) headers.set('X-Treg-Org', env.TREG_ORG.trim());
  let response: Response;
  try {
    response = await fetch('https://treg.to/call/jobspipe.jobs.search', {
      method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(25_000),
      body: JSON.stringify({
        job_country_code_or: [filters.country],
        posted_at_gte: filters.fromDate,
        posted_at_lte: filters.toDate,
        status: 'any',
        include_total_results: true,
        include_technologies: false,
        limit: PAGE_SIZE,
        ...(filters.company ? { company_name_or: [filters.company] } : {}),
        ...(titles.length ? { job_title_or: titles } : {}),
        ...(filters.employmentType ? { employment_type_or: [filters.employmentType] } : {}),
        ...(cursor ? { cursor } : {}),
      }),
    });
  } catch {
    throw new ApiError(502, 'Treg could not be reached. Retry this page.');
  }
  if (!response.ok || response.headers.get('X-Treg-Upstream-Failed') === '1') {
    await response.body?.cancel();
    if (response.status === 402) throw new ApiError(402, 'Treg could not reserve the cost of this page. Check your balance and limits.');
    if (response.status === 429) throw new ApiError(429, 'Treg rate limit reached. Retry this page shortly.');
    if (response.status === 401 || response.status === 403) throw new ApiError(502, 'Treg rejected the server token. Check the token and team.');
    throw new ApiError(502, `Treg search failed (HTTP ${response.status}).`);
  }
  const result = providerPage.safeParse(await response.json().catch(() => null));
  if (!result.success) throw new ApiError(502, 'Treg returned an invalid job search page.');
  const costHeader = response.headers.get('X-Treg-Cost-Micro');
  const cost = costHeader === null ? NaN : Number(costHeader) / 1_000_000;
  return { result: result.data, costUsd: Number.isFinite(cost) && cost >= 0 ? cost : null };
}

async function searchTreg(env: IntegrationEnv, filters: JobSearchFilters, roleTitles: string[] | undefined, searchId: string, page: number): Promise<JobsPage> {
  const db = env.DB;
  // When roleTitles is absent, keep the serialized filters of existing search checkpoints.
  const filtersJson = JSON.stringify({ ...filters, roleTitles });
  if (page === 0) {
    await db.prepare('INSERT INTO job_listing_searches (id, filters_json) VALUES (?, ?) ON CONFLICT(id) DO NOTHING')
      .bind(searchId, filtersJson).run();
  }
  const search = await db.prepare('SELECT filters_json FROM job_listing_searches WHERE id = ?').bind(searchId).first<string>('filters_json');
  if (!search || search !== filtersJson) throw new ApiError(409, 'Start a new search to use different filters.');

  const findPage = (number: number) => db.prepare(
    'SELECT next_cursor, response_json FROM job_listing_search_pages WHERE search_id = ? AND page = ?'
  ).bind(searchId, number).first<SavedPage>();
  const cached = await findPage(page);
  if (cached) return jobsPage.parse({ ...JSON.parse(cached.response_json), source: 'sql', costUsd: 0 });

  const previous = page ? await findPage(page - 1) : null;
  if (page && !previous?.next_cursor) throw new ApiError(409, 'Load the previous page first.');
  const previousPage = previous ? jobsPage.parse(JSON.parse(previous.response_json)) : null;
  const startedAt = Date.now();
  const { result, costUsd } = await requestPage(
    env, filters, titlesForSearch(filters, roleTitles), previous?.next_cursor ?? null, `heracles-jobs-${searchId}-${page}`,
  );
  const cursor = result.metadata.next_cursor ?? null;
  if (cursor && await db.prepare('SELECT 1 FROM job_listing_search_pages WHERE search_id = ? AND next_cursor = ? LIMIT 1')
    .bind(searchId, cursor).first()) {
    const concurrent = await findPage(page);
    if (concurrent) return jobsPage.parse({ ...JSON.parse(concurrent.response_json), source: 'sql', costUsd: 0 });
    throw new ApiError(502, 'Treg sent a repeated page cursor. Start a new search to continue.');
  }

  const jobs = result.data.map(normalizeJob);
  const receipt = jobsPage.parse({
    jobs: jobs.map(item => item.detail), source: 'api', page, costUsd,
    total: result.metadata.total_results ?? previousPage?.total ?? null,
    fetched: (previousPage?.fetched ?? 0) + jobs.length,
    nextPage: cursor ? page + 1 : null,
  });
  const saveListing = db.prepare(`
    INSERT INTO job_listings
      (provider, provider_job_id, posted_on, company_key, title_key, countries_json, employment_types_json, details_json, fetched_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (
      SELECT 1 FROM job_listing_search_pages WHERE search_id = ? AND page = ?
    )
    ON CONFLICT(provider, provider_job_id) DO UPDATE SET
      posted_on = excluded.posted_on, company_key = excluded.company_key, title_key = excluded.title_key,
      countries_json = excluded.countries_json, employment_types_json = excluded.employment_types_json,
      details_json = excluded.details_json, fetched_at = excluded.fetched_at
    WHERE excluded.fetched_at >= job_listings.fetched_at
  `);
  await db.batch([
    ...jobs.map(({ detail, countries }) => saveListing.bind(
      provider, detail.id, detail.postedOn, companyKey(detail.company ?? ''), detail.title.toLowerCase(),
      JSON.stringify(countries), JSON.stringify(detail.employmentTypes), JSON.stringify(detail), startedAt, searchId, page,
    )),
    db.prepare(`
      INSERT INTO job_listing_search_pages (search_id, page, next_cursor, response_json)
      VALUES (?, ?, ?, ?) ON CONFLICT(search_id, page) DO NOTHING
    `).bind(searchId, page, cursor, JSON.stringify(receipt)),
  ]);
  return receipt;
}

export async function jobListingsSearchRoute(request: Request, env: IntegrationEnv) {
  const parsed = listingPageRequest.safeParse(await readBody(request));
  if (!parsed.success) throw new ApiError(422, parsed.error.issues[0].message);
  const { source, filters, roleTitles, searchId, page, city } = parsed.data;
  const cityOption = city ? indiaCity(city) : undefined;
  if (city && (source !== 'sql' || filters.country !== 'IN' || !cityOption)) {
    throw new ApiError(422, 'Choose an Indian city for a saved jobs search.');
  }
  if (source === 'sql') return json(await searchSaved(env.DB, filters, titlesForSearch(filters, roleTitles), page, cityOption?.name));
  if (!searchId) throw new ApiError(422, 'A search ID is required for a Treg search.');
  return json(await searchTreg(env, filters, roleTitles, searchId, page));
}

export async function savedJobListings(db: D1Database, ids: string[]) {
  const rows = await db.prepare(`
    SELECT details_json FROM job_listings
    WHERE provider = ? AND provider_job_id IN (SELECT value FROM json_each(?))
  `).bind(provider, JSON.stringify(ids)).all<{ details_json: string }>();
  return rows.results.map(row => jobListing.parse(JSON.parse(row.details_json)));
}

export async function jobListingRoute(encodedId: string, db: D1Database) {
  let id: string;
  try {
    id = decodeURIComponent(encodedId);
  } catch {
    throw new ApiError(400, 'Invalid job ID.');
  }
  const row = await db.prepare('SELECT details_json FROM job_listings WHERE provider = ? AND provider_job_id = ?')
    .bind(provider, id).first<string>('details_json');
  if (!row) throw new ApiError(404, 'Job posting not found.');
  const listing = jobListing.parse(JSON.parse(row));
  return json({ ...listing, indiaPlaces: detectIndiaPlaces(listing.description) });
}
