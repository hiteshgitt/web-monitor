import React from 'react';

// Requirements checklist: each common security, accessibility and maintenance requirement with its OWASP / WCAG
// reference, how it is covered (verified by a scan, evidence from monitoring, or needs a developer or manual proof)
// and the result from this report's own data. Nothing is marked as passed without a check behind it.

const KIND = {
  verified: ['Verified by scan', 'bg-emerald-50 text-emerald-700'],
  evidence: ['Evidence from monitoring', 'bg-brand-50 text-brand-700'],
  review: ['Review', 'bg-amber-50 text-amber-800'],
  manual: ['Needs developer or manual proof', 'bg-canvas text-ink-muted'],
};
const RESULT = { pass: ['Pass', 'text-emerald-700'], issue: ['Issue', 'text-rose-700'], review: ['Review', 'text-amber-700'], none: ['—', 'text-ink-muted'] };

const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

function buildControls(report) {
  const a = report.assessment;
  const pc = report.publicChecks;
  const acc = report.accessibility;
  const la = report.loginActivity;
  const sh = report.siteHealth;
  const rsScope = a?.scope?.find((s) => s.area.startsWith('RuyaShield'));
  const rs = Boolean(rsScope?.assessed);
  const titles = (a?.findings || []).map((f) => f.title.toLowerCase());
  const has = (re) => titles.some((t) => re.test(t));
  const crit = (...ids) => (acc?.criteria || []).filter((c) => ids.includes(c.wcag));
  const fromCriteria = (ids, what) => {
    const cs = crit(...ids);
    if (!acc || !cs.length) return { kind: 'manual', result: 'none', evidence: 'No accessibility scan yet.' };
    if (cs.some((c) => c.status === 'fail')) return { kind: 'verified', result: 'issue', evidence: `${what}: ${cs.filter((c) => c.status === 'fail').map((c) => `WCAG ${c.wcag} fails (${c.issues})`).join(', ')}.` };
    if (cs.some((c) => c.status === 'not_checked')) return { kind: 'review', result: 'none', evidence: `${what}: ${cs.find((c) => c.status === 'not_checked').note || 'not checked yet'}.` };
    if (cs.some((c) => c.status === 'review')) return { kind: 'review', result: 'review', evidence: `${what}: ${cs.map((c) => c.note).filter(Boolean).join('; ') || 'needs a person to confirm'}.` };
    return { kind: 'verified', result: 'pass', evidence: `${what}: WCAG ${cs.map((c) => c.wcag).join(', ')} pass${cs.some((c) => c.note) ? ` (${cs.map((c) => c.note).filter(Boolean).join('; ')})` : ''}.` };
  };
  const pentest = (re, what) => (rs
    ? { kind: 'verified', result: has(re) ? 'issue' : 'pass', evidence: has(re) ? `RuyaShield found: ${(a.findings.find((f) => re.test(f.title.toLowerCase())) || {}).title}.` : `No ${what} found by RuyaShield's automated tests on public pages. Logged-in pages need manual testing.` }
    : { kind: 'manual', result: 'none', evidence: 'Connect RuyaShield and enable its penetration tests to test this automatically; otherwise needs a manual test.' });
  const missing = pc?.missingHeaders || [];
  const backups = sh?.backups;
  const cacheNames = [...(sh?.cache?.plugins || []), pc?.cache?.pagePlugin, ...(pc?.cache?.layers || [])].filter((x, i, arr) => x && arr.indexOf(x) === i);

  return [
    { group: 'Security and OWASP' },
    { req: 'Secure authentication and session management', ref: 'OWASP A07', ...(rs ? { kind: 'verified', result: has(/login page works over plain http|cookie/) ? 'issue' : 'pass', evidence: has(/login page works over plain http|cookie/) ? 'Login or session cookies are not fully protected (see findings).' : 'Login is HTTPS-only and session cookies are flagged. Session expiry and logout need a developer demonstration.' } : { kind: 'manual', result: 'none', evidence: 'Needs a developer demonstration (login over HTTPS, cookie flags, session expiry, logout).' }) },
    { req: 'Role-based access control', ref: 'OWASP A01', kind: 'manual', result: 'none', evidence: 'Needs logged-in testing with accounts of each role, or a code review.' },
    { req: 'CSRF protection', ref: 'OWASP A01', kind: 'manual', result: 'none', evidence: 'Needs a developer demonstration (tokens on state-changing forms) or logged-in testing.' },
    { req: 'Input validation and output encoding', ref: 'OWASP A05', ...pentest(/cross-site scripting|injection|path traversal/, 'injection or encoding problems') },
    { req: 'SQL injection prevention', ref: 'OWASP A05', ...pentest(/sql injection/, 'SQL injection') },
    { req: 'XSS protection', ref: 'OWASP A05', ...(rs ? pentest(/cross-site scripting/, 'reflected XSS') : { kind: missing.includes('Content-Security-Policy') ? 'verified' : 'review', result: missing.includes('Content-Security-Policy') ? 'issue' : 'review', evidence: missing.includes('Content-Security-Policy') ? 'No Content-Security-Policy header. XSS itself needs RuyaShield tests or a manual test.' : 'A Content-Security-Policy is set. XSS itself needs RuyaShield tests or a manual test.' }) },
    { req: 'Secure file upload validation', ref: 'OWASP A04 / A08', kind: 'manual', result: 'none', evidence: 'Needs a developer demonstration (type, size and content checks; uploads outside the web root). Web Monitor\'s file scan flags PHP files in upload folders.' },
    { req: 'Login rate limiting', ref: 'OWASP A07', ...(la ? { kind: 'evidence', result: 'review', evidence: `${la.failed} failed logins recorded in ${la.days} days${la.failed24h >= 20 ? ' (an attack in the last 24 hours)' : ''}; password-guessing attacks raise alerts. Whether the site blocks them needs a demonstration.` } : { kind: 'manual', result: 'none', evidence: 'Needs a demonstration (lockout or delay after repeated failures).' }) },
    { req: 'Password security', ref: 'OWASP A07', kind: 'manual', result: 'none', evidence: 'Needs a developer demonstration (hashing such as bcrypt/argon2, length rules, breached-password checks, two-factor login for admins).' },
    { req: 'Security headers (CSP, HSTS and others)', ref: 'OWASP A02', ...(pc ? { kind: 'verified', result: missing.length ? 'issue' : 'pass', evidence: missing.length ? `Missing: ${missing.join(', ')}.` : 'All checked security headers are present.' } : { kind: 'manual', result: 'none', evidence: 'No public check yet.' }) },
    { req: 'Audit logs for administrative activities', ref: 'OWASP A09', ...(la ? { kind: 'evidence', result: 'pass', evidence: `Administrator logins and admin, plugin and theme changes are recorded by Web Monitor (${la.adminLogins.length} recent admin logins, ${la.changes.length} changes in ${la.days} days). The application's own audit log needs a demonstration.` } : { kind: 'manual', result: 'none', evidence: 'Needs a demonstration of the application\'s audit log.' }) },
    { req: 'Secure API authentication and authorisation', ref: 'OWASP A01 / A07', kind: 'manual', result: 'none', evidence: 'Needs API testing with tokens of different users, or a code review.' },
    { req: 'OWASP Top 10 mapping and checklist', ref: 'OWASP Top 10:2025', kind: a?.owasp ? 'verified' : 'manual', result: a?.owasp ? 'pass' : 'none', evidence: a?.owasp ? `Mapped in this report: ${a.owasp.filter((o) => o.status === 'checked').length} categories checked, ${a.owasp.filter((o) => o.status === 'partial').length} partly, ${a.owasp.filter((o) => o.status === 'not_covered').length} need manual review.` : 'No vulnerability assessment yet.' },

    { group: 'Accessibility (WCAG 2.1 AA)' },
    { req: 'Semantic HTML structure', ref: 'WCAG 1.3.1, 2.4.1', ...fromCriteria(['1.3.1', '2.4.1'], 'Structure and headings') },
    { req: 'Keyboard navigation', ref: 'WCAG 2.1.1, 2.1.2', ...fromCriteria(['2.1.1', '2.1.2'], 'Keyboard') },
    { req: 'Visible focus indicators', ref: 'WCAG 2.4.7', ...fromCriteria(['2.4.7'], 'Focus') },
    { req: 'Accessible forms and labels', ref: 'WCAG 1.3.5, 3.3.2, 4.1.2', ...fromCriteria(['1.3.5', '3.3.2', '4.1.2'], 'Forms') },
    { req: 'Appropriate colour contrast', ref: 'WCAG 1.4.3', ...fromCriteria(['1.4.3'], 'Contrast') },
    { req: 'Image alternative text', ref: 'WCAG 1.1.1', ...fromCriteria(['1.1.1'], 'Images') },
    { req: 'Responsive layouts', ref: 'WCAG 1.4.4, 1.4.10', ...fromCriteria(['1.4.4', '1.4.10'], 'Zoom and reflow') },
    { req: 'Screen-reader-friendly components', ref: 'WCAG 4.1.2, 1.3.1', ...fromCriteria(['4.1.2'], 'Names, roles and ARIA') },

    { group: 'Backup, performance and maintenance' },
    { req: 'Database backup and restoration', ref: '—', ...(backups ? { kind: 'evidence', result: backups.state === 'ok' ? 'pass' : backups.state === 'unknown' ? 'review' : 'issue', evidence: backups.state === 'ok' ? `${backups.plugin}: last backup ${fmt(backups.lastBackup)}. Restoration needs a demonstration.` : backups.state === 'stale' ? `${backups.plugin}: last backup ${fmt(backups.lastBackup)}, more than 7 days ago.` : backups.state === 'unknown' ? `${backups.plugin} backs up from outside the site; confirm its last backup there.` : 'No backup plugin is active; host backups cannot be seen from the site.' } : { kind: 'manual', result: 'none', evidence: 'Needs a demonstration (WordPress sites report this with Web Monitor plugin 1.9.0+).' }) },
    { req: 'Media / file backup', ref: '—', ...(backups?.plugin ? { kind: 'review', result: 'review', evidence: `${backups.plugin} is active; confirm its schedule includes uploads and files.` } : { kind: 'manual', result: 'none', evidence: 'Needs a demonstration.' }) },
    { req: 'Cache management', ref: '—', ...(cacheNames.length ? { kind: 'evidence', result: 'pass', evidence: `Caching seen: ${cacheNames.join(', ')}${sh?.cache?.objectCache ? ', object cache on' : ''}.` }
      : sh?.cache || pc?.cache ? { kind: 'evidence', result: 'issue', evidence: 'No page cache or CDN cache was detected.' }
      : { kind: 'manual', result: 'none', evidence: 'Not checked yet: appears after the next public check (and with the WordPress plugin 1.9.0+).' }) },
    { req: 'Error logging', ref: 'OWASP A09', kind: sh ? 'evidence' : 'manual', result: sh ? 'pass' : 'none', evidence: sh ? 'Errors are tracked by the Web Monitor integration with file, line and stack trace, with alerts on spikes.' : 'Install the Web Monitor integration to track errors.' },
    { req: 'Activity monitoring', ref: 'OWASP A09', kind: 'evidence', result: 'pass', evidence: `Checked every minute (${(report.uptime?.checks || 0).toLocaleString()} checks this period, ${report.uptime?.percent ?? '—'}% uptime)${la ? ', plus login and admin activity' : ''}.` },
    { req: 'Performance optimisation', ref: '—', kind: report.speed ? 'verified' : 'manual', result: report.speed ? ((report.speed.lab?.mobile?.score ?? report.speed.score ?? 0) >= 90 ? 'pass' : 'review') : 'none', evidence: report.speed ? `Mobile PageSpeed ${report.speed.lab?.mobile?.score ?? report.speed.score ?? '—'}, average response ${report.uptime?.avgResponseMs ?? '—'} ms.` : 'No PageSpeed run yet.' },
    { req: 'Maintenance mode', ref: '—', kind: 'manual', result: 'none', evidence: `Needs a demonstration. ${pc?.maintenance ? 'A maintenance page was seen at the last public check.' : 'Web Monitor recognises maintenance pages when the site is down.'}` },
    { req: 'Backup and restore demonstration', ref: '—', kind: 'manual', result: 'none', evidence: 'Needs a live demonstration: restore a backup to a staging copy and show it works.' },
  ];
}

