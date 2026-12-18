// Release Radar (Pro): security advisories for PHP, Node.js, WordPress and Next.js, followed per site from
// announcement to patch.
// - announced: a release is scheduled (e.g. "PHP security releases on 19 Nov, 14:00 UTC"). Affected sites' owners
//   get the mitigation now.
// - released:  fixed versions are known per branch. Owners get the exact upgrade target for each site.
// - patched:   the site's integration reports a fixed version (the one-minute health check). Owners hear
//   "patched in 3 h 12 min" and the fleet view counts it.
// Exposure rules (e.g. a PHP ini value) narrow "affected" to "exposed" when the integration reports its config.
import { notificationStatement } from './alerts.js';
import { advisoryEmail, alertEmailStatement } from './alertEmail.js';
import { compareVersions, cveCvss, parseSemver } from './vulnerabilities.js';
import { ApiError, newId, parseJson } from './util.js';

export const COMPONENTS = ['php', 'node', 'wordpress', 'nextjs'];
const LABEL = { php: 'PHP', node: 'Node.js', wordpress: 'WordPress', nextjs: 'Next.js' };
const SEVERITIES = ['critical', 'high', 'moderate', 'low'];

/** The branch a version belongs to: PHP / WordPress by major.minor, Node.js / Next.js by major. */
export function branchOf(component, version) {
  const v = parseSemver(version);
  if (!v) return null;
  return component === 'php' || component === 'wordpress' ? `${v[0]}.${v[1]}` : String(v[0]);
}

const asList = (x, fallback) => {
  const v = typeof x === 'string' ? parseJson(x) : x;
  return Array.isArray(v) ? v : fallback;
};
const asObject = (x) => {
  const v = typeof x === 'string' ? parseJson(x) : x;
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
};

/**
 * How one site stands against one advisory. Pure.
 * Returns null when the site does not run the component or its branch is not affected;
 * otherwise { state: 'affected' | 'patched' | 'not_exposed', version, branch, target, exposed }.
 */
export function evaluate(advisory, runtime, securityConfig) {
  const version = runtime?.[advisory.component];
  const branch = branchOf(advisory.component, version);
  if (!branch) return null;
  const branches = asList(advisory.branches, ['*']);
  if (!branches.includes('*') && !branches.includes(branch)) return null;
  const target = asObject(advisory.fixed)[branch] || null;
  if (target && compareVersions(version, target) >= 0) return { state: 'patched', version, branch, target, exposed: null };
  // Exposure: every rule key must be reported and match for "exposed"; a reported mismatch means not exposed.
  const rule = asObject(advisory.exposure);
  const config = asObject(securityConfig);
  let exposed = null;
  const keys = Object.keys(rule);
  if (keys.length && keys.every((k) => k in config)) exposed = keys.every((k) => String(config[k]) === String(rule[k]));
  return { state: exposed === false ? 'not_exposed' : 'affected', version, branch, target, exposed };
}

// ---------- admin: create / update ----------

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

export function validateAdvisory(input, existing = null) {
  const a = { ...(existing || {}) };
  if (input.component !== undefined) {
    if (!COMPONENTS.includes(input.component)) throw new ApiError(400, `component must be one of ${COMPONENTS.join(', ')}`);
    a.component = input.component;
  }
  if (input.title !== undefined) a.title = clean(input.title, 200);
  if (input.severity !== undefined) {
    if (!SEVERITIES.includes(input.severity)) throw new ApiError(400, 'severity must be critical, high, moderate or low');
    a.severity = input.severity;
  }
  if (input.summary !== undefined) a.summary = clean(input.summary, 2000);
  if (input.mitigation !== undefined) a.mitigation = clean(input.mitigation, 2000);
  if (input.url !== undefined) {
    const u = clean(input.url, 500);
    if (u && !/^https:\/\/[^\s]+$/i.test(u)) throw new ApiError(400, 'url must start with https://');
    a.url = u || null;
  }
  if (input.cves !== undefined) {
    const list = (Array.isArray(input.cves) ? input.cves : String(input.cves).split(/[\s,]+/)).map((c) => c.trim().toUpperCase()).filter(Boolean);
    if (list.some((c) => !/^CVE-\d{4}-\d{3,9}$/.test(c))) throw new ApiError(400, 'CVEs look like CVE-2026-12345');
    a.cves = JSON.stringify([...new Set(list)].slice(0, 20));
  }
  if (input.branches !== undefined) {
    const list = (Array.isArray(input.branches) ? input.branches : String(input.branches).split(/[\s,]+/)).map((b) => b.trim()).filter(Boolean);
    if (!list.length || list.some((b) => b !== '*' && !/^\d+(\.\d+)?$/.test(b))) throw new ApiError(400, 'branches are like 8.3, 8.4 (PHP / WordPress) or 22 (Node.js / Next.js), or *');
    a.branches = JSON.stringify(list.slice(0, 20));
  }
  if (input.fixed !== undefined) {
    const obj = typeof input.fixed === 'string' ? Object.fromEntries(input.fixed.split(/[\s,]+/).filter(Boolean).map((x) => x.split(/[:=]/))) : input.fixed || {};
    for (const [b, v] of Object.entries(obj)) {
      if (!/^\d+(\.\d+)?$/.test(b) || !parseSemver(v)) throw new ApiError(400, 'fixed versions are like 8.3:8.3.37, 8.4:8.4.28');
    }
    a.fixed = JSON.stringify(obj);
  }
  if (input.exposure !== undefined) {
    const obj = input.exposure && typeof input.exposure === 'object' ? input.exposure : null;
    if (obj && Object.keys(obj).some((k) => !/^[a-z0-9_.]{1,80}$/.test(k))) throw new ApiError(400, 'exposure keys are config names like session.upload_progress.enabled');
    a.exposure = obj && Object.keys(obj).length ? JSON.stringify(obj) : null;
  }
  if (input.releaseAt !== undefined) {
    const t = input.releaseAt ? Date.parse(input.releaseAt) : NaN;
    if (input.releaseAt && Number.isNaN(t)) throw new ApiError(400, 'releaseAt must be a date and time');
    a.release_at = input.releaseAt ? new Date(t).toISOString() : null;
  }
  if (input.status !== undefined) {
    if (!['draft', 'announced', 'released', 'withdrawn'].includes(input.status)) throw new ApiError(400, 'status must be draft, announced, released or withdrawn');
    a.status = input.status;
  }
  if (!a.component || !a.title || !a.severity) throw new ApiError(400, 'component, title and severity are required');
  if (a.status === 'released' && !Object.keys(asObject(a.fixed)).length) throw new ApiError(400, 'A released advisory needs the fixed version for each branch');
  return a;
}

