-- Critical security alert emails (vulnerabilities, suspicious code, RuyaShield critical findings), queued by the
-- jobs that find them and sent by the 15-minute job.
CREATE TABLE alert_emails (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  website_id TEXT,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);
CREATE INDEX idx_alert_emails_unsent ON alert_emails (created_at) WHERE sent_at IS NULL;
