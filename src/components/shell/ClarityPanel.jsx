import React, { useEffect, useState } from 'react';
import { ExternalLink, MousePointerClick, RefreshCw, Unplug } from 'lucide-react';
import { disconnectClarity, fetchClarity, refreshClarityNow, saveClarity } from '../../services/report';

const pct = (v) => (v == null ? '—' : `${Math.round(v * 10) / 10}%`);
const count = (v) => (v == null ? '—' : Number(v).toLocaleString());
const secs = (v) => (v == null ? '—' : v >= 60 ? `${Math.floor(v / 60)}m ${Math.round(v % 60)}s` : `${Math.round(v)}s`);
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null);

// Frustration share of sessions: under 2% fine, under 5% watch, above that visitors are struggling.
const toneOf = (v) => (v == null ? 'text-ink' : v < 2 ? 'text-good' : v < 5 ? 'text-warn' : 'text-bad');

const Tile = ({ label, value, sub, tone = 'text-ink' }) => (
  <div className="rounded-xl border border-brand-100 px-4 py-3 min-w-0">
    <div className="text-[10px] font-extrabold uppercase tracking-widest text-ink-muted">{label}</div>
    <div className={`text-xl font-extrabold tabular-nums mt-1 ${tone}`}>{value}</div>
    {sub && <div className="text-[11px] text-ink-muted mt-0.5">{sub}</div>}
  </div>
);

// Rage and dead clicks per day as two small bar rows (share of sessions).
const Trend = ({ history }) => {
  const days = history.slice(-14);
  if (days.length < 2) return null;
  const max = Math.max(1, ...days.flatMap((d) => [d.rageClicks?.percent || 0, d.deadClicks?.percent || 0]));
  const row = (key, label, color) => (
    <div>
      <div className="text-[11px] font-bold text-ink-soft mb-1">{label}</div>
      <div className="flex items-end gap-[3px] h-10 border-b border-brand-100">
        {days.map((d) => {
          const v = d[key]?.percent;
          return (
            <div key={d.day} className="flex-1 h-full flex items-end" title={`${d.day}: ${pct(v)} of sessions`}>
              {v != null && <div className={`w-full rounded-t-[2px] ${color}`} style={{ height: `${Math.max(4, (v / max) * 100)}%` }} />}
            </div>
          );
        })}
      </div>
    </div>
  );
  return (
    <div className="grid sm:grid-cols-2 gap-4">
      {row('rageClicks', 'Rage clicks, last 14 days', 'bg-bad')}
      {row('deadClicks', 'Dead clicks, last 14 days', 'bg-warn')}
    </div>
  );
};

