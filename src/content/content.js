import { ENGINE_MODES, MESSAGE_TYPES, STORAGE_KEY } from '../shared/constants.js';
import { TranslationCache } from '../shared/cache.js';
import { isTranslationActiveForContext, loadSettings, normalizeSettings } from '../shared/settings.js';
import {
  extractMessageText,
  hashText,
  isMeaningfullyDifferent,
  isSameLanguage,
  restorePlaceholders,
  shouldSkipTranslation,
} from '../shared/text-utils.js';
import {
  getChromeTranslatorCapabilities,
  translateWithChromeBuiltIn,
} from './chrome-translator.js';
import {
  ensureTranslationBox,
  findMessageContentElements,
  findTranslationBox,
  getDiscordPageContext,
  getMessageIdFromContentEl,
  isTranslatableMessageContentEl,
  removeAllTranslationBoxes,
  renderTranslationError,
  renderTranslationLoading,
  renderTranslationResult,
  setBrowserTranslateProtection,
  TRANSLATION_ATTR,
} from './discord-dom.js';

// Prevent duplicate initialization if somehow loaded twice
if (!globalThis.__DAT_CONTENT_INITIALIZED__) {
  globalThis.__DAT_CONTENT_INITIALIZED__ = true;
  init().catch((err) => {
    console.error('[Discord Auto Translate] Initialization failed:', err);
  });
}

