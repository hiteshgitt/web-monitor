import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse, normalise, securitySummaryFrom } from '../src/lib/wpSecurity.js';

const now = new Date('2026-12-02T12:00:00Z');
const s = (secAgo) => Math.floor((now.getTime() - secAgo * 1000) / 1000);
const ev = (id, secAgo, type, ip = '203.0.113.9', user = 'admin', detail = '') => ({ id, t: s(secAgo), type, ip, user, detail });

test('summary and normalisation, including Wordfence records', () => {
  assert.deepEqual(securitySummaryFrom({ security_events: { last_id: 12, failed_logins_24h: 4, wordfence: true } }), { lastId: 12, failed24h: 4, wordfence: true });
  assert.equal(securitySummaryFrom({}), null);
  const n = normalise({ events: [ev(1, 60, 'login_failed')], wordfence: [{ id: 'wf9', t: s(30), type: 'login_failed', ip: '::ffff:198.51.100.7', user: 'x' }] });
  assert.deepEqual(n.map((e) => [e.id, e.source, e.ip]), [['wm1', 'webmonitor', '203.0.113.9'], ['wf9', 'wordfence', '198.51.100.7']]);
});

test('brute force: many failures in 15 minutes, alerted at most once an hour', () => {
  const all = normalise({ events: Array.from({ length: 22 }, (_, i) => ev(i + 1, 60 + i * 10, 'login_failed', i % 2 ? '203.0.113.9' : '198.51.100.7')) });
  const a = analyse(all, all, now, {});
  assert.equal(a.filter((x) => x.kind === 'brute').length, 1);
  assert.match(a[0].title, /22 failed logins in 15 minutes/);
  assert.equal(analyse(all, all, now, { bruteAlertAt: new Date(now.getTime() - 10 * 60e3).toISOString() }).filter((x) => x.kind === 'brute').length, 0);
  const few = normalise({ events: Array.from({ length: 5 }, (_, i) => ev(i + 1, 60, 'login_failed', `10.0.0.${i}`)) });
  assert.equal(analyse(few, few, now, {}).length, 0);
});

test('suspicious login after failures, new admins and plugin changes', () => {
  const all = normalise({ events: [
    ...Array.from({ length: 6 }, (_, i) => ev(i + 1, 1200 - i * 60, 'login_failed', '203.0.113.9')),
    ev(7, 300, 'admin_login', '203.0.113.9', 'admin'),
    ev(8, 200, 'admin_created', '203.0.113.9', 'eviladmin'),
    ev(9, 100, 'plugin_installed', '', '', 'wp-file-manager'),
    ev(10, 90, 'login', '198.51.100.20', 'editor'),
  ] });
  const fresh = all.filter((e) => e.n >= 7);
  const kinds = analyse(all, fresh, now, {}).map((a) => a.kind);
  assert.deepEqual(kinds, ['suspicious', 'admin', 'changes']);
});

test('the RuyaShield report: failed logins per day and the signals', async () => {
  const { loginReport } = await import('../src/lib/wpSecurity.js');
  const all = normalise({ events: [ev(1, 60, 'login_failed'), ev(2, 50, 'login_failed'), ev(3, 40, 'admin_created', '203.0.113.9', 'eviladmin')] });
  const alerts = analyse(all, all, now, {});
  const r = loginReport(all, alerts);
  assert.deepEqual(r.failedByDay, { '2026-12-02': 2 });
  assert.deepEqual(r.signals.map((s) => [s.kind, s.id]), [['admin_change', 'wm3']]);
  assert.match(r.signals[0].at, /^2026-12-02T11:59:20/);
});
