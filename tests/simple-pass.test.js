// Simple Pass (written by Muse): one Discord command, pick a bot
// and a permission pack. Adversarial claims: only Manage Server
// admins issue; humans and VERANTH itself are refused; passes are
// per-guild, expire, revoke, and never prove official identity.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createJoinTracker, VERANTH_COMMAND } from '../bot/index.js';
import { createGuildStore } from '../bot/guild-store.js';
import { handleInteraction } from '../bot/official.js';

const GUILD = '123456789012345678';
const GUILD_B = '223456789012345678';
const CHANNEL = '323456789012345678';
const ADMIN = '423456789012345678';
const BOT = '523456789012345678';
const BOT_B = '623456789012345678';
const APP = '723456789012345678';
const NOW = Date.UTC(2026, 11, 31, 12, 0, 0);
const silent = { log: () => {}, errorLog: () => {} };

function storeWithGuild() {
  const path = join(
    mkdtempSync(join(tmpdir(), 'veranth-simple-pass-')), 'guilds.json');
  const store = createGuildStore({ filePath: path, ...silent });
  store.setGuild(GUILD, {
    channelId: CHANNEL, locale: 'en', enabled: true,
    configuredBy: ADMIN
  }, NOW);
  return { path, store };
}

function interaction(sub, options = [], opts = {}) {
  return {
    id: '823456789012345678', application_id: APP, type: 2,
    token: 't'.repeat(40), guild_id: opts.guildId ?? GUILD,
    member: {
      user: { id: ADMIN, username: 'admin' },
      permissions: opts.permissions ?? '32'
    },
    data: {
      name: 'veranth',
      options: [{ name: sub, type: 1, options }],
      resolved: { users: opts.resolved ?? {
        [BOT]: { id: BOT, username: 'helper', bot: true }
      } }
    }
  };
}

function ctx(store, replies) {
  return {
    token: 'x'.repeat(60), guildStore: store, trackers: {},
    locale: 'en',
    deps: {
      ...silent, now: () => NOW,
      fetchImpl: async (url, options) => {
        replies.push(JSON.parse(options.body));
        return { ok: true, status: 200, headers: { get: () => null },
          json: async () => ({}) };
      }
    }
  };
}

test('command definition: pass picks bot + permission, list/revoke exist', () => {
  const names = VERANTH_COMMAND.options.map(o => o.name);
  assert.ok(names.includes('pass'));
  assert.ok(names.includes('pass-list'));
  assert.ok(names.includes('pass-revoke'));
  const pass = VERANTH_COMMAND.options.find(o => o.name === 'pass');
  assert.deepEqual(pass.options.map(o => o.name),
    ['bot', 'permission', 'days']);
  assert.deepEqual(
    pass.options[1].choices.map(c => c.value),
    ['public-qa', 'community-helper', 'official-announcements']);
});

test('store: issue, replace, expire, revoke, guild isolation, persistence', () => {
  const { path, store } = storeWithGuild();
  const issued = store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'public-qa'
  }, NOW);
  assert.equal(issued.replaced, false);
  assert.equal(
    Date.parse(issued.pass.expiresAt) - NOW, 30 * 86400000);
  const replaced = store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'community-helper', days: 7
  }, NOW + 1000);
  assert.equal(replaced.replaced, true);
  assert.equal(store.listSimplePasses(GUILD, NOW).length, 1);
  assert.equal(store.getSimplePass(GUILD_B, BOT, NOW), null);
  const reloaded = createGuildStore({ filePath: path, ...silent });
  assert.equal(
    reloaded.getSimplePass(GUILD, BOT, NOW).permissionPack,
    'community-helper');
  assert.equal(
    reloaded.getSimplePass(GUILD, BOT, NOW + 8 * 86400000), null,
    'expired pass never authorizes');
  assert.equal(reloaded.revokeSimplePass(GUILD, BOT, NOW), true);
  assert.equal(reloaded.getSimplePass(GUILD, BOT, NOW), null);
  // Re-setup keeps passes; delete-data removes the whole record.
  reloaded.issueSimplePass(GUILD, {
    botId: BOT_B, responsibleAdminId: ADMIN,
    permissionPack: 'public-qa'
  }, NOW);
  reloaded.setGuild(GUILD, {
    channelId: CHANNEL, locale: 'zh-TW', enabled: true,
    configuredBy: ADMIN
  }, NOW + 2000);
  assert.equal(reloaded.listSimplePasses(GUILD, NOW).length, 1);
  reloaded.deleteGuild(GUILD);
  assert.equal(reloaded.getGuild(GUILD), null);
});

