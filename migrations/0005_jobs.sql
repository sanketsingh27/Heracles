CREATE TABLE jobs (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL REFERENCES outreach_cases(company_id),
    kind TEXT NOT NULL CHECK (kind IN ('research', 'artifact')),
    brief TEXT NOT NULL,
    evidence TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    lease_token TEXT,
    lease_expires_at INTEGER,
    result TEXT,
    error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT
) STRICT;
CREATE INDEX jobs_by_case ON jobs (company_id, created_at DESC);
CREATE INDEX jobs_claim ON jobs (status, created_at);
