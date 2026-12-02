import React, { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { fetchSecurityActivity } from '../../services/report';
import LoginActivityView from './LoginActivityView';

const LoginActivityPanel = ({ siteId }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { fetchSecurityActivity(siteId).then(setData).catch((e) => setError(e.message)); }, [siteId]);
  const empty = data && !data.failed && !data.logins && !data.changes.length;
  return (
    <div className="bg-white rounded-2xl shadow-card border border-brand-100 overflow-hidden">
      <div className="px-8 py-6 border-b border-brand-100 bg-linear-to-r from-gray-50 to-white">
        <h3 className="text-sm font-extrabold text-ink uppercase tracking-widest flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-brand-50 flex items-center justify-center text-brand-600"><KeyRound size={20} /></div>
          Logins and admin activity
        </h3>
      </div>
      <div className="p-8">
        {error && <p className="text-sm text-bad">{error}</p>}
        {!data && !error && <p className="text-sm text-ink-muted">Loading…</p>}
        {empty && <p className="text-sm text-ink-muted">No login or admin activity recorded yet. Update the Web Monitor plugin to 1.8.0 or newer to start recording it.</p>}
        {data && !empty && <LoginActivityView data={data} />}
      </div>
    </div>
  );
};

export default LoginActivityPanel;