export async function saveAdvisory(env, input, id = null, at = new Date()) {
  const existing = id ? await env.DB.prepare('SELECT * FROM advisories WHERE id = ?').bind(id).first() : null;
  if (id && !existing) throw new ApiError(404, 'Advisory not found');
  const a = validateAdvisory(input, existing);
  const now = at.toISOString();
  a.id = existing?.id || newId();
  a.created_at = existing?.created_at || now;
  a.updated_at = now;
  a.status = a.status || 'draft';
  if (a.status !== 'draft' && !a.published_at) a.published_at = now;
  if (a.status === 'released' && !a.released_at) a.released_at = now;
  a.source = a.source || input.source || 'manual';
  a.source_ref = a.source_ref ?? input.sourceRef ?? null;
  await env.DB.prepare(`INSERT INTO advisories (id, component, title, severity, cves, summary, mitigation, branches, fixed, exposure, status,
      release_at, url, source, source_ref, created_at, updated_at, published_at, released_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
    ON CONFLICT (id) DO UPDATE SET component = ?2, title = ?3, severity = ?4, cves = ?5, summary = ?6, mitigation = ?7, branches = ?8,
      fixed = ?9, exposure = ?10, status = ?11, release_at = ?12, url = ?13, updated_at = ?17, published_at = ?18, released_at = ?19`)
    .bind(a.id, a.component, a.title, a.severity, a.cves || '[]', a.summary || '', a.mitigation || '', a.branches || '["*"]', a.fixed || '{}',
      a.exposure || null, a.status, a.release_at || null, a.url || null, a.source, a.source_ref, a.created_at, a.updated_at, a.published_at || null, a.released_at || null)
    .run();
  return a;
}

// ---------- matching and notifications ----------

