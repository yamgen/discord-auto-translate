import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractMessageText,
  isMeaningfullyDifferent,
  isSameLanguage,
  restorePlaceholders,
  shouldSkipTranslation,
  splitIntoChunks,
} from '../src/shared/text-utils.js';

function textNode(value) {
  return { nodeType: 3, nodeValue: value };
}

function elNode(tagName, attrs = {}, children = []) {
  return {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    className: attrs.className || '',
    childNodes: children,
    getAttribute(name) {
      return attrs[name] ?? null;
    },
    querySelector() {
      return null;
    },
    get textContent() {
      return children.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
    },
  };
}

test('extractMessageText protects mentions, URLs, inline code and skips code blocks and edited badges', () => {
  const msg = elNode('div', { id: 'message-content-123' }, [
    textNode('Hello '),
    elNode('span', { className: 'mention wrapper_abc' }, [textNode('@alice')]),
    textNode(', check '),
    elNode('a', {}, [textNode('https://example.com/docs')]),
    textNode(' and run '),
    elNode('code', {}, [textNode('npm test')]),
    elNode('pre', {}, [textNode('const x = 1;\nconsole.log(x);')]),
    textNode('Thanks!'),
    elNode('span', { className: 'edited_xyz' }, [textNode('(edited)')]),
  ]);

  const { preparedText, placeholders } = extractMessageText(msg, { skipCodeBlocks: true });

  assert.equal(placeholders.length, 3);
  assert.deepEqual(placeholders, ['@alice', 'https://example.com/docs', '`npm test`']);
  assert.doesNotMatch(preparedText, /const x = 1/);
  assert.doesNotMatch(preparedText, /edited/);

  const simulatedTranslated = preparedText
    .replace('Hello', 'こんにちは')
    .replace(', check', '、確認して')
    .replace('and run', 'を実行して')
    .replace('Thanks!', 'ありがとう！');

  const restored = restorePlaceholders(simulatedTranslated, placeholders);
  assert.match(restored, /@alice/);
  assert.match(restored, /https:\/\/example\.com\/docs/);
  assert.match(restored, /`npm test`/);
});

test('shouldSkipTranslation skips Japanese messages when target is ja, but translates Chinese and English', () => {
  assert.equal(shouldSkipTranslation('こんにちは、元気ですか？', 'ja').skip, true);
  assert.equal(shouldSkipTranslation('DiscordのAPIを使って翻訳します', 'ja').skip, true);

  // Pure Chinese (hanzi only, no hiragana/katakana) must NOT be skipped
  assert.equal(shouldSkipTranslation('你好，今天天气怎么样？', 'ja').skip, false);
  // English must NOT be skipped
  assert.equal(shouldSkipTranslation('Hello everyone, welcome to the server!', 'ja').skip, false);
  // Korean must NOT be skipped when target is ja
  assert.equal(shouldSkipTranslation('안녕하세요 반갑습니다', 'ja').skip, false);
  // URL / emoji / numbers only should be skipped
  assert.equal(shouldSkipTranslation('DATPH0END 12345 !!!', 'ja').skip, true);
});

test('isSameLanguage normalizes regional codes properly', () => {
  assert.equal(isSameLanguage('ja', 'ja-JP'), true);
  assert.equal(isSameLanguage('zh-CN', 'zh-Hans'), true);
  assert.equal(isSameLanguage('zh-CN', 'zh-TW'), false);
  assert.equal(isSameLanguage('en-US', 'en'), true);
});

test('isMeaningfullyDifferent ignores whitespace and punctuation differences', () => {
  assert.equal(isMeaningfullyDifferent('OK!', 'ok'), false);
  assert.equal(isMeaningfullyDifferent('Hello world', 'こんにちは世界'), true);
});

test('splitIntoChunks splits long text safely without exceeding maxLength', () => {
  const longText = Array.from({ length: 40 }, (_, i) => `Paragraph ${i}: ` + 'word '.repeat(20)).join('\n');
  const chunks = splitIntoChunks(longText, 300);
  assert.ok(chunks.length > 3);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 300, `Chunk length ${chunk.length} exceeded 300`);
  }
});
