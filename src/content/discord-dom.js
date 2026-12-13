import { parseDiscordUrl } from '../shared/settings.js';

export const TRANSLATION_ATTR = 'data-dat-translation';
export const MESSAGE_ID_ATTR = 'data-dat-message-id';
export const TRANSLATION_CLASS = 'dat-translation';

const NOTRANSLATE_META_SELECTOR = 'meta[name="google"][data-dat-managed="true"]';

/**
 * Extract the message ID from an element with id="message-content-<id>".
 */
export function getMessageIdFromContentEl(el) {
  if (!el || typeof el.id !== 'string') return null;
  const match = el.id.match(/^message-content-(\d+)$/);
  return match ? match[1] : null;
}

/**
 * Determine whether a `[id^="message-content-"]` element is a real message body
 * rather than a compact reply preview snippet.
 */
export function isTranslatableMessageContentEl(el) {
  if (!el || el.nodeType !== 1) return false;
  if (!getMessageIdFromContentEl(el)) return false;

  const className = typeof el.className === 'string' ? el.className : '';
  if (/repliedText/i.test(className)) {
    return false;
  }
  if (typeof el.closest === 'function' && el.closest('[class*="repliedMessage"]')) {
    return false;
  }

  // Must have a parent container so we can append a sibling without touching inner React nodes
  if (!el.parentElement) {
    return false;
  }

  return true;
}

/**
 * Find all translatable message-content elements within a root node (document or subtree).
 */
export function findMessageContentElements(root) {
  if (!root) return [];
  const results = [];

  if (root.nodeType === 1 && isTranslatableMessageContentEl(root)) {
    results.push(root);
  }

  if (typeof root.querySelectorAll === 'function') {
    const candidates = root.querySelectorAll('[id^="message-content-"]');
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (isTranslatableMessageContentEl(el)) {
        results.push(el);
      }
    }
  }

  return results;
}

/**
 * Safely locate an existing translation box belonging to `messageId` in the message container.
 * Never touches React-managed nodes.
 */
export function findTranslationBox(messageContentEl, messageId) {
  const container = messageContentEl?.parentElement;
  if (!container) return null;

  const children = container.children || [];
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (
      child.getAttribute?.(TRANSLATION_ATTR) === 'true' &&
      child.getAttribute?.(MESSAGE_ID_ATTR) === messageId
    ) {
      return child;
    }
  }
  return null;
}

/**
 * Create or reuse a React-safe sibling translation element appended to `messageContentEl.parentElement`.
 *
 * Why this avoids Discord's React crash:
 * - Never modifies, replaces, or wraps text nodes or elements owned by React.
 * - Appends a standalone element at the end of the `contents` container so React's
 *   `removeChild(reactNode)` and `insertBefore(newNode, reactNode)` remain 100% intact.
 * - Marks the node with `translate="no"` and `class="notranslate"` to prevent double translation.
 */
export function ensureTranslationBox(messageContentEl, messageId, doc = messageContentEl?.ownerDocument || document) {
  const container = messageContentEl?.parentElement;
  if (!container) return null;

  const existing = findTranslationBox(messageContentEl, messageId);
  if (existing) {
    return existing;
  }

  const box = doc.createElement('div');
  box.className = `${TRANSLATION_CLASS} notranslate`;
  box.setAttribute('translate', 'no');
  box.setAttribute(TRANSLATION_ATTR, 'true');
  box.setAttribute(MESSAGE_ID_ATTR, messageId);
  box.setAttribute('role', 'note');
  box.setAttribute('aria-label', 'Translated message');

  // Append at the end of the container so existing React children and their parentNode are untouched
  container.appendChild(box);
  return box;
}

/**
 * Render loading state inside our extension-owned translation box.
 */
export function renderTranslationLoading(box, doc = box?.ownerDocument || document) {
  if (!box) return;
  box.classList.remove('dat-state-ready', 'dat-state-error');
  box.classList.add('dat-state-loading');
  box.textContent = '';

  const span = doc.createElement('span');
  span.className = 'dat-loading-text';
  span.textContent = '翻訳中...';
  box.appendChild(span);
}

/**
 * Render translated text and optional metadata/actions inside our extension-owned translation box.
 */
export function renderTranslationResult(box, result, options = {}, doc = box?.ownerDocument || document) {
  if (!box) return;
  const {
    targetLang = 'ja',
    showSourceLang = true,
    showEngineBadge = false,
    onDismiss = null,
    onRetry = null,
  } = options;

  box.classList.remove('dat-state-loading', 'dat-state-error');
  box.classList.add('dat-state-ready');
  box.textContent = '';

  const body = doc.createElement('div');
  body.className = 'dat-translation-text';
  body.textContent = result.translatedText || '';
  box.appendChild(body);

  const hasMeta = (showSourceLang && result.detectedLang) || showEngineBadge || onDismiss || onRetry;
  if (hasMeta) {
    const footer = doc.createElement('div');
    footer.className = 'dat-translation-meta';

    const badges = doc.createElement('span');
    badges.className = 'dat-meta-badges';

    if (showSourceLang && result.detectedLang) {
      const langBadge = doc.createElement('span');
      langBadge.className = 'dat-lang-badge';
      langBadge.textContent = `${result.detectedLang.toUpperCase()} → ${targetLang.toUpperCase()}`;
      badges.appendChild(langBadge);
    }

    if (showEngineBadge && result.engine) {
      const engineBadge = doc.createElement('span');
      engineBadge.className = 'dat-engine-badge';
      engineBadge.textContent = result.engine === 'chrome' ? 'Local' : 'Google';
      badges.appendChild(engineBadge);
    }

    footer.appendChild(badges);

    if (onRetry || onDismiss) {
      const actions = doc.createElement('span');
      actions.className = 'dat-meta-actions';

      if (onRetry) {
        const retryBtn = doc.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'dat-action-btn';
        retryBtn.title = '再翻訳';
        retryBtn.textContent = '↻';
        retryBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          onRetry();
        });
        actions.appendChild(retryBtn);
      }

      if (onDismiss) {
        const closeBtn = doc.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'dat-action-btn';
        closeBtn.title = 'この翻訳を非表示';
        closeBtn.textContent = '×';
        closeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          onDismiss();
        });
        actions.appendChild(closeBtn);
      }

      footer.appendChild(actions);
    }

    box.appendChild(footer);
  }
}

