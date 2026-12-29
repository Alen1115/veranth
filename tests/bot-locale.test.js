// VERANTH_LOCALE (v0.8.0, Built with Muse): English by default,
// zh-TW keeps the original Chinese card, bad values fail loudly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCard, buildBurstSummaryCard } from '../bot/card.js';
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
