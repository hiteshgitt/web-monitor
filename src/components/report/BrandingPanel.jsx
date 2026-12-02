import React, { useEffect, useState } from 'react';
import { Palette } from 'lucide-react';
import { fetchBranding, saveBranding } from '../../services/report';

// Resizes an uploaded logo to at most 480x160 PNG in the browser, so it stays small for reports and emails.
const toLogo = (file) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => {
    const scale = Math.min(1, 480 / img.width, 160 / img.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(img.src);
    resolve(canvas.toDataURL('image/png'));
  };
  img.onerror = () => reject(new Error('That file is not an image.'));
  img.src = URL.createObjectURL(file);
});

// Pro: the agency's name, website and logo on client reports, report emails and attestations.
const BrandingPanel = ({ onSaved }) => {
  const [brand, setBrand] = useState(null);
  const [name, setName] = useState('');
  const [website, setWebsite] = useState('');
  const [logo, setLogo] = useState(undefined);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { fetchBranding().then((b) => { setBrand(b); setName(b.name || ''); setWebsite(b.website || ''); }).catch((e) => setMsg(e.message)); }, []);
  const pick = async (e) => { const f = e.target.files?.[0]; if (!f) return; try { setLogo(await toLogo(f)); } catch (err) { setMsg(err.message); } };
  const save = async (body) => {
    setBusy(true); setMsg('');
    try { const b = await saveBranding(body); setBrand(b); setLogo(undefined); setMsg('Saved. Reload the report to see it.'); onSaved?.(); } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  if (!brand) return null;
  const preview = logo ?? brand.logoUrl;
  return (
    <section className="bg-white rounded-3xl border border-brand-100 p-5 shadow-card">
      <h2 className="text-[11px] font-extrabold uppercase tracking-widest text-ink-muted flex items-center gap-1.5"><Palette size={14} /> Your branding</h2>
      <p className="text-xs text-ink-soft mt-1.5">Your agency name and logo on client reports, report emails and attestations. &quot;Powered by Web Monitor&quot; stays small at the bottom.</p>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Agency name" maxLength={60} className="mt-3 w-full rounded-xl border border-brand-100 px-3 py-2 text-sm" />
      <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="agency-website.com" className="mt-2 w-full rounded-xl border border-brand-100 px-3 py-2 text-sm" />
      <div className="mt-2 flex items-center gap-3">
        {preview ? <img src={preview} alt="Logo preview" className="h-10 w-auto max-w-[140px] object-contain rounded-lg border border-brand-100 bg-white p-1" /> : <span className="text-xs text-ink-muted">No logo</span>}
        <label className="text-xs font-bold text-brand-700 cursor-pointer hover:underline">Upload logo<input type="file" accept="image/png,image/jpeg,image/webp" onChange={pick} className="hidden" /></label>
        {preview && <button type="button" onClick={() => setLogo(null)} className="text-xs font-bold text-ink-muted hover:underline">Remove</button>}
      </div>
      <button type="button" disabled={busy} onClick={() => save({ name, website, ...(logo !== undefined ? { logo } : {}) })} className="btn-primary w-full justify-center mt-3">{busy ? 'Saving…' : 'Save branding'}</button>
      {msg && <p className="text-xs text-ink-muted mt-2">{msg}</p>}
    </section>
  );
};

export default BrandingPanel;
