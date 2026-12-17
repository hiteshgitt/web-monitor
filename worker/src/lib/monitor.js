// Health checks of monitored sites (ported from the Express monitoringService) and how results are recorded.
import { errorsSummaryFrom, hasNewErrors, syncErrorGroups } from './errorTracking.js';
import { securitySummaryFrom, syncSecurityEvents } from './wpSecurity.js';
import { backupFrom, backupStatements, cacheFrom } from './backups.js';
import { filescanDue, syncFileScan } from './fileScan.js';
import { DOWNTIME_KINDS, sendDueAlertEmails } from './alertEmail.js';
import { fetchIntegration } from '../routes/advanced.js';
import { alertStatements } from './alerts.js';
import { deliverPendingPush } from './push.js';
import { deliverWebhooks } from './webhooks.js';
import { DOWN_STATUSES, UP_STATUSES, VALID_STATUSES, dayKey, hourKey, newId, parseJson } from './util.js';
import { diagnoseNetworkError, diagnoseResponse, errorFor } from './diagnose.js';

const TIMEOUT_MS = 10000;
const DIAGNOSE_BYTES = 16 * 1024;

// The first bytes of an error page, for diagnose.js. Never stored.
async function readStart(response, limit = DIAGNOSE_BYTES) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  try {
    while (text.length < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    // A body cut off mid-read still helps.
  } finally {
    reader.cancel().catch(() => {});
  }
  return text.slice(0, limit);
}

// fetch that never throws for HTTP errors, measures the round trip, and parses JSON when present.
// Error responses (and unexpected HTML) keep the start of their body so the cause can be diagnosed.
async function timedFetch(url, apiKey) {
  const start = Date.now();
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: 'follow',
  });
  const elapsedMs = Date.now() - start;
  const type = (response.headers.get('content-type') || '').toLowerCase();
  const headers = { server: response.headers.get('server') };
  let data = null;
  let body = '';
  if (type.includes('json') && response.ok) {
    data = await response.json().catch(() => null);
  } else if (!response.ok || type.includes('html')) {
    body = await readStart(response);
  } else {
    await response.body?.cancel();
  }
  return { status: response.status, type, data, body, headers, elapsedMs };
}

// The public homepage, fetched once when an integration endpoint failed without saying why: the page
// visitors get usually names the cause (database error, critical error, maintenance...).
async function homepage(site) {
  try {
    const response = await fetch(site.url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'follow', headers: { Accept: 'text/html' } });
    return { status: response.status, body: await readStart(response), headers: { server: response.headers.get('server') } };
  } catch {
    return null;
  }
}

// Root cause of a failed integration response: the response itself, else the homepage.
async function diagnoseFailure(site, response) {
  const direct = diagnoseResponse(response);
  if (direct) return direct;
  const page = await homepage(site);
  return page ? diagnoseResponse(page) : null;
}

// Security-relevant settings from a health response (PHP ini values, Node.js flags), for Release Radar exposure rules.
// Only known keys with boolean or short plain-text values are kept.
const CONFIG_KEYS = ['session.upload_progress.enabled', 'session.serialize_handler', 'expose_php', 'display_errors', 'allow_url_include',
  'node.permission_model', 'node.inspector', 'node.experimental_flags', 'node.env'];
