import assert from 'node:assert/strict';
import test from 'node:test';
import { ContextDevClient } from '../src/services/contextDev.mjs';

test('Live smoke test: Context.dev keyless POST /v1/web/scrape and POST /v1/search', async () => {
  const client = new ContextDevClient();
  assert.equal(client.mode, 'keyless');

  const scrape = await client.scrapePage('https://example.com', { mainContentOnly: true });
  assert.equal(scrape.ok, true, `Expected live scrape ok, got: ${scrape.errorMessage}`);
  assert.ok(scrape.markdown.length > 20, 'Expected non-empty Markdown from Context.dev scrape');
  assert.match(scrape.markdown, /documentation examples|example-domains|Example Domain/i);

  const search = await client.searchWeb('linear.app pricing', { indexId: 'web' });
  assert.equal(search.ok, true);
  assert.ok(Array.isArray(search.results) && search.results.length > 0, 'Expected live web search results');
  assert.ok(search.results[0].url && search.results[0].title);
});
