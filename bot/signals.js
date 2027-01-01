// VERANTH Discord bot — signal computation from public join data only.
//
// What we can honestly measure from a GUILD_MEMBER_ADD event + the recent
// join stream (all public, no message content, no IP, no private data):
//   - account age from the snowflake id
//   - join rates in 1 / 10 / 30 minute windows + inter-join regularity
//   - 30-minute cohort accumulation (written by Muse): template /
//     goal / lifecycle evidence is also computed over the full
//     30-minute cohort, not only the 10-minute burst window, so a
//     drip raid (1 join / 5 min) accumulates evidence instead of
//     plateauing at challenge forever. Gated by cohort suspicion
//     plus self-resemblance, capped at review by join-only evidence;
//     a legitimate slow class joining over 30 minutes looks the same
//     and is batch-reviewed, never blocked, on this alone.
//   - cohort shares: accounts created within 1d/7d of each other, new
//     accounts (<=1d/7d/30d), no-avatar, no global_name, pending
//     (membership screening unfinished), bot flag, public_flags,
//     legacy discriminator, digit-tail / keyword / template names
//   - presented names, not just the username (red-team route 4,
//     written by Muse): username, global_name and server nick are
//     all scored for scam keywords / digit tails / templates, so a
//     clean username hiding behind a "Free Nitro" display name is
//     seen. Cohort grouping also uses the exact avatar hash (same
//     image file) and the exact display name: eight aged accounts
//     sharing one avatar and one scam display name are a cohort,
//     not eight independent old friends. Shared avatar/display name
//     alone is weak (fan/clan/event profile pictures are real), so
//     it is gated by scam-keyword / new-account / digit-tail traits
//     in cohort suspicion and only floors at challenge by itself.
//     Avatar/display grouping keys are hashed and RAM-only: the
//     optional memory file deliberately does not store the avatar
//     hash, so after a restart that grouping is unavailable (the
//     derived presented-name template hash does survive).
//
// What we CANNOT measure here and therefore OMIT instead of inventing
// (the engine lowers confidence for missing fields — that is honest):
//   beneficiaryConcentration (who profits), sharedHashClusterSize
//   (device/IP), reportsUpheld, appeals, activeDays, behaviorChange,
//   scopeViolation. hashGroup stays null for the same reason.
//   Note: the engine may still *derive* a beneficiary-like concentration
//   from a shared goalGroup; that is the engine's inference from the
//   observable "same guild, same burst window" target, not a measured
//   beneficiary signal from us. Cards/docs say so plainly.
//
// Join-only cap (audit #4): because every harm axis above is omitted,
// the engine sees joinOnlyEvidence=true / harmEvidence=false for bot
// accounts and caps the recommendation at review — join traits alone
// (which a legitimate class/orientation/fan crowd also produces)
// never recommend block. Block unlocks only when a platform supplies
// measured harm evidence (upheld reports, scope violation, ...).
// _meta repeats the flags for the card; the engine re-derives them
// from the omitted fields, since _meta is stripped before assessment
// and unknown account fields are rejected by SDK validation.
// Aged-account farms are the opposite limit (audit #3): old accounts
// with distinct avatars and diverse presented names joining at a
// normal pace look exactly like old friends here and may all be
// allowed. Sharing one avatar / display name, or carrying a scam
// keyword in any presented name, is now measured (above), so that
// farm shape no longer gets a free pass. The bot benchmark in
// src/benchmark.js measures both limits; do not quote engine-wide
// synthetic recall as bot recall.
//
// Proxy fields (defined here, documented, not hidden):
//   - behaviorEntropy  = profile-diversity proxy (avatar / global_name /
//     public_flags / name entropy). We do not observe behaviour.
//   - verificationLevel 'oauth' = "a Discord account exists". It is NOT
//     identity verification; card wording says so.
//   - cadenceRegularity = join-stream regularity, not activity cadence.
//   - networkClustering / goalCoordination = join-cohort clustering
//     toward this guild in this window, not a social graph.

import { createHash } from 'node:crypto';

const DISCORD_EPOCH = 1420070400000n;
const DAY_MS = 86400000;

export const clamp01 = v => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
const round3 = v => Math.round(v * 1000) / 1000;

/**
 * Account creation time (ms) from a Discord snowflake id.
 * Strict on purpose: BigInt() alone happily parses '0x10', a 100k-digit
 * string is a CPU/memory attack, a too-short id decodes to a fake
 * "ancient" account, and a future-dated id must read as unknown age,
 * never as a brand-new account.
 */
export function snowflakeCreatedMs(id) {
  const text = typeof id === 'bigint' ? String(id)
    : typeof id === 'string' ? id.trim() : '';
  if (!/^\d{15,20}$/.test(text)) return null;
  const createdMs = Number((BigInt(text) >> 22n) + DISCORD_EPOCH);
  if (!Number.isFinite(createdMs) || createdMs > Date.now() + 5 * 60 * 1000) return null;
  return createdMs;
}

