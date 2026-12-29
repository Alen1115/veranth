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