// Advanced → Performance: Microsoft Clarity numbers for this site, with links to its heatmaps and recordings.
const ClarityPanel = ({ siteId }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState('');
  const [project, setProject] = useState('');
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    let live = true;
    fetchClarity(siteId).then((d) => live && setData(d)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [siteId]);

  const act = async (fn) => {
    setBusy(true); setError('');
    try { setData(await fn()); setEditing(false); setToken(''); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const connect = (e) => { e.preventDefault(); act(() => saveClarity(siteId, { token, project })); };
  const saveProject = (e) => { e.preventDefault(); act(() => saveClarity(siteId, { project })); };

  const latest = data?.latest;
  const links = data?.links;

  return (
    <div className="bg-white rounded-2xl shadow-card border border-brand-100 overflow-hidden">
      <div className="px-6 py-5 border-b border-brand-100 flex flex-wrap items-center justify-between gap-3 bg-linear-to-r from-gray-50 to-white">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-brand-50 flex items-center justify-center text-brand-600 shrink-0"><MousePointerClick size={20} /></div>
          <div className="min-w-0">
            <h3 className="text-sm font-extrabold text-ink uppercase tracking-widest">Visitor experience · Microsoft Clarity</h3>
            <p className="text-xs text-ink-muted mt-0.5">
              {data?.connected ? `Read once a day${data.syncedAt ? `, last ${when(data.syncedAt)}` : ''}. Heatmaps and recordings open in Clarity.` : 'Rage clicks, dead clicks, scroll depth and top pages from your free Clarity project.'}
            </p>
          </div>
        </div>
        {data?.connected && (
          <div className="flex flex-wrap items-center gap-2">
            {links && <a href={links.heatmaps} target="_blank" rel="noreferrer" className="btn-primary whitespace-nowrap"><ExternalLink size={15} /> Heatmaps</a>}
            {links && <a href={links.recordings} target="_blank" rel="noreferrer" className="btn-secondary"><ExternalLink size={15} /> Recordings</a>}
            <button type="button" onClick={() => act(() => refreshClarityNow(siteId))} disabled={busy} className="btn-secondary" title="At most every 2 hours: Clarity allows 10 reads a day">
              <RefreshCw size={15} className={busy ? 'animate-spin' : ''} /> Refresh
            </button>
          </div>
        )}
      </div>

      <div className="p-6 space-y-5">
        {error && <p className="text-sm text-bad bg-bad-soft rounded-xl px-4 py-3">{error}</p>}
        {!data && !error && <p className="text-sm text-ink-muted">Loading…</p>}

        {data && !data.connected && (
          <form onSubmit={connect} className="space-y-3 max-w-2xl">
            <ol className="text-sm text-ink-soft list-decimal pl-5 space-y-1">
              <li>Create a free project at <a className="text-brand-700 font-semibold hover:underline" href="https://clarity.microsoft.com" target="_blank" rel="noreferrer">clarity.microsoft.com</a> for this site and add its tracking code (WordPress: the official Microsoft Clarity plugin).</li>
              <li>In the Clarity project: <b>Settings → Data Export → Generate new API token</b> (project admins only).</li>
              <li>Paste the token here. Optional: paste the project’s dashboard link so Web Monitor can open its heatmaps and recordings.</li>
            </ol>
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} required placeholder="Clarity API token" autoComplete="off"
              className="w-full rounded-xl border border-brand-100 px-3 py-2.5 text-sm" aria-label="Clarity API token" />
            <input type="text" value={project} onChange={(e) => setProject(e.target.value)} placeholder="Project link or id (optional), e.g. https://clarity.microsoft.com/projects/view/abc123xyz/dashboard"
              className="w-full rounded-xl border border-brand-100 px-3 py-2.5 text-sm" aria-label="Clarity project link or id" />
            <button type="submit" disabled={busy || !token} className="btn-primary">{busy ? 'Checking the token…' : 'Connect Clarity'}</button>
            <p className="text-[12px] text-ink-muted">The token is only used to read numbers, is stored on our server and is never shown again. Clarity is free; it allows 10 reads a day per project and Web Monitor uses one.</p>
          </form>
        )}

        {data?.connected && (
          <>
            {data.error && <p className="text-sm text-warn bg-warn-soft rounded-xl px-4 py-3">Last read failed: {data.error}</p>}
            {!latest && !data.error && <p className="text-sm text-ink-muted">Connected. The first numbers appear after the next daily read.</p>}
            {latest && latest.sessions === 0 && (
              <p className="text-sm text-ink-soft bg-canvas rounded-xl px-4 py-3">
                Clarity recorded <b>no visits in the last 24 hours</b>. Check that the Clarity tracking code is on this site (WordPress: the Microsoft Clarity plugin; other sites: the script from Clarity → Settings → Setup in the page head). New projects can take up to 2 hours to show data.
              </p>
            )}
            {latest && latest.sessions !== 0 && (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <Tile label="Sessions (24 h)" value={count(latest.sessions)} sub={latest.users != null ? `${count(latest.users)} users` : null} />
                  <Tile label="Rage clicks" value={pct(latest.rageClicks?.percent)} sub="of sessions" tone={toneOf(latest.rageClicks?.percent)} />
                  <Tile label="Dead clicks" value={pct(latest.deadClicks?.percent)} sub="of sessions" tone={toneOf(latest.deadClicks?.percent)} />
                  <Tile label="Scroll depth" value={pct(latest.scrollDepth)} sub="average" />
                  <Tile label="Quick backs" value={pct(latest.quickbacks?.percent)} sub="left a page at once" tone={toneOf(latest.quickbacks?.percent)} />
                  <Tile label="Script errors" value={pct(latest.scriptErrors?.percent)} sub="sessions with JS errors" tone={toneOf(latest.scriptErrors?.percent)} />
                  <Tile label="Excessive scroll" value={pct(latest.excessiveScroll?.percent)} sub="searching the page" tone={toneOf(latest.excessiveScroll?.percent)} />
                  <Tile label="Engagement" value={secs(latest.activeSec ?? latest.engagementSec)} sub="active time" />
                </div>
                <Trend history={data.history || []} />
                {latest.topPages?.length > 0 && (
                  <div>
                    <div className="text-[11px] font-extrabold uppercase tracking-widest text-ink-muted mb-2">Most visited pages (24 h)</div>
                    <ul className="divide-y divide-brand-100 rounded-xl border border-brand-100">
                      {latest.topPages.slice(0, 6).map((p) => (
                        <li key={p.url} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                          <span className="truncate text-ink-soft" title={p.url}>{p.url}</span>
                          <span className="font-bold tabular-nums text-ink shrink-0">{count(p.visits)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
            <div className="flex flex-wrap items-center gap-3 pt-1 text-[12px]">
              {!editing ? (
                <button type="button" onClick={() => { setEditing(true); setProject(data.projectId || ''); }} className="text-brand-700 font-semibold hover:underline">
                  {links ? 'Change project link' : 'Add project link for heatmaps and recordings'}
                </button>
              ) : (
                <form onSubmit={saveProject} className="flex flex-wrap items-center gap-2 w-full">
                  <input type="text" value={project} onChange={(e) => setProject(e.target.value)} placeholder="Clarity project link or id"
                    className="flex-1 min-w-[16rem] rounded-xl border border-brand-100 px-3 py-2 text-sm" aria-label="Clarity project link or id" />
                  <button type="submit" disabled={busy} className="btn-primary">Save</button>
                  <button type="button" onClick={() => setEditing(false)} className="btn-secondary">Cancel</button>
                </form>
              )}
              <button type="button" onClick={() => act(() => disconnectClarity(siteId))} disabled={busy} className="inline-flex items-center gap-1 text-ink-muted hover:text-bad">
                <Unplug size={13} /> Disconnect
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default ClarityPanel;
