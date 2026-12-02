import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { deleteCustomerStatements } from '../lib/accounts.js';
import { notifyAdmins } from '../lib/alerts.js';
import { assertActive, checkPassword, hashPassword, needsRehash, requireAuth, signToken } from '../lib/auth.js';
import { serializeUser } from '../lib/serialize.js';
import { brandView, saveBranding } from '../lib/branding.js';
import { newAccountPlan, ruyaLabPlanStatements } from '../lib/plans.js';
import { finishLogin, ruyaLabConfigured, startLogin } from '../lib/ruyalab.js';
import { ApiError, newId, nowIso } from '../lib/util.js';

const auth = new Hono();

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;
const GOOGLE_JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

const announceSignup = (c, user) => notifyAdmins(c.env.DB, {
  type: 'signup', title: 'New sign-up', body: `${user.name ? `${user.name} · ` : ''}${user.email}`,
}).catch(() => {});

// Shared post-sign-in steps: last login time, new token. Customer sign-in never grants admin access;
// super admins have their own accounts (see routes/adminAuth.js).
async function finishSignIn(c, user) {
  assertActive(user);
  const now = nowIso();
  await c.env.DB.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?')
    .bind(now, now, user.id).run();
  const fresh = { ...user, last_login_at: now, updated_at: now };
  return { token: await signToken(c.env, user.id), user: serializeUser(fresh) };
}