const hours = (ms) => {
  const m = Math.max(1, Math.round(ms / 60000));
  return m < 120 ? `${m} min` : m < 48 * 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.round(m / 1440)} days`;
};
// A release day without a time (Node.js announces only the day) is stored at 00:00 UTC.
export const isDateOnly = (iso) => /T00:00:00(\.000)?Z$/.test(String(iso || ''));
const releaseTime = (iso) => (isDateOnly(iso)
  ? `${new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })} (time not given)`
  : new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC');

/**
 * Matches every live advisory (or just `onlyId`) against Pro sites and sends what is due: the mitigation for
 * announced advisories, the upgrade target once released, and "patched" when a fixed version is seen.
 * One notification per owner per advisory and phase, listing their sites.
 */
export async function syncAdvisories(env, at = new Date(), onlyId = null) {
  const now = at.toISOString();
  const { results: advisories } = await env.DB.prepare(`SELECT * FROM advisories WHERE status IN ('announced', 'released')${onlyId ? ' AND id = ?' : ''}`)
    .bind(...(onlyId ? [onlyId] : [])).all();
  if (!advisories.length) return { advisories: 0 };
  const { results: sites } = await env.DB.prepare(`SELECT w.id, w.name, w.owner_id, w.runtime, w.security_config FROM websites w JOIN users u ON u.id = w.owner_id
    WHERE (u.plan = 'pro' OR u.role = 'admin') AND u.status = 'active' AND w.runtime IS NOT NULL`).all();
  const statements = [];
  let notices = 0;
  for (const adv of advisories) {
    const { results: rows } = await env.DB.prepare('SELECT * FROM advisory_sites WHERE advisory_id = ?').bind(adv.id).all();
    const known = new Map(rows.map((r) => [r.website_id, r]));
    const byOwner = new Map(); // owner -> { announce: [], release: [], patched: [] }
    const bucket = (owner) => byOwner.get(owner) || byOwner.set(owner, { announce: [], release: [], patched: [], ok: [] }).get(owner);
    for (const site of sites) {
      const ev = evaluate(adv, parseJson(site.runtime), site.security_config);
      const row = known.get(site.id);
      if (!ev) {
        // The site no longer runs this component or branch (moved platform, or a runtime once misread): an open
        // match is dropped so the radar does not show "action needed" for something that no longer applies.
        if (row && row.state !== 'patched') {
          statements.push(env.DB.prepare('DELETE FROM advisory_sites WHERE advisory_id = ? AND website_id = ?').bind(adv.id, site.id));
        }
        continue;
      }
      if (!row) {
        // Every site running the component gets a row, so owners also hear "all OK": not exposed, or already on
        // the fixed version (stored as patched with no patched_at: it never needed patching).
        statements.push(env.DB.prepare(`INSERT INTO advisory_sites (advisory_id, website_id, state, version_seen, first_seen_at, patched_version, notified_announce_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .bind(adv.id, site.id, ev.state, ev.version, now, ev.state === 'patched' ? ev.version : null, ev.state === 'affected' ? null : now));
        if (ev.state === 'affected') bucket(site.owner_id)[adv.status === 'released' ? 'release' : 'announce'].push({ site, ev });
        else bucket(site.owner_id).ok.push({ site, ev, reason: okReason(adv, ev, site) });
        continue;
      }
      if (row.state !== 'patched' && ev.state === 'patched') {
        statements.push(env.DB.prepare(`UPDATE advisory_sites SET state = 'patched', patched_at = ?, patched_version = ? WHERE advisory_id = ? AND website_id = ?`)
          .bind(now, ev.version, adv.id, site.id));
        if (row.state === 'affected') {
          const from = Math.max(Date.parse(row.first_seen_at), adv.released_at ? Date.parse(adv.released_at) : 0);
          bucket(site.owner_id).patched.push({ site, ev, took: at.getTime() - from });
        }
        continue;
      }
      if (row.state !== ev.state && ev.state !== 'patched') {
        statements.push(env.DB.prepare('UPDATE advisory_sites SET state = ? WHERE advisory_id = ? AND website_id = ?').bind(ev.state, adv.id, site.id));
      }
      if (ev.state === 'affected' && adv.status === 'released' && !row.notified_release_at) bucket(site.owner_id).release.push({ site, ev });
      if (ev.state === 'affected' && adv.status === 'announced' && !row.notified_announce_at) bucket(site.owner_id).announce.push({ site, ev });
    }

    const label = LABEL[adv.component];
    const cves = asList(adv.cves, []);
    const cveText = cves.length ? ` (${cves.slice(0, 3).join(', ')})` : '';
    for (const [owner, b] of byOwner) {
      // "All OK" is folded into the same message when some sites need action, and sent on its own otherwise.
      const okLines = b.ok.map((x) => `${x.site.name}: ${x.reason}`).join('; ');
      if (b.ok.length && !b.announce.length && !b.release.length) {
        statements.push(notificationStatement(env.DB, {
          userId: owner, websiteId: b.ok.length === 1 ? b.ok[0].site.id : null, type: 'advisory_ok',
          title: `Checked: ${b.ok.length === 1 ? b.ok[0].site.name : `your ${b.ok.length} sites`} ${b.ok.length === 1 ? 'is' : 'are'} OK for ${adv.title}`,
          body: `${okLines}.${cveText} No action needed now.`.slice(0, 900),
        }, at));
        notices += 1;
      }
      if (b.announce.length) {
        const names = b.announce.map((x) => `${x.site.name} (${label} ${x.ev.version})`).join(', ');
        statements.push(notificationStatement(env.DB, {
          userId: owner, websiteId: b.announce.length === 1 ? b.announce[0].site.id : null, type: 'advisory',
          title: `Security release ahead: ${adv.title}`,
          body: `${adv.release_at ? `Due ${releaseTime(adv.release_at)}. ` : ''}Affects ${names}${cveText}. ${adv.mitigation ? `Do this now: ${adv.mitigation}` : 'Plan the upgrade as soon as it is out.'}${okLines ? ` OK: ${okLines}.` : ''}`.slice(0, 900),
        }, at));
        const mail = advisoryEmail(owner, { ...adv, label, cves }, 'announce', b.announce.map((x) => ({ id: x.site.id, name: x.site.name, version: x.ev.version })), at);
        if (mail) statements.push(alertEmailStatement(env.DB, mail, at));
        for (const x of b.announce) statements.push(env.DB.prepare('UPDATE advisory_sites SET notified_announce_at = ? WHERE advisory_id = ? AND website_id = ?').bind(now, adv.id, x.site.id));
        notices += 1;
      }
      if (b.release.length) {
        const lines = b.release.map((x) => `${x.site.name}: ${label} ${x.ev.version} → ${x.ev.target || 'a supported branch (no fix for this one)'}`).join('; ');
        statements.push(notificationStatement(env.DB, {
          userId: owner, websiteId: b.release.length === 1 ? b.release[0].site.id : null, type: 'advisory',
          title: `${adv.severity === 'critical' ? 'Critical: ' : ''}${label} security fix is out, upgrade ${b.release.length === 1 ? b.release[0].site.name : `${b.release.length} sites`}`,
          body: `${adv.title}${cveText}. ${lines}.${adv.mitigation ? ` Until then: ${adv.mitigation}` : ''}${okLines ? ` OK: ${okLines}.` : ''}`.slice(0, 900),
        }, at));
        const mail = advisoryEmail(owner, { ...adv, label, cves }, 'release', b.release.map((x) => ({ id: x.site.id, name: x.site.name, version: x.ev.version, target: x.ev.target })), at);
        if (mail) statements.push(alertEmailStatement(env.DB, mail, at));
        for (const x of b.release) statements.push(env.DB.prepare('UPDATE advisory_sites SET notified_release_at = ? WHERE advisory_id = ? AND website_id = ?').bind(now, adv.id, x.site.id));
        notices += 1;
      }
      for (const x of b.patched) {
        statements.push(notificationStatement(env.DB, {
          userId: owner, websiteId: x.site.id, type: 'advisory_patched',
          title: `${x.site.name} is patched: ${label} ${x.ev.version}`,
          body: `${adv.title}${cveText}: fixed on this site ${hours(x.took)} after ${adv.released_at ? 'the release' : 'it was flagged'}.`,
        }, at));
        notices += 1;
      }
    }
  }
  if (statements.length) await env.DB.batch(statements);
  return { advisories: advisories.length, sites: sites.length, notices };
}

