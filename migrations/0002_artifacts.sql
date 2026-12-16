ALTER TABLE outreach_cases ADD COLUMN qualified_at TEXT;

CREATE TABLE artifact_revisions (
    id TEXT PRIMARY KEY NOT NULL,
    company_id TEXT NOT NULL REFERENCES outreach_cases(company_id),
    filename TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    approved_at TEXT,
    share_hash TEXT UNIQUE,
    CHECK (share_hash IS NULL OR approved_at IS NOT NULL)
) STRICT;

CREATE INDEX artifact_revisions_by_case ON artifact_revisions (company_id, created_at DESC);
