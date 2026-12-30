// Red-team route 4 — bot blind spots + privacy-doc alignment
// (written by Muse).
// Claims under attack: presented names (global_name/nick) were only
// checked for presence, identical avatar hashes were ignored, eight
// aged accounts sharing one avatar and a "Free Nitro" display name
// all allowed at trust ~81, a lone freegift9999 allowed, expired
// activity roster hashes were never cleared, and /veranth setup
// never reminded the admin who else can see the card channel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, readFileSync, rmSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  memberToAccount, membersToAccounts, usernameFeatures, toJoinRecord,
  cohortStats, batchCoordinationFlag, scamNameFlag, cheapJoinPrecheck
} from '../bot/signals.js';
import { createJoinTracker } from '../bot/index.js';
import { createBatchContext } from '../bot/batch-context.js';
import { createGuildStore } from '../bot/guild-store.js';
import { handleInteraction } from '../bot/official.js';
import { createVeranthClient } from '../src/index.js';

const BASE = Date.now();
let seq = 0;
const snowflake = daysAgo => String(
  (BigInt(Math.floor(BASE - daysAgo * 86400000 - 1420070400000)) << 22n)
  | BigInt(++seq));
const GUILD = '111111111111111111';
const member = (username, daysAgo, opts = {}) => ({
  guild_id: GUILD,
  pending: opts.pending ?? false,
  ...(opts.nick ? { nick: opts.nick } : {}),
  user: {
    id: snowflake(daysAgo), username,
    global_name: opts.global === undefined ? username : opts.global,
    avatar: opts.avatar === undefined ? `avatarhash${seq}xyz` : opts.avatar,
    bot: Boolean(opts.bot), public_flags: opts.flags ?? 64,
    discriminator: '0'
  }
});
const silent = { log: () => {}, errorLog: () => {} };

test('presented names are scored: global_name, nick, homoglyph, leet', () => {
  const clean = toJoinRecord({
    member: member('innocent_user', 900, { global: 'Free Nitro' }),
    joinedAtMs: BASE
  }, BASE);
  assert.equal(clean.name.hasKeyword, true, 'display name keyword seen');
  const nick = toJoinRecord({
    member: member('innocent_user', 900, { nick: 'freegift9999' }),
    joinedAtMs: BASE
  }, BASE);
  assert.equal(nick.name.hasKeyword, true, 'nick keyword seen');
  assert.ok(nick.name.patternRisk >= 0.8);
  assert.equal(usernameFeatures('Ｆｒｅｅ Ｎｉｔｒｏ').hasKeyword, true,
    'fullwidth/spaced disguise folds');
  assert.equal(usernameFeatures('fr33g1ft9999').hasKeyword, true,
    'leetspeak keyword folds');
  assert.equal(usernameFeatures('mei_ling').hasKeyword, false);
  assert.equal(usernameFeatures('winnie98').hasKeyword, false,
    'ordinary names stay clean');
});

test('8 aged accounts, one avatar, Free Nitro display: review, not allow', () => {
  const names = ['alpha', 'bravo', 'charlie', 'delta',
    'echo', 'foxtrot', 'golf', 'hotel'];
  const joins = names.map((n, i) => ({
    member: member(`${n}_user`, 900 + i * 10, {
      global: 'Free Nitro', avatar: 'sameavatarhash123'
    }),
    joinedAtMs: BASE + i * 30000
  }));
  const accounts = membersToAccounts(joins, BASE + 7 * 30000);
  const client = createVeranthClient({ locale: 'en' });
  const { assessments } = client.assessBatch(accounts);
  for (const a of assessments) {
    assert.notEqual(a.recommendedAction, 'allow',
      'aged same-avatar Free Nitro cohort must not allow');
    assert.ok(a.trustScore < 70, `trust ${a.trustScore} must drop`);
  }
  const meta = accounts.at(-1)._meta;
  assert.equal(meta.sameAvatar, 8);
  assert.equal(meta.sameGlobalName, 8);
  assert.equal(meta.cohort.sameAvatarShare, 1);
  assert.equal(meta.cohort.keywordShare, 1);
  assert.ok(meta.cohort.suspicion >= 0.55);
  assert.ok(accounts.at(-1).contentGroup, 'cohort content group set');
  // Batch flag: review floor, crossing alert at the 4th join so the
  // first three (already carded) are named retroactively.
  const fourth = batchCoordinationFlag(
    joins[3].member, joins.slice(0, 3), BASE + 3 * 30000);
  assert.equal(fourth.floorAction, 'review');
  assert.equal(fourth.crossing, true);
  assert.equal(fourth.earlierIds.length, 3);
  const eighth = batchCoordinationFlag(
    joins[7].member, joins.slice(0, 7), BASE + 7 * 30000);
  assert.equal(eighth.floorAction, 'review');
  assert.equal(eighth.sameAvatarCount, 8);
});

