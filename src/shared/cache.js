/**
 * Simple in-memory LRU cache for translation results.
 */
export class TranslationCache {
  constructor(maxEntries = 2000) {
    this.maxEntries = Math.max(1, maxEntries);
    this.map = new Map();
  }

  static makeKey(targetLang, engine, textHash) {
    return `${engine}:${targetLang}:${textHash}`;
  }

  get(key) {
    if (!this.map.has(key)) return undefined;
    const value = this.map.get(key);
    // Refresh recency
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key, value) {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, value);
  }

  has(key) {
    return this.map.has(key);
  }

  clear() {
    this.map.clear();
  }

  get size() {
    return this.map.size;
  }
}
