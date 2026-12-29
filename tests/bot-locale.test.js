// VERANTH_LOCALE (v0.8.0, Built with Muse): English by default,
// zh-TW keeps the original Chinese card, bad values fail loudly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCard, buildBurstSummaryCard, buildPassCoordinationAlertCard,
  buildBatchCoordinationAlertCard } from '../bot/card.js';
import { validateConfig, validateBotConfig } from '../bot/config.js';
import { normalizeLocale } from '../bot/i18n.js';
import { classifyCloseCode, httpError } from '../bot/reliability.js';
import { evaluateChannelPrivacy } from '../bot/channel-privacy.js';

const TOKEN = 'x'.repeat(50);
const base = {
  DISCORD_BOT_TOKEN: TOKEN,
  VERANTH_ADMIN_CHANNEL_ID: '123456789012345678',
  VERANTH_GUILD_ID: '123456789012345679'
};
const member = { user: { username: 'alen1115.', global_name: 'Alen1115' } };
const account = {
  displayName: 'Alen1115',
  _meta: { accountAgeDays: 0, hasAvatar: true, hasGlobalName: true,
    joins1m: 1, joins10m: 1, joins30m: 1 }
};
const assessment = {
  recommendedAction: 'allow', trustScore: 81, automationRisk: 14,
  coordinationRisk: 5, confidence: 62,
  reasons: [{ code: 'sparse-benign' }, { code: 'new-account' }]
};
const cardText = card => JSON.stringify(card.embeds[0]);

test('locale: default is English, zh-TW selectable, variants normalize', () => {
  assert.equal(validateConfig(base).locale, 'en');
  assert.equal(validateConfig({ ...base, VERANTH_LOCALE: 'zh-TW' }).locale, 'zh-TW');
  assert.equal(validateConfig({ ...base, VERANTH_LOCALE: 'ZH_tw' }).locale, 'zh-TW');
  assert.equal(validateConfig({ ...base, VERANTH_LOCALE: 'en-US' }).locale, 'en');
  assert.equal(normalizeLocale('fr'), null);
  assert.equal(validateBotConfig({
    token: TOKEN, channelId: base.VERANTH_ADMIN_CHANNEL_ID,
    guildId: base.VERANTH_GUILD_ID, locale: 'zh-TW'
  }).locale, 'zh-TW');
});

test('locale: bad value is a loud bilingual startup error', () => {
  assert.throws(
    () => validateConfig({ ...base, VERANTH_LOCALE: 'fr' }),
    /VERANTH_LOCALE.*en.*zh-TW/s);
  assert.throws(
    () => validateConfig({ ...base, VERANTH_LOCALE: 'chinese' }),
    /VERANTH_LOCALE/);
});

test('locale: default card is English, zh-TW card is the original Chinese', () => {
  const en = cardText(buildCard(member, account, assessment, 0));
  assert.match(en, /VERANTH suggestion/);
  assert.match(en, /Trust score/);
  assert.doesNotMatch(en, /建議放行|信任分數/);
  const zh = cardText(buildCard(member, account, assessment, 0, null, 'zh-TW'));
  assert.match(zh, /建議放行/);
  assert.match(zh, /信任分數/);
  // Scores identical across languages.
  for (const n of ['81', '14', '5', '62']) {
    assert.ok(en.includes(n) && zh.includes(n), n);
  }
});

test('locale: burst summary and warnings follow the locale', () => {
  const summary = { total: 30, counts: { allow: 20, review: 10 } };
  assert.match(cardText(buildBurstSummaryCard(summary, 0)), /summary/i);
  assert.match(cardText(buildBurstSummaryCard(summary, 0, 'zh-TW')), /摘要/);
  assert.match(classifyCloseCode(4004).message, /token/i);
  assert.match(classifyCloseCode(4004, 'zh-TW').message, /鑰匙/);
  assert.match(httpError(403), /Embed Links/);
  assert.match(httpError(403, 'zh-TW'), /嵌入連結/);
});

test('locale: privacy guard message follows config locale', () => {
  const payloads = { channel: null, guild: null, roles: null };
  const en = evaluateChannelPrivacy(payloads,
    { guildId: base.VERANTH_GUILD_ID, channelId: base.VERANTH_ADMIN_CHANNEL_ID });
  assert.match(en.message, /paused/i);
  const zh = evaluateChannelPrivacy(payloads,
    { guildId: base.VERANTH_GUILD_ID, channelId: base.VERANTH_ADMIN_CHANNEL_ID, locale: 'zh-TW' });
  assert.match(zh.message, /建議卡已暫停/);
});

test('card footers: no "private test" wording on any card (Built with Muse)', () => {
  const alert = { coordinatedCount: 3, earlierAgentIds: ['a1'], currentAgentId: 'a2' };
  const summary = { total: 30, counts: { allow: 20, review: 10 } };
  const cards = [
    buildCard(member, account, assessment, 0),
    buildCard(member, account, assessment, 0, null, 'zh-TW'),
    buildPassCoordinationAlertCard(alert, 0),
    buildPassCoordinationAlertCard(alert, 0, 'zh-TW'),
    buildBatchCoordinationAlertCard(alert, 0),
    buildBatchCoordinationAlertCard(alert, 0, 'zh-TW'),
    buildBurstSummaryCard(summary, 0),
    buildBurstSummaryCard(summary, 0, 'zh-TW')
  ];
  for (const card of cards) {
    const footer = card.embeds[0].footer.text;
    assert.doesNotMatch(footer, /private test|私人測試/);
    assert.match(footer, /^VERANTH · /);
  }
  assert.equal(cards[0].embeds[0].footer.text,
    'VERANTH · suggestion only, no action taken · public join signals only');
  assert.equal(cards[1].embeds[0].footer.text,
    'VERANTH · 只建議不執行 · 資料只用公開加入訊號');
});

test('bot avatar script writes a valid 1024x1024 PNG (Built with Muse)', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const out = join(mkdtempSync(join(tmpdir(), 'veranth-avatar-')), 'bot-avatar.png');
  execFileSync(process.execPath,
    [new URL('../scripts/make-bot-avatar.mjs', import.meta.url).pathname, out],
    { stdio: 'pipe' });
  const png = readFileSync(out);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 1024); // IHDR width
  assert.equal(png.readUInt32BE(20), 1024); // IHDR height
});
