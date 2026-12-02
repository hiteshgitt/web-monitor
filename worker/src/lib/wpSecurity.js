// WordPress security events (Pro, integration 1.8.0+): brute force, suspicious logins, new administrators and
// plugin/theme changes, from the plugin's event buffer and Wordfence's login records.
import { notificationStatement } from './alerts.js';
import { parseJson } from './util.js';
import { shareLoginSignals } from './ruyashield.js';

export const BRUTE_FAILS = 20;          // failed logins on the site within 15 minutes
export const BRUTE_IP_FAILS = 10;       // from one IP within 15 minutes
export const SUSPICIOUS_PRIOR = 5;      // failures from an IP in the hour before it logs in successfully
const KEEP_DAYS = 30;
const CHANGE_TYPES = new Set(['plugin_installed', 'plugin_activated', 'plugin_deleted', 'theme_installed', 'theme_switched']);
const ADMIN_TYPES = new Set(['admin_created', 'admin_granted']);
const SUCCESS = new Set(['login', 'admin_login']);

export function securitySummaryFrom(data) {
  const s = data?.security_events;
  if (!s || typeof s !== 'object') return null;
  return { lastId: Number(s.last_id) || 0, failed24h: Number(s.failed_logins_24h) || 0, wordfence: Boolean(s.wordfence) };
}

const str = (v, n) => String(v ?? '').slice(0, n);
/** Events from the endpoint, normalised, with stable ids. Pure. */
export function normalise(payload) {
  const ours = (payload?.events || []).map((e) => ({ id: `wm${Number(e.id)}`, n: Number(e.id), t: Number(e.t) * 1000, type: str(e.type, 30), ip: str(e.ip, 45) || null, user: str(e.user, 60) || null, detail: str(e.detail, 120) || null, source: 'webmonitor' }));
  const wf = (payload?.wordfence || []).map((e) => ({ id: str(e.id, 40), n: null, t: Number(e.t) * 1000, type: e.type === 'login_failed' ? 'login_failed' : 'login', ip: str(e.ip, 45).replace(/^::ffff:/, '') || null, user: str(e.user, 60) || null, detail: str(e.detail, 60) || null, source: 'wordfence' }));
  return [...ours, ...wf].filter((e) => Number.isFinite(e.t) && e.type);
}

/** What to alert on, given all buffered events and which ones are new. Pure. */
export function analyse(all, fresh, now, state = {}) {
  const alerts = [];
  const nowMs = now.getTime();
  const failed15 = all.filter((e) => e.type === 'login_failed' && nowMs - e.t <= 15 * 60e3);
  const byIp = new Map();
  for (const e of failed15) if (e.ip) byIp.set(e.ip, (byIp.get(e.ip) || 0) + 1);
  const topIp = [...byIp].sort((a, b) => b[1] - a[1])[0];
  const recentlyAlerted = state.bruteAlertAt && nowMs - Date.parse(state.bruteAlertAt) < 60 * 60e3;
  if (!recentlyAlerted && (failed15.length >= BRUTE_FAILS || (topIp && topIp[1] >= BRUTE_IP_FAILS))) {
    alerts.push({ kind: 'brute', type: 'wp_bruteforce', at: nowMs, ip: topIp?.[0] || null, eventId: `brute-${Math.floor(nowMs / 3600e3)}`, title: `Password-guessing attack: ${failed15.length} failed logins in 15 minutes`,
      body: `${topIp ? `Most from ${topIp[0]} (${topIp[1]}). ` : ''}Limit login attempts (a security plugin or your host's firewall), use strong passwords and two-factor login for admins, and consider blocking the IP.` });
  }
  for (const e of fresh) {
    if (SUCCESS.has(e.type) && e.ip) {
      const prior = all.filter((x) => x.type === 'login_failed' && x.ip === e.ip && x.t < e.t && e.t - x.t <= 60 * 60e3).length;
      if (prior >= SUSPICIOUS_PRIOR) alerts.push({ kind: 'suspicious', type: 'wp_suspicious_login', at: e.t, ip: e.ip, eventId: e.id, title: `Suspicious login: ${e.user || 'a user'} signed in from ${e.ip} after ${prior} failed attempts`,
        body: `${e.type === 'admin_login' ? 'This is an administrator account. ' : ''}If this was not them, change the password now, end all sessions (Users → Profile → Log out everywhere) and check for new admins or plugins.` });
    }
    if (ADMIN_TYPES.has(e.type)) alerts.push({ kind: 'admin', type: 'wp_admin_change', at: e.t, ip: e.ip, eventId: e.id, title: `New administrator: ${e.user || 'unknown user'}${e.type === 'admin_granted' ? ' was made an administrator' : ' was created'}`,
      body: `From ${e.ip || 'an unknown address'}. If nobody on your team did this, remove the account and change all admin passwords: a new admin is a common sign of a takeover.` });
  }
  const changes = fresh.filter((e) => CHANGE_TYPES.has(e.type));
  if (changes.length) alerts.push({ kind: 'changes', type: 'wp_site_change', title: `${changes.length} plugin or theme change${changes.length === 1 ? '' : 's'}: ${changes.slice(0, 3).map((c) => `${c.type.replace('_', ' ')} ${c.detail || ''}`.trim()).join(', ')}`,
    body: 'Expected during maintenance. If nobody made these changes, check the site for a takeover.' });
  return alerts;
}