/** Why a site is fine for an advisory, in words. */
function okReason(adv, ev, site) {
  if (ev.state === 'patched') return `already on ${LABEL[adv.component]} ${ev.version}, which has the fix`;
  const rule = asObject(adv.exposure);
  const config = asObject(site.security_config);
  const off = Object.keys(rule).filter((k) => k in config && String(config[k]) !== String(rule[k]))
    .map((k) => (typeof config[k] === 'boolean' ? `${k} is ${config[k] ? 'on' : 'off'}` : `${k} is ${config[k]}`));
  return `not exposed on ${LABEL[adv.component]} ${ev.version} (${off.join(', ') || 'its settings rule this out'}); upgrade at your normal pace`;
}

// ---------- read models ----------

const publicAdvisory = (a) => ({
  id: a.id, component: a.component, componentLabel: LABEL[a.component], title: a.title, severity: a.severity, cves: asList(a.cves, []),
  summary: a.summary, mitigation: a.mitigation, branches: asList(a.branches, ['*']), fixed: asObject(a.fixed), status: a.status,
  releaseAt: a.release_at, releaseDateOnly: isDateOnly(a.release_at), releasedAt: a.released_at, publishedAt: a.published_at, url: a.url, hasExposureRule: Boolean(a.exposure),
});

/** The owner's fleet: every live advisory with each of their sites' state (Release Radar page). */
export async function radarFor(env, userId) {
  const { results } = await env.DB.prepare(`SELECT a.*, s.website_id, s.state, s.version_seen, s.first_seen_at, s.patched_at, s.patched_version,
      w.name AS site_name, w.url AS site_url, w.runtime
    FROM advisories a JOIN advisory_sites s ON s.advisory_id = a.id JOIN websites w ON w.id = s.website_id
    WHERE w.owner_id = ? AND a.status IN ('announced', 'released') ORDER BY a.published_at DESC`).bind(userId).all();
  const map = new Map();
  for (const r of results) {
    const entry = map.get(r.id) || map.set(r.id, { ...publicAdvisory(r), sites: [] }).get(r.id);
    const current = parseJson(r.runtime)?.[r.component] || null;
    entry.sites.push({
      id: r.website_id, name: r.site_name, url: r.site_url, state: r.state, version: current || r.version_seen,
      target: asObject(r.fixed)[branchOf(r.component, current || r.version_seen)] || null,
      firstSeenAt: r.first_seen_at, patchedAt: r.patched_at, patchedVersion: r.patched_version,
      hoursToPatch: r.patched_at ? Math.round((Date.parse(r.patched_at) - Math.max(Date.parse(r.first_seen_at), r.released_at ? Date.parse(r.released_at) : 0)) / 360000) / 10 : null,
    });
  }
  return [...map.values()].map((a) => ({
    ...a,
    counts: { affected: a.sites.filter((s) => s.state === 'affected').length, patched: a.sites.filter((s) => s.state === 'patched').length, notExposed: a.sites.filter((s) => s.state === 'not_exposed').length },
  }));
}

/** Advisories touching one site (Security tab). */
export async function advisoriesForSite(env, siteId) {
  const { results } = await env.DB.prepare(`SELECT a.*, s.state, s.version_seen, s.patched_at FROM advisories a JOIN advisory_sites s ON s.advisory_id = a.id
    WHERE s.website_id = ? AND a.status IN ('announced', 'released') ORDER BY a.published_at DESC LIMIT 20`).bind(siteId).all();
  const out = results.map((r) => ({ ...publicAdvisory(r), siteState: r.state, versionSeen: r.version_seen, patchedAt: r.patched_at }));
  // CVSS (from the NVD, cached a day) for the first CVE of the items that still need action.
  for (const a of out.filter((x) => x.siteState === 'affected').slice(0, 4)) {
    a.cvss = a.cves?.[0] ? await cveCvss(env, a.cves[0]).catch(() => null) : null;
  }
  return out;
}

/** Admin list with fleet counts. */
export async function listAdvisories(env) {
  const { results } = await env.DB.prepare(`SELECT a.*,
      (SELECT COUNT(*) FROM advisory_sites s WHERE s.advisory_id = a.id AND s.state = 'affected') AS affected,
      (SELECT COUNT(*) FROM advisory_sites s WHERE s.advisory_id = a.id AND s.state = 'patched') AS patched,
      (SELECT COUNT(*) FROM advisory_sites s WHERE s.advisory_id = a.id AND s.state = 'not_exposed') AS not_exposed
    FROM advisories a ORDER BY a.updated_at DESC LIMIT 100`).all();
  return results.map((r) => ({ ...publicAdvisory(r), exposure: asObject(r.exposure), source: r.source, counts: { affected: r.affected, patched: r.patched, notExposed: r.not_exposed } }));
}


// ---------- automatic release detection ----------

const NODE_RELEASES_URL = 'https://nodejs.org/dist/index.json';
const PHP_RELEASES_URL = 'https://endoflife.date/api/php.json';

/**
 * An announced PHP advisory becomes "released" by itself once every supported branch has a newer patch release
 * dated on or after the announced release day: the fixed version per branch is that release. Pure.
 * `phpCycles`: endoflife.date rows { cycle, latest, latestReleaseDate, eol }.
 */
