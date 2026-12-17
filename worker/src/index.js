// Web Monitor on Cloudflare Workers.
// - fetch:     /api/* (everything else is served from the website/dashboard build as static assets)
// - scheduled: the monitor, once per minute (cron trigger)
import { badgeData, publicAttestation } from './lib/attestation.js';
import { badgeSvg } from './lib/badge.js';
import { brandLogo } from './lib/branding.js';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import { requireAdmin } from './lib/adminAuth.js';
import { authRateLimit, requireAuth, requirePro } from './lib/auth.js';
import { runMonitoringCycle } from './lib/monitor.js';
import { scanDueSecurity } from './lib/securityScan.js';
import { scanDueAccessibility } from './lib/accessibility.js';
import { scanDueVitals } from './lib/webVitals.js';
import { syncDueClarity } from './lib/clarity.js';
import { refreshRuyaShieldAlerts } from './lib/ruyashield.js';
import { sweepTrials, syncRuyaLabPlans } from './lib/plans.js';
import { scanVulnerabilities } from './lib/vulnerabilities.js';
import { radarFor } from './lib/advisories.js';
import { checkSilentAgents, ingestSnapshot } from './lib/agent.js';
import { ApiError } from './lib/util.js';
import adminRoutes from './routes/admin.js';
import adminAuthRoutes from './routes/adminAuth.js';
import advancedRoutes, { fetchIntegration } from './routes/advanced.js';
import authRoutes from './routes/auth.js';
import { adminNotifications, customerNotifications, pushPull } from './routes/notifications.js';
import billingRoutes, { razorpayWebhook } from './routes/billing.js';
import integrationRoutes from './routes/integrations.js';
import statusRoutes from './routes/status.js';
import websiteRoutes from './routes/websites.js';
import { sharedReport } from './lib/reportShares.js';
import { sendDueReportEmails, unsubscribe } from './lib/reportEmail.js';
import { sendDueAlertEmails, unsubscribeAlerts } from './lib/alertEmail.js';
import { handleCallback as googleAnalyticsCallback } from './lib/googleAnalytics.js';
import { handleCallback as searchConsoleCallback } from './lib/searchConsole.js';

const app = new Hono().basePath('/api');

app.use('*', secureHeaders());
// Same-origin by default; extra origins (e.g. the mobile app) come from ALLOWED_ORIGINS
app.use('*', (c, next) => cors({
  origin: (c.env.ALLOWED_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean),
  allowHeaders: ['Content-Type', 'Authorization'],
  allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
})(c, next));

app.get('/health', (c) => c.json({ status: 'healthy', timestamp: new Date().toISOString() }));
app.route('/status', statusRoutes);
// Google redirects the browser here. The signed state identifies the user; there is no bearer token on a redirect.
app.get('/analytics/google/callback', googleAnalyticsCallback);
app.get('/search-console/google/callback', searchConsoleCallback);

// A client opening a shared site health report link: no sign-in, the token is the permission.
app.get('/shared-report/:token', async (c) => {
  if (c.env.AUTH_LIMITER) {
    const { success } = await c.env.AUTH_LIMITER.limit({ key: `report:${c.req.header('CF-Connecting-IP') || 'unknown'}` });
    if (!success) throw new ApiError(429, 'Too many requests. Please wait a minute and try again.');
  }
  c.header('Cache-Control', 'no-store');
  c.header('X-Robots-Tag', 'noindex');
  return c.json(await sharedReport(c.env, c.req.param('token')));
});

// Public verification of a Security Assessment Attestation (no session).
app.get('/verify/:id', async (c) => {
  if (c.env.AUTH_LIMITER) {
    const { success } = await c.env.AUTH_LIMITER.limit({ key: `verify:${c.req.header('CF-Connecting-IP') || 'unknown'}` });
    if (!success) throw new ApiError(429, 'Too many requests. Please wait a minute and try again.');
  }
  c.header('Cache-Control', 'no-store');
  return c.json(await publicAttestation(c.env, c.req.param('id')));
});

