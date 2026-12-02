import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gigwChecks } from '../src/lib/gigw.js';

const st = (r) => Object.fromEntries([...r].reverse().map((c) => [c.id, c.status]));

test('a well-built government home page passes the visible GIGW checkpoints', () => {
  const home = { url: 'https://example.gov.in/', html: `<html lang="en"><head><title>Department of Example</title><meta name="description" content="x"></head><body>
    <img src="e.png" alt="State Emblem of India"><p>Department of Example, Government of India</p>
    <a href="/about">About Us</a> <a href="/contact">Contact Us</a> <a href="/feedback">Feedback</a> <a href="https://www.india.gov.in">National Portal of India</a>
    <a href="/help">Help</a> <a href="/sitemap">Sitemap</a> <a href="/terms">Terms &amp; Conditions</a> <a href="/copyright">Copyright Policy</a>
    <a href="/hyperlink">Hyperlinking Policy</a> <a href="/privacy">Privacy Policy</a> <a href="/hi">हिन्दी</a> <a href="https://x.com/dept">X</a>
    <a href="/r.pdf">Annual report (PDF, 2 MB)</a><table><tr><th>Year</th></tr></table><p>Last updated: 1 December 2026</p></body></html>` };
  const r = gigwChecks([home]);
  assert.equal(r.filter((c) => c.status !== 'pass').length, 0, JSON.stringify(r.filter((c) => c.status !== 'pass')));
});

test('a plain business site fails or needs review', () => {
  const r = gigwChecks([{ url: 'https://shop.example.com/', html: '<html><title>Shop</title><body><a href="/x.pdf">Brochure</a><p>Coming soon</p></body></html>' }]);
  const s = st(r);
  assert.equal(s.Q5, 'fail');
  assert.equal(s.Q21, 'review');
  assert.equal(s.Q6, 'fail');
  assert.equal(s.L8, 'fail');
  assert.equal(s.L10, 'fail');
});