/**
 * endoflife.date can lag a release by a day or more; php.net's own release list is current. Overlays php.net's
 * newest version per branch ({ '8.2': { version, date: '17 Dec 2026' } }) on the cycles where it is newer. Pure.
 */
export function withPhpNetReleases(cycles, phpNet) {
  if (!Array.isArray(cycles)) return cycles;
  return cycles.map((c) => {
    const r = phpNet?.[c.cycle];
    const t = r?.date ? Date.parse(`${r.date} UTC`) : NaN;
    if (!r?.version || Number.isNaN(t) || (c.latest && compareVersions(r.version, c.latest) <= 0)) return c;
    return { ...c, latest: r.version, latestReleaseDate: new Date(t).toISOString().slice(0, 10) };
  });
}

export function phpReleaseFor(advisory, phpCycles, today = new Date()) {
  if (advisory.component !== 'php' || advisory.status !== 'announced' || !advisory.release_at || !Array.isArray(phpCycles)) return null;
  const day = advisory.release_at.slice(0, 10);
  const todayDay = today.toISOString().slice(0, 10);
  const branches = asList(advisory.branches, ['*']);
  const supported = phpCycles.filter((c) => c.eol > todayDay && (branches.includes('*') || branches.includes(c.cycle)));
  if (!supported.length) return null;
  const released = supported.filter((c) => c.latestReleaseDate && c.latestReleaseDate >= day);
  if (released.length !== supported.length) return null; // wait until every supported branch has shipped
  return Object.fromEntries(released.map((c) => [c.cycle, c.latest]));
}

/**
 * Node.js marks security releases in its release index. Each release day with security releases becomes one
 * advisory (released, fixed version per major line). Pure: returns [{ sourceRef, date, fixed }] for days not yet known.
 */
export function nodeSecurityDays(releases, knownRefs, since) {
  // Node.js ships one batch of security releases across its lines, sometimes over two days (time zones, one line
  // a day late). Release days within two days of each other are one batch, named after its first day.
  const sec = (releases || []).filter((r) => r.security && !/-/.test(r.version) && r.date && r.date >= since)
    .sort((a, b) => a.date.localeCompare(b.date));
  const batches = [];
  for (const r of sec) {
    const last = batches[batches.length - 1];
    if (last && (Date.parse(r.date) - Date.parse(last.lastDate)) / 86400e3 <= 2) last.items.push(r), (last.lastDate = r.date);
    else batches.push({ date: r.date, lastDate: r.date, items: [r] });
  }
  const out = [];
  for (const b of batches) {
    const refs = [...new Set(b.items.map((r) => `node-security-${r.date}`))];
    if (refs.some((ref) => knownRefs.has(ref))) continue; // already known under one of its days
    const fixed = {};
    for (const r of b.items) {
      const major = branchOf('node', r.version);
      const v = r.version.replace(/^v/, '');
      if (!fixed[major] || compareVersions(v, fixed[major]) > 0) fixed[major] = v;
    }
    out.push({ sourceRef: `node-security-${b.date}`, date: b.date, fixed });
  }
  return out;
}

// ---------- WordPress: security posts + WordPress.org's version API ----------
const WP_SECURITY_FEED = 'https://wordpress.org/news/category/security/feed/';
const WP_STABLE_CHECK = 'https://api.wordpress.org/core/stable-check/1.0/';