export function securityConfigFrom(data) {
  const raw = data?.security_config;
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const k of CONFIG_KEYS) {
    const v = raw[k];
    if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string' && /^[\w.-]{0,40}$/.test(v)) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

// Runtime versions from a health response (for the vulnerability checks): plain version strings only.
const VERSION_TEXT = /^v?\d+(\.\d+){0,3}([-.+][\w.]+)?$/;
export function runtimeFrom(data) {
  const pick = (v) => (typeof v === 'string' && VERSION_TEXT.test(v.trim()) ? v.trim().replace(/^v/, '').slice(0, 40) : null);
  const out = { php: pick(data?.php_version), node: pick(data?.node_version), wordpress: pick(data?.wordpress_version), nextjs: pick(data?.nextjs_version) };
  if (!Object.values(out).some(Boolean)) return null;
  // The integration's own version, so the dashboard can say when the plugin or package is behind.
  const integration = pick(data?.plugin_version || data?.integration_version);
  return integration ? { ...out, integration } : out;
}

// Components reported by an integration (shared format, see diagnose/health docs): cleaned and capped.
const COMPONENT_STATUSES = ['ok', 'warning', 'error', 'unknown'];
export function normalizeComponents(list) {
  if (!Array.isArray(list)) return null;
  return list.slice(0, 20).filter((c) => c && typeof c.id === 'string').map((c) => ({
    id: String(c.id).slice(0, 40),
    name: String(c.name || c.id).slice(0, 60),
    status: COMPONENT_STATUSES.includes(c.status) ? c.status : 'unknown',
    message: String(c.message || '').slice(0, 200),
    ...(c.hint ? { hint: String(c.hint).slice(0, 240) } : {}),
  }));
}

// Integrations may report their own status words; anything unknown is treated as a warning
const normalizeStatus = (status) => {
  if (!status) return 'healthy';
  return VALID_STATUSES.includes(status) ? status : 'warning';
};

const networkFailure = (error) => ({
  status: 'offline',
  error: errorFor(diagnoseNetworkError(error, TIMEOUT_MS / 1000), {
    message: `Site unreachable: ${error.name === 'TimeoutError' ? `no answer within ${TIMEOUT_MS / 1000}s` : error.message}`,
    code: error.name === 'TimeoutError' ? 'TIMEOUT' : 'CONNECTION_FAILED',
  }),
});

const wpUrl = (base, endpoint, restRoute) => (restRoute
  ? `${base}/?rest_route=/webmonitor-advanced/v1/${endpoint}`
  : `${base}/wp-json/webmonitor-advanced/v1/${endpoint}`);

// WordPress REST sometimes only works through ?rest_route= (rewrites disabled); try both
// Throws the network error when the site can't be reached at all
export async function fetchWordPressEndpoint(site, endpoint) {
  const base = site.url.replace(/\/$/, '');
  let networkError = null;
  let result = await timedFetch(wpUrl(base, endpoint, false), site.api_key).catch((error) => { networkError = error; return null; });
  if (!result || result.status === 404) {
    const retry = await timedFetch(wpUrl(base, endpoint, true), site.api_key).catch((error) => { networkError = error; return null; });
    result = retry || result;
  }
  if (!result && networkError) throw networkError;
  return result;
}

// Map the integration detail endpoints (shared format of the WordPress plugin and all packages) to stored JSON
function integrationDetails([analytics, performance, seo, security]) {
  return {
    analytics: analytics && {
      totalVisitors: analytics.totalVisitors ?? null,
      totalPageViews: analytics.pageViews ?? null,
      bounceRate: analytics.bounceRate ?? null,
      avgSessionDuration: analytics.avgSessionDuration ?? null,
      seoScore: seo?.score ?? null,
      securityScore: security?.security_score ?? null,
      topPages: analytics.top_pages || [],
      contentStats: analytics.content_stats || {},
    },
    performance: performance && {
      loadTime: performance.load_time ?? null,
      serverResponseTime: performance.server_response_time ?? null,
      databaseQueryTime: performance.database_query_time ?? null,
      memoryUsage: performance.memory_usage ?? null,
      memoryPeak: performance.memory_peak ?? null,
      diskFreeBytes: performance.disk_free_bytes ?? null,
      diskTotalBytes: performance.disk_total_bytes ?? null,
      inodesUsedPercent: performance.inodes_used_percent ?? null,
      inodesTotal: performance.inodes_total ?? null,
      bandwidthTxBytes: performance.bandwidth_tx_bytes ?? null,
      bandwidthRxBytes: performance.bandwidth_rx_bytes ?? null,
      cpuUsage: performance.cpu_usage ?? null,
      performanceScore: performance.performance_score ?? null,
      activePlugins: performance.active_plugins ?? null,
      recommendations: performance.recommendations || [],
    },
    seo: seo && {
      score: seo.score ?? null,
      metaTags: seo.meta_tags || 'incomplete',
      altTags: seo.alt_tags ?? 0,
      headingStructure: seo.heading_structure || 'unknown',
      internalLinks: seo.internal_links ?? 0,
      externalLinks: seo.external_links ?? 0,
      sslEnabled: Boolean(seo.ssl_enabled),
      siteTitle: seo.site_title || '',
      siteDescription: seo.site_description || '',
      totalContent: seo.total_content ?? 0,
      seoIssues: seo.seo_issues || [],
      recommendations: seo.recommendations || [],
    },
    security: security && {
      sslStatus: security.ssl_status || 'disabled',
      firewall: security.firewall || 'none',
      malwareScan: security.malware_scan || 'unknown',
      vulnerabilityScan: security.vulnerability_scan || 'unknown',
      securityScore: security.security_score ?? null,
      securityPlugins: security.security_plugins ?? 0,
      totalPlugins: security.total_plugins ?? 0,
      outdatedPlugins: security.outdated_plugins ?? 0,
      wordpressVersion: security.wordpress_version || '',
      phpVersion: security.php_version || '',
      nodeVersion: security.node_version || '',
      nextVersion: security.nextjs_version || '',
      framework: security.framework || '',
      frameworkVersion: security.framework_version || '',
      pluginVersion: security.plugin_version || '',
      inventory: Array.isArray(security.inventory) ? security.inventory : [],
      recommendations: security.recommendations || [],
    },
  };
}

async function checkWordPress(site, withDetails) {
  let health;
  try {
    health = await fetchWordPressEndpoint(site, 'health');
  } catch (error) {
    return networkFailure(error);
  }
  if (health.status === 404) {
    return { status: 'offline', statusCode: 404, error: { message: 'WordPress Web Monitor plugin not found or site is returning 404.', code: 'API_NOT_FOUND' } };
  }
  if (health.status === 401 || health.status === 403) {
    return { status: 'error', statusCode: health.status, error: { message: 'Invalid API key. Check your WordPress API key.', code: 'INVALID_API_KEY' } };
  }
  if (health.status !== 200 || !health.data) {
    const why = await diagnoseFailure(site, health);
    return { status: 'offline', statusCode: health.status, error: errorFor(why, { message: `API returned status ${health.status}`, code: 'API_ERROR' }) };
  }

  const result = {
    status: normalizeStatus(health.data.status),
    responseTime: health.elapsedMs,
    statusCode: health.status,
    serverProcessingTime: health.data.response_time ?? null,
    components: normalizeComponents(health.data.components),
    runtime: runtimeFrom(health.data),
    securityConfig: securityConfigFrom(health.data),
    errorsSummary: errorsSummaryFrom(health.data),
    securityEvents: securitySummaryFrom(health.data),
    backups: backupFrom(health.data),
    cache: cacheFrom(health.data),
  };
  if (withDetails) {
    const parts = await Promise.all(['analytics', 'performance', 'seo', 'security'].map((ep) => (
      fetchWordPressEndpoint(site, ep).then((r) => (r?.status === 200 && r.data ? r.data : null)).catch(() => null)
    )));
    const versioned = withRuntimeVersions(parts, health.data);
    const plugins = await fetchWordPressEndpoint(site, 'plugins').then((r) => (r?.status === 200 ? r.data : null)).catch(() => null);
    versioned[3].inventory = compactInventory(plugins);
    result.details = integrationDetails(versioned);
  }
  return result;
}

// The health check and the security check both report runtime versions. Keep whichever one is present.
function withRuntimeVersions(parts, health) {
  const [analytics, performance, seo, security] = parts;
  const source = health || {};
  const merged = {
    ...(security || {}),
    wordpress_version: security?.wordpress_version || source.wordpress_version || '',
    php_version: security?.php_version || source.php_version || '',
    node_version: security?.node_version || source.node_version || '',
    nextjs_version: security?.nextjs_version || source.nextjs_version || '',
    framework: security?.framework || source.framework || '',
    framework_version: security?.framework_version || source.framework_version || '',
    plugin_version: security?.plugin_version || source.plugin_version || '',
  };
  return [analytics, performance, seo, merged];
}

// Next.js / Laravel / CodeIgniter / Core PHP integrations share /api/webmonitor/health
async function checkApiIntegration(site, frameworkName, withDetails = false) {
  const base = site.url.replace(/\/$/, '');
  let health;
  try {
    health = await timedFetch(`${base}/api/webmonitor/health`, site.api_key);
  } catch (error) {
    return networkFailure(error);
  }
  // The integration is installed but the running server has no key: say so, not "overloaded".
  if (health.status === 503 && health.body.includes('WEBMONITOR_API_KEY is not set')) {
    return { status: 'error', statusCode: 503, error: { message: 'The site has no WEBMONITOR_API_KEY. Add it to the server or hosting environment (the same value as .env.local), then restart or redeploy the site.', code: 'API_KEY_NOT_SET' } };
  }
  // A server error page is the site failing, not a missing integration: diagnose it first.
  if (health.status >= 500 || health.status === 429) {
    const why = await diagnoseFailure(site, health);
    return { status: 'error', statusCode: health.status, error: errorFor(why, { message: `API returned status ${health.status}`, code: 'API_ERROR' }) };
  }
  if (health.status === 404 || health.type.includes('text/html')) {
    return { status: 'error', statusCode: health.status, error: { message: `API endpoint not found. Install the ${frameworkName} integration.`, code: 'API_NOT_FOUND' } };
  }
  if (health.status === 401) {
    return { status: 'error', statusCode: 401, error: { message: 'Invalid API key. Check your WEBMONITOR_API_KEY.', code: 'INVALID_API_KEY' } };
  }
  if (health.status !== 200 || !health.data) {
    return { status: 'error', statusCode: health.status, error: { message: `API returned status ${health.status}`, code: 'API_ERROR' } };
  }
  const result = {
    status: normalizeStatus(health.data.status),
    responseTime: health.elapsedMs,
    statusCode: health.status,
    serverProcessingTime: health.data.response_time ?? null,
    components: normalizeComponents(health.data.components),
    runtime: runtimeFrom(health.data),
    securityConfig: securityConfigFrom(health.data),
    errorsSummary: errorsSummaryFrom(health.data),
    securityEvents: securitySummaryFrom(health.data),
    backups: backupFrom(health.data),
    cache: cacheFrom(health.data),
  };
  if (withDetails) {
    const parts = await Promise.all(['analytics', 'performance', 'seo', 'security'].map((ep) => (
      timedFetch(`${base}/api/webmonitor/${ep}`, site.api_key)
        .then((r) => (r.status === 200 && r.data ? r.data : null))
        .catch(() => null)
    )));
    const versioned = withRuntimeVersions(parts, health.data);
    const inventoryEndpoint = site.platform === 'nextjs' ? 'libraries' : ['laravel', 'codeigniter', 'php'].includes(site.platform) ? 'packages' : null;
    if (inventoryEndpoint) {
      const data = await timedFetch(`${base}/api/webmonitor/${inventoryEndpoint}`, site.api_key)
        .then((r) => (r.status === 200 && r.data ? r.data : null))
        .catch(() => null);
      versioned[3].inventory = compactInventory(data);
    }
    result.details = integrationDetails(versioned);
  }
  return result;
}

function compactInventory(data) {
  const items = data?.all_libraries || data?.all_packages || data?.all_plugins;
  if (!Array.isArray(items)) return [];
  return items.slice(0, 80).map((item) => ({
    name: String(item.name || item.package || 'Unknown'),
    version: item.version ? String(item.version) : null,
    dev: Boolean(item.isDev || item.type === 'devDependency'),
  }));
}

// Plain URL without an integration: reachable, but monitoring needs the API
async function checkGeneric(site) {
  try {
    const start = Date.now();
    const response = await fetch(site.url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'follow' });
    const failing = response.status >= 500 ? diagnoseResponse({ status: response.status, body: await readStart(response), headers: { server: response.headers.get('server') } }) : null;
    if (!failing) await response.body?.cancel().catch(() => {});
    return {
      status: failing ? 'offline' : 'error',
      responseTime: Date.now() - start,
      statusCode: response.status,
      error: errorFor(failing, { message: 'No API integration detected. Add the Web Monitor integration to enable monitoring.', code: 'NO_API' }),
    };
  } catch (error) {
    return networkFailure(error);
  }
}

