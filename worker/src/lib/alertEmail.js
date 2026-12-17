// Critical security alert emails (Pro). The jobs that find a serious problem queue one email per site and event
// in alert_emails; the 15-minute job sends them through Resend (the same sender as the monthly report).
// Kinds:
//   vulnerability   new critical/high known vulnerabilities (core, PHP/Node.js, plugins, themes, packages)
//   suspicious_file new critical/high suspicious code from the file scan
//   ruyashield      new critical findings from RuyaShield
//   site_down       the site has been down for 30 minutes (every plan; alerts.js queues it)
//   site_up         that site answers again (only after a site_down email went out)
//   advisory        Release Radar: a security release ahead (critical/high only) or its fix is out, for the owner's
//                   affected sites (one email per owner and step; advisories.js queues it)
// The account owner receives them, unless they switched "Email critical security alerts" (notify_prefs.emailSecurity)
// or "Email when a site is down" (notify_prefs.emailDowntime) off.
import { emailConfigured, resendSend } from './reportEmail.js';
import { newId, nowIso, parseJson } from './util.js';

const SEND_PER_RUN = 3;
export const DOWNTIME_KINDS = ['site_down', 'site_up'];
const prefKey = (kind) => (DOWNTIME_KINDS.includes(kind) ? 'emailDowntime' : 'emailSecurity');
const MAX_ATTEMPTS = 3;
const MAX_AGE_MS = 3 * 24 * 3600e3;   // an alert that could not go out in 3 days is stale; the bell still has it
const RANK = { critical: 4, high: 3, moderate: 2, medium: 2, low: 1, unknown: 0 };
const appUrl = (env) => String(env.APP_URL || 'https://webmonitor.ruyalab.com').replace(/\/+$/, '');

/** Critical or high: the severity says so, or the CVSS base score is 7.0 or more. */
export const isSerious = (item) => RANK[String(item?.severity || '').toLowerCase()] >= 3 || Number(item?.cvss?.score) >= 7;

const sevOf = (item) => {
  const s = String(item?.severity || '').toLowerCase();
  const score = Number(item?.cvss?.score);
  if (score >= 9 || s === 'critical') return 'critical';
  if (score >= 7 || s === 'high') return 'high';
  if (score >= 4 || s === 'moderate' || s === 'medium') return 'medium';
  return s === 'low' || score > 0 ? 'low' : 'unknown';
};
const bySeverity = (a, b) => RANK[sevOf(b)] - RANK[sevOf(a)] || (Number(b.cvss?.score) || 0) - (Number(a.cvss?.score) || 0);

export function alertEmailStatement(db, { userId, websiteId, kind, payload }, at = new Date()) {
  return db.prepare(`INSERT INTO alert_emails (id, user_id, website_id, kind, payload, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`).bind(newId(), userId, websiteId, kind, JSON.stringify(payload).slice(0, 60000), at.toISOString());
}

// Only what the email shows is kept, so the queue row stays small.
const slimPackage = (p) => ({ name: p.name, version: p.version, kind: p.kind || null, ecosystem: p.ecosystem || null, severity: p.severity,
  summary: String(p.summary || '').slice(0, 300), ids: (p.aliases?.length ? p.aliases : p.ids || []).slice(0, 3), url: p.url || null,
  fixed: p.fixed || null, fixAbove: p.fixAbove || null, cvss: p.cvss?.score != null ? { score: p.cvss.score } : null });
const slimRuntime = (r) => ({ key: r.key, component: r.component, version: r.version, severity: r.severity, title: r.title, fix: r.fix,
  cvss: r.cvss?.score != null ? { score: r.cvss.score } : null });

/**
 * The vulnerability email for a site, when what is new includes something critical or high; otherwise null.
 * `fresh` = new problems, `after` = everything open now (both {packages, runtime}).
 */
export function vulnerabilityEmail(site, fresh, after, at = new Date()) {
  const serious = [...(fresh.packages || []), ...(fresh.runtime || [])].filter(isSerious);
  if (!serious.length) return null;
  const newKeys = [...(fresh.packages || []).map((p) => `${p.name}@${p.version}`), ...(fresh.runtime || []).map((r) => r.key)];
  return {
    userId: site.owner_id, websiteId: site.id, kind: 'vulnerability',
    payload: { newKeys, packages: (after.packages || []).slice(0, 40).map(slimPackage), runtime: (after.runtime || []).map(slimRuntime),
      more: Math.max(0, (after.packages || []).length - 40), at: at.toISOString() },
  };
}

export function fileScanEmail(site, fresh, at = new Date()) {
  const serious = fresh.filter(isSerious);
  if (!serious.length) return null;
  return {
    userId: site.owner_id, websiteId: site.id, kind: 'suspicious_file',
    payload: { files: serious.slice(0, 15).map((f) => ({ path: f.path, line: f.line || null, severity: f.severity, title: f.title,
      snippet: String(f.snippet || '').slice(0, 200) })), more: Math.max(0, serious.length - 15), at: at.toISOString() },
  };
}

export function ruyashieldEmail(alert, open, titles, at = new Date()) {
  return { userId: alert.userId, websiteId: alert.websiteId, kind: 'ruyashield',
    payload: { critical: open.critical || 0, high: open.high || 0, titles: titles.slice(0, 10), at: at.toISOString() } };
}

// ---------- unsubscribe (HMAC of the user id) ----------

