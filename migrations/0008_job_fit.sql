CREATE TABLE job_fit_runs (
    id TEXT PRIMARY KEY NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed')),
    resume TEXT,
    listings_json TEXT,
    lease_token TEXT,
    expires_at INTEGER NOT NULL,
    results_json TEXT,
    error TEXT,
    created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX job_fit_claim ON job_fit_runs (status, created_at);
