// VERANTH Discord bot — signal computation from public join data only.
//
// What we can honestly measure from a GUILD_MEMBER_ADD event + the recent
// join stream (all public, no message content, no IP, no private data):
//   - account age from the snowflake id
//   - join rates in 1 / 10 / 30 minute windows + inter-join regularity
//   - cohort shares: accounts created within 1d/7d of each other, new
//     accounts (<=1d/7d/30d), no-avatar, no global_name, pending
//     (membership screening unfinished), bot flag, public_flags,
//     legacy discriminator, digit-tail / keyword / template names
//   - name template family (same base + digit pattern), length, entropy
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
// with avatars and diverse names joining at a normal pace look exactly
// like old friends here and may all be allowed. The bot benchmark in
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
// Weak scam words count only as a token (start / separator / digit
// boundary), never as a substring of an ordinary name: Winnie,
// winter, winner, freedom and gifted are names/words, not scam
// keywords (audit round 3, written by Muse). win123, win_prize and
// free-gift still count; the strong list above is unchanged.
const WEAK_KEYWORD_RE =
  /(^|[^a-z])(free|gift|win|prize|reward)(?=$|[^a-z]|\d)/i;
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
  const name = [...rawName.slice(0, 256)].slice(0, 64).join('');
  const lower = name.toLowerCase();
  const tailText = (lower.match(/\d+$/) ?? [''])[0];
  const digitTail = tailText.length;
  const digitCount = (lower.match(/\d/g) ?? []).length;
  const base = lower.replace(/[\d._-]+$/, '');
  const templateKey = lower.replace(/\d+/g, '#').slice(0, 48);
  const entropy = shannonEntropy(lower);
  const hasKeyword = KEYWORD_RE.test(lower);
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
  const name = hasRestoredName ? {
    length: Math.round(boundedNum(restoredName.length, 0, 64)),
    digitTail: Math.round(boundedNum(restoredName.digitTail, 0, 64)),
    digitRatio: boundedNum(restoredName.digitRatio, 0, 1),
    base: cleanString(restoredName.base, 64) ?? '',
    templateKey: cleanString(restoredName.templateKey, 64) ?? '',
    entropy: boundedNum(restoredName.entropy, 0, 8),
    hasKeyword: restoredName.hasKeyword === true,
    hasWeakKeyword: restoredName.hasWeakKeyword === true,
    birthYearTail: restoredName.birthYearTail === true,
    patternRisk: boundedNum(restoredName.patternRisk, 0, 1)
  } : usernameFeatures(username);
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
    name
  };
}


/**
 * Cohort grouping key for a derived name key. Restored memory-file
 * records store template/base already hashed (raw names are never
 * stored); live records carry the plain derived key. Hashing the
 * plain form here makes both compare equal without storing raw names.
 */