/**
 * Render a compact, non-intrusive error message with a retry button inside our translation box.
 */
export function renderTranslationError(box, errorMessage, { onRetry, onDismiss } = {}, doc = box?.ownerDocument || document) {
  if (!box) return;
  box.classList.remove('dat-state-loading', 'dat-state-ready');
  box.classList.add('dat-state-error');
  box.textContent = '';

  const text = doc.createElement('span');
  text.className = 'dat-error-text';
  text.textContent = `翻訳エラー: ${errorMessage || '通信に失敗しました'}`;
  box.appendChild(text);

  if (onRetry) {
    const retryBtn = doc.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'dat-error-btn';
    retryBtn.textContent = '再試行';
    retryBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onRetry();
    });
    box.appendChild(retryBtn);
  }

  if (onDismiss) {
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'dat-error-btn';
    closeBtn.textContent = '閉じる';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onDismiss();
    });
    box.appendChild(closeBtn);
  }
}

/**
 * Remove all extension-injected translation elements from the document without touching Discord nodes.
 */
export function removeAllTranslationBoxes(root = document) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  const boxes = root.querySelectorAll(`[${TRANSLATION_ATTR}="true"]`);
  for (let i = 0; i < boxes.length; i++) {
    boxes[i].remove();
  }
}

/**
 * Parse Discord's document.title and URL into human-readable channel/guild context.
 * Examples:
 * - "Discord | #general | My Server"
 * - "(5) Discord | #general | My Server"
 * - "Discord | @alice"
 */
export function getDiscordPageContext(urlString = globalThis.location?.href, doc = globalThis.document) {
  const parsed = parseDiscordUrl(urlString);
  let channelName = '';
  let guildName = parsed.isDm ? 'DM' : '';

  const rawTitle = (doc?.title || '').replace(/^\(\d+\+?\)\s*/, '').trim();
  const parts = rawTitle.split(' | ').map((p) => p.trim()).filter(Boolean);

  // Typical Discord titles: ["Discord", "#channel", "Server"] or ["Discord", "@user"] or ["#channel", "Server"]
  const cleaned = parts[0] === 'Discord' ? parts.slice(1) : parts;
  if (cleaned.length >= 2) {
    channelName = cleaned[0];
    guildName = cleaned[1];
  } else if (cleaned.length === 1) {
    channelName = cleaned[0];
  }

  // Fallback to header <h1> if title didn't include channel name
  if (!channelName && typeof doc?.querySelector === 'function') {
    const heading = doc.querySelector('main h1, section[aria-label] h1, header h1');
    if (heading?.textContent) {
      channelName = heading.textContent.trim();
    }
  }

  return {
    url: urlString || '',
    guildId: parsed.guildId,
    channelId: parsed.channelId,
    isDm: parsed.isDm,
    channelName: channelName || (parsed.channelId ? `#${parsed.channelId}` : ''),
    guildName,
  };
}

let savedOriginalTranslateAttr = null;
let savedHadNotranslateClass = false;
let protectionApplied = false;

/**
 * Guard the page against Chrome's built-in full-page translate mutating Discord's React DOM.
 * Only touches `<html>` and a managed `<meta>` in `<head>` (outside React's `#app-mount` root).
 */
export function setBrowserTranslateProtection(enabled, doc = globalThis.document) {
  if (!doc || !doc.documentElement || !doc.head) return;

  if (enabled) {
    if (!protectionApplied) {
      savedOriginalTranslateAttr = doc.documentElement.getAttribute('translate');
      savedHadNotranslateClass = doc.documentElement.classList.contains('notranslate');
      protectionApplied = true;
    }

    doc.documentElement.setAttribute('translate', 'no');
    doc.documentElement.classList.add('notranslate');

    if (!doc.head.querySelector(NOTRANSLATE_META_SELECTOR)) {
      const meta = doc.createElement('meta');
      meta.name = 'google';
      meta.content = 'notranslate';
      meta.setAttribute('data-dat-managed', 'true');
      doc.head.appendChild(meta);
    }
  } else if (protectionApplied) {
    if (savedOriginalTranslateAttr === null) {
      doc.documentElement.removeAttribute('translate');
    } else {
      doc.documentElement.setAttribute('translate', savedOriginalTranslateAttr);
    }
    if (!savedHadNotranslateClass) {
      doc.documentElement.classList.remove('notranslate');
    }
    const meta = doc.head.querySelector(NOTRANSLATE_META_SELECTOR);
    if (meta) {
      meta.remove();
    }
    protectionApplied = false;
  }
}
