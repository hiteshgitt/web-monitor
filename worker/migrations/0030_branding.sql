-- Agency branding (Pro): name, website and logo shown on client reports, report emails and attestations.
ALTER TABLE users ADD COLUMN brand_name TEXT;
ALTER TABLE users ADD COLUMN brand_website TEXT;
ALTER TABLE users ADD COLUMN brand_logo TEXT;      -- data:image/png|jpeg|webp;base64,… (at most ~150 KB)
ALTER TABLE users ADD COLUMN brand_logo_key TEXT;  -- public, content-derived id for /brand-logo/<key>
