CREATE TABLE job_listings (
    provider TEXT NOT NULL,
    provider_job_id TEXT NOT NULL,
    posted_on TEXT NOT NULL,
    company_key TEXT NOT NULL,
    title_key TEXT NOT NULL,
    countries_json TEXT NOT NULL CHECK (json_valid(countries_json)),
    employment_types_json TEXT NOT NULL CHECK (json_valid(employment_types_json)),
    details_json TEXT NOT NULL CHECK (json_valid(details_json)),
    fetched_at INTEGER NOT NULL,
    PRIMARY KEY (provider, provider_job_id)
) STRICT;

CREATE INDEX job_listings_by_date ON job_listings (provider, posted_on DESC, provider_job_id);

CREATE TABLE job_listing_searches (
    id TEXT PRIMARY KEY NOT NULL,
    filters_json TEXT NOT NULL CHECK (json_valid(filters_json)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE job_listing_search_pages (
    search_id TEXT NOT NULL REFERENCES job_listing_searches(id),
    page INTEGER NOT NULL,
    next_cursor TEXT,
    response_json TEXT NOT NULL CHECK (json_valid(response_json)),
    PRIMARY KEY (search_id, page)
) STRICT;