/** Shannon entropy (bits/char) of a string; 0 for empty/single-char runs. */
export function shannonEntropy(text) {
  const s = String(text ?? '').slice(0, 4096);
  if (s.length < 2) return 0;
  const counts = new Map();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const c of counts.values()) {
    const p = c / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

const KEYWORD_RE = /(freegift|free[_.-]?nitro|nitro|airdrop|giveaway|giftcard|crypto|bonus|steam[_.-]?gift)/i;
// Homoglyph / fullwidth / zero-width disguises (written by Muse):
// "Ｆｒｅｅ Ｎｉｔｒｏ" or Cyrillic-lookalike letters must score the
// same as the plain spelling. NFKC folds fullwidth; the small map
// folds common Cyrillic/Greek lookalikes; zero-width chars vanish.
const CONFUSABLES = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x',
  і: 'i', ј: 'j', ѕ: 's', һ: 'h', к: 'k', м: 'm', н: 'h',
  т: 't', в: 'b', α: 'a', ε: 'e', ι: 'i', κ: 'k', ο: 'o',
  ρ: 'p', τ: 't', υ: 'u', χ: 'x'
};
export function normalizePresentedName(text) {
  const raw = typeof text === 'string' ? text : '';
  return [...raw.slice(0, 256).normalize('NFKC')]
    .map(ch => CONFUSABLES[ch.toLowerCase()] ?? ch)
    .join('')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '')
    // Display names may space the scam phrase out ("Free Nitro",
    // "F r e e Nitro"); usernames cannot contain spaces, so removing
    // whitespace only affects presented-name scoring.
    .replace(/\s+/g, '');
}
// Leetspeak keyword check: fr33gift / n1tr0 still contain the scam
// word once digits are folded back to letters. Only the keyword
// test uses this folding; digit-tail counting stays literal.
const leetFold = text => text.replace(/[013457@$]/g,
  ch => ({ 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' }[ch]));
// Weak scam words count only as a token (start / separator / digit
// boundary), never as a substring of an ordinary name: Winnie,
// winter, winner, freedom and gifted are names/words, not scam
// keywords (audit round 3, written by Muse). win123, win_prize and
// free-gift still count; the strong list above is unchanged.
const WEAK_KEYWORD_RE =
  /(^|[^a-z])(free|gift|win|prize|reward)(?=$|[^a-z]|\d)/i;
// Scam-compound normalization (audit 2027-01-01, written by Muse):
// separators, repeated letters and reversed compounds must not
// dodge the keyword check — free_gift, giftfree, winprize,
// claimnow, discordgift, freeeegift and f.r.e.e.g.i.f.t are the
// same lure as freegift. Two views of the name are checked: the
// separator-stripped form, and that form with repeated letters
// collapsed (freeeegift -> fregift). Only multi-word lure
// compounds match here, so ordinary names that merely contain
// "gift"/"win"/"free" (gifted, winter, freedom) stay clean.
const SCAM_COMPOUND_RE =
  /(freegift|giftfree|freenitro|nitrofree|winprize|prizewin|claimnow|discordgift|giftdiscord|steamgift|giftcard|airdrop|giveaway)/;
const SCAM_COMPOUND_COLLAPSED_RE =
  /(fregift|giftfre|frenitro|nitrofre|winprize|prizewin|claimnow|discordgift|giftdiscord|steamgift|giftcard|airdrop|giveaway)/;
// Generic bases where a year-like tail is a template, not a birthday.
const GENERIC_NAME_BASE_RE =
  /^(user|users|admin|test|guest|player|account|member|bot|official|support|helper|temp|unknown|discord)$/;

/**
 * Name-only features. templateKey collapses digit runs so
 * freegift1001 / freegift1002 share one template; base strips the tail.
 */
export function usernameFeatures(username) {
  // Bounded, code-point-safe slice: a huge name is not free CPU, and a
  // split surrogate pair must not leak into template/group ids.
  const rawName = typeof username === 'string' ? username : '';
  const name = [...normalizePresentedName(rawName)].slice(0, 64).join('');
  const lower = name.toLowerCase();
  const tailText = (lower.match(/\d+$/) ?? [''])[0];
  const digitTail = tailText.length;
  const digitCount = (lower.match(/\d/g) ?? []).length;
  const base = lower.replace(/[\d._-]+$/, '');
  const templateKey = lower.replace(/\d+/g, '#').slice(0, 48);
  const entropy = shannonEntropy(lower);
  const stripped = lower.replace(/[._\-\s]+/g, '');
  const collapsed = stripped.replace(/(.)\1+/g, '$1');
  const hasKeyword = KEYWORD_RE.test(lower)
    || KEYWORD_RE.test(leetFold(lower))
    || SCAM_COMPOUND_RE.test(stripped)
    || SCAM_COMPOUND_RE.test(leetFold(stripped))
    || SCAM_COMPOUND_COLLAPSED_RE.test(collapsed);
  // Strong multi-keyword lure phrase in ONE presented name
  // ("Free Nitro Gift", audit 2027-01-01): two or more lure words
  // together are a scam phrase even with no digit tail and a clean
  // username. Token-based, so "gifted" / "freedom" never count.
  const lureTokens = new Set(lower.split(/[^a-z]+/).filter(Boolean));
  // A glued compound (freenitrogift) contributes its words too,
  // but only via a real lure compound — "freedomgifted" merely
  // contains the letters and must not become a phrase.
  const compound = stripped.match(SCAM_COMPOUND_RE)?.[1] ?? '';
  for (const word of ['free', 'gift', 'nitro', 'prize', 'win',
    'claim']) {
    if (compound.includes(word)) lureTokens.add(word);
  }
  if (compound && stripped.includes('nitro')) lureTokens.add('nitro');
  if (compound && stripped.includes('gift')) lureTokens.add('gift');
  const scamPhrase = (lureTokens.has('free')
      && (lureTokens.has('nitro') || lureTokens.has('gift')
        || lureTokens.has('prize')))
    || (lureTokens.has('nitro') && lureTokens.has('gift'))
    || (lureTokens.has('claim')
      && (lureTokens.has('prize') || lureTokens.has('gift')
        || lureTokens.has('nitro')))
    || (lureTokens.has('win') && lureTokens.has('prize'));
  const hasWeakKeyword = !hasKeyword && WEAK_KEYWORD_RE.test(lower);
  // Birth-year tail (audit round 3, written by Muse): kevin1998 /
  // mei_ling2007 / winnie98 is how real people name accounts in many
  // cultures. A plausible birth year (1950-2029, or a 2-digit year)
  // after a name-like base with no scam keyword is not deducted as a
  // digit tail. Cohort template grouping still sees the shared
  // template, so a farm of name+year accounts joining together is
  // still visible as a cluster; only the individual name penalty goes.
  const nameLikeBase = base.length >= 3 && /[a-z]/.test(base)
    && /^[a-z][a-z._-]*$/.test(base) && !GENERIC_NAME_BASE_RE.test(base);
  const birthYearTail = !hasKeyword && nameLikeBase && (
    (digitTail === 4 && /^(19[5-9]\d|20[0-2]\d)$/.test(tailText))
    || digitTail === 2);

  let risk = 0;
  if (birthYearTail) {
    // No digit-tail deduction for a birth year (see above).
  } else if (digitTail >= 4) risk += 0.35;
  else if (digitTail === 3) risk += 0.2;
  else if (digitTail >= 1) risk += 0.08;
  if (hasKeyword) risk += digitTail > 0 ? 0.4 : 0.25;
  if (scamPhrase) risk += 0.25;
  else if (hasWeakKeyword && digitTail >= 3 && !birthYearTail) risk += 0.2;
  if (/^user\d+$/.test(lower)) risk += 0.35;
  if (!birthYearTail && /^[a-z]+\d+$/.test(lower)
      && name.length <= 12 && digitTail >= 3) risk += 0.1;
  if (name.length > 0 && (name.length <= 3 || name.length >= 24)) risk += 0.1;
  if (name.length >= 6 && entropy < 1.8) risk += 0.15;
  if (/(.)\1{3,}/.test(lower)) risk += 0.1;
  if (name.length >= 6 && digitCount / name.length > 0.5) risk += 0.2;

  return {
    length: name.length,
    digitTail,
    digitRatio: name.length ? digitCount / name.length : 0,
    base,
    templateKey,
    entropy: round3(entropy),
    hasKeyword,
    scamPhrase,
    hasWeakKeyword,
    birthYearTail,
    patternRisk: clamp01(risk)
  };
}

/**
 * Normalize one join entry. Accepts {member, joinedAtMs} (bot runtime),
 * a raw member payload, or a flat record {id, username, joinedAtMs, ...}
 * (tests / older callers). Unknown fields stay null — never guessed.
 */
const asObject = value =>
  (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const cleanString = (value, max) =>
  (typeof value === 'string' ? [...value.slice(0, max * 2)].slice(0, max).join('') : null);
const cleanId = value =>
  (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint'
    ? String(value).slice(0, 32) : '');

export function toJoinRecord(entry, fallbackJoinedAtMs = Date.now()) {
  const safeEntry = asObject(entry);
  const member = asObject(safeEntry.member ?? safeEntry);
  const user = asObject(member.user ?? safeEntry.user ?? safeEntry);
  const id = cleanId(user.id ?? safeEntry.id);
  const fallback = Number.isFinite(fallbackJoinedAtMs) ? fallbackJoinedAtMs : Date.now();
  const joinedAtMs = Number.isFinite(safeEntry.joinedAtMs) ? safeEntry.joinedAtMs
    : Number.isFinite(member.joinedAtMs) ? member.joinedAtMs
    : fallback;
  // Strict types: a malformed payload must not invent traits.
  // bot:'false' is not a bot, avatar:{} is not an avatar,
  // global_name:{} is not a display name, flags:64.9 is not flags.
  const username = cleanString(user.username ?? safeEntry.username, 128) ?? '';
  const globalName = cleanString(
    user.global_name ?? safeEntry.globalName ?? safeEntry.global_name, 128);
  const nick = cleanString(member.nick ?? safeEntry.nick, 128);
  const avatar = user.avatar ?? safeEntry.avatar ?? null;
  const rawFlags = user.public_flags ?? safeEntry.publicFlags;
  const publicFlags = Number.isInteger(rawFlags) && rawFlags >= 0 && rawFlags <= 0x7fffffff
    ? rawFlags : null;
  const rawDiscriminator = user.discriminator ?? safeEntry.discriminator ?? null;
  const discriminator = typeof rawDiscriminator === 'string'
    ? rawDiscriminator.slice(0, 8)
    : Number.isInteger(rawDiscriminator) ? String(rawDiscriminator) : null;
  const pending = typeof member.pending === 'boolean' ? member.pending
    : typeof safeEntry.pending === 'boolean' ? safeEntry.pending : null;
  // Restored joins (optional memory file, bot/memory.js) carry derived
  // name features + presence flags instead of raw names, which are
  // deliberately never stored. Sanitized again here: a hand-edited
  // memory file must not inject unbounded strings into group ids.
  const restored = asObject(safeEntry.restoredTraits);
  const restoredName = asObject(restored.name);
  const hasRestoredName = safeEntry.restored === true
    && restored.name && typeof restored.name === 'object';
  const boundedNum = (v, min, max) =>
    (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : 0);
  // Presented names (written by Muse): score username, global_name
  // and nick, keep the worst as `name` for pattern/keyword traits,
  // and keep username+global template/base keys for cohort grouping
  // (nick is admin-assignable, so it scores but never groups).
  const usernameName = usernameFeatures(username);
  const globalNameFeatures = globalName ? usernameFeatures(globalName) : null;
  const nickNameFeatures = nick ? usernameFeatures(nick) : null;
  const presented = [usernameName, globalNameFeatures, nickNameFeatures]
    .filter(Boolean);
  const worstPresented = presented.reduce(
    (worst, f) => (f.patternRisk > worst.patternRisk ? f : worst),
    usernameName);
  const presentedKeywordCount = presented.filter(f => f.hasKeyword).length;
  const name = hasRestoredName ? {
    length: Math.round(boundedNum(restoredName.length, 0, 64)),
    digitTail: Math.round(boundedNum(restoredName.digitTail, 0, 64)),
    digitRatio: boundedNum(restoredName.digitRatio, 0, 1),
    base: cleanString(restoredName.base, 64) ?? '',
    templateKey: cleanString(restoredName.templateKey, 64) ?? '',
    entropy: boundedNum(restoredName.entropy, 0, 8),
    hasKeyword: restoredName.hasKeyword === true,
    scamPhrase: restoredName.scamPhrase === true,
    hasWeakKeyword: restoredName.hasWeakKeyword === true,
    birthYearTail: restoredName.birthYearTail === true,
    patternRisk: boundedNum(restoredName.patternRisk, 0, 1)
  } : worstPresented;
  // Exact shared-profile grouping keys, hashed before they can reach
  // a group id or _meta. The memory-file placeholder avatar
  // ('restored', bot/memory.js) is not a real hash and never groups;
  // restored records have no global name, so they never group either.
  const avatarText = typeof avatar === 'string' ? avatar.trim() : '';
  const avatarKey = !hasRestoredName
    && /^[A-Za-z0-9_-]{8,128}$/.test(avatarText)
    && avatarText !== 'restored'
    ? cohortNameKey(`avatar:${avatarText.replace(/^a_/, '')}`) : null;
  const globalNormalized = globalName
    ? normalizePresentedName(globalName).toLowerCase() : '';
  const globalNameKey = !hasRestoredName && globalNormalized.length >= 2
    ? cohortNameKey(`global:${globalNormalized}`) : null;
  const templateKeys = hasRestoredName
    ? [name.templateKey].filter(Boolean)
    : [...new Set([usernameName.templateKey,
        globalNameFeatures?.templateKey].filter(Boolean))];
  const baseKeys = hasRestoredName
    ? [name.base].filter(b => b.length >= 3)
    : [...new Set([usernameName.base, globalNameFeatures?.base]
        .filter(b => b && b.length >= 3))];
  return {
    id,
    guildId: cleanId(member.guild_id ?? safeEntry.guildId ?? safeEntry.guild_id),
    username,
    globalName: globalName || null,
    hasGlobalName: Boolean(globalName) || restored.hasGlobalName === true,
    hasAvatar: typeof avatar === 'string' && avatar.length > 0,
    isBot: user.bot === true || safeEntry.isBot === true || safeEntry.bot === true,
    publicFlags,
    discriminator,
    pending,
    // Tracker-only flag: this join presented a verified Pass proof.
    // Used for owner-independent batch counting; never inferred from
    // the Discord bot flag or a registered-but-unproven pass.
    passVerified: safeEntry.passVerified === true,
    joinedAtMs,
    createdMs: snowflakeCreatedMs(id),
    name,
    templateKeys,
    baseKeys,
    avatarKey,
    globalNameKey,
    presentedKeywordCount: hasRestoredName
      ? (name.hasKeyword ? 1 : 0) : presentedKeywordCount
  };
}


/**
 * Cohort grouping key for a derived name key. Restored memory-file
 * records store template/base already hashed (raw names are never
 * stored); live records carry the plain derived key. Hashing the
 * plain form here makes both compare equal without storing raw names.
 */
// Bounded memo (written by Muse): cohort scoring re-hashes the same
// template/base keys for every join in a raid; caching keeps a
// 200-join burst from starving the gateway heartbeat. Keys are
// derived name templates already held in RAM, capped and FIFO-evicted.
const cohortKeyCache = new Map();
export function cohortNameKey(key) {
  const text = typeof key === 'string' ? key : '';
  if (!text) return '';
  if (/^h:[0-9a-f]{32}$/.test(text)) return text;
  const cached = cohortKeyCache.get(text);
  if (cached) return cached;
  const hashed = `h:${createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 32)}`;
  if (cohortKeyCache.size >= 4096) {
    cohortKeyCache.delete(cohortKeyCache.keys().next().value);
  }
  cohortKeyCache.set(text, hashed);
  return hashed;
}
const templateKeyOf = r => cohortNameKey(r.name.templateKey);
const baseKeyOf = r => (r.name.base.length >= 3 ? cohortNameKey(r.name.base) : '');
// All presented-name template/base keys of a record (username +
// global_name), hashed; hand-built/restored records fall back to
// their single stored name key. Written by Muse.
const templateKeysOf = r => {
  const keys = Array.isArray(r.templateKeys) && r.templateKeys.length
    ? r.templateKeys : [r.name?.templateKey];
  return [...new Set(keys.filter(k => typeof k === 'string' && k)
    .map(k => cohortNameKey(k)))];
};
const baseKeysOf = r => {
  const keys = Array.isArray(r.baseKeys) && r.baseKeys.length
    ? r.baseKeys : [r.name?.base];
  return [...new Set(keys
    .filter(k => typeof k === 'string' && k.length >= 3)
    .map(k => cohortNameKey(k)))];
};
const countKeys = (records, keysOf) => {
  const counts = new Map();
  for (const r of records) {
    for (const k of keysOf(r)) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return counts;
};
const maxCountFor = (counts, keys) =>
  keys.reduce((best, k) => Math.max(best, counts.get(k) ?? 0), 0);

/** Largest share of records whose createdMs fall inside any windowMs span. */
function maxCreatedShare(records, windowMs, nowMs) {
  const times = records.map(r => r.createdMs)
    .filter(t => t != null && Number.isFinite(t) && t <= nowMs + 5 * 60 * 1000)
    .sort((a, b) => a - b);
  if (!times.length || !records.length) return 0;
  let best = 1;
  let left = 0;
  for (let right = 0; right < times.length; right++) {
    while (times[right] - times[left] > windowMs) left++;
    best = Math.max(best, right - left + 1);
  }
  return best / records.length;
}

function share(records, pred) {
  return records.length ? records.filter(pred).length / records.length : 0;
}
/** Share over records where the field is actually known; null if none known. */
function knownShare(records, known, pred) {
  const pool = records.filter(known);
  return pool.length ? pool.filter(pred).length / pool.length : null;
}

/**
 * Cohort statistics over one window of join records. Pure and exported
 * for tests. `suspicion` summarizes cohort *traits* (new / same-age /
 * no-avatar / template names...) and deliberately excludes mere burst
 * size, so a group of old friends joining together stays low.
 */
export function cohortStats(inputRecords, nowMs = Date.now()) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  // Tolerate malformed records instead of crashing the join handler.
  // Record cap (audit 2027-01-01): exported helper, so a direct
  // caller handing in 100k records must not buy 100k records of
  // CPU. Only the most recent 1000 entries are ever examined;
  // cohort shares saturate far below that.
  const records = (Array.isArray(inputRecords)
    ? inputRecords.slice(-1000) : [])
    .filter(r => r && typeof r === 'object' && r.name && typeof r.name === 'object')
    .map(r => ({
      ...r,
      name: {
        templateKey: typeof r.name.templateKey === 'string' ? r.name.templateKey : '',
        base: typeof r.name.base === 'string' ? r.name.base : '',
        length: Number.isFinite(r.name.length) ? r.name.length : 0,
        digitTail: Number.isFinite(r.name.digitTail) ? r.name.digitTail : 0,
        hasKeyword: r.name.hasKeyword === true,
        scamPhrase: r.name.scamPhrase === true,
        birthYearTail: r.name.birthYearTail === true,
        patternRisk: Number.isFinite(r.name.patternRisk) ? r.name.patternRisk : 0
      }
    }));
  const n = records.length;
  // A future creation time is unknown age, not a newborn account.
  const ageMs = r => (r.createdMs == null || r.createdMs > now + 5 * 60 * 1000
    ? null : Math.max(0, now - r.createdMs));
  const templateCounts = countKeys(records, templateKeysOf);
  const baseCounts = countKeys(records, baseKeysOf);
  const profileKey = v => (typeof v === 'string' && v.length >= 3
    && v.length <= 80 ? v : null);
  const avatarCounts = countKeys(records,
    r => [profileKey(r.avatarKey)].filter(Boolean));
  const globalCounts = countKeys(records,
    r => [profileKey(r.globalNameKey)].filter(Boolean));
  const lengthCounts = new Map();
  for (const r of records) {
    lengthCounts.set(r.name.length, (lengthCounts.get(r.name.length) ?? 0) + 1);
  }
  // Iterative max: spreading a huge map into Math.max can overflow the stack.
  const maxOf = map => {
    let best = 0;
    for (const v of map.values()) if (v > best) best = v;
    return best;
  };
  const templateGroupSize = maxOf(templateCounts);
  const templateShare = n ? templateGroupSize / n : 0;
  // A template shared by only 1-2 people is weak evidence; scale it down.
  const templateShareAdj = templateGroupSize >= 3 ? templateShare : templateShare * 0.4;

  const joined = records.map(r => r.joinedAtMs)
    .filter(t => Number.isFinite(t)).sort((a, b) => a - b);
  const spanMs = joined.length >= 2 ? joined[joined.length - 1] - joined[0] : 0;
  let regularity = 0;
  if (joined.length >= 3) {
    const intervals = [];
    for (let i = 1; i < joined.length; i++) intervals.push(Math.max(0, joined[i] - joined[i - 1]));
    const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
    if (mean <= 1000) regularity = 1; // near-simultaneous
    else {
      const sd = Math.sqrt(intervals.reduce((a, b) => a + (b - mean) ** 2, 0) / intervals.length);
      regularity = clamp01(1 - sd / mean);
    }
  } else if (joined.length === 2) {
    regularity = spanMs <= 60000 ? 0.7 : 0.3;
  }

  const stats = {
    n,
    spanMs,
    regularity: round3(regularity),
    new1dShare: round3(share(records, r => ageMs(r) != null && ageMs(r) <= DAY_MS)),
    new7dShare: round3(share(records, r => ageMs(r) != null && ageMs(r) <= 7 * DAY_MS)),
    new30dShare: round3(share(records, r => ageMs(r) != null && ageMs(r) <= 30 * DAY_MS)),
    sameDayCreatedShare: round3(maxCreatedShare(records, DAY_MS, now)),
    sameWeekCreatedShare: round3(maxCreatedShare(records, 7 * DAY_MS, now)),
    noAvatarShare: round3(share(records, r => !r.hasAvatar)),
    noGlobalNameShare: round3(share(records, r => !(r.hasGlobalName ?? r.globalName))),
    pendingShare: knownShare(records, r => r.pending != null, r => r.pending === true),
    botShare: round3(share(records, r => r.isBot)),
    passVerifiedShare: round3(share(records, r => r.passVerified === true)),
    zeroFlagsShare: knownShare(records, r => r.publicFlags != null, r => r.publicFlags === 0),
    legacyDiscriminatorShare: knownShare(
      records, r => r.discriminator != null, r => r.discriminator !== '0'),
    // Birth-year tails are not a suspicious digit tail (see
    // usernameFeatures); templateShare still groups name+year farms.
    digitTailShare: round3(share(records,
      r => r.name.digitTail >= 3 && !r.name.birthYearTail)),
    keywordShare: round3(share(records, r => r.name.hasKeyword)),
    templateGroupSize,
    templateShare: round3(templateShare),
    sameAvatarGroupSize: maxOf(avatarCounts),
    sameAvatarShare: round3(n ? maxOf(avatarCounts) / n : 0),
    sameGlobalNameGroupSize: maxOf(globalCounts),
    sameGlobalNameShare: round3(n ? maxOf(globalCounts) / n : 0),
    baseShare: round3(n ? maxOf(baseCounts) / n : 0),
    lengthModeShare: round3(n ? maxOf(lengthCounts) / n : 0),
    avgPatternRisk: round3(n ? records.reduce((a, r) => a + r.name.patternRisk, 0) / n : 0)
  };
  // Cohort traits need a cohort: with 1-2 joins, shares like
  // "same-day created = 100%" are trivially true, so scale suspicion
  // down until at least 4 joins are visible.
  const sizeFactor = clamp01((n - 1) / 3);
  // Shared avatar / display name (written by Muse): a fan event or
  // clan shares profile pictures innocently, so this only counts at
  // full weight when scam keywords, new accounts, or digit tails
  // corroborate it — eight aged "Free Nitro" accounts with one
  // avatar score high, eight old friends with a clan avatar do not.
  const avatarShareAdj = stats.sameAvatarGroupSize >= 3
    ? stats.sameAvatarShare : stats.sameAvatarShare * 0.4;
  const globalShareAdj = stats.sameGlobalNameGroupSize >= 3
    ? stats.sameGlobalNameShare : stats.sameGlobalNameShare * 0.4;
  const profileGate = 0.3 + 0.7 * Math.max(
    stats.keywordShare, stats.new7dShare, stats.digitTailShare);
  stats.suspicion = round3(sizeFactor * clamp01(
    0.26 * stats.new7dShare
    + 0.14 * stats.sameDayCreatedShare
    + 0.14 * stats.noAvatarShare
    + 0.16 * templateShareAdj
    + 0.10 * stats.digitTailShare
    + 0.08 * stats.noGlobalNameShare
    + 0.16 * stats.keywordShare
    + 0.06 * (stats.pendingShare ?? 0)
    + 0.14 * avatarShareAdj * profileGate
    + 0.10 * globalShareAdj * profileGate
  ));
  return stats;
}

// Strong public_flags (staff/partner/early supporter/verified dev/
// certified mod/active developer) say more about identity than weak
// ones (HypeSquad houses etc.), which anyone can pick in a click.
const STRONG_FLAGS = (1 << 0) | (1 << 1) | (1 << 9) | (1 << 17) | (1 << 18) | (1 << 22);
export function flagStrength(publicFlags) {
  if (!Number.isInteger(publicFlags) || publicFlags <= 0) return 0;
  return (publicFlags & STRONG_FLAGS) ? 1 : 0.3;
}

function profileEntropyProxy(record, { sameAvatar = 0 } = {}) {
  let v = 0.25;
  // An avatar shared with the whole cohort is not profile diversity.
  if (record.hasAvatar) v += sameAvatar >= 3 ? 0.05 : 0.25;
  // A scam-keyword display name earns no diversity credit either
  // (written by Muse): "Free Nitro" is a lure, not a personality.
  if ((record.hasGlobalName ?? record.globalName) && !record.name.hasKeyword) {
    v += record.globalName && record.globalName !== record.username ? 0.2 : 0.15;
  }
  v += 0.15 * flagStrength(record.publicFlags);
  v += Math.min(0.15, (record.name.entropy / 4) * 0.15);
  if (record.name.hasKeyword) v = Math.min(v, 0.45);
  else if (record.name.patternRisk >= 0.6) v = Math.min(v, 0.55);
  return clamp01(Math.min(0.92, v));
}

// Cohort processing is capped: the tracker already keeps at most 300
// joins per guild, and signal saturation happens far below this cap.
// The cap bounds CPU/memory when a caller hands in a huge list.
const MAX_COHORT_RECORDS = 999; // + self = at most 1000 cohort records
const MAX_FUTURE_JOIN_SKEW_MS = 60 * 1000;


/**
 * Count-based resemblance sub-cohort (audit 2027-01-01, written by
 * Muse). Share-based cohort suspicion is dilutable: 10 raid
 * accounts mixed with 10 aged legit joins drop every share to
 * ~0.5 and the raid slips to challenge/allow, and a 5-10 minute
 * drip never accumulates inside a 10/30-minute share window.
 * This counts instead: how many joins in the long window
 * (2 hours, decayed with a 60-minute half-life so old joins fade
 * instead of vanishing at a window edge) actually resemble THIS
 * account — same name template/base/avatar/display name, scam
 * keyword, new-account trait cluster, or new accounts created
 * the same day (the dressed diverse drip: avatar + global name
 * do not help when every account was created together and joins
 * keep arriving). Legit joins mixed into the window do not
 * dilute the count, and a legit join that does not resemble the
 * sub-cohort gets no evidence from it. Aged innocent template
 * groups (fan/clan) do not qualify: template members must be
 * new (<=30d) or carry a scam keyword. Floors cap at review;
 * join traits alone never block.
 */
export const COHORT_LONG_WINDOW_MS = 2 * 60 * 60 * 1000;
const SUBCOHORT_HALF_LIFE_MS = 60 * 60 * 1000;
const ageDaysOf = (r, nowMs) => (r.createdMs == null
  || r.createdMs > nowMs + 5 * 60 * 1000
  ? null : Math.max(0, (nowMs - r.createdMs) / DAY_MS));
export function subcohortEvidence(self, records, nowMs = Date.now()) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const pool = (Array.isArray(records) ? records.slice(-1000) : [])
    .filter(r => r && typeof r === 'object' && r.name
      && Number.isFinite(r.joinedAtMs)
      && now - r.joinedAtMs <= COHORT_LONG_WINDOW_MS
      && r.joinedAtMs - now <= MAX_FUTURE_JOIN_SKEW_MS);
  if (!self || !pool.length) return null;
  const selfAge = ageDaysOf(self, now);
  const selfTemplates = new Set(templateKeysOf(self));
  const selfBases = new Set(baseKeysOf(self));
  const qualifiesNewOrKeyword = r => {
    const age = ageDaysOf(r, now);
    return r.name.hasKeyword === true || (age !== null && age <= 30);
  };
  const traitOf = r => {
    const age = ageDaysOf(r, now);
    return age !== null && age <= 7
      && (!r.hasAvatar || !(r.hasGlobalName ?? r.globalName)
        || r.pending === true);
  };
  const candidates = [];
  const addCandidate = (kind, members) => {
    if (!members.some(r => r.id === self.id)) return;
    const sorted = [...members].sort((a, b) => a.joinedAtMs - b.joinedAtMs);
    const decayed = sorted.reduce((sum, r) => sum
      + 2 ** (-Math.max(0, now - r.joinedAtMs) / SUBCOHORT_HALF_LIFE_MS), 0);
    candidates.push({
      kind, members: sorted, count: sorted.length,
      decayed: round3(decayed),
      spanMs: sorted.length >= 2
        ? sorted[sorted.length - 1].joinedAtMs - sorted[0].joinedAtMs : 0
    });
  };
  // Resemblance group: shared template/base/avatar/display name.
  addCandidate('template', pool.filter(r => qualifiesNewOrKeyword(r)
    && (templateKeysOf(r).some(k => selfTemplates.has(k))
      || baseKeysOf(r).some(k => selfBases.has(k))
      || (self.avatarKey && r.avatarKey === self.avatarKey)
      || (self.globalNameKey && r.globalNameKey === self.globalNameKey))));
  if (self.name.hasKeyword) {
    addCandidate('keyword', pool.filter(r => r.name.hasKeyword === true));
  }
  if (traitOf(self)) addCandidate('trait', pool.filter(traitOf));
  // Dressed diverse drip: new accounts created within a day of
  // each other. Orientation crowds (ages spread over weeks) and
  // aged friends do not form this group.
  if (selfAge !== null && selfAge <= 7 && self.createdMs != null) {
    addCandidate('same-day-new', pool.filter(r => {
      const age = ageDaysOf(r, now);
      return age !== null && age <= 7 && r.createdMs != null
        && Math.abs(r.createdMs - self.createdMs) <= DAY_MS;
    }));
  }
  let best = null;
  for (const c of candidates) {
    let floorAction = null;
    if (c.kind === 'same-day-new') {
      // Burst-shaped same-day crowds are the existing burst
      // logic's job (dorm/class); this path is for the drip:
      // accumulation over time is the evidence.
      if (c.spanMs >= 20 * 60000 && c.decayed >= 8.5) floorAction = 'review';
      else if (c.spanMs >= 20 * 60000 && c.decayed >= 6) {
        floorAction = 'challenge';
      }
    } else if (c.count >= 5 && c.decayed >= 4.9) floorAction = 'review';
    else if (c.count >= 8 && c.decayed >= 4) floorAction = 'review';
    else if (c.count >= 4 && c.decayed >= 3.2 && c.spanMs >= 15 * 60000) {
      floorAction = 'challenge';
    }
    const score = floorAction === 'review' ? 0.85
      : floorAction === 'challenge' ? 0.62
        : clamp01(c.decayed / 8) * 0.5;
    const rank = floorAction === 'review' ? 2
      : floorAction === 'challenge' ? 1 : 0;
    if (!best || rank > best.rank
      || (rank === best.rank && c.decayed > best.decayed)) {
      best = { ...c, floorAction, score: round3(score), rank };
    }
  }
  if (!best) return null;
  return {
    kind: best.kind, count: best.count, decayed: best.decayed,
    spanMs: best.spanMs, floorAction: best.floorAction,
    score: best.score, ids: best.members.map(r => r.id)
  };
}

/**
 * Shared cohort context: window slices, cohort stats, template/base
 * counts and anchors, computed ONCE for a whole batch.
 *
 * This matters under raid: the old per-member path recomputed the
 * full cohort for every join, so handling the 300th join cost
 * ~330ms of blocked event loop and 300 joins took ~37s — long enough
 * to starve gateway heartbeats exactly when the bot is needed most.
 * Formulas are unchanged; only the recomputation is shared.
 */
function buildCohortContext(records, nowMs) {
  // Future-dated joins (beyond clock skew) have not happened yet and
  // must not inflate burst/cohort signals; stale joins fall out of
  // the 30-minute window. Small future skew is clamped to now.
  const all = records
    .filter(r => r.joinedAtMs - nowMs <= MAX_FUTURE_JOIN_SKEW_MS
      && nowMs - r.joinedAtMs <= 30 * 60 * 1000)
    .map(r => (r.joinedAtMs > nowMs ? { ...r, joinedAtMs: nowMs } : r));
  const inWindow = ms => all.filter(r => nowMs - r.joinedAtMs <= ms);
  const w1 = inWindow(60 * 1000);
  const w10 = inWindow(10 * 60 * 1000);
  const w30 = all;
  // Long window (audit 2027-01-01): 2 hours for count-based
  // sub-cohort evidence, so a 5-10 minute drip accumulates
  // instead of expiring out of the 30-minute window. The tracker
  // retains joins this long in RAM (bot/index.js).
  const wLong = records
    .filter(r => r.joinedAtMs - nowMs <= MAX_FUTURE_JOIN_SKEW_MS
      && nowMs - r.joinedAtMs <= COHORT_LONG_WINDOW_MS)
    .map(r => (r.joinedAtMs > nowMs ? { ...r, joinedAtMs: nowMs } : r));
  const templateCounts10 = countKeys(w10, templateKeysOf);
  const baseCounts10 = countKeys(w10, baseKeysOf);
  const avatarCounts10 = countKeys(w10,
    r => [r.avatarKey].filter(k => typeof k === 'string' && k));
  const globalCounts10 = countKeys(w10,
    r => [r.globalNameKey].filter(k => typeof k === 'string' && k));
  // 30-minute cohort counts (written by Muse): name-template /
  // avatar / display-name cohorts do not stop existing at minute 11.
  const templateCounts30 = countKeys(w30, templateKeysOf);
  const baseCounts30 = countKeys(w30, baseKeysOf);
  const avatarCounts30 = countKeys(w30,
    r => [r.avatarKey].filter(k => typeof k === 'string' && k));
  const globalCounts30 = countKeys(w30,
    r => [r.globalNameKey].filter(k => typeof k === 'string' && k));
  let anchor10 = nowMs;
  let anchor30 = nowMs;
  for (const r of w10) {
    if (r.joinedAtMs < anchor10) anchor10 = r.joinedAtMs;
  }
  for (const r of w30) {
    if (r.joinedAtMs < anchor30) anchor30 = r.joinedAtMs;
  }
  // Slow window (up to 30 days): only populated when the operator
  // enabled the optional memory file (bot/memory.js) or a caller
  // passes older joins. With the default RAM-only tracker nothing
  // older than 30 minutes exists, so this changes nothing by default.
  // It exists so a drip farm spread across days/restarts is visible
  // as one cohort instead of many innocent-looking single joins.
  const slow = records
    .filter(r => r.joinedAtMs - nowMs <= MAX_FUTURE_JOIN_SKEW_MS
      && nowMs - r.joinedAtMs <= 30 * DAY_MS)
    .map(r => (r.joinedAtMs > nowMs ? { ...r, joinedAtMs: nowMs } : r));
  const templateCountsSlow = countKeys(slow, templateKeysOf);
  const baseCountsSlow = countKeys(slow, baseKeysOf);
  let anchorSlow = nowMs;
  for (const r of slow) {
    if (r.joinedAtMs < anchorSlow) anchorSlow = r.joinedAtMs;
  }
  return {
    w1, w10, w30, wLong, slow,
    s10: cohortStats(w10, nowMs),
    s30: cohortStats(w30, nowMs),
    sSlow: cohortStats(slow, nowMs),
    templateCounts10, baseCounts10, avatarCounts10, globalCounts10,
    templateCounts30, baseCounts30, avatarCounts30, globalCounts30,
    anchor10, anchor30,
    templateCountsSlow, baseCountsSlow, anchorSlow
  };
}

function accountFromRecord(self, ctx, nowMs) {
  const { w1, w10, w30, wLong, slow, s10, s30, sSlow } = ctx;

  const accountAgeDays = self.createdMs
    ? Math.max(0, Math.floor((nowMs - self.createdMs) / DAY_MS)) : 0;

  // Multi-window join rates. 6/min, 7/10min or ~10/30min saturate sync.
  const rate1 = clamp01((w1.length - 1) / 5);
  const rate10 = clamp01((w10.length - 1) / 6);
  const rate30 = clamp01((w30.length - 1) / 9);
  let syncScore = Math.max(rate1, rate10, rate30 * 0.9);
  let cadenceRegularity = clamp01(syncScore * (0.35 + 0.65 * s10.regularity));

  // Presented-name similarity to this cohort (username + global_name
  // templates, exact display name, exact avatar image; incl. self).
  const sameTemplate = maxCountFor(ctx.templateCounts10, templateKeysOf(self));
  const sameBase = maxCountFor(ctx.baseCounts10, baseKeysOf(self));
  const sameAvatar = self.avatarKey
    ? (ctx.avatarCounts10.get(self.avatarKey) ?? 0) : 0;
  const sameGlobalName = self.globalNameKey
    ? (ctx.globalCounts10.get(self.globalNameKey) ?? 0) : 0;
  const similar = Math.max(
    sameTemplate, sameBase, sameAvatar, sameGlobalName) - 1;
  const templateShareSelf = w10.length ? sameTemplate / w10.length : 0;
  const avatarShareSelf = w10.length ? sameAvatar / w10.length : 0;
  const globalShareSelf = w10.length ? sameGlobalName / w10.length : 0;
  let contentSimilarity = clamp01(Math.max(
    sameTemplate >= 3 ? templateShareSelf : templateShareSelf * (sameTemplate / 3),
    sameAvatar >= 3 ? avatarShareSelf * 0.85 : 0,
    sameGlobalName >= 3 ? globalShareSelf * 0.85 : 0,
    self.name.patternRisk * 0.75,
    s10.avgPatternRisk * s10.suspicion
  ));
  let templateFamilyScore = clamp01(Math.max(
    sameTemplate >= 3
      ? templateShareSelf * (0.5 + 0.5 * clamp01((sameTemplate - 2) / 4))
      : self.name.patternRisk * 0.3,
    sameAvatar >= 3 ? avatarShareSelf * 0.7 : 0,
    sameGlobalName >= 3 ? globalShareSelf * 0.7 : 0
  ));

  let networkClustering = clamp01(syncScore * (0.35 + 0.65 * s10.suspicion));
  // Shared observable target: this guild, this burst window. Only counts
  // when the cohort traits are actually suspicious — friends joining
  // together do not become a "goal group" on burst alone.
  let goalCoordinationScore = clamp01(
    syncScore * clamp01(s10.suspicion * 1.15) * (w10.length >= 4 ? 1 : w10.length / 4));
  let longWindowCoordination = clamp01(
    clamp01((w30.length - 1) / 6) * clamp01(s30.suspicion * 1.15)
    * (w30.length >= 5 ? 1 : w30.length / 5)
    * (s30.spanMs >= 10 * 60 * 1000 ? 1 : 0.88));

  // Slow cross-day cohort (optional memory file only; see
  // buildCohortContext). Conservative on purpose: needs a real cohort
  // (>=8 joins), suspicious traits, and self must actually resemble
  // it (shared name template/base, scammy name pattern, or a new
  // account) — an old friend joining during a farm week is not
  // flagged for other people's timing. Contribution is capped, and
  // join-only evidence still caps the recommendation at review.
  const sameTemplateSlow = maxCountFor(
    ctx.templateCountsSlow, templateKeysOf(self));
  const sameBaseSlow = maxCountFor(ctx.baseCountsSlow, baseKeysOf(self));
  const resemblesSlow = Math.max(sameTemplateSlow, sameBaseSlow) >= 3
    || self.name.hasKeyword || self.name.patternRisk >= 0.3
    || accountAgeDays <= 30;
  const slowSpanDays = sSlow.spanMs / DAY_MS;
  const slowScore = (slow.length >= 8 && slowSpanDays >= 1
    && sSlow.suspicion >= 0.55 && resemblesSlow)
    ? Math.min(0.7,
      clamp01((slow.length - 5) / 7) * clamp01(sSlow.suspicion * 1.15)
      * (Math.max(sameTemplateSlow, sameBaseSlow) >= 3 ? 1 : 0.75))
    : 0;
  if (slowScore > 0) {
    longWindowCoordination = Math.max(longWindowCoordination, slowScore);
    goalCoordinationScore = Math.max(goalCoordinationScore, slowScore * 0.85);
    syncScore = Math.max(syncScore, slowScore * 0.8);
    networkClustering = Math.max(networkClustering,
      slowScore * (0.35 + 0.65 * sSlow.suspicion));
    cadenceRegularity = Math.max(cadenceRegularity,
      slowScore * (0.35 + 0.65 * sSlow.regularity));
    const slowTemplateShare = slow.length ? sameTemplateSlow / slow.length : 0;
    if (sameTemplateSlow >= 3) {
      contentSimilarity = Math.max(contentSimilarity,
        Math.min(0.8, slowTemplateShare));
      templateFamilyScore = Math.max(templateFamilyScore,
        Math.min(0.8, slowTemplateShare
          * (0.5 + 0.5 * clamp01((sameTemplateSlow - 2) / 6))));
    }
  }
  // 30-minute cohort accumulation (written by Muse). The 10-minute
  // burst window made a 1-per-5-minutes drip plateau: template count
  // froze at 3, goal coordination at ~0.29, and the action never
  // rose past challenge no matter how many identical new accounts
  // arrived. Evidence that really accumulated over 30 minutes is
  // now measured over 30 minutes: same suspicion gate (>= 0.55) and
  // self-resemblance requirement as the slow cross-day cohort, so
  // diverse orientation/fan crowds (low suspicion) and old friends
  // who do not resemble the cohort are unaffected. Join-only
  // evidence still caps the recommendation at review.
  const sameTemplate30 = maxCountFor(ctx.templateCounts30, templateKeysOf(self));
  const sameBase30 = maxCountFor(ctx.baseCounts30, baseKeysOf(self));
  const sameAvatar30 = self.avatarKey
    ? (ctx.avatarCounts30.get(self.avatarKey) ?? 0) : 0;
  const sameGlobalName30 = self.globalNameKey
    ? (ctx.globalCounts30.get(self.globalNameKey) ?? 0) : 0;
  const resembles30 = Math.max(sameTemplate30, sameBase30) >= 3
    || self.name.hasKeyword || self.name.patternRisk >= 0.3
    || accountAgeDays <= 30;
  const cohort30Score = (w30.length >= 5 && s30.suspicion >= 0.55 && resembles30)
    ? clamp01((w30.length - 1) / 9) * clamp01(s30.suspicion * 1.15)
    : 0;
  if (cohort30Score > 0) {
    goalCoordinationScore = Math.max(goalCoordinationScore, cohort30Score);
    networkClustering = Math.max(networkClustering,
      cohort30Score * (0.35 + 0.65 * s30.suspicion));
    if (sameTemplate30 >= 3) {
      const share30 = sameTemplate30 / w30.length;
      contentSimilarity = Math.max(contentSimilarity, Math.min(0.8, share30));
      templateFamilyScore = Math.max(templateFamilyScore,
        share30 * (0.5 + 0.5 * clamp01((sameTemplate30 - 2) / 4)));
    }
    if (sameAvatar30 >= 3) {
      templateFamilyScore = Math.max(templateFamilyScore,
        (sameAvatar30 / w30.length) * 0.7);
    }
    if (sameGlobalName30 >= 3) {
      templateFamilyScore = Math.max(templateFamilyScore,
        (sameGlobalName30 / w30.length) * 0.7);
    }
  }
  // Count-based sub-cohort (audit 2027-01-01): dilution-proof,
  // drip-accumulating evidence. Only accounts resembling the
  // sub-cohort are boosted; legit joins mixed into the window
  // neither dilute it nor inherit it.
  const subcohort = subcohortEvidence(self, wLong ?? w30, nowMs);
  if (subcohort?.floorAction) {
    goalCoordinationScore = Math.max(goalCoordinationScore, subcohort.score);
    longWindowCoordination = Math.max(
      longWindowCoordination, subcohort.score);
    networkClustering = Math.max(networkClustering,
      subcohort.score * 0.85);
    syncScore = Math.max(syncScore, subcohort.score * 0.8);
    if (subcohort.kind === 'template' || subcohort.kind === 'keyword') {
      templateFamilyScore = Math.max(templateFamilyScore, subcohort.score);
      contentSimilarity = Math.max(contentSimilarity, subcohort.score * 0.9);
    }
  }
  let lifecycleSyncScore = clamp01(
    syncScore
    * clamp01(0.65 * s10.sameDayCreatedShare + 0.35 * s10.sameWeekCreatedShare)
    * clamp01(s10.new30dShare * 1.2)
    * (w10.length >= 4 ? 1 : w10.length / 4));

  if (slowScore > 0) {
    lifecycleSyncScore = Math.max(lifecycleSyncScore,
      slowScore * clamp01(0.65 * sSlow.sameDayCreatedShare
        + 0.35 * sSlow.sameWeekCreatedShare)
      * clamp01(sSlow.new30dShare * 1.2));
  }
  if (cohort30Score > 0) {
    lifecycleSyncScore = Math.max(lifecycleSyncScore,
      cohort30Score * clamp01(0.65 * s30.sameDayCreatedShare
        + 0.35 * s30.sameWeekCreatedShare)
      * clamp01(s30.new30dShare * 1.2));
  }
  if (subcohort?.floorAction
    && (subcohort.kind === 'same-day-new' || subcohort.kind === 'trait')) {
    lifecycleSyncScore = Math.max(lifecycleSyncScore, subcohort.score * 0.8);
  }

  const behaviorEntropy = profileEntropyProxy(self, { sameAvatar });

  // Signal conflict, computed from measured signals only: a strong old
  // identity inside a suspicious cohort (or a scammy name on an old
  // account) is contradictory — lower confidence, route to humans,
  // never hard-block. A weak new identity in a suspicious cohort is
  // consistent, so confidence can honestly be higher there.
  const ageScore = clamp01(Math.log10(accountAgeDays + 1) / 3);
  const identityStrength = clamp01(
    0.45 * ageScore
    + (self.hasAvatar ? (sameAvatar >= 3 ? 0.05 : 0.2) : 0)
    + ((self.hasGlobalName ?? self.globalName) && !self.name.hasKeyword
      ? 0.15 : 0)
    + 0.2 * flagStrength(self.publicFlags));
  const signalConflictScore = clamp01(
    identityStrength * goalCoordinationScore * 0.85
    + (self.name.patternRisk >= 0.6 && accountAgeDays >= 365 ? 0.25 : 0)
    + (self.isBot && !(self.publicFlags & (1 << 16)) ? 0.1 : 0));

  const signals = {
    accountAgeDays,
    cadenceRegularity: round3(cadenceRegularity),
    contentSimilarity: round3(contentSimilarity),
    networkClustering: round3(networkClustering),
    verificationLevel: 'oauth', // Discord account exists; not identity proof
    behaviorEntropy: round3(behaviorEntropy),
    syncScore: round3(syncScore),
    dataFreshness: 1, // measured at join time
    signalConflictScore: round3(signalConflictScore),
    goalCoordinationScore: round3(goalCoordinationScore),
    longWindowCoordination: round3(longWindowCoordination),
    templateFamilyScore: round3(templateFamilyScore),
    lifecycleSyncScore: round3(lifecycleSyncScore)
    // Omitted on purpose (cannot measure from join data):
    // activeDays, sharedHashClusterSize, reportsUpheld, appeals*,
    // behaviorChangeScore, scopeViolationScore, beneficiaryConcentration.
    // dataCompleteness also omitted: the engine computes it from the
    // fields actually present (~0.62 ceiling for join-only data).
  };

  // Group ids must be identical for every member of the same batch, so
  // they are anchored on cohort-level facts (window anchor / template),
  // never on self-only traits.
  const guildTag = self.guildId || 'guild';
  const { anchor10, anchor30 } = ctx;
  const bestTemplateKey = templateKeysOf(self)
    .sort((a, b) => (ctx.templateCounts10.get(b) ?? 0)
      - (ctx.templateCounts10.get(a) ?? 0))[0] ?? templateKeyOf(self);
  const contentGroup = sameTemplate >= 3 || sameTemplateSlow >= 3
      || sameTemplate30 >= 3
      || (subcohort?.floorAction && subcohort.kind === 'template')
    ? `name-template:${bestTemplateKey}`.slice(0, 120)
    : sameAvatar >= 3 || sameAvatar30 >= 3
      ? `same-avatar:${self.avatarKey}`.slice(0, 120)
    : sameGlobalName >= 3 || sameGlobalName30 >= 3
      ? `same-display-name:${self.globalNameKey}`.slice(0, 120)
      : null;
  const goalGroup = w10.length >= 4 && s10.suspicion >= 0.55 && goalCoordinationScore >= 0.5
    ? `join-goal:${guildTag}:${Math.floor(anchor10 / 60000)}`
    : cohort30Score >= 0.5 || subcohort?.floorAction
      ? `join-goal:${guildTag}:${Math.floor(anchor30 / 60000)}` : null;
  const longWindowGroup = slowScore >= 0.4
    ? `join-slow:${guildTag}:${Math.floor(ctx.anchorSlow / DAY_MS)}`
    : (w30.length >= 5 && s30.suspicion >= 0.55 && longWindowCoordination >= 0.45)
        || subcohort?.floorAction
      ? `join-long:${guildTag}:${Math.floor(anchor30 / 60000)}` : null;

  return {
    id: self.id || 'unknown',
    displayName: cleanString(self.globalName || self.username || 'unknown', 200) || 'unknown',
    platform: 'discord',
    declaredType: self.isBot ? 'agent' : 'human',
    agent: null, // a Discord bot flag is NOT VERANTH authorization
    hashGroup: null, // no device/IP data in Discord join events
    contentGroup,
    syncGroup: w10.length >= 3 ? `join-burst:${guildTag}:${Math.floor(anchor10 / 60000)}` : null,
    goalGroup,
    longWindowGroup,
    signals,
    _meta: {
      accountAgeDays,
      burst: w10.length, // backwards-compatible name: joins in last 10 min
      joins1m: w1.length,
      joins10m: w10.length,
      joins30m: w30.length,
      similar: Math.max(0, similar),
      hasAvatar: self.hasAvatar,
      isBot: self.isBot,
      pending: self.pending,
      hasGlobalName: Boolean(self.hasGlobalName ?? self.globalName),
      patternRisk: round3(self.name.patternRisk),
      presentedKeyword: self.name.hasKeyword === true,
      sameAvatar,
      sameGlobalName,
      cohort: {
        suspicion: s10.suspicion,
        new1dShare: s10.new1dShare,
        new7dShare: s10.new7dShare,
        noAvatarShare: s10.noAvatarShare,
        noGlobalNameShare: s10.noGlobalNameShare,
        pendingShare: s10.pendingShare,
        botShare: s10.botShare,
        templateShare: s10.templateShare,
        sameAvatarShare: s10.sameAvatarShare,
        sameGlobalNameShare: s10.sameGlobalNameShare,
        sameDayCreatedShare: s10.sameDayCreatedShare,
        digitTailShare: s10.digitTailShare,
        keywordShare: s10.keywordShare
      },
      cohort30: {
        joins: w30.length,
        suspicion: s30.suspicion,
        score: round3(cohort30Score),
        sameTemplate: sameTemplate30
      },
      subcohort: subcohort ? {
        kind: subcohort.kind, count: subcohort.count,
        decayed: subcohort.decayed, floorAction: subcohort.floorAction,
        spanMinutes: Math.round(subcohort.spanMs / 60000)
      } : null,
      slowCohort: {
        joins: slow.length,
        spanDays: Math.round(slowSpanDays * 10) / 10,
        suspicion: sSlow.suspicion,
        templateShare: sSlow.templateShare,
        score: round3(slowScore)
      },
      // Honest limits, surfaced on the card / docs.
      unmeasured: ['message-content', 'ip-or-device', 'beneficiary', 'reports', 'active-days'],
      // Audit #4: join traits only, no measured harm — engine caps at
      // review (see header). Mirrored here for card/docs; the engine
      // derives the same flags from the omitted harm fields.
      joinOnlyEvidence: true,
      harmEvidence: false
    }
  };
}

function recordsFromEntries(entries, nowMs) {
  const byId = new Map();
  const bounded = (Array.isArray(entries) ? entries : []).slice(-MAX_COHORT_RECORDS);
  for (const entry of bounded) {
    const rec = toJoinRecord(entry, nowMs);
    if (rec.id) byId.set(rec.id, rec); // latest entry per account wins
  }
  return byId;
}

/**
 * Build a VERANTH account from a GUILD_MEMBER_ADD payload.
 * recentJoins: join entries within ~30 minutes (incl. self if present;
 * self is added virtually when absent). Entries may carry the full
 * member payload ({member, joinedAtMs}) so cohort traits are visible.
 */
export function memberToAccount(member, recentJoins = [], nowMs = Date.now()) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const self = toJoinRecord({ member, joinedAtMs: now }, now);
  const byId = recordsFromEntries(recentJoins, now);
  if (self.id && !byId.has(self.id)) byId.set(self.id, self);
  let records = [...byId.values()];
  // Self is always in its own cohort, even if its stored entry is
  // stale or future-dated relative to now.
  const ctx = buildCohortContext(records, now);
  if (self.id && !ctx.wLong.some(r => r.id === self.id)) {
    records = [...records.filter(r => r.id !== self.id), self];
    return accountFromRecord(self, buildCohortContext(records, now), now);
  }
  return accountFromRecord(self, ctx, now);
}

/**
 * Batch version for the join tracker: one shared cohort computation
 * for every recent join, instead of one full recomputation per join.
 * Entries are tracker joins ({member, joinedAtMs}); accounts come
 * back in entry order (deduped by account id, latest entry wins).
 */
export function membersToAccounts(entries, nowMs = Date.now()) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const records = [...recordsFromEntries(entries, now).values()];
  const ctx = buildCohortContext(records, now);
  // Long-window members stay in the batch (audit 2027-01-01) so
  // drip peers are visible to the engine, not just to the guard.
  const inCohort = new Set(ctx.wLong.map(r => r.id));
  // Slow cross-day cohort (optional memory file): the engine needs
  // peer evidence, so when a suspicious slow cohort exists its most
  // recent members join the batch (capped, so raid CPU stays bounded).
  // Without older records this never triggers.
  if (ctx.slow.length >= 8 && ctx.sSlow.spanMs >= DAY_MS
    && ctx.sSlow.suspicion >= 0.55) {
    for (const r of ctx.slow.slice(-100)) inCohort.add(r.id);
  }
  return records
    .filter(r => inCohort.has(r.id))
    .map(r => accountFromRecord(r, ctx, now));
}

/**
 * Cheap join pre-check (raid backpressure): O(recent joins) counting
 * plus this member's own traits — no cohort recomputation, no engine
 * assessment. The tracker runs this FIRST; when joins are arriving
 * faster than the burst threshold (or the card queue is saturated)
 * the join is aggregated into a burst summary instead of paying a
 * full batch assessment per join. provisionalAction is a coarse
 * stand-in for the aggregated join's return value and summary
 * fallback counts; the summary flush still runs ONE full batch
 * assessment for the whole aggregated batch. Never 'block': cheap
 * traits alone cannot justify it.
 */
/**
 * Lone scam-name flag (red-team route 4, written by Muse). The
 * engine's trust score barely moves for one account with no cohort
 * around it, so a classic lure name — strong scam keyword plus a
 * digit tail in ANY presented name (freegift9999, a "Free Nitro"
 * display name over a digit-tailed username, ...), or scam keywords
 * in two presented names at once — used to sail through as allow.
 * This bot-layer floor raises it to challenge only: a name alone
 * never proves a scam (a fan/event account can look like this), so
 * it never floors at review or block, and the card says exactly
 * that. Returns null when not flagged.
 */
export function scamNameFlag(member, nowMs = Date.now()) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const self = member && typeof member === 'object' && member.name
    && typeof member.name === 'object' && 'presentedKeywordCount' in member
    ? member
    : toJoinRecord({ member, joinedAtMs: now }, now);
  const keywordDigit = self.name.hasKeyword === true
    && self.name.digitTail >= 3;
  const multiKeyword = (self.presentedKeywordCount ?? 0) >= 2;
  // Clean username + a "Free Nitro Gift" display name (audit
  // 2027-01-01): a strong multi-keyword lure phrase in one
  // presented name flags even with no digit tail anywhere.
  const scamPhrase = self.name.scamPhrase === true;
  if (!keywordDigit && !multiKeyword && !scamPhrase) return null;
  return {
    flagged: true,
    floorAction: 'challenge',
    patternRisk: round3(self.name.patternRisk),
    textZh: '名字本身像詐騙誘餌（例如 freegift／Free Nitro 這類字眼'
      + '加上數字尾巴，或使用者名稱與顯示名稱同時帶詐騙字眼）。'
      + '名字單獨不能證明是詐騙，所以只建議先多驗證（不封鎖、'
      + '不直接送管理員審核）；請管理員留意他之後的發言與連結。',
    textEn: 'The name itself looks like a scam lure (words like '
      + 'freegift / Free Nitro plus a digit tail, or scam words in '
      + 'both the username and the display name). A name alone does '
      + 'not prove a scam, so this only suggests extra verification '
      + '(no block, no direct admin review); moderators should watch '
      + 'what they post next.'
  };
}

