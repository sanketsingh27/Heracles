CREATE TABLE job_outreach_draft_first (
    listing_id TEXT PRIMARY KEY NOT NULL,
    job_title TEXT NOT NULL,
    company TEXT NOT NULL,
    domain TEXT,
    apply_url TEXT,
    contact_json TEXT CHECK (contact_json IS NULL OR json_valid(contact_json)),
    recipient TEXT,
    revision TEXT NOT NULL,
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    notice TEXT,
    status TEXT NOT NULL CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'cancelled', 'blocked', 'needs_review', 'confirmed')),
    approval_json TEXT CHECK (approval_json IS NULL OR json_valid(approval_json)),
    send_at INTEGER,
    fit_resume_id TEXT NOT NULL,
    fit_input_digest TEXT NOT NULL,
    claim_at INTEGER,
    sent_at INTEGER,
    gmail_id TEXT,
    confirmed_at INTEGER,
    reason TEXT,
    CHECK ((domain IS NULL AND contact_json IS NULL AND recipient IS NULL) OR
           (domain IS NOT NULL AND contact_json IS NOT NULL AND recipient IS NOT NULL)),
    CHECK (status IN ('draft', 'cancelled') OR (domain IS NOT NULL AND contact_json IS NOT NULL AND recipient IS NOT NULL))
) STRICT;

INSERT INTO job_outreach_draft_first SELECT * FROM job_outreach;
DROP TABLE job_outreach;
ALTER TABLE job_outreach_draft_first RENAME TO job_outreach;
CREATE INDEX job_outreach_due ON job_outreach (status, send_at);
