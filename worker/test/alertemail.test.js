import test from 'node:test';
import assert from 'node:assert/strict';
import { fileScanEmail, isSerious, renderAlertEmail, ruyashieldEmail, vulnerabilityEmail } from '../src/lib/alertEmail.js';
import { ruyashieldAlerts } from '../src/lib/alerts.js';

const site = { id: 's1', owner_id: 'u1', name: 'Widma', url: 'https://www.widma.com' };
const cf7 = { name: 'Contact Form 7', slug: 'contact-form-7', kind: 'plugin', version: '6.0.1', ecosystem: 'wordpress', ids: ['CVE-2026-1'], aliases: ['CVE-2026-1'],
  severity: 'medium', summary: 'Unauthenticated non-public post title disclosure', fixed: '6.2.5', fixAbove: null, url: 'https://www.cve.org/CVERecord?id=CVE-2026-1', cvss: { score: 5.3 } };
const elPro = { name: 'Elementor Pro', slug: 'elementor-pro', kind: 'plugin', version: '4.2.1', ecosystem: 'wordpress', ids: ['CVE-2026-2'], aliases: ['CVE-2026-2'],
  severity: 'critical', summary: 'Arbitrary file upload', fixed: null, fixAbove: '4.2.1', url: null, cvss: { score: 9.8 } };

test('isSerious: critical/high severity or CVSS 7+', () => {
  assert.equal(isSerious({ severity: 'critical' }), true);
  assert.equal(isSerious({ severity: 'high' }), true);
  assert.equal(isSerious({ severity: 'moderate', cvss: { score: 7.5 } }), true);
  assert.equal(isSerious({ severity: 'medium', cvss: { score: 5.3 } }), false);
  assert.equal(isSerious({}), false);
});

test('vulnerabilityEmail: only when something new is critical or high, and lists everything open', () => {
  assert.equal(vulnerabilityEmail(site, { packages: [cf7], runtime: [] }, { packages: [cf7], runtime: [] }), null);
  const email = vulnerabilityEmail(site, { packages: [elPro], runtime: [] }, { packages: [cf7, elPro], runtime: [] });
  assert.equal(email.kind, 'vulnerability');
  assert.deepEqual(email.payload.newKeys, ['Elementor Pro@4.2.1']);
  assert.equal(email.payload.packages.length, 2);
});

test('renderAlertEmail: subject, NEW marker, fixes, escaping and links', () => {
  const evil = { ...cf7, name: '<script>x</script>' };
  const { payload } = vulnerabilityEmail(site, { packages: [elPro], runtime: [] }, { packages: [evil, elPro], runtime: [] });
  const out = renderAlertEmail({ kind: 'vulnerability', payload, user: { name: 'Asha Rao' }, site,
    siteLink: 'https://x/app?site=s1', settingsLink: 'https://x/app?alertSettings=1', unsubscribeLink: 'https://x/u' });
  assert.match(out.subject, /^Critical security alert: 2 vulnerabilities on Widma/);
  assert.match(out.html, /Hi Asha,/);
  assert.match(out.html, /NEW/);
  assert.match(out.html, /Update to a version newer than 4\.2\.1/);
  assert.match(out.html, /Update to 6\.2\.5 or later/);
  assert.doesNotMatch(out.html, /<script>x/);
  assert.match(out.html, /https:\/\/x\/u/);
  assert.match(out.text, /Elementor Pro 4\.2\.1/);
});

test('fileScanEmail and ruyashield alerts carry email data only when serious', () => {
  assert.equal(fileScanEmail(site, [{ path: 'a.php', severity: 'low', title: 'x' }]), null);
  const f = fileScanEmail(site, [{ path: 'wp-content/uploads/x.php', line: 3, severity: 'critical', title: 'Web shell', snippet: 'eval($_POST[1])' }]);
  assert.equal(f.payload.files.length, 1);
  const html = renderAlertEmail({ kind: 'suspicious_file', payload: f.payload, user: {}, site, siteLink: 'l', settingsLink: 's', unsubscribeLink: 'u' }).html;
  assert.match(html, /eval\(\$_POST\[1\]\)/);

  const before = { 'widma.com': { critical: 0, high: 1, titles: ['Old'] } };
  const posture = { hosts: [{ host: 'widma.com', tracked: true, findings: { open: { critical: 1, high: 1 }, top: [{ severity: 'critical', title: 'SQL injection' }, { severity: 'high', title: 'Old' }] } }] };
  const { alerts } = ruyashieldAlerts([{ ...site, url: 'https://widma.com' }], before, posture);
  assert.equal(alerts[0].type, 'ruyashield_critical');
  const r = ruyashieldEmail(alerts[0], alerts[0].email, alerts[0].email.titles);
  assert.equal(r.payload.critical, 1);
  assert.deepEqual(r.payload.titles, ['SQL injection', 'Old']);
});
