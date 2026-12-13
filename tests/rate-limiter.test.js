import test from 'node:test';
import assert from 'node:assert/strict';

import { RateLimiter } from '../src/background/rate-limiter.js';

test('RateLimiter enforces maxConcurrent and deduplicates identical in-flight keys', async () => {
  const limiter = new RateLimiter({ maxConcurrent: 2, minIntervalMs: 0 });
  let running = 0;
  let peakRunning = 0;
  let executions = 0;

  const makeTask = (val) => async () => {
    executions += 1;
    running += 1;
    peakRunning = Math.max(peakRunning, running);
    await new Promise((r) => setTimeout(r, 20));
    running -= 1;
    return val;
  };

  const p1 = limiter.enqueue(makeTask('A'), 'key-a');
  const p2 = limiter.enqueue(makeTask('A-dup'), 'key-a'); // deduped with p1
  const p3 = limiter.enqueue(makeTask('B'), 'key-b');
  const p4 = limiter.enqueue(makeTask('C'), 'key-c');

  const results = await Promise.all([p1, p2, p3, p4]);
  assert.deepEqual(results, ['A', 'A', 'B', 'C']);
  assert.equal(executions, 3);
  assert.ok(peakRunning <= 2, `Expected peak concurrency <= 2, got ${peakRunning}`);
});
