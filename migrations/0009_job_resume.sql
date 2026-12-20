CREATE TABLE job_resume (
    singleton INTEGER PRIMARY KEY NOT NULL CHECK (singleton = 1),
    id TEXT NOT NULL,
    text TEXT NOT NULL
) STRICT;