// One health check (plus integration details for WordPress when withDetails)
export async function performHealthCheck(site, { withDetails = false } = {}) {
  if (!/^https?:\/\//i.test(site.url || '')) {
    return { status: 'error', error: { message: 'Website URL is missing or invalid.', code: 'INVALID_URL' } };
  }
  try {
    switch (site.platform) {
      case 'wordpress': return await checkWordPress(site, withDetails);
      case 'nextjs': return await checkApiIntegration(site, 'Next.js', withDetails);
      case 'laravel': return await checkApiIntegration(site, 'Laravel', withDetails);
      case 'codeigniter': return await checkApiIntegration(site, 'CodeIgniter', withDetails);
      case 'php': return await checkApiIntegration(site, 'PHP', withDetails);
      default: {
        // Custom stacks can implement /api/webmonitor/health; otherwise only reachability is checked
        const custom = await checkApiIntegration(site, 'Web Monitor', withDetails);
        if (custom.error?.code !== 'API_NOT_FOUND') return custom;
        // No integration: reachability only. Empty details still mark the site as refreshed.
        const generic = await checkGeneric(site);
        return withDetails ? { ...generic, details: {} } : generic;
      }
    }
  } catch (error) {
    return { status: 'error', error: { message: error.message, code: 'CHECK_FAILED' } };
  }
}