const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
// Security links sign the user id alone (links already sent keep working); downtime links sign "id:downtime".
async function sig(env, userId, topic = 'security') {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(`alert-email:${env.JWT_SECRET}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const subject = topic === 'downtime' ? `${userId}:downtime` : String(userId);
  return toHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(subject))).slice(0, 32);
}
const unsubscribeUrl = async (env, userId, topic = 'security') => `${appUrl(env)}/api/alert-email/unsubscribe?u=${encodeURIComponent(userId)}${topic === 'downtime' ? '&k=downtime' : ''}&t=${await sig(env, userId, topic)}`;

/** Turns security (or, with topic 'downtime', site-down) emails off for the account; true when the link was valid. */
export async function unsubscribeAlerts(env, userId, token, topic = 'security') {
  if (!userId || !token || token !== await sig(env, String(userId), topic)) return false;
  const row = await env.DB.prepare('SELECT notify_prefs FROM users WHERE id = ?').bind(userId).first();
  if (!row) return true;
  const prefs = { ...(parseJson(row.notify_prefs) || {}), [topic === 'downtime' ? 'emailDowntime' : 'emailSecurity']: false };
  await env.DB.prepare('UPDATE users SET notify_prefs = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(prefs), nowIso(), userId).run();
  return true;
}

// ---------- the email ----------

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FONT = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "font-family:SFMono-Regular,Consolas,'Liberation Mono',Menlo,monospace";
const SEV = {
  critical: { fg: '#b4233a', bg: '#fce7ea', bar: '#e5536a', label: 'Critical' },
  high: { fg: '#c2410c', bg: '#fff1e6', bar: '#f08a4b', label: 'High' },
  medium: { fg: '#92650a', bg: '#fbf3df', bar: '#e3b23c', label: 'Medium' },
  low: { fg: '#1f6fb2', bg: '#e8f3fd', bar: '#5aa2e0', label: 'Low' },
  unknown: { fg: '#4a5079', bg: '#eef0fa', bar: '#aab0d0', label: 'Unrated' },
};
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const hostOf = (url) => { try { return new URL(url).host; } catch { return url; } };
const firstName = (user) => String(user?.name || '').trim().split(/\s+/)[0] || 'there';
const when = (iso) => `${new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;

const badge = (sev, cvss) => {
  const s = SEV[sev];
  return `<span style="display:inline-block;background:${s.bg};color:${s.fg};${FONT};font-size:10px;font-weight:800;letter-spacing:1px;text-transform:uppercase;padding:3px 8px;border-radius:6px">${s.label}${cvss != null ? ` · CVSS ${esc(Number(cvss).toFixed(1))}` : ''}</span>`;
};
const newTag = `<span style="display:inline-block;background:#1f2557;color:#ffffff;${FONT};font-size:10px;font-weight:800;letter-spacing:1px;padding:3px 7px;border-radius:6px;margin-left:4px">NEW</span>`;

// One finding: a coloured bar on the left, badge, name, what it is and the fix.
const card = ({ sev, cvss, isNew, name, meta, text, fix, fixTone = 'good', refs = '' }) => `<tr><td style="padding:0 0 10px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e6eafb;border-radius:14px;border-left:4px solid ${SEV[sev].bar}">
    <tr><td style="padding:14px 16px;${FONT}">
      <div>${badge(sev, cvss)}${isNew ? newTag : ''}</div>
      <div style="font-size:15px;font-weight:800;color:#1f2557;padding-top:8px;line-height:1.35">${esc(name)}${meta ? ` <span style="font-size:12px;font-weight:600;color:#8a90b2">${esc(meta)}</span>` : ''}</div>
      ${text ? `<div style="font-size:13px;color:#4a5079;padding-top:4px;line-height:1.55">${esc(text)}</div>` : ''}
      ${fix ? `<div style="padding-top:10px"><span style="display:inline-block;background:${fixTone === 'good' ? '#e6f7ef' : '#fce7ea'};color:${fixTone === 'good' ? '#1d7a55' : '#b4233a'};font-size:12px;font-weight:700;border-radius:8px;padding:6px 10px;line-height:1.4">${fix}</span></div>` : ''}
      ${refs ? `<div style="font-size:11px;color:#8a90b2;padding-top:8px">${refs}</div>` : ''}
    </td></tr>
  </table>
</td></tr>`;

const group = (title, count, rows) => (rows.length ? `<tr><td style="padding:20px 28px 0">
  <div style="${FONT};font-size:12px;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#5868cf;padding-bottom:10px">${esc(title)} <span style="color:#aab0d0">· ${count}</span></div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows.join('')}</table>
</td></tr>` : '');

const KIND_LABEL = { plugin: 'plugin', theme: 'theme' };
const ECO_LABEL = { npm: 'npm package', packagist: 'Composer package', wordpress: 'plugin' };

function vulnerabilityBody(payload) {
  const isNew = new Set(payload.newKeys || []);
  const pkgCard = (p) => {
    const sev = sevOf(p);
    const what = p.kind ? KIND_LABEL[p.kind] : ECO_LABEL[p.ecosystem] || 'package';
    const fix = p.fixed ? `Update to ${esc(p.fixed)} or later`
      : p.fixAbove ? `Update to a version newer than ${esc(p.fixAbove)}`
        : 'No fixed version published yet: deactivate and remove it, or replace it with an alternative';
    const refs = (p.ids || []).map((id) => (p.url && /^https:\/\//.test(p.url) && id === p.ids[0]
      ? `<a href="${esc(p.url)}" style="color:#5868cf;text-decoration:none">${esc(id)}</a>` : esc(id))).join(' · ');
    return card({ sev, cvss: p.cvss?.score, isNew: isNew.has(`${p.name}@${p.version}`), name: p.name, meta: `${what} · installed ${p.version}`,
      text: p.summary, fix, fixTone: p.fixed || p.fixAbove ? 'good' : 'bad', refs });
  };
  const runtime = (payload.runtime || []).slice().sort(bySeverity).map((r) => card({ sev: sevOf(r), cvss: r.cvss?.score, isNew: isNew.has(r.key),
    name: `${r.component} ${r.version}`, text: r.title, fix: esc(r.fix) }));
  const pk = (payload.packages || []).slice().sort(bySeverity);
  const plugins = pk.filter((p) => p.ecosystem === 'wordpress' && p.kind !== 'theme').map(pkgCard);
  const themes = pk.filter((p) => p.kind === 'theme').map(pkgCard);
  const packages = pk.filter((p) => p.ecosystem !== 'wordpress').map(pkgCard);
  return [
    group('Core and server software', runtime.length, runtime),
    group('Plugins', plugins.length, plugins),
    group('Themes', themes.length, themes),
    group('Packages', packages.length + (payload.more || 0), packages),
    payload.more ? `<tr><td style="padding:0 28px;${FONT};font-size:12px;color:#8a90b2">and ${plural(payload.more, 'more package')}, listed on the Security tab.</td></tr>` : '',
  ].join('');
}

function filesBody(payload) {
  const rows = (payload.files || []).slice().sort(bySeverity).map((f) => card({ sev: sevOf(f), name: f.title,
    meta: `${f.path}${f.line ? `:${f.line}` : ''}`, isNew: true,
    text: '', fix: f.snippet ? `<span style="${MONO};font-size:12px;font-weight:400;color:#1f2557;word-break:break-all">${esc(f.snippet)}</span>` : '',
    fixTone: 'bad' }));
  return group('Suspicious code', rows.length + (payload.more || 0), rows)
    + (payload.more ? `<tr><td style="padding:0 28px;${FONT};font-size:12px;color:#8a90b2">and ${plural(payload.more, 'more file')}, listed under Security → Suspicious files.</td></tr>` : '');
}

function ruyashieldBody(payload) {
  const rows = (payload.titles || []).map((t) => card({ sev: 'critical', name: t, isNew: false }));
  return group('Open critical and high findings', payload.critical + payload.high, rows);
}

const STEPS = {
  vulnerability: [
    ['Take a backup', 'A full backup of files and database before you change anything.'],
    ['Update what is listed', 'Install the fixed version shown for each item, starting with the critical ones.'],
    ['No fix yet? Remove it', 'If no fixed version exists, deactivate and delete the plugin, theme or package, or replace it with an alternative.'],
    ['We confirm it', 'Web Monitor checks again automatically and emails you the all-clear once nothing is left.'],
  ],
  suspicious_file: [
    ['Look at the file now', 'If you or your developer did not put this code there, treat the site as compromised.'],
    ['Remove it and lock down', 'Delete the file or the injected lines, change every admin, hosting and database password, and log out other sessions.'],
    ['Update everything', 'Core, plugins, themes and packages, so the way in is closed.'],
    ['Rescan', 'The file scan keeps running and marks findings cleared once the code is gone.'],
  ],
  ruyashield: [
    ['Open the findings', 'Each finding in RuyaShield has the evidence, the impact and the fix.'],
    ['Fix the critical ones first', 'Then the high ones; ask RuyaShield to re-test when done.'],
    ['We confirm it', 'You get an all-clear when no critical or high findings are left.'],
  ],
};

/** {subject, html, text} for one queued alert. `user` = {name, email}, `site` = website row. */
export function renderAlertEmail({ kind, payload, user, site, siteLink, settingsLink, unsubscribeLink, appBase = 'https://webmonitor.ruyalab.com' }) {
  const host = hostOf(site.url);
  const items = kind === 'vulnerability' ? [...(payload.packages || []), ...(payload.runtime || [])]
    : kind === 'suspicious_file' ? payload.files || [] : [];
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const i of items) if (counts[sevOf(i)] != null) counts[sevOf(i)] += 1;
  if (kind === 'ruyashield') { counts.critical = payload.critical; counts.high = payload.high; }
  const top = counts.critical ? 'critical' : 'high';
  const total = kind === 'vulnerability' ? items.length + (payload.more || 0) : kind === 'suspicious_file' ? items.length + (payload.more || 0) : payload.critical + payload.high;
  const newCount = kind === 'vulnerability' ? (payload.newKeys || []).length : total;

  const copy = {
    vulnerability: {
      eyebrow: 'Vulnerability alert',
      headline: `${plural(total, 'known vulnerability', 'known vulnerabilities')} on ${site.name}`,
      intro: `Our vulnerability check found ${newCount === total ? plural(total, 'security vulnerability', 'security vulnerabilities') : `${plural(newCount, 'new security vulnerability', 'new security vulnerabilities')} (${total} open in all)`} in the software running on <b>${esc(site.name)}</b> (${esc(host)}) that ${newCount === 1 && newCount === total ? 'needs' : 'need'} your attention${counts.critical ? ' <b>immediately</b>' : ' soon'}. Each one below has its severity, CVSS score and the version that fixes it.`,
      subject: `${counts.critical ? 'Critical' : 'High'} security alert: ${plural(total, 'vulnerability', 'vulnerabilities')} on ${site.name}`,
      button: 'Review on the Security tab',
    },
    suspicious_file: {
      eyebrow: 'Possible compromise',
      headline: `Suspicious code found on ${site.name}`,
      intro: `The file scan found code on <b>${esc(site.name)}</b> (${esc(host)}) that looks like a backdoor, web shell or injected script. If it is not yours, the site may have been compromised. Act on it now.`,
      subject: `${counts.critical ? 'Critical' : 'High'} security alert: suspicious code on ${site.name}`,
      button: 'Open Suspicious files',
    },
    ruyashield: {
      eyebrow: 'RuyaShield finding',
      headline: `New critical findings on ${site.name}`,
      intro: `RuyaShield's assessment of <b>${esc(site.name)}</b> (${esc(host)}) found new critical issues. They are listed below; the evidence and fixes are in RuyaShield.`,
      subject: `Critical security alert: new RuyaShield findings on ${site.name}`,
      button: 'Review the findings',
    },
  }[kind];

  const body = kind === 'vulnerability' ? vulnerabilityBody(payload) : kind === 'suspicious_file' ? filesBody(payload) : ruyashieldBody(payload);
  const tile = (k) => `<td width="25%" style="padding:4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${SEV[k].bg};border-radius:12px"><tr><td align="center" style="padding:12px 6px;${FONT}">
    <div style="font-size:24px;font-weight:800;color:${SEV[k].fg};line-height:1">${counts[k]}</div>
    <div style="font-size:10px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:${SEV[k].fg};padding-top:4px">${SEV[k].label}</div></td></tr></table></td>`;
  const steps = STEPS[kind].map(([t, d], i) => `<tr>
    <td width="34" valign="top" style="padding:0 0 12px"><div style="width:26px;height:26px;border-radius:13px;background:#5868cf;color:#ffffff;${FONT};font-size:13px;font-weight:800;line-height:26px;text-align:center">${i + 1}</div></td>
    <td valign="top" style="padding:2px 0 12px;${FONT}"><div style="font-size:14px;font-weight:800;color:#1f2557">${t}</div><div style="font-size:13px;color:#4a5079;line-height:1.5;padding-top:2px">${d}</div></td></tr>`).join('');

  const preheader = `${counts.critical ? `${counts.critical} critical` : ''}${counts.critical && counts.high ? ', ' : ''}${counts.high ? `${counts.high} high` : ''} on ${host}. What is affected and how to fix it.`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(copy.subject)}</title></head>
<body style="margin:0;padding:0;background:#eef1fb">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1fb;background-image:linear-gradient(180deg,#0f1230 0%,#1b2050 300px,#eef1fb 300px,#eef1fb 100%)"><tr><td align="center" style="padding:28px 12px 36px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px">
  <tr><td style="padding:0 6px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td><img src="${appBase}/icons/logo-mark-white.png" width="64" height="24" alt="Web Monitor" style="display:block;border:0;height:24px;width:auto"></td>
    <td align="right" style="${FONT};font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#aab7f0;font-weight:700">Security alert</td>
  </tr></table></td></tr>

  <tr><td style="border-radius:22px;background:#7a1f33;background-image:linear-gradient(135deg,#3a1030 0%,${top === 'critical' ? '#a3243f' : '#b4501f'} 60%,${top === 'critical' ? '#e5536a' : '#f08a4b'} 100%)">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:28px 28px 26px;${FONT}">
      <span style="display:inline-block;background:rgba(255,255,255,.18);color:#ffffff;border-radius:999px;padding:6px 12px;font-size:11px;font-weight:800;letter-spacing:1.5px;text-transform:uppercase">&#9888; ${esc(copy.eyebrow)} · ${top === 'critical' ? 'Critical' : 'High'}</span>
      <div style="font-size:26px;line-height:1.2;font-weight:800;color:#ffffff;padding-top:14px">${esc(copy.headline)}</div>
      <div style="font-size:13px;color:#f7d6dc;padding-top:8px">${esc(host)} · detected ${esc(when(payload.at))}</div>
    </td></tr></table>
  </td></tr>

  <tr><td style="padding-top:16px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:22px">
      <tr><td style="padding:26px 28px 6px;${FONT};font-size:15px;color:#1f2557;line-height:1.6">
        Hi ${esc(firstName(user))},<br><br>${copy.intro}
      </td></tr>
      <tr><td style="padding:12px 24px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${['critical', 'high', 'medium', 'low'].map(tile).join('')}</tr></table></td></tr>

      <tr><td style="padding:22px 28px 0">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7fd;border:1px solid #e6eafb;border-radius:16px"><tr><td style="padding:18px 18px 6px">
          <div style="${FONT};font-size:12px;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#5868cf;padding-bottom:12px">What to do now</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${steps}</table>
        </td></tr></table>
      </td></tr>

      ${body}

      <tr><td align="center" style="padding:26px 28px 8px">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" style="border-radius:14px;background:#5868cf;background-image:linear-gradient(135deg,#4653ae,#8799e8)">
          <a href="${esc(siteLink)}" style="display:inline-block;padding:16px 34px;${FONT};font-size:15px;font-weight:800;color:#ffffff;text-decoration:none;border-radius:14px">${esc(copy.button)} &rarr;</a>
        </td></tr></table>
      </td></tr>

      <tr><td style="padding:18px 28px 24px;${FONT};font-size:12px;color:#8a90b2;line-height:1.6">
        There can be a short delay between the check and this email. If you have already fixed these, you can ignore it: the next check confirms it and you will get an all-clear.
        ${kind === 'vulnerability' ? 'For questions about a specific vulnerability, the plugin, theme or package author is the best contact. Data: the CVE List, OSV.dev and the official release lists.' : ''}
        This is an automated assessment, not a penetration test.
      </td></tr>
    </table>
  </td></tr>

  <tr><td align="center" style="padding:22px 12px 0;${FONT};font-size:11px;color:#8a90b2;line-height:1.7">
    <b style="color:#4a5079">Web Monitor</b> · uptime, speed and security for your sites · by Ruyalab<br>
    You get this because you monitor ${esc(host)} with Web Monitor and critical security emails are on.<br>
    <a href="${esc(settingsLink)}" style="color:#5868cf">Alert settings</a> &nbsp;·&nbsp; <a href="${esc(unsubscribeLink)}" style="color:#5868cf">Stop security emails</a>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;

  const textItems = kind === 'vulnerability'
    ? [...(payload.runtime || []).map((r) => `- [${sevOf(r)}] ${r.component} ${r.version}: ${r.title}. Fix: ${r.fix}`),
      ...(payload.packages || []).slice().sort(bySeverity).map((p) => `- [${sevOf(p)}${p.cvss?.score != null ? `, CVSS ${p.cvss.score}` : ''}] ${p.name} ${p.version}: ${p.summary}${(p.ids || [])[0] ? ` (${p.ids[0]})` : ''}. Fix: ${p.fixed ? `update to ${p.fixed} or later` : p.fixAbove ? `update to a version newer than ${p.fixAbove}` : 'no fix yet; remove or replace it'}`)]
    : kind === 'suspicious_file' ? (payload.files || []).map((f) => `- [${sevOf(f)}] ${f.path}${f.line ? `:${f.line}` : ''}: ${f.title}`)
      : (payload.titles || []).map((t) => `- ${t}`);
  const text = [`Hi ${firstName(user)},`, '', copy.intro.replace(/<[^>]+>/g, ''), '',
    `Critical ${counts.critical} · High ${counts.high} · Medium ${counts.medium} · Low ${counts.low}`, '',
    'What to do now:', ...STEPS[kind].map(([t, d], i) => `${i + 1}. ${t}: ${d}`), '', ...textItems, '',
    `${copy.button}: ${siteLink}`, '', `Alert settings: ${settingsLink}`, `Stop security emails: ${unsubscribeLink}`].join('\n');
  return { subject: copy.subject, html, text };
}

// ---------- site down / back up ----------

const minutesBetween = (a, b) => Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / 60000));
const duration = (min) => (min < 60 ? plural(min, 'minute') : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`);

/** {subject, html, text} for site_down / site_up. */
export function renderDowntimeEmail({ kind, payload, user, site, siteLink, settingsLink, unsubscribeLink, appBase = 'https://webmonitor.ruyalab.com' }) {
  const host = hostOf(site.url);
  const down = kind === 'site_down';
  const mins = minutesBetween(payload.since, payload.at);
  const subject = down ? `${site.name} has been down for ${duration(mins)}` : `${site.name} is back up after ${duration(mins)}`;
  const headline = down ? `${site.name} is down` : `${site.name} is back up`;
  const intro = down
    ? `<b>${esc(site.name)}</b> (${esc(host)}) has not been answering since ${esc(when(payload.since))}, ${esc(duration(mins))} so far. We check it every minute and only email when an outage lasts 30 minutes, so this is not a short restart or deploy.`
    : `<b>${esc(site.name)}</b> (${esc(host)}) is answering again${payload.responseTime != null ? ` (in ${Math.round(payload.responseTime)} ms)` : ''}. It was down from ${esc(when(payload.since))} for about ${esc(duration(mins))}.`;
  const accent = down ? ['#3a1030', '#a3243f', '#e5536a'] : ['#0f3a2c', '#1d7a55', '#3fbf8a'];
  const detail = down ? `<tr><td style="padding:18px 28px 0">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7fd;border:1px solid #e6eafb;border-radius:16px"><tr><td style="padding:16px 18px;${FONT}">
          <div style="font-size:12px;font-weight:800;letter-spacing:2px;text-transform:uppercase;color:#5868cf;padding-bottom:8px">What we see</div>
          <div style="font-size:14px;color:#1f2557;line-height:1.55">${esc(payload.reason || 'The site is not answering.')}</div>
          ${payload.hint ? `<div style="font-size:13px;color:#4a5079;line-height:1.55;padding-top:8px"><b>What to do:</b> ${esc(payload.hint)}</div>` : ''}
        </td></tr></table>
      </td></tr>` : '';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#eef1fb">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(down ? `${host} has not answered for ${duration(mins)}.` : `${host} is answering again.`)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1fb;background-image:linear-gradient(180deg,#0f1230 0%,#1b2050 260px,#eef1fb 260px,#eef1fb 100%)"><tr><td align="center" style="padding:28px 12px 36px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px">
  <tr><td style="padding:0 6px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td><img src="${appBase}/icons/logo-mark-white.png" width="64" height="24" alt="Web Monitor" style="display:block;border:0;height:24px;width:auto"></td>
    <td align="right" style="${FONT};font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#aab7f0;font-weight:700">Uptime alert</td>
  </tr></table></td></tr>
  <tr><td style="border-radius:22px;background:${accent[1]};background-image:linear-gradient(135deg,${accent[0]} 0%,${accent[1]} 60%,${accent[2]} 100%)">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:28px 28px 26px;${FONT}">
      <span style="display:inline-block;background:rgba(255,255,255,.18);color:#ffffff;border-radius:999px;padding:6px 12px;font-size:11px;font-weight:800;letter-spacing:1.5px;text-transform:uppercase">${down ? `&#9888; Down ${esc(duration(mins))}` : `&#10003; Recovered`}</span>
      <div style="font-size:26px;line-height:1.2;font-weight:800;color:#ffffff;padding-top:14px">${esc(headline)}</div>
      <div style="font-size:13px;color:#f1f3ff;padding-top:8px">${esc(host)} · ${esc(when(payload.at))}</div>
    </td></tr></table>
  </td></tr>
  <tr><td style="padding-top:16px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:22px">
      <tr><td style="padding:26px 28px 6px;${FONT};font-size:15px;color:#1f2557;line-height:1.6">Hi ${esc(firstName(user))},<br><br>${intro}</td></tr>
      ${detail}
      <tr><td align="center" style="padding:26px 28px 8px">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" style="border-radius:14px;background:#5868cf;background-image:linear-gradient(135deg,#4653ae,#8799e8)">
          <a href="${esc(siteLink)}" style="display:inline-block;padding:16px 34px;${FONT};font-size:15px;font-weight:800;color:#ffffff;text-decoration:none;border-radius:14px">${down ? 'See the outage' : 'Open the site in Web Monitor'} &rarr;</a>
        </td></tr></table>
      </td></tr>
      <tr><td style="padding:18px 28px 24px;${FONT};font-size:12px;color:#8a90b2;line-height:1.6">
        ${down ? 'We email you again when it is back up. Every outage, short ones included, is listed in the site\'s downtime history.' : 'The outage is in the site\'s downtime history and in your monthly report.'}
      </td></tr>
    </table>
  </td></tr>
  <tr><td align="center" style="padding:22px 12px 0;${FONT};font-size:11px;color:#8a90b2;line-height:1.7">
    <b style="color:#4a5079">Web Monitor</b> · uptime, speed and security for your sites · by Ruyalab<br>
    You get this because you monitor ${esc(host)} with Web Monitor and site-down emails are on.<br>
    <a href="${esc(settingsLink)}" style="color:#5868cf">Alert settings</a> &nbsp;·&nbsp; <a href="${esc(unsubscribeLink)}" style="color:#5868cf">Stop site-down emails</a>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
  const text = [`Hi ${firstName(user)},`, '', intro.replace(/<[^>]+>/g, ''), '',
    ...(down ? [`What we see: ${payload.reason || 'The site is not answering.'}`, ...(payload.hint ? [`What to do: ${payload.hint}`] : []), ''] : []),
    `${down ? 'See the outage' : 'Open the site'}: ${siteLink}`, '', `Alert settings: ${settingsLink}`, `Stop site-down emails: ${unsubscribeLink}`].join('\n');
  return { subject, html, text };
}

