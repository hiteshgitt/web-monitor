import React, { useEffect, useState } from 'react';
import { Accessibility, RefreshCw } from 'lucide-react';
import { fetchAccessibility, scanAccessibilityNow, setGigw } from '../../services/report';
import AccessibilityView from './AccessibilityView';

// Advanced tab panel: latest accessibility scan with a "Scan now" button (Pro).
const AccessibilityPanel = ({ siteId }) => {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { fetchAccessibility(siteId).then(setData).catch((e) => setError(e.message)); }, [siteId]);
  const scan = async () => {
    setBusy(true); setError('');
    try { setData(await scanAccessibilityNow(siteId)); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="bg-white rounded-2xl shadow-card border border-brand-100 overflow-hidden">
      <div className="px-8 py-6 border-b border-brand-100 flex items-center justify-between gap-3 bg-linear-to-r from-gray-50 to-white">
        <h3 className="text-sm font-extrabold text-ink uppercase tracking-widest flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-brand-50 flex items-center justify-center text-brand-600"><Accessibility size={20} /></div>
          Accessibility (WCAG 2.1 AA)
        </h3>
        <button type="button" onClick={scan} disabled={busy} className="btn-ghost text-[11px] font-extrabold uppercase tracking-widest">
          <RefreshCw size={14} className={busy ? 'animate-spin' : ''} /> {busy ? 'Scanning…' : 'Scan now'}
        </button>
      </div>
      <div className="p-8">
        {data && (
          <label className="mb-5 flex items-start gap-3 rounded-xl bg-canvas px-4 py-3 text-sm cursor-pointer">
            <input type="checkbox" className="mt-0.5" checked={Boolean(data.gigwEnabled)} disabled={busy}
              onChange={async (e) => { const on = e.target.checked; setBusy(true); setError(''); try { await setGigw(siteId, on); setData({ ...data, gigwEnabled: on }); } catch (err) { setError(err.message); } finally { setBusy(false); } }} />
            <span><span className="font-bold text-ink">Government website (GIGW 3.0)</span><span className="block text-[12px] text-ink-muted">Also check the Guidelines for Indian Government Websites: emblem, ownership, last-updated date, mandatory pages and policies, National Portal link, Hindi version and more. Applies from the next scan (press Scan now).</span></span>
          </label>
        )}
        {error && <p className="text-sm text-bad mb-3">{error}</p>}
        {data?.score != null ? <AccessibilityView data={data} /> : <p className="text-sm text-ink-muted">{data ? 'Not scanned yet. Scans run weekly, or press Scan now.' : 'Loading…'}</p>}
      </div>
    </div>
  );
};

export default AccessibilityPanel;
