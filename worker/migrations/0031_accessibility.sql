-- Accessibility (WCAG 2.1 AA) scans from the served HTML: the last 26 per site, for trends and regression alerts.
CREATE TABLE accessibility_scans (
  website_id TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  score INTEGER NOT NULL,
  pages INTEGER NOT NULL,
  issues TEXT NOT NULL,     -- JSON [{rule, wcag, level, impact, title, fix, count, pages: [{url, count, examples}]}]
  criteria TEXT NOT NULL,   -- JSON [{wcag, name, level, status: pass | fail | not_checked, issues}]
  PRIMARY KEY (website_id, checked_at)
) WITHOUT ROWID;
