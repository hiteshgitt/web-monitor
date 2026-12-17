// Microsoft Clarity (Pro): reads a site's visitor-experience numbers from Clarity's Data Export API with the token
// the customer pasted, once a day, and keeps one summary per day (the API only returns the last 1-3 days).
// Heatmaps and recordings stay in Clarity; Web Monitor links to them.
//
// API: GET https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=1..3[&dimension1..3]
// Authorization: Bearer <token>. 10 requests per project per day; 401 bad token, 403 not allowed, 429 over the limit.
// Only "Traffic" is documented. Seen in a real answer (Dec 2026): metricName DeadClickCount, ExcessiveScroll,
// RageClickCount, QuickbackClick, ScriptErrorCount, ErrorClickCount ({sessionsCount, sessionsWithMetricPercentage,
// sessionsWithoutMetricPercentage, pagesViews, subTotal}), ScrollDepth {averageScrollDepth}, Traffic {totalSessionCount,
// totalBotSessionCount, distinctUserCount, pagesPerSessionPercentage}, EngagementTime {totalTime, activeTime},
// Browser, Device, OS, Country, PageTitle, ReferrerUrl, PopularPages. Names are still matched loosely.
import { notificationStatement } from './alerts.js';
import { ApiError, dayKey, nowIso, parseJson } from './util.js';

const API = 'https://www.clarity.ms/export-data/api/v1/project-live-insights';
const SYNC_EVERY_MS = 23 * 3600e3;          // one scheduled request per site per day
const MANUAL_GAP_MS = 2 * 3600e3;            // "Refresh" at most every 2 hours: stays far inside 10 a day
const SITES_PER_RUN = 5;
const HISTORY_DAYS = 90;
const TIMEOUT_MS = 15000;

export const clarityLinks = (projectId) => {
  if (!projectId) return null;
  const base = `https://clarity.microsoft.com/projects/view/${encodeURIComponent(projectId)}`;
  return { dashboard: `${base}/dashboard`, heatmaps: `${base}/heatmaps`, recordings: `${base}/impressions` };
};

