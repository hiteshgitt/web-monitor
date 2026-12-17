import { securityActivity } from '../lib/wpSecurity.js';
import { connectClarity, disconnectClarity, readClarity, refreshClarity, setClarityProject } from '../lib/clarity.js';
import { accessibilityScanAllowed, readAccessibility, scanAccessibility } from '../lib/accessibility.js';
import { attestationState, issueAttestation, revokeAttestation } from '../lib/attestation.js';
import { Hono } from 'hono';
import { isPro, loadOwnedWebsite, requirePro } from '../lib/auth.js';
import { buildReport, parseSince, REPORT_PERIODS } from '../lib/report.js';
import { createShare, listShares, MOBILE_SHARE_LABEL, revokeShare } from '../lib/reportShares.js';
import { getReportEmail, saveReportEmail, sendReportEmail } from '../lib/reportEmail.js';
import { attachProperty, connectUrl, pendingProperties } from '../lib/googleAnalytics.js';
import { attachSite, connectUrl as searchConsoleConnectUrl, pendingSites } from '../lib/searchConsole.js';
import { checkAndRecord, performHealthCheck } from '../lib/monitor.js';
import { serializeIncident, serializeWebsite } from '../lib/serialize.js';
import { liveStatsFor, recentChecks } from '../lib/stats.js';
import { ApiError, PLATFORMS, UP_STATUSES, daysAgo, newId, normalizeUrl, nowIso } from '../lib/util.js';

const websites = new Hono();

// A site's API key identifies its integration, so the same key or URL means the same site.
async function findDuplicate(db, ownerId, { url, apiKey }, excludeId = '') {
  if (url) {
    const sameUrl = await db.prepare(`SELECT id FROM websites WHERE owner_id = ? AND id != ?
      AND rtrim(lower(url), '/') = ?`).bind(ownerId, excludeId, normalizeUrl(url)).first();
    if (sameUrl) return 'You are already monitoring this website.';
  }
  if (apiKey) {
    const sameKey = await db.prepare('SELECT id FROM websites WHERE owner_id = ? AND id != ? AND api_key = ?')
      .bind(ownerId, excludeId, apiKey).first();
    if (sameKey) return 'This API key is already connected to one of your websites.';
  }
  return null;
}

async function withLiveStats(db, rows) {
  const live = await liveStatsFor(db, rows.map((r) => r.id));
  return rows.map((row) => serializeWebsite(row, live.get(row.id)));
}

websites.get('/', async (c) => {
  const { results } = await c.env.DB
    .prepare('SELECT * FROM websites WHERE owner_id = ? AND monitoring_enabled = 1 ORDER BY created_at DESC')
    .bind(c.get('user').id).all();
  return c.json(await withLiveStats(c.env.DB, results));
});

