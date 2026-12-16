CREATE TABLE companies (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    website TEXT,
    sector TEXT
) STRICT;

CREATE TABLE funding_rounds (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL REFERENCES companies(id),
    round_month TEXT NOT NULL,
    stage TEXT NOT NULL,
    amount_usd REAL,
    first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE INDEX funding_rounds_by_company ON funding_rounds (company_id, round_month DESC, id DESC);

CREATE TABLE outreach_cases (
    company_id TEXT PRIMARY KEY NOT NULL REFERENCES companies(id),
    status TEXT NOT NULL DEFAULT 'needs_research' CHECK (status IN ('needs_research', 'skipped')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
