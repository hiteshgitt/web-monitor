import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native';
import { api } from '../api';
import { timeAgo } from '../metrics';
import { colors } from '../theme';
import { Panel } from '../ui';
import { styles } from './SecurityCards';

// 1.5.0: accessibility (WCAG / GIGW), attestation, logins and admin activity, backups and caching (Pro).

const useLoad = (path, session, onExpired, deps = []) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const fail = useCallback((err) => { if (err.status === 401) onExpired(); else setError(err.message); }, [onExpired]);
  const load = useCallback(() => {
    setLoading(true);
    return api(path, { token: session.token, timeoutMs: 30000 }).then((d) => { setData(d); setError(''); }).catch(fail).finally(() => setLoading(false));
  }, [path, session.token, fail]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, setData, error, setError, loading, load, fail };
};

const STATUS = { pass: [colors.good, colors.goodSoft, 'PASS'], fail: [colors.bad, colors.badSoft, 'FAIL'], review: [colors.warn, colors.warnSoft, 'REVIEW'], not_checked: [colors.inkMuted, '#eef0f8', 'NOT CHECKED'] };
const tone = (s) => (s >= 90 ? colors.good : s >= 70 ? colors.warn : colors.bad);
const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

export function AccessibilitySection({ siteId, session, onExpired }) {
  const { data, setData, error, setError, loading, fail } = useLoad(`/websites/${siteId}/accessibility`, session, onExpired);
  const [scanning, setScanning] = useState(false);
  const scan = async () => {
    setScanning(true); setError('');
    try { setData(await api(`/websites/${siteId}/accessibility/scan`, { method: 'POST', token: session.token, timeoutMs: 200000 })); } catch (err) { fail(err); } finally { setScanning(false); }
  };
  const failing = (data?.criteria || []).filter((c) => c.status === 'fail');
  const gigw = data?.gigw?.checks || [];
  return (
    <Panel
      title="Accessibility (WCAG 2.1 AA)"
      action={(
        <Pressable onPress={scan} disabled={scanning || loading} hitSlop={8}>
          <Text style={styles.link}>{scanning ? 'Scanning…' : 'Scan now'}</Text>
        </Pressable>
      )}
    >
      {scanning ? <Text style={styles.warn}>Scanning up to 5 pages and rendering two in a real browser. This takes about a minute; keep this screen open.</Text> : null}
      {loading && !data ? <ActivityIndicator color={colors.brand} style={styles.spinner} /> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {data && data.score == null ? <Text style={styles.body}>Not scanned yet. Scans run weekly, or tap Scan now.</Text> : null}
      {data?.score != null ? (
        <>
          <Text style={{ fontSize: 34, fontWeight: '800', color: tone(data.score) }}>{data.score}<Text style={{ fontSize: 14, color: colors.inkMuted }}> / 100</Text></Text>
          <Text style={styles.muted}>{data.pages} page{data.pages === 1 ? '' : 's'} checked · {timeAgo(data.checkedAt)}</Text>
          {data.issues.slice(0, 5).map((i) => (
            <View key={i.rule} style={[styles.item, i.impact === 'critical' && styles.itemBad]}>
              <View style={styles.meta}>
                <Text style={[styles.chip, { color: colors.bad, backgroundColor: colors.badSoft }]}>{String(i.impact).toUpperCase()}</Text>
                <Text style={styles.kicker}>WCAG {i.wcag} · {i.count} found</Text>
              </View>
              <Text style={styles.title}>{i.title}</Text>
              <Text style={styles.body}><Text style={styles.todo}>Fix: </Text>{i.fix}</Text>
            </View>
          ))}
          {data.issues.length > 5 ? <Text style={styles.muted}>…and {data.issues.length - 5} more in the web report.</Text> : null}
          <Text style={[styles.kicker, { marginTop: 12 }]}>WCAG criteria: {failing.length} failing</Text>
          {(data.criteria || []).filter((c) => c.status !== 'pass').map((c) => {
            const [fg, bg, label] = STATUS[c.status] || STATUS.not_checked;
            return (
              <View key={c.wcag} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
                <Text style={[styles.chip, { color: fg, backgroundColor: bg }]}>{label}</Text>
                <Text style={[styles.body, { flex: 1 }]}>{c.wcag} {c.name}{c.note ? ` · ${c.note}` : ''}</Text>
              </View>
            );
          })}
          {gigw.length ? <Text style={[styles.kicker, { marginTop: 12 }]}>GIGW 3.0: {gigw.filter((c) => c.status === 'pass').length} of {gigw.length} visible checkpoints met</Text> : null}
        </>
      ) : null}
    </Panel>
  );
}

export function AttestationCard({ siteId, session, onExpired }) {
  const { data, error, load, fail } = useLoad(`/websites/${siteId}/attestation`, session, onExpired);
  const [busy, setBusy] = useState(false);
  const issue = async () => {
    setBusy(true);
    try { await api(`/websites/${siteId}/attestation`, { method: 'POST', token: session.token, timeoutMs: 60000 }); await load(); } catch (err) { fail(err); } finally { setBusy(false); }
  };
  const latest = data?.latest;
  const valid = latest?.status === 'valid';
  return (
    <Panel title="Security attestation">
      {!data && !error ? <ActivityIndicator color={colors.brand} style={styles.spinner} /> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {latest ? (
        <View style={[styles.item, !valid && styles.itemMuted]}>
          <Text style={[styles.title, { color: valid ? colors.good : colors.inkMuted }]}>{valid ? `Valid until ${day(latest.validUntil)}` : latest.status === 'revoked' ? 'Revoked' : 'Expired'}</Text>
          <Text style={styles.muted}>Issued {day(latest.issuedAt)}</Text>
          {valid ? <Pressable onPress={() => Linking.openURL(latest.url)} hitSlop={6}><Text style={styles.link}>Open certificate ›</Text></Pressable> : null}
        </View>
      ) : null}
      {data && data.eligible ? (
        <Pressable onPress={issue} disabled={busy} style={styles.action}><Text style={styles.link}>{busy ? 'Issuing…' : valid ? 'Issue a new one' : 'Issue attestation'}</Text></Pressable>
      ) : null}
      {data && !data.eligible ? (
        <>
          <Text style={styles.strong}>Not yet: fix these first</Text>
          {(data.reasons || []).map((r) => <Text key={r} style={styles.body}>• {r}</Text>)}
        </>
      ) : null}
      <Text style={styles.note}>A Ruya Lab certificate of the automated assessment, valid 90 days. Not a CERT-In VAPT certificate.</Text>
    </Panel>
  );
}

const CHANGE = { admin_created: 'Administrator created', admin_granted: 'Made administrator', plugin_installed: 'Plugin installed', plugin_activated: 'Plugin activated', plugin_deactivated: 'Plugin deactivated', plugin_deleted: 'Plugin deleted', theme_installed: 'Theme installed', theme_switched: 'Theme switched' };
export function LoginActivityCard({ siteId, session, onExpired }) {
  const { data, error } = useLoad(`/websites/${siteId}/security-activity`, session, onExpired);
  const empty = data && !data.failed && !data.logins && !data.changes.length;
  return (
    <Panel title="Logins and admin activity">
      {!data && !error ? <ActivityIndicator color={colors.brand} style={styles.spinner} /> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {empty ? <Text style={styles.body}>Nothing recorded yet. Needs the Web Monitor plugin 1.8.0 or newer.</Text> : null}
      {data && !empty ? (
        <>
          <Text style={styles.body}><Text style={[styles.strong, data.failed24h >= 20 && { color: colors.bad }]}>{data.failed24h}</Text> failed logins in 24 h · {data.failed} in {data.days} days · {data.logins} successful</Text>
          {data.topIps.length ? <Text style={styles.muted}>Most failures from {data.topIps.slice(0, 3).map((r) => `${r.ip} (${r.n})`).join(', ')}</Text> : null}
          {data.changes.slice(0, 6).map((c) => (
            <Text key={`${c.at}-${c.type}-${c.detail}`} style={styles.body}>{timeAgo(c.at)} · {CHANGE[c.type] || c.type}{c.user ? ` · ${c.user}` : ''}{c.detail ? ` · ${c.detail}` : ''}</Text>
          ))}
        </>
      ) : null}
    </Panel>
  );
}

export function BackupCacheCard({ site }) {
  const b = site.backupStatus;
  const c = site.cacheStatus;
  if (!b && !c) return null;
  const bad = b && (b.state === 'none' || b.state === 'stale');
  return (
    <Panel title="Backups and caching">
      {b ? (
        <View style={[styles.item, bad && styles.itemBad]}>
          <Text style={[styles.title, bad && { color: colors.bad }]}>
            {b.state === 'none' ? 'No backup plugin is active' : b.state === 'unknown' ? `${b.plugin}: backs up from outside the site` : `${b.plugin}: last backup ${day(b.lastBackup)}`}
          </Text>
          {b.state === 'stale' ? <Text style={styles.body}>More than 7 days ago. Check the schedule and run a backup now.</Text> : null}
          {b.state === 'none' ? <Text style={styles.body}>Install a backup plugin (e.g. UpdraftPlus) that stores copies off the server, or confirm your host takes daily backups.</Text> : null}
        </View>
      ) : null}
      {c ? <Text style={styles.body}>Caching: {c.plugins.length ? c.plugins.join(', ') : 'no caching plugin'}{c.objectCache ? ' · object cache on' : ''}</Text> : null}
    </Panel>
  );
}