const SIGNAL_KIND = { brute: 'bruteforce', suspicious: 'suspicious_login', admin: 'admin_change' };
/** What RuyaShield receives: failed logins per UTC day (from the buffer) and the brute-force / suspicious-login / new-admin signals. Pure. */
export function loginReport(all, alerts) {
  const failedByDay = {};
  for (const e of all) if (e.type === 'login_failed') { const d = new Date(e.t).toISOString().slice(0, 10); failedByDay[d] = (failedByDay[d] || 0) + 1; }
  const signals = alerts.filter((a) => SIGNAL_KIND[a.kind]).map((a) => ({ id: String(a.eventId).slice(0, 60), at: new Date(a.at).toISOString(), kind: SIGNAL_KIND[a.kind], title: a.title.slice(0, 240), ip: a.ip || null }));
  return { failedByDay, signals };
}

export async function syncSecurityEvents(env, site, payload, at = new Date()) {
  const state = parseJson(site.sec_state) || {};
  const all = normalise(payload);
  const lastId = Number(site.sec_last_id) || 0;
  const wfLast = Number(state.wfLast) || 0;
  const first = site.sec_last_id == null; // first sync: store history, alert only on what is happening now
  const fresh = all.filter((e) => (e.source === 'webmonitor' ? e.n > lastId : e.t > wfLast));
  const alerts = analyse(all, first ? fresh.filter((e) => at.getTime() - e.t <= 15 * 60e3) : fresh, at, state);
  const statements = fresh.slice(-300).map((e) => env.DB.prepare(`INSERT OR IGNORE INTO wp_security_events (website_id, event_id, at, type, ip, user, detail, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(site.id, e.id, new Date(e.t).toISOString(), e.type, e.ip, e.user, e.detail, e.source));
  for (const a of alerts) statements.push(notificationStatement(env.DB, { userId: site.owner_id, websiteId: site.id, type: a.type, title: `${site.name}: ${a.title}`, body: a.body }, at));
  const next = { wfLast: Math.max(wfLast, ...all.filter((e) => e.source === 'wordfence').map((e) => e.t), 0), bruteAlertAt: alerts.some((a) => a.kind === 'brute') ? at.toISOString() : state.bruteAlertAt || null };
  statements.push(env.DB.prepare('UPDATE websites SET sec_last_id = ?, sec_pending = 0, sec_state = ? WHERE id = ?').bind(Number(payload?.last_id) || lastId, JSON.stringify(next), site.id));
  statements.push(env.DB.prepare('DELETE FROM wp_security_events WHERE website_id = ? AND at < ?').bind(site.id, new Date(at.getTime() - KEEP_DAYS * 86400e3).toISOString()));
  await env.DB.batch(statements);
  // RuyaShield incidents (only for owners who connected it): failed logins per day and the login signals.
  await shareLoginSignals(env, site, loginReport(all, alerts)).catch((error) => console.error('sharing logins with RuyaShield failed', site.id, error.message));
  return { stored: fresh.length, alerts: alerts.length };
}

/** Summary for the Security panel and the report. */
export async function securityActivity(env, siteId, days = 30, now = new Date()) {
  const since = new Date(now.getTime() - days * 86400e3).toISOString();
  const day = new Date(now.getTime() - 86400e3).toISOString();
  const [counts, ips, logins, changes] = await env.DB.batch([
    env.DB.prepare(`SELECT SUM(type = 'login_failed' AND at >= ?) AS failed24h, SUM(type = 'login_failed') AS failed, SUM(type IN ('login','admin_login')) AS logins,
      SUM(type IN ('admin_created','admin_granted')) AS adminChanges, MAX(source = 'wordfence') AS wordfence FROM wp_security_events WHERE website_id = ? AND at >= ?`).bind(day, siteId, since),
    env.DB.prepare(`SELECT ip, COUNT(*) AS n FROM wp_security_events WHERE website_id = ? AND type = 'login_failed' AND at >= ? AND ip IS NOT NULL GROUP BY ip ORDER BY n DESC LIMIT 5`).bind(siteId, since),
    env.DB.prepare(`SELECT at, user, ip FROM wp_security_events WHERE website_id = ? AND type = 'admin_login' AND at >= ? ORDER BY at DESC LIMIT 5`).bind(siteId, since),
    env.DB.prepare(`SELECT at, type, user, ip, detail FROM wp_security_events WHERE website_id = ? AND type NOT IN ('login_failed','login','admin_login') AND at >= ? ORDER BY at DESC LIMIT 15`).bind(siteId, since),
  ]);
  const c = counts.results[0] || {};
  return {
    days, failed24h: c.failed24h || 0, failed: c.failed || 0, logins: c.logins || 0, adminChanges: c.adminChanges || 0, wordfence: Boolean(c.wordfence),
    topIps: ips.results, adminLogins: logins.results, changes: changes.results,
  };
}
