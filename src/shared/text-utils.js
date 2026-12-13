/**
 * Lightweight, dependency-free text extraction, placeholder protection,
 * language heuristics, and hashing utilities for Discord messages.
 */

const URL_REGEX = /https?:\/\/[^\s<>()]+/gi;
const PLACEHOLDER_PREFIX = 'DATPH';
const PLACEHOLDER_SUFFIX = 'END';

/**
 * Normalize a language tag for loose comparisons (e.g. 'zh-cn' -> 'zh-CN', 'en-US' -> 'en').
 */
export function normalizeLangCode(code) {
  if (!code || typeof code !== 'string') return '';
  const trimmed = code.trim().replace(/_/g, '-');
  const lower = trimmed.toLowerCase();
  if (lower === 'zh' || lower === 'zh-cn' || lower === 'zh-hans') return 'zh-CN';
  if (lower === 'zh-tw' || lower === 'zh-hk' || lower === 'zh-hant') return 'zh-TW';
  const base = lower.split('-')[0];
  return base;
}

/**
 * Check whether two language tags represent the same language.
 */
export function isSameLanguage(langA, langB) {
  const a = normalizeLangCode(langA);
  const b = normalizeLangCode(langB);
  if (!a || !b) return false;
  return a === b;
}

/**
 * Compute a fast deterministic hash string for change detection and cache keys.
 */
