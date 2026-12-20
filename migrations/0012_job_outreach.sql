CREATE TABLE job_outreach (
    listing_id TEXT PRIMARY KEY NOT NULL,
    job_title TEXT NOT NULL,
    company TEXT NOT NULL,
    domain TEXT NOT NULL,
    apply_url TEXT,
    contact_json TEXT NOT NULL CHECK (json_valid(contact_json)),
    recipient TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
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
    reason TEXT
) STRICT;

CREATE INDEX job_outreach_due ON job_outreach (status, send_at);
CREATE INDEX job_outreach_recipient ON job_outreach (recipient);