/** A project id from a pasted id or any Clarity project URL ("…/projects/view/<id>/…"). */
export function parseProjectId(input) {
  const text = String(input || '').trim();
  const fromUrl = /\/projects\/view\/([a-z0-9]+)/i.exec(text)?.[1];
  const id = fromUrl || text;
  return /^[a-z0-9]{6,20}$/i.test(id) ? id.toLowerCase() : null;
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
const num = (v) => {
  if (v == null || v === '') return null;   // Clarity sends null when there is no data (no sessions)
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
// First numeric field whose name matches one of the candidates (case and punctuation ignored).
const field = (row, ...names) => {
  if (!row) return null;
  const wanted = names.map(norm);
  for (const [k, v] of Object.entries(row)) if (wanted.includes(norm(k)) && num(v) != null) return num(v);
  return null;
};

/** The API answer -> one compact summary. Pure. */
export function summarize(raw, at = new Date()) {
  const metrics = new Map((Array.isArray(raw) ? raw : []).map((m) => [norm(m?.metricName), Array.isArray(m?.information) ? m.information : []]));
  const first = (...names) => { for (const n of names) { const rows = metrics.get(norm(n)); if (rows?.length) return rows[0]; } return null; };
  const traffic = first('Traffic');
  const signal = (...names) => {
    const row = first(...names);
    if (!row) return null;
    return {
      sessions: field(row, 'sessionsCount', 'sessionCount', 'subTotal', 'count'),
      percent: field(row, 'sessionsWithMetricPercentage', 'percentage', 'percent'),
    };
  };
  const engagement = first('EngagementTime', 'Engagement Time');
  const pages = (metrics.get('popularpages') || []).map((p) => ({
    url: String(p.url || p.URL || p.Url || p.page || '').slice(0, 300),
    visits: field(p, 'visitsCount', 'visits', 'sessionsCount', 'count', 'pagesViews'),
  })).filter((p) => p.url).sort((a, b) => (b.visits || 0) - (a.visits || 0)).slice(0, 10);
  return {
    at: at.toISOString(),
    sessions: field(traffic, 'totalSessionCount'),
    botSessions: field(traffic, 'totalBotSessionCount'),
    users: field(traffic, 'distantUserCount', 'distinctUserCount'),
    pagesPerSession: field(traffic, 'PagesPerSessionPercentage', 'pagesPerSession'),
    scrollDepth: field(first('ScrollDepth', 'Scroll Depth'), 'averageScrollDepth', 'scrollDepth', 'average'),
    engagementSec: field(engagement, 'totalTime', 'averageTime'),
    activeSec: field(engagement, 'activeTime'),
    rageClicks: signal('RageClickCount', 'Rage Click Count', 'RageClicks'),
    deadClicks: signal('DeadClickCount', 'Dead Click Count', 'DeadClicks'),
    excessiveScroll: signal('ExcessiveScroll', 'Excessive Scroll'),
    quickbacks: signal('QuickbackClick', 'Quickback Click', 'Quickbacks'),
    scriptErrors: signal('ScriptErrorCount', 'Script Error Count', 'ScriptErrors'),
    errorClicks: signal('ErrorClickCount', 'Error Click Count', 'ErrorClicks'),
    topPages: pages,
    metricNames: [...metrics.keys()].slice(0, 40),
  };
}

export async function fetchClarity(token, numOfDays = 1, fetchImpl = fetch) {
  let response;
  try {
    response = await fetchImpl(`${API}?numOfDays=${numOfDays}`, {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new ApiError(502, `Clarity did not answer (${error.name === 'TimeoutError' ? 'timed out' : error.message}).`);
  }
  if (response.status === 401) throw new ApiError(400, 'Clarity rejected the token (missing, invalid or expired). Create a new one in Clarity: Settings → Data Export.', { code: 'CLARITY_TOKEN' });
  if (response.status === 403) throw new ApiError(400, 'This Clarity token is not allowed to export data. A project admin has to create it.', { code: 'CLARITY_FORBIDDEN' });
  if (response.status === 429) throw new ApiError(429, 'Clarity’s daily limit for this project (10 requests) is used up. It resets tomorrow.', { code: 'CLARITY_LIMIT' });
  if (!response.ok) throw new ApiError(502, `Clarity answered with status ${response.status}.`);
  const data = await response.json().catch(() => null);
  if (!Array.isArray(data)) throw new ApiError(502, 'Clarity sent an answer Web Monitor could not read.');
  return data;
}

// Fresh rage or dead clicks: at least double the average of the stored days before, on enough sessions.
export function frustrationAlert(site, today, previous) {
  for (const [key, label] of [['rageClicks', 'Rage clicks'], ['deadClicks', 'Dead clicks']]) {
    const now = today?.[key]?.percent;
    const past = previous.map((d) => d?.[key]?.percent).filter((v) => v != null);
    if (now == null || past.length < 3 || (today.sessions || 0) < 50) continue;
    const avg = past.reduce((t, v) => t + v, 0) / past.length;
    if (now >= 5 && now >= 2 * Math.max(avg, 1)) {
      return { userId: site.owner_id, websiteId: site.id, type: 'clarity_frustration',
        title: `${label} up on ${site.name}`,
        body: `${round1(now)}% of sessions in the last day had ${label.toLowerCase()} (about ${round1(avg)}% before). Watch the recordings in Clarity to see where visitors get stuck.` };
    }
  }
  return null;
}
const round1 = (n) => Math.round(n * 10) / 10;

/** Fetches the last day for one site and stores it; returns the summary. */
export async function syncClarity(env, site, at = new Date(), fetchImpl = fetch) {
  try {
    const raw = await fetchClarity(site.clarity_token, 1, fetchImpl);
    const summary = summarize(raw, at);
    const day = dayKey(at);
    const { results: prev } = await env.DB.prepare('SELECT summary FROM clarity_days WHERE website_id = ? AND day < ? ORDER BY day DESC LIMIT 7')
      .bind(site.id, day).all();
    const alert = frustrationAlert(site, summary, prev.map((r) => parseJson(r.summary)));
    const statements = [
      env.DB.prepare(`INSERT INTO clarity_days (website_id, day, summary, fetched_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (website_id, day) DO UPDATE SET summary = excluded.summary, fetched_at = excluded.fetched_at`)
        .bind(site.id, day, JSON.stringify(summary), at.toISOString()),
      env.DB.prepare('UPDATE websites SET clarity_synced_at = ?, clarity_error = NULL WHERE id = ?').bind(at.toISOString(), site.id),
      env.DB.prepare('DELETE FROM clarity_days WHERE website_id = ? AND day < ?').bind(site.id, dayKey(new Date(at.getTime() - HISTORY_DAYS * 86400e3))),
    ];
    if (alert) statements.push(notificationStatement(env.DB, alert, at));
    await env.DB.batch(statements);
    return summary;
  } catch (error) {
    await env.DB.prepare('UPDATE websites SET clarity_synced_at = ?, clarity_error = ? WHERE id = ?')
      .bind(at.toISOString(), String(error.message).slice(0, 300), site.id).run();
    throw error;
  }
}

/** 15-minute job: Pro sites with Clarity whose last sync is a day old. */
export async function syncDueClarity(env, at = new Date()) {
  const before = new Date(at.getTime() - SYNC_EVERY_MS).toISOString();
  const { results } = await env.DB.prepare(`SELECT w.* FROM websites w JOIN users u ON u.id = w.owner_id
    WHERE w.clarity_token IS NOT NULL AND w.monitoring_enabled = 1 AND u.status = 'active' AND (u.plan = 'pro' OR u.role = 'admin')
      AND (w.clarity_synced_at IS NULL OR w.clarity_synced_at < ?)
    ORDER BY w.clarity_synced_at LIMIT ?`).bind(before, SITES_PER_RUN).all();
  let synced = 0; let failed = 0;
  for (const site of results) {
    try { await syncClarity(env, site, at); synced += 1; } catch { failed += 1; }
  }
  return { due: results.length, synced, failed };
}

/** What the panel and the report show. The token never leaves the server. */
export async function readClarity(env, site, days = 30, now = new Date()) {
  if (!site.clarity_token) return { connected: false };
  const { results } = await env.DB.prepare('SELECT day, summary FROM clarity_days WHERE website_id = ? AND day >= ? ORDER BY day')
    .bind(site.id, dayKey(new Date(now.getTime() - days * 86400e3))).all();
  const history = results.map((r) => ({ day: r.day, ...parseJson(r.summary) }));
  return {
    connected: true,
    projectId: site.clarity_project_id || null,
    links: clarityLinks(site.clarity_project_id),
    connectedAt: site.clarity_connected_at,
    syncedAt: site.clarity_synced_at,
    error: site.clarity_error || null,
    latest: history[history.length - 1] || null,
    history,
  };
}

/** Saves a token after a test request succeeds (that request is the first day of data). */
export async function connectClarity(env, site, { token, project }, fetchImpl = fetch) {
  const clean = String(token || '').trim();
  if (clean.length < 20 || /\s/.test(clean)) throw new ApiError(400, 'Paste the whole API token from Clarity: Settings → Data Export.');
  const projectId = project ? parseProjectId(project) : null;
  if (project && !projectId) throw new ApiError(400, 'That is not a Clarity project id or project link.');
  const at = new Date();
  await syncClarity(env, { ...site, clarity_token: clean }, at, fetchImpl).catch(async (error) => {
    await env.DB.prepare('UPDATE websites SET clarity_synced_at = NULL, clarity_error = NULL WHERE id = ?').bind(site.id).run();
    throw error;
  });
  await env.DB.prepare('UPDATE websites SET clarity_token = ?, clarity_project_id = ?, clarity_connected_at = ? WHERE id = ?')
    .bind(clean, projectId, nowIso(), site.id).run();
  const fresh = await env.DB.prepare('SELECT * FROM websites WHERE id = ?').bind(site.id).first();
  return readClarity(env, fresh);
}

export async function refreshClarity(env, site) {
  if (!site.clarity_token) throw new ApiError(400, 'Connect Microsoft Clarity first.');
  if (site.clarity_synced_at && Date.now() - Date.parse(site.clarity_synced_at) < MANUAL_GAP_MS && !site.clarity_error) {
    throw new ApiError(429, 'Clarity was read less than 2 hours ago. Clarity allows only 10 reads a day, so try again later.');
  }
  await syncClarity(env, site);
  const fresh = await env.DB.prepare('SELECT * FROM websites WHERE id = ?').bind(site.id).first();
  return readClarity(env, fresh);
}

export async function disconnectClarity(env, site) {
  await env.DB.batch([
    env.DB.prepare(`UPDATE websites SET clarity_token = NULL, clarity_project_id = NULL, clarity_connected_at = NULL,
      clarity_synced_at = NULL, clarity_error = NULL WHERE id = ?`).bind(site.id),
    env.DB.prepare('DELETE FROM clarity_days WHERE website_id = ?').bind(site.id),
  ]);
  return { connected: false };
}

export async function setClarityProject(env, site, project) {
  const projectId = project ? parseProjectId(project) : null;
  if (project && !projectId) throw new ApiError(400, 'That is not a Clarity project id or project link.');
  await env.DB.prepare('UPDATE websites SET clarity_project_id = ? WHERE id = ?').bind(projectId, site.id).run();
  return readClarity(env, { ...site, clarity_project_id: projectId });
}