// Statements that store one check result: hourly bucket, daily total, status/incident changes and alerts.
// Returned (not executed) so the monitor can send every site's writes in a single D1 batch.
export function recordCheckStatements(db, site, result, at = new Date()) {
  const isUp = UP_STATUSES.includes(result.status);
  const responseTime = isUp ? Math.round(result.responseTime ?? 0) : null;
  const entry = JSON.stringify([
    Math.floor(at.getTime() / 1000), result.status, responseTime, result.statusCode ?? null, result.error?.message ?? null,
  ]);
  const timestamp = at.toISOString();

  const statements = [
    db.prepare(`INSERT INTO check_hours (website_id, hour, checks) VALUES (?1, ?2, json_array(json(?3)))
      ON CONFLICT (website_id, hour) DO UPDATE SET checks = json_insert(checks, '$[#]', json(?3))`)
      .bind(site.id, hourKey(at), entry),
    db.prepare(`INSERT INTO check_days (website_id, day, total, up, response_sum) VALUES (?1, ?2, 1, ?3, ?4)
      ON CONFLICT (website_id, day) DO UPDATE SET total = total + 1, up = up + ?3, response_sum = response_sum + ?4`)
      .bind(site.id, dayKey(at), isUp ? 1 : 0, responseTime ?? 0),
  ];

  // Component health: written only when it changes.
  // Error summary: stored when the set of errors changes (not on every count change, to keep writes low); a newer
  // error flags the site so the next run fetches its error groups (Pro).
  if (result.errorsSummary) {
    const stored = parseJson(site.errors_summary);
    const next = { tracked: result.errorsSummary.tracked, groups: result.errorsSummary.groups, latest: result.errorsSummary.latest };
    if (JSON.stringify(next) !== JSON.stringify(stored ? { tracked: stored.tracked, groups: stored.groups, latest: stored.latest } : null)) {
      statements.push(db.prepare(`UPDATE websites SET errors_summary = ?${hasNewErrors(stored, result.errorsSummary) ? ', errors_pending = 1' : ''} WHERE id = ?`)
        .bind(JSON.stringify(next), site.id));
    }
  }
  // Backup and cache status (WordPress 1.9.0+), with an alert when backups are missing or more than a week old.
  if (result.backups || result.cache) statements.push(...backupStatements(db, site, result.backups, result.cache, new Date(timestamp)));
  // WordPress security events (1.8.0+): fetch the buffer when the newest event id moved.
  if (result.securityEvents && result.securityEvents.lastId > (Number(site.sec_last_id) || 0) && !site.sec_pending) {
    statements.push(db.prepare('UPDATE websites SET sec_pending = 1 WHERE id = ?').bind(site.id));
  }
  if (result.securityConfig) {
    const json = JSON.stringify(result.securityConfig);
    if (json !== (site.security_config || null)) statements.push(db.prepare('UPDATE websites SET security_config = ? WHERE id = ?').bind(json, site.id));
  }
  // Runtime versions: written only when they change (an upgrade), like components.
  if (result.runtime) {
    const json = JSON.stringify(result.runtime);
    if (json !== (site.runtime || null)) {
      // A new integration version may add features (e.g. the file scan): start its scan again soon instead of
      // waiting out the "not supported" retry interval.
      const upgraded = (parseJson(site.runtime) || {}).integration !== result.runtime.integration;
      statements.push(db.prepare(`UPDATE websites SET runtime = ?${upgraded ? ', filescan_at = NULL' : ''} WHERE id = ?`).bind(json, site.id));
    }
  }

  if (result.components) {
    const json = JSON.stringify(result.components);
    if (json !== (site.components || null)) {
      statements.push(db.prepare('UPDATE websites SET components = ?, components_at = ? WHERE id = ?').bind(json, timestamp, site.id));
    }
  }

  // An open incident without a cause gets one as soon as a later check can diagnose it (one write).
  if (result.status === site.status && DOWN_STATUSES.includes(result.status) && result.error?.cause) {
    statements.push(db.prepare(`UPDATE incidents SET cause = ?, component = ?, hint = ?, message = ?
      WHERE website_id = ? AND ended_at IS NULL AND cause IS NULL`)
      .bind(result.error.cause, result.error.component ?? null, result.error.hint ?? null, result.error.message, site.id));
  }

  // Status and incidents are only written when something changes (keeps writes low)
  if (result.status !== site.status) {
    statements.push(db.prepare('UPDATE websites SET status = ?, updated_at = ? WHERE id = ?').bind(result.status, timestamp, site.id));
    const wasDown = DOWN_STATUSES.includes(site.status);
    const isDown = DOWN_STATUSES.includes(result.status);
    if (isDown && !wasDown) {
      statements.push(db.prepare(`INSERT INTO incidents (id, website_id, started_at, status, message, last_checked, cause, component, hint)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(newId(), site.id, timestamp, result.status, result.error?.message || '', timestamp,
        result.error?.cause ?? null, result.error?.component ?? null, result.error?.hint ?? null));
    } else if (!isDown && wasDown) {
      statements.push(db.prepare('UPDATE incidents SET ended_at = ?, last_checked = ? WHERE website_id = ? AND ended_at IS NULL')
        .bind(timestamp, timestamp, site.id));
    }
  }

  if (result.details) {
    const d = result.details;
    statements.push(db.prepare(`UPDATE websites SET
        analytics = COALESCE(?, analytics), performance = COALESCE(?, performance),
        seo = COALESCE(?, seo), security = COALESCE(?, security), details_checked_at = ?
      WHERE id = ?`).bind(
      d.analytics ? JSON.stringify(d.analytics) : null,
      d.performance ? JSON.stringify(d.performance) : null,
      d.seo ? JSON.stringify(d.seo) : null,
      d.security ? JSON.stringify(d.security) : null,
      timestamp,
      site.id,
    ));
  }
  statements.push(...alertStatements(db, site, result, at));
  return statements;
}

// Check one site now and store the result (used by "Run check" and right after a site is added)
export async function checkAndRecord(env, site) {
  const at = new Date();
  const result = await performHealthCheck(site, { withDetails: true });
  await env.DB.batch(recordCheckStatements(env.DB, site, result, at));
  return { result, at };
}

// Free plan: 50 outgoing requests per run. Health checks first (1 request per site);
// leftover budget refreshes the slower-changing WordPress details (4 requests per site).
// PUSH_REQUESTS are kept for delivering the alerts the run produced.
const SUBREQUEST_BUDGET = 40;
const PUSH_REQUESTS = 6;
// Slack and webhook posts (one each per customer per run); 40 + 6 + 3 stays under the free plan's 50 requests.
const WEBHOOK_REQUESTS = 3;
// A site that was up and fails is checked once more before an outage is recorded (a failed WordPress check can
// cost three requests: wp-json, ?rest_route= and the homepage for the diagnosis).
const CONFIRM_SITES = 2;
const CONFIRM_REQUESTS = CONFIRM_SITES * 3;
const CONFIRM_DELAY_MS = 5000;

/**
 * Re-checks sites that just went from up to down (at most `limit`), after `delayMs`. A recovered re-check replaces
 * the failed result, so one slow or dropped response is not recorded as an outage. Returns how many were re-checked.
 */
export async function confirmOutages(due, results, recheck, { limit = CONFIRM_SITES, delayMs = CONFIRM_DELAY_MS } = {}) {
  const fresh = due.map((s, i) => i).filter((i) => DOWN_STATUSES.includes(results[i]?.status) && !DOWN_STATUSES.includes(due[i].status)).slice(0, limit);
  if (!fresh.length) return 0;
  if (delayMs) await new Promise((resolve) => { setTimeout(resolve, delayMs); });
  const again = await Promise.all(fresh.map((i) => recheck(due[i]).catch(() => null)));
  fresh.forEach((i, k) => { if (again[k] && !DOWN_STATUSES.includes(again[k].status)) results[i] = again[k]; });
  return fresh.length;
}

export async function runMonitoringCycle(env, scheduledTime = Date.now()) {
  const at = new Date(scheduledTime);
  // Suspended customers' sites are not checked
  const { results: sites } = await env.DB.prepare(`SELECT w.*, (u.plan = 'pro' OR u.role = 'admin') AS owner_pro FROM websites w JOIN users u ON u.id = w.owner_id
    WHERE w.monitoring_enabled = 1 AND u.status = 'active'`).all();
  if (sites.length === 0) return { checked: 0, ...(await deliverPendingPush(env, PUSH_REQUESTS, at).catch(() => ({}))) };

  // More sites than one run can reach: rotate through them minute by minute
  const minute = Math.floor(scheduledTime / 60000);
  const perRun = Math.min(sites.length, SUBREQUEST_BUDGET);
  const start = (minute * perRun) % sites.length;
  const due = sites.length <= perRun ? sites : Array.from({ length: perRun }, (_, i) => sites[(start + i) % sites.length]);

  const refreshMs = (Number(env.DETAILS_REFRESH_MINUTES) || 30) * 60 * 1000;
  const stale = due
    .filter((s) => (!s.details_checked_at || at - new Date(s.details_checked_at) > refreshMs))
    .sort((a, b) => (a.details_checked_at || '').localeCompare(b.details_checked_at || ''));
  const detailIds = new Set();
  let budget = SUBREQUEST_BUDGET - due.length - CONFIRM_REQUESTS;
  for (const site of stale) {
    if (budget < 4) break;
    detailIds.add(site.id);
    budget -= 4;
  }

  const results = await Promise.all(due.map((site) => performHealthCheck(site, { withDetails: detailIds.has(site.id) })));
  const confirmed = await confirmOutages(due, results, (site) => performHealthCheck(site));
  budget += CONFIRM_REQUESTS - confirmed * 3;
  const statements = due.flatMap((site, i) => recordCheckStatements(env.DB, site, results[i], at));
  await env.DB.batch(statements);

  // Error groups for Pro sites whose health summary showed a newer error, with what is left of the request budget.
  const pending = sites.filter((s) => s.errors_pending && s.owner_pro).slice(0, Math.max(0, Math.min(3, budget)));
  budget -= pending.length;
  for (const site of pending) {
    try {
      const payload = await fetchIntegration(site, 'errors');
      if (payload && !payload.error) await syncErrorGroups(env, site, payload, at);
      else await env.DB.prepare('UPDATE websites SET errors_pending = 0 WHERE id = ?').bind(site.id).run();
    } catch (error) {
      console.error('error sync failed', site.id, error.message);
    }
  }

  // WordPress security events for Pro sites whose newest event moved (logins, admins, plugin changes).
  const secPending = sites.filter((s) => s.sec_pending && s.owner_pro && s.platform === 'wordpress').slice(0, Math.max(0, Math.min(2, budget)));
  budget -= secPending.length;
  for (const site of secPending) {
    try {
      const payload = await fetchIntegration(site, 'security-events');
      if (payload && !payload.error) await syncSecurityEvents(env, site, payload, at);
      else await env.DB.prepare('UPDATE websites SET sec_pending = 0 WHERE id = ?').bind(site.id).run();
    } catch (error) {
      console.error('security events sync failed', site.id, error.message);
    }
  }

  // Suspicious-file scan (Pro): advance up to two sites' scanners by one batch (every 5 minutes during a pass,
  // every 6 hours after a complete one). Each call reads at most ~400 files / about 1 second of work on the site
  // (integration 1.5.4+ pauses every few milliseconds; older versions held the site for up to 3 seconds).
  const scans = sites.filter((s) => filescanDue(s, at)).sort((a, b) => (a.filescan_at || '').localeCompare(b.filescan_at || ''))
    .slice(0, Math.max(0, Math.min(2, budget)));
  budget -= scans.length;
  for (const site of scans) {
    try {
      const payload = await fetchIntegration(site, 'filescan');
      if (payload && !payload.error) await syncFileScan(env, site, payload, at);
      // An integration without the scanner (older version), or a runtime without files (Next.js on Cloudflare
      // Workers), is retried after the long interval, not every 5 minutes.
      else {
        const state = JSON.stringify({ cycleComplete: true, unsupported: payload?.unsupported === 'runtime' ? 'runtime' : true });
        // A real scan state is kept (a passing error must not wipe it); only an empty or unsupported one is replaced.
        await env.DB.prepare(`UPDATE websites SET filescan_at = ?, filescan_state = CASE WHEN filescan_state IS NULL
          OR json_extract(filescan_state, '$.unsupported') IS NOT NULL THEN ? ELSE filescan_state END WHERE id = ?`).bind(at.toISOString(), state, site.id).run();
      }
    } catch (error) {
      console.error('file scan failed', site.id, error.message);
    }
  }

  // Once a day: drop history past the retention period
  if (at.getUTCHours() === 0 && at.getUTCMinutes() === 5) {
    await purgeOldHistory(env, at);
  }
  // Site-down and back-up emails go out within the minute, with what is left of the request budget (one each).
  const downEmails = budget > 0
    ? await sendDueAlertEmails(env, at, Math.min(2, budget), { kinds: DOWNTIME_KINDS }).catch((error) => ({ error: error.message }))
    : null;
  const push = await deliverPendingPush(env, PUSH_REQUESTS, at).catch((error) => ({ pushError: error.message }));
  const hooks = await deliverWebhooks(env, WEBHOOK_REQUESTS, at).catch((error) => ({ hookError: error.message }));
  return { checked: due.length, detailsRefreshed: detailIds.size, ...(downEmails?.sent ? { downEmails: downEmails.sent } : {}), ...push, ...hooks };
}

export async function purgeOldHistory(env, at = new Date()) {
  const days = Number(env.MONITORING_RETENTION_DAYS) || 90;
  const cutoff = new Date(at.getTime() - days * 24 * 60 * 60 * 1000);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM check_hours WHERE hour < ?').bind(hourKey(cutoff)),
    env.DB.prepare('DELETE FROM check_days WHERE day < ?').bind(dayKey(cutoff)),
    env.DB.prepare('DELETE FROM incidents WHERE ended_at IS NOT NULL AND ended_at < ?').bind(cutoff.toISOString()),
    env.DB.prepare('DELETE FROM notifications WHERE created_at < ?').bind(cutoff.toISOString()),
    env.DB.prepare('DELETE FROM agent_minutes WHERE minute < ?').bind(Math.floor(at.getTime() / 60000) - 7 * 24 * 60),
    env.DB.prepare('DELETE FROM ai_usage WHERE day < ?').bind(dayKey(new Date(at.getTime() - 7 * 86400e3))),
  ]);
}
