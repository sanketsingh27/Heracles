ALTER TABLE companies ADD COLUMN description TEXT;
ALTER TABLE companies ADD COLUMN company_linkedin TEXT;
ALTER TABLE companies ADD COLUMN founders TEXT CHECK (founders IS NULL OR json_valid(founders));
