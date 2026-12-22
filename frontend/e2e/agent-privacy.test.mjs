import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterAgentBreadcrumb,
  filterAgentRequest,
  isAgentUrl,
} from '../src/utils/agent-privacy.ts';

test('Sentry and PostHog network filters drop agent traffic', () => {
  for (const url of [
    'https://example.test/agent/analysis?private=synthetic',
    '/api/agent/matches',
    '/agent',
  ]) {
    const request = { url, body: 'synthetic private question' };
    assert.equal(isAgentUrl(url), true);
    assert.equal(filterAgentBreadcrumb({ data: request }), null);
    assert.equal(filterAgentRequest({ name: url, body: request.body }), null);
  }
  const other = { url: '/agents-directory' };
  const network = { name: other.url };
  assert.equal(filterAgentRequest(network), network);
  assert.deepEqual(filterAgentBreadcrumb({ data: other }), { data: other });
  assert.equal(
    filterAgentBreadcrumb({ data: { url: '/telegram/link' } }),
    null,
  );
});
