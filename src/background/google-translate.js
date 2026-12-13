import { splitIntoChunks } from '../shared/text-utils.js';

const GOOGLE_TRANSLATE_ENDPOINT = 'https://translate.googleapis.com/translate_a/single';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Parse Google Translate `translate_a/single` JSON response.
 */
export function parseGoogleTranslateResponse(data) {
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new Error('Unexpected Google Translate response format');
  }

  const segments = [];
  for (const part of data[0]) {
    if (Array.isArray(part) && typeof part[0] === 'string') {
      segments.push(part[0]);
    }
  }

  const translatedText = segments.join('');
  const detectedLang = typeof data[2] === 'string' ? data[2] : '';

  return {
    translatedText,
    detectedLang,
  };
}

async function fetchSingleChunk(chunk, targetLang, options) {
  const {
    fetchImpl = globalThis.fetch,
    maxRetries = 2,
    baseDelayMs = 800,
    sourceLang = 'auto',
  } = options;

  const params = new URLSearchParams({
    client: 'gtx',
    sl: sourceLang,
    tl: targetLang,
    dt: 't',
    q: chunk,
  });

  const url = `${GOOGLE_TRANSLATE_ENDPOINT}?${params.toString()}`;

  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
      });

      if (response.status === 429 || response.status >= 500) {
        const err = new Error(`Google Translate HTTP ${response.status}`);
        err.status = response.status;
        err.retryable = true;
        throw err;
      }

      if (!response.ok) {
        const err = new Error(`Google Translate HTTP ${response.status}`);
        err.status = response.status;
        err.retryable = false;
        throw err;
      }

      const data = await response.json();
      return parseGoogleTranslateResponse(data);
    } catch (err) {
      lastError = err;
      const isRetryable = err?.retryable !== false;
      if (!isRetryable || attempt >= maxRetries) {
        break;
      }
      const delay = baseDelayMs * Math.pow(2, attempt);
      await sleep(delay);
    }
  }

  throw lastError || new Error('Google Translate request failed');
}

/**
 * Translate text using Google Translate's keyless public endpoint.
 * Long texts are split safely along paragraph boundaries.
 */
export async function translateWithGoogle(text, targetLang, options = {}) {
  const chunks = splitIntoChunks(text, options.maxChunkLength || 1400);
  if (chunks.length === 0) {
    return { translatedText: '', detectedLang: '', engine: 'google' };
  }

  const translatedChunks = [];
  let detectedLang = '';

  for (const chunk of chunks) {
    const result = await fetchSingleChunk(chunk, targetLang, options);
    translatedChunks.push(result.translatedText);
    if (!detectedLang && result.detectedLang) {
      detectedLang = result.detectedLang;
    }
  }

  return {
    translatedText: translatedChunks.join('\n'),
    detectedLang,
    engine: 'google',
  };
}
