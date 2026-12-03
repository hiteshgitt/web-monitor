import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditHtml, summarize } from '../src/lib/accessibility.js';

const rules = (html) => auditHtml(html).map((i) => i.rule).sort();

test('an accessible page has no issues', () => {
  const ok = `<html lang="en"><head><title>Home</title><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>
    <a href="#main">Skip to content</a><main id="main"><h1>Welcome</h1><h2>Services</h2><h3>Web</h3>
    <img src="a.png" alt="Team photo"><img src="d.png" alt=""><a href="/about">About us</a>
    <a href="/x" aria-label="Twitter"><svg></svg></a><button><img src="s.svg" alt="Search"></button>
    <label for="e">Email</label><input id="e" type="email" autocomplete="email"><label>Name <input type="text"></label>
    <input type="hidden" name="t"><iframe title="Map" src="m"></iframe></main>
    <script>var x = '<img src=y>';</script></body></html>`;
  assert.deepEqual(rules(ok), []);
});

test('finds the common WCAG failures', () => {
  const bad = `<html><head><meta name="viewport" content="width=device-width, maximum-scale=1, user-scalable=no"></head><body>
    <h2>Start</h2><h4>Jump</h4><img src="a.png"><a href="/p"></a><a href="/q">Read more</a><button><i class="icon"></i></button>
    <input type="text" placeholder="Your email"><select></select><iframe src="v"></iframe><input type="image" src="go.png">
    <div id="dup"></div><span id="dup"></span><label for="dup">X</label></body></html>`;
  assert.deepEqual(rules(bad), ['button-name', 'bypass', 'duplicate-id', 'frame-title', 'heading-order', 'html-lang', 'img-alt', 'input-image-alt', 'label', 'link-name', 'link-text', 'meta-viewport', 'page-has-h1', 'page-title']);
  assert.equal(auditHtml(bad).find((i) => i.rule === 'label').count, 2);
});

test('summary scores, maps criteria and never passes what was not checked', () => {
  const s = summarize([{ url: 'https://s/', issues: auditHtml('<html lang="en"><title>T</title><main><h1>x</h1><img src="a"></main></html>') }]);
  assert.equal(s.score, 92);
  assert.equal(s.issues[0].wcag, '1.1.1');
  assert.equal(s.criteria.find((c) => c.wcag === '1.1.1').status, 'fail');
  assert.equal(s.criteria.find((c) => c.wcag === '3.1.1').status, 'pass');
  assert.equal(s.criteria.find((c) => c.wcag === '1.4.3').status, 'not_checked');
  assert.deepEqual(s.criteria.map((c) => c.wcag).slice(0, 3), ['1.1.1', '1.3.1', '1.3.5']);
});

test('browser results fill contrast, reflow, focus and keyboard', async () => {
  const { summarize: sum } = await import('../src/lib/accessibility.js');
  const page = { url: 'https://s/', issues: [] };
  const rendered = [{ url: 'https://s/', contrast: { failures: 2, examples: ['footer: 3.82'] }, reflow: { ok: true, overflowPx: 0 },
    focus: { checked: 12, missing: 0, examples: [] }, keyboard: { trap: false, reached: 12, focusable: 20 } }];
  const s = sum([page], rendered);
  const c = Object.fromEntries(s.criteria.map((x) => [x.wcag, x]));
  assert.equal(c['1.4.3'].status, 'fail');
  assert.equal(c['1.4.10'].status, 'pass');
  assert.equal(c['2.4.7'].status, 'pass');
  assert.equal(c['2.1.2'].status, 'pass');
  assert.equal(c['2.1.1'].status, 'review');
  assert.match(c['2.1.1'].note, /12 of 20/);
  assert.equal(s.issues[0].rule, 'color-contrast');
  assert.equal(s.score, 94);
  const none = sum([page], [{ url: 'https://s/', error: 'HTTP 503' }]);
  assert.equal(Object.fromEntries(none.criteria.map((x) => [x.wcag, x.status]))['1.4.3'], 'not_checked');
});

test('when the browser check cannot run, the reason is shown', async () => {
  const { summarize: sum } = await import('../src/lib/accessibility.js');
  const s = sum([{ url: 'https://s/', issues: [] }], null, "RuyaShield answered 502 (scan_failed): Executable doesn't exist");
  const c = s.criteria.find((x) => x.wcag === '1.4.3');
  assert.equal(c.status, 'not_checked');
  assert.match(c.note, /Executable doesn't exist/);
});

test('axe-core violations become issues, without double counting markup rules', async () => {
  const { summarize: sum, wcagFromTag } = await import('../src/lib/accessibility.js');
  assert.equal(wcagFromTag('wcag143'), '1.4.3');
  assert.equal(wcagFromTag('wcag1410'), '1.4.10');
  assert.equal(wcagFromTag('wcag412'), '4.1.2');
  const rendered = [{ url: 'https://s/', contrast: { failures: 0, examples: [] }, reflow: { ok: true, overflowPx: 0 }, focus: { checked: 3, missing: 0, examples: [] }, keyboard: { trap: false, reached: 3, focusable: 3 },
    axe: [{ id: 'aria-required-children', impact: 'critical', help: 'Certain ARIA roles must contain particular children', wcag: ['wcag131'], nodes: 2, examples: ['ul[role=menu]'] },
      { id: 'image-alt', impact: 'critical', help: 'Images must have alternate text', wcag: ['wcag111'], nodes: 4, examples: [] }] }];
  const s = sum([{ url: 'https://s/', issues: [] }], rendered);
  assert.deepEqual(s.issues.map((i) => i.rule), ['axe-aria-required-children']);
  assert.equal(s.criteria.find((c) => c.wcag === '1.3.1').status, 'fail');
});