// Agency logo for branded reports and emails (public, cached a day).
app.get('/brand-logo/:key', async (c) => {
  const logo = await brandLogo(c.env, c.req.param('key'));
  if (!logo) return c.body(null, 404);
  return c.body(logo.bytes, 200, { 'Content-Type': logo.type, 'Cache-Control': 'public, max-age=86400' });
});

// Website badge for an attestation (embedded on the customer's site; cached for an hour).
app.get('/badge/:file', async (c) => {
  const id = String(c.req.param('file')).replace(/\.svg$/, '');
  const data = await badgeData(c.env, id);
  c.header('Content-Type', 'image/svg+xml; charset=utf-8');
  c.header('Cache-Control', 'public, max-age=3600');
  if (!data) return c.body('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>', 404);
  return c.body(badgeSvg({ ...data, theme: c.req.query('theme') === 'light' ? 'light' : 'dark' }));
});

// One-click unsubscribe from a report email (GET from the link, POST from mail clients' unsubscribe button).
const reportUnsubscribe = async (c) => {
  const ok = await unsubscribe(c.env, c.req.query('s'), c.req.query('a'), c.req.query('t'));
  if (c.req.method === 'POST') return c.body(null, ok ? 200 : 400);
  return c.html(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Web Monitor</title>
<body style="font-family:Arial,sans-serif;background:#eef1fb;color:#1f2557;display:grid;place-items:center;min-height:100vh;margin:0">
<div style="background:#fff;border-radius:16px;padding:28px;max-width:420px;margin:16px"><h1 style="font-size:20px;margin:0 0 8px">${ok ? 'You are unsubscribed' : 'This link is not valid'}</h1>
<p style="margin:0;color:#4a5079">${ok ? 'You will not receive this site health report any more.' : 'The unsubscribe link is incomplete. Copy the whole link from the email.'}</p></div></body>`, ok ? 200 : 400);
};
const alertUnsubscribe = async (c) => {
  const downtime = c.req.query('k') === 'downtime';
  const ok = await unsubscribeAlerts(c.env, c.req.query('u'), c.req.query('t'), downtime ? 'downtime' : 'security');
  if (c.req.method === 'POST') return c.body(null, ok ? 200 : 400);
  return c.html(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Web Monitor</title>
<body style="font-family:Arial,sans-serif;background:#eef1fb;color:#1f2557;display:grid;place-items:center;min-height:100vh;margin:0">
<div style="background:#fff;border-radius:16px;padding:28px;max-width:420px;margin:16px"><h1 style="font-size:20px;margin:0 0 8px">${ok ? (downtime ? 'Site-down emails are off' : 'Security emails are off') : 'This link is not valid'}</h1>
<p style="margin:0;color:#4a5079">${ok ? `You will not get ${downtime ? 'site-down' : 'critical security'} alerts by email any more. Alerts still appear in the app and as push notifications; turn emails back on in Alert settings.` : 'The link is incomplete. Copy the whole link from the email.'}</p></div></body>`, ok ? 200 : 400);
};
app.get('/alert-email/unsubscribe', alertUnsubscribe);
app.post('/alert-email/unsubscribe', alertUnsubscribe);
app.get('/report-email/unsubscribe', reportUnsubscribe);
app.post('/report-email/unsubscribe', reportUnsubscribe);

app.use('/auth/*', authRateLimit);
app.route('/auth', authRoutes);

app.use('/websites', requireAuth);
app.use('/websites/*', requireAuth);
app.route('/websites', websiteRoutes);

// Advanced view is the paid Pro tier
// Release Radar (Pro): every live advisory with the state of each of the customer's sites.
app.get('/radar', requireAuth, requirePro, async (c) => c.json({ advisories: await radarFor(c.env, c.get('user').id) }));
app.use('/advanced/*', requireAuth, requirePro);
app.route('/advanced', advancedRoutes);

// Razorpay posts here with its own signature. There is no customer session on that call.
app.post('/billing/razorpay', razorpayWebhook);
// Server agent snapshots (token in the Authorization header; no session). One-way: nothing is ever sent back but a status.
app.post('/agent/ingest', async (c) => c.json(await ingestSnapshot(c.env, c.req.raw)));
app.use('/billing/*', requireAuth);
app.route('/billing', billingRoutes);

