// Agency branding (Pro): the agency's name, website and logo on client reports, report emails and attestations.
// "Powered by Web Monitor" stays on every branded page; branding never replaces who issued an attestation.
import { sha256Hex } from './adminAuth.js';
import { isPro } from './auth.js';
import { ApiError, nowIso } from './util.js';

const MAX_LOGO_CHARS = 200000;
const APP = (env) => String(env.APP_URL || 'https://webmonitor.ruyalab.com').replace(/\/+$/, '');

export function brandView(env, row) {
  if (!row || !isPro(row) || (!row.brand_name && !row.brand_logo_key)) return null;
  return { name: row.brand_name || null, website: row.brand_website || null, logoUrl: row.brand_logo_key ? `${APP(env)}/api/brand-logo/${row.brand_logo_key}` : null };
}

export async function brandFor(env, userId) {
  return brandView(env, await env.DB.prepare('SELECT plan, role, brand_name, brand_website, brand_logo_key FROM users WHERE id = ?').bind(userId).first());
}

export async function saveBranding(env, user, body = {}) {
  if (!isPro(user)) throw new ApiError(402, 'Branding is part of Pro.');
  const name = body.name == null ? null : String(body.name).trim().slice(0, 60) || null;
  let website = body.website == null ? null : String(body.website).trim() || null;
  if (website) {
    if (!/^https?:\/\//i.test(website)) website = `https://${website}`;
    try { new URL(website); } catch { throw new ApiError(400, 'Enter a valid website address.'); }
    website = website.slice(0, 200);
  }
  let logo = user.brand_logo; let key = user.brand_logo_key;
  if ('logo' in body) {
    logo = body.logo ? String(body.logo) : null;
    if (logo && (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo) || logo.length > MAX_LOGO_CHARS)) throw new ApiError(400, 'The logo must be a PNG, JPEG or WebP image under 150 KB.');
    key = logo ? (await sha256Hex(logo)).slice(0, 24) : null;
  }
  await env.DB.prepare('UPDATE users SET brand_name = ?, brand_website = ?, brand_logo = ?, brand_logo_key = ?, updated_at = ? WHERE id = ?')
    .bind(name, website, logo, key, nowIso(), user.id).run();
  return brandView(env, { ...user, brand_name: name, brand_website: website, brand_logo_key: key }) || { name: null, website: null, logoUrl: null };
}

/** The logo image for /brand-logo/<key>, or null. */
export async function brandLogo(env, key) {
  if (!/^[a-f0-9]{24}$/.test(String(key || ''))) return null;
  const row = await env.DB.prepare('SELECT brand_logo FROM users WHERE brand_logo_key = ?').bind(key).first();
  const m = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(row?.brand_logo || '');
  if (!m) return null;
  return { type: m[1], bytes: Uint8Array.from(atob(m[2]), (ch) => ch.charCodeAt(0)) };
}
