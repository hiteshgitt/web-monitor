import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSlackUrl, isWebhookUrl, slackPayload } from '../src/lib/webhooks.js';

test('webhook URLs are validated', () => {
  assert.equal(isSlackUrl('https://hooks.slack.com/services/T000/B000/XXXXXXXX'), true);
  assert.equal(isSlackUrl('https://evil.com/hooks.slack.com/services/x'), false);
  assert.equal(isWebhookUrl('https://example.com/hook'), true);
  assert.equal(isWebhookUrl('http://example.com/hook'), false);
  assert.equal(isWebhookUrl('https://localhost/x'), false);
  assert.equal(isWebhookUrl('https://10.0.0.1/x'), false);
});

test('Slack payload groups alerts', () => {
  const one = slackPayload([{ title: 'Site down', body: 'No answer' }]);
  assert.equal(one.text, 'Site down');
  const many = slackPayload(Array.from({ length: 12 }, (_, i) => ({ title: `A${i}`, body: '' })));
  assert.equal(many.text, '12 Web Monitor alerts');
  assert.match(many.blocks[0].text.text, /and 2 more/);
});
