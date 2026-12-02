-- WordPress security events from the integration (1.8.0+): logins, admin and plugin/theme changes, and Wordfence's
-- login records. Kept 30 days per site. Usernames and IP addresses are personal data: used only for these alerts.
ALTER TABLE websites ADD COLUMN sec_last_id INTEGER;
ALTER TABLE websites ADD COLUMN sec_pending INTEGER NOT NULL DEFAULT 0;
ALTER TABLE websites ADD COLUMN sec_state TEXT;     -- JSON {wfLast, bruteAlertAt}
CREATE TABLE wp_security_events (
  website_id TEXT NOT NULL,
  event_id TEXT NOT NULL,        -- wm<n> (the plugin's buffer) or wf<n> (Wordfence)
  at TEXT NOT NULL,
  type TEXT NOT NULL,            -- login_failed | login | admin_login | admin_created | admin_granted | plugin_* | theme_*
  ip TEXT,
  user TEXT,
  detail TEXT,
  source TEXT NOT NULL,          -- webmonitor | wordfence
  PRIMARY KEY (website_id, event_id)
) WITHOUT ROWID;
CREATE INDEX wp_security_events_time ON wp_security_events (website_id, at);
