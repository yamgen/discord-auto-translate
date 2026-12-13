export const STORAGE_KEY = 'dat_settings_v1';

export const ENGINE_MODES = {
  AUTO: 'auto',
  GOOGLE: 'google',
  CHROME: 'chrome',
};

export const FILTER_MODES = {
  BLACKLIST: 'blacklist',
  WHITELIST: 'whitelist',
};

export const MESSAGE_TYPES = {
  TRANSLATE_TEXT: 'DAT_TRANSLATE_TEXT',
  CLEAR_CACHE: 'DAT_CLEAR_CACHE',
  GET_CACHE_STATS: 'DAT_GET_CACHE_STATS',
  GET_PAGE_CONTEXT: 'DAT_GET_PAGE_CONTEXT',
  RETRANSLATE_PAGE: 'DAT_RETRANSLATE_PAGE',
};

export const SUPPORTED_LANGUAGES = [
  { code: 'ja', label: '日本語 (Japanese)' },
  { code: 'en', label: 'English (英語)' },
  { code: 'zh-CN', label: '中文 (簡体字)' },
  { code: 'zh-TW', label: '中文 (繁体字)' },
  { code: 'ko', label: '한국어 (韓国語)' },
  { code: 'es', label: 'Español (スペイン語)' },
  { code: 'fr', label: 'Français (フランス語)' },
  { code: 'de', label: 'Deutsch (ドイツ語)' },
  { code: 'pt', label: 'Português (ポルトガル語)' },
  { code: 'ru', label: 'Русский (ロシア語)' },
  { code: 'vi', label: 'Tiếng Việt (ベトナム語)' },
  { code: 'id', label: 'Bahasa Indonesia (インドネシア語)' },
  { code: 'th', label: 'ไทย (タイ語)' },
];

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  targetLang: 'ja',
  engine: ENGINE_MODES.AUTO,
  filterMode: FILTER_MODES.BLACKLIST,
  disabledChannels: {},
  enabledChannels: {},
  disabledGuilds: {},
  enabledGuilds: {},
  protectBrowserTranslate: true,
  skipCodeBlocks: true,
  showSourceLang: true,
  showEngineBadge: false,
});
