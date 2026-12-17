-- Report "Since…": a starting point per site (e.g. after a fix) from which the report measures, and the same on
-- client links. Nothing is deleted; the 24-hour / 7 / 30 / 90-day views keep the full history.
ALTER TABLE websites ADD COLUMN report_since TEXT;
ALTER TABLE report_shares ADD COLUMN since TEXT;
