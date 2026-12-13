import { isSameLanguage, normalizeLangCode } from '../shared/text-utils.js';

const translatorCache = new Map();
let languageDetectorInstance = null;

function toBcp47ForChrome(lang) {
  const norm = normalizeLangCode(lang);
  if (norm === 'zh-CN') return 'zh';
  if (norm === 'zh-TW') return 'zh-Hant';
  return norm;
}

/**
 * Inspect whether Chrome's built-in Translator and LanguageDetector APIs exist in this browser.
 */
export function getChromeTranslatorCapabilities() {
  const hasTranslator = typeof globalThis.Translator !== 'undefined'
    && typeof globalThis.Translator?.availability === 'function'
    && typeof globalThis.Translator?.create === 'function';
  const hasLanguageDetector = typeof globalThis.LanguageDetector !== 'undefined'
    && typeof globalThis.LanguageDetector?.availability === 'function'
    && typeof globalThis.LanguageDetector?.create === 'function';

  return {
    supported: hasTranslator && hasLanguageDetector,
    hasTranslator,
    hasLanguageDetector,
  };
}

async function getLanguageDetector(allowDownload) {
  if (languageDetectorInstance) {
    return languageDetectorInstance;
  }
  const caps = getChromeTranslatorCapabilities();
  if (!caps.hasLanguageDetector) return null;

  const availability = await globalThis.LanguageDetector.availability();
  if (availability === 'unavailable') return null;
  if (!allowDownload && availability !== 'available') return null;

  languageDetectorInstance = await globalThis.LanguageDetector.create();
  return languageDetectorInstance;
}

async function getTranslator(sourceLanguage, targetLanguage, allowDownload) {
  const key = `${sourceLanguage}->${targetLanguage}`;
  if (translatorCache.has(key)) {
    return translatorCache.get(key);
  }

  const caps = getChromeTranslatorCapabilities();
  if (!caps.hasTranslator) return null;

  const availability = await globalThis.Translator.availability({
    sourceLanguage,
    targetLanguage,
  });

  if (availability === 'unavailable') return null;
  if (!allowDownload && availability !== 'available') return null;

  const translator = await globalThis.Translator.create({
    sourceLanguage,
    targetLanguage,
  });
  translatorCache.set(key, translator);
  return translator;
}

/**
 * Attempt local translation via Chrome's built-in Translator API.
 * Returns null if unsupported or unavailable (so caller can fall back to Google Translate).
 */
export async function translateWithChromeBuiltIn(text, targetLang, { allowDownload = false } = {}) {
  const caps = getChromeTranslatorCapabilities();
  if (!caps.supported) {
    return null;
  }

  try {
    const detector = await getLanguageDetector(allowDownload);
    if (!detector) return null;

    const detections = await detector.detect(text);
    const top = Array.isArray(detections) ? detections[0] : null;
    if (!top || !top.detectedLanguage || top.detectedLanguage === 'und' || (top.confidence ?? 0) < 0.45) {
      return null;
    }

    const detectedLang = top.detectedLanguage;
    if (isSameLanguage(detectedLang, targetLang)) {
      return {
        translatedText: text,
        detectedLang,
        engine: 'chrome',
        skippedSameLang: true,
      };
    }

    const sourceLanguage = toBcp47ForChrome(detectedLang);
    const targetLanguage = toBcp47ForChrome(targetLang);

    const translator = await getTranslator(sourceLanguage, targetLanguage, allowDownload);
    if (!translator) return null;

    const translatedText = await translator.translate(text);
    return {
      translatedText,
      detectedLang,
      engine: 'chrome',
      skippedSameLang: false,
    };
  } catch {
    return null;
  }
}

export function resetChromeTranslatorInstances() {
  for (const instance of translatorCache.values()) {
    try {
      instance?.destroy?.();
    } catch {
      // ignore cleanup failures
    }
  }
  translatorCache.clear();
  try {
    languageDetectorInstance?.destroy?.();
  } catch {
    // ignore
  }
  languageDetectorInstance = null;
}