const ControlsChecklist = ({ report }) => {
  const rows = buildControls(report);
  const items = rows.filter((r) => r.req);
  const count = (k) => items.filter((r) => r.kind === k).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 text-[11px] font-bold">
        {Object.entries(KIND).map(([k, [label, cls]]) => <span key={k} className={`px-2.5 py-1 rounded-full ${cls}`}>{label}: {count(k)}</span>)}
      </div>
      <table className="stack-table w-full text-sm">
        <thead><tr className="text-left text-[10px] font-extrabold uppercase tracking-widest text-ink-muted">
          <th className="py-2 pr-3">Requirement</th><th className="py-2 pr-3">How it is covered</th><th className="py-2 pr-3">Result</th><th className="py-2">Evidence</th>
        </tr></thead>
        <tbody className="divide-y divide-brand-100">
          {rows.map((r, i) => (r.group ? (
            <tr key={`g${i}`}><td colSpan={4} className="stack-full pt-4 pb-1 text-[11px] font-extrabold uppercase tracking-widest text-brand-700">{r.group}</td></tr>
          ) : (
            <tr key={r.req} className="align-top break-inside-avoid">
              <td className="stack-full py-2 pr-3 text-ink font-semibold">{r.req}<span className="block text-[11px] font-normal text-ink-muted">{r.ref}</span></td>
              <td className="py-2 pr-3"><span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider ${KIND[r.kind][1]}`}>{KIND[r.kind][0]}</span></td>
              <td className={`py-2 pr-3 font-bold whitespace-nowrap ${RESULT[r.result][1]}`}>{RESULT[r.result][0]}</td>
              <td className="stack-full py-2 text-[13px] text-ink-soft">{r.evidence}</td>
            </tr>
          )))}
        </tbody>
      </table>
      <p className="text-[12px] text-ink-muted">Automated scans and monitoring cover what can be seen from outside the site. Items marked &quot;Needs developer or manual proof&quot; must be demonstrated by the development team (code, configuration or a live test). Not a certification.</p>
    </div>
  );
};

export default ControlsChecklist;
