import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ensureTranslationBox,
  findMessageContentElements,
  getDiscordPageContext,
  isTranslatableMessageContentEl,
  removeAllTranslationBoxes,
  renderTranslationResult,
  setBrowserTranslateProtection,
} from '../src/content/discord-dom.js';

// Minimal DOM mock implementing parentNode/childNodes/removeChild/insertBefore semantics like browsers & React
class MockElement {
  constructor(tagName, ownerDocument = null) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
    this.attrs = new Map();
    this._classSet = new Set();
    this.listeners = new Map();
  }

  get parentElement() {
    return this.parentNode;
  }

  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }

  get id() {
    return this.attrs.get('id') || '';
  }

  set id(val) {
    this.attrs.set('id', String(val));
  }

  get className() {
    return Array.from(this._classSet).join(' ');
  }

  set className(val) {
    this._classSet = new Set(String(val).split(/\s+/).filter(Boolean));
  }

  get classList() {
    return {
      add: (...cls) => cls.forEach((c) => this._classSet.add(c)),
      remove: (...cls) => cls.forEach((c) => this._classSet.delete(c)),
      contains: (c) => this._classSet.has(c),
    };
  }

  get textContent() {
    return this.childNodes.map((n) => (n.nodeType === 3 ? n.nodeValue : n.textContent)).join('');
  }

  set textContent(val) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (val) {
      this.appendChild({ nodeType: 3, nodeValue: String(val), parentNode: null });
    }
  }

  setAttribute(k, v) {
    this.attrs.set(k, String(v));
  }

  getAttribute(k) {
    return this.attrs.has(k) ? this.attrs.get(k) : null;
  }

  removeAttribute(k) {
    this.attrs.delete(k);
  }

  appendChild(node) {
    if (node.parentNode) {
      node.parentNode.removeChild(node);
    }
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }

  insertBefore(newNode, refNode) {
    if (!refNode) {
      return this.appendChild(newNode);
    }
    const idx = this.childNodes.indexOf(refNode);
    if (idx === -1) {
      const err = new Error("NotFoundError: Failed to execute 'insertBefore' on 'Node'");
      err.name = 'NotFoundError';
      throw err;
    }
    if (newNode.parentNode) {
      newNode.parentNode.removeChild(newNode);
    }
    newNode.parentNode = this;
    this.childNodes.splice(idx, 0, newNode);
    return newNode;
  }

  removeChild(node) {
    const idx = this.childNodes.indexOf(node);
    if (idx === -1) {
      const err = new Error("NotFoundError: Failed to execute 'removeChild' on 'Node'");
      err.name = 'NotFoundError';
      throw err;
    }
    this.childNodes.splice(idx, 1);
    node.parentNode = null;
    return node;
  }

  remove() {
    if (this.parentNode) {
      this.parentNode.removeChild(this);
    }
  }

  addEventListener(type, fn) {
    this.listeners.set(type, fn);
  }

  closest(selector) {
    let cur = this;
    while (cur) {
      if (selector === '[class*="repliedMessage"]' && cur.className.includes('repliedMessage')) {
        return cur;
      }
      cur = cur.parentNode;
    }
    return null;
  }

  querySelectorAll(selector) {
    const results = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType !== 1) continue;
        if (
          (selector === '[id^="message-content-"]' && child.id.startsWith('message-content-')) ||
          (selector === '[data-dat-translation="true"]' && child.getAttribute('data-dat-translation') === 'true') ||
          (selector === 'meta[name="google"][data-dat-managed="true"]' &&
            child.tagName === 'META' &&
            child.name === 'google' &&
            child.getAttribute('data-dat-managed') === 'true')
        ) {
          results.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return results;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function createMockDocument(title = '') {
  const doc = {
    title,
    createElement(tag) {
      return new MockElement(tag, doc);
    },
  };
  doc.documentElement = new MockElement('html', doc);
  doc.head = new MockElement('head', doc);
  doc.body = new MockElement('body', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  doc.querySelectorAll = (sel) => doc.documentElement.querySelectorAll(sel);
  doc.querySelector = (sel) => doc.documentElement.querySelector(sel);
  return doc;
}

test('ensureTranslationBox preserves React nodes so React removeChild and insertBefore never throw', () => {
  const doc = createMockDocument();
  const contents = doc.createElement('div');
  contents.className = 'contents_123';

  const header = doc.createElement('h3');
  const messageContent = doc.createElement('div');
  messageContent.id = 'message-content-42';
  const originalTextNode = { nodeType: 3, nodeValue: 'Hello Discord!', parentNode: null };
  messageContent.appendChild(originalTextNode);

  contents.appendChild(header);
  contents.appendChild(messageContent);
  doc.body.appendChild(contents);

  const box = ensureTranslationBox(messageContent, '42', doc);
  renderTranslationResult(
    box,
    { translatedText: 'こんにちはDiscord！', detectedLang: 'en', engine: 'google' },
    { targetLang: 'ja', showSourceLang: true },
    doc
  );

  // Verify original React-managed messageContent and its text node are completely untouched
  assert.equal(messageContent.childNodes.length, 1);
  assert.equal(messageContent.childNodes[0], originalTextNode);
  assert.equal(originalTextNode.nodeValue, 'Hello Discord!');
  assert.equal(messageContent.parentNode, contents);
  assert.equal(box.getAttribute('translate'), 'no');
  assert.equal(box.classList.contains('notranslate'), true);

  // Simulate React entering edit mode: removes messageContent and inserts an editor node before nothing/header
  assert.doesNotThrow(() => {
    contents.removeChild(messageContent);
    const editor = doc.createElement('div');
    contents.insertBefore(editor, header);
    contents.removeChild(editor);
    contents.appendChild(messageContent);
  });

  // Cleanup removes only extension-owned boxes and leaves React children intact
  removeAllTranslationBoxes(doc);
  assert.equal(contents.children.length, 2);
  assert.equal(contents.children[0], header);
  assert.equal(contents.children[1], messageContent);
});

test('findMessageContentElements ignores reply preview snippets', () => {
  const doc = createMockDocument();
  const repliedWrap = doc.createElement('div');
  repliedWrap.className = 'repliedMessage_abc';
  const replyPreview = doc.createElement('div');
  replyPreview.id = 'message-content-100';
  replyPreview.className = 'repliedTextContent_abc';
  repliedWrap.appendChild(replyPreview);

  const contents = doc.createElement('div');
  const realMessage = doc.createElement('div');
  realMessage.id = 'message-content-200';
  contents.appendChild(realMessage);

  doc.body.appendChild(repliedWrap);
  doc.body.appendChild(contents);

  assert.equal(isTranslatableMessageContentEl(replyPreview), false);
  assert.equal(isTranslatableMessageContentEl(realMessage), true);

  const found = findMessageContentElements(doc.body);
  assert.deepEqual(found, [realMessage]);
});

test('getDiscordPageContext parses Discord window titles and unread counts', () => {
  const doc = createMockDocument('(12) Discord | #announcements | Cool Server');
  const ctx = getDiscordPageContext('https://discord.com/channels/111/222', doc);
  assert.equal(ctx.guildId, '111');
  assert.equal(ctx.channelId, '222');
  assert.equal(ctx.channelName, '#announcements');
  assert.equal(ctx.guildName, 'Cool Server');
  assert.equal(ctx.isDm, false);
});

test('setBrowserTranslateProtection toggles notranslate guard cleanly and restores original state', () => {
  const doc = createMockDocument();

  setBrowserTranslateProtection(true, doc);
  assert.equal(doc.documentElement.getAttribute('translate'), 'no');
  assert.equal(doc.documentElement.classList.contains('notranslate'), true);
  assert.ok(doc.head.querySelector('meta[name="google"][data-dat-managed="true"]'));

  setBrowserTranslateProtection(false, doc);
  assert.equal(doc.documentElement.getAttribute('translate'), null);
  assert.equal(doc.documentElement.classList.contains('notranslate'), false);
  assert.equal(doc.head.querySelector('meta[name="google"][data-dat-managed="true"]'), null);
});
