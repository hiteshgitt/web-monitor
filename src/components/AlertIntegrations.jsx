import React, { useEffect, useState } from 'react';
import { fetchAlertIntegrations, saveAlertIntegrations, testAlertIntegrations } from '../services/alerts';

// Slack incoming webhook and a signed JSON webhook for alerts. The webhook secret is shown once, when it is created.
const AlertIntegrations = () => {
  const [state, setState] = useState(null);
  const [slack, setSlack] = useState('');
  const [hook, setHook] = useState('');
  const [secret, setSecret] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { fetchAlertIntegrations().then((s) => { setState(s); setHook(s.webhookUrl || ''); }).catch((e) => setMsg(e.message)); }, []);
  const run = async (fn) => { setBusy(true); setMsg(''); try { await fn(); } catch (e) { setMsg(e.message); } finally { setBusy(false); } };
  const save = (body) => run(async () => { const s = await saveAlertIntegrations(body); setState(s); if (s.webhookSecret) setSecret(s.webhookSecret); setSlack(''); setMsg('Saved.'); });
  const test = () => run(async () => {
    const r = await testAlertIntegrations();
    setMsg([r.slack !== undefined && `Slack: ${r.slack ? 'sent' : 'failed'}`, r.webhook !== undefined && `Webhook: ${r.webhook ? `HTTP ${r.webhook}` : 'failed'}`].filter(Boolean).join(' · ') || 'Nothing is connected yet.');
  });
  if (!state) return null;
  return (
    <section>
      <div className="font-bold text-ink">Slack and webhooks</div>
      <p className="mt-1 text-[13px] text-ink-muted">The same alerts as push, grouped per minute. Your alert-type switches above apply here too.</p>
      <label className="block mt-3 text-[12px] font-bold text-ink-soft">Slack incoming webhook {state.slack && <span className="text-emerald-700">· connected</span>}</label>
      <div className="mt-1 flex gap-2">
        <input value={slack} onChange={(e) => setSlack(e.target.value)} placeholder={state.slack ? 'Connected (paste a new URL to replace)' : 'https://hooks.slack.com/services/…'} className="flex-1 min-w-0 rounded-xl border border-brand-100 px-3 py-2 text-sm" />
        <button type="button" disabled={busy || !slack} onClick={() => save({ slackWebhookUrl: slack })} className="btn-primary">Save</button>
        {state.slack && <button type="button" disabled={busy} onClick={() => save({ slackWebhookUrl: null })} className="btn-secondary">Remove</button>}
      </div>
      <label className="block mt-3 text-[12px] font-bold text-ink-soft">Webhook URL (JSON POST, signed)</label>
      <div className="mt-1 flex gap-2">
        <input value={hook} onChange={(e) => setHook(e.target.value)} placeholder="https://your-system.example/webmonitor" className="flex-1 min-w-0 rounded-xl border border-brand-100 px-3 py-2 text-sm" />
        <button type="button" disabled={busy || hook === (state.webhookUrl || '')} onClick={() => save({ webhookUrl: hook || null })} className="btn-primary">Save</button>
      </div>
      {secret && <p className="mt-2 text-[12px] text-ink-soft break-all">Signing secret (shown once): <code className="font-mono text-ink">{secret}</code>. Verify <code>X-WebMonitor-Signature</code> = <code>sha256=HMAC(secret, timestamp + "." + body)</code>.</p>}
      <div className="mt-3 flex items-center gap-3">
        <button type="button" disabled={busy || (!state.slack && !state.webhookUrl)} onClick={test} className="btn-secondary">Send test alert</button>
        {msg && <span className="text-[12px] text-ink-muted">{msg}</span>}
      </div>
    </section>
  );
};

export default AlertIntegrations;
