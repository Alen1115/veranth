// Simple Pass lifecycle upgrade (written by Muse): renewal
// keeps remaining days (capped), replacement is transparent,
// Official announcements needs Administrator, pass-list flags
// expiring passes / checks one bot / never overflows one reply.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGuildStore } from '../bot/guild-store.js';
import {
  handleInteraction, simplePassPackDescription, simplePassTimeLeft,
  VERANTH_COMMAND
} from '../bot/official.js';

const GUILD = '123456789012345678';
const CHANNEL = '323456789012345678';
const ADMIN = '423456789012345678';
const ADMIN_B = '423456789012345679';
const BOT = '523456789012345678';
const BOT_B = '623456789012345678';
const APP = '723456789012345678';
const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 31, 12, 0, 0);
const silent = { log: () => {}, errorLog: () => {} };

function storeWithGuild(locale = 'en') {
  const path = join(
    mkdtempSync(join(tmpdir(), 'veranth-pass-upgrade-')), 'guilds.json');
  const store = createGuildStore({ filePath: path, ...silent });
  store.setGuild(GUILD, {
    channelId: CHANNEL, locale, enabled: true, configuredBy: ADMIN
  }, NOW);
  return { path, store };
}

function interaction(sub, options = [], opts = {}) {
  return {
    id: '823456789012345678', application_id: APP, type: 2,
    token: 't'.repeat(40), guild_id: GUILD,
    member: {
      user: { id: opts.userId ?? ADMIN, username: 'admin' },
      permissions: opts.permissions ?? '32' // Manage Server
    },
    data: {
      name: 'veranth',
      options: [{ name: sub, type: 1, options }],
      resolved: { users: {
        [BOT]: { id: BOT, username: 'helper', bot: true },
        [BOT_B]: { id: BOT_B, username: 'helper2', bot: true }
      } }
    }
  };
}

function ctx(store, replies, now = NOW) {
  return {
    token: 'x'.repeat(60), guildStore: store, trackers: {},
    locale: 'en',
    deps: {
      ...silent, now: () => now,
      fetchImpl: async (url, options) => {
        replies.push(JSON.parse(options.body).data.content);
        return { ok: true, status: 200, headers: { get: () => null },
          json: async () => ({}) };
      }
    }
  };
}

const passOpts = (pack, days, bot = BOT) => [
  { name: 'bot', type: 6, value: bot },
  { name: 'permission', type: 3, value: pack },
  ...(days == null ? [] : [{ name: 'days', type: 4, value: days }])
];

test('store: renewal keeps remaining days; replacement does not', () => {
  const { store } = storeWithGuild();
  store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'public-qa', days: 30
  }, NOW);
  // 10 days later, same pack + same admin, renew 30: expiry is
  // old expiry + 30 (60d from issue), not now + 30.
  const renewed = store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'public-qa', days: 30
  }, NOW + 10 * DAY);
  assert.equal(renewed.renewed, true);
  assert.equal(renewed.capped, false);
  assert.equal(Date.parse(renewed.pass.expiresAt), NOW + 60 * DAY);
  // Different admin = replacement from now, previous reported.
  const replaced = store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN_B,
    permissionPack: 'public-qa', days: 30
  }, NOW + 10 * DAY);
  assert.equal(replaced.renewed, false);
  assert.equal(replaced.previous.responsibleAdminId, ADMIN);
  assert.equal(Date.parse(replaced.pass.expiresAt), NOW + 40 * DAY);
  // Different pack = replacement too (can shorten deliberately).
  const downgraded = store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN_B,
    permissionPack: 'community-helper', days: 7
  }, NOW + 10 * DAY);
  assert.equal(downgraded.renewed, false);
  assert.equal(Date.parse(downgraded.pass.expiresAt), NOW + 17 * DAY);
});

