import { test } from 'node:test';
import assert from 'node:assert/strict';
import { internalLinks, mixedContent, rdapExpiry, registrableDomain } from '../src/lib/siteChecks.js';
import { configFindings } from '../src/lib/ratings.js';

test('registrable domains', () => {
  assert.equal(registrableDomain('manavrachna-sports.srvx.in'), 'srvx.in');
  assert.equal(registrableDomain('shop.example.co.in'), 'example.co.in');
  assert.equal(registrableDomain('www.example.com'), 'example.com');
  assert.equal(registrableDomain('example.com'), 'example.com');
});

test('RDAP expiry, mixed content and internal links', () => {
  assert.equal(rdapExpiry({ events: [{ eventAction: 'registration', eventDate: '2020-01-01T00:00:00Z' }, { eventAction: 'expiration', eventDate: '2027-01-01T00:00:00Z' }] }), '2027-01-01T00:00:00.000Z');
  assert.equal(rdapExpiry({}), null);
  const html = '<img src="http://cdn.x/a.png"><script src="https://ok/a.js"></script><link rel="stylesheet" href="http://x/s.css"><link rel="canonical" href="http://x/">'
    + '<a href="/about">a</a><a href="https://other.com/">o</a><a href="/about#team">t</a><a href="/wp-admin/">w</a>';
  assert.deepEqual(mixedContent(html), ['http://cdn.x/a.png', 'http://x/s.css']);
  assert.deepEqual(internalLinks(html, new URL('https://site.com/')), ['https://site.com/about']);
});

test('domain expiry and mixed content become findings', () => {
  const f = configFindings({ missingHeaders: [], mixedContent: ['http://a'], domain: { name: 'x.com', daysLeft: 5 } });
  assert.deepEqual(f.map((x) => x.severity), ['medium', 'high']);
  assert.equal(configFindings({ domain: { name: 'x.com', daysLeft: 200 } }).length, 0);
});
