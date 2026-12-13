// Classic script entry point that loads the ES module content script inside the isolated world.
(async () => {
  try {
    const src = chrome.runtime.getURL('src/content/content.js');
    await import(src);
  } catch (err) {
    console.error('[Discord Auto Translate] Failed to load content module:', err);
  }
})();
