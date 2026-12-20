CREATE TABLE job_fit_decisions (
    resume_id TEXT NOT NULL,
    listing_id TEXT NOT NULL,
    input_digest TEXT NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('strong', 'possible', 'skip')),
    reason TEXT NOT NULL,
    PRIMARY KEY (resume_id, listing_id, input_digest)
) STRICT, WITHOUT ROWID;