test('shared avatar+display with innocent name: challenge, not review', () => {
  const names = ['alpha', 'bravo', 'charlie', 'delta',
    'echo', 'foxtrot', 'golf', 'hotel'];
  const joins = names.map((n, i) => ({
    member: member(`${n}_fan`, 900 + i * 10, {
      global: 'Clan Night', avatar: 'clanavatarhash123'
    }),
    joinedAtMs: BASE + i * 30000
  }));
  const flag = batchCoordinationFlag(
    joins[7].member, joins.slice(0, 7), BASE + 7 * 30000);
  assert.equal(flag.floorAction, 'challenge',
    'clan/fan shared profile floors at challenge only');
  // Old friends, distinct avatars/names: no flag, allow.
  const friends = ['xiaoming', 'ah_jie', 'mei_ling', 'kenji_t']
    .map((n, i) => ({
      member: member(n, 900 + i * 300),
      joinedAtMs: BASE + i * 60000
    }));
  assert.equal(batchCoordinationFlag(
    friends[3].member, friends.slice(0, 3), BASE + 3 * 60000), null);
  const accounts = membersToAccounts(friends, BASE + 3 * 60000);
  const { assessments } = createVeranthClient({ locale: 'en' })
    .assessBatch(accounts);
  assert.ok(assessments.every(a => a.recommendedAction === 'allow'));
});

test('restored placeholder avatar never groups as same avatar', () => {
  const records = [0, 1, 2, 3].map(i => toJoinRecord({
    id: snowflake(900 + i), username: '', joinedAtMs: BASE + i * 60000,
    restored: true,
    member: {
      guild_id: GUILD,
      user: {
        id: snowflake(900 + i), username: '', global_name: null,
        avatar: 'restored', bot: false, public_flags: 64,
        discriminator: '0'
      }
    },
    restoredTraits: {
      hasGlobalName: true,
      name: {
        length: 8, digitTail: 0, digitRatio: 0, base: '',
        templateKey: `h:${'a'.repeat(32)}`, entropy: 3,
        hasKeyword: false, hasWeakKeyword: false,
        birthYearTail: false, patternRisk: 0.1
      }
    }
  }, BASE));
  const stats = cohortStats(records, BASE + 3 * 60000);
  assert.equal(stats.sameAvatarShare, 0);
  assert.equal(stats.sameGlobalNameShare, 0);
});

test('lone freegift9999 floors at challenge, never review/block', async () => {
  for (const m of [
    member('freegift9999', 0.5),
    member('freegift9999', 900),
    member('innocent_user', 900, { global: 'Free Nitro 9999' }),
    member('nitro_gift', 900, { global: 'Free Nitro' })
  ]) {
    const flag = scamNameFlag(m, BASE);
    assert.equal(flag?.floorAction, 'challenge', m.user.username);
  }
  assert.equal(scamNameFlag(member('mei_ling', 900), BASE), null);
  assert.equal(scamNameFlag(member('kevin1998', 900), BASE), null,
    'birth-year tail is not a scam name');
  assert.equal(cheapJoinPrecheck(
    member('freegift9999', 900), [], BASE).provisionalAction, 'challenge');

  const tracker = createJoinTracker({ locale: 'en', ...silent });
  const cards = [];
  const result = await tracker.handle(
    member('freegift9999', 900), async c => { cards.push(c); }, BASE);
  assert.equal(result.recommendedAction, 'challenge');
  assert.match(JSON.stringify(cards), /scam lure|詐騙誘餌/);
  const tracker2 = createJoinTracker({ locale: 'en', ...silent });
  const normal = await tracker2.handle(
    member('mei_ling', 900), async () => {}, BASE);
  assert.equal(normal.recommendedAction, 'allow');
});