export function cohortNameKey(key) {
  const text = typeof key === 'string' ? key : '';
  if (!text) return '';
  if (/^h:[0-9a-f]{32}$/.test(text)) return text;
  return `h:${createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 32)}`;
}
const templateKeyOf = r => cohortNameKey(r.name.templateKey);
const baseKeyOf = r => (r.name.base.length >= 3 ? cohortNameKey(r.name.base) : '');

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
  const records = (Array.isArray(inputRecords) ? inputRecords : [])
    .filter(r => r && typeof r === 'object' && r.name && typeof r.name === 'object')
    .map(r => ({
      ...r,
      name: {
        templateKey: typeof r.name.templateKey === 'string' ? r.name.templateKey : '',
        base: typeof r.name.base === 'string' ? r.name.base : '',
        length: Number.isFinite(r.name.length) ? r.name.length : 0,
        digitTail: Number.isFinite(r.name.digitTail) ? r.name.digitTail : 0,
        hasKeyword: r.name.hasKeyword === true,
        birthYearTail: r.name.birthYearTail === true,
        patternRisk: Number.isFinite(r.name.patternRisk) ? r.name.patternRisk : 0
      }
    }));
  const n = records.length;
  // A future creation time is unknown age, not a newborn account.
  const ageMs = r => (r.createdMs == null || r.createdMs > now + 5 * 60 * 1000
    ? null : Math.max(0, now - r.createdMs));
  const templateCounts = new Map();
  const baseCounts = new Map();
  const lengthCounts = new Map();
  for (const r of records) {
    const tk = templateKeyOf(r);
    templateCounts.set(tk, (templateCounts.get(tk) ?? 0) + 1);
    const bk = baseKeyOf(r);
    if (bk) baseCounts.set(bk, (baseCounts.get(bk) ?? 0) + 1);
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
    baseShare: round3(n ? maxOf(baseCounts) / n : 0),
    lengthModeShare: round3(n ? maxOf(lengthCounts) / n : 0),
    avgPatternRisk: round3(n ? records.reduce((a, r) => a + r.name.patternRisk, 0) / n : 0)
  };
  // Cohort traits need a cohort: with 1-2 joins, shares like
  // "same-day created = 100%" are trivially true, so scale suspicion
  // down until at least 4 joins are visible.
  const sizeFactor = clamp01((n - 1) / 3);
  stats.suspicion = round3(sizeFactor * clamp01(
    0.26 * stats.new7dShare
    + 0.14 * stats.sameDayCreatedShare
    + 0.14 * stats.noAvatarShare
    + 0.16 * templateShareAdj
    + 0.10 * stats.digitTailShare
    + 0.08 * stats.noGlobalNameShare
    + 0.06 * stats.keywordShare
    + 0.06 * (stats.pendingShare ?? 0)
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

function profileEntropyProxy(record) {
  let v = 0.25;
  if (record.hasAvatar) v += 0.25;
  if (record.hasGlobalName ?? record.globalName) v += record.globalName && record.globalName !== record.username ? 0.2 : 0.15;
  v += 0.15 * flagStrength(record.publicFlags);
  v += Math.min(0.15, (record.name.entropy / 4) * 0.15);
  return clamp01(Math.min(0.92, v));
}

// Cohort processing is capped: the tracker already keeps at most 300
// joins per guild, and signal saturation happens far below this cap.
// The cap bounds CPU/memory when a caller hands in a huge list.
const MAX_COHORT_RECORDS = 999; // + self = at most 1000 cohort records
const MAX_FUTURE_JOIN_SKEW_MS = 60 * 1000;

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
  const templateCounts10 = new Map();
  const baseCounts10 = new Map();
  let anchor10 = nowMs;
  let anchor30 = nowMs;
  for (const r of w10) {
    const tk = templateKeyOf(r);
    templateCounts10.set(tk, (templateCounts10.get(tk) ?? 0) + 1);
    const bk = baseKeyOf(r);
    if (bk) baseCounts10.set(bk, (baseCounts10.get(bk) ?? 0) + 1);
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
  const templateCountsSlow = new Map();
  const baseCountsSlow = new Map();
  let anchorSlow = nowMs;
  for (const r of slow) {
    const tk = templateKeyOf(r);
    templateCountsSlow.set(tk, (templateCountsSlow.get(tk) ?? 0) + 1);
    const bk = baseKeyOf(r);
    if (bk) baseCountsSlow.set(bk, (baseCountsSlow.get(bk) ?? 0) + 1);
    if (r.joinedAtMs < anchorSlow) anchorSlow = r.joinedAtMs;
  }
  return {
    w1, w10, w30, slow,
    s10: cohortStats(w10, nowMs),
    s30: cohortStats(w30, nowMs),
    sSlow: cohortStats(slow, nowMs),
    templateCounts10, baseCounts10, anchor10, anchor30,
    templateCountsSlow, baseCountsSlow, anchorSlow
  };
}

function accountFromRecord(self, ctx, nowMs) {
  const { w1, w10, w30, slow, s10, s30, sSlow } = ctx;

  const accountAgeDays = self.createdMs
    ? Math.max(0, Math.floor((nowMs - self.createdMs) / DAY_MS)) : 0;

  // Multi-window join rates. 6/min, 7/10min or ~10/30min saturate sync.
  const rate1 = clamp01((w1.length - 1) / 5);
  const rate10 = clamp01((w10.length - 1) / 6);
  const rate30 = clamp01((w30.length - 1) / 9);
  let syncScore = Math.max(rate1, rate10, rate30 * 0.9);
  let cadenceRegularity = clamp01(syncScore * (0.35 + 0.65 * s10.regularity));

  // Name similarity to this cohort (template family incl. self).
  const sameTemplate = ctx.templateCounts10.get(templateKeyOf(self)) ?? 0;
  const sameBase = baseKeyOf(self)
    ? (ctx.baseCounts10.get(baseKeyOf(self)) ?? 0) : 0;
  const similar = Math.max(sameTemplate, sameBase) - 1; // others like me
  const templateShareSelf = w10.length ? sameTemplate / w10.length : 0;
  let contentSimilarity = clamp01(Math.max(
    sameTemplate >= 3 ? templateShareSelf : templateShareSelf * (sameTemplate / 3),
    self.name.patternRisk * 0.55,
    s10.avgPatternRisk * s10.suspicion
  ));
  let templateFamilyScore = clamp01(sameTemplate >= 3
    ? templateShareSelf * (0.5 + 0.5 * clamp01((sameTemplate - 2) / 4))
    : self.name.patternRisk * 0.3);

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
  const sameTemplateSlow = ctx.templateCountsSlow.get(templateKeyOf(self)) ?? 0;
  const sameBaseSlow = baseKeyOf(self)
    ? (ctx.baseCountsSlow.get(baseKeyOf(self)) ?? 0) : 0;
  const resemblesSlow = Math.max(sameTemplateSlow, sameBaseSlow) >= 3
    || self.name.patternRisk >= 0.3 || accountAgeDays <= 30;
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

  const behaviorEntropy = profileEntropyProxy(self);

  // Signal conflict, computed from measured signals only: a strong old
  // identity inside a suspicious cohort (or a scammy name on an old
  // account) is contradictory — lower confidence, route to humans,
  // never hard-block. A weak new identity in a suspicious cohort is
  // consistent, so confidence can honestly be higher there.
  const ageScore = clamp01(Math.log10(accountAgeDays + 1) / 3);
  const identityStrength = clamp01(
    0.45 * ageScore + (self.hasAvatar ? 0.2 : 0)
    + ((self.hasGlobalName ?? self.globalName) ? 0.15 : 0) + 0.2 * flagStrength(self.publicFlags));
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
  const contentGroup = sameTemplate >= 3 || sameTemplateSlow >= 3
    ? `name-template:${templateKeyOf(self)}`.slice(0, 120) : null;
  const goalGroup = w10.length >= 4 && s10.suspicion >= 0.55 && goalCoordinationScore >= 0.5
    ? `join-goal:${guildTag}:${Math.floor(anchor10 / 60000)}` : null;
  const longWindowGroup = slowScore >= 0.4
    ? `join-slow:${guildTag}:${Math.floor(ctx.anchorSlow / DAY_MS)}`
    : w30.length >= 5 && s30.suspicion >= 0.55 && longWindowCoordination >= 0.45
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
      cohort: {
        suspicion: s10.suspicion,
        new1dShare: s10.new1dShare,
        new7dShare: s10.new7dShare,
        noAvatarShare: s10.noAvatarShare,
        noGlobalNameShare: s10.noGlobalNameShare,
        pendingShare: s10.pendingShare,
        botShare: s10.botShare,
        templateShare: s10.templateShare,
        sameDayCreatedShare: s10.sameDayCreatedShare,
        digitTailShare: s10.digitTailShare,
        keywordShare: s10.keywordShare
      },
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
  if (self.id && !ctx.w30.some(r => r.id === self.id)) {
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
  const inCohort = new Set(ctx.w30.map(r => r.id));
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
  const provisionalAction = joinsInWindow >= 3 && suspiciousTraits >= 3
    ? 'review'
    : suspiciousTraits >= 2 ? 'challenge' : 'allow';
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
        || now - rec.joinedAtMs > BATCH_WINDOW_MS) continue;
    byId.set(rec.id, rec);
  }
  const records = [...byId.values(), self]
    .sort((a, b) => a.joinedAtMs - b.joinedAtMs);
  const bots = records.filter(r => r.isBot);
  const verified = records.filter(r => r.passVerified === true);
  const stats = cohortStats(records, now);
  const templateCounts = new Map();
  for (const r of records) {
    const tk = templateKeyOf(r);
    templateCounts.set(tk, (templateCounts.get(tk) ?? 0) + 1);
  }
  const sameTemplate = templateCounts.get(templateKeyOf(self)) ?? 0;
  const selfAgeDays = self.createdMs
    ? Math.max(0, Math.floor((now - self.createdMs) / DAY_MS)) : null;
  const resembles = sameTemplate >= 3 || self.name.patternRisk >= 0.3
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
  if (records.length >= 4 && stats.suspicion >= 0.55 && resembles) {
    raise('review');
    reasonsZh.push(
      `十分鐘內 ${records.length} 人加入，且這批人的特徵群集偏可疑` +
      '（新帳號／沒頭像／名字同模板等疊在一起），這個人也符合這批特徵');
    reasonsEn.push(
      `${records.length} people joined within ten minutes and the traits of ` +
      'this batch cluster suspiciously (new accounts / no avatars / same name ' +
      'templates stacked together); this person matches the batch traits');
  }
  if (!floorAction) return null;
  const relevant = self.passVerified && verified.length >= 3 ? verified
    : self.isBot && bots.length >= 3 ? bots : records;
  return {
    flagged: true,
    floorAction,
    windowMinutes: 10,
    joins10m: records.length,
    botCount: bots.length,
    passVerifiedCount: verified.length,
    suspicion: stats.suspicion,
    coordinatedCount: relevant.length,
    earlierIds: relevant.filter(r => r.id !== self.id).map(r => r.id),
    // Alert exactly at the crossing, when earlier joins may already
    // have been allowed one by one before the pattern was visible.
    crossing: (self.passVerified && verified.length === 3)
      || (self.isBot && bots.length === 6),
    textZh: reasonsZh.join('；') +
      '。請把這批人一起看，不要逐一放行；純加入特徵最高只到管理員親自看，不直接建議阻擋。',
    textEn: reasonsEn.join('; ') +
      '. Look at this batch together instead of allowing one by one; join ' +
      'traits alone cap at admin review and never directly suggest blocking.'
  };
}
