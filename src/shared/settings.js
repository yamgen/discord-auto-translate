import { DEFAULT_SETTINGS, ENGINE_MODES, FILTER_MODES, STORAGE_KEY } from './constants.js';

function cloneMap(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return {};
  }
  const out = {};
  for (const [key, value] of Object.entries(obj)) {
    if (typeof key === 'string' && key.length > 0 && value && typeof value === 'object') {
      out[key] = { ...value };
    }
  }
  return out;
}

/**
 * Normalize raw settings stored in chrome.storage into a complete, safe settings object.
 */
export function normalizeSettings(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const validEngines = new Set(Object.values(ENGINE_MODES));
  const validFilterModes = new Set(Object.values(FILTER_MODES));

  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_SETTINGS.enabled,
    targetLang: typeof src.targetLang === 'string' && src.targetLang.trim()
      ? src.targetLang.trim()
      : DEFAULT_SETTINGS.targetLang,
    engine: validEngines.has(src.engine) ? src.engine : DEFAULT_SETTINGS.engine,
    filterMode: validFilterModes.has(src.filterMode) ? src.filterMode : DEFAULT_SETTINGS.filterMode,
    disabledChannels: cloneMap(src.disabledChannels),
    enabledChannels: cloneMap(src.enabledChannels),
    disabledGuilds: cloneMap(src.disabledGuilds),
    enabledGuilds: cloneMap(src.enabledGuilds),
    protectBrowserTranslate: typeof src.protectBrowserTranslate === 'boolean'
      ? src.protectBrowserTranslate
      : DEFAULT_SETTINGS.protectBrowserTranslate,
    skipCodeBlocks: typeof src.skipCodeBlocks === 'boolean'
      ? src.skipCodeBlocks
      : DEFAULT_SETTINGS.skipCodeBlocks,
    showSourceLang: typeof src.showSourceLang === 'boolean'
      ? src.showSourceLang
      : DEFAULT_SETTINGS.showSourceLang,
    showEngineBadge: typeof src.showEngineBadge === 'boolean'
      ? src.showEngineBadge
      : DEFAULT_SETTINGS.showEngineBadge,
  };
}

/**
 * Parse a Discord URL into guildId and channelId.
 * Supports /channels/<guildId>/<channelId>, /channels/@me/<channelId>, and message deep links.
 */
export function parseDiscordUrl(urlString) {
  if (!urlString || typeof urlString !== 'string') {
    return { guildId: null, channelId: null, isDm: false };
  }
  let pathname = urlString;
  try {
    const parsed = new URL(urlString);
    pathname = parsed.pathname;
  } catch {
    // Allow relative pathname input as well
  }

  const match = pathname.match(/^\/channels\/(@me|\d+)\/(\d+)/);
  if (!match) {
    return { guildId: null, channelId: null, isDm: false };
  }

  const guildId = match[1];
  const channelId = match[2];
  return {
    guildId,
    channelId,
    isDm: guildId === '@me',
  };
}

/**
 * Determine whether automatic translation is active for the given context.
 * Precedence:
 *  1. Master switch (`enabled`)
 *  2. Explicit channel override (`disabledChannels` / `enabledChannels`)
 *  3. Explicit guild override (`disabledGuilds` / `enabledGuilds`)
 *  4. Default based on `filterMode` ('blacklist' => true, 'whitelist' => false)
 */
export function isTranslationActiveForContext(settings, context) {
  const s = normalizeSettings(settings);
  if (!s.enabled) {
    return false;
  }

  const channelId = context?.channelId || null;
  const guildId = context?.guildId || null;

  if (s.filterMode === FILTER_MODES.BLACKLIST) {
    if (channelId && s.disabledChannels[channelId]) {
      return false;
    }
    if (channelId && s.enabledChannels[channelId]) {
      return true;
    }
    if (guildId && s.disabledGuilds[guildId]) {
      return false;
    }
    return true;
  }

  // WHITELIST mode
  if (channelId && s.disabledChannels[channelId]) {
    return false;
  }
  if (channelId && s.enabledChannels[channelId]) {
    return true;
  }
  if (guildId && s.enabledGuilds[guildId]) {
    return true;
  }
  return false;
}

/**
 * Compute updated settings after toggling a channel on/off.
 */
export function setChannelTranslationState(settings, channelId, active, meta = {}) {
  const next = normalizeSettings(settings);
  if (!channelId) return next;

  const entry = {
    name: meta.channelName || channelId,
    guildId: meta.guildId || null,
    guildName: meta.guildName || '',
  };

  if (active) {
    delete next.disabledChannels[channelId];
    const guildDisabled = meta.guildId && Boolean(next.disabledGuilds[meta.guildId]);
    if (next.filterMode === FILTER_MODES.WHITELIST || guildDisabled) {
      next.enabledChannels[channelId] = entry;
    } else {
      delete next.enabledChannels[channelId];
    }
  } else {
    delete next.enabledChannels[channelId];
    const guildEnabled = meta.guildId && Boolean(next.enabledGuilds[meta.guildId]);
    if (next.filterMode === FILTER_MODES.BLACKLIST || guildEnabled) {
      next.disabledChannels[channelId] = entry;
    } else {
      delete next.disabledChannels[channelId];
    }
  }

  return next;
}

/**
 * Compute updated settings after toggling a guild on/off.
 */
export function setGuildTranslationState(settings, guildId, active, meta = {}) {
  const next = normalizeSettings(settings);
  if (!guildId) return next;

  const entry = {
    name: meta.guildName || (guildId === '@me' ? 'DM' : guildId),
  };

  if (active) {
    delete next.disabledGuilds[guildId];
    if (next.filterMode === FILTER_MODES.WHITELIST) {
      next.enabledGuilds[guildId] = entry;
    } else {
      delete next.enabledGuilds[guildId];
    }
  } else {
    delete next.enabledGuilds[guildId];
    if (next.filterMode === FILTER_MODES.BLACKLIST) {
      next.disabledGuilds[guildId] = entry;
    } else {
      delete next.disabledGuilds[guildId];
    }
  }

  // Clear per-channel overrides belonging to this guild so the guild toggle takes clear effect
  for (const [chId, chMeta] of Object.entries(next.disabledChannels)) {
    if (chMeta?.guildId === guildId) {
      delete next.disabledChannels[chId];
    }
  }
  for (const [chId, chMeta] of Object.entries(next.enabledChannels)) {
    if (chMeta?.guildId === guildId) {
      delete next.enabledChannels[chId];
    }
  }

  return next;
}

export async function loadSettings(storageArea = globalThis.chrome?.storage?.local) {
  if (!storageArea) {
    return normalizeSettings(DEFAULT_SETTINGS);
  }
  const result = await storageArea.get(STORAGE_KEY);
  return normalizeSettings(result?.[STORAGE_KEY]);
}

export async function saveSettings(settings, storageArea = globalThis.chrome?.storage?.local) {
  const normalized = normalizeSettings(settings);
  if (storageArea) {
    await storageArea.set({ [STORAGE_KEY]: normalized });
  }
  return normalized;
}
