import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Link2, Trash2 } from 'lucide-react';
import { createReportShare, listReportShares, revokeReportShare } from '../../services/report';

const EXPIRY = [7, 30, 90, 365];
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

// Pro: private links to this report for a client. The link is shown once; afterwards it can only be revoked.
const shareKind = (sh) => (sh.since ? `since ${fmtDate(sh.since)}` : sh.days === 1 ? '24-hour' : `${sh.days}-day`);

const ReportSharePanel = ({ siteId, days, since = null }) => {
  const [shares, setShares] = useState([]);
  const [label, setLabel] = useState('');
  const [expiresInDays, setExpiresInDays] = useState(30);
  const [created, setCreated] = useState(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => listReportShares(siteId).then(setShares).catch((err) => setError(err.message)), [siteId]);
  // Links made by the monthly email are listed as one line, not one row each.
  const isEmailLink = (sh) => sh.label.startsWith('Monthly email ');
  const ownShares = shares.filter((sh) => !isEmailLink(sh));
  const emailLinks = shares.length - ownShares.length;
  useEffect(() => { load(); }, [load]);

  const create = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const share = await createReportShare(siteId, since ? { since, expiresInDays, label } : { days, expiresInDays, label });
      setCreated(share);
      setLabel('');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id) => {
    setError('');
    try {
      await revokeReportShare(siteId, id);
      if (created?.id === id) setCreated(null);
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(created.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the link stays selectable.
    }
  };

  return (
    <section className="bg-white rounded-3xl border border-brand-100 p-5 shadow-card print:hidden">
      <div className="flex items-center gap-2">
        <Link2 size={18} className="text-brand-600" />
        <h2 className="text-base font-extrabold text-ink">Share with a client</h2>
      </div>
      <p className="text-xs text-ink-soft mt-1.5 leading-relaxed">A private link to this {since ? `“since ${fmtDate(since)}”` : days === 1 ? '24-hour' : `${days}-day`} report{since ? ', always measured from that start' : ''}. No account needed; your client can download the PDF.</p>

      <form onSubmit={create} className="mt-4 grid gap-2">
        <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} placeholder="Who is it for? (optional)"
          className="min-w-0 rounded-xl border border-brand-100 px-3 py-2.5 text-sm" aria-label="Link label" />
        <select value={expiresInDays} onChange={(e) => setExpiresInDays(Number(e.target.value))} className="rounded-xl border border-brand-100 px-3 py-2.5 text-sm" aria-label="Link expires after">
          {EXPIRY.map((d) => <option key={d} value={d}>Expires in {d} days</option>)}
        </select>
        <button type="submit" disabled={busy} className="btn-primary w-full justify-center">{busy ? 'Creating…' : 'Create link'}</button>
      </form>

      {error && <p className="mt-3 text-sm text-bad bg-bad-soft rounded-xl px-4 py-3">{error}</p>}

      {created && (
        <div className="mt-4 rounded-2xl bg-brand-50 p-4">
          <p className="text-xs font-bold text-ink-soft">Copy this link now. For security it is not shown again.</p>
          <div className="mt-2 flex flex-col sm:flex-row gap-2">
            <code className="flex-1 min-w-0 break-all rounded-xl bg-white border border-brand-100 px-3 py-2.5 text-xs select-all">{created.url}</code>
            <button type="button" onClick={copy} className="btn-primary shrink-0">{copied ? <><Check size={15} /> Copied</> : <><Copy size={15} /> Copy</>}</button>
          </div>
        </div>
      )}

      {ownShares.length > 0 && (
        <ul className="mt-4 divide-y divide-brand-100 rounded-2xl border border-brand-100">
          {ownShares.map((sh) => (
            <li key={sh.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3.5 py-2.5 text-sm">
              <span className="font-bold text-ink">{sh.label || 'Untitled link'}</span>
              <span className="order-last basis-full text-[11px] text-ink-muted">{shareKind(sh)} · expires {fmtDate(sh.expiresAt)} · {sh.lastViewedAt ? `opened ${fmtDate(sh.lastViewedAt)}` : 'not opened yet'}</span>
              <button type="button" onClick={() => revoke(sh.id)} className="ml-auto inline-flex items-center gap-1 text-xs font-bold text-bad hover:underline"><Trash2 size={13} /> Revoke</button>
            </li>
          ))}
        </ul>
      )}
      {emailLinks > 0 && <p className="mt-3 text-[11px] text-ink-muted">Plus {emailLinks} link{emailLinks === 1 ? '' : 's'} sent in monthly emails (they expire after 45 days).</p>}
    </section>
  );
};

export default ReportSharePanel;
