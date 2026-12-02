// Website badge for a Security Assessment Attestation: a live SVG the site owner embeds, linking to /verify/<id>.
// Wording matches what each product does: RuyaShield checks security (only shown when RuyaShield assessed the
// site), Web Monitor monitors 24/7. An expired or revoked attestation turns the badge grey and says so.
import { RUYASHIELD_MARK, WEBMONITOR_MARK, WEBMONITOR_MARK_WHITE } from './badgeAssets.js';

const FONT = "'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const THEMES = {
  dark: { bg1: '#15131f', bg2: '#1d1a3a', border1: '#8b5cf6', border2: '#8799e8', kicker: '#c4b5fd', name: '#ffffff', sub: '#b8b5c8', ok: '#34d399', bad: '#f87171', divider: 'rgba(255,255,255,0.12)', wm: WEBMONITOR_MARK_WHITE },
  light: { bg1: '#ffffff', bg2: '#f5f6fd', border1: '#c4b5fd', border2: '#b9c4f3', kicker: '#6d28d9', name: '#1f2557', sub: '#5a6086', ok: '#059669', bad: '#dc2626', divider: '#e6e8f6', wm: WEBMONITOR_MARK },
};

/** state: valid | expired | revoked. Pure. */
export function badgeSvg({ state, rsAssessed, issuedAt, uptime, host, theme = 'dark' }) {
  const t = THEMES[theme] || THEMES.dark;
  const valid = state === 'valid';
  const status = valid ? `✓ Verified ${day(issuedAt)}` : state === 'revoked' ? '✕ Attestation revoked' : '✕ Attestation expired';
  const uptimeLine = uptime == null ? 'Uptime, speed, SSL' : `${uptime}% uptime · 30 days`;
  const left = rsAssessed
    ? `<image href="${RUYASHIELD_MARK}" x="14" y="15" width="42" height="42"/>
       <text x="64" y="27" font-size="8" font-weight="700" letter-spacing="0.7" fill="${t.kicker}">SECURITY CHECKED</text>
       <text x="64" y="44" font-size="15.5" font-weight="800" fill="${t.name}">RuyaShield</text>`
    : `<g transform="translate(17 16)"><path d="M18 1 L33 7 V18 C33 28 26 35 18 39 C10 35 3 28 3 18 V7 Z" fill="url(#shield)"/><path d="M11 20 l5 5 l9 -10" stroke="#fff" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>
       <text x="64" y="27" font-size="8" font-weight="700" letter-spacing="0.7" fill="${t.kicker}">SECURITY ASSESSED</text>
       <text x="64" y="44" font-size="15.5" font-weight="800" fill="${t.name}">Ruya Lab</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="330" height="72" viewBox="0 0 330 72" role="img" aria-label="${esc(`${rsAssessed ? 'Security checked by RuyaShield' : 'Security assessed by Ruya Lab'}, monitored 24/7 by Web Monitor: ${host}. ${status}`)}">
  <title>${esc(`${host}: ${status}. Click to verify.`)}</title>
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${t.bg1}"/><stop offset="1" stop-color="${t.bg2}"/></linearGradient>
    <linearGradient id="bd" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${valid ? t.border1 : '#9ca3af'}"/><stop offset="1" stop-color="${valid ? t.border2 : '#9ca3af'}"/></linearGradient>
    <linearGradient id="shield" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b5cf6"/><stop offset="1" stop-color="#5868cf"/></linearGradient>
  </defs>
  <rect x="1" y="1" width="328" height="70" rx="15" fill="url(#bg)" stroke="url(#bd)" stroke-width="1.5"/>
  <g font-family="${FONT}" ${valid ? '' : 'opacity="0.9"'}>
    ${left}
    <text x="64" y="59" font-size="9.5" font-weight="700" fill="${valid ? t.ok : t.bad}">${esc(status)}</text>
    <line x1="171" y1="14" x2="171" y2="58" stroke="${t.divider}"/>
    <image href="${t.wm}" x="183" y="19" width="40" height="15"/>
    <text x="231" y="27" font-size="8.5" font-weight="700" letter-spacing="1.3" fill="${t.kicker}">MONITORED 24/7</text>
    <text x="183" y="47" font-size="15.5" font-weight="800" fill="${t.name}">Web Monitor</text>
    <text x="183" y="59" font-size="9.5" font-weight="600" fill="${t.sub}">${esc(uptimeLine)}</text>
  </g>
</svg>`;
}
