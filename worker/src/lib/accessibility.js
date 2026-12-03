// Accessibility (WCAG 2.1 AA) scan from the served HTML (Pro). It covers what markup alone can show; colour
// contrast, focus visibility, keyboard use and reflow need a real browser and are reported as "not checked",
// never as passed. Home page plus up to four internal pages, weekly, with history for trends and regression alerts.
import { notificationStatement } from './alerts.js';
import { internalLinks } from './siteChecks.js';
import { GIGW_MANUAL, gigwChecks } from './gigw.js';
import { renderedA11y } from './ruyashield.js';
import { ApiError, parseJson } from './util.js';

const UA = 'WebMonitor-Accessibility (+https://webmonitor.ruyalab.com)';
const WEEK_MS = 7 * 24 * 3600e3;
const PAGE_BYTES = 400000;
const HISTORY = 26;

// rule → WCAG criterion, impact and fix advice
export const RULES = {
  'img-alt': { wcag: '1.1.1', name: 'Non-text Content', level: 'A', impact: 'critical', title: 'Images without alt text', fix: 'Add alt="…" describing the image, or alt="" if it is decorative.' },
  'input-image-alt': { wcag: '1.1.1', name: 'Non-text Content', level: 'A', impact: 'critical', title: 'Image buttons without alt text', fix: 'Add alt text to <input type="image"> saying what the button does.' },
  'link-name': { wcag: '2.4.4', name: 'Link Purpose (In Context)', level: 'A', impact: 'critical', title: 'Empty links', fix: 'Give every link visible text, or an aria-label (for icon links), or alt text on its image.' },
  'link-text': { wcag: '2.4.4', name: 'Link Purpose (In Context)', level: 'A', impact: 'moderate', title: 'Unclear link text ("click here", "read more")', fix: 'Say where the link goes ("Read the pricing guide"), or add an aria-label with the full purpose.' },
  'button-name': { wcag: '4.1.2', name: 'Name, Role, Value', level: 'A', impact: 'critical', title: 'Buttons without an accessible name', fix: 'Put text in the button, or add aria-label (for icon buttons).' },
  label: { wcag: '1.3.1', name: 'Info and Relationships', level: 'A', impact: 'critical', title: 'Form fields without labels', fix: 'Connect a <label for="id"> to each field (a placeholder is not a label), or add aria-label.' },
  'frame-title': { wcag: '4.1.2', name: 'Name, Role, Value', level: 'A', impact: 'serious', title: 'Frames without a title', fix: 'Add title="…" to each <iframe> describing its content (e.g. "Location map").' },
  'html-lang': { wcag: '3.1.1', name: 'Language of Page', level: 'A', impact: 'serious', title: 'Missing or invalid page language', fix: 'Set <html lang="en"> (or the page\'s language code).' },
  'page-title': { wcag: '2.4.2', name: 'Page Titled', level: 'A', impact: 'serious', title: 'Missing page title', fix: 'Give every page a descriptive <title>.' },
  'heading-order': { wcag: '1.3.1', name: 'Info and Relationships', level: 'A', impact: 'moderate', title: 'Skipped heading levels', fix: 'Use headings in order (h1 → h2 → h3) without skipping levels; style them with CSS instead.' },
  'page-has-h1': { wcag: '1.3.1', name: 'Info and Relationships', level: 'A', impact: 'moderate', title: 'No main heading (h1)', fix: 'Add one <h1> describing the page.' },
  'meta-viewport': { wcag: '1.4.4', name: 'Resize Text', level: 'AA', impact: 'critical', title: 'Zoom is blocked on mobile', fix: 'Remove user-scalable=no and any maximum-scale below 2 from the viewport meta tag.' },
  'duplicate-id': { wcag: '4.1.2', name: 'Name, Role, Value', level: 'A', impact: 'moderate', title: 'Duplicate IDs used by labels or ARIA', fix: 'Make ids unique: a label for= or aria-labelledby/aria-describedby pointing at a duplicated id names the wrong element.' },
  'autocomplete': { wcag: '1.3.5', name: 'Identify Input Purpose', level: 'AA', impact: 'moderate', title: 'Personal-data fields without autocomplete', fix: 'Add autocomplete="name", "email", "tel" etc. to fields that ask for the user\'s own details.' },
  'autoplay-media': { wcag: '1.4.2', name: 'Audio Control', level: 'A', impact: 'serious', title: 'Media that plays automatically', fix: 'Do not autoplay audio or video with sound; if it must, add mute and pause controls and keep it under 3 seconds.' },
  'blink-marquee': { wcag: '2.2.2', name: 'Pause, Stop, Hide', level: 'A', impact: 'serious', title: 'Blinking or scrolling text (marquee)', fix: 'Replace <marquee>/<blink> with static text, or give moving content a pause button.' },
  'color-contrast': { wcag: '1.4.3', name: 'Contrast (Minimum)', level: 'AA', impact: 'serious', title: 'Text with too little contrast', fix: 'Darken the text or lighten the background until the contrast is at least 4.5:1 (3:1 for large text); check with the colours shown.' },
  reflow: { wcag: '1.4.10', name: 'Reflow', level: 'AA', impact: 'serious', title: 'Page scrolls sideways on a narrow screen', fix: 'At 320 px wide the page must fit without horizontal scrolling: remove fixed widths, let tables and images shrink or scroll inside their own box.' },
  'focus-visible': { wcag: '2.4.7', name: 'Focus Visible', level: 'AA', impact: 'serious', title: 'No visible focus when using the keyboard', fix: 'Do not remove the focus outline (outline: none); give links and buttons a clear :focus-visible style.' },
  'keyboard-trap': { wcag: '2.1.2', name: 'No Keyboard Trap', level: 'A', impact: 'critical', title: 'Keyboard focus gets stuck', fix: 'Make sure Tab can always move on (e.g. out of embedded widgets, menus and modals) and that Escape closes overlays.' },
  bypass: { wcag: '2.4.1', name: 'Bypass Blocks', level: 'A', impact: 'moderate', title: 'No way to skip to the main content', fix: 'Add a <main> landmark and a "Skip to content" link as the first link on the page.' },
};
export const NOT_CHECKED = [
  { wcag: '1.4.3', name: 'Contrast (Minimum)', level: 'AA' }, { wcag: '2.4.7', name: 'Focus Visible', level: 'AA' },
  { wcag: '2.1.1', name: 'Keyboard', level: 'A' }, { wcag: '1.4.10', name: 'Reflow', level: 'AA' },
];
const IMPACT_POINTS = { critical: 8, serious: 5, moderate: 3 };
const GENERIC_LINK = /^(click here|here|read more|more|learn more|link|this|go|continue|details|more info|view more)$/i;

