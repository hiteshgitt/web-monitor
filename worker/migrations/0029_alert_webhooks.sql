-- Slack and webhook alert delivery (customers). hooked_at marks notifications already sent to those channels.
ALTER TABLE users ADD COLUMN slack_webhook_url TEXT;
ALTER TABLE users ADD COLUMN webhook_url TEXT;
ALTER TABLE users ADD COLUMN webhook_secret TEXT;
ALTER TABLE notifications ADD COLUMN hooked_at TEXT;
