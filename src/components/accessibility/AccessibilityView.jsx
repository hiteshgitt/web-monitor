import React from 'react';

const IMPACT = { critical: 'bg-rose-50 text-rose-700', serious: 'bg-orange-50 text-orange-700', moderate: 'bg-amber-50 text-amber-800' };
const STATUS = { pass: ['Pass', 'bg-emerald-50 text-emerald-700'], fail: ['Fail', 'bg-rose-50 text-rose-700'], review: ['Review', 'bg-amber-50 text-amber-800'], not_checked: ['Not checked', 'bg-canvas text-ink-muted'] };
const fmt = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const tone = (s) => (s >= 90 ? 'text-emerald-600' : s >= 70 ? 'text-amber-600' : 'text-rose-600');
const GIGW_STYLE = { pass: 'bg-emerald-50 text-emerald-700', fail: 'bg-rose-50 text-rose-700', review: 'bg-amber-50 text-amber-800' };
const path = (u) => { try { return new URL(u).pathname; } catch { return u; } };

// Accessibility (WCAG 2.1 AA) results: score with trend, issues by impact with fixes and pages, criteria table.
const AccessibilityView = ({ data }) => {
  const h = data.history || [];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-6">
        <div>
          <div className="text-[11px] font-extrabold uppercase tracking-widest text-ink-muted">Accessibility score</div>
          <div className={`text-4xl font-extrabold tabular-nums ${tone(data.score)}`}>{data.score}<span className="text-base text-ink-muted"> / 100</span></div>
          <div className="text-xs text-ink-muted">{data.pages} page{data.pages === 1 ? '' : 's'} checked · {fmt(data.checkedAt)}</div>
        </div>
        {h.length > 1 && (
          <div className="flex-1 min-w-[160px]">
            <div className="text-[11px] font-extrabold uppercase tracking-widest text-ink-muted">Trend</div>
            <div className="mt-1 h-12 flex items-end gap-1" role="img" aria-label={`Scores over time: ${h.map((x) => x.score).join(', ')}`}>
              {h.map((x) => <span key={x.at} title={`${fmt(x.at)}: ${x.score}`} className="flex-1 rounded-t bg-linear-to-t from-brand-300 to-brand-500" style={{ height: `${Math.max(6, x.score)}%` }} />)}
            </div>
          </div>
        )}
      </div>

      {data.issues.length === 0 ? <p className="text-sm text-emerald-700">No issues found in the checks that can be run from the page markup.</p> : (
        <ul className="divide-y divide-brand-100 rounded-xl border border-brand-100">
          {data.issues.map((i) => (
            <li key={i.rule} className="px-4 py-3 text-sm break-inside-avoid">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider ${IMPACT[i.impact]}`}>{i.impact}</span>
                <span className="font-semibold text-ink">{i.title}</span>
                <span className="text-[12px] text-ink-muted">WCAG {i.wcag} {i.name} ({i.level}) · {i.count} found</span>
              </div>
              <p className="mt-1 text-[13px] text-ink-soft"><span className="font-bold text-brand-700">Fix: </span>{i.fix}</p>
              <ul className="mt-1 space-y-0.5 text-[12px] text-ink-muted">
                {i.pages.slice(0, 3).map((p) => (
                  <li key={p.url} className="break-all"><span className="font-mono">{path(p.url)}</span> · {p.count}{p.examples[0] ? <> · <code className="text-ink-soft">{p.examples[0]}</code></> : null}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}

      {data.gigw && (
        <div>
          <div className="text-[11px] font-extrabold uppercase tracking-widest text-ink-muted">GIGW 3.0 (Government of India) · {data.gigw.checks.filter((c) => c.status === 'pass').length} of {data.gigw.checks.length} visible checkpoints met</div>
          <ul className="mt-2 divide-y divide-brand-100 rounded-xl border border-brand-100">
            {data.gigw.checks.map((c, n) => (
              <li key={`${c.id}-${n}`} className="px-4 py-2 text-sm flex gap-3 break-inside-avoid">
                <span className={`mt-0.5 shrink-0 w-16 text-center py-0.5 h-fit rounded-md text-[10px] font-extrabold uppercase tracking-wider ${GIGW_STYLE[c.status]}`}>{c.status}</span>
                <span className="min-w-0"><span className="font-semibold text-ink"><span className="font-mono text-[11px] text-ink-muted">{c.id}</span> {c.title}</span>{c.status !== 'pass' && <span className="block text-[12px] text-ink-muted">{c.fix}</span>}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[12px] text-ink-muted">Checkpoints from the official GIGW 3.0 conformity matrix that can be seen on public pages (Q = Quality, L = Lifecycle). Still needs manual review: {data.gigw.manual.join('; ')}. Preparation for an STQC audit, not a certification.</p>
        </div>
      )}

      <div>
        <div className="text-[11px] font-extrabold uppercase tracking-widest text-ink-muted">WCAG 2.1 criteria</div>
        <table className="mt-2 w-full text-sm">
          <tbody className="divide-y divide-brand-100">
            {data.criteria.map((c) => (
              <tr key={c.wcag} className="break-inside-avoid">
                <td className="py-1.5 pr-3 font-mono text-[12px] text-ink-muted whitespace-nowrap">{c.wcag}</td>
                <td className="py-1.5 pr-3 text-ink">{c.name} <span className="text-[11px] text-ink-muted">({c.level})</span>{c.note && <span className="block text-[11px] text-ink-muted">{c.note}</span>}</td>
                <td className="py-1.5 text-right"><span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider whitespace-nowrap ${STATUS[c.status][1]}`}>{STATUS[c.status][0]}{c.issues ? ` · ${c.issues}` : ''}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-[12px] text-ink-muted">Markup checks on every scanned page; contrast, reflow, focus visibility and keyboard traps are checked in a real browser on the home page and one more page. &quot;Review&quot; means a person should confirm it, and &quot;Not checked&quot; means the browser check could not run: neither is counted as a pass. Not a WCAG conformance certification.</p>
      </div>
    </div>
  );
};

export default AccessibilityView;
