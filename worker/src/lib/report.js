// Site health report: uptime and speed from Web Monitor, the public security check, and RuyaShield findings,
// for one site over a period. One score summarises the parts that have data; parts without data are listed as
// "not measured" and left out of the score instead of counting as a pass.
import { ApiError, UP_STATUSES, dayKey, daysAgo, hourKey, parseJson } from './util.js';
import { readSecurityScan } from './securityScan.js';
import { readVitals } from './webVitals.js';
import { ruyashieldForSite } from './ruyashield.js';
import { cveCvss } from './vulnerabilities.js';
import { configFindings, runtimeCvss } from './ratings.js';
import { brandFor } from './branding.js';
import { readAccessibility } from './accessibility.js';
import { securityActivity } from './wpSecurity.js';
import { readClarity } from './clarity.js';

// Microsoft Clarity days in the period: sessions added up, percentages and scroll depth averaged over the days.
export function visitorExperience(clarity) {
  const days = clarity?.history || [];
  if (!clarity?.connected || !days.length) return clarity?.connected ? { connected: true, days: 0, links: clarity.links } : null;
  const avg = (pick) => {
    const v = days.map(pick).filter((x) => typeof x === 'number');
    return v.length ? Math.round((v.reduce((t, x) => t + x, 0) / v.length) * 10) / 10 : null;
  };
  const sum = (pick) => days.reduce((t, d) => t + (pick(d) || 0), 0);
  return {
    connected: true,
    days: days.length,
    sessions: sum((d) => d.sessions),
    users: sum((d) => d.users),
    scrollDepth: avg((d) => d.scrollDepth),
    rageClicks: avg((d) => d.rageClicks?.percent),
    deadClicks: avg((d) => d.deadClicks?.percent),
    quickbacks: avg((d) => d.quickbacks?.percent),
    scriptErrors: avg((d) => d.scriptErrors?.percent),
    topPages: days[days.length - 1].topPages || [],
    links: clarity.links,
  };
}

// 1 = the last 24 hours, read from the per-minute checks (hour by hour) instead of the daily totals.
export const REPORT_PERIODS = [1, 7, 30, 90];

// Uptime is scored only with at least an hour of checks (one a minute); before that it shows "measuring".
export const MIN_UPTIME_CHECKS = 60;
const SINCE_MAX_DAYS = 90;

/** A "Since…" start: an ISO time in the last 90 days, not in the future. Returns a Date or throws. */
export function parseSince(input, now = new Date()) {
  const at = new Date(String(input || ''));
  if (!input || Number.isNaN(at.getTime())) throw new ApiError(400, 'Choose a valid start date and time.');
  if (at.getTime() > now.getTime() + 60000) throw new ApiError(400, 'The start can not be in the future.');
  if (at.getTime() < now.getTime() - SINCE_MAX_DAYS * 86400e3) throw new ApiError(400, `The start can be at most ${SINCE_MAX_DAYS} days ago.`);
  return at;
}

// Per-hour buckets {day, total, up, response_sum} for the last 24 hours, from the stored minute checks.
async function hourRows(env, siteId, from) {
  const { results } = await env.DB.prepare('SELECT hour, checks FROM check_hours WHERE website_id = ? AND hour >= ? ORDER BY hour')
    .bind(siteId, hourKey(from)).all();
  const since = Math.floor(from.getTime() / 1000);
  return results.map((row) => {
    const bucket = { day: `${row.hour.slice(0, 10)} ${row.hour.slice(11, 13)}:00 UTC`, total: 0, up: 0, response_sum: 0 };
    for (const c of parseJson(row.checks) || []) {
      if (c[0] < since) continue;
      bucket.total += 1;
      if (UP_STATUSES.includes(c[1])) { bucket.up += 1; bucket.response_sum += c[2] || 0; }
    }
    return bucket;
  }).filter((b) => b.total);
}
const MAX_INCIDENTS = 10;
const MAX_INCIDENT_LIST = 50;
const MAX_ITEMS = 15;

// Weights of the overall score. A part without data is dropped and the rest re-weighted.
export const SCORE_WEIGHTS = { uptime: 40, security: 30, speed: 20, publicChecks: 10 };

const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));
const round1 = (n) => Math.round(n * 10) / 10;

// 99.9 % or better scores 100; 95 % or worse scores 0; linear in between.
export const uptimeScore = (pct) => clamp(((pct - 95) / (99.9 - 95)) * 100);