test('store: renewal cannot stack beyond 90 days from now', () => {
  const { path, store } = storeWithGuild();
  store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'public-qa', days: 90
  }, NOW);
  const renewed = store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'public-qa', days: 90
  }, NOW + DAY);
  assert.equal(renewed.renewed, true);
  assert.equal(renewed.capped, true);
  assert.equal(Date.parse(renewed.pass.expiresAt), NOW + 91 * DAY);
  // Reloads cleanly: expiresAt - issuedAt stays within the cap.
  const reloaded = createGuildStore({ filePath: path, ...silent });
  assert.ok(reloaded.getSimplePass(GUILD, BOT, NOW + DAY));
});

test('store: list is soonest-expiry first; summary counts expiring', () => {
  const { store } = storeWithGuild();
  store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'public-qa', days: 30
  }, NOW);
  store.issueSimplePass(GUILD, {
    botId: BOT_B, responsibleAdminId: ADMIN,
    permissionPack: 'public-qa', days: 5
  }, NOW);
  assert.deepEqual(
    store.listSimplePasses(GUILD, NOW).map(p => p.botId), [BOT_B, BOT]);
  const summary = store.simplePassSummary(GUILD, NOW);
  assert.equal(summary.active, 2);
  assert.equal(summary.expiringSoon, 1);
  assert.equal(Date.parse(summary.nextExpiryAt), NOW + 5 * DAY);
  // Expired never counts.
  assert.equal(store.simplePassSummary(GUILD, NOW + 31 * DAY).active, 0);
});

test('handler: Official announcements needs Administrator', async () => {
  const { store } = storeWithGuild();
  const replies = [];
  let result = await handleInteraction(
    interaction('pass', passOpts('official-announcements')),
    ctx(store, replies));
  assert.equal(result.reason, 'simple-pass-official-needs-admin');
  assert.match(replies.at(-1), /Administrator/);
  assert.equal(store.getSimplePass(GUILD, BOT, NOW), null);
  result = await handleInteraction(
    interaction('pass', passOpts('official-announcements'),
      { permissions: '8' }), // Administrator
    ctx(store, replies));
  assert.equal(result.reason, 'simple-pass-issued');
  assert.match(replies.at(-1), /does not prove official identity/);
  // Manage Server can still issue the other packs.
  result = await handleInteraction(
    interaction('pass', passOpts('community-helper', null, BOT_B)),
    ctx(store, replies));
  assert.equal(result.reason, 'simple-pass-issued');
});

test('handler: issue reply explains pack; renewal/replacement say so', async () => {
  const { store } = storeWithGuild();
  const replies = [];
  await handleInteraction(
    interaction('pass', passOpts('public-qa', 30)), ctx(store, replies));
  assert.match(replies.at(-1), /no direct messages, no links/);
  assert.match(replies.at(-1), /30d left/);
  const renewed = await handleInteraction(
    interaction('pass', passOpts('public-qa', 30)),
    ctx(store, replies, NOW + 10 * DAY));
  assert.equal(renewed.renewed, true);
  assert.match(replies.at(-1), /Renewed: the days already left were kept/);
  assert.equal(
    Date.parse(store.getSimplePass(GUILD, BOT, NOW + 10 * DAY).expiresAt),
    NOW + 60 * DAY);
  const replaced = await handleInteraction(
    interaction('pass', passOpts('community-helper', 7),
      { userId: ADMIN_B }),
    ctx(store, replies, NOW + 10 * DAY));
  assert.equal(replaced.renewed, false);
  assert.match(replies.at(-1), /Replaced the previous pass \(Public Q&A/);
  assert.match(replies.at(-1), new RegExp(ADMIN));
});

test('handler: pass-list flags expiring, checks one bot, fits reply', async () => {
  const { store } = storeWithGuild();
  const replies = [];
  store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'public-qa', days: 5
  }, NOW);
  store.issueSimplePass(GUILD, {
    botId: BOT_B, responsibleAdminId: ADMIN,
    permissionPack: 'community-helper', days: 30
  }, NOW);
  await handleInteraction(interaction('pass-list'), ctx(store, replies));
  assert.match(replies.at(-1), /soonest expiry first/);
  assert.match(replies.at(-1), /⚠️ 1 expiring within 7 days/);
  assert.ok(replies.at(-1).indexOf(BOT) < replies.at(-1).indexOf(BOT_B));
  // Single-bot check: detail for holder, honest none for others.
  let result = await handleInteraction(interaction('pass-list', [
    { name: 'bot', type: 6, value: BOT }
  ]), ctx(store, replies));
  assert.equal(result.reason, 'simple-pass-check');
  assert.match(replies.at(-1), /has an active Simple Pass/);
  assert.match(replies.at(-1), /expiring within 7 days/);
  result = await handleInteraction(interaction('pass-list', [
    { name: 'bot', type: 6, value: '923456789012345678' }
  ]), ctx(store, replies));
  assert.equal(result.pass, null);
  assert.match(replies.at(-1), /never issued, already revoked, or expired/);
  // 100 passes: reply stays within Discord's 2000 chars and
  // says how many were hidden instead of cutting mid-line.
  for (let i = 0; i < 98; i += 1) {
    store.issueSimplePass(GUILD, {
      botId: String(100000000000000000n + BigInt(i) * 7n + 1n),
      responsibleAdminId: ADMIN,
      permissionPack: 'public-qa', days: 30
    }, NOW);
  }
  await handleInteraction(interaction('pass-list'), ctx(store, replies));
  assert.ok(replies.at(-1).length <= 2000,
    `reply ${replies.at(-1).length} chars`);
  assert.match(replies.at(-1), /more not shown/);
  assert.match(replies.at(-1), /pass-list bot:/);
});

