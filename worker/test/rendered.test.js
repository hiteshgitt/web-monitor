import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderedA11y } from '../src/lib/ruyashield.js';

const env = { RUYASHIELD_HANDOFF_SECRET: 's'.repeat(32), RUYASHIELD_URL: 'https://rs.example', RUYASHIELD_HANDOFF: '1' };

test('rendered checks: submit, poll until done, or report the failure', async (t) => {
  const answers = [[202, { job: 'j1' }], [200, { status: 'queued' }], [200, { status: 'done', results: [{ url: 'u' }] }]];
  t.mock.method(globalThis, 'fetch', async () => { const [status, body] = answers.shift(); return new Response(JSON.stringify(body), { status }); });
  const ok = await renderedA11y(env, ['https://s/'], { pollMs: 1, maxMs: 1000 });
  assert.deepEqual(ok, { results: [{ url: 'u' }] });

  const fail = [[202, { job: 'j2' }], [200, { status: 'failed', error: "Executable doesn't exist" }]];
  globalThis.fetch.mock.mockImplementation(async () => { const [status, body] = fail.shift(); return new Response(JSON.stringify(body), { status }); });
  assert.match((await renderedA11y(env, ['https://s/'], { pollMs: 1, maxMs: 1000 })).error, /Executable doesn't exist/);

  globalThis.fetch.mock.mockImplementation(async () => new Response('bad gateway', { status: 502 }));
  assert.equal((await renderedA11y(env, ['https://s/'], { pollMs: 1, maxMs: 1000 })).error, 'RuyaShield answered 502');
});