auth.post('/register', async (c) => {
  const { email, password, name } = await c.req.json().catch(() => ({}));
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!EMAIL_PATTERN.test(normalizedEmail)) throw new ApiError(400, 'Enter a valid email address');
  if (!password || String(password).length < MIN_PASSWORD_LENGTH) {
    throw new ApiError(400, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(normalizedEmail).first();
  if (existing) throw new ApiError(409, 'An account with this email already exists. Sign in instead.');

  const now = nowIso();
  const user = {
    id: newId(), email: normalizedEmail, name: String(name || '').trim(), avatar_url: null,
    password_hash: await hashPassword(String(password)), google_id: null, role: 'user', ...newAccountPlan(),
    upgrade_requested_at: null, last_login_at: null, created_at: now, updated_at: now,
  };
  await c.env.DB.prepare(`INSERT INTO users (id, email, name, password_hash, plan, plan_source, trial_ends_at, role, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(user.id, user.email, user.name, user.password_hash, user.plan, user.plan_source, user.trial_ends_at, user.role, now, now).run();
  const result = await finishSignIn(c, user);
  await announceSignup(c, user);
  return c.json(result, 201);
});

auth.post('/login', async (c) => {
  const { email, password } = await c.req.json().catch(() => ({}));
  const user = await c.env.DB.prepare('SELECT * FROM users WHERE email = ?')
    .bind(String(email || '').trim().toLowerCase()).first();
  // Same message for unknown email and wrong password, so accounts can't be probed
  if (!user || !(await checkPassword(String(password || ''), user.password_hash))) {
    throw new ApiError(401, 'Incorrect email or password');
  }
  if (needsRehash(user.password_hash)) {
    await c.env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
      .bind(await hashPassword(String(password)), user.id).run();
  }
  return c.json(await finishSignIn(c, user));
});

auth.post('/google', async (c) => {
  const clientIds = (c.env.GOOGLE_CLIENT_ID || '').split(',').map((id) => id.trim()).filter(Boolean);
  if (clientIds.length === 0) throw new ApiError(503, 'Google sign-in is not configured');
  const { credential } = await c.req.json().catch(() => ({}));

  let payload;
  try {
    ({ payload } = await jwtVerify(String(credential || ''), GOOGLE_JWKS, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: clientIds,
    }));
  } catch {
    throw new ApiError(401, 'Google sign-in failed, please try again');
  }
  if (!payload.email || !payload.email_verified) throw new ApiError(401, 'Your Google account email is not verified');

  const email = payload.email.toLowerCase();
  const now = nowIso();
  let user = await c.env.DB.prepare('SELECT * FROM users WHERE google_id = ? OR email = ?').bind(payload.sub, email).first();
  const isNew = !user;
  if (!user) {
    user = {
      id: newId(), email, name: payload.name || '', avatar_url: payload.picture || null, password_hash: null,
      google_id: payload.sub, role: 'user', ...newAccountPlan(), upgrade_requested_at: null, last_login_at: null,
      created_at: now, updated_at: now,
    };
    await c.env.DB.prepare(`INSERT INTO users (id, email, name, avatar_url, google_id, plan, plan_source, trial_ends_at, role, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(user.id, email, user.name, user.avatar_url, user.google_id, user.plan, user.plan_source, user.trial_ends_at, 'user', now, now).run();
  } else {
    user = { ...user, google_id: payload.sub, avatar_url: payload.picture || user.avatar_url, name: user.name || payload.name || '' };
    await c.env.DB.prepare('UPDATE users SET google_id = ?, avatar_url = ?, name = ? WHERE id = ?')
      .bind(user.google_id, user.avatar_url, user.name, user.id).run();
  }
  const result = await finishSignIn(c, user);
  if (isNew) await announceSignup(c, user);
  return c.json(result);
});

// ---------- Continue with Ruya Lab (one account across Ruya Lab products) ----------

const RL_COOKIE = 'wm_rl';
const appOrigin = (c) => c.env.APP_URL || new URL(c.req.url).origin;

auth.get('/ruyalab/start', async (c) => {
  if (!ruyaLabConfigured(c.env)) return c.redirect('/login?rl_error=unavailable', 302);
  const { url, cookie } = await startLogin(c.env, appOrigin(c), c.req.query('screen'));
  setCookie(c, RL_COOKIE, cookie, { httpOnly: true, secure: appOrigin(c).startsWith('https://'), sameSite: 'Lax', path: '/api/auth/ruyalab', maxAge: 600 });
  return c.redirect(url, 302);
});

auth.get('/ruyalab/callback', async (c) => {
  const q = c.req.query();
  const cookie = getCookie(c, RL_COOKIE);
  deleteCookie(c, RL_COOKIE, { path: '/api/auth/ruyalab' });
  const fail = (why) => c.redirect(`/login?rl_error=${encodeURIComponent(why)}`, 302);
  if (q.error) return fail(q.error === 'access_denied' ? 'cancelled' : 'failed');
  if (!ruyaLabConfigured(c.env)) return fail('unavailable');
  let id;
  try { id = await finishLogin(c.env, appOrigin(c), q, cookie); } catch (e) {
    console.error('ruyalab.callback', e?.message);
    return fail(e?.message === 'expired' ? 'expired' : 'failed');
  }
  if (!id.email || !id.emailVerified) return fail('unverified');

  // Linked already, or the same verified email: one person, one account.
  let user = await c.env.DB.prepare('SELECT * FROM users WHERE ruyalab_sub = ?').bind(id.sub).first()
    || await c.env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(id.email).first();
  const isNew = !user;
  const now = nowIso();
  if (user) {
    if (user.ruyalab_sub && user.ruyalab_sub !== id.sub) return fail('linked_elsewhere');
    await c.env.DB.prepare('UPDATE users SET ruyalab_sub = ?, name = CASE WHEN name = \'\' THEN ? ELSE name END, avatar_url = COALESCE(avatar_url, ?) WHERE id = ?')
      .bind(id.sub, id.name, id.picture, user.id).run();
    user = { ...user, ruyalab_sub: id.sub, name: user.name || id.name, avatar_url: user.avatar_url || id.picture };
  } else {
    user = { id: newId(), email: id.email, name: id.name, avatar_url: id.picture, password_hash: null, google_id: null, role: 'user', ...newAccountPlan(),
      upgrade_requested_at: null, last_login_at: null, created_at: now, updated_at: now, ruyalab_sub: id.sub };
    await c.env.DB.prepare(`INSERT INTO users (id, email, name, avatar_url, plan, plan_source, trial_ends_at, role, ruyalab_sub, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'user', ?, ?, ?)`).bind(user.id, user.email, user.name, user.avatar_url, user.plan, user.plan_source, user.trial_ends_at, id.sub, now, now).run();
  }
  // Ruya Lab Pro (the ruyalab_plan claim) applies right away; the 15-minute sync catches later changes.
  if (id.plan && user.role !== 'admin') {
    const statements = ruyaLabPlanStatements(c.env.DB, user, id.plan);
    if (statements.length) {
      await c.env.DB.batch(statements);
      user = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
    }
  }
  let result;
  try { result = await finishSignIn(c, user); } catch { return fail('suspended'); }
  if (isNew) await announceSignup(c, user);
  // The token travels in the fragment: never sent to a server or written to logs; the app stores it and clears it.
  return c.redirect(`/app#rl_token=${encodeURIComponent(result.token)}`, 302);
});

auth.get('/me', requireAuth, (c) => c.json({ user: serializeUser(c.get('user')) }));
auth.get('/branding', requireAuth, (c) => c.json(brandView(c.env, c.get('user')) || { name: null, website: null, logoUrl: null }));
auth.put('/branding', requireAuth, async (c) => c.json(await saveBranding(c.env, c.get('user'), await c.req.json().catch(() => ({})))));

// Creates the account's public status link the first time it is asked for.
auth.get('/status-page', requireAuth, async (c) => {
  const user = c.get('user');
  let slug = user.status_slug;
  if (!slug) {
    slug = newId();
    await c.env.DB.prepare('UPDATE users SET status_slug = ?, updated_at = ? WHERE id = ?').bind(slug, nowIso(), user.id).run();
  }
  const origin = new URL(c.req.url).origin;
  return c.json({ slug, url: `${origin}/status/${slug}` });
});

// Manual Pro for now: the customer asks, an admin switches the plan
auth.post('/upgrade-request', requireAuth, async (c) => {
  const user = c.get('user');
  // A trial counts as Free here: asking now keeps Pro after the trial ends.
  const isPro = (user.plan === 'pro' && user.plan_source !== 'trial') || user.role === 'admin';
  if (!isPro && !user.upgrade_requested_at) {
    const now = nowIso();
    await c.env.DB.prepare('UPDATE users SET upgrade_requested_at = ?, updated_at = ? WHERE id = ?').bind(now, now, user.id).run();
    await notifyAdmins(c.env.DB, {
      type: 'pro_request', title: 'New Pro request', body: `${user.name || user.email} asked for the Pro plan.`,
    }).catch(() => {});
    return c.json({ user: serializeUser({ ...user, upgrade_requested_at: now, updated_at: now }) });
  }
  return c.json({ user: serializeUser(user) });
});

// Self-service deletion. Tokens stop working once the row is gone, because requireAuth loads the user.
auth.delete('/account', requireAuth, async (c) => {
  const user = c.get('user');
  await c.env.DB.batch(deleteCustomerStatements(c.env.DB, user.id));
  await notifyAdmins(c.env.DB, {
    type: 'account_deleted', title: 'Account deleted', body: `${user.email} deleted their account.`,
  }).catch(() => {});
  return c.json({ message: 'Account deleted' });
});

export default auth;