websites.post('/', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const user = c.get('user');
  const url = normalizeUrl(body.url);
  const platform = PLATFORMS.includes(body.platform) ? body.platform : 'other';
  if (!body.name || !url || !body.apiKey) throw new ApiError(400, 'Name, URL and API key are required');
  const duplicate = await findDuplicate(c.env.DB, user.id, { url, apiKey: body.apiKey });
  if (duplicate) throw new ApiError(409, duplicate);

  const now = nowIso();
  const site = {
    id: newId(), owner_id: user.id, name: String(body.name).trim(), url, platform, api_key: String(body.apiKey),
    status: null, monitoring_enabled: 1, alert_response_ms: 5000, analytics: null, performance: null, seo: null,
    security: null, details_checked_at: null, created_at: now, updated_at: now,
  };
  await c.env.DB.prepare(`INSERT INTO websites (id, owner_id, name, url, platform, api_key, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(site.id, site.owner_id, site.name, site.url, site.platform, site.api_key, now, now).run();
  // First check right away so the dashboard shows real data immediately
  await checkAndRecord(c.env, site).catch(() => {});
  const fresh = await c.env.DB.prepare('SELECT * FROM websites WHERE id = ?').bind(site.id).first();
  const [created] = await withLiveStats(c.env.DB, [fresh]);
  return c.json(created, 201);
});

// Check a site's integration before saving it (server-side, so no browser CORS issues)
websites.post('/verify', async (c) => {
  const { url, platform, apiKey, websiteId } = await c.req.json().catch(() => ({}));
  let key = apiKey;
  if (!key && websiteId) {
    const existing = await c.env.DB.prepare('SELECT api_key FROM websites WHERE id = ? AND owner_id = ?')
      .bind(websiteId, c.get('user').id).first();
    key = existing?.api_key;
  }
  if (!url || !platform || !key) {
    return c.json({ ok: false, message: 'URL, platform and API key are required.' }, 400);
  }
  const result = await performHealthCheck({ url: normalizeUrl(url), platform, api_key: key });
  const ok = UP_STATUSES.includes(result.status) && !result.error;
  return c.json({
    ok,
    status: result.status,
    responseTime: result.responseTime ?? null,
    code: result.error?.code || null,
    message: ok ? 'Connection verified' : (result.error?.message || `Site reported status "${result.status}"`),
  });
});

websites.use('/:id', loadOwnedWebsite);
websites.use('/:id/*', loadOwnedWebsite);

websites.get('/:id', async (c) => {
  const [site] = await withLiveStats(c.env.DB, [c.get('website')]);
  return c.json(site);
});

websites.put('/:id', async (c) => {
  const site = c.get('website');
  const body = await c.req.json().catch(() => ({}));
  const update = {
    name: body.name !== undefined ? String(body.name).trim() : site.name,
    url: body.url !== undefined ? normalizeUrl(body.url) : site.url,
    platform: PLATFORMS.includes(body.platform) ? body.platform : site.platform,
    // A blank key means "keep the current one" (the browser never receives the real key)
    api_key: body.apiKey ? String(body.apiKey) : site.api_key,
  };
  const duplicate = await findDuplicate(c.env.DB, site.owner_id, { url: update.url, apiKey: body.apiKey ? update.api_key : null }, site.id);
  if (duplicate) throw new ApiError(409, duplicate);

  const now = nowIso();
  await c.env.DB.prepare('UPDATE websites SET name = ?, url = ?, platform = ?, api_key = ?, updated_at = ? WHERE id = ?')
    .bind(update.name, update.url, update.platform, update.api_key, now, site.id).run();
  const [updated] = await withLiveStats(c.env.DB, [{ ...site, ...update, updated_at: now }]);
  return c.json(updated);
});

websites.delete('/:id', async (c) => {
  const id = c.get('website').id;
  // Remove the site's history too, so deleting really deletes (the privacy policy relies on this)
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM check_hours WHERE website_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM check_days WHERE website_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM incidents WHERE website_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM ga_pending WHERE website_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM sc_pending WHERE website_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM vitals_scans WHERE website_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM clarity_days WHERE website_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM security_scans WHERE website_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM report_shares WHERE website_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM report_emails WHERE website_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM websites WHERE id = ?').bind(id),
  ]);
  return c.json({ message: 'Website deleted successfully' });
});

// Site health report (Pro): the detailed report for 7, 30 or 90 days.
websites.get('/:id/report', async (c) => {
  const user = c.get('user');
  if (!isPro(user)) throw new ApiError(402, 'The site health report is part of the Pro plan', { code: 'PRO_REQUIRED' });
  const site = c.get('website');
  // ?since=<ISO time> measures from that moment; ?since=saved uses the site's saved start.
  const sinceParam = c.req.query('since');
  if (sinceParam) {
    const raw = sinceParam === 'saved' ? site.report_since : sinceParam;
    if (!raw) throw new ApiError(400, 'No start saved yet. Press "Start fresh from now" or choose a date and time.');
    return c.json(await buildReport(c.env, user.id, site, 30, new Date(), { since: parseSince(raw) }));
  }
  const days = Number(c.req.query('days')) || 30;
  if (!REPORT_PERIODS.includes(days)) throw new ApiError(400, `Choose a period of ${REPORT_PERIODS.join(', ')} days.`);
  return c.json(await buildReport(c.env, user.id, site, days));
});

// Saves the site's "Since…" start: { since: 'now' | ISO time | null }.
websites.put('/:id/report/since', requirePro, async (c) => {
  const { since } = await c.req.json().catch(() => ({}));
  const value = since == null || since === '' ? null : since === 'now' ? new Date().toISOString() : parseSince(since).toISOString();
  await c.env.DB.prepare('UPDATE websites SET report_since = ?, updated_at = ? WHERE id = ?').bind(value, nowIso(), c.get('website').id).run();
  return c.json({ since: value });
});

// Private client links to the report (Pro).
websites.get('/:id/report/shares', requirePro, async (c) => c.json(await listShares(c.env, c.get('user').id, c.get('website').id)));
websites.post('/:id/report/shares', requirePro, async (c) => {
  const { days, since, expiresInDays, label } = await c.req.json().catch(() => ({}));
  return c.json(await createShare(c.env, c.get('user').id, c.get('website').id, { days, since, expiresInDays, label }), 201);
});
// The mobile app opens the report in the phone's browser through a private link that lasts one day.
const OPEN_TYPES = ['full', 'security', 'accessibility', 'performance', 'controls'];
websites.post('/:id/report/open', requirePro, async (c) => {
  const { type } = await c.req.json().catch(() => ({}));
  const share = await createShare(c.env, c.get('user').id, c.get('website').id, { days: 30, expiresInDays: 1, label: MOBILE_SHARE_LABEL, system: true });
  return c.json({ url: OPEN_TYPES.includes(type) && type !== 'full' ? `${share.url}?type=${type}` : share.url });
});
websites.delete('/:id/report/shares/:shareId', requirePro, async (c) => {
  await revokeShare(c.env, c.get('user').id, c.get('website').id, c.req.param('shareId'));
  return c.json({ ok: true });
});

// WordPress logins and admin activity (Pro, integration 1.8.0+).
websites.get('/:id/security-activity', requirePro, async (c) => c.json(await securityActivity(c.env, c.get('website').id)));

// Accessibility (WCAG 2.1 AA) scan (Pro).
websites.get('/:id/accessibility', requirePro, async (c) => c.json({ ...(await readAccessibility(c.env, c.get('website').id) || { score: null }), gigwEnabled: Boolean(c.get('website').gigw) }));
websites.put('/:id/gigw', requirePro, async (c) => {
  const { enabled } = await c.req.json().catch(() => ({}));
  await c.env.DB.prepare('UPDATE websites SET gigw = ? WHERE id = ?').bind(enabled ? 1 : 0, c.get('website').id).run();
  return c.json({ gigwEnabled: Boolean(enabled) });
});
websites.post('/:id/accessibility/scan', requirePro, async (c) => {
  if (!(await accessibilityScanAllowed(c.env, c.get('website').id))) throw new ApiError(429, 'A scan ran in the last 10 minutes. Try again shortly.');
  const site = await c.env.DB.prepare('SELECT * FROM websites WHERE id = ?').bind(c.get('website').id).first();
  await scanAccessibility(c.env, site);
  return c.json({ ...(await readAccessibility(c.env, site.id)), gigwEnabled: Boolean(site.gigw) });
});

// Microsoft Clarity (Pro): connect with a project's Data Export token, daily visitor-experience numbers.
websites.get('/:id/clarity', requirePro, async (c) => c.json(await readClarity(c.env, c.get('website'))));
websites.put('/:id/clarity', requirePro, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const site = c.get('website');
  // Only the project link changes when no new token is given.
  if (!body.token && site.clarity_token) return c.json(await setClarityProject(c.env, site, body.project));
  return c.json(await connectClarity(c.env, site, body));
});
websites.post('/:id/clarity/refresh', requirePro, async (c) => c.json(await refreshClarity(c.env, c.get('website'))));
websites.delete('/:id/clarity', requirePro, async (c) => c.json(await disconnectClarity(c.env, c.get('website'))));

// Security Assessment Attestation (Pro).
websites.get('/:id/attestation', requirePro, async (c) => c.json(await attestationState(c.env, c.get('user').id, c.get('website'))));
websites.post('/:id/attestation', requirePro, async (c) => c.json(await issueAttestation(c.env, c.get('user').id, c.get('website')), 201));
websites.delete('/:id/attestation/:attId', requirePro, async (c) => {
  await revokeAttestation(c.env, c.get('user').id, c.get('website').id, c.req.param('attId'));
  return c.json({ ok: true });
});

// Monthly report email (Pro).
websites.get('/:id/report/email', requirePro, async (c) => c.json(await getReportEmail(c.env, c.get('user').id, c.get('website').id)));
websites.put('/:id/report/email', requirePro, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  return c.json(await saveReportEmail(c.env, c.get('user').id, c.get('website').id, body));
});
// Sends this month's email now to the saved recipients (a test, or after a change).
websites.post('/:id/report/email/send', requirePro, async (c) => {
  const user = c.get('user');
  const site = c.get('website');
  const saved = await getReportEmail(c.env, user.id, site.id);
  if (!saved.recipients.length) throw new ApiError(400, 'Save at least one address first.');
  return c.json(await sendReportEmail(c.env, user.id, site, saved.recipients));
});

websites.get('/:id/monitoring', async (c) => {
  const hours = Math.min(Number(c.req.query('hours')) || 24, 24 * 7);
  const limit = Math.min(Number(c.req.query('limit')) || 100, 5000);
  return c.json(await recentChecks(c.env.DB, c.get('website').id, hours, limit));
});

websites.get('/:id/incidents', async (c) => {
  const days = Math.min(Number(c.req.query('days')) || 30, 90);
  const { results } = await c.env.DB.prepare(`SELECT * FROM incidents
    WHERE website_id = ? AND (started_at >= ? OR ended_at IS NULL) ORDER BY started_at DESC LIMIT 100`)
    .bind(c.get('website').id, daysAgo(days).toISOString()).all();
  return c.json(results.map(serializeIncident));
});

// Kept for API compatibility; per-day analytics history needs an analytics integration
websites.get('/:id/analytics', (c) => c.json([]));

// Google Analytics is a separate permission from sign-in. Pro only, and only for a site this account owns.
websites.get('/:id/analytics/google/connect', requirePro, async (c) => {
  const site = c.get('website');
  const returnTo = c.req.query('return') === 'app' ? 'app' : 'web';
  const url = await connectUrl(c.env, c.req.url, c.get('user').id, site.id, { returnTo });
  return c.json({ url, returnTo });
});

websites.get('/:id/analytics/google/properties', requirePro, async (c) => {
  const pendingId = c.req.query('pending');
  if (!pendingId) throw new ApiError(400, 'Missing Google connection.');
  const properties = await pendingProperties(c.env, pendingId, c.get('user').id, c.get('website').id);
  return c.json({ properties });
});

websites.post('/:id/analytics/google', requirePro, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const connection = await attachProperty(c.env, body.pendingId, c.get('user').id, c.get('website').id, body.propertyId);
  return c.json(connection);
});

websites.get('/:id/search-console/google/connect', requirePro, async (c) => {
  const site = c.get('website');
  const returnTo = c.req.query('return') === 'app' ? 'app' : 'web';
  const url = await searchConsoleConnectUrl(c.env, c.req.url, c.get('user').id, site.id, { returnTo });
  return c.json({ url, returnTo });
});

websites.get('/:id/search-console/google/sites', requirePro, async (c) => {
  const pendingId = c.req.query('pending');
  if (!pendingId) throw new ApiError(400, 'Missing Google connection.');
  const sites = await pendingSites(c.env, pendingId, c.get('user').id, c.get('website').id);
  return c.json({ sites });
});

websites.post('/:id/search-console/google', requirePro, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const connection = await attachSite(c.env, body.pendingId, c.get('user').id, c.get('website').id, body.siteUrl);
  return c.json(connection);
});

websites.delete('/:id/search-console/google', requirePro, async (c) => {
  const now = nowIso();
  await c.env.DB.prepare(`UPDATE websites SET sc_site_url = NULL, sc_permission = NULL, sc_refresh_token = NULL, sc_connected_at = NULL, updated_at = ?
    WHERE id = ?`).bind(now, c.get('website').id).run();
  return c.json({ connected: false });
});

websites.delete('/:id/analytics/google', requirePro, async (c) => {
  const now = nowIso();
  await c.env.DB.prepare(`UPDATE websites SET ga_property_id = NULL, ga_property_name = NULL, ga_refresh_token = NULL, ga_connected_at = NULL, updated_at = ?
    WHERE id = ?`).bind(now, c.get('website').id).run();
  return c.json({ connected: false });
});

// "Run check": a real check now, recorded like a scheduled one
websites.post('/:id/test', async (c) => {
  const site = c.get('website');
  const { result, at } = await checkAndRecord(c.env, site);
  const [live] = await withLiveStats(c.env.DB, [site]);
  return c.json({
    status: result.status,
    responseTime: UP_STATUSES.includes(result.status) ? result.responseTime ?? null : null,
    uptime: live.uptime,
    lastChecked: at.toISOString(),
    message: 'Website health check completed',
  });
});

export default websites;