export function cheapJoinPrecheck(member, recentJoins = [], nowMs = Date.now(), {
  windowMs = 60000
} = {}) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const window = Number.isFinite(windowMs) && windowMs > 0 ? windowMs : 60000;
  let joinsInWindow = 1; // this join
  const list = Array.isArray(recentJoins) ? recentJoins.slice(-1000) : [];
  const selfId = String(member?.user?.id ?? '');
  for (const join of list) {
    if (!join || String(join.id ?? '') === selfId) continue;
    const at = join.joinedAtMs;
    if (Number.isFinite(at) && now - at >= 0 && now - at <= window) {
      joinsInWindow++;
    }
  }
  const self = toJoinRecord({ member, joinedAtMs: now }, now);
  const accountAgeDays = self.createdMs
    ? Math.max(0, Math.floor((now - self.createdMs) / DAY_MS)) : null;
  let suspiciousTraits = 0;
  if (accountAgeDays !== null && accountAgeDays <= 7) suspiciousTraits++;
  if (!self.hasAvatar) suspiciousTraits++;
  if (!self.hasGlobalName) suspiciousTraits++;
  if (self.pending === true) suspiciousTraits++;
  if (self.name.patternRisk >= 0.3) suspiciousTraits++;
  const scamName = scamNameFlag(self, now);
  const provisionalAction = joinsInWindow >= 3 && suspiciousTraits >= 3
    ? 'review'
    : suspiciousTraits >= 2 || scamName ? 'challenge' : 'allow';
  return {
    joinsInWindow, windowMs: window, accountAgeDays,
    suspiciousTraits, provisionalAction,
    displayName: self.globalName || self.username || 'unknown'
  };
}

