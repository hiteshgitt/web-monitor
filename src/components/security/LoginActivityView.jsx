import React from 'react';

const when = (iso) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const LABEL = { admin_created: 'Administrator created', admin_granted: 'Made administrator', plugin_installed: 'Plugin installed', plugin_activated: 'Plugin activated', plugin_deactivated: 'Plugin deactivated', plugin_deleted: 'Plugin deleted', theme_installed: 'Theme installed', theme_switched: 'Theme switched' };
const Stat = ({ label, value, warn }) => (
  <div className="rounded-xl bg-canvas px-3 py-2.5 print:border print:border-brand-100">
    <div className="text-[10px] font-extrabold uppercase tracking-widest text-ink-muted">{label}</div>
    <div className={`text-xl font-extrabold tabular-nums ${warn ? 'text-rose-600' : 'text-ink'}`}>{value}</div>
  </div>
);

// Failed and successful logins, top attacking IPs, admin logins and admin / plugin / theme changes (WordPress 1.8.0+).
const LoginActivityView = ({ data }) => (
  <div className="space-y-4">
    <div className="grid grid-cols-2 sm:grid-cols-4 print:grid-cols-4 gap-2">
      <Stat label="Failed logins (24 h)" value={data.failed24h} warn={data.failed24h >= 20} />
      <Stat label={`Failed logins (${data.days} d)`} value={data.failed} />
      <Stat label="Successful logins" value={data.logins} />
      <Stat label="Admin changes" value={data.adminChanges} warn={data.adminChanges > 0} />
    </div>
    {data.topIps.length > 0 && (
      <div>
        <div className="text-[11px] font-extrabold uppercase tracking-widest text-ink-muted">Most failed logins from</div>
        <ul className="mt-1 text-sm space-y-0.5">{data.topIps.map((r) => <li key={r.ip}><span className="font-mono">{r.ip}</span> · {r.n}</li>)}</ul>
      </div>
    )}
    {data.adminLogins.length > 0 && (
      <div>
        <div className="text-[11px] font-extrabold uppercase tracking-widest text-ink-muted">Recent administrator logins</div>
        <ul className="mt-1 text-sm space-y-0.5">{data.adminLogins.map((r) => <li key={`${r.at}-${r.user}`}>{when(r.at)} · <b>{r.user}</b>{r.ip ? <> from <span className="font-mono">{r.ip}</span></> : null}</li>)}</ul>
      </div>
    )}
    {data.changes.length > 0 && (
      <div>
        <div className="text-[11px] font-extrabold uppercase tracking-widest text-ink-muted">Admin, plugin and theme changes</div>
        <ul className="mt-1 text-sm space-y-0.5">{data.changes.map((r) => <li key={`${r.at}-${r.type}-${r.detail}`}>{when(r.at)} · {LABEL[r.type] || r.type}{r.user ? <> · <b>{r.user}</b></> : null}{r.detail ? <> · <span className="font-mono text-[12px]">{r.detail}</span></> : null}</li>)}</ul>
      </div>
    )}
    <p className="text-[12px] text-ink-muted">Recorded by the Web Monitor WordPress plugin (1.8.0 or newer){data.wordfence ? ', plus Wordfence login records' : ''}. Kept 30 days. Passwords are never recorded.</p>
  </div>
);

export default LoginActivityView;
