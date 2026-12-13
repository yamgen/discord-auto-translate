import test from 'node:test';
import assert from 'node:assert/strict';

import { TranslationCache } from '../src/shared/cache.js';

test('TranslationCache evicts least recently used entries and refreshes on get', () => {
  const cache = new TranslationCache(2);
  cache.set('k1', 'v1');
  cache.set('k2', 'v2');

  // Touch k1 so k2 becomes least recently used
  assert.equal(cache.get('k1'), 'v1');

  cache.set('k3', 'v3');
  assert.equal(cache.size, 2);
  assert.equal(cache.has('k2'), false);
  assert.equal(cache.get('k1'), 'v1');
  assert.equal(cache.get('k3'), 'v3');

  cache.clear();
  assert.equal(cache.size, 0);
});
