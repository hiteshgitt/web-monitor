import test from 'node:test';
import assert from 'node:assert/strict';
import { clarityLinks, fetchClarity, frustrationAlert, parseProjectId, summarize } from '../src/lib/clarity.js';
import { visitorExperience } from '../src/lib/report.js';

// "Traffic" as documented (counts as strings); the other metrics in the shape Clarity is known to send.
const RAW = [
  { metricName: 'Traffic', information: [{ totalSessionCount: '1200', totalBotSessionCount: '80', distantUserCount: '950', PagesPerSessionPercentage: 2.31 }] },
  { metricName: 'ScrollDepth', information: [{ averageScrollDepth: 61.4 }] },
  { metricName: 'EngagementTime', information: [{ totalTime: 310, activeTime: 95 }] },
  { metricName: 'RageClickCount', information: [{ sessionsCount: '36', sessionsWithMetricPercentage: 3, sessionsWithoutMetricPercentage: 97 }] },
  { metricName: 'Dead Click Count', information: [{ sessionsCount: '120', sessionsWithMetricPercentage: 10 }] },
  { metricName: 'ScriptErrorCount', information: [{ sessionsCount: '6', sessionsWithMetricPercentage: 0.5 }] },
  { metricName: 'PopularPages', information: [{ url: 'https://shop.example/a', visitsCount: '40' }, { url: 'https://shop.example/', visitsCount: '400' }] },
];

test('summarize: documented Traffic fields, loose names for the rest, pages by visits', () => {
  const s = summarize(RAW, new Date('2026-12-17T10:00:00Z'));
  assert.equal(s.sessions, 1200);
  assert.equal(s.users, 950);
  assert.equal(s.pagesPerSession, 2.31);
  assert.equal(s.scrollDepth, 61.4);
  assert.equal(s.activeSec, 95);
  assert.deepEqual(s.rageClicks, { sessions: 36, percent: 3 });
  assert.deepEqual(s.deadClicks, { sessions: 120, percent: 10 });
  assert.equal(s.scriptErrors.percent, 0.5);
  assert.equal(s.quickbacks, null);
  assert.deepEqual(s.topPages.map((p) => p.visits), [400, 40]);
  assert.ok(s.metricNames.includes('deadclickcount'));
});

test('summarize: an empty or odd answer gives nulls, not a crash', () => {
  const s = summarize([{ metricName: 'Traffic', information: [] }, null, { foo: 1 }]);
  assert.equal(s.sessions, null);
  assert.deepEqual(s.topPages, []);
  assert.equal(summarize(null).sessions, null);
  // A real answer for a project without visits: zero counts, null averages.
  const empty = summarize([{ metricName: 'ScrollDepth', information: [{ averageScrollDepth: null }] },
    { metricName: 'Traffic', information: [{ totalSessionCount: 0, distinctUserCount: 0, pagesPerSessionPercentage: null }] }]);
  assert.equal(empty.sessions, 0);
  assert.equal(empty.scrollDepth, null);
  assert.equal(empty.pagesPerSession, null);
});

test('project id from an id or any project link; links to heatmaps and recordings', () => {
  assert.equal(parseProjectId('https://clarity.microsoft.com/projects/view/AbC123xyz/dashboard?date=Last%203%20days'), 'abc123xyz');
  assert.equal(parseProjectId('abc123xyz'), 'abc123xyz');
  assert.equal(parseProjectId('not a project!'), null);
  assert.equal(clarityLinks('abc123xyz').recordings, 'https://clarity.microsoft.com/projects/view/abc123xyz/impressions');
  assert.equal(clarityLinks(null), null);
});

test('fetchClarity: bearer token, and clear messages for 401 and 429', async () => {
  let seen;
  const ok = async (url, init) => { seen = { url, auth: init.headers.Authorization }; return new Response(JSON.stringify(RAW), { status: 200 }); };
  await fetchClarity('tok-123', 1, ok);
  assert.equal(seen.url, 'https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=1');
  assert.equal(seen.auth, 'Bearer tok-123');
  await assert.rejects(fetchClarity('x', 1, async () => new Response('', { status: 401 })), /rejected the token/);
  await assert.rejects(fetchClarity('x', 1, async () => new Response('', { status: 429 })), /daily limit/);
});

test('frustration alert: rage or dead clicks at least doubled, on enough sessions and history', () => {
  const site = { id: 's', owner_id: 'u', name: 'Shop' };
  const before = [1, 2, 1.5].map((p) => ({ rageClicks: { percent: p }, deadClicks: { percent: 2 } }));
  assert.match(frustrationAlert(site, { sessions: 500, rageClicks: { percent: 6 }, deadClicks: { percent: 2 } }, before).title, /Rage clicks up on Shop/);
  assert.equal(frustrationAlert(site, { sessions: 500, rageClicks: { percent: 3 } }, before), null);           // not doubled
  assert.equal(frustrationAlert(site, { sessions: 20, rageClicks: { percent: 9 } }, before), null);            // too few sessions
  assert.equal(frustrationAlert(site, { sessions: 500, rageClicks: { percent: 9 } }, before.slice(0, 2)), null); // too little history
});

test('report: Clarity days summed and averaged over the period', () => {
  const v = visitorExperience({ connected: true, links: null, history: [
    { day: 'a', sessions: 100, users: 80, scrollDepth: 60, rageClicks: { percent: 2 }, deadClicks: { percent: 4 }, topPages: [] },
    { day: 'b', sessions: 300, users: 200, scrollDepth: 50, rageClicks: { percent: 4 }, deadClicks: null, topPages: [{ url: '/', visits: 9 }] },
  ] });
  assert.equal(v.sessions, 400);
  assert.equal(v.rageClicks, 3);
  assert.equal(v.deadClicks, 4);
  assert.equal(v.scrollDepth, 55);
  assert.equal(v.topPages[0].url, '/');
  assert.equal(visitorExperience({ connected: false }), null);
  assert.deepEqual(visitorExperience({ connected: true, history: [], links: null }), { connected: true, days: 0, links: null });
});

test('report "Since…": the start must be a real time in the last 90 days, not in the future', async () => {
  const { parseSince, MIN_UPTIME_CHECKS } = await import('../src/lib/report.js');
  const now = new Date('2026-12-17T12:00:00Z');
  assert.equal(parseSince('2026-12-17T10:30:00.000Z', now).toISOString(), '2026-12-17T10:30:00.000Z');
  assert.throws(() => parseSince('2026-12-18T10:00:00Z', now), /future/);
  assert.throws(() => parseSince('2026-08-01T10:00:00Z', now), /90 days/);
  assert.throws(() => parseSince('yesterday', now), /valid/);
  assert.throws(() => parseSince('', now), /valid/);
  assert.equal(MIN_UPTIME_CHECKS, 60);
});
