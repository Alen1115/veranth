// VERANTH Discord bot — card/log language (v0.8.0, Built with Muse).
// VERANTH_LOCALE=en (default, English first) or zh-TW. Every
// user-facing bot string picks one of the two; there is no third
// language and no silent fallback for a misspelled value (config.js
// refuses to start instead).

export const SUPPORTED_LOCALES = Object.freeze(['en', 'zh-TW']);
export const DEFAULT_LOCALE = 'en';

/** Normalize a locale spelling -> 'en' | 'zh-TW' | null (unknown).
 *  Accepts case/underscore variants and en-US / zh-Hant-TW style
 *  tags; anything else is null so config can fail loudly. */
export function normalizeLocale(value) {
  if (value == null) return null;
  const text = String(value).trim().toLowerCase().replace(/_/g, '-');
  if (!text) return null;
  if (text === 'en' || text.startsWith('en-')) return 'en';
  if (text === 'zh-tw' || text === 'zh-hant-tw' || text === 'zh-hant'
    || text === 'tw') return 'zh-TW';
  return null;
}

/** Resolve any caller-supplied locale to a supported one. Internal
 *  callers pass the validated config locale; garbage falls back to
 *  the default rather than crashing a card. */
export function resolveLocale(value) {
  return normalizeLocale(value) ?? DEFAULT_LOCALE;
}

/** Pick the string for a locale: t(locale, english, traditionalChinese). */
export function t(locale, en, zh) {
  return resolveLocale(locale) === 'zh-TW' ? zh : en;
}

/** Locale from an env-like object (VERANTH_LOCALE): unset/empty is
 *  English (the default), zh-TW is Traditional Chinese, and any
 *  other value is a loud bilingual error — never a silent fallback,
 *  so a typo cannot quietly switch a demo/CLI back to a language
 *  the operator did not pick. Used by examples, bot/mock-test.js
 *  and bot/pass-cli.js; the bot itself validates through
 *  bot/config.js. */
export function localeFromEnv(env = process.env) {
  const raw = env?.VERANTH_LOCALE;
  if (raw == null || String(raw).trim() === '') return DEFAULT_LOCALE;
  const locale = normalizeLocale(raw);
  if (!locale) {
    throw new Error(
      'VERANTH_LOCALE must be en (English, the default) or zh-TW ' +
      '(Traditional Chinese), or empty for English. ' +
      '(中文：VERANTH_LOCALE 只能是 en（英文，預設）或 ' +
      'zh-TW（繁體中文），或留空用英文。)');
  }
  return locale;
}

/** Bilingual message with the chosen locale first: English first
 *  for en (the default), Chinese first for zh-TW. Both languages
 *  stay present so either operator can still read it. */
export function bilingualMessage(locale, en, zh) {
  return resolveLocale(locale) === 'zh-TW'
    ? `${zh} (EN: ${en})`
    : `${en} （中文：${zh}）`;
}

/** Reorder an existing "中文… (EN: English…)" message so the
 *  chosen locale comes first. Messages without that marker (core
 *  English errors, already-localized text) pass through unchanged. */
export function localizeBilingualMessage(message, locale) {
  const text = String(message ?? '');
  const marker = text.indexOf('(EN:');
  if (marker < 0) return text;
  const zh = text.slice(0, marker).trimEnd();
  let en = text.slice(marker + '(EN:'.length).trim();
  if (en.endsWith(')')) en = en.slice(0, -1).trimEnd();
  if (!zh || !en) return text;
  return bilingualMessage(locale, en, zh);
}