test('store: invalid pack/days and corrupt simple pass fail closed', () => {
  const { path, store } = storeWithGuild();
  assert.throws(() => store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'admin', days: 30
  }, NOW));
  assert.throws(() => store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'public-qa', days: 91
  }, NOW));
  const data = JSON.parse(readFileSync(path, 'utf8'));
  data.guilds[GUILD].simplePasses = [{
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'public-qa',
    issuedAt: new Date(NOW).toISOString(),
    expiresAt: new Date(NOW + 86400000).toISOString(),
    backdoor: true
  }];
  writeFileSync(path, JSON.stringify(data));
  assert.throws(
    () => createGuildStore({ filePath: path, ...silent }),
    /corrupted|損壞/);
});

test('handler: admin issues in one command; list and revoke work', async () => {
  const { store } = storeWithGuild();
  const replies = [];
  const result = await handleInteraction(interaction('pass', [
    { name: 'bot', type: 6, value: BOT },
    { name: 'permission', type: 3, value: 'community-helper' }
  ]), ctx(store, replies));
  assert.equal(result.reason, 'simple-pass-issued');
  assert.match(JSON.stringify(replies), /Simple Pass issued/);
  assert.equal(store.getSimplePass(GUILD, BOT, NOW).permissionPack,
    'community-helper');
  const list = await handleInteraction(
    interaction('pass-list'), ctx(store, replies));
  assert.equal(list.passes.length, 1);
  const revoke = await handleInteraction(interaction('pass-revoke', [
    { name: 'bot', type: 6, value: BOT }
  ]), ctx(store, replies));
  assert.equal(revoke.revoked, true);
  assert.equal(store.getSimplePass(GUILD, BOT, NOW), null);
});

test('handler: non-admin, human, self, and unsetup guild are refused', async () => {
  const { store } = storeWithGuild();
  const replies = [];
  const options = [
    { name: 'bot', type: 6, value: BOT },
    { name: 'permission', type: 3, value: 'public-qa' }
  ];
  let result = await handleInteraction(
    interaction('pass', options, { permissions: '0' }),
    ctx(store, replies));
  assert.equal(result.reason, 'no-permission');
  result = await handleInteraction(interaction('pass', options, {
    resolved: { [BOT]: { id: BOT, username: 'human', bot: false } }
  }), ctx(store, replies));
  assert.equal(result.reason, 'simple-pass-not-bot');
  result = await handleInteraction(interaction('pass', [
    { name: 'bot', type: 6, value: APP },
    { name: 'permission', type: 3, value: 'public-qa' }
  ], {
    resolved: { [APP]: { id: APP, username: 'veranth', bot: true } }
  }), ctx(store, replies));
  assert.equal(result.reason, 'simple-pass-self');
  result = await handleInteraction(
    interaction('pass', options, { guildId: GUILD_B }),
    ctx(store, replies));
  assert.equal(result.reason, 'not-setup');
  assert.equal(store.listSimplePasses(GUILD, NOW).length, 0);
});

test('join card: simple pass shows pack/responsible admin; behavior still judged', async () => {
  const { store } = storeWithGuild();
  store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'community-helper'
  }, NOW);
  const tracker = createJoinTracker({
    ...silent, locale: 'en',
    simplePassLookup: (guildId, botId, now) =>
      store.getSimplePass(guildId, botId, now),
    setTimeoutImpl: () => ({ unref() {} }), clearTimeoutImpl: () => {}
  });
  const cards = [];
  await tracker.handle({
    guild_id: GUILD, pending: false,
    user: { id: BOT, username: 'helper', global_name: 'Helper',
      avatar: 'abc', bot: true, public_flags: 64, discriminator: '0' }
  }, async card => { cards.push(card); return { ok: true }; }, NOW);
  const text = JSON.stringify(cards);
  assert.match(text, /Simple Pass verified/);
  assert.match(text, /Community helper/);
  assert.match(text, new RegExp(ADMIN));
  assert.match(text, /not a portable signed Pass/);
});

test('join card: official-looking name with public-qa pass still warns', async () => {
  const { store } = storeWithGuild();
  store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'public-qa'
  }, NOW);
  const tracker = createJoinTracker({
    ...silent, locale: 'en',
    simplePassLookup: (guildId, botId, now) =>
      store.getSimplePass(guildId, botId, now),
    setTimeoutImpl: () => ({ unref() {} }), clearTimeoutImpl: () => {}
  });
  const cards = [];
  await tracker.handle({
    guild_id: GUILD, pending: false,
    user: { id: BOT, username: 'Discord Security',
      global_name: 'Discord Security', avatar: 'abc', bot: true,
      public_flags: 64, discriminator: '0' }
  }, async card => { cards.push(card); return { ok: true }; }, NOW);
  assert.match(JSON.stringify(cards), /official-looking|Official-looking/);
});