// ---------- Release Radar ----------

/**
 * The radar email for one owner and step, or null. `phase` 'announce' is emailed only for critical or high
 * advisories (the bell has the rest); 'release' always is. `sites` = [{ id, name, version, target }].
 */
export function advisoryEmail(owner, adv, phase, sites, at = new Date()) {
  if (!sites.length || (phase === 'announce' && RANK[adv.severity] < 3)) return null;
  return {
    userId: owner, websiteId: sites[0].id, kind: 'advisory',
    payload: { phase, title: adv.title, component: adv.label, severity: adv.severity, cves: (adv.cves || []).slice(0, 5),
      releaseAt: adv.release_at || null, url: adv.url || null, mitigation: String(adv.mitigation || '').slice(0, 600),
      sites: sites.slice(0, 20).map((x) => ({ name: x.name, version: x.version, target: x.target || null })), at: at.toISOString() },
  };
}

// Node.js announces the day only (stored at 00:00 UTC).
const releaseWhen = (iso) => (/T00:00:00(\.000)?Z$/.test(iso)
  ? new Date(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  : when(iso));

/** {subject, html, text} for a Release Radar email. */
export function renderAdvisoryEmail({ payload, user, radarLink, settingsLink, unsubscribeLink, appBase = 'https://webmonitor.ruyalab.com' }) {
  const ahead = payload.phase === 'announce';
  const sev = sevOf(payload);
  const sites = payload.sites || [];
  const names = sites.length === 1 ? sites[0].name : `${sites.length} sites`;
  const crit = sev === 'critical' ? 'Critical: ' : '';
  const subject = ahead
    ? `${crit}${payload.component} security release ${payload.releaseAt ? `on ${releaseWhen(payload.releaseAt)}` : 'ahead'}, affects ${names}`
    : `${crit}${payload.component} security fix is out, upgrade ${names}`;
  const headline = ahead ? `${payload.component} security release ahead` : `${payload.component} security fix is out`;
  const intro = ahead
    ? `The ${esc(payload.component)} team has announced a security release${payload.releaseAt ? ` for <b>${esc(releaseWhen(payload.releaseAt))}</b>` : ''}, highest severity <b>${esc(sev)}</b>. ${sites.length === 1 ? 'Your site runs' : 'These sites of yours run'} an affected version. Plan the upgrade now so it goes in as soon as the fix is out; we email you again when it is.`
    : `The ${esc(payload.component)} security fix is out${sev === 'critical' || sev === 'high' ? `, highest severity <b>${esc(sev)}</b>` : ''}. ${sites.length === 1 ? 'Your site runs' : 'These sites of yours run'} an affected version: upgrade to the version shown. We mark each site patched as soon as it reports the new version.`;
  const rows = sites.map((x) => `<tr><td style="padding:10px 0;border-top:1px solid #e6eafb;${FONT};font-size:14px;color:#1f2557"><b>${esc(x.name)}</b></td>
    <td align="right" style="padding:10px 0;border-top:1px solid #e6eafb;${MONO};font-size:13px;color:#4a5079;white-space:nowrap">${esc(payload.component)} ${esc(x.version)}${!ahead ? ` &rarr; <b style="color:#1d7a55">${esc(x.target || 'a supported branch')}</b>` : ''}</td></tr>`).join('');
  const accent = sev === 'critical' ? ['#3a1030', '#a3243f', '#e5536a'] : ['#1b2050', '#4653ae', '#8799e8'];
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#eef1fb">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(ahead ? `Affects ${names}. Plan the upgrade.` : `Upgrade ${names}.`)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1fb;background-image:linear-gradient(180deg,#0f1230 0%,#1b2050 260px,#eef1fb 260px,#eef1fb 100%)"><tr><td align="center" style="padding:28px 12px 36px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px">
  <tr><td style="padding:0 6px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td><img src="${appBase}/icons/logo-mark-white.png" width="64" height="24" alt="Web Monitor" style="display:block;border:0;height:24px;width:auto"></td>
    <td align="right" style="${FONT};font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#aab7f0;font-weight:700">Release Radar</td>
  </tr></table></td></tr>
  <tr><td style="border-radius:22px;background:${accent[1]};background-image:linear-gradient(135deg,${accent[0]} 0%,${accent[1]} 60%,${accent[2]} 100%)">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:28px 28px 26px;${FONT}">
      <span style="display:inline-block;background:rgba(255,255,255,.18);color:#ffffff;border-radius:999px;padding:6px 12px;font-size:11px;font-weight:800;letter-spacing:1.5px;text-transform:uppercase">${ahead ? '&#9200; Coming' : '&#10003; Fix released'} · ${esc(sev)}</span>
      <div style="font-size:26px;line-height:1.2;font-weight:800;color:#ffffff;padding-top:14px">${esc(headline)}</div>
      <div style="font-size:13px;color:#f1f3ff;padding-top:8px">${esc(payload.title)}${payload.cves?.length ? ` · ${esc(payload.cves.join(', '))}` : ''}</div>
    </td></tr></table>
  </td></tr>
  <tr><td style="padding-top:16px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:22px">
      <tr><td style="padding:26px 28px 6px;${FONT};font-size:15px;color:#1f2557;line-height:1.6">Hi ${esc(firstName(user))},<br><br>${intro}</td></tr>
      <tr><td style="padding:14px 28px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table></td></tr>
      ${payload.mitigation ? `<tr><td style="padding:16px 28px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7fd;border:1px solid #e6eafb;border-radius:16px"><tr><td style="padding:14px 18px;${FONT};font-size:13px;color:#4a5079;line-height:1.55"><b style="color:#1f2557">${ahead ? 'Do this now' : 'Until you upgrade'}:</b> ${esc(payload.mitigation)}</td></tr></table></td></tr>` : ''}
      <tr><td align="center" style="padding:26px 28px 8px">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" style="border-radius:14px;background:#5868cf;background-image:linear-gradient(135deg,#4653ae,#8799e8)">
          <a href="${esc(radarLink)}" style="display:inline-block;padding:16px 34px;${FONT};font-size:15px;font-weight:800;color:#ffffff;text-decoration:none;border-radius:14px">Open Release Radar &rarr;</a>
        </td></tr></table>
      </td></tr>
      <tr><td style="padding:18px 28px 24px;${FONT};font-size:12px;color:#8a90b2;line-height:1.6">
        ${payload.url ? `Official notice: <a href="${esc(payload.url)}" style="color:#5868cf">${esc(hostOf(payload.url))}</a>. ` : ''}Versions come from what your sites report to Web Monitor.
      </td></tr>
    </table>
  </td></tr>
  <tr><td align="center" style="padding:22px 12px 0;${FONT};font-size:11px;color:#8a90b2;line-height:1.7">
    <b style="color:#4a5079">Web Monitor</b> · uptime, speed and security for your sites · by Ruyalab<br>
    You get this because your sites run ${esc(payload.component)} and security emails are on.<br>
    <a href="${esc(settingsLink)}" style="color:#5868cf">Alert settings</a> &nbsp;·&nbsp; <a href="${esc(unsubscribeLink)}" style="color:#5868cf">Stop security emails</a>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
  const text = [`Hi ${firstName(user)},`, '', intro.replace(/<[^>]+>/g, ''), '',
    ...sites.map((x) => `- ${x.name}: ${payload.component} ${x.version}${!ahead ? ` -> ${x.target || 'a supported branch'}` : ''}`),
    ...(payload.mitigation ? ['', `${ahead ? 'Do this now' : 'Until you upgrade'}: ${payload.mitigation}`] : []), '',
    `Release Radar: ${radarLink}`, ...(payload.url ? [`Official notice: ${payload.url}`] : []), '', `Alert settings: ${settingsLink}`, `Stop security emails: ${unsubscribeLink}`].join('\n');
  return { subject, html, text };
}

// ---------- sending ----------

/**
 * Sends up to `limit` queued alerts (site-down first); returns how many went out. The 15-minute job sends every kind;
 * the minute job passes `kinds` = DOWNTIME_KINDS so down and back-up emails do not wait for it.
 */
export async function sendDueAlertEmails(env, at = new Date(), limit = SEND_PER_RUN, { kinds = null } = {}) {
  if (!emailConfigured(env)) return { skipped: 'not-configured', sent: 0 };
  if (limit <= 0) return { sent: 0 };
  const since = new Date(at.getTime() - MAX_AGE_MS).toISOString();
  const kindFilter = kinds ? ` AND e.kind IN (${kinds.map(() => '?').join(', ')})` : '';
  const { results } = await env.DB.prepare(`SELECT e.*, u.email, u.name AS user_name, u.notify_prefs, u.status, w.name AS site_name, w.url AS site_url
    FROM alert_emails e JOIN users u ON u.id = e.user_id LEFT JOIN websites w ON w.id = e.website_id AND w.owner_id = e.user_id
    WHERE e.sent_at IS NULL AND e.attempts < ? AND e.created_at >= ?${kindFilter}
    ORDER BY CASE e.kind WHEN 'site_down' THEN 0 WHEN 'site_up' THEN 1 ELSE 2 END, e.created_at LIMIT ?`)
    .bind(MAX_ATTEMPTS, since, ...(kinds || []), limit).all();
  let sent = 0; let skipped = 0; let failed = 0;
  for (const row of results) {
    const prefs = parseJson(row.notify_prefs) || {};
    const payload = parseJson(row.payload) || {};
    const done = (note) => env.DB.prepare('UPDATE alert_emails SET sent_at = ?, last_error = ? WHERE id = ?').bind(at.toISOString(), note, row.id).run();
    const off = prefs[prefKey(row.kind)] === false;
    if (row.kind === 'advisory' && !off && row.status === 'active' && row.email) {
      try {
        const unsubscribeLink = await unsubscribeUrl(env, row.user_id, 'security');
        const email = renderAdvisoryEmail({ payload, user: { name: row.user_name }, radarLink: `${appUrl(env)}/app/radar`,
          settingsLink: `${appUrl(env)}/app?alertSettings=1`, unsubscribeLink, appBase: appUrl(env) });
        await resendSend(env, { to: row.email, from: env.ALERT_EMAIL_FROM || env.REPORT_EMAIL_FROM, unsubscribeLink, ...email });
        await done(null);
        sent += 1;
      } catch (error) {
        failed += 1;
        await env.DB.prepare('UPDATE alert_emails SET attempts = attempts + 1, last_error = ? WHERE id = ?').bind(String(error.message).slice(0, 300), row.id).run();
      }
      continue;
    }
    if (off || row.status !== 'active' || !row.site_url || !row.email) {
      await done(off ? 'off' : 'skipped');
      skipped += 1;
      continue;
    }
    // A down email still waiting when the site already recovered is dropped, and "back up" only follows a down
    // email that went out for the same outage.
    if (row.kind === 'site_down' || row.kind === 'site_up') {
      const pair = row.kind === 'site_down'
        ? await env.DB.prepare(`SELECT 1 AS x FROM alert_emails WHERE website_id = ? AND kind = 'site_up' AND created_at >= ? LIMIT 1`).bind(row.website_id, row.created_at).first()
        : await env.DB.prepare(`SELECT 1 AS x FROM alert_emails WHERE website_id = ? AND kind = 'site_down' AND sent_at IS NOT NULL AND last_error IS NULL
            AND created_at >= ? AND created_at <= ? LIMIT 1`).bind(row.website_id, payload.since || row.created_at, row.created_at).first();
      if (row.kind === 'site_down' ? pair : !pair) {
        await done(row.kind === 'site_down' ? 'recovered' : 'no-down-email');
        skipped += 1;
        continue;
      }
    }
    try {
      const downtime = DOWNTIME_KINDS.includes(row.kind);
      const unsubscribeLink = await unsubscribeUrl(env, row.user_id, downtime ? 'downtime' : 'security');
      const render = downtime ? renderDowntimeEmail : renderAlertEmail;
      const email = render({ kind: row.kind, payload, user: { name: row.user_name },
        site: { id: row.website_id, name: row.site_name, url: row.site_url },
        siteLink: downtime ? `${appUrl(env)}/app?site=${encodeURIComponent(row.website_id)}`
          : `${appUrl(env)}/app?site=${encodeURIComponent(row.website_id)}&alertType=${row.kind === 'vulnerability' ? 'vulnerability' : row.kind === 'suspicious_file' ? 'suspicious_file' : 'ruyashield_critical'}`,
        settingsLink: `${appUrl(env)}/app?alertSettings=1`, unsubscribeLink, appBase: appUrl(env) });
      await resendSend(env, { to: row.email, from: env.ALERT_EMAIL_FROM || env.REPORT_EMAIL_FROM, unsubscribeLink, ...email });
      await done(null);
      sent += 1;
    } catch (error) {
      failed += 1;
      await env.DB.prepare('UPDATE alert_emails SET attempts = attempts + 1, last_error = ? WHERE id = ?').bind(String(error.message).slice(0, 300), row.id).run();
    }
  }
  return { due: results.length, sent, skipped, failed };
}
