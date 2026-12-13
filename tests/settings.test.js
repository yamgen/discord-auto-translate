import test from 'node:test';
import assert from 'node:assert/strict';

import { FILTER_MODES } from '../src/shared/constants.js';
import {
  isTranslationActiveForContext,
  normalizeSettings,
  parseDiscordUrl,
  setChannelTranslationState,
  setGuildTranslationState,
} from '../src/shared/settings.js';

test('parseDiscordUrl parses guild channels, DMs, and message deep links', () => {
  assert.deepEqual(
    parseDiscordUrl('https://discord.com/channels/123456/789012'),
    { guildId: '123456', channelId: '789012', isDm: false }
  );

  assert.deepEqual(
    parseDiscordUrl('https://ptb.discord.com/channels/@me/999888/111222'),
    { guildId: '@me', channelId: '999888', isDm: true }
  );

  assert.deepEqual(
    parseDiscordUrl('https://discord.com/channels/@me'),
    { guildId: null, channelId: null, isDm: false }
  );
});

test('blacklist mode translates everywhere except explicitly disabled channels or guilds', () => {
  let settings = normalizeSettings({ filterMode: FILTER_MODES.BLACKLIST });
  const ctx = { guildId: 'g1', channelId: 'c1', channelName: '#general', guildName: 'My Guild' };

  assert.equal(isTranslationActiveForContext(settings, ctx), true);

  settings = setChannelTranslationState(settings, 'c1', false, ctx);
  assert.equal(isTranslationActiveForContext(settings, ctx), false);
  assert.equal(isTranslationActiveForContext(settings, { guildId: 'g1', channelId: 'c2' }), true);

  // Disable whole guild, then explicitly re-enable one channel inside it
  settings = setGuildTranslationState(settings, 'g1', false, ctx);
  assert.equal(isTranslationActiveForContext(settings, { guildId: 'g1', channelId: 'c2' }), false);

  settings = setChannelTranslationState(settings, 'c1', true, ctx);
  assert.equal(isTranslationActiveForContext(settings, ctx), true);
  assert.equal(isTranslationActiveForContext(settings, { guildId: 'g1', channelId: 'c2' }), false);
});

test('whitelist mode translates only explicitly enabled channels or guilds', () => {
  let settings = normalizeSettings({ filterMode: FILTER_MODES.WHITELIST });
  const ctx = { guildId: 'g1', channelId: 'c1', channelName: '#en-chat', guildName: 'Global' };

  assert.equal(isTranslationActiveForContext(settings, ctx), false);

  settings = setGuildTranslationState(settings, 'g1', true, ctx);
  assert.equal(isTranslationActiveForContext(settings, ctx), true);
  assert.equal(isTranslationActiveForContext(settings, { guildId: 'g2', channelId: 'c9' }), false);

  // Exclude a Japanese-only channel within an enabled guild
  settings = setChannelTranslationState(settings, 'c1', false, ctx);
  assert.equal(isTranslationActiveForContext(settings, ctx), false);
  assert.equal(isTranslationActiveForContext(settings, { guildId: 'g1', channelId: 'c2' }), true);
});

test('master switch disables translation regardless of channel rules', () => {
  const settings = normalizeSettings({
    enabled: false,
    filterMode: FILTER_MODES.WHITELIST,
    enabledChannels: { c1: { name: '#general' } },
  });
  assert.equal(isTranslationActiveForContext(settings, { guildId: 'g1', channelId: 'c1' }), false);
});
