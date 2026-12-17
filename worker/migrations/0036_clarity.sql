-- Microsoft Clarity connection per site (Pro): the project's Data Export API token (never sent to the browser),
-- its project id for links to heatmaps and recordings, and one summary per day (Clarity itself keeps only 3 days
-- in the API).
ALTER TABLE websites ADD COLUMN clarity_token TEXT;
ALTER TABLE websites ADD COLUMN clarity_project_id TEXT;
ALTER TABLE websites ADD COLUMN clarity_connected_at TEXT;
ALTER TABLE websites ADD COLUMN clarity_synced_at TEXT;
ALTER TABLE websites ADD COLUMN clarity_error TEXT;
CREATE TABLE clarity_days (
  website_id TEXT NOT NULL,
  day TEXT NOT NULL,
  summary TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (website_id, day)
);