// Open RuyaShield findings: critical -25, high -10, medium -3, low -1 each.
export const securityScore = (open) => clamp(100 - (open.critical || 0) * 25 - (open.high || 0) * 10 - (open.medium || 0) * 3 - (open.low || 0));

const SSL_POINTS = { 'A+': 100, A: 100, 'A-': 90, B: 75, C: 50, D: 30, E: 20, F: 0, T: 0, M: 0 };

// SSL grade, minus 5 per missing security header (at most 30), and 0 if Google Safe Browsing lists the site.
export function publicChecksScore(scan) {
  if (!scan?.checkedAt) return null;
  if (scan.malware?.status === 'flagged') return 0;
  const ssl = scan.ssl?.grade ? SSL_POINTS[scan.ssl.grade] : null;
  const missing = Array.isArray(scan.headers?.missing) ? scan.headers.missing.length : null;
  if (ssl == null && missing == null) return null;
  return clamp((ssl ?? 100) - Math.min(30, (missing ?? 0) * 5));
}

export function overallScore(parts) {
  const scored = Object.entries(parts).filter(([, v]) => typeof v === 'number');
  if (!scored.length) return null;
  const weight = scored.reduce((t, [k]) => t + SCORE_WEIGHTS[k], 0);
  return clamp(scored.reduce((t, [k, v]) => t + v * SCORE_WEIGHTS[k], 0) / weight);
}

// Minutes of an incident that fall inside [from, to].
const minutesWithin = (incident, from, to) => {
  const start = Math.max(Date.parse(incident.started_at), from.getTime());
  const end = Math.min(incident.ended_at ? Date.parse(incident.ended_at) : to.getTime(), to.getTime());
  return end > start ? (end - start) / 60000 : 0;
};

// Integration lists may hold strings or small objects; the report shows plain text.
const textOf = (item) => (typeof item === 'string' ? item : item?.message || item?.title || item?.issue || item?.text || item?.description || '');
const texts = (list, max = MAX_ITEMS) => [...new Set((Array.isArray(list) ? list : []).map(textOf).map((t) => String(t).trim()).filter(Boolean))].slice(0, max);

const labMetrics = (lab) => (lab ? {
  strategy: lab.strategy,
  score: lab.score ?? null,
  fetchedAt: lab.fetchedAt || null,
  metrics: ['lcp', 'fcp', 'cls', 'tbt', 'inp'].map((k) => lab[k] && { key: k, display: lab[k].display, status: lab[k].status }).filter(Boolean)
    .concat(lab.speedIndex ? [{ key: 'speedIndex', display: lab.speedIndex.display, status: null }] : []),
  opportunities: (lab.opportunities || []).slice(0, 5),
} : null);

const fieldMetrics = (f) => (f ? {
  formFactor: f.formFactor, period: f.period || null,
  metrics: ['lcp', 'inp', 'cls'].map((k) => f[k] && { key: k, p75: f[k].p75, status: f[k].status, good: f[k].good }).filter(Boolean),
} : null);

