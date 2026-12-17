import React, { useEffect, useRef, useState } from 'react';
import { Accessibility, CheckCircle2, RefreshCw } from 'lucide-react';
import { fetchAccessibility, scanAccessibilityNow, setGigw } from '../../services/report';
import AccessibilityView from './AccessibilityView';

// Advanced tab panel: latest accessibility scan with a "Scan now" button (Pro).
const AccessibilityPanel = ({ siteId }) => {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [scanning, setScanning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [done, setDone] = useState('');
  const timer = useRef(null);
  useEffect(() => () => clearInterval(timer.current), []);
  const scan = async () => {
    setBusy(true); setScanning(true); setError(''); setDone(''); setElapsed(0);
    const start = Date.now();
    timer.current = setInterval(() => setElapsed(Math.round((Date.now() - start) / 1000)), 1000);
    try {
      const next = await scanAccessibilityNow(siteId);
      setData(next);
      setDone(`Scan finished: score ${next.score} / 100 on ${next.pages} page${next.pages === 1 ? '' : 's'}.`);
    } catch (e) { setError(e.message); } finally { clearInterval(timer.current); setBusy(false); setScanning(false); }
  };
  const autoRan = useRef('');
  useEffect(() => {
    fetchAccessibility(siteId).then((next) => {
      setData(next);
      // A site that was never scanned (just added) gets its first scan now instead of waiting for the schedule.
      if (next && next.score == null && !next.checkedAt && autoRan.current !== siteId) {
        autoRan.current = siteId;
        scan();
      }
    }).catch((e) => setError(e.message));
  }, [siteId]);
  const last = data?.checkedAt ? new Date(data.checkedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null;
  return (
    <div className="bg-white rounded-2xl shadow-card border border-brand-100 overflow-hidden">
      <div className="px-8 py-6 border-b border-brand-100 flex items-center justify-between gap-3 bg-linear-to-r from-gray-50 to-white">
        <h3 className="text-sm font-extrabold text-ink uppercase tracking-widest flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-brand-50 flex items-center justify-center text-brand-600"><Accessibility size={20} /></div>
          Accessibility (WCAG 2.1 AA)
        </h3>
        <div className="flex items-center gap-3">
          {last && !scanning && <span className="hidden sm:block text-[11px] text-ink-muted">Last scan {last}</span>}
          <button type="button" onClick={scan} disabled={busy} className="btn-primary">
            <RefreshCw size={15} className={scanning ? 'animate-spin' : ''} /> {scanning ? `Scanning… ${elapsed}s` : 'Scan now'}
          </button>
        </div>
      </div>
      <div className="p-8">
        {data && (
          <label className="mb-5 flex items-start gap-3 rounded-xl bg-canvas px-4 py-3 text-sm cursor-pointer">
            <input type="checkbox" className="mt-0.5" checked={Boolean(data.gigwEnabled)} disabled={busy}
              onChange={async (e) => { const on = e.target.checked; setBusy(true); setError(''); try { await setGigw(siteId, on); setData({ ...data, gigwEnabled: on }); } catch (err) { setError(err.message); } finally { setBusy(false); } }} />
            <span><span className="font-bold text-ink">Government website (GIGW 3.0)</span><span className="block text-[12px] text-ink-muted">Also check the Guidelines for Indian Government Websites: emblem, ownership, last-updated date, mandatory pages and policies, National Portal link, Hindi version and more. Applies from the next scan (press Scan now).</span></span>
          </label>
        )}
        {scanning && (
          <div className="mb-5 rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-800">
            <div className="font-bold">Scanning up to 5 pages ({elapsed}s)</div>
            <div className="text-[12px] text-ink-soft">Reading the page markup, then rendering two pages in a real browser for contrast, reflow, focus and keyboard checks. This usually takes about a minute; keep this page open.</div>
            <div className="mt-2 h-1.5 rounded-full bg-white overflow-hidden"><div className="h-full bg-brand-500 transition-all duration-1000" style={{ width: `${Math.min(95, (elapsed / 75) * 100)}%` }} /></div>
          </div>
        )}
        {done && !scanning && <p className="mb-4 flex items-center gap-2 text-sm font-semibold text-emerald-700"><CheckCircle2 size={16} /> {done}</p>}
        {error && <p className="text-sm text-bad mb-3">{error}</p>}
        {data?.score != null ? <AccessibilityView data={data} /> : <p className="text-sm text-ink-muted">{data ? 'Not scanned yet. Scans run weekly, or press Scan now.' : 'Loading…'}</p>}
      </div>
    </div>
  );
};

export default AccessibilityPanel;
