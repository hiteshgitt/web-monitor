// Database rows -> API JSON, in the same shape the dashboard used with the Express/MongoDB backend
import { notifyPrefs } from './alerts.js';
import { parseJson } from './util.js';
import { canStartTrial, trialDaysLeft } from './plans.js';

export const serializeUser = (row, extra = {}) => ({
  _id: row.id,
  email: row.email,
  name: row.name,
  avatarUrl: row.avatar_url || undefined,
  plan: row.plan,
  role: row.role,
  isPro: row.plan === 'pro' || row.role === 'admin',
  planSource: row.role === 'admin' ? 'manual' : row.plan_source || null,
  trialEndsAt: row.trial_ends_at || null,
  trialDaysLeft: trialDaysLeft(row),
  canStartTrial: canStartTrial(row),
  hasPassword: Boolean(row.password_hash),
  upgradeRequestedAt: row.upgrade_requested_at || undefined,
  upgradeDeclinedAt: row.upgrade_declined_at || undefined,
  status: row.status || 'active',
  notifyPrefs: notifyPrefs(row),
  lastLoginAt: row.last_login_at || undefined,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  ...extra,
});

// live = { status, responseTime, lastChecked, uptime } computed from check_hours / check_days
export const serializeWebsite = (row, live = {}) => ({
  _id: row.id,
  owner: row.owner_id,
  name: row.name,
  url: row.url,
  platform: row.platform,
  // Never send the site's API key to the browser; expose only its last 4 characters
  apiKeyLast4: row.api_key ? row.api_key.slice(-4) : null,
  status: live.status ?? row.status ?? null,
  uptime: live.uptime ?? null,
  responseTime: live.responseTime ?? null,
  lastChecked: live.lastChecked ?? null,
  monitoringEnabled: Boolean(row.monitoring_enabled),
  settings: { alertThresholds: { responseTime: row.alert_response_ms } },
  analytics: parseJson(row.analytics),
  performance: parseJson(row.performance),
  seo: parseJson(row.seo),
  security: parseJson(row.security),
  backupStatus: parseJson(row.backup_status),
  cacheStatus: parseJson(row.cache_status),
  components: parseJson(row.components) || [],
  integrationVersion: parseJson(row.runtime)?.integration || null,
  componentsAt: row.components_at || null,
  googleAnalytics: {
    connected: Boolean(row.ga_property_id && row.ga_refresh_token),
    propertyId: row.ga_property_id || null,
    propertyName: row.ga_property_name || null,
    connectedAt: row.ga_connected_at || null,
  },
  searchConsole: {
    connected: Boolean(row.sc_site_url && row.sc_refresh_token),
    siteUrl: row.sc_site_url || null,
    permission: row.sc_permission || null,
    connectedAt: row.sc_connected_at || null,
  },
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const serializeNotification = (row) => ({
  _id: row.id,
  websiteId: row.website_id || null,
  websiteName: row.website_name || row.websiteName || null,
  type: row.type,
  title: row.title,
  body: row.body,
  createdAt: row.created_at,
  read: Boolean(row.read_at),
});

export const serializeIncident = (row) => ({
  _id: row.id,
  websiteId: row.website_id,
  startedAt: row.started_at,
  endedAt: row.ended_at || null,
  status: row.status,
  message: row.message,
  cause: row.cause || null,
  component: row.component || null,
  hint: row.hint || null,
  relatedChange: parseJson(row.related_change),
  lastChecked: row.last_checked,
});
