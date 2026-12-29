// Red-team bot Low batch + undecided embed-size items, run and
// fixed by Muse:
//  - burst summary sample names: "#" must be escaped, or a name at
//    the start of its own line renders as a Discord heading;
//  - bot/.env duplicate keys: loud error, never later-line-wins;
//  - channel-privacy log names: no clickable link may ride the log;
//  - embed size: a maximal emoji/CJK card must stay inside every
//    Discord limit (per-part caps, 6000 total counted in code
//    points AND UTF-16 units, conservative JSON byte budget), or
//    Discord rejects the whole card and the admin sees nothing.
// All Discord REST traffic is mocked fetch; no network, no real token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildCard, buildBurstSummaryCard, buildPassCoordinationAlertCard,
  buildBatchCoordinationAlertCard, sanitize, guardEmbedCard,
  discordTextLength, embedTextLength, DISCORD_EMBED_LIMITS
} from '../bot/card.js';
import { parseEnvText, loadConfig } from '../bot/config.js';
import {
  evaluateChannelPrivacy, resetChannelPrivacyCache, VIEW_CHANNEL
} from '../bot/channel-privacy.js';
import { postToAdminChannel, resetCardPostState } from '../bot/index.js';

const GUILD_ID = '123456789012345678';
const CHANNEL_ID = '223456789012345678';
const MOD_ROLE_ID = '323456789012345678';
const TOKEN = 'x'.repeat(60);
const EMOJI = '😀'.repeat(600);

/** Every Discord embed limit, under both character countings. */
function assertCardWithinLimits(card) {
  assert.ok(card.embeds.length <= DISCORD_EMBED_LIMITS.embeds);
  let totalCp = 0;
  let totalUtf16 = 0;
  const check = (text, limit, label) => {
    const trimmed = String(text ?? '').trim();
    assert.ok(discordTextLength(trimmed) <= limit,
      `${label}: ${discordTextLength(trimmed)} code points > ${limit}`);
    assert.ok(trimmed.length <= limit,
      `${label}: ${trimmed.length} UTF-16 units > ${limit}`);
    totalCp += discordTextLength(trimmed);
    totalUtf16 += trimmed.length;
  };
  for (const embed of card.embeds) {
    check(embed.title, DISCORD_EMBED_LIMITS.title, 'title');
    check(embed.description, DISCORD_EMBED_LIMITS.description, 'description');
    check(embed.footer?.text, DISCORD_EMBED_LIMITS.footer, 'footer');
    check(embed.author?.name, DISCORD_EMBED_LIMITS.authorName, 'author');
    assert.ok(embed.fields.length <= DISCORD_EMBED_LIMITS.fields);
    for (const field of embed.fields) {
      assert.ok(field.name.trim(), 'field name must not be empty');
      assert.ok(field.value.trim(), 'field value must not be empty');
      check(field.name, DISCORD_EMBED_LIMITS.fieldName, 'field name');
      check(field.value, DISCORD_EMBED_LIMITS.fieldValue, 'field value');
    }
  }
  assert.ok(totalCp <= DISCORD_EMBED_LIMITS.total,
    `total ${totalCp} code points > 6000`);
  assert.ok(totalUtf16 <= DISCORD_EMBED_LIMITS.total,
    `total ${totalUtf16} UTF-16 units > 6000`);
  assert.equal(embedTextLength(card), totalCp);
  const bytes = Buffer.byteLength(JSON.stringify(card));
  assert.ok(bytes <= DISCORD_EMBED_LIMITS.payloadBytes,
    `JSON ${bytes} bytes > ${DISCORD_EMBED_LIMITS.payloadBytes}`);
}