/** Core security releases from WordPress.org's security category feed (not its PHP or plugin posts). Pure. */
export function wordpressSecurityPosts(xml) {
  const out = [];
  for (const b of String(xml || '').match(/<item[\s>][\s\S]*?<\/item>/gi) || []) {
    const title = plain(tag(b, 'title'));
    const version = (title.match(/^WordPress (\d+\.\d+(?:\.\d+)?)\b/i) || [])[1];
    const at = Date.parse(tag(b, 'pubDate'));
    const link = tag(b, 'link');
    if (!version || /\b(beta|RC|release candidate)\b/i.test(title) || Number.isNaN(at) || !/^https:\/\//.test(link)) continue;
    const body = plain(tag(b, 'description')).slice(0, 600);
    out.push({ version, title, link, publishedAt: new Date(at).toISOString(), body, cves: [...new Set(`${title} ${body}`.match(/CVE-\d{4}-\d{3,9}/g) || [])].slice(0, 10) });
  }
  return out;
}

/**
 * Fixed version per branch from stable-check ({ version: latest | outdated | insecure }): a security release marks
 * every older version insecure, so each branch's newest version that is not insecure is its fix. Null until the
 * release itself is live there. Pure.
 */
export function wordpressFixed(stable, releaseVersion) {
  if (!stable || !stable[releaseVersion] || stable[releaseVersion] === 'insecure') return null;
  const fixed = {};
  for (const [v, status] of Object.entries(stable)) {
    if (status === 'insecure' || !parseSemver(v)) continue;
    const b = branchOf('wordpress', v);
    if (!fixed[b] || compareVersions(v, fixed[b]) > 0) fixed[b] = v;
  }
  return Object.keys(fixed).length ? fixed : null;
}

// ---------- Next.js: OSV.dev advisories for the npm package "next" ----------
const OSV_QUERY = 'https://api.osv.dev/v1/query';
const OSV_SEVERITY = { CRITICAL: 'critical', HIGH: 'high', MODERATE: 'moderate', MEDIUM: 'moderate', LOW: 'low' };
const SEV_RANK = { low: 0, moderate: 1, high: 2, critical: 3 };

/**
 * Next.js advisories published within two days of each other are one batch (one security release), named after its
 * first day: fixed version per major, the majors affected without a fix, CVEs and the worst severity. Pure.
 */
export function nextjsBatches(vulns, since) {
  const recent = (vulns || []).filter((v) => !v.withdrawn && v.published && v.published.slice(0, 10) >= since)
    .sort((a, b) => a.published.localeCompare(b.published));
  const batches = [];
  for (const v of recent) {
    const day = v.published.slice(0, 10);
    const last = batches[batches.length - 1];
    if (last && (Date.parse(day) - Date.parse(last.lastDate)) / 86400e3 <= 2) last.items.push(v), (last.lastDate = day);
    else batches.push({ date: day, lastDate: day, items: [v] });
  }
  return batches.map((b) => {
    const fixed = {};
    const affected = new Set();
    let severity = 'low';
    const cves = new Set();
    for (const v of b.items) {
      const sev = OSV_SEVERITY[String(v.database_specific?.severity || '').toUpperCase()] || 'moderate';
      if (SEV_RANK[sev] > SEV_RANK[severity]) severity = sev;
      for (const a of v.aliases || []) if (/^CVE-\d{4}-\d{3,9}$/.test(a)) cves.add(a);
      for (const aff of v.affected || []) {
        if (aff.package?.name !== 'next' || aff.package?.ecosystem !== 'npm') continue;
        for (const r of aff.ranges || []) {
          let intro = null;
          for (const e of r.events || []) {
            if (e.introduced !== undefined) intro = e.introduced;
            if (e.fixed === undefined || !parseSemver(e.fixed)) continue;
            const fm = Number(branchOf('nextjs', e.fixed));
            if (!fixed[fm] || compareVersions(e.fixed, fixed[fm]) > 0) fixed[fm] = e.fixed;
            // Majors from where it was introduced up to the fixed one are affected (at most three lines back).
            const im = parseSemver(intro) ? Number(branchOf('nextjs', intro)) : fm;
            for (let m = Math.max(im, fm - 3); m <= fm; m++) affected.add(m);
          }
        }
      }
    }
    return {
      sourceRef: `nextjs-security-${b.date}`, refs: [...new Set(b.items.map((v) => `nextjs-security-${v.published.slice(0, 10)}`))],
      date: b.date, severity, cves: [...cves].slice(0, 10), fixed: Object.fromEntries(Object.entries(fixed).map(([m, v]) => [String(m), v])),
      branches: [...affected].sort((x, y) => x - y).map(String), ids: b.items.map((v) => v.id),
      summaries: b.items.map((v) => v.summary).filter(Boolean),
    };
  }).filter((b) => Object.keys(b.fixed).length);
}

/** Hourly: release announced PHP advisories when the fixes ship, and add new Node.js, WordPress and Next.js security releases. */
export async function detectReleases(env, cachedReference, at = new Date()) {
  const out = { phpReleased: 0, nodeAdded: 0, wordpressAdded: 0, nextjsAdded: 0, nextjsUpdated: 0 };
  const { results: announced } = await env.DB.prepare(`SELECT * FROM advisories WHERE status = 'announced' AND component = 'php'`).all();
  if (announced.length) {
    const eol = await cachedReference(env, 'eol:php', PHP_RELEASES_URL, undefined, 3600e3);
    const todayDay = at.toISOString().slice(0, 10);
    const phpNet = {};
    for (const c of (Array.isArray(eol) ? eol : []).filter((x) => x.eol > todayDay)) {
      phpNet[c.cycle] = await cachedReference(env, `phpnet:${c.cycle}`, `https://www.php.net/releases/index.php?json&version=${c.cycle}`, undefined, 1800e3).catch(() => null);
    }
    const cycles = withPhpNetReleases(eol, phpNet);
    for (const adv of announced) {
      const fixed = phpReleaseFor(adv, cycles, at);
      if (!fixed) continue;
      await saveAdvisory(env, { status: 'released', fixed }, adv.id, at);
      out.phpReleased += 1;
    }
  }
  const releases = await cachedReference(env, 'node:releases:raw', NODE_RELEASES_URL, undefined, 3600e3);
  if (Array.isArray(releases)) {
    const { results: refs } = await env.DB.prepare(`SELECT source_ref FROM advisories WHERE source_ref LIKE 'node-security-%'`).all();
    // Only security releases from the last 30 days: older ones are covered by the runtime check already.
    const since = new Date(at.getTime() - 30 * 86400e3).toISOString().slice(0, 10);
    for (const day of nodeSecurityDays(releases, new Set(refs.map((r) => r.source_ref)), since)) {
      await saveAdvisory(env, {
        component: 'node', severity: 'high', status: 'released', source: 'feed:nodejs', sourceRef: day.sourceRef,
        title: `Node.js security releases (${day.date})`,
        summary: `Node.js shipped security releases on ${day.date} for the ${Object.keys(day.fixed).map((m) => `${m}.x`).join(', ')} line(s). Versions before these releases have known vulnerabilities.`,
        branches: Object.keys(day.fixed), fixed: day.fixed, url: 'https://nodejs.org/en/blog/vulnerability',
      }, null, at);
      out.nodeAdded += 1;
      // The announcement for that day is now covered by the released advisory (with each line's fix).
      const dayMs = Date.parse(`${day.date}T00:00:00Z`);
      const { results: ahead } = await env.DB.prepare(`SELECT id, release_at FROM advisories WHERE status = 'announced' AND component = 'node' AND source = 'feed:nodejs.org'`).all();
      for (const a of ahead.filter((x) => x.release_at && Math.abs(Date.parse(x.release_at) - dayMs) <= 3 * 86400e3)) {
        await saveAdvisory(env, { status: 'withdrawn' }, a.id, at);
      }
    }
  }

  // WordPress: a core security post from the last 14 days, once its release is live on WordPress.org.
  const wpXml = await cachedReference(env, 'feed:wordpress-security', WP_SECURITY_FEED, (t) => t, 3600e3);
  const wpPosts = wordpressSecurityPosts(wpXml).filter((p) => Date.parse(p.publishedAt) >= at.getTime() - 14 * 86400e3);
  if (wpPosts.length) {
    const stable = await cachedReference(env, 'wp:stable-check', WP_STABLE_CHECK, undefined, 3600e3);
    for (const post of wpPosts) {
      const ref = `wordpress-security-${post.version}`;
      if (await env.DB.prepare('SELECT 1 FROM advisories WHERE source_ref = ?').bind(ref).first()) continue;
      const fixed = wordpressFixed(stable, post.version);
      if (!fixed) continue; // not live yet: next hour
      await saveAdvisory(env, {
        component: 'wordpress', severity: /critical/i.test(`${post.title} ${post.body}`) ? 'critical' : 'high', status: 'released',
        source: 'feed:wordpress.org', sourceRef: ref, title: `WordPress ${post.version} security release`,
        summary: post.body || `WordPress ${post.version} fixes security issues; older versions in each branch are now marked insecure by WordPress.org.`,
        mitigation: 'Sites with automatic minor updates (the default) install it on their own within about a day. If yours are off, update now: Dashboard → Updates.',
        branches: ['*'], fixed, url: post.link, cves: post.cves,
      }, null, at);
      out.wordpressAdded += 1;
    }
  }

  // Next.js: OSV advisories for "next" from the last 30 days, one advisory per security release.
  const osv = await cachedReference(env, 'osv:npm:next', OSV_QUERY, undefined, 3600e3,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ package: { name: 'next', ecosystem: 'npm' } }) });
  if (Array.isArray(osv?.vulns)) {
    const since = new Date(at.getTime() - 30 * 86400e3).toISOString().slice(0, 10);
    for (const b of nextjsBatches(osv.vulns, since)) {
      const fields = {
        component: 'nextjs', severity: b.severity, status: 'released', source: 'osv.dev', sourceRef: b.sourceRef,
        title: `Next.js security release (${b.date})`,
        summary: `${b.ids.length} advisor${b.ids.length === 1 ? 'y' : 'ies'} for Next.js ${b.branches.map((m) => `${m}.x`).join(', ')}: ${b.summaries.slice(0, 5).join('; ')}${b.summaries.length > 5 ? '; …' : ''}`.slice(0, 2000),
        branches: b.branches, fixed: b.fixed, cves: b.cves,
        url: b.ids.length === 1 ? `https://github.com/advisories/${b.ids[0]}` : 'https://github.com/vercel/next.js/security/advisories',
      };
      const placeholders = b.refs.map(() => '?').join(',');
      const known = await env.DB.prepare(`SELECT id, fixed, cves, branches FROM advisories WHERE source_ref IN (${placeholders})`).bind(...b.refs).first();
      if (!known) {
        await saveAdvisory(env, fields, null, at);
        out.nextjsAdded += 1;
      } else if (JSON.stringify(asObject(known.fixed)) !== JSON.stringify(b.fixed) || JSON.stringify(asList(known.cves, [])) !== JSON.stringify(b.cves)
        || JSON.stringify(asList(known.branches, [])) !== JSON.stringify(b.branches)) {
        // A later advisory joined the same release: widen the known one instead of adding a second.
        const { component, source, sourceRef, status, ...update } = fields;
        await saveAdvisory(env, update, known.id, at);
        out.nextjsUpdated += 1;
      }
    }
  }
  return out;
}

