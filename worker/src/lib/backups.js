// Backup and cache status from the WordPress plugin (1.9.0+), with an alert when the last backup is older than a week
// or no backup plugin is active. Backups made outside the site (host snapshots) cannot be seen and are not assumed.
import { notificationStatement } from './alerts.js';
import { parseJson } from './util.js';

export const STALE_DAYS = 7;

export function backupFrom(data) {
  const b = data?.backups;
  if (!b || typeof b !== 'object') return null;
  const last = typeof b.last_backup === 'string' && !Number.isNaN(Date.parse(b.last_backup)) ? new Date(b.last_backup).toISOString() : null;
  return { plugin: b.plugin ? String(b.plugin).slice(0, 60) : null, plugins: (Array.isArray(b.plugins) ? b.plugins : []).map((p) => String(p).slice(0, 60)).slice(0, 6), lastBackup: last };
}
export function cacheFrom(data) {
  const c = data?.cache;
  if (!c || typeof c !== 'object') return null;
  return { plugins: (Array.isArray(c.plugins) ? c.plugins : []).map((p) => String(p).slice(0, 60)).slice(0, 6), objectCache: Boolean(c.object_cache), wpCache: Boolean(c.wp_cache) };
}

/** 'ok' | 'stale' | 'unknown' (an outside service, date not on the site) | 'none'. Pure. */
export function backupState(b, now = new Date()) {
  if (!b) return null;
  if (!b.plugins.length) return 'none';
  if (!b.lastBackup) return 'unknown';
  return now.getTime() - Date.parse(b.lastBackup) > STALE_DAYS * 86400e3 ? 'stale' : 'ok';
}

/** Statements that store the status and alert once per problem (a new backup or plugin clears it). */
export function backupStatements(db, site, backup, cache, at = new Date()) {
  const out = [];
  if (backup) {
    const prev = parseJson(site.backup_status) || {};
    const state = backupState(backup, at);
    const key = state === 'stale' ? `stale:${backup.lastBackup}` : state === 'none' ? 'none' : null;
    const next = { ...backup, state, alerted: key && prev.alerted === key ? key : null };
    if (key && prev.alerted !== key) {
      next.alerted = key;
      out.push(notificationStatement(db, { userId: site.owner_id, websiteId: site.id, type: 'backup_stale',
        title: state === 'none' ? `${site.name}: no backup plugin is active` : `${site.name}: last backup was ${Math.floor((at - Date.parse(backup.lastBackup)) / 86400e3)} days ago`,
        body: state === 'none' ? 'Install and schedule a backup plugin (e.g. UpdraftPlus) that stores copies off the server, or confirm your host takes daily backups.' : `Check ${backup.plugin}'s schedule and storage, then run a backup now.` }, at));
    }
    const json = JSON.stringify(next);
    if (json !== (site.backup_status || null)) out.push(db.prepare('UPDATE websites SET backup_status = ? WHERE id = ?').bind(json, site.id));
  }
  if (cache) {
    const json = JSON.stringify(cache);
    if (json !== (site.cache_status || null)) out.push(db.prepare('UPDATE websites SET cache_status = ? WHERE id = ?').bind(json, site.id));
  }
  return out;
}
