-- Optional GIGW 3.0 checks for government websites: a per-site switch and the results stored with each scan.
ALTER TABLE websites ADD COLUMN gigw INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accessibility_scans ADD COLUMN gigw TEXT;   -- JSON [{id, title, status: pass | fail | review, fix}] or NULL