// "What to fix first": the problems this report found, most serious first. Only real findings, no filler.
function actionPlan({ uptime, security, publicChecks, speed, siteHealth, seo, patching }) {
  const items = [];
  const add = (priority, area, text) => items.push({ priority, area, text });
  const dl = publicChecks?.domain?.daysLeft;
  if (dl != null && dl <= 30) add(dl <= 7 ? 'critical' : 'high', 'Domain', dl < 0 ? `Domain ${publicChecks.domain.name} has expired: renew it now.` : `Renew domain ${publicChecks.domain.name}: it expires in ${dl} day${dl === 1 ? '' : 's'}.`);
  if (publicChecks?.mixedContent?.length) add('medium', 'HTTPS', `Load ${publicChecks.mixedContent.length} resource${publicChecks.mixedContent.length === 1 ? '' : 's'} over HTTPS instead of HTTP (mixed content), starting with ${publicChecks.mixedContent[0]}.`);
  if (publicChecks?.brokenLinks?.broken?.length) add('low', 'Links', `Fix ${publicChecks.brokenLinks.broken.length} broken link${publicChecks.brokenLinks.broken.length === 1 ? '' : 's'} on the home page, e.g. ${publicChecks.brokenLinks.broken[0].url}.`);
  for (const a of patching?.advisories || []) {
    if (a.state === 'affected') add(a.severity === 'critical' ? 'critical' : 'high', 'Security releases', a.target ? `Upgrade ${a.component} ${a.version} to ${a.target} (${a.title}).` : `${a.title}: ${a.status === 'announced' ? 'apply the mitigation now; the fix is due soon' : 'move to a supported branch'}.`);
  }
  for (const r of patching?.runtime || []) add(r.severity === 'high' ? 'high' : 'medium', 'Security releases', `${r.title}. ${r.fix}`);
  if (patching?.packages?.length) add(patching.packages.some((p) => ['critical', 'high'].includes(p.severity)) ? 'high' : 'medium', 'Vulnerable packages', `Update ${patching.packages.length} package${patching.packages.length === 1 ? '' : 's'} with known vulnerabilities, starting with ${patching.packages[0].name} ${patching.packages[0].version}${patching.packages[0].fixed ? ` → ${patching.packages[0].fixed}` : ''}.`);
  if (security.open?.critical) add('critical', 'Security', `Fix ${security.open.critical} critical RuyaShield finding${security.open.critical === 1 ? '' : 's'}.`);
  if (security.open?.high) add('high', 'Security', `Fix ${security.open.high} high-severity RuyaShield finding${security.open.high === 1 ? '' : 's'}.`);
  if (publicChecks?.malware === 'flagged') add('critical', 'Security', 'Google Safe Browsing lists this site. Clean it and request a review.');
  if (uptime.percent != null && uptime.percent < 99.9) add(uptime.percent < 99 ? 'high' : 'medium', 'Uptime', `Uptime was ${uptime.percent}% with ${uptime.incidentCount} incident${uptime.incidentCount === 1 ? '' : 's'}. Review the longest outages below.`);
  if (publicChecks?.sslGrade && !['A+', 'A', 'A-'].includes(publicChecks.sslGrade)) add('high', 'SSL', `SSL Labs grade is ${publicChecks.sslGrade}. Update the TLS configuration.`);
  if (publicChecks?.missingHeaders?.length) add('medium', 'Security headers', `Add missing headers: ${publicChecks.missingHeaders.join(', ')}.`);
  if (siteHealth?.plugins?.outdated) add('medium', 'Updates', `Update ${siteHealth.plugins.outdated} outdated plugin${siteHealth.plugins.outdated === 1 ? '' : 's'} or package${siteHealth.plugins.outdated === 1 ? '' : 's'}.`);
  const mobile = speed?.lab?.mobile;
  if (mobile?.score != null && mobile.score < 50) add('high', 'Speed', `Mobile PageSpeed score is ${mobile.score}. Start with: ${mobile.opportunities[0]?.title || 'the opportunities below'}.`);
  else if (mobile?.score != null && mobile.score < 90) add('medium', 'Speed', `Mobile PageSpeed score is ${mobile.score}. ${mobile.opportunities[0] ? `Start with: ${mobile.opportunities[0].title}.` : ''}`.trim());
  if (security.open?.medium) add('low', 'Security', `Plan fixes for ${security.open.medium} medium RuyaShield finding${security.open.medium === 1 ? '' : 's'}.`);
  if (seo?.issues?.length) add('low', 'SEO', `${seo.issues.length} SEO issue${seo.issues.length === 1 ? '' : 's'} reported, e.g. ${seo.issues[0]}`);
  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  return items.sort((a, b) => order[a.priority] - order[b.priority]);
}

