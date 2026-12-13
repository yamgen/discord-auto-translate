import { FILTER_MODES, MESSAGE_TYPES, SUPPORTED_LANGUAGES } from '../shared/constants.js';
import {
  isTranslationActiveForContext,
  loadSettings,
  saveSettings,
  setChannelTranslationState,
  setGuildTranslationState,
} from '../shared/settings.js';

const els = {
  masterEnabled: document.getElementById('masterEnabled'),
  contextChannel: document.getElementById('contextChannel'),
  contextGuild: document.getElementById('contextGuild'),
  contextStatusPill: document.getElementById('contextStatusPill'),
  contextActions: document.getElementById('contextActions'),
  contextHint: document.getElementById('contextHint'),
  toggleChannelBtn: document.getElementById('toggleChannelBtn'),
  toggleGuildBtn: document.getElementById('toggleGuildBtn'),
  retranslateBtn: document.getElementById('retranslateBtn'),
  targetLang: document.getElementById('targetLang'),
  engineMode: document.getElementById('engineMode'),
  engineStatusHint: document.getElementById('engineStatusHint'),
  modeBlacklistBtn: document.getElementById('modeBlacklistBtn'),
  modeWhitelistBtn: document.getElementById('modeWhitelistBtn'),
  protectBrowserTranslate: document.getElementById('protectBrowserTranslate'),
  skipCodeBlocks: document.getElementById('skipCodeBlocks'),
  showSourceLang: document.getElementById('showSourceLang'),
  showEngineBadge: document.getElementById('showEngineBadge'),
  rulesSection: document.getElementById('rulesSection'),
  rulesList: document.getElementById('rulesList'),
  cacheInfo: document.getElementById('cacheInfo'),
  clearCacheBtn: document.getElementById('clearCacheBtn'),
};

let currentSettings = null;
let activeTabId = null;
let pageContext = null;
let chromeTranslatorCaps = null;

function populateLanguages() {
  els.targetLang.textContent = '';
  for (const lang of SUPPORTED_LANGUAGES) {
    const opt = document.createElement('option');
    opt.value = lang.code;
    opt.textContent = lang.label;
    els.targetLang.appendChild(opt);
  }
}

async function queryActiveTabContext() {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs?.[0];
    if (!tab?.id) return null;
    activeTabId = tab.id;

    const response = await chrome.tabs.sendMessage(tab.id, {
      type: MESSAGE_TYPES.GET_PAGE_CONTEXT,
    });
    if (response?.ok) {
      chromeTranslatorCaps = response.chromeTranslator || null;
      return response.context || null;
    }
  } catch {
    // Active tab is not Discord or content script is not injected yet
  }
  return null;
}

async function refreshCacheStats() {
  try {
    const res = await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.GET_CACHE_STATS });
    if (res?.ok) {
      els.cacheInfo.textContent = `キャッシュ: ${res.size} 件`;
      return;
    }
  } catch {
    // ignore
  }
  els.cacheInfo.textContent = 'キャッシュ: -- 件';
}

function renderEngineHint() {
  const popupHasTranslator = typeof globalThis.Translator !== 'undefined'
    && typeof globalThis.LanguageDetector !== 'undefined';
  const supported = chromeTranslatorCaps ? chromeTranslatorCaps.supported : popupHasTranslator;

  if (supported) {
    els.engineStatusHint.textContent = 'Chrome内蔵翻訳API: 利用可能（未対応言語はGoogle翻訳を使用）';
  } else {
    els.engineStatusHint.textContent = 'Chrome内蔵翻訳API: 未対応ブラウザのためGoogle翻訳を使用します';
  }
}

function renderContext() {
  if (!pageContext || !pageContext.channelId) {
    els.contextChannel.textContent = 'Discordチャンネル未検出';
    els.contextGuild.textContent = '';
    els.contextStatusPill.textContent = currentSettings.enabled ? '待機中' : 'OFF';
    els.contextStatusPill.className = 'status-pill';
    els.contextActions.hidden = true;
    els.contextHint.hidden = false;
    return;
  }

  const active = isTranslationActiveForContext(currentSettings, pageContext);
  els.contextChannel.textContent = pageContext.channelName || `#${pageContext.channelId}`;
  els.contextGuild.textContent = pageContext.guildName || (pageContext.isDm ? 'ダイレクトメッセージ' : '');
  els.contextStatusPill.textContent = active ? '翻訳ON' : '翻訳OFF';
  els.contextStatusPill.className = `status-pill ${active ? 'is-active' : 'is-inactive'}`;

  els.contextActions.hidden = false;
  els.contextHint.hidden = true;

  els.toggleChannelBtn.disabled = !currentSettings.enabled;
  els.toggleChannelBtn.textContent = active ? 'このチャンネルをOFF' : 'このチャンネルをON';

  const canToggleGuild = Boolean(pageContext.guildId && !pageContext.isDm);
  els.toggleGuildBtn.hidden = !canToggleGuild;
  if (canToggleGuild) {
    const guildActive = isTranslationActiveForContext(currentSettings, {
      guildId: pageContext.guildId,
      channelId: null,
    });
    els.toggleGuildBtn.disabled = !currentSettings.enabled;
    els.toggleGuildBtn.textContent = guildActive ? 'サーバーOFF' : 'サーバーON';
  }

  els.retranslateBtn.disabled = !active;
}