test('handler: revoke reply names what ended; status flags expiring', async () => {
  const { store } = storeWithGuild();
  const replies = [];
  store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'community-helper', days: 5
  }, NOW);
  await handleInteraction(interaction('status'), ctx(store, replies));
  assert.match(replies.at(-1), /1 expiring within 7 days/);
  const result = await handleInteraction(interaction('pass-revoke', [
    { name: 'bot', type: 6, value: BOT }
  ]), ctx(store, replies));
  assert.equal(result.revoked, true);
  assert.match(replies.at(-1), /Community helper/);
  assert.match(replies.at(-1), new RegExp(ADMIN));
  await handleInteraction(interaction('pass-revoke', [
    { name: 'bot', type: 6, value: BOT }
  ]), ctx(store, replies));
  assert.match(replies.at(-1), /already revoked, or expired/);
});

test('command + helpers: descriptive choices, optional check, time left', () => {
  const pass = VERANTH_COMMAND.options.find(o => o.name === 'pass');
  for (const choice of pass.options[1].choices) {
    assert.ok(choice.name.length > 20, choice.name);
    assert.ok(choice.name_localizations['zh-TW'].length > 8);
  }
  const list = VERANTH_COMMAND.options.find(o => o.name === 'pass-list');
  assert.deepEqual(list.options.map(o => [o.name, o.required]),
    [['bot', false]]);
  assert.match(simplePassPackDescription('public-qa', 'zh-TW'), /不能私訊/);
  assert.equal(
    simplePassTimeLeft(new Date(NOW + 3 * DAY).toISOString(), NOW),
    '3d left');
  assert.equal(
    simplePassTimeLeft(new Date(NOW + 5 * 3600000).toISOString(), NOW, 'zh-TW'),
    '剩 5 小時');
  assert.equal(
    simplePassTimeLeft(new Date(NOW - 1).toISOString(), NOW), 'expired');
});

test('handler: zh-TW guild gets zh renewal + expiring text', async () => {
  const { store } = storeWithGuild('zh-TW');
  const replies = [];
  store.issueSimplePass(GUILD, {
    botId: BOT, responsibleAdminId: ADMIN,
    permissionPack: 'public-qa', days: 5
  }, NOW);
  await handleInteraction(interaction('pass-list'), ctx(store, replies));
  assert.match(replies.at(-1), /快到期的在最上面/);
  assert.match(replies.at(-1), /7 天內到期/);
  await handleInteraction(
    interaction('pass', passOpts('public-qa', 30)), ctx(store, replies));
  assert.match(replies.at(-1), /已續發/);
  assert.match(replies.at(-1), /剩餘天數保留/);
});
