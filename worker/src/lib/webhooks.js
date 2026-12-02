// Alerts to Slack (incoming webhook) and to a customer's own HTTPS endpoint (JSON, HMAC-SHA256 signed).
// Runs after push in the minute cycle with its own small request budget: one Slack post and one webhook post per
// customer per run, each carrying every waiting alert. Alerts older than an hour are not sent late.
import { notifyPrefs, wantsPush } from './alerts.js';
import { ApiError, nowIso, placeholders } from './util.js';

const MAX_AGE_MS = 60 * 60 * 1000;
const APP = 'https://webmonitor.ruyalab.com';

export const isSlackUrl = (u) => /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{10,200}$/.test(String(u || ''));
export function isWebhookUrl(u) {
  try { const x = new URL(String(u)); return x.protocol === 'https:' && !/^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(x.hostname) && String(u).length <= 500; } catch { return false; }
}

async function hmacHex(secret, body) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Slack message for a list of alerts. Pure. */
export function slackPayload(alerts) {
  const lines = alerts.slice(0, 10).map((a) => `*${a.title}*${a.body ? `\n${a.body}` : ''}`);
  if (alerts.length > 10) lines.push(`…and ${alerts.length - 10} more in Web Monitor.`);
  return { text: alerts.length === 1 ? alerts[0].title : `${alerts.length} Web Monitor alerts`, blocks: [
    { type: 'section', text: { type: 'mrkdwn', text: lines.join('\n\n').slice(0, 2900) } },
    { type: 'context', elements: [{ type: 'mrkdwn', text: `<${APP}/app|Open Web Monitor>` }] },
  ] };
}

export async function postWebhook(url, secret, alerts) {
  const body = JSON.stringify({ source: 'webmonitor', sentAt: nowIso(), alerts: alerts.map((a) => ({ id: a.id, type: a.type, title: a.title, body: a.body, websiteId: a.website_id, createdAt: a.created_at })) });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = await hmacHex(secret, `${ts}.${body}`);
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'WebMonitor-Webhook/1', 'X-WebMonitor-Timestamp': ts, 'X-WebMonitor-Signature': `sha256=${sig}` }, body, signal: AbortSignal.timeout(8000) });
}
const postSlack = (url, alerts) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(slackPayload(alerts)), signal: AbortSignal.timeout(8000) });

export async function deliverWebhooks(env, maxRequests = 3, at = new Date()) {
  const since = new Date(at.getTime() - MAX_AGE_MS).toISOString();
  const { results } = await env.DB.prepare(`SELECT n.*, u.slack_webhook_url, u.webhook_url, u.webhook_secret, u.notify_prefs FROM notifications n
    JOIN users u ON u.id = n.user_id
    WHERE n.hooked_at IS NULL AND n.created_at >= ? AND (u.slack_webhook_url IS NOT NULL OR u.webhook_url IS NOT NULL)
    ORDER BY n.created_at LIMIT 100`).bind(since).all();
  if (!results.length) return { hooked: 0 };
  const byUser = new Map();
  for (const n of results) { if (!byUser.has(n.user_id)) byUser.set(n.user_id, []); byUser.get(n.user_id).push(n); }
  let requests = 0; const done = [];
  for (const list of byUser.values()) {
    const u = list[0];
    const wanted = list.filter((n) => wantsPush(notifyPrefs(u), n.type));
    const need = (u.slack_webhook_url ? 1 : 0) + (u.webhook_url ? 1 : 0);
    if (requests + need > maxRequests) break;
    if (wanted.length) {
      if (u.slack_webhook_url) { requests++; await postSlack(u.slack_webhook_url, wanted).catch((e) => console.error('slack failed', u.user_id, e.message)); }
      if (u.webhook_url && u.webhook_secret) { requests++; await postWebhook(u.webhook_url, u.webhook_secret, wanted).catch((e) => console.error('webhook failed', u.user_id, e.message)); }
    }
    done.push(...list.map((n) => n.id));
  }
  if (done.length) await env.DB.prepare(`UPDATE notifications SET hooked_at = ? WHERE id IN (${placeholders(done.length)})`).bind(nowIso(), ...done).run();
  return { hooked: done.length, hookRequests: requests };
}

// ---------- settings ----------

export function integrationView(user) {
  return { slack: Boolean(user.slack_webhook_url), webhookUrl: user.webhook_url || null };
}

export async function saveIntegrations(env, user, body) {
  const sets = []; const args = []; let secret = null;
  if ('slackWebhookUrl' in body) {
    const v = body.slackWebhookUrl ? String(body.slackWebhookUrl).trim() : null;
    if (v && !isSlackUrl(v)) throw new ApiError(400, 'Paste a Slack incoming-webhook URL (https://hooks.slack.com/services/…).');
    sets.push('slack_webhook_url = ?'); args.push(v);
  }
  if ('webhookUrl' in body) {
    const v = body.webhookUrl ? String(body.webhookUrl).trim() : null;
    if (v && !isWebhookUrl(v)) throw new ApiError(400, 'The webhook must be a public https:// URL.');
    sets.push('webhook_url = ?'); args.push(v);
    if (v && v !== user.webhook_url) { secret = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join(''); sets.push('webhook_secret = ?'); args.push(secret); }
    if (!v) { sets.push('webhook_secret = NULL'); }
  }
  if (sets.length) await env.DB.prepare(`UPDATE users SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).bind(...args, nowIso(), user.id).run();
  const row = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
  return { ...integrationView(row), ...(secret ? { webhookSecret: secret } : {}) };
}

export async function testIntegrations(env, user) {
  const row = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
  const sample = [{ id: 'test', type: 'test', title: 'Test alert from Web Monitor', body: 'Your alerts will arrive here.', website_id: null, created_at: nowIso() }];
  const out = {};
  if (row.slack_webhook_url) out.slack = (await postSlack(row.slack_webhook_url, sample).catch(() => null))?.ok ?? false;
  if (row.webhook_url && row.webhook_secret) out.webhook = (await postWebhook(row.webhook_url, row.webhook_secret, sample).catch(() => null))?.status ?? null;
  return out;
}
