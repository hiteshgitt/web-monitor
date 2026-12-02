import { test } from 'node:test';
import assert from 'node:assert/strict';
import { badgeSvg } from '../src/lib/badge.js';

test('badge wording follows what was assessed and the attestation state', () => {
  const base = { state: 'valid', rsAssessed: true, issuedAt: '2026-12-02T10:00:00Z', uptime: 99.9, host: 'ruyalab.com' };
  const ok = badgeSvg(base);
  assert.match(ok, /SECURITY CHECKED/); assert.match(ok, /RuyaShield/); assert.match(ok, /Verified 2 Dec 2026/); assert.match(ok, /99\.9% uptime/);
  assert.doesNotMatch(ok, /Secured|Protected/);
  const noRs = badgeSvg({ ...base, rsAssessed: false });
  assert.match(noRs, /SECURITY ASSESSED/); assert.doesNotMatch(noRs, />RuyaShield</);
  assert.match(badgeSvg({ ...base, state: 'revoked' }), /Attestation revoked/);
  assert.match(badgeSvg({ ...base, state: 'expired', theme: 'light' }), /Attestation expired/);
  assert.match(badgeSvg({ ...base, host: '<script>' }), /&lt;script&gt;/);
});
