import test from 'node:test';
import assert from 'node:assert/strict';
import { alertStatements, DOWN_EMAIL_AFTER_MS, notifyPrefs } from '../src/lib/alerts.js';
import { renderDowntimeEmail } from '../src/lib/alertEmail.js';

// A fake D1: records what each check would write.
const fakeDb = () => {
  const writes = [];
  return { writes, prepare: (sql) => ({ bind: (...args) => { writes.push({ sql, args }); return {}; } }) };
};
const emailsOf = (db) => db.writes.filter((w) => w.sql.includes('INSERT INTO alert_emails')).map((w) => w.args[3]);
const stateOf = (db) => db.writes.find((w) => w.sql.includes('alert_state'))?.args[0] ?? null;

const T0 = Date.parse('2026-12-17T10:00:00Z');
const minute = (m) => new Date(T0 + m * 60000);
const down = { status: 'offline', error: { message: 'Timed out after 10 s', hint: 'Restart the app' } };
const up = { status: 'online', responseTime: 120 };

// Runs one check per listed minute and returns the email kinds each check queued.
function simulate(steps) {
  let site = { id: 's', owner_id: 'u', name: 'Shop', url: 'https://shop.example', status: 'online', alert_state: null, components: null };
  return steps.map(([m, result]) => {
    const db = fakeDb();
    alertStatements(db, site, result, minute(m));
    site = { ...site, status: result.status, alert_state: stateOf(db) ?? site.alert_state };
    return emailsOf(db);
  });
}

test('site down for 30 minutes: one down email, then one back-up email', () => {
  const steps = [];
  for (let m = 0; m <= 35; m += 1) steps.push([m, down]);
  steps.push([36, up], [37, up]);
  const out = simulate(steps);
  const queued = out.flatMap((kinds, i) => kinds.map((k) => `${steps[i][0]}:${k}`));
  assert.equal(DOWN_EMAIL_AFTER_MS, 30 * 60000);
  assert.deepEqual(queued, ['30:site_down', '36:site_up']);
});

test('a short outage (deploy or restart) sends no email', () => {
  const steps = [];
  for (let m = 0; m < 29; m += 1) steps.push([m, down]);
  steps.push([29, up], [30, up]);
  assert.deepEqual(simulate(steps).flat(), []);
});

test('the 30 minutes start again after the site answered', () => {
  const steps = [];
  for (let m = 0; m < 20; m += 1) steps.push([m, down]);
  steps.push([20, up]);
  for (let m = 21; m <= 45; m += 1) steps.push([m, down]);   // second outage: 25 minutes
  assert.deepEqual(simulate(steps).flat(), []);
});

test('down email: reason, hint, duration and its own unsubscribe link', () => {
  const email = renderDowntimeEmail({
    kind: 'site_down',
    payload: { since: minute(0).toISOString(), at: minute(30).toISOString(), reason: 'Timed out <after> 10 s', hint: 'Restart the app' },
    user: { name: 'Asha Rao' }, site: { name: 'Shop', url: 'https://shop.example' },
    siteLink: 'https://wm/app?site=s', settingsLink: 'https://wm/app?alertSettings=1', unsubscribeLink: 'https://wm/unsub?k=downtime',
  });
  assert.equal(email.subject, 'Shop has been down for 30 minutes');
  assert.match(email.html, /Timed out &lt;after&gt; 10 s/);
  assert.match(email.html, /Restart the app/);
  assert.match(email.html, /Stop site-down emails/);
  assert.match(email.text, /Hi Asha,/);
  const back = renderDowntimeEmail({
    kind: 'site_up', payload: { since: minute(0).toISOString(), at: minute(95).toISOString(), responseTime: 140 },
    user: { name: '' }, site: { name: 'Shop', url: 'https://shop.example' }, siteLink: 'x', settingsLink: 'y', unsubscribeLink: 'z',
  });
  assert.equal(back.subject, 'Shop is back up after 1 h 35 min');
  assert.match(back.html, /answering again \(in 140 ms\)/);
});

test('site-down emails are on unless switched off', () => {
  assert.equal(notifyPrefs({ notify_prefs: null }).emailDowntime, true);
  assert.equal(notifyPrefs({ notify_prefs: JSON.stringify({ emailDowntime: false }) }).emailDowntime, false);
});

test('Release Radar email: release always, announce only for critical/high; lists each site with its upgrade', async () => {
  const { advisoryEmail, renderAdvisoryEmail } = await import('../src/lib/alertEmail.js');
  const adv = { title: 'Upcoming Critical PHP Security Release', label: 'PHP', severity: 'critical', cves: [], release_at: '2026-12-17T14:00:00.000Z', url: 'https://www.php.net/archive/2026.php#2026-12-16-1', mitigation: '' };
  const sites = [{ id: 's1', name: 'MRSA', version: '8.2.36', target: '8.2.37' }];
  const ahead = advisoryEmail('u1', adv, 'announce', sites);
  assert.equal(ahead.kind, 'advisory');
  assert.equal(ahead.websiteId, 's1');
  assert.equal(advisoryEmail('u1', { ...adv, severity: 'moderate' }, 'announce', sites), null);
  assert.ok(advisoryEmail('u1', { ...adv, severity: 'moderate' }, 'release', sites));
  assert.equal(advisoryEmail('u1', adv, 'release', []), null);
  const a = renderAdvisoryEmail({ payload: ahead.payload, user: { name: 'Asha K' }, radarLink: 'R', settingsLink: 'S', unsubscribeLink: 'U' });
  assert.equal(a.subject, 'Critical: PHP security release on 17 Dec 2026, 14:00 UTC, affects MRSA');
  const r = renderAdvisoryEmail({ payload: advisoryEmail('u1', adv, 'release', sites).payload, user: { name: 'Asha' }, radarLink: 'R', settingsLink: 'S', unsubscribeLink: 'U' });
  assert.equal(r.subject, 'Critical: PHP security fix is out, upgrade MRSA');
  assert.match(r.text, /MRSA: PHP 8\.2\.36 -> 8\.2\.37/);
  assert.match(r.html, /8\.2\.37/);
});
