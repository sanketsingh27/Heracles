CREATE TABLE verified_contacts (
    company_id TEXT PRIMARY KEY NOT NULL REFERENCES companies(id),
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    email TEXT NOT NULL,
    profile_url TEXT NOT NULL,
    verified_at TEXT NOT NULL
) STRICT;