const strip = (html) => String(html).replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, '');
const attr = (tag, name) => { const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag); return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null; };
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ').trim();
const snippet = (s) => s.replace(/\s+/g, ' ').slice(0, 120);
const hidden = (tag) => /aria-hidden\s*=\s*["']?true/i.test(tag) || /\brole\s*=\s*["']?(presentation|none)/i.test(tag);
const named = (tag) => Boolean((attr(tag, 'aria-label') || '').trim() || attr(tag, 'aria-labelledby') || (attr(tag, 'title') || '').trim());
const innerName = (inner) => Boolean(text(inner) || /<img\b[^>]*\balt\s*=\s*["'][^"']+["']/i.test(inner) || /<svg\b[\s\S]*?<title>[^<]+<\/title>/i.test(inner) || /aria-label\s*=\s*["'][^"']+/i.test(inner));

/** Accessibility issues in one page's HTML: [{rule, count, examples}]. Pure. */
export function auditHtml(raw) {
  const html = strip(raw);
  const found = new Map();
  const hit = (rule, example) => { const f = found.get(rule) || { rule, count: 0, examples: [] }; f.count++; if (f.examples.length < 3 && example) f.examples.push(snippet(example)); found.set(rule, f); };

  const htmlTag = /<html\b[^>]*>/i.exec(html)?.[0] || '';
  if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test((attr(htmlTag, 'lang') || '').trim())) hit('html-lang', htmlTag || '<html>');
  if (!text(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(raw)?.[1] || '')) hit('page-title', '<title> missing or empty');
  const vp = /<meta\b[^>]*name\s*=\s*["']?viewport[^>]*>/i.exec(html)?.[0] || '';
  const content = (attr(vp, 'content') || '').toLowerCase();
  const maxScale = /maximum-scale\s*=\s*([\d.]+)/.exec(content);
  if (/user-scalable\s*=\s*(no|0)/.test(content) || (maxScale && Number(maxScale[1]) < 2)) hit('meta-viewport', vp);

  for (const m of html.matchAll(/<img\b[^>]*>/gi)) if (attr(m[0], 'alt') === null && !hidden(m[0])) hit('img-alt', m[0]);
  for (const m of html.matchAll(/<input\b[^>]*type\s*=\s*["']?image[^>]*>/gi)) if (!(attr(m[0], 'alt') || '').trim() && !named(m[0])) hit('input-image-alt', m[0]);
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    if (attr(m[0], 'href') === null || hidden(m[1])) continue;
    if (!named(m[1]) && !innerName(m[2])) hit('link-name', m[0]);
    else if (!named(m[1]) && GENERIC_LINK.test(text(m[2]))) hit('link-text', m[0]);
  }
  for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) if (!hidden(m[1]) && !named(m[1]) && !innerName(m[2])) hit('button-name', m[0]);
  for (const m of html.matchAll(/<iframe\b[^>]*>/gi)) if (!hidden(m[0]) && !(attr(m[0], 'title') || '').trim() && !named(m[0])) hit('frame-title', m[0]);

  const labelled = new Set([...html.matchAll(/<label\b[^>]*\bfor\s*=\s*["']?([^"'\s>]+)/gi)].map((m) => m[1]));
  const wrapped = [...html.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/gi)].map((m) => m[1]).join(' ');
  for (const m of html.matchAll(/<(input|select|textarea)\b[^>]*>/gi)) {
    const type = (attr(m[0], 'type') || 'text').toLowerCase();
    if (m[1].toLowerCase() === 'input' && /^(hidden|submit|button|reset|image)$/.test(type)) continue;
    if (hidden(m[0]) || named(m[0])) continue;
    const id = attr(m[0], 'id');
    if (id && labelled.has(id)) continue;
    if (wrapped.includes(m[0])) continue;
    hit('label', m[0]);
  }

  const levels = [...html.matchAll(/<h([1-6])\b/gi)].map((m) => Number(m[1]));
  if (!levels.includes(1)) hit('page-has-h1', 'No <h1> on the page');
  for (let i = 1; i < levels.length; i++) if (levels[i] > levels[i - 1] + 1) hit('heading-order', `<h${levels[i - 1]}> followed by <h${levels[i]}>`);

  // Duplicate ids matter only when a label or ARIA attribute refers to them (WCAG 2.2 retired 4.1.1 Parsing).
  const ids = new Map();
  for (const m of html.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)) ids.set(m[1], (ids.get(m[1]) || 0) + 1);
  const referenced = new Set([...labelled, ...[...html.matchAll(/aria-(?:labelledby|describedby|controls)\s*=\s*["']([^"']+)["']/gi)].flatMap((m) => m[1].split(/\s+/))]);
  for (const [id, n] of ids) if (n > 1 && referenced.has(id)) hit('duplicate-id', `id="${id}" used ${n} times and referenced by a label or ARIA`);

  for (const m of html.matchAll(/<input\b[^>]*>/gi)) {
    const t = (attr(m[0], 'type') || 'text').toLowerCase();
    const nameish = `${attr(m[0], 'name') || ''} ${attr(m[0], 'id') || ''}`.toLowerCase();
    const personal = t === 'email' || t === 'tel' || /\b(e-?mail|phone|mobile|tel|first_?name|last_?name|full_?name|your-name|address|postcode|pincode|zip)\b/.test(nameish);
    if (personal && attr(m[0], 'autocomplete') === null && !/^(hidden|submit|button|search|password)$/.test(t)) hit('autocomplete', m[0]);
  }
  for (const m of html.matchAll(/<(audio|video)\b[^>]*>/gi)) if (/\bautoplay\b/i.test(m[0]) && !/\bmuted\b/i.test(m[0])) hit('autoplay-media', m[0]);
  for (const m of html.matchAll(/<(marquee|blink)\b[^>]*>/gi)) hit('blink-marquee', m[0]);

  const firstLinks = [...html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']*)["']/gi)].slice(0, 5).map((m) => m[1]);
  if (!/<main\b|role\s*=\s*["']?main/i.test(html) && !firstLinks.some((h) => h.startsWith('#') && h.length > 1)) hit('bypass', 'No <main> landmark and no skip link');

  return [...found.values()];
}

// axe-core rules already covered by the markup checks (or by color-contrast above): not counted twice.
const AXE_COVERED = new Set(['color-contrast', 'image-alt', 'input-image-alt', 'link-name', 'button-name', 'label', 'html-has-lang', 'html-lang-valid',
  'document-title', 'frame-title', 'meta-viewport', 'meta-viewport-large', 'duplicate-id', 'duplicate-id-aria', 'duplicate-id-active', 'bypass', 'autocomplete-valid', 'blink', 'marquee', 'no-autoplay-audio']);
const WCAG_NAMES = {
  '1.1.1': 'Non-text Content', '1.2.2': 'Captions (Prerecorded)', '1.3.1': 'Info and Relationships', '1.3.2': 'Meaningful Sequence', '1.3.4': 'Orientation',
  '1.3.5': 'Identify Input Purpose', '1.4.1': 'Use of Color', '1.4.3': 'Contrast (Minimum)', '1.4.4': 'Resize Text', '1.4.11': 'Non-text Contrast', '1.4.12': 'Text Spacing',
  '2.1.1': 'Keyboard', '2.2.1': 'Timing Adjustable', '2.4.1': 'Bypass Blocks', '2.4.2': 'Page Titled', '2.4.4': 'Link Purpose (In Context)', '2.5.3': 'Label in Name',
  '3.1.1': 'Language of Page', '3.1.2': 'Language of Parts', '3.3.2': 'Labels or Instructions', '4.1.1': 'Parsing', '4.1.2': 'Name, Role, Value',
};
const AA = new Set(['1.3.4', '1.3.5', '1.4.3', '1.4.4', '1.4.5', '1.4.10', '1.4.11', '1.4.12', '1.4.13', '2.4.5', '2.4.6', '2.4.7', '3.1.2', '3.2.3', '3.2.4', '3.3.3', '3.3.4', '4.1.3']);
const IMPACT = { critical: 'critical', serious: 'serious', moderate: 'moderate', minor: 'moderate' };
/** "wcag143" → "1.4.3". Pure. */
export const wcagFromTag = (t) => { const d = String(t).replace(/^wcag/, ''); return d.length === 3 ? d.split('').join('.') : `${d[0]}.${d[1]}.${d.slice(2)}`; };

/** Issues from the rendered checks, per page, in the same shape as auditHtml(). Pure. */
export function renderedIssues(r) {
  const out = [];
  for (const v of r.axe || []) {
    if (AXE_COVERED.has(v.id) || !v.wcag?.length) continue;
    const wcag = wcagFromTag(v.wcag[0]);
    RULES[`axe-${v.id}`] ??= { wcag, name: WCAG_NAMES[wcag] || `WCAG ${wcag}`, level: AA.has(wcag) ? 'AA' : 'A', impact: IMPACT[v.impact] || 'moderate', title: v.help, fix: `${v.help} (axe-core rule ${v.id}; see https://dequeuniversity.com/rules/axe/4.11/${v.id}).` };
    out.push({ rule: `axe-${v.id}`, count: v.nodes, examples: v.examples || [] });
  }
  if (r.contrast?.failures) out.push({ rule: 'color-contrast', count: r.contrast.failures, examples: r.contrast.examples || [] });
  if (r.reflow && !r.reflow.ok) out.push({ rule: 'reflow', count: 1, examples: [`${r.reflow.overflowPx}px wider than a 320px screen`] });
  if (r.focus?.missing) out.push({ rule: 'focus-visible', count: r.focus.missing, examples: r.focus.examples || [] });
  if (r.keyboard?.trap) out.push({ rule: 'keyboard-trap', count: 1, examples: ['Tab stays on the same element'] });
  return out;
}

/** Score and WCAG criterion status from per-page issues; `rendered` (or null) are the browser results. Pure. */
export function summarize(pages, rendered = null, renderedError = null) {
  const ok = (rendered || []).filter((r) => !r.error);
  const whyNot = renderedError || (rendered || []).find((r) => r.error)?.error || 'the browser check is not available';
  if (ok.length) {
    pages = pages.map((p) => ({ ...p }));
    for (const r of ok) {
      const target = pages.find((p) => p.url === r.url) || pages[0];
      target.issues = [...target.issues, ...renderedIssues(r)];
    }
  }
  const byRule = new Map();
  for (const p of pages) for (const i of p.issues) {
    const r = byRule.get(i.rule) || { rule: i.rule, count: 0, pages: [] };
    r.count += i.count; r.pages.push({ url: p.url, count: i.count, examples: i.examples }); byRule.set(i.rule, r);
  }
  let score = 100;
  for (const r of byRule.values()) score -= IMPACT_POINTS[RULES[r.rule].impact] + Math.min(r.count - 1, 5);
  const criteria = new Map();
  for (const [rule, def] of Object.entries(RULES)) {
    const key = def.wcag;
    const c = criteria.get(key) || { wcag: key, name: def.name, level: def.level, status: 'pass', issues: 0 };
    if (byRule.has(rule)) { c.status = 'fail'; c.issues += byRule.get(rule).count; }
    criteria.set(key, c);
  }
  const BROWSER = new Set(['1.4.3', '1.4.10', '2.4.7', '2.1.2']);
  for (const [wcag, c] of criteria) {
    if (BROWSER.has(wcag) && !ok.length) criteria.set(wcag, { ...c, status: 'not_checked', issues: 0, note: `Browser check did not run: ${String(whyNot).slice(0, 180)}` });
  }
  if (ok.length) {
    const reached = ok.reduce((n, r) => n + (r.keyboard?.reached || 0), 0);
    const focusable = ok.reduce((n, r) => n + (r.keyboard?.focusable || 0), 0);
    const checked = ok.reduce((n, r) => n + (r.focus?.checked || 0), 0);
    for (const [wcag, note] of [['1.4.3', `${ok.length} page${ok.length === 1 ? '' : 's'} rendered`], ['1.4.10', 'checked at 320 px'], ['2.4.7', `${checked} focus stops checked`], ['2.1.2', `${checked} focus stops checked`]]) {
      const c = criteria.get(wcag); if (c) criteria.set(wcag, { ...c, note });
    }
    criteria.set('2.1.1', { wcag: '2.1.1', name: 'Keyboard', level: 'A', status: 'review', issues: 0, note: `Tab reached ${reached} of ${focusable} focusable elements in the first 40 presses; confirm every function works by keyboard` });
  } else {
    criteria.set('2.1.1', { wcag: '2.1.1', name: 'Keyboard', level: 'A', status: 'not_checked', issues: 0, note: `Browser check did not run: ${String(whyNot).slice(0, 180)}` });
  }
  return {
    score: Math.max(0, Math.min(100, score)),
    issues: [...byRule.values()].map((r) => ({ ...r, ...RULES[r.rule] })).sort((a, b) => IMPACT_POINTS[b.impact] - IMPACT_POINTS[a.impact] || b.count - a.count),
    criteria: [...criteria.values()].sort((a, b) => a.wcag.localeCompare(b.wcag, undefined, { numeric: true })),
  };
}

async function fetchPage(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  if (!res.ok || !/html/i.test(res.headers.get('content-type') || '')) { await res.body?.cancel(); return null; }
  const reader = res.body.getReader(); const dec = new TextDecoder(); let html = '';
  while (html.length < PAGE_BYTES) { const { done, value } = await reader.read(); if (done) break; html += dec.decode(value, { stream: true }); }
  await reader.cancel().catch(() => {});
  return { url: res.url || url, html };
}

export async function scanAccessibility(env, site, at = new Date()) {
  const home = await fetchPage(site.url);
  if (!home) throw new ApiError(502, 'The home page could not be read as HTML.');
  const others = (await Promise.all(internalLinks(home.html, new URL(home.url), 4).map((u) => fetchPage(u).catch(() => null)))).filter(Boolean);
  const pages = [home, ...others].map((p) => ({ url: p.url, issues: auditHtml(p.html) }));
  // Contrast, reflow, focus and keyboard need a real browser: RuyaShield renders the home page and one more.
  const rendered = await renderedA11y(env, [home.url, others[0]?.url].filter(Boolean)).catch((error) => ({ error: error.name === 'TimeoutError' ? 'the browser check timed out' : error.message }));
  if (rendered.error) console.error('rendered a11y unavailable', site.id, rendered.error);
  const summary = summarize(pages, rendered.results || null, rendered.error || null);
  const gigw = site.gigw ? gigwChecks([home, ...others]) : null;
  const prev = await env.DB.prepare('SELECT score, issues FROM accessibility_scans WHERE website_id = ? ORDER BY checked_at DESC LIMIT 1').bind(site.id).first();
  const statements = [env.DB.prepare('INSERT INTO accessibility_scans (website_id, checked_at, score, pages, issues, criteria, gigw) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(site.id, at.toISOString(), summary.score, pages.length, JSON.stringify(summary.issues), JSON.stringify(summary.criteria), gigw ? JSON.stringify(gigw) : null)];
  // Regression: a rule failing now that passed last time, or the score down 10 or more.
  if (prev) {
    const before = new Set((parseJson(prev.issues) || []).map((i) => i.rule));
    const fresh = summary.issues.filter((i) => !before.has(i.rule));
    if (fresh.length || summary.score <= prev.score - 10) {
      statements.push(notificationStatement(env.DB, { userId: site.owner_id, websiteId: site.id, type: 'accessibility',
        title: fresh.length ? `New accessibility issues on ${site.name}: ${fresh.map((i) => i.title.toLowerCase()).slice(0, 2).join(', ')}` : `Accessibility score on ${site.name} fell to ${summary.score}`,
        body: `Score ${prev.score} → ${summary.score}. ${fresh.length ? `${fresh.length} new issue type${fresh.length === 1 ? '' : 's'} (WCAG ${fresh.map((i) => i.wcag).join(', ')}).` : ''}` }, at));
    }
  }
  statements.push(env.DB.prepare(`DELETE FROM accessibility_scans WHERE website_id = ? AND checked_at NOT IN
    (SELECT checked_at FROM accessibility_scans WHERE website_id = ? ORDER BY checked_at DESC LIMIT ${HISTORY})`).bind(site.id, site.id));
  await env.DB.batch(statements);
  return { score: summary.score, pages: pages.length, issues: summary.issues.length };
}

/** Latest scan with history (oldest first) for the report and the panel. */
export async function readAccessibility(env, siteId) {
  const { results } = await env.DB.prepare('SELECT checked_at, score, pages, issues, criteria, gigw FROM accessibility_scans WHERE website_id = ? ORDER BY checked_at DESC LIMIT ?').bind(siteId, HISTORY).all();
  if (!results.length) return null;
  const [latest] = results;
  return {
    checkedAt: latest.checked_at, score: latest.score, pages: latest.pages,
    issues: parseJson(latest.issues) || [], criteria: parseJson(latest.criteria) || [],
    history: results.map((r) => ({ at: r.checked_at, score: r.score })).reverse(),
    notChecked: NOT_CHECKED,
    gigw: latest.gigw ? { checks: parseJson(latest.gigw) || [], manual: GIGW_MANUAL } : null,
  };
}

/** One Pro site due for its weekly scan (in the 15-minute run when nothing else is due). */
export async function scanDueAccessibility(env, at = new Date()) {
  const before = new Date(at.getTime() - WEEK_MS).toISOString();
  const site = await env.DB.prepare(`SELECT w.* FROM websites w JOIN users u ON u.id = w.owner_id
    WHERE w.monitoring_enabled = 1 AND u.status = 'active' AND (u.plan = 'pro' OR u.role = 'admin')
      AND NOT EXISTS (SELECT 1 FROM accessibility_scans a WHERE a.website_id = w.id AND a.checked_at >= ?)
    ORDER BY (SELECT MAX(checked_at) FROM accessibility_scans a WHERE a.website_id = w.id) ASC LIMIT 1`).bind(before).first();
  if (!site) return { skipped: 'none-due' };
  return { websiteId: site.id, ...(await scanAccessibility(env, site, at)) };
}

export const accessibilityScanAllowed = async (env, siteId, at = new Date()) => {
  const last = await env.DB.prepare('SELECT MAX(checked_at) AS t FROM accessibility_scans WHERE website_id = ?').bind(siteId).first();
  return !last?.t || at.getTime() - Date.parse(last.t) > 10 * 60 * 1000;
};
