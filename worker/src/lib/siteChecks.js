// Public health checks added to the weekly security check: domain expiry (RDAP), mixed content on the HTTPS home
// page and broken internal links. Read-only, a handful of requests per site per week.

const TWO_LEVEL = new Set(['co.uk', 'org.uk', 'me.uk', 'ac.uk', 'co.in', 'org.in', 'net.in', 'firm.in', 'gen.in', 'ind.in', 'ac.in', 'edu.in', 'gov.in',
  'com.au', 'net.au', 'org.au', 'co.nz', 'com.br', 'co.jp', 'com.sg', 'com.my', 'co.za', 'com.mx', 'com.tr', 'co.id', 'com.ph']);

/** The registrable domain of a host (example.co.in for shop.example.co.in). Pure. */
export function registrableDomain(host) {
  const labels = String(host || '').toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  return labels.slice(TWO_LEVEL.has(labels.slice(-2).join('.')) ? -3 : -2).join('.');
}

/** Expiry date from an RDAP domain response. Pure. */
export function rdapExpiry(data) {
  const e = (data?.events || []).find((x) => /expiration/i.test(x.eventAction || ''));
  return e?.eventDate ? new Date(e.eventDate).toISOString() : null;
}

const UA = 'WebMonitor (+https://webmonitor.ruyalab.com)';

/** The registry's RDAP base for a domain's TLD, from IANA's bootstrap file (passed in, cached by the caller). Pure. */
export function rdapBase(bootstrap, domain) {
  const tld = domain.split('.').pop();
  return (bootstrap?.services || []).find(([tlds]) => tlds.includes(tld))?.[1]?.[0] || null;
}

export async function domainExpiry(host, bootstrap, now = new Date()) {
  const domain = registrableDomain(host);
  const base = rdapBase(bootstrap, domain) || 'https://rdap.org/';
  const res = await fetch(`${base.replace(/\/?$/, '/')}domain/${encodeURIComponent(domain)}`, { headers: { Accept: 'application/rdap+json', 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(10000) });
  if (!res.ok) return { domain, expiresAt: null, daysLeft: null, message: `The registry did not answer (HTTP ${res.status}).` };
  const expiresAt = rdapExpiry(await res.json());
  return { domain, expiresAt, daysLeft: expiresAt ? Math.floor((Date.parse(expiresAt) - now.getTime()) / 86400e3) : null, message: expiresAt ? null : 'The registry does not publish an expiry date for this domain.' };
}

/** HTTP resources an HTTPS page loads (images, scripts, frames, stylesheets, media). Pure. */
export function mixedContent(html) {
  const found = new Set();
  const re = /<(script|img|iframe|source|video|audio|embed|link)\b([^>]*)>/gi;
  for (const m of String(html).matchAll(re)) {
    if (m[1].toLowerCase() === 'link' && !/rel\s*=\s*["']?[^"'>]*stylesheet/i.test(m[2])) continue;
    const src = /\b(?:src|href)\s*=\s*["'](http:\/\/[^"']+)["']/i.exec(m[2]);
    if (src) found.add(src[1].slice(0, 200));
  }
  return [...found];
}

/** Same-host links on a page, without fragments, at most `limit`. Pure. */
export function internalLinks(html, pageUrl, limit = 8) {
  const out = new Set();
  for (const m of String(html).matchAll(/<a\s[^>]*href\s*=\s*["']([^"'#]+)["']/gi)) {
    try {
      const u = new URL(m[1].replace(/&amp;/g, '&'), pageUrl);
      if (u.hostname !== pageUrl.hostname || !/^https?:$/.test(u.protocol) || /logout|wp-admin|wp-login|\.(?:pdf|zip|jpe?g|png|gif|webp|mp4)$/i.test(u.pathname)) continue;
      u.hash = '';
      if (u.href !== pageUrl.href) out.add(u.href);
    } catch { /* not a URL */ }
    if (out.size >= limit) break;
  }
  return [...out];
}

export async function brokenLinks(urls) {
  const results = await Promise.all(urls.map(async (url) => {
    try {
      let r = await fetch(url, { method: 'HEAD', redirect: 'follow', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
      if (r.status === 405 || r.status === 501) { r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) }); await r.body?.cancel(); }
      return { url, status: r.status };
    } catch (error) {
      return { url, status: null, error: error.name === 'TimeoutError' ? 'timeout' : 'unreachable' };
    }
  }));
  return { checked: urls.length, broken: results.filter((r) => r.status === 404 || r.status === 410 || (r.status != null && r.status >= 500) || r.status == null) };
}