test('expired activity windows and roster hashes are pruned', () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-route4-'));
  try {
    const activityFile = join(dir, 'activity.json');
    const ctx = createBatchContext({ activityFile, ...silent });
    const declared = ctx.declareActivity(GUILD, {
      startsAtMs: BASE, endsAtMs: BASE + 3600000,
      roster: ['student01', 'student02']
    });
    assert.equal(declared.rosterCount, 2);
    assert.match(readFileSync(activityFile, 'utf8'), /rosterHashes/);
    // After the window ends, listing prunes it and rewrites the file.
    assert.equal(ctx.listActivity(GUILD, BASE + 2 * 3600000).length, 0);
    const onDisk = JSON.parse(readFileSync(activityFile, 'utf8'));
    assert.equal(onDisk.windows.length, 0,
      'expired roster hashes removed from disk');
    // An already-expired window found on disk at load is pruned too.
    const ctx2 = createBatchContext({ activityFile, ...silent });
    ctx2.declareActivity(GUILD, {
      startsAtMs: BASE - 7200000, endsAtMs: BASE - 3600000,
      roster: ['old01']
    });
    const ctx3 = createBatchContext({ activityFile, ...silent });
    assert.equal(ctx3.listActivity(GUILD, BASE).length, 0);
    assert.equal(
      JSON.parse(readFileSync(activityFile, 'utf8')).windows.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('setup reply reminds who can see the card channel', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-route4-setup-'));
  try {
    const guildStore = createGuildStore({
      filePath: join(dir, 'guilds.json'), ...silent
    });
    const CHAN = '123456789012345678';
    const ROLE = '223456789012345678';
    const replies = [];
    const json = body => ({
      ok: true, status: 200, headers: { get: () => null },
      json: async () => body
    });
    const fetchImpl = async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('/interactions/')) {
        replies.push(JSON.parse(opts.body));
        return json({});
      }
      if (u.endsWith(`/channels/${CHAN}`)) {
        return json({
          id: CHAN, guild_id: GUILD, name: 'veranth-cards', type: 0,
          permission_overwrites: [
            { id: GUILD, type: 0, allow: '0', deny: '1024' },
            { id: ROLE, type: 0, allow: '1024', deny: '0' }
          ]
        });
      }
      if (u.endsWith(`/guilds/${GUILD}/roles`)) {
        return json([
          { id: GUILD, name: '@everyone', permissions: '0' },
          { id: ROLE, name: 'All Members', permissions: '0' }
        ]);
      }
      if (u.endsWith(`/guilds/${GUILD}`)) {
        return json({ id: GUILD, name: 'Test Guild' });
      }
      throw new Error(`unexpected fetch ${u}`);
    };
    const result = await handleInteraction({
      id: '923456789012345678', token: 'a'.repeat(40), type: 2,
      guild_id: GUILD,
      member: { user: { id: '623456789012345678' }, permissions: '32' },
      data: {
        name: 'veranth',
        options: [{
          name: 'setup', type: 1,
          options: [
            { name: 'channel', type: 7, value: CHAN },
            { name: 'locale', type: 3, value: 'en' }
          ]
        }]
      }
    }, {
      token: 'x'.repeat(60), guildStore, trackers: {},
      deps: { fetchImpl, now: () => BASE, ...silent }
    });
    assert.equal(result.reason, 'setup');
    const content = replies.at(-1).data.content;
    assert.match(content, /Who can see the cards/);
    assert.match(content, /All Members/,
      'broad allowed role is named in the reminder');
    assert.match(content, /cannot prove only reviewers/);
    assert.equal(guildStore.getGuild(GUILD).configuredBy,
      '623456789012345678');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('privacy docs disclose logs, configuredBy, RAM-always baseline', () => {
  const root = new URL('..', import.meta.url).pathname;
  const en = readFileSync(join(root, 'docs/PRIVACY.md'), 'utf8');
  const zh = readFileSync(join(root, 'docs/PRIVACY.zh-TW.md'), 'utf8');
  for (const doc of [en, zh]) {
    assert.match(doc, /configuredBy/);
  }
  assert.match(en, /logs \*\*do contain names\*\*/);
  assert.match(en, /always processed in RAM/);
  assert.match(zh, /含有名字/);
  assert.match(zh, /永遠在記憶體處理/);
  assert.doesNotMatch(en, /Optional per-guild stores, only if/);
  assert.doesNotMatch(zh, /選配的每 guild 儲存，營運者啟用才有/);
});
