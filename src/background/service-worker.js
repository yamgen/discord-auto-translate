import { DEFAULT_SETTINGS, MESSAGE_TYPES, STORAGE_KEY } from '../shared/constants.js';
import { TranslationCache } from '../shared/cache.js';
import { normalizeSettings } from '../shared/settings.js';
import { hashText } from '../shared/text-utils.js';
import { translateWithGoogle } from './google-translate.js';
import { RateLimiter } from './rate-limiter.js';

const cache = new TranslationCache(2000);
const rateLimiter = new RateLimiter({ maxConcurrent: 3, minIntervalMs: 120 });

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const existing = await chrome.storage.local.get(STORAGE_KEY);
    const normalized = normalizeSettings(existing?.[STORAGE_KEY] || DEFAULT_SETTINGS);
    await chrome.storage.local.set({ [STORAGE_KEY]: normalized });
  } catch (err) {
    console.error('[Discord Auto Translate] Failed to initialize settings:', err);
  }
});

async function handleTranslateText(payload) {
  const { text, targetLang } = payload || {};
  if (!text || typeof text !== 'string' || !targetLang) {
    return { ok: false, error: 'Invalid translation request' };
  }

  const key = TranslationCache.makeKey(targetLang, 'google', hashText(text));
  const cached = cache.get(key);
  if (cached) {
    return {
      ok: true,
      ...cached,
      fromCache: true,
    };
  }

  try {
    const result = await rateLimiter.enqueue(
      () => translateWithGoogle(text, targetLang),
      key
    );
    cache.set(key, result);
    return {
      ok: true,
      ...result,
      fromCache: false,
    };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || 'Translation failed',
      status: err?.status || null,
    };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') {
    return false;
  }

  if (message.type === MESSAGE_TYPES.TRANSLATE_TEXT) {
    handleTranslateText(message.payload).then(sendResponse);
    return true;
  }

  if (message.type === MESSAGE_TYPES.CLEAR_CACHE) {
    cache.clear();
    sendResponse({ ok: true, size: cache.size });
    return false;
  }

  if (message.type === MESSAGE_TYPES.GET_CACHE_STATS) {
    sendResponse({ ok: true, size: cache.size });
    return false;
  }

  return false;
});