// ---------- feeds: security posts become drafts for review ----------
// php.net news and the Node.js vulnerability blog announce security releases (often days ahead). A new security
// post becomes a DRAFT advisory and an admin alert: a person checks it and announces it with one click, so a
// misread feed item can never alarm customers. (Node.js releases themselves are detected automatically above.)

const PHP_FEED = 'https://www.php.net/feed.atom';
const NODE_FEED = 'https://nodejs.org/en/feed/vulnerability.xml';
const SECURITY_WORDS = /\b(security|vulnerab|advisory|CVE-\d{4}-\d+)/i;
const FEED_WINDOW_DAYS = 14;

const unescape = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const tag = (xml, name) => unescape((xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i')) || [])[1] || '').trim();
const plain = (html) => unescape(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** Security items from php.net's Atom feed and the Node.js vulnerability RSS. Pure. */
export function parseSecurityFeed(xml, source) {
  const items = [];
  const blocks = String(xml || '').match(source === 'php' ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi) || [];
  for (const b of blocks) {
    const link = source === 'php' ? tag(b, 'id') : tag(b, 'link');
    const body = plain(tag(b, source === 'php' ? 'content' : 'description')).slice(0, 1500);
    const title = plain(tag(b, 'title')) || body.slice(0, 120) || (link.split('/').pop() || '').replace(/-/g, ' ');
    const date = source === 'php' ? tag(b, 'published') || tag(b, 'updated') : tag(b, 'pubDate');
    const at = Date.parse(date);
    if (!link || Number.isNaN(at) || !/^https:\/\//.test(link)) continue;
    // php.net mixes releases and RCs in; only security posts count. Every Node.js vulnerability post is one.
    if (source === 'php' && (!SECURITY_WORDS.test(`${title} ${body}`) || /\b(RC\s?\d*|alpha\s?\d*|beta\s?\d*)\b/i.test(title))) continue;
    items.push({ source, link, title: title.slice(0, 200), body, publishedAt: new Date(at).toISOString(), cves: [...new Set((`${title} ${body}`.match(/CVE-\d{4}-\d{3,9}/g) || []))].slice(0, 10) });
  }
  return items;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/**
 * What a draft can take from the post itself, so announcing is one click: the release time ("scheduled for
 * Thursday, 17 December 2026, between 14:00 and 14:30 UTC" → the start of that window) and the highest severity
 * ("The highest severity is CRITICAL"). Anything not found stays empty for the admin. Pure.
 */
export function draftDetails(item) {
  const text = `${item.title} ${item.body}`;
  const out = { releaseAt: null, severity: item.cves?.length ? 'high' : 'moderate' };
  const sev = /highest severity (?:is|will be|rating is)\s*:?\s*(critical|high|moderate|medium|low)\b/i.exec(text);
  if (sev) out.severity = sev[1].toLowerCase() === 'medium' ? 'moderate' : sev[1].toLowerCase();
  const when = /(\d{1,2})(?:st|nd|rd|th)?\s+(january|february|march|april|may|june|july|august|september|october|november|december),?\s+(\d{4})[^.]{0,40}?(?:between|at|from)\s+(\d{1,2}):(\d{2})\s*(?:and\s+\d{1,2}:\d{2}\s*)?UTC/i.exec(text);
  if (when) {
    const t = Date.UTC(Number(when[3]), MONTHS.indexOf(when[2].toLowerCase()), Number(when[1]), Number(when[4]), Number(when[5]));
    if (!Number.isNaN(t)) out.releaseAt = new Date(t).toISOString();
  }
  // Node.js: "Wednesday, December 9, 2026 Security Releases" gives the day only.
  const day = !out.releaseAt && /security releases?/i.test(item.title || '')
    && /(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),?\s+(\d{4})/i.exec(item.title);
  if (day) out.releaseAt = new Date(Date.UTC(Number(day[3]), MONTHS.indexOf(day[1].toLowerCase()), Number(day[2]))).toISOString();
  return out;
}

/**
 * An official php.net "security release" notice with a release time still ahead is announced to customers by
 * itself, so affected owners hear before the release. Other feed posts stay drafts for an admin. Pure.
 */
export function autoAnnounce(advisory, at = new Date()) {
  if (advisory.status !== 'draft' || !advisory.release_at || !/\bsecurity release/i.test(advisory.title || '')) return false;
  if (advisory.component === 'php' && advisory.source === 'feed:php.net') {
    return !/\b(RC\s?\d*|alpha|beta)\b/i.test(advisory.title) && Date.parse(advisory.release_at) > at.getTime();
  }
  // Node.js gives the day only: announced until that day is over.
  if (advisory.component === 'node' && advisory.source === 'feed:nodejs.org') return Date.parse(advisory.release_at) + 86400e3 > at.getTime();
  return false;
}

/** Hourly: drafts for new security posts from the last two weeks, and one admin alert per new draft. */
export async function draftFromFeeds(env, cachedReference, notifyAdmins, at = new Date()) {
  const since = at.getTime() - FEED_WINDOW_DAYS * 86400e3;
  let drafted = 0;
  for (const [source, url, component] of [['php', PHP_FEED, 'php'], ['node', NODE_FEED, 'node']]) {
    const xml = await cachedReference(env, `feed:${source}`, url, (t) => t, 3600e3);
    for (const item of parseSecurityFeed(xml, source).filter((i) => Date.parse(i.publishedAt) >= since)) {
      const ref = `feed:${item.link}`.slice(0, 300);
      const exists = await env.DB.prepare('SELECT 1 FROM advisories WHERE source_ref = ?').bind(ref).first();
      if (exists) continue;
      const details = draftDetails(item);
      const a = await saveAdvisory(env, {
        component, status: 'draft', severity: details.severity, releaseAt: details.releaseAt, source: `feed:${source === 'php' ? 'php.net' : 'nodejs.org'}`, sourceRef: ref,
        title: item.title || `${LABEL[component]} security post`,
        summary: (item.body || (details.releaseAt ? `${LABEL[component]} has announced security releases for ${releaseTime(details.releaseAt)}. The fixed versions for each line are published with the release.` : '')).slice(0, 2000), url: item.link, cves: item.cves,
      }, null, at);
      await notifyAdmins(env.DB, {
        type: 'radar_draft', title: `Release Radar draft: ${a.title}`,
        body: `${LABEL[component]} posted a security item on ${item.publishedAt.slice(0, 10)}${details.releaseAt ? `: release ${releaseTime(details.releaseAt)}, highest severity ${details.severity}` : ''}. Review it in Release Radar and announce it so affected customers are told before the release.`,
      }).catch(() => {});
      drafted += 1;
    }
  }
  // php.net security-release notices with a time ahead (new ones, or drafts an admin filled in) go to customers now;
  // syncAdvisories, which runs next, tells the owners of affected sites.
  let announced = 0;
  const { results: drafts } = await env.DB.prepare(`SELECT * FROM advisories WHERE status = 'draft' AND source IN ('feed:php.net', 'feed:nodejs.org')`).all();
  for (const d of drafts.filter((x) => autoAnnounce(x, at))) {
    await saveAdvisory(env, { status: 'announced' }, d.id, at);
    announced += 1;
  }
  return { drafted, announced };
}
