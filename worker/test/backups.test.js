import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backupFrom, backupState, backupStatements, cacheFrom } from '../src/lib/backups.js';
import { cacheSignals } from '../src/lib/siteChecks.js';

const now = new Date('2026-12-03T12:00:00Z');
test('backup state: ok, stale, none, unknown', () => {
  assert.equal(backupState(backupFrom({ backups: { plugin: 'UpdraftPlus', plugins: ['UpdraftPlus'], last_backup: '2026-12-02T01:00:00Z' } }), now), 'ok');
  assert.equal(backupState(backupFrom({ backups: { plugin: 'UpdraftPlus', plugins: ['UpdraftPlus'], last_backup: '2026-11-20T01:00:00Z' } }), now), 'stale');
  assert.equal(backupState(backupFrom({ backups: { plugin: null, plugins: [], last_backup: null } }), now), 'none');
  assert.equal(backupState(backupFrom({ backups: { plugin: 'BlogVault', plugins: ['BlogVault'], last_backup: null } }), now), 'unknown');
  assert.equal(backupFrom({}), null);
  assert.deepEqual(cacheFrom({ cache: { plugins: ['WP Rocket'], object_cache: true, wp_cache: true } }), { plugins: ['WP Rocket'], objectCache: true, wpCache: true });
});

test('a stale backup alerts once until a newer backup arrives', () => {
  const calls = [];
  const db = { prepare: (sql) => ({ bind: (...a) => { calls.push([sql.slice(0, 30), a]); return {}; } }) };
  const site = { id: 'w', owner_id: 'u', name: 'Site', backup_status: null };
  const stale = backupFrom({ backups: { plugin: 'UpdraftPlus', plugins: ['UpdraftPlus'], last_backup: '2026-11-20T01:00:00Z' } });
  backupStatements(db, site, stale, null, now);
  assert.equal(calls.filter(([s]) => s.startsWith('INSERT INTO notifications')).length, 1);
  const stored = calls.find(([s]) => s.startsWith('UPDATE websites SET backup'))[1][0];
  calls.length = 0;
  backupStatements(db, { ...site, backup_status: stored }, stale, null, now);
  assert.equal(calls.filter(([s]) => s.startsWith('INSERT INTO notifications')).length, 0);
});

test('cache signals from headers and page-cache signatures', () => {
  const headers = new Headers({ 'cf-cache-status': 'HIT', 'cache-control': 'public, max-age=600' });
  const s = cacheSignals(headers, '<html>…<!-- This website is like a Rocket, isn\'t it? -->');
  assert.deepEqual(s, { layers: ['Cloudflare (hit)'], pagePlugin: 'WP Rocket', cacheControl: 'public, max-age=600', maxAge: 600 });
});
