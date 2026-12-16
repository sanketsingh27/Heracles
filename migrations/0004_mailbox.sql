CREATE TABLE mailbox_drafts (
    company_id TEXT PRIMARY KEY NOT NULL REFERENCES outreach_cases(company_id),
    draft_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    recipient TEXT NOT NULL,
    anchor_message_id TEXT NOT NULL,
    draft_message_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('draft', 'follow-up'))
) STRICT;

CREATE TABLE mailbox_write_leases (
    company_id TEXT PRIMARY KEY NOT NULL REFERENCES outreach_cases(company_id),
    token TEXT NOT NULL,
    expires_at INTEGER NOT NULL
) STRICT;