function renderRules() {
  const items = [];

  for (const [id, meta] of Object.entries(currentSettings.disabledChannels)) {
    items.push({
      bucket: 'disabledChannels',
      id,
      type: 'block',
      label: `${meta.name || id}${meta.guildName ? ` (${meta.guildName})` : ''}`,
    });
  }
  for (const [id, meta] of Object.entries(currentSettings.enabledChannels)) {
    items.push({
      bucket: 'enabledChannels',
      id,
      type: 'allow',
      label: `${meta.name || id}${meta.guildName ? ` (${meta.guildName})` : ''}`,
    });
  }
  for (const [id, meta] of Object.entries(currentSettings.disabledGuilds)) {
    items.push({
      bucket: 'disabledGuilds',
      id,
      type: 'block',
      label: `サーバー: ${meta.name || id}`,
    });
  }
  for (const [id, meta] of Object.entries(currentSettings.enabledGuilds)) {
    items.push({
      bucket: 'enabledGuilds',
      id,
      type: 'allow',
      label: `サーバー: ${meta.name || id}`,
    });
  }

  els.rulesList.textContent = '';
  if (items.length === 0) {
    els.rulesSection.hidden = true;
    return;
  }

  els.rulesSection.hidden = false;
  for (const item of items) {
    const li = document.createElement('li');
    li.className = 'rule-item';

    const labelSpan = document.createElement('span');
    labelSpan.className = 'rule-label';

    const tag = document.createElement('span');
    tag.className = `rule-tag ${item.type}`;
    tag.textContent = item.type === 'allow' ? 'ON' : 'OFF';
    labelSpan.appendChild(tag);
    labelSpan.appendChild(document.createTextNode(item.label));

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'rule-remove';
    removeBtn.title = 'ルールを削除';
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', async () => {
      const next = structuredClone(currentSettings);
      delete next[item.bucket][item.id];
      await updateSettings(next);
    });

    li.appendChild(labelSpan);
    li.appendChild(removeBtn);
    els.rulesList.appendChild(li);
  }
}

function renderAll() {
  els.masterEnabled.checked = currentSettings.enabled;
  els.targetLang.value = currentSettings.targetLang;
  els.engineMode.value = currentSettings.engine;
  els.protectBrowserTranslate.checked = currentSettings.protectBrowserTranslate;
  els.skipCodeBlocks.checked = currentSettings.skipCodeBlocks;
  els.showSourceLang.checked = currentSettings.showSourceLang;
  els.showEngineBadge.checked = currentSettings.showEngineBadge;

  els.modeBlacklistBtn.classList.toggle('is-selected', currentSettings.filterMode === FILTER_MODES.BLACKLIST);
  els.modeWhitelistBtn.classList.toggle('is-selected', currentSettings.filterMode === FILTER_MODES.WHITELIST);

  renderEngineHint();
  renderContext();
  renderRules();
}

async function updateSettings(nextSettings) {
  currentSettings = await saveSettings(nextSettings);
  renderAll();
}

function bindEvents() {
  els.masterEnabled.addEventListener('change', () => {
    updateSettings({ ...currentSettings, enabled: els.masterEnabled.checked });
  });

  els.targetLang.addEventListener('change', () => {
    updateSettings({ ...currentSettings, targetLang: els.targetLang.value });
  });

  els.engineMode.addEventListener('change', () => {
    updateSettings({ ...currentSettings, engine: els.engineMode.value });
  });

  els.modeBlacklistBtn.addEventListener('click', () => {
    updateSettings({ ...currentSettings, filterMode: FILTER_MODES.BLACKLIST });
  });

  els.modeWhitelistBtn.addEventListener('click', () => {
    updateSettings({ ...currentSettings, filterMode: FILTER_MODES.WHITELIST });
  });

  els.protectBrowserTranslate.addEventListener('change', () => {
    updateSettings({ ...currentSettings, protectBrowserTranslate: els.protectBrowserTranslate.checked });
  });

  els.skipCodeBlocks.addEventListener('change', () => {
    updateSettings({ ...currentSettings, skipCodeBlocks: els.skipCodeBlocks.checked });
  });

  els.showSourceLang.addEventListener('change', () => {
    updateSettings({ ...currentSettings, showSourceLang: els.showSourceLang.checked });
  });

  els.showEngineBadge.addEventListener('change', () => {
    updateSettings({ ...currentSettings, showEngineBadge: els.showEngineBadge.checked });
  });

  els.toggleChannelBtn.addEventListener('click', () => {
    if (!pageContext?.channelId) return;
    const currentlyActive = isTranslationActiveForContext(currentSettings, pageContext);
    const next = setChannelTranslationState(
      currentSettings,
      pageContext.channelId,
      !currentlyActive,
      pageContext
    );
    updateSettings(next);
  });

  els.toggleGuildBtn.addEventListener('click', () => {
    if (!pageContext?.guildId || pageContext.isDm) return;
    const currentlyActive = isTranslationActiveForContext(currentSettings, {
      guildId: pageContext.guildId,
      channelId: null,
    });
    const next = setGuildTranslationState(
      currentSettings,
      pageContext.guildId,
      !currentlyActive,
      pageContext
    );
    updateSettings(next);
  });

  els.retranslateBtn.addEventListener('click', async () => {
    if (!activeTabId) return;
    try {
      await chrome.tabs.sendMessage(activeTabId, { type: MESSAGE_TYPES.RETRANSLATE_PAGE });
    } catch {
      // ignore
    }
  });

  els.clearCacheBtn.addEventListener('click', async () => {
    try {
      await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.CLEAR_CACHE });
      if (activeTabId) {
        chrome.tabs.sendMessage(activeTabId, { type: MESSAGE_TYPES.CLEAR_CACHE }).catch(() => {});
      }
    } catch {
      // ignore
    }
    await refreshCacheStats();
  });
}

async function init() {
  populateLanguages();
  currentSettings = await loadSettings();
  pageContext = await queryActiveTabContext();
  bindEvents();
  renderAll();
  await refreshCacheStats();
}

init();