app.use('/integrations/*', requireAuth);
app.route('/integrations', integrationRoutes);

app.use('/notifications', requireAuth);
app.use('/notifications/*', requireAuth);
app.route('/notifications', customerNotifications);
// Browser service workers fetch alert text here after a Web Push wake-up (pull_key, no sign-in token)
app.route('/push', pushPull);

// Super admin (/ruyashield): own accounts, password + authenticator code, 8-hour sessions
app.use('/admin-auth/*', authRateLimit);
app.route('/admin-auth', adminAuthRoutes);
app.use('/admin/*', requireAdmin);
app.route('/admin/notifications', adminNotifications);
app.route('/admin', adminRoutes);

app.notFound((c) => c.json({ error: 'Route not found' }, 404));

app.onError((error, c) => {
  if (error instanceof ApiError) {
    return c.json({ error: error.message, ...error.extra }, error.status);
  }
  console.error('Unhandled API error:', error);
  return c.json({ error: 'Internal server error' }, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(controller, env, ctx) {
    // Hourly at :15, alone in that run so it has the run's whole request budget: known vulnerabilities (Pro).
    // (The free plan allows 5 cron triggers per account, so it shares the 15-minute trigger; the other
    // 15-minute jobs run at :00, :30 and :45.)
    if (controller.cron === '*/15 * * * *' && new Date(controller.scheduledTime).getUTCMinutes() === 15) {
      ctx.waitUntil(scanVulnerabilities(env, fetchIntegration, new Date(controller.scheduledTime)).then(
        (summary) => console.log('Vulnerabilities', summary),
        (error) => console.error('Vulnerabilities failed:', error),
      ));
      return;
    }
    // PageSpeed is its own run so it does not use the health-check request budget.
    if (controller.cron === '*/15 * * * *') {
      // Security alert emails first (they are urgent), then monthly reports with what is left of 5 sends per run.
      ctx.waitUntil((async () => {
        const at = new Date(controller.scheduledTime);
        const alertsSent = await sendDueAlertEmails(env, at).catch((error) => ({ error: error.message, sent: 0 }));
        console.log('Security alert emails', alertsSent);
        console.log('Report emails', await sendDueReportEmails(env, at, 5 - (alertsSent.sent || 0)).catch((error) => ({ error: error.message })));
      })());
      ctx.waitUntil((async () => {
        const at = new Date(controller.scheduledTime);
        // Ruya Lab Pro first, so an account that just got it is not reminded that its trial is ending.
        console.log('Ruya Lab plans', await syncRuyaLabPlans(env, at).catch((error) => ({ error: error.message })));
        console.log('Trials', await sweepTrials(env, at).catch((error) => ({ error: error.message })));
        console.log('Agents', await checkSilentAgents(env, at).catch((error) => ({ error: error.message })));
        console.log('Clarity', await syncDueClarity(env, at).catch((error) => ({ error: error.message })));
      })());
      ctx.waitUntil(refreshRuyaShieldAlerts(env).then(
        (summary) => console.log('RuyaShield alerts', summary),
        (error) => console.error('RuyaShield alerts failed:', error),
      ));
      ctx.waitUntil((async () => {
        const security = await scanDueSecurity(env).catch((error) => {
          console.error('Security scan failed:', error);
          return { skipped: 'error' };
        });
        console.log('Security scan', security);
        if (security.skipped === 'none-due') {
          const vitals = await scanDueVitals(env).catch((error) => {
            console.error('Vitals scan failed:', error);
            return { skipped: 'error' };
          });
          console.log('Vitals scan', vitals);
          if (vitals.skipped === 'none-due') {
            console.log('Accessibility scan', await scanDueAccessibility(env).catch((error) => ({ error: error.message })));
          }
        }
      })());
      return;
    }
    ctx.waitUntil(runMonitoringCycle(env, controller.scheduledTime).then(
      (summary) => console.log('Monitoring cycle', summary),
      (error) => console.error('Monitoring cycle failed:', error),
    ));
  },
};