export function hashText(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Check if a DOM element looks like Discord's "(edited)" timestamp indicator.
 */
function isEditedIndicator(el) {
  if (!el || el.nodeType !== 1) return false;
  const className = typeof el.className === 'string' ? el.className : '';
  if (/\bedited[_-]/i.test(className) || className === 'edited') {
    return true;
  }
  if (el.tagName === 'SPAN' && el.getAttribute?.('aria-label')) {
    const text = (el.textContent || '').trim();
    if (/^\((edited|編集済み)\)$/i.test(text)) {
      return true;
    }
  }
  return false;
}

/**
 * Check if a DOM element is a Discord mention or Discord timestamp chip.
 */
function isMentionOrTimestamp(el) {
  if (!el || el.nodeType !== 1) return false;
  const className = typeof el.className === 'string' ? el.className : '';
  if (/\bmention\b/i.test(className) || /\bchannelMention/i.test(className) || /\broleMention/i.test(className)) {
    return true;
  }
  if (/\btimestamp[_-]/i.test(className) && el.querySelector?.('time')) {
    return true;
  }
  return false;
}

/**
 * Extract translatable text from a Discord message-content element without mutating the DOM.
 * Returns:
 * - rawText: text with code blocks optionally omitted and URLs/mentions/inline-code kept
 * - preparedText: text where protected tokens are replaced with placeholders
 * - placeholders: array of protected original token strings
 */
export function extractMessageText(messageContentEl, options = {}) {
  const { skipCodeBlocks = true } = options;
  if (!messageContentEl) {
    return { rawText: '', preparedText: '', placeholders: [] };
  }

  const placeholders = [];
  const rawParts = [];
  const preparedParts = [];

  function pushProtected(tokenText) {
    const clean = tokenText || '';
    if (!clean) return;
    const idx = placeholders.length;
    placeholders.push(clean);
    rawParts.push(clean);
    preparedParts.push(`${PLACEHOLDER_PREFIX}${idx}${PLACEHOLDER_SUFFIX}`);
  }

  function pushPlainText(str) {
    if (!str) return;
    rawParts.push(str);
    // Protect bare URLs inside plain text nodes too
    const replaced = str.replace(URL_REGEX, (url) => {
      const idx = placeholders.length;
      placeholders.push(url);
      return `${PLACEHOLDER_PREFIX}${idx}${PLACEHOLDER_SUFFIX}`;
    });
    preparedParts.push(replaced);
  }

  function walk(node) {
    if (!node) return;
    // Text node
    if (node.nodeType === 3) {
      pushPlainText(node.nodeValue || '');
      return;
    }
    // Only descend into element nodes
    if (node.nodeType !== 1) return;

    const tag = (node.tagName || '').toUpperCase();

    // Ignore Discord "(edited)" badge
    if (isEditedIndicator(node)) {
      return;
    }

    // Handle line breaks
    if (tag === 'BR') {
      rawParts.push('\n');
      preparedParts.push('\n');
      return;
    }

    // Handle fenced code blocks (<pre>)
    if (tag === 'PRE') {
      if (skipCodeBlocks) {
        // Insert a newline separator so surrounding prose does not merge together
        rawParts.push('\n');
        preparedParts.push('\n');
        return;
      }
      pushProtected(node.textContent || '');
      return;
    }

    // Protect inline code (`foo_bar`)
    if (tag === 'CODE') {
      const codeText = (node.textContent || '').trim();
      if (codeText) {
        pushProtected(`\`${codeText}\``);
      }
      return;
    }

    // Protect mentions and dynamic timestamps
    if (isMentionOrTimestamp(node)) {
      const text = (node.textContent || '').trim();
      if (text) {
        pushProtected(text);
      }
      return;
    }

    // Protect links whose visible text is itself a URL
    if (tag === 'A') {
      const text = (node.textContent || '').trim();
      if (/^https?:\/\//i.test(text)) {
        pushProtected(text);
        return;
      }
    }

    // Skip images (custom emojis, stickers, etc.) to avoid polluting translation with :emoji_name:
    if (tag === 'IMG' || tag === 'SVG' || tag === 'VIDEO' || tag === 'AUDIO') {
      return;
    }

    // Block quote / paragraph / list item spacing
    const isBlock = tag === 'BLOCKQUOTE' || tag === 'P' || tag === 'LI' || tag === 'DIV';
    if (isBlock && node !== messageContentEl && rawParts.length > 0) {
      const prev = rawParts[rawParts.length - 1];
      if (prev && !prev.endsWith('\n')) {
        rawParts.push('\n');
        preparedParts.push('\n');
      }
    }

    const children = node.childNodes || [];
    for (let i = 0; i < children.length; i++) {
      walk(children[i]);
    }
  }

  walk(messageContentEl);

  const normalizeWhitespace = (s) =>
    s
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

  return {
    rawText: normalizeWhitespace(rawParts.join('')),
    preparedText: normalizeWhitespace(preparedParts.join('')),
    placeholders,
  };
}

/**
 * Restore protected placeholders inside translated text.
 */
export function restorePlaceholders(translatedText, placeholders = []) {
  if (!translatedText || !placeholders.length) {
    return translatedText || '';
  }
  const regex = new RegExp(`${PLACEHOLDER_PREFIX}\\s*(\\d+)\\s*${PLACEHOLDER_SUFFIX}`, 'gi');
  return translatedText.replace(regex, (match, idxStr) => {
    const idx = Number.parseInt(idxStr, 10);
    if (Number.isInteger(idx) && idx >= 0 && idx < placeholders.length) {
      return placeholders[idx];
    }
    return match;
  });
}

/**
 * Strip placeholders, URLs, symbols, digits, and whitespace to inspect meaningful linguistic characters.
 */
export function stripNonLinguisticTokens(preparedText) {
  if (!preparedText) return '';
  const placeholderRegex = new RegExp(`${PLACEHOLDER_PREFIX}\\d+${PLACEHOLDER_SUFFIX}`, 'gi');
  return preparedText
    .replace(placeholderRegex, ' ')
    .replace(URL_REGEX, ' ')
    // Strip Discord custom emoji syntax if present in plain text
    .replace(/<a?:\w+:\d+>/g, ' ')
    // Strip numbers, punctuation, symbols, emojis, and whitespace
    .replace(/[\d\s\p{P}\p{S}]+/gu, '')
    .trim();
}

/**
 * Fast client-side heuristic to decide whether a message should be skipped before calling a translation API.
 * Returns { skip: boolean, reason: string }.
 */
export function shouldSkipTranslation(preparedText, targetLang = 'ja') {
  const lettersOnly = stripNonLinguisticTokens(preparedText);
  if (lettersOnly.length < 2) {
    return { skip: true, reason: 'no_translatable_content' };
  }

  const target = normalizeLangCode(targetLang);

  if (target === 'ja') {
    const hiraganaKatakana = (lettersOnly.match(/[\u3040-\u309F\u30A0-\u30FF]/g) || []).length;
    const kanji = (lettersOnly.match(/[\u4E00-\u9FFF\u3400-\u4DBF]/g) || []).length;
    const jpChars = hiraganaKatakana + kanji;
    const total = lettersOnly.length;

    // Require hiragana/katakana so pure Chinese (hanzi-only) is NOT skipped as Japanese
    if (hiraganaKatakana >= 1 && jpChars / total >= 0.25) {
      return { skip: true, reason: 'already_japanese' };
    }
    if (hiraganaKatakana >= 3 && jpChars / total >= 0.15) {
      return { skip: true, reason: 'already_japanese' };
    }
  } else if (target === 'ko') {
    const hangul = (lettersOnly.match(/[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/g) || []).length;
    if (hangul >= 2 && hangul / lettersOnly.length >= 0.35) {
      return { skip: true, reason: 'already_korean' };
    }
  } else if (target === 'ru') {
    const cyrillic = (lettersOnly.match(/[\u0400-\u04FF]/g) || []).length;
    if (cyrillic >= 2 && cyrillic / lettersOnly.length >= 0.5) {
      return { skip: true, reason: 'already_russian' };
    }
  } else if (target === 'th') {
    const thai = (lettersOnly.match(/[\u0E00-\u0E7F]/g) || []).length;
    if (thai >= 2 && thai / lettersOnly.length >= 0.5) {
      return { skip: true, reason: 'already_thai' };
    }
  }

  return { skip: false, reason: '' };
}

/**
 * Check if the translated text is effectively identical to the source text.
 */
export function isMeaningfullyDifferent(originalText, translatedText) {
  const norm = (s) =>
    (s || '')
      .toLowerCase()
      .replace(/[\s\p{P}\p{S}]+/gu, '')
      .trim();
  const a = norm(originalText);
  const b = norm(translatedText);
  if (!b) return false;
  return a !== b;
}

/**
 * Split long text into safe chunks along newline/sentence boundaries for API requests.
 */
export function splitIntoChunks(text, maxLength = 1400) {
  if (!text) return [];
  if (text.length <= maxLength) return [text];

  const chunks = [];
  const paragraphs = text.split('\n');
  let current = '';

  const flush = () => {
    if (current) {
      chunks.push(current);
      current = '';
    }
  };

  for (const para of paragraphs) {
    const candidate = current ? `${current}\n${para}` : para;
    if (candidate.length <= maxLength) {
      current = candidate;
      continue;
    }

    flush();

    if (para.length <= maxLength) {
      current = para;
      continue;
    }

    // Hard-split very long single paragraph preferring space boundaries
    let remaining = para;
    while (remaining.length > maxLength) {
      let splitAt = remaining.lastIndexOf(' ', maxLength);
      if (splitAt < Math.floor(maxLength * 0.5)) {
        splitAt = maxLength;
      }
      chunks.push(remaining.slice(0, splitAt).trimEnd());
      remaining = remaining.slice(splitAt).trimStart();
    }
    if (remaining) {
      current = remaining;
    }
  }

  flush();
  return chunks;
}