/**
 * Owner-independent batch coordination flag (audit round 3, written
 * by Muse). Same-owner Pass counting is defeated by rotating keys or
 * splitting accounts across owners, so this looks only at the join
 * batch itself — rate plus shared traits inside ten minutes — and
 * never at who owns what:
 *   - >=3 verified-proof bot joins in 10 min (any owners) -> review
 *   - >=3 bot-account joins in 10 min -> challenge; >=6 -> review
 *   - >=4 joins in 10 min with suspicious cohort traits, and this
 *     join actually resembles the cohort -> review
 *   - >=4 joins sharing one avatar AND one display name -> challenge
 *     (review when scam keywords / new accounts corroborate, above)
 * Join traits alone cap at review, never block: a legitimate class,
 * fan event, or an admin adding several bots at once looks like
 * this too, so a human looks and nobody is auto-punished. Slow drip
 * below these rates, or diverse old accounts with no shared traits,
 * is indistinguishable from legitimate onboarding here — that limit
 * is documented, not hidden. Returns null when not flagged.
 */
export const BATCH_WINDOW_MS = 10 * 60 * 1000;
export function batchCoordinationFlag(member, recentJoins = [],
    nowMs = Date.now(), { selfPassVerified = null } = {}) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const self = toJoinRecord({ member, joinedAtMs: now }, now);
  if (selfPassVerified !== null) self.passVerified = selfPassVerified === true;
  const byId = new Map();
  const list = Array.isArray(recentJoins) ? recentJoins.slice(-1000) : [];
  for (const entry of list) {
    const rec = toJoinRecord(entry, now);
    if (!rec.id || rec.id === self.id) continue;
    if (now - rec.joinedAtMs < -60000
        || now - rec.joinedAtMs > COHORT_LONG_WINDOW_MS) continue;
    byId.set(rec.id, rec);
  }
  const recordsLong = [...byId.values(), self]
    .sort((a, b) => a.joinedAtMs - b.joinedAtMs);
  // Existing rate rules keep their 10-minute window; the
  // count-based sub-cohort below reads the 2-hour window.
  const records = recordsLong.filter(
    r => now - r.joinedAtMs <= BATCH_WINDOW_MS);
  const bots = records.filter(r => r.isBot);
  const verified = records.filter(r => r.passVerified === true);
  const stats = cohortStats(records, now);
  const sameTemplate = maxCountFor(
    countKeys(records, templateKeysOf), templateKeysOf(self));
  const sameAvatarRecords = self.avatarKey
    ? records.filter(r => r.avatarKey === self.avatarKey) : [];
  const sameGlobalRecords = self.globalNameKey
    ? records.filter(r => r.globalNameKey === self.globalNameKey) : [];
  const selfAgeDays = self.createdMs
    ? Math.max(0, Math.floor((now - self.createdMs) / DAY_MS)) : null;
  const resembles = sameTemplate >= 3 || self.name.patternRisk >= 0.3
    || self.name.hasKeyword === true
    || sameAvatarRecords.length >= 3 || sameGlobalRecords.length >= 3
    || !self.hasAvatar || self.pending === true
    || (selfAgeDays !== null && selfAgeDays <= 30);

  let floorAction = null;
  const reasonsZh = [];
  const reasonsEn = [];
  const raise = floor => {
    if (!floorAction || (floor === 'review' && floorAction !== 'review')) {
      floorAction = floor;
    }
  };
  if (self.passVerified && verified.length >= 3) {
    raise('review');
    reasonsZh.push(
      `十分鐘內已有 ${verified.length} 個帶著已驗證通行證的 bot 帳號一起加入` +
      '（不看主人是誰，換鑰匙或分給不同主人也一樣）');
    reasonsEn.push(
      `${verified.length} bot accounts with verified passes joined together ` +
      'within ten minutes (owner-independent — rotating keys or splitting ' +
      'across owners makes no difference)');
  }
  if (self.isBot && bots.length >= 3) {
    raise(bots.length >= 6 ? 'review' : 'challenge');
    reasonsZh.push(
      `十分鐘內已有 ${bots.length} 個 bot 帳號一起加入這個伺服器`);
    reasonsEn.push(
      `${bots.length} bot accounts joined this server together within ten minutes`);
  }
  const suspiciousBatch = records.length >= 4
    && stats.suspicion >= 0.55 && resembles;
  if (suspiciousBatch) {
    raise('review');
    reasonsZh.push(
      `十分鐘內 ${records.length} 人加入，且這批人的特徵群集偏可疑` +
      '（新帳號／沒頭像／名字同模板／同頭像／同顯示名稱／詐騙字眼等疊在一起），這個人也符合這批特徵');
    reasonsEn.push(
      `${records.length} people joined within ten minutes and the traits of ` +
      'this batch cluster suspiciously (new accounts / no avatars / same name ' +
      'templates / same avatar / same display name / scam keywords stacked ' +
      'together); this person matches the batch traits');
  }
  // Count-based sub-cohort (audit 2027-01-01): resembling joins
  // counted over 2 hours with decay, so mixing in legit joins
  // cannot dilute the raid away and a 5-10 minute drip still
  // accumulates. Crossing = this join first pushed the
  // sub-cohort over its floor, so earlier joins that may have
  // been allowed one by one are named in a retro alert.
  const subcohort = subcohortEvidence(self, recordsLong, now);
  let subcohortCrossing = false;
  if (subcohort?.floorAction) {
    raise(subcohort.floorAction);
    const spanMin = Math.max(1, Math.round(subcohort.spanMs / 60000));
    reasonsZh.push(
      `兩小時內已有 ${subcohort.count} 個與這個人特徵相像的帳號加入` +
      `（跨約 ${spanMin} 分鐘；混入正常加入者或慢慢滴進來都不會把這批證據稀釋掉；` +
      '合法班級／活動也可能長這樣，所以只請管理員一起看）');
    reasonsEn.push(
      `${subcohort.count} accounts resembling this one joined within ` +
      `two hours (spanning about ${spanMin} minutes; mixing in legit ` +
      'joins or dripping in slowly does not dilute this evidence; a ' +
      'legitimate class/event can look like this too, so a human ' +
      'should look at the batch together)');
    const rankOf = f => (f === 'review' ? 2 : f === 'challenge' ? 1 : 0);
    const earlier = recordsLong.filter(r => r.id !== self.id);
    const prev = [...earlier].reverse()
      .find(r => subcohort.ids.includes(r.id));
    // Judge the previous member as of ITS join time, not now:
    // decay since then must not re-cross a floor it already
    // crossed (that would retro-alert again and again).
    const prevEvidence = prev
      ? subcohortEvidence(prev,
          earlier.filter(r => r.joinedAtMs <= prev.joinedAtMs),
          prev.joinedAtMs) : null;
    // No duplicate retro alert when the 10-minute suspicious
    // batch rule already flagged this burst: its cards/summary
    // already name the batch. Dilution/drip crossings (where
    // that rule did not fire) still alert.
    subcohortCrossing = !suspiciousBatch
      && rankOf(prevEvidence?.floorAction)
        < rankOf(subcohort.floorAction);
  }
  // Shared profile alone (written by Muse): 4+ joins in ten minutes
  // sharing BOTH one avatar image and one display name is a batch
  // even when the name is innocent and the accounts are aged — but
  // a clan/fan event looks like this too, so it floors at challenge,
  // never review, unless the suspicious-batch rule above also fired.
  const sharedProfile = sameAvatarRecords.length >= 4
    && sameGlobalRecords.length >= 4;
  if (sharedProfile && !suspiciousBatch) {
    raise('challenge');
    reasonsZh.push(
      `十分鐘內已有 ${Math.min(sameAvatarRecords.length, sameGlobalRecords.length)} ` +
      '個帳號用同一個頭像、同一個顯示名稱一起加入（粉絲／戰隊活動也會這樣，' +
      '所以只先多驗證，不直接送審核）');
    reasonsEn.push(
      `${Math.min(sameAvatarRecords.length, sameGlobalRecords.length)} accounts ` +
      'joined within ten minutes sharing one avatar and one display name ' +
      '(a fan/clan event can look like this too, so this only suggests ' +
      'extra verification, not direct admin review)');
  }
  if (!floorAction) return null;
  const relevant = self.passVerified && verified.length >= 3 ? verified
    : self.isBot && bots.length >= 3 ? bots
    : subcohort?.floorAction
      ? recordsLong.filter(r => subcohort.ids.includes(r.id))
    : sharedProfile && !suspiciousBatch
      ? records.filter(r => sameAvatarRecords.includes(r)
          && sameGlobalRecords.includes(r))
      : records;
  return {
    flagged: true,
    floorAction,
    windowMinutes: subcohort?.floorAction ? 120 : 10,
    joins10m: records.length,
    subcohort: subcohort?.floorAction ? {
      kind: subcohort.kind, count: subcohort.count,
      decayed: subcohort.decayed,
      spanMinutes: Math.round(subcohort.spanMs / 60000)
    } : null,
    botCount: bots.length,
    passVerifiedCount: verified.length,
    suspicion: stats.suspicion,
    coordinatedCount: relevant.length,
    earlierIds: relevant.filter(r => r.id !== self.id).map(r => r.id),
    sameAvatarCount: sameAvatarRecords.length,
    sameGlobalNameCount: sameGlobalRecords.length,
    // Alert exactly at the crossing, when earlier joins may already
    // have been allowed one by one before the pattern was visible.
    // Suspicious-batch alone does not retro-alert: its early joins
    // already card as challenge/review. Shared-profile crossing
    // does, because the first three aged look-alikes may have
    // allowed one by one before the pattern was visible.
    crossing: subcohortCrossing
      || (self.passVerified && verified.length === 3)
      || (self.isBot && bots.length === 6)
      || (sharedProfile
        && Math.min(sameAvatarRecords.length,
          sameGlobalRecords.length) === 4),
    textZh: reasonsZh.join('；') +
      '。請把這批人一起看，不要逐一放行；純加入特徵最高只到管理員親自看，不直接建議阻擋。',
    textEn: reasonsEn.join('; ') +
      '. Look at this batch together instead of allowing one by one; join ' +
      'traits alone cap at admin review and never directly suggest blocking.'
  };
}
