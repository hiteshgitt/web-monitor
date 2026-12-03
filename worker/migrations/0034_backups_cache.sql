-- Backup and cache status reported by the WordPress plugin (1.9.0+).
ALTER TABLE websites ADD COLUMN backup_status TEXT;   -- JSON {plugin, plugins, lastBackup, alerted}
ALTER TABLE websites ADD COLUMN cache_status TEXT;    -- JSON {plugins, objectCache, wpCache}