// Security releases and patching in the period (Release Radar), plus what is still vulnerable now.
const COMPONENT_LABEL = { php: 'PHP', node: 'Node.js', wordpress: 'WordPress', nextjs: 'Next.js' };
async function patchingFor(env, site, from, now) {
  const { results } = await env.DB.prepare(`SELECT a.title, a.component, a.severity, a.cves, a.status, a.fixed, a.released_at,
      s.state, s.version_seen, s.first_seen_at, s.patched_at, s.patched_version
    FROM advisory_sites s JOIN advisories a ON a.id = s.advisory_id
    WHERE s.website_id = ? AND a.status IN ('announced', 'released') AND s.first_seen_at <= ? AND (s.patched_at IS NULL OR s.patched_at >= ?)
    ORDER BY s.first_seen_at DESC LIMIT 20`).bind(site.id, now.toISOString(), from.toISOString()).all();
  const runtime = (() => { try { return JSON.parse(site.runtime || 'null'); } catch { return null; } })();
  const known = (() => { try { return JSON.parse(site.vulnerabilities || 'null'); } catch { return null; } })();
  const advisories = results.map((r) => {
    const version = runtime?.[r.component] || r.version_seen;
    const fixed = (() => { try { return JSON.parse(r.fixed || '{}'); } catch { return {}; } })();
    const parts = String(version || '').split('.');
    const branch = r.component === 'php' || r.component === 'wordpress' ? parts.slice(0, 2).join('.') : parts[0];
    const start = Math.max(Date.parse(r.first_seen_at), r.released_at ? Date.parse(r.released_at) : 0);
    return {
      title: r.title, component: COMPONENT_LABEL[r.component], severity: r.severity, status: r.status, state: r.state,
      cves: (() => { try { return JSON.parse(r.cves || '[]'); } catch { return []; } })(),
      version: r.state === 'patched' ? r.patched_version : version, target: fixed[branch] || null,
      flaggedAt: r.first_seen_at, patchedAt: r.patched_at,
      hoursToPatch: r.patched_at ? Math.round((Date.parse(r.patched_at) - start) / 360000) / 10 : null,
    };
  });
  // CVSS for the first CVE of each item, from the NVD (cached; a few lookups per report at most).
  for (const a of advisories.slice(0, 6)) {
    a.cvss = a.cves[0] ? await cveCvss(env, a.cves[0]).catch(() => null) : null;
  }
  const packages = known?.packages || [];
  const patched = advisories.filter((a) => a.hoursToPatch != null);
  return {
    advisories,
    patchedCount: patched.length,
    openCount: advisories.filter((a) => a.state === 'affected').length,
    medianHoursToPatch: patched.length ? patched.map((a) => a.hoursToPatch).sort((x, y) => x - y)[Math.floor((patched.length - 1) / 2)] : null,
    runtimeKnown: Boolean(runtime),
    themesChecked: Boolean(known?.themesChecked),
    packageTotal: packages.length,
    packageSeverities: packages.map((p) => p.severity),
    packageMaxCvss: packages.reduce((m, p) => (p.cvss?.score != null && p.cvss.score > (m ?? -1) ? p.cvss.score : m), null),
    runtime: (known?.runtime || []).map((r) => ({ ...r, cvss: r.cvss || runtimeCvss(r) })),
    packages: packages.slice(0, 10).map((p) => ({ kind: p.kind || null, name: p.name, version: p.version, severity: p.severity, fixed: p.fixed, cve: p.aliases?.[0] || p.ids?.[0] || null, cvss: p.cvss || null, fixAbove: p.fixAbove || null, ecosystem: p.ecosystem || null })),
    packagesCheckedAt: known?.checkedAt || null,
  };
}

// One summary of every known vulnerability on the site, by severity, with the highest CVSS and what was (and was
// not) assessed. Counts come only from checks that ran; a part that did not run is "not assessed", never zero.
const NORMAL_SEVERITY = { critical: 'critical', high: 'high', moderate: 'medium', medium: 'medium', low: 'low' };
// OWASP Top 10:2025 coverage of this assessment: which categories the automated checks cover, partly cover or do
// not cover. Honest by design: injection, access control and design need manual testing for full coverage.
export const OWASP_2025 = [
  ['A01', 'Broken Access Control'], ['A02', 'Security Misconfiguration'], ['A03', 'Software Supply Chain Failures'],
  ['A04', 'Cryptographic Failures'], ['A05', 'Injection'], ['A06', 'Insecure Design'], ['A07', 'Authentication Failures'],
  ['A08', 'Software or Data Integrity Failures'], ['A09', 'Security Logging and Alerting Failures'], ['A10', 'Mishandling of Exceptional Conditions'],
];
export function owaspCoverage({ packages, publicChecks, ruyashield }) {
  const rs = (yes, no) => (ruyashield ? yes : no);
  const c = {
    A01: rs(['partial', 'RuyaShield penetration tests probe path traversal, open redirects and exposed install pages. Authorization rules inside the application need manual review.'], ['not_covered', 'Needs RuyaShield penetration tests or a manual review.']),
    A02: publicChecks ? ['checked', `Security headers, SSL setup and Safe Browsing${ruyashield ? ', plus RuyaShield checks for exposed files, admin tools, open ports, CORS and DNS' : ''}.`] : ['not_covered', 'The public check has not run yet.'],
    A03: packages ? ['checked', 'Installed plugins, themes and packages against published CVEs, plus PHP, Node.js and WordPress versions.'] : ['not_covered', 'The integration has not reported its software yet.'],
    A04: publicChecks ? ['checked', 'SSL/TLS grade, certificate and HTTPS redirect.'] : ['not_covered', 'The public check has not run yet.'],
    A05: rs(['partial', 'RuyaShield detects SQL injection and reflected XSS on public parameters (when penetration tests are enabled). Logged-in pages, forms and stored XSS need manual testing.'], ['not_covered', 'Needs RuyaShield penetration tests or manual testing.']),
    A06: ['not_covered', 'Design flaws cannot be found by automated checks; they need a design review.'],
    A07: rs(['partial', 'RuyaShield checks login over HTTP, username enumeration, XML-RPC and secrets in code. Password policy and session handling need review.'], ['not_covered', 'Needs RuyaShield checks or a manual review.']),
    A08: ['partial', `Google Safe Browsing${ruyashield ? ', RuyaShield signs of injected code and Web Monitor suspicious-file reports' : ' and Web Monitor suspicious-file scan (when enabled)'}. Update and CI pipelines are not reviewed.`],
    A09: ['partial', 'Web Monitor alerts on downtime, errors and attacks. Whether the site keeps adequate security logs is not assessed.'],
    A10: ['partial', 'Error tracking (with the integration) and checks for exposed error logs. Behaviour under unusual input needs manual testing.'],
  };
  return OWASP_2025.map(([id, name]) => ({ id, name, status: c[id][0], detail: c[id][1] }));
}

