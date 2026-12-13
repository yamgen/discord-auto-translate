import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseGoogleTranslateResponse,
  translateWithGoogle,
} from '../src/background/google-translate.js';

test('parseGoogleTranslateResponse combines segments and extracts detected language', () => {
  const raw = [
    [
      ['こんにちは、', 'Hello, ', null, null, 1],
      ['世界！', 'world!', null, null, 1],
    ],
    null,
    'en',
  ];

  assert.deepEqual(parseGoogleTranslateResponse(raw), {
    translatedText: 'こんにちは、世界！',
    detectedLang: 'en',
  });
});

test('translateWithGoogle retries on HTTP 429 and succeeds on retry', async () => {
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    if (calls === 1) {
      return { ok: false, status: 429 };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return [[['テスト成功', 'Test passed']], null, 'en'];
      },
    };
  };

  const res = await translateWithGoogle('Test passed', 'ja', {
    fetchImpl: mockFetch,
    maxRetries: 2,
    baseDelayMs: 5,
  });

  assert.equal(calls, 2);
  assert.equal(res.translatedText, 'テスト成功');
  assert.equal(res.detectedLang, 'en');
  assert.equal(res.engine, 'google');
});

test('translateWithGoogle does not retry non-retryable HTTP 400 errors', async () => {
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return { ok: false, status: 400 };
  };

  await assert.rejects(
    () =>
      translateWithGoogle('Bad request', 'ja', {
        fetchImpl: mockFetch,
        maxRetries: 2,
        baseDelayMs: 5,
      }),
    /HTTP 400/
  );
  assert.equal(calls, 1);
});