test('low: burst sample names cannot become headings (# escaped)', () => {
  assert.equal(sanitize('# Big heading'), '\\# Big heading');
  assert.equal(sanitize('## sub'), '\\#\\# sub');
  assert.equal(sanitize('-# small'), '-\\# small');
  const card = buildBurstSummaryCard({
    total: 3,
    sampleNames: ['# Big heading', '## sub heading', '-# subtext']
  });
  const sample = card.embeds[0].fields
    .find(f => f.name.includes('Sample names')).value;
  assert.ok(!/^#/m.test(sample), sample);
  assert.ok(!/^-#/m.test(sample), sample);
  assert.match(sample, /\\# Big heading/);
  // The individual card escapes it too (same sanitize path).
  const single = buildCard(
    { user: { username: '#boss' } },
    { displayName: '# Big heading', _meta: {} },
    { recommendedAction: 'allow', reasons: [] });
  assert.match(single.embeds[0].description, /\\# Big heading/);
  assert.ok(!single.embeds[0].description.includes('**#'));
});

test('low: .env duplicate key is a loud error, never later-line-wins', () => {
  assert.throws(
    () => parseEnvText('VERANTH_LOCALE=en\nVERANTH_LOCALE=zh-TW\n'),
    /VERANTH_LOCALE.*第 1 行和第 2 行/);
  // `export X=` is the same key; empty second copy still counts.
  assert.throws(
    () => parseEnvText('export A=1\nA=\n'), /A 出現兩次/);
  // The error names the key and lines, never the values: one of
  // them may be the token.
  let message = '';
  try {
    parseEnvText(`DISCORD_BOT_TOKEN=${'a'.repeat(50)}\n` +
      `DISCORD_BOT_TOKEN=${'b'.repeat(50)}\n`);
  } catch (err) { message = err.message; }
  assert.match(message, /DISCORD_BOT_TOKEN/);
  assert.ok(!message.includes('a'.repeat(20)));
  assert.ok(!message.includes('b'.repeat(20)));
  // Commented-out duplicates (the .env.example optional lines) are
  // not duplicates.
  assert.deepEqual(
    parseEnvText('#VERANTH_LOCALE=en\nVERANTH_LOCALE=zh-TW\n'),
    { VERANTH_LOCALE: 'zh-TW' });
  // Through loadConfig: a duplicated token line refuses startup
  // instead of silently using whichever line came last.
  const dir = mkdtempSync(join(tmpdir(), 'veranth-env-dup-'));
  const envPath = join(dir, '.env');
  writeFileSync(envPath,
    `DISCORD_BOT_TOKEN=${TOKEN}\n` +
    `VERANTH_ADMIN_CHANNEL_ID=${CHANNEL_ID}\n` +
    `VERANTH_GUILD_ID=${GUILD_ID}\n` +
    `DISCORD_BOT_TOKEN=${'y'.repeat(60)}\n`);
  assert.throws(() => loadConfig({}, envPath), /DISCORD_BOT_TOKEN 出現兩次/);
});

test('low: channel-privacy log names carry no clickable link', () => {
  const result = evaluateChannelPrivacy({
    channel: {
      id: CHANNEL_ID, guild_id: GUILD_ID, type: 0,
      name: 'evil.com/phish',
      permission_overwrites: [
        { id: GUILD_ID, type: 0, allow: '0', deny: String(VIEW_CHANNEL) },
        { id: MOD_ROLE_ID, type: 0, allow: String(VIEW_CHANNEL), deny: '0' }
      ]
    },
    guild: { id: GUILD_ID, name: 'https://evil.example/free' },
    roles: [
      { id: GUILD_ID, name: '@everyone', permissions: '0' },
      { id: MOD_ROLE_ID, name: 'discord.gg/xxxx <#123456789012345678>',
        permissions: '0' }
    ]
  }, { token: TOKEN, channelId: CHANNEL_ID, guildId: GUILD_ID, locale: 'en' });
  assert.equal(result.ok, true);
  for (const text of [result.message, result.guildName,
    result.channelName, result.allowedRoles[0].name]) {
    assert.ok(!text.includes('https://'), text);
    assert.ok(!text.includes('evil.com'), text);
    assert.ok(!text.includes('evil.example'), text);
    assert.ok(!text.includes('discord.gg'), text);
    assert.ok(!text.includes('<#123456789012345678>'), text);
  }
  // Ordinary names (incl. version numbers) pass through unchanged.
  const plain = evaluateChannelPrivacy({
    channel: {
      id: CHANNEL_ID, guild_id: GUILD_ID, type: 0, name: 'veranth-admin',
      permission_overwrites: [
        { id: GUILD_ID, type: 0, allow: '0', deny: String(VIEW_CHANNEL) },
        { id: MOD_ROLE_ID, type: 0, allow: String(VIEW_CHANNEL), deny: '0' }
      ]
    },
    guild: { id: GUILD_ID, name: 'v0.7.5 club' },
    roles: [
      { id: GUILD_ID, name: '@everyone', permissions: '0' },
      { id: MOD_ROLE_ID, name: 'reviewers', permissions: '0' }
    ]
  }, { token: TOKEN, channelId: CHANNEL_ID, guildId: GUILD_ID, locale: 'en' });
  assert.equal(plain.guildName, 'v0.7.5 club');
  assert.equal(plain.channelName, 'veranth-admin');
  assert.equal(plain.allowedRoles[0].name, 'reviewers');
});

test('embed: Discord counts code points after trim (emoji = 1, not 2)', () => {
  assert.equal(discordTextLength('😀'.repeat(10)), 10);
  assert.equal(discordTextLength('  hello  '), 5);
  assert.equal(discordTextLength('👨‍👩‍👧'), 5); // ZWJ sequence: every part counts
  assert.equal(discordTextLength(null), 0);
});

test('embed: maximal emoji/CJK cards stay inside every limit', () => {
  for (const locale of ['en', 'zh-TW']) {
    const card = buildCard(
      { user: { username: EMOJI + '['.repeat(600), global_name: EMOJI } },
      {
        displayName: EMOJI + '['.repeat(600),
        _meta: {
          isBot: true, pending: true, accountAgeDays: 0,
          joins1m: 99999, joins10m: 99999, joins30m: 99999,
          cohort: {
            new7dShare: 1, new1dShare: 1, noAvatarShare: 1,
            templateShare: 1, sameDayCreatedShare: 1, pendingShare: 1
          }
        }
      },
      {
        recommendedAction: 'block', trustScore: 0, automationRisk: 100,
        coordinationRisk: 100, confidence: 100,
        reasons: Array.from({ length: 50 }, (_, i) => ({
          code: `unknown-${i}`,
          text: `${i}${EMOJI}`, textEn: `${i}${EMOJI}`, textZh: `${i}${EMOJI}`
        })),
        passNotice: {
          textEn: EMOJI, textZh: EMOJI,
          memberLabelEn: EMOJI, memberLabelZh: EMOJI
        },
        batchCoordination: {
          flagged: true, floorAction: 'review',
          textEn: EMOJI, textZh: EMOJI
        }
      },
      Date.now(),
      {
        status: 'verified', recommendation: 'allow', degraded: true,
        officialNameWarning: true, retroactiveAlert: true,
        cardTextEn: Array.from({ length: 30 }, () => EMOJI).join('\n'),
        cardTextZh: Array.from({ length: 30 }, () => EMOJI).join('\n'),
        memberLabelEn: EMOJI, memberLabelZh: EMOJI
      },
      locale);
    assertCardWithinLimits(card);
    // Trimming must not eat the warnings: the degraded/official
    // warnings are the part of the Pass field that must survive.
    const passField = card.embeds[0].fields
      .find(f => f.name.startsWith('VERANTH Pass'));
    assert.match(passField.value,
      /Warning: the name of this account looks official|警告：這個帳號的名字像官方/);
    assert.match(passField.value,
      /pass registry cannot be read|Pass 登記檔目前讀不到/);

    assertCardWithinLimits(buildBurstSummaryCard({
      total: 100000, overflow: true, windowSeconds: 60,
      counts: { allow: 1, challenge: 1, review: 1, block: 1, unknown: 1 },
      coordinated: true, coordinatedCount: 100000,
      passCoordinatedCount: 100000, batchCoordinatedCount: 100000,
      sampleNames: Array.from({ length: 10 },
        () => `# ${EMOJI}${'['.repeat(200)}`)
    }, Date.now(), locale));
    for (const build of [buildPassCoordinationAlertCard,
      buildBatchCoordinationAlertCard]) {
      assertCardWithinLimits(build({
        coordinatedCount: 100000,
        earlierAgentIds: Array.from({ length: 50 },
          () => EMOJI + '['.repeat(200)),
        currentAgentId: EMOJI,
        textEn: EMOJI, textZh: EMOJI
      }, Date.now(), locale));
    }
  }
});

test('embed: guard caps a generic oversized card, leaves normal cards alone', () => {
  const normal = {
    embeds: [{
      title: 't', description: 'd',
      fields: [{ name: 'n', value: 'v', inline: true }],
      footer: { text: 'f' }
    }],
    allowed_mentions: { parse: [] }
  };
  assert.deepEqual(guardEmbedCard(normal), normal);
  // Non-enumerable overflow callbacks on the card must survive the
  // guard (bot/index.js commits aggregated proofs through them).
  const withCallback = { embeds: [{ title: 'card-2' }] };
  let committed = 0;
  Object.defineProperty(withCallback, '__veranthOnPosted',
    { value: () => { committed++; } });
  guardEmbedCard(withCallback).__veranthOnPosted();
  assert.equal(committed, 1);
  // A frozen oversized card is trimmed, not thrown on.
  const frozen = Object.freeze({
    embeds: Object.freeze([Object.freeze({
      title: '😀'.repeat(500),
      fields: Object.freeze([Object.freeze(
        { name: 'n', value: '😀'.repeat(2000) })])
    })])
  });
  assertCardWithinLimits(guardEmbedCard(frozen));

  const huge = guardEmbedCard({
    embeds: Array.from({ length: 11 }, () => ({
      title: EMOJI.repeat(4),
      description: EMOJI.repeat(10),
      footer: { text: EMOJI.repeat(10) },
      author: { name: EMOJI.repeat(4) },
      fields: Array.from({ length: 30 }, (_, i) => ({
        name: EMOJI.repeat(4),
        value: `${EMOJI.repeat(4)}\nWarning: keep me ${i}`
      }))
    })),
    allowed_mentions: { parse: [] }
  });
  assertCardWithinLimits(huge);
  // Warning lines survive per-field capping even when the field is
  // almost all emoji (UTF-16 counting would halve it).
  const oneField = guardEmbedCard({
    embeds: [{
      title: 't',
      fields: [{ name: 'n', value: `${'😀'.repeat(2000)}\nWarning: keep me` }]
    }]
  });
  assertCardWithinLimits(oneField);
  assert.match(oneField.embeds[0].fields[0].value, /Warning: keep me/);
});

test('embed: posting boundary guards an oversized caller card', async () => {
  resetCardPostState();
  resetChannelPrivacyCache();
  let postedBody = null;
  const respond = data => ({
    ok: true, status: 200, headers: { get: () => null },
    json: async () => data, clone() { return { json: async () => data }; }
  });
  const fetchImpl = async (url, opts = {}) => {
    if ((opts.method ?? 'GET') === 'POST') {
      postedBody = JSON.parse(opts.body);
      return respond({ id: '1' });
    }
    if (url.includes(`/channels/${CHANNEL_ID}`)) {
      return respond({
        id: CHANNEL_ID, guild_id: GUILD_ID, name: 'veranth-admin', type: 0,
        permission_overwrites: [
          { id: GUILD_ID, type: 0, allow: '0', deny: String(VIEW_CHANNEL) }
        ]
      });
    }
    if (url.endsWith('/roles')) {
      return respond([{ id: GUILD_ID, name: '@everyone', permissions: '0' }]);
    }
    return respond({ id: GUILD_ID, name: 'guild' });
  };
  const result = await postToAdminChannel(
    { token: TOKEN, channelId: CHANNEL_ID, guildId: GUILD_ID, locale: 'en' },
    {
      embeds: [{
        title: EMOJI,
        description: EMOJI.repeat(10),
        fields: Array.from({ length: 25 }, () => ({
          name: EMOJI, value: EMOJI.repeat(4)
        })),
        footer: { text: EMOJI.repeat(10) }
      }],
      allowed_mentions: { parse: [] }
    },
    { fetchImpl, errorLog: () => {}, log: () => {} });
  assert.equal(result.ok, true);
  assert.ok(postedBody, 'card was posted');
  assertCardWithinLimits(postedBody);
});