export function vulnerabilityAssessment({ patching, security, publicChecks, siteHealth, platform }) {
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  const add = (severity, n = 1) => { const k = NORMAL_SEVERITY[severity]; if (k) counts[k] += n; };
  const cvssScores = [];
  const packagesChecked = Boolean(patching?.packagesCheckedAt);
  if (packagesChecked) {
    for (const s of patching.packageSeverities || []) add(s);
    if (patching.packageMaxCvss != null) cvssScores.push(patching.packageMaxCvss);
  }
  for (const r of patching?.runtime || []) add(r.severity);
  for (const a of patching?.advisories || []) {
    if (a.state !== 'affected') continue;
    add(a.severity);
    if (a.cvss?.score != null) cvssScores.push(a.cvss.score);
  }
  const rsAssessed = Boolean(security?.tracked && security.open && security.lastAssessment);
  if (rsAssessed) {
    for (const k of Object.keys(counts)) add(k, security.open[k] || 0);
    for (const f of security.top || []) if (f.cvss?.score != null) cvssScores.push(Number(f.cvss.score));
  }
  const wordpress = platform === 'wordpress';
  const vulnerableCount = `${patching?.packageTotal ?? 0} vulnerable ${wordpress ? 'plugin' : 'package'}${patching?.packageTotal === 1 ? '' : 's'}`;
  const scope = [
    wordpress
      ? { area: 'WordPress plugins, against WordPress plugin CVEs in the official CVE List', assessed: packagesChecked,
        detail: packagesChecked ? `${vulnerableCount}. Vulnerabilities without a CVE ID are not covered.` : 'Not checked yet: the plugin list or the vulnerability data was not available.' }
      : { area: 'Installed npm and Composer packages, against the OSV.dev vulnerability database', assessed: packagesChecked,
        detail: packagesChecked ? vulnerableCount : 'The integration has not reported a package list.' },
    ...(wordpress ? [{ area: 'WordPress themes, against WordPress theme CVEs in the official CVE List', assessed: packagesChecked && Boolean(patching?.themesChecked),
      detail: packagesChecked && patching?.themesChecked ? 'Installed themes, including inactive ones.' : 'Needs the Web Monitor plugin 1.7.0 or newer on the site.' }] : []),
    { area: 'PHP, Node.js and WordPress versions: end of life and security releases', assessed: Boolean(patching?.runtimeKnown),
      detail: patching?.runtimeKnown ? 'From the versions the site reports.' : 'The site has not reported its versions.' },
    { area: 'SSL / TLS, security headers and Google Safe Browsing', assessed: Boolean(publicChecks), detail: publicChecks ? 'Public checks from outside the site.' : 'No public check yet.' },
    { area: 'RuyaShield automated security checks and automated penetration test (attack surface, when enabled)', assessed: rsAssessed,
      detail: rsAssessed ? 'Open findings from the latest RuyaShield assessment (these can include the vulnerable packages above, shared from Web Monitor).' : !security?.connected ? 'RuyaShield is not connected.' : !security.tracked ? 'The site is not in RuyaShield.' : 'No RuyaShield assessment has run yet.' },
    { area: 'Manual penetration testing', assessed: false, detail: 'Not part of this automated assessment.' },
  ];
  // Every finding in one list with its CVSS: from the advisory where one exists, otherwise rated for its type.
  const config = configFindings(publicChecks);
  for (const c of config) add(c.severity);
  const adv = (c) => (c && c.score != null ? { score: c.score, vector: c.vector, source: c.source || 'advisory' } : null);
  const findings = [
    ...(packagesChecked ? (patching.packages || []).map((p) => ({ kind: p.kind === 'theme' ? 'theme' : p.ecosystem === 'wordpress' ? 'plugin' : 'package', title: `${p.name} ${p.version}${p.cve ? ` (${p.cve})` : ''}`, severity: NORMAL_SEVERITY[p.severity] || 'unknown', cvss: adv(p.cvss), fix: p.fixed ? `Update to ${p.fixed}` : p.fixAbove ? `Update to a version newer than ${p.fixAbove}` : null })) : []),
    ...(patching?.runtime || []).map((r) => ({ kind: 'runtime', title: r.title, severity: NORMAL_SEVERITY[r.severity] || 'high', cvss: r.cvss || null, fix: r.fix })),
    ...(patching?.advisories || []).filter((a) => a.state === 'affected').map((a) => ({ kind: 'release', title: a.title, severity: NORMAL_SEVERITY[a.severity] || 'high', cvss: adv(a.cvss), fix: a.target ? `Update to ${a.target}` : null })),
    ...(rsAssessed ? (security.top || []).map((f) => ({ kind: 'ruyashield', title: f.title, severity: NORMAL_SEVERITY[f.severity] || f.severity, cvss: f.cvss?.score != null ? { score: Number(f.cvss.score), vector: f.cvss.vector, source: f.cvss.source || 'advisory' } : null, owasp: f.owasp?.id || null, fix: null })) : []),
    ...config.map((c) => ({ ...c, fix: null })),
  ].map((f) => ({ ...f, owasp: f.owasp || (f.kind === 'ruyashield' ? null : 'A03') }))
    .sort((a, b) => (b.cvss?.score ?? -1) - (a.cvss?.score ?? -1)).slice(0, 30);
  for (const f of findings) if (f.cvss?.score != null) cvssScores.push(f.cvss.score);
  return {
    counts,
    total: Object.values(counts).reduce((x, y) => x + y, 0),
    configCount: config.length,
    highestCvss: cvssScores.length ? Math.max(...cvssScores) : null,
    findings,
    scope,
    owasp: owaspCoverage({ packages: packagesChecked || Boolean(patching?.runtimeKnown), publicChecks: Boolean(publicChecks), ruyashield: rsAssessed }),
  };
}

