import { caseList, type FundingBatch } from '../shared/cases';

export async function listCases(db: D1Database) {
  const { results } = await db.prepare(`
    SELECT c.id AS companyId, c.name, c.website, c.sector, c.description, c.company_linkedin AS companyLinkedin,
           c.founders AS foundersJson,
           r.round_month AS roundMonth, r.stage, r.amount_usd AS amountUsd, o.status
    FROM outreach_cases o
    JOIN companies c ON c.id = o.company_id
    JOIN funding_rounds r ON r.id = (
      SELECT id FROM funding_rounds WHERE company_id = c.id ORDER BY round_month DESC, id DESC LIMIT 1
    )
    ORDER BY r.round_month DESC, c.name COLLATE NOCASE, c.id
  `).all<{ foundersJson: string | null }>();
  return caseList.parse(results.map(({ foundersJson, ...item }) => ({ ...item, founders: JSON.parse(foundersJson ?? '[]') })));
}

export async function importFunding(db: D1Database, batch: FundingBatch) {
  const rounds = JSON.stringify(batch.rounds);
  const [, , cases] = await db.batch([
    db.prepare(`
      INSERT INTO companies (id, name, website, sector, description, company_linkedin, founders)
      SELECT value ->> '$.companyId', value ->> '$.company',
             NULLIF(value ->> '$.website', ''), value ->> '$.sector',
             NULLIF(value ->> '$.description', ''), NULLIF(value ->> '$.companyLinkedin', ''), value ->> '$.founderProfiles'
      FROM json_each(?) WHERE true
      ON CONFLICT(id) DO UPDATE SET name = excluded.name,
        website = COALESCE(excluded.website, companies.website),
        sector = COALESCE(excluded.sector, companies.sector),
        description = COALESCE(excluded.description, companies.description),
        company_linkedin = COALESCE(excluded.company_linkedin, companies.company_linkedin),
        founders = COALESCE(excluded.founders, companies.founders)
    `).bind(JSON.stringify(batch.companies)),
    db.prepare(`
      INSERT INTO funding_rounds (id, company_id, round_month, stage, amount_usd)
      SELECT value ->> '$.roundId', value ->> '$.companyId', value ->> '$.date',
             value ->> '$.stage', value ->> '$.amountUsd'
      FROM json_each(?) WHERE true
      ON CONFLICT(id) DO UPDATE SET round_month = excluded.round_month, stage = excluded.stage,
        amount_usd = COALESCE(excluded.amount_usd, funding_rounds.amount_usd)
      WHERE funding_rounds.company_id = excluded.company_id
    `).bind(rounds),
    db.prepare(`
      INSERT INTO outreach_cases (company_id)
      SELECT DISTINCT r.company_id FROM json_each(?) j
      JOIN funding_rounds r ON r.id = j.value ->> '$.roundId'
      WHERE true ON CONFLICT(company_id) DO NOTHING
    `).bind(rounds),
  ]);
  return { casesAdded: cases.meta.changes, roundsRead: batch.rounds.length };
}