async function init() {
  let settings = await loadSettings();
  let currentUrl = location.href;
  let currentContext = getDiscordPageContext(currentUrl, document);
  let active = isTranslationActiveForContext(settings, currentContext);

  // Local cache so virtual-scrolled Discord messages restore instantly without IPC round-trips
  const localCache = new TranslationCache(1000);
  // WeakMap tracks per-DOM-element translation state without writing attributes onto React nodes
  const elementState = new WeakMap();
  // Session-level dismissed messages (keyed by messageId)
  const dismissedMessageIds = new Set();
  // Elements waiting to be scanned / processed
  const pendingElements = new Set();
  let flushTimer = null;

  setBrowserTranslateProtection(settings.protectBrowserTranslate, document);

  const intersectionObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const el = entry.target;
        intersectionObserver.unobserve(el);
        processMessageElement(el).catch((err) => {
          console.debug('[Discord Auto Translate] Message processing error:', err);
        });
      }
    },
    {
      root: null,
      rootMargin: '300px 0px',
      threshold: 0,
    }
  );

  function scheduleElement(el) {
    if (!active || !el || !el.isConnected) return;
    if (!isTranslatableMessageContentEl(el)) return;
    pendingElements.add(el);
    if (!flushTimer) {
      flushTimer = setTimeout(flushPendingElements, 80);
    }
  }

  function flushPendingElements() {
    flushTimer = null;
    if (!active) {
      pendingElements.clear();
      return;
    }

    const batch = Array.from(pendingElements);
    pendingElements.clear();

    for (const el of batch) {
      if (!el.isConnected || !isTranslatableMessageContentEl(el)) continue;
      intersectionObserver.observe(el);
    }
  }

  function scanDocument() {
    if (!active) return;
    const elements = findMessageContentElements(document);
    for (const el of elements) {
      scheduleElement(el);
    }
  }

  async function requestTranslation(preparedText, { forceRefresh = false } = {}) {
    const targetLang = settings.targetLang;
    const engine = settings.engine;
    const textHash = hashText(preparedText);
    const cacheKey = TranslationCache.makeKey(targetLang, engine, textHash);

    if (!forceRefresh) {
      const cached = localCache.get(cacheKey);
      if (cached) {
        return { ok: true, ...cached, fromCache: true };
      }
    }

    // 1. Try Chrome Built-in Translator when engine is 'auto' or 'chrome'
    if (engine === ENGINE_MODES.AUTO || engine === ENGINE_MODES.CHROME) {
      const allowDownload = engine === ENGINE_MODES.CHROME;
      const chromeResult = await translateWithChromeBuiltIn(preparedText, targetLang, {
        allowDownload,
      });

      if (chromeResult) {
        localCache.set(cacheKey, chromeResult);
        return { ok: true, ...chromeResult, fromCache: false };
      }

      if (engine === ENGINE_MODES.CHROME) {
        const caps = getChromeTranslatorCapabilities();
        return {
          ok: false,
          error: caps.supported
            ? 'この言語ペアはChrome内蔵翻訳で利用できません'
            : 'このChromeバージョンは内蔵翻訳APIに未対応です（設定で「自動」または「Google翻訳」を選択してください）',
        };
      }
    }

    // 2. Fallback / primary: Google Translate via Background Service Worker
    try {
      const response = await chrome.runtime.sendMessage({
        type: MESSAGE_TYPES.TRANSLATE_TEXT,
        payload: {
          text: preparedText,
          targetLang,
        },
      });

      if (response?.ok) {
        const normalized = {
          translatedText: response.translatedText || '',
          detectedLang: response.detectedLang || '',
          engine: response.engine || 'google',
          skippedSameLang: false,
        };
        localCache.set(cacheKey, normalized);
        return { ok: true, ...normalized, fromCache: Boolean(response.fromCache) };
      }

      return {
        ok: false,
        error: response?.error || '翻訳リクエストに失敗しました',
      };
    } catch (err) {
      return {
        ok: false,
        error: err?.message || '拡張機能との通信に失敗しました（タブを再読み込みしてください）',
      };
    }
  }

  async function processMessageElement(el, { forceRefresh = false } = {}) {
    if (!active || !el || !el.isConnected) return;

    const messageId = getMessageIdFromContentEl(el);
    if (!messageId) return;

    if (!forceRefresh && dismissedMessageIds.has(messageId)) {
      return;
    }

    const { rawText, preparedText, placeholders } = extractMessageText(el, {
      skipCodeBlocks: settings.skipCodeBlocks,
    });

    const signature = `${settings.targetLang}|${settings.engine}|${settings.skipCodeBlocks}|${hashText(preparedText)}`;
    const prevState = elementState.get(el);

    if (!forceRefresh && prevState && prevState.signature === signature) {
      if (prevState.status === 'done' || prevState.status === 'skipped' || prevState.status === 'pending') {
        // Ensure box still exists if status was done
        if (prevState.status !== 'done' || findTranslationBox(el, messageId)) {
          return;
        }
      }
    }

    const skipCheck = shouldSkipTranslation(preparedText, settings.targetLang);
    if (skipCheck.skip) {
      elementState.set(el, { signature, status: 'skipped' });
      const existingBox = findTranslationBox(el, messageId);
      if (existingBox) existingBox.remove();
      return;
    }

    elementState.set(el, { signature, status: 'pending' });

    const targetLang = settings.targetLang;
    const engine = settings.engine;
    const cacheKey = TranslationCache.makeKey(targetLang, engine, hashText(preparedText));
    const hasLocalHit = !forceRefresh && localCache.has(cacheKey);

    const box = ensureTranslationBox(el, messageId, document);
    if (!box) return;

    if (!hasLocalHit) {
      renderTranslationLoading(box, document);
    }

    const response = await requestTranslation(preparedText, { forceRefresh });

    // Re-check liveness and whether settings/text changed while awaiting network
    if (!active || !el.isConnected || !box.isConnected) {
      return;
    }
    const currentState = elementState.get(el);
    if (!currentState || currentState.signature !== signature) {
      return;
    }

    if (!response.ok) {
      elementState.set(el, { signature, status: 'error' });
      renderTranslationError(
        box,
        response.error,
        {
          onRetry: () => {
            processMessageElement(el, { forceRefresh: true });
          },
          onDismiss: () => {
            dismissedMessageIds.add(messageId);
            box.remove();
          },
        },
        document
      );
      return;
    }

    if (response.skippedSameLang || isSameLanguage(response.detectedLang, settings.targetLang)) {
      elementState.set(el, { signature, status: 'skipped' });
      box.remove();
      return;
    }

    const restoredText = restorePlaceholders(response.translatedText, placeholders);
    if (!isMeaningfullyDifferent(rawText, restoredText)) {
      elementState.set(el, { signature, status: 'skipped' });
      box.remove();
      return;
    }

    elementState.set(el, { signature, status: 'done' });
    renderTranslationResult(
      box,
      {
        translatedText: restoredText,
        detectedLang: response.detectedLang,
        engine: response.engine,
      },
      {
        targetLang: settings.targetLang,
        showSourceLang: settings.showSourceLang,
        showEngineBadge: settings.showEngineBadge,
        onRetry: () => {
          processMessageElement(el, { forceRefresh: true });
        },
        onDismiss: () => {
          dismissedMessageIds.add(messageId);
          box.remove();
        },
      },
      document
    );
  }

  function isInsideExtensionBox(node) {
    if (!node) return false;
    const el = node.nodeType === 1 ? node : node.parentElement;
    return Boolean(el && typeof el.closest === 'function' && el.closest(`[${TRANSLATION_ATTR}="true"]`));
  }

  function handleUrlChangeIfNeeded() {
    if (location.href === currentUrl) return;
    currentUrl = location.href;
    currentContext = getDiscordPageContext(currentUrl, document);
    const nextActive = isTranslationActiveForContext(settings, currentContext);

    if (nextActive !== active) {
      active = nextActive;
      if (!active) {
        intersectionObserver.disconnect();
        pendingElements.clear();
        removeAllTranslationBoxes(document);
      } else {
        scanDocument();
      }
    } else if (active) {
      // New channel loaded while active: scan after Discord paints initial messages
      setTimeout(scanDocument, 150);
    }
  }

  function applyUpdatedSettings(nextSettings, { forceRetranslate = false } = {}) {
    const prev = settings;
    settings = normalizeSettings(nextSettings);
    currentContext = getDiscordPageContext(location.href, document);
    const nextActive = isTranslationActiveForContext(settings, currentContext);

    setBrowserTranslateProtection(settings.protectBrowserTranslate, document);

    const visualOrLogicChanged =
      forceRetranslate ||
      prev.targetLang !== settings.targetLang ||
      prev.engine !== settings.engine ||
      prev.skipCodeBlocks !== settings.skipCodeBlocks ||
      prev.showSourceLang !== settings.showSourceLang ||
      prev.showEngineBadge !== settings.showEngineBadge;

    active = nextActive;

    if (!active) {
      intersectionObserver.disconnect();
      pendingElements.clear();
      removeAllTranslationBoxes(document);
      return;
    }

    if (visualOrLogicChanged) {
      dismissedMessageIds.clear();
      removeAllTranslationBoxes(document);
      const elements = findMessageContentElements(document);
      for (const el of elements) {
        elementState.delete(el);
        scheduleElement(el);
      }
    } else {
      scanDocument();
    }
  }

  // Observe Discord's dynamic DOM updates (new messages, virtual scrolling, message edits)
  const mutationObserver = new MutationObserver((mutations) => {
    handleUrlChangeIfNeeded();
    if (!active) return;

    for (const mutation of mutations) {
      if (isInsideExtensionBox(mutation.target)) {
        continue;
      }

      if (mutation.type === 'childList') {
        for (let i = 0; i < mutation.addedNodes.length; i++) {
          const added = mutation.addedNodes[i];
          if (added.nodeType !== 1) continue;
          if (added.getAttribute?.(TRANSLATION_ATTR) === 'true') continue;

          const found = findMessageContentElements(added);
          for (const el of found) {
            scheduleElement(el);
          }
        }

        // Also detect edits inside an existing message-content element
        const targetEl = mutation.target.nodeType === 1 ? mutation.target : mutation.target.parentElement;
        const enclosingMsg = targetEl?.closest?.('[id^="message-content-"]');
        if (enclosingMsg && isTranslatableMessageContentEl(enclosingMsg)) {
          scheduleElement(enclosingMsg);
        }
      } else if (mutation.type === 'characterData') {
        const parentEl = mutation.target.parentElement;
        const enclosingMsg = parentEl?.closest?.('[id^="message-content-"]');
        if (enclosingMsg && isTranslatableMessageContentEl(enclosingMsg)) {
          scheduleElement(enclosingMsg);
        }
      }
    }
  });

  mutationObserver.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  window.addEventListener('popstate', handleUrlChangeIfNeeded);
  setInterval(handleUrlChangeIfNeeded, 600);

  // Sync settings changes pushed from popup or other tabs
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
    applyUpdatedSettings(changes[STORAGE_KEY].newValue);
  });

  // Respond to popup queries
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') return false;

    if (message.type === MESSAGE_TYPES.GET_PAGE_CONTEXT) {
      currentContext = getDiscordPageContext(location.href, document);
      sendResponse({
        ok: true,
        context: currentContext,
        active: isTranslationActiveForContext(settings, currentContext),
        chromeTranslator: getChromeTranslatorCapabilities(),
      });
      return false;
    }

    if (message.type === MESSAGE_TYPES.RETRANSLATE_PAGE) {
      localCache.clear();
      applyUpdatedSettings(settings, { forceRetranslate: true });
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === MESSAGE_TYPES.CLEAR_CACHE) {
      localCache.clear();
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });

  // Initial pass for messages already rendered on load
  if (active) {
    scanDocument();
  }
}