// "Since…" rows: hour by hour for up to two days; after that the partial first day (from its minute checks) and
// then whole days.
async function sinceRows(env, siteId, from, now) {
  if (now - from <= 48 * 3600e3) return hourRows(env, siteId, from);
  const firstDay = (await hourRows(env, siteId, from)).filter((b) => b.day.startsWith(dayKey(from)));
  const first = firstDay.reduce((t, b) => ({ ...t, total: t.total + b.total, up: t.up + b.up, response_sum: t.response_sum + b.response_sum }),
    { day: dayKey(from), total: 0, up: 0, response_sum: 0 });
  const { results } = await env.DB.prepare('SELECT day, total, up, response_sum FROM check_days WHERE website_id = ? AND day > ? ORDER BY day')
    .bind(siteId, dayKey(from)).all();
  return [...(first.total ? [first] : []), ...results];
}

/**
 * `days` is 1 (last 24 hours), 7, 30 or 90; `options.since` (a Date or ISO time) measures from that moment to now
 * instead.
 */
export async function buildReport(env, userId, site, days, now = new Date(), { since = null } = {}) {
  const sinceMode = Boolean(since);
  const from = sinceMode ? new Date(since) : daysAgo(days, now);
  // Days the period covers, for the parts that take whole days (logins, Clarity).
  const spanDays = sinceMode ? Math.max(1, Math.ceil((now - from) / 86400e3)) : days;
  // A site added during the period was only monitored from then.
  const created = site.created_at ? new Date(site.created_at) : null;
  const monitoredFrom = created && created > from ? created : from;
  const [dayRows, incidentRows, scan, vitals, ruyashield, patching] = await Promise.all([
    sinceMode ? sinceRows(env, site.id, from, now)
      : days === 1 ? hourRows(env, site.id, from)
        : env.DB.prepare('SELECT day, total, up, response_sum FROM check_days WHERE website_id = ? AND day >= ? ORDER BY day')
          .bind(site.id, dayKey(from)).all().then((r) => r.results),
    env.DB.prepare(`SELECT started_at, ended_at, status, message, cause, component, hint FROM incidents
      WHERE website_id = ? AND (ended_at IS NULL OR ended_at >= ?) AND started_at <= ? ORDER BY started_at DESC`)
      .bind(site.id, from.toISOString(), now.toISOString()).all().then((r) => r.results),
    readSecurityScan(env, site),
    readVitals(env, site),
    ruyashieldForSite(env, userId, site).catch(() => null),
    patchingFor(env, site, from, now).catch(() => null),
  ]);

  // ----- uptime and response time -----
  const total = dayRows.reduce((t, d) => t + d.total, 0);
  const up = dayRows.reduce((t, d) => t + d.up, 0);
  const responseSum = dayRows.reduce((t, d) => t + d.response_sum, 0);
  const uptimePct = total ? round1((up / total) * 100) : null;
  const incidents = incidentRows.map((i) => ({
    startedAt: i.started_at, endedAt: i.ended_at, status: i.status, message: i.message,
    cause: i.cause || null, component: i.component || null, hint: i.hint || null,
    minutes: Math.round(minutesWithin(i, from, now)),
  }));
  const uptime = {
    checks: total,
    // Under an hour of checks the percentage moves with every single check: shown, but not scored.
    measuring: total < MIN_UPTIME_CHECKS,
    percent: uptimePct,
    avgResponseMs: up ? Math.round(responseSum / up) : null,
    downtimeMinutes: incidents.reduce((t, i) => t + i.minutes, 0),
    incidentCount: incidents.length,
    longestIncidents: [...incidents].sort((a, b) => b.minutes - a.minutes).slice(0, MAX_INCIDENTS),
    incidents: incidents.slice(0, MAX_INCIDENT_LIST),
    daily: dayRows.map((d) => ({
      day: d.day,
      uptime: d.total ? round1((d.up / d.total) * 100) : null,
      avgResponseMs: d.up ? Math.round(d.response_sum / d.up) : null,
    })),
  };

  // ----- speed (PageSpeed lab run, refreshed weekly) -----
  const lab = vitals?.lab?.mobile || vitals?.lab?.desktop || null;
  const speed = vitals?.checkedAt && lab ? {
    checkedAt: vitals.checkedAt,
    strategy: lab.strategy,
    score: lab.score,
    lcp: lab.lcp?.display || null,
    cls: lab.cls?.display || null,
    tbt: lab.tbt?.display || null,
    opportunities: (lab.opportunities || []).slice(0, 3),
    lab: { mobile: labMetrics(vitals.lab?.mobile), desktop: labMetrics(vitals.lab?.desktop) },
    field: { phone: fieldMetrics(vitals.field?.phone), desktop: fieldMetrics(vitals.field?.desktop), message: vitals.field?.message || null },
  } : null;

  // ----- site health and SEO, as reported by the site's own integration -----
  const perf = parseJson(site.performance);
  const sec = parseJson(site.security);
  const seoRaw = parseJson(site.seo);
  const siteHealth = perf || sec ? {
    checkedAt: site.details_checked_at || null,
    platform: site.platform,
    versions: [
      ['WordPress', sec?.wordpressVersion], ['PHP', sec?.phpVersion], ['Node.js', sec?.nodeVersion], ['Next.js', sec?.nextVersion],
      [sec?.framework || 'Framework', sec?.frameworkVersion], ['Web Monitor integration', sec?.pluginVersion],
    ].filter(([, v]) => v).map(([name, version]) => ({ name, version })),
    plugins: sec ? { total: sec.totalPlugins ?? null, outdated: sec.outdatedPlugins ?? null, security: sec.securityPlugins ?? null } : null,
    backups: parseJson(site.backup_status),
    cache: parseJson(site.cache_status),
    firewall: sec?.firewall || null,
    server: perf ? {
      performanceScore: perf.performanceScore ?? null,
      loadTime: perf.loadTime ?? null,
      serverResponseTime: perf.serverResponseTime ?? null,
      databaseQueryTime: perf.databaseQueryTime ?? null,
      cpuUsage: perf.cpuUsage ?? null,
      memoryUsage: perf.memoryUsage ?? null,
      diskFreeBytes: perf.diskFreeBytes ?? null,
      diskTotalBytes: perf.diskTotalBytes ?? null,
    } : null,
  } : null;
  const seo = seoRaw ? {
    score: seoRaw.score ?? null,
    siteTitle: seoRaw.siteTitle || null,
    siteDescription: seoRaw.siteDescription || null,
    metaTags: seoRaw.metaTags || null,
    headingStructure: seoRaw.headingStructure || null,
    missingAltTags: seoRaw.altTags ?? null,
    internalLinks: seoRaw.internalLinks ?? null,
    externalLinks: seoRaw.externalLinks ?? null,
    totalContent: seoRaw.totalContent ?? null,
    issues: texts(seoRaw.seoIssues),
  } : null;
  const recommendations = [
    ...texts(perf?.recommendations).map((text) => ({ area: 'Performance', text })),
    ...texts(sec?.recommendations).map((text) => ({ area: 'Security', text })),
    ...texts(seoRaw?.recommendations).map((text) => ({ area: 'SEO', text })),
  ].slice(0, 20);

  // ----- public security check (SSL Labs, headers, Safe Browsing) -----
  const publicChecks = scan?.checkedAt ? {
    checkedAt: scan.checkedAt,
    sslGrade: scan.ssl?.grade || null,
    sslMessage: scan.ssl?.grade ? null : scan.ssl?.message || null,
    malware: scan.malware?.status || null,
    missingHeaders: scan.headers?.missing || [],
    headersChecked: scan.headers?.checked ?? null,
    threats: (scan.malware?.threats || []).map((t) => (typeof t === 'string' ? t : t?.threatType || '')).filter(Boolean),
    domain: scan.domain?.expiresAt ? { name: scan.domain.domain, expiresAt: scan.domain.expiresAt, daysLeft: Math.floor((Date.parse(scan.domain.expiresAt) - Date.now()) / 86400e3) } : null,
    mixedContent: scan.headers?.mixedContent || [],
    cache: scan.headers?.cache || null,
    maintenance: Boolean(scan.headers?.maintenance),
    brokenLinks: scan.links ? { checked: scan.links.checked, broken: scan.links.broken.map((b) => ({ url: b.url, status: b.status })) } : null,
  } : null;

  // ----- RuyaShield -----
  const rs = ruyashield?.site?.tracked ? ruyashield.site : null;
  const security = {
    connected: Boolean(ruyashield?.connected),
    tracked: Boolean(rs),
    orgName: ruyashield?.orgName || null,
    fetchedAt: ruyashield?.fetchedAt || null,
    verified: rs ? rs.asset.status === 'verified' : null,
    open: rs?.findings?.open || null,
    openTotal: rs?.findings?.openTotal ?? null,
    top: rs?.findings?.top || [],
    lastAssessment: rs?.lastAssessment || null,
    link: rs?.link || null,
  };

  // RuyaShield findings only count once an assessment has run; no assessment is "not measured", not a pass.
  const parts = {
    uptime: uptimePct == null || total < MIN_UPTIME_CHECKS ? null : uptimeScore(uptimePct),
    security: security.open && security.lastAssessment ? securityScore(security.open) : null,
    speed: typeof speed?.score === 'number' ? speed.score : null,
    publicChecks: publicChecksScore(scan),
  };

  const brand = await brandFor(env, userId).catch(() => null);
  const accessibility = await readAccessibility(env, site.id).catch(() => null);
  const visitors = visitorExperience(await readClarity(env, site, spanDays, now).catch(() => null));
  const loginActivity = site.platform === 'wordpress' ? await securityActivity(env, site.id, spanDays, now).catch(() => null) : null;
  const assessment = vulnerabilityAssessment({ patching, security, publicChecks, siteHealth, platform: site.platform });

  return {
    site: { id: site.id, name: site.name, url: site.url, platform: site.platform },
    brand,
    period: {
      days: sinceMode ? null : days,
      since: sinceMode ? from.toISOString() : null,
      from: from.toISOString(),
      to: now.toISOString(),
      monitoredFrom: monitoredFrom.toISOString(),
      monitoredMinutes: Math.max(0, Math.round((now - monitoredFrom) / 60000)),
    },
    // The site's saved "Since…" start (the owner's report page offers it); removed from client links.
    savedSince: site.report_since || null,
    generatedAt: now.toISOString(),
    score: { overall: overallScore(parts), parts, weights: SCORE_WEIGHTS },
    uptime,
    speed,
    publicChecks,
    security,
    siteHealth,
    seo,
    recommendations,
    patching,
    assessment,
    accessibility,
    visitors,
    loginActivity,
    actionPlan: actionPlan({ uptime, security, publicChecks, speed, siteHealth, seo, patching }),
  };
}
