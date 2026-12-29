// VERANTH Discord bot — per-server join baseline (written by Muse).
//
// A burst that is shocking for a quiet study server can be an ordinary
// Tuesday for a fan server. This module learns ONE server's own normal
// join pattern — join volume, new-account share, no-avatar share and
// account-age distribution — and reports how anomalous the current
// window is *relative to that server*, as a multiplicative factor the
// caller may apply to the batch/cohort component of a score.
//
// Boundaries (deliberate):
//  - Pure functions over a JSON-serializable state. No I/O, no timers,
//    no globals: the caller decides where (or whether) state persists,
//    and in which order to assess vs. record (assess first, then
//    observe, so a raid is not compared against itself).
//  - Privacy-minimal aggregates only: hourly counters. User ids are
//    read transiently to derive account age from the snowflake and are
//    never stored; usernames/display names are never read into state.
//  - Cold start is conservative: with too little history the factor is
//    exactly 1 (no adjustment in either direction). While warming up
//    the factor may only *raise* suspicion, never lower it, and only
//    part-way. Lowering (this server normally looks like this) needs a
//    full baseline. A thin baseline must never become an allow button.
//  - Poisoning resistance: a raid must not be able to teach the
//    baseline that raids are normal. Three layers, all one-sided
//    (only upward contamination — more volume, more new/no-avatar
//    accounts — can make a raid look normal, so only that direction
//    is trimmed): (1) anomalous days are quarantined out of the
//    estimate — a day whose new/no-avatar/young share jumps far
//    above the lower quartile of daily shares, or whose volume is
//    far above the lower quartile of daily volume, does not count
//    toward the baseline at all, so even a majority of raid days
//    cannot flip it (the attacker would need over three quarters
//    of retained days, by which point the pattern has been the
//    server's reality for most of the retention window); the raw
//    buckets are kept, so quarantine is reversible if the pattern
//    genuinely becomes the server's normal. (2) Shares are the
//    *median of daily shares* over the retained days and volume is
//    the *75th-percentile hourly count* over retained hours.
//    (3) When there are too few days for a median, pooled shares
//    cap each day's weight, so one huge raid day cannot dominate
//    a sparse server's pooled share. Retention is capped
//    (default 28 days of hourly buckets).
//  - The factor is bounded [0.75, 3] even when ready. It adjusts a
//    batch component; it never decides an individual account.
import { snowflakeCreatedMs } from './signals.js';
import { resolveLocale, t } from './i18n.js';

export const BASELINE_VERSION = 1;
export const BASELINE_DEFAULT_RETENTION_DAYS = 28;
export const BASELINE_NEW_ACCOUNT_DAYS = 7;
const HOUR_MS = 3600000;
const DAY_MS = 86400000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MAX_BUCKET_JOINS = 1000000;
const SNOWFLAKE_RE = /^[1-9]\d{16,19}$/;
// Poisoning guard (see header): a day is quarantined from the
// baseline estimate when a share jumps more than this above the
// lower quartile of daily shares, or when its volume exceeds both
// a multiple of and an absolute slack above the lower quartile
// of daily volume (the slack keeps busy days on tiny servers in).
// The reference quartile may use small days (a sparse server's
// quiet days still anchor "usual"), but a day is only quarantined
// for its share once it has enough known samples for that share
// to mean anything, so small noisy days are never quarantined.
const QUARANTINE_SHARE_JUMP = 0.3;
const QUARANTINE_REFERENCE_MIN_SAMPLE = 3;
const QUARANTINE_TRIGGER_MIN_SAMPLE = 5;
const QUARANTINE_VOLUME_MULTIPLE = 2.5;
const QUARANTINE_VOLUME_SLACK = 100;
// Pooled-share fallback: no single day may weigh more than this
// many joins, however large the raid that produced it was.
const POOLED_DAY_WEIGHT_CAP = 20;

/** Account-age buckets (upper bound in days; last is open-ended). */
export const BASELINE_AGE_BUCKETS = Object.freeze([
  Object.freeze({ code: 'lt-1d', maxDays: 1 }),
  Object.freeze({ code: '1-7d', maxDays: 7 }),
  Object.freeze({ code: '7-30d', maxDays: 30 }),
  Object.freeze({ code: '30-180d', maxDays: 180 }),
  Object.freeze({ code: '180-365d', maxDays: 365 }),
  Object.freeze({ code: 'gt-365d', maxDays: Infinity }),
  Object.freeze({ code: 'unknown', maxDays: null })
]);
const AGE_BUCKET_COUNT = BASELINE_AGE_BUCKETS.length;
const UNKNOWN_AGE_INDEX = AGE_BUCKET_COUNT - 1;

const LABELS = Object.freeze({
  'cold-start': ['Not enough history for this server yet; no baseline adjustment.',
    '這個伺服器的歷史資料還不夠，不做基準線調整。'],
  'warming-up': ['Baseline is still warming up; it can only raise suspicion, never lower it.',
    '基準線還在累積中，只能提高警戒、不能降低。'],
  'within-baseline': ['Current joins look normal for this server.',
    '目前加入情況對這個伺服器來說很正常。'],
  'volume-above-baseline': ['Join volume is above this server\'s usual rate.',
    '加入量高於這個伺服器平常的水準。'],
  'volume-below-baseline': ['Join volume is below this server\'s usual rate.',
    '加入量低於這個伺服器平常的水準。'],
  'new-share-above-baseline': ['New-account share is above this server\'s usual share.',
    '新帳號比例高於這個伺服器平常的水準。'],
  'new-share-below-baseline': ['New-account share is below this server\'s usual share.',
    '新帳號比例低於這個伺服器平常的水準。'],
  'no-avatar-above-baseline': ['No-avatar share is above this server\'s usual share.',
    '無頭像比例高於這個伺服器平常的水準。'],
  'age-shift-younger': ['Joining accounts are younger than this server usually sees.',
    '加入的帳號比這個伺服器平常看到的更年輕。'],
  'no-current-joins': ['No joins in the current window.',
    '目前時間窗內沒有人加入。'],
  'anomalous-days-quarantined': ['Some anomalous days were excluded from this server\'s baseline, so a raid cannot teach it that raids are normal.',
    '有些異常的日子已被排除在這個伺服器的基準線之外，避免 raid 把基準線教成「raid 很正常」。'],
  'lt-1d': ['Under 1 day old', '未滿 1 天'],
  '1-7d': ['1–7 days old', '1–7 天'],
  '7-30d': ['7–30 days old', '7–30 天'],
  '30-180d': ['30–180 days old', '30–180 天'],
  '180-365d': ['180–365 days old', '180–365 天'],
  'gt-365d': ['Over 1 year old', '超過 1 年'],
  unknown: ['Account age unknown', '帳號年齡不明']
});

/** Bilingual label for a baseline reason / age-bucket code. */
export function baselineLabel(code, locale = 'en') {
  const pair = LABELS[code];
  if (!pair) return String(code ?? '');
  return t(resolveLocale(locale), pair[0], pair[1]);
}

const isPlainObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round3 = v => Math.round(v * 1000) / 1000;
const hourFloor = ms => Math.floor(ms / HOUR_MS) * HOUR_MS;
const dayFloor = ms => Math.floor(ms / DAY_MS) * DAY_MS;

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Lower quartile, taken as an actual observed value (no
 * interpolation): the poisoning guard's reference point. Anchoring
 * to the lower quartile rather than the median is what forces an
 * attacker to control over three quarters of retained days before
 * the reference itself moves to the raid pattern.
 */
function lowerQuartile(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * 0.25)];
}

const emptyAgeCounts = () => new Array(AGE_BUCKET_COUNT).fill(0);
const emptyBucket = startMs => ({
  startMs, joins: 0, newAccounts: 0, ageKnown: 0,
  noAvatar: 0, avatarKnown: 0, age: emptyAgeCounts()
});

/**
 * Create an empty baseline state for one guild. The state is a plain
 * JSON-safe object; serializeBaselineState / parseBaselineState round
 * -trip it. Throws on a non-snowflake guild id (state must never be
 * shared across servers by accident).
 */
export function createBaselineState({ guildId, retentionDays } = {}) {
  if (typeof guildId !== 'string' || !SNOWFLAKE_RE.test(guildId)) {
    throw new Error(t('en',
      'A baseline needs a valid guild id.',
      '基準線需要正確的伺服器 ID。'));
  }
  const days = Number.isInteger(retentionDays)
    && retentionDays >= 1 && retentionDays <= 90
    ? retentionDays : BASELINE_DEFAULT_RETENTION_DAYS;
  return {
    version: BASELINE_VERSION,
    guildId,
    retentionDays: days,
    buckets: []
  };
}

function cloneState(state) {
  return {
    version: BASELINE_VERSION,
    guildId: state.guildId,
    retentionDays: state.retentionDays,
    buckets: state.buckets.map(b => ({ ...b, age: [...b.age] }))
  };
}

/** Strictly validate a state object; returns a normalized clone or null. */
function validateState(raw) {
  if (!isPlainObject(raw) || raw.version !== BASELINE_VERSION) return null;
  if (typeof raw.guildId !== 'string' || !SNOWFLAKE_RE.test(raw.guildId)) return null;
  if (!Number.isInteger(raw.retentionDays)
    || raw.retentionDays < 1 || raw.retentionDays > 90) return null;
  if (!Array.isArray(raw.buckets)
    || raw.buckets.length > raw.retentionDays * 24 + 24) return null;
  const fields = new Set(['version', 'guildId', 'retentionDays', 'buckets']);
  for (const key of Object.keys(raw)) if (!fields.has(key)) return null;
  const bucketFields = new Set(
    ['startMs', 'joins', 'newAccounts', 'ageKnown', 'noAvatar', 'avatarKnown', 'age']);
  let prevStart = -Infinity;
  const buckets = [];
  for (const b of raw.buckets) {
    if (!isPlainObject(b)) return null;
    for (const key of Object.keys(b)) if (!bucketFields.has(key)) return null;
    if (!Number.isInteger(b.startMs) || b.startMs % HOUR_MS !== 0
      || b.startMs <= prevStart) return null;
    prevStart = b.startMs;
    for (const k of ['joins', 'newAccounts', 'ageKnown', 'noAvatar', 'avatarKnown']) {
      if (!Number.isInteger(b[k]) || b[k] < 0 || b[k] > MAX_BUCKET_JOINS) return null;
    }
    if (b.newAccounts > b.ageKnown || b.ageKnown > b.joins
      || b.noAvatar > b.avatarKnown || b.avatarKnown > b.joins) return null;
    if (!Array.isArray(b.age) || b.age.length !== AGE_BUCKET_COUNT) return null;
    let ageSum = 0;
    for (const c of b.age) {
      if (!Number.isInteger(c) || c < 0 || c > MAX_BUCKET_JOINS) return null;
      ageSum += c;
    }
    if (ageSum !== b.joins) return null;
    if (b.age[UNKNOWN_AGE_INDEX] !== b.joins - b.ageKnown) return null;
    buckets.push({
      startMs: b.startMs, joins: b.joins, newAccounts: b.newAccounts,
      ageKnown: b.ageKnown, noAvatar: b.noAvatar,
      avatarKnown: b.avatarKnown, age: [...b.age]
    });
  }
  return {
    version: BASELINE_VERSION, guildId: raw.guildId,
    retentionDays: raw.retentionDays, buckets
  };
}

function assertState(state) {
  const valid = validateState(state);
  if (!valid) {
    throw new Error(t('en',
      'Invalid baseline state; refusing to use it.',
      '基準線狀態不正確，拒絕使用。'));
  }
  return valid;
}

/** JSON-safe deep copy of a baseline state (aggregates only). */
export function serializeBaselineState(state) {
  return cloneState(assertState(state));
}

/**
 * Parse a serialized baseline state (object or JSON string). Throws
 * on anything malformed — fail closed rather than silently resetting
 * a server's history (a reset would also reset its protections).
 */
export function parseBaselineState(raw, locale = 'en') {
  let parsed = raw;
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw); } catch { parsed = null; }
  }
  const valid = validateState(parsed);
  if (!valid) {
    throw new Error(t(resolveLocale(locale),
      'The baseline state is corrupted or in an unexpected shape; it was refused, not reset.',
      '基準線狀態損壞或格式不正確，已拒絕使用，不會默默重置。'));
  }
  return valid;
}

/**
 * Extract the minimal traits of one join observation. Accepts a join
 * record ({ id/accountId, joinedAtMs, createdMs, hasAvatar/avatar }),
 * or pre-derived traits ({ accountAgeMs | accountAgeDays, hasAvatar }).
 * Names are never read. Returns null for an unusable observation.
 */
function observationTraits(obs, nowMs) {
  if (!isPlainObject(obs)) return null;
  const joinedAtMs = Number.isFinite(obs.joinedAtMs) ? obs.joinedAtMs : nowMs;
  if (!Number.isFinite(joinedAtMs)
    || joinedAtMs - nowMs > MAX_FUTURE_SKEW_MS) return null;
  let ageMs = null;
  if (Number.isFinite(obs.accountAgeMs) && obs.accountAgeMs >= 0) {
    ageMs = obs.accountAgeMs;
  } else if (Number.isFinite(obs.accountAgeDays) && obs.accountAgeDays >= 0) {
    ageMs = obs.accountAgeDays * DAY_MS;
  } else {
    let createdMs = Number.isFinite(obs.createdMs) ? obs.createdMs : null;
    if (createdMs == null) {
      const id = obs.accountId ?? obs.id ?? obs.user?.id;
      createdMs = snowflakeCreatedMs(id);
    }
    // A future creation time is unknown age, never a newborn account.
    if (createdMs != null && createdMs <= joinedAtMs + MAX_FUTURE_SKEW_MS) {
      ageMs = Math.max(0, joinedAtMs - createdMs);
    }
  }
  let hasAvatar = null;
  if (typeof obs.hasAvatar === 'boolean') hasAvatar = obs.hasAvatar;
  else if ('avatar' in obs) {
    hasAvatar = typeof obs.avatar === 'string' && obs.avatar.length > 0;
  } else if (isPlainObject(obs.user) && 'avatar' in obs.user) {
    hasAvatar = typeof obs.user.avatar === 'string' && obs.user.avatar.length > 0;
  }
  return { joinedAtMs, ageMs, hasAvatar };
}

function ageBucketIndex(ageMs) {
  if (ageMs == null) return UNKNOWN_AGE_INDEX;
  const days = ageMs / DAY_MS;
  for (let i = 0; i < UNKNOWN_AGE_INDEX; i++) {
    if (days <= BASELINE_AGE_BUCKETS[i].maxDays) return i;
  }
  return UNKNOWN_AGE_INDEX - 1;
}

function addTraits(bucket, traits) {
  bucket.joins += 1;
  bucket.age[ageBucketIndex(traits.ageMs)] += 1;
  if (traits.ageMs != null) {
    bucket.ageKnown += 1;
    if (traits.ageMs <= BASELINE_NEW_ACCOUNT_DAYS * DAY_MS) {
      bucket.newAccounts += 1;
    }
  }
  if (traits.hasAvatar != null) {
    bucket.avatarKnown += 1;
    if (!traits.hasAvatar) bucket.noAvatar += 1;
  }
}

function pruneBuckets(state, nowMs) {
  const cutoff = nowMs - state.retentionDays * DAY_MS;
  state.buckets = state.buckets.filter(b => b.startMs + HOUR_MS > cutoff);
}

/**
 * Record one join into the baseline. PURE: returns a new state, the
 * input is not mutated. Unusable observations (bad/future timestamp,
 * another guild's join, older than retention) return an unchanged
 * copy — gateway noise must not crash the join handler, and another
 * server's joins must never contaminate this baseline.
 */
function addObservation(next, observation, now) {
  if (isPlainObject(observation)) {
    const gid = observation.guildId ?? observation.guild_id;
    if (gid != null && String(gid) !== next.guildId) return;
  }
  const traits = observationTraits(observation, now);
  if (!traits) return;
  if (now - traits.joinedAtMs > next.retentionDays * DAY_MS) return;
  const startMs = hourFloor(traits.joinedAtMs);
  let bucket = next.buckets.find(b => b.startMs === startMs);
  if (!bucket) {
    bucket = emptyBucket(startMs);
    const at = next.buckets.findIndex(b => b.startMs > startMs);
    if (at === -1) next.buckets.push(bucket);
    else next.buckets.splice(at, 0, bucket);
  }
  if (bucket.joins < MAX_BUCKET_JOINS) addTraits(bucket, traits);
}

export function observeJoin(state, observation, nowMs = Date.now()) {
  const next = cloneState(assertState(state));
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  pruneBuckets(next, now);
  addObservation(next, observation, now);
  return next;
}

/** Record many joins (still pure; one clone/validation per batch). */
export function observeJoins(state, observations, nowMs = Date.now()) {
  const next = cloneState(assertState(state));
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  pruneBuckets(next, now);
  for (const obs of Array.isArray(observations) ? observations : []) {
    addObservation(next, obs, now);
  }
  return next;
}

function aggregateBuckets(buckets) {
  const total = emptyBucket(0);
  delete total.startMs;
  for (const b of buckets) {
    total.joins += b.joins;
    total.newAccounts += b.newAccounts;
    total.ageKnown += b.ageKnown;
    total.noAvatar += b.noAvatar;
    total.avatarKnown += b.avatarKnown;
    for (let i = 0; i < AGE_BUCKET_COUNT; i++) total.age[i] += b.age[i];
  }
  return total;
}

const shareOf = (num, den) => (den > 0 ? num / den : null);

function ageDistribution(total) {
  // Shares over known-age joins; unknown stays visible as its own
  // count, never silently redistributed into "young" or "old".
  return BASELINE_AGE_BUCKETS.map((bucket, i) => ({
    code: bucket.code,
    count: total.age[i],
    share: i === UNKNOWN_AGE_INDEX
      ? shareOf(total.age[i], total.joins)
      : shareOf(total.age[i], total.ageKnown)
  }));
}

/**
 * Summarize the baseline itself (before `excludeFromMs`; buckets that
 * overlap that instant are excluded so the current window is never
 * compared against itself).
 *
 * Poisoning guard first: days that look like a raid relative to
 * this server's own lower-quartile day (share jump or volume
 * blowout, one-sided — see header) are quarantined out of every
 * estimate below and reported via `quarantinedDays` /
 * `quarantinedJoins`; their buckets stay in state, so if the
 * pattern persists until it is the server's reality the quarantine
 * lifts on its own. `joins` / `distinctDays` count only retained
 * days: readiness must rest on history the estimate actually used,
 * never on raid volume. Shares then use the median of daily
 * shares when at least 3 retained days have >= 5 joins, else
 * pooled shares with each day's weight capped, and say which via
 * `shareMethod`.
 */
export function summarizeBaseline(state, {
  nowMs = Date.now(), excludeFromMs = null
} = {}) {
  const valid = assertState(state);
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const excludeFrom = Number.isFinite(excludeFromMs) ? excludeFromMs : now;
  const cutoff = now - valid.retentionDays * DAY_MS;
  const allBuckets = valid.buckets.filter(
    b => b.startMs + HOUR_MS > cutoff && b.startMs + HOUR_MS <= excludeFrom);

  // Per-day totals over all retained history, chronological.
  const byDayAll = new Map();
  for (const b of allBuckets) {
    const day = dayFloor(b.startMs);
    if (!byDayAll.has(day)) byDayAll.set(day, []);
    byDayAll.get(day).push(b);
  }
  const dailyAll = [...byDayAll.entries()].map(([day, dayBuckets]) => ({
    day, total: aggregateBuckets(dayBuckets)
  }));
  const youngCount = d => d.age[0] + d.age[1] + d.age[2];
  // Reference shares need at least 2 qualifying days; with fewer,
  // there is no "usual" to jump above and the pooled weight cap
  // below is the guard. The volume reference uses every present
  // day (absent days have no bucket and must not anchor a server
  // that only ever joins on busy days to zero).
  const shareReference = (numOf, denKey) => {
    const shares = dailyAll
      .filter(d => d.total[denKey] >= QUARANTINE_REFERENCE_MIN_SAMPLE)
      .map(d => numOf(d.total) / d.total[denKey]);
    return shares.length >= 2 ? lowerQuartile(shares) : null;
  };
  const newShareRef = shareReference(d => d.newAccounts, 'ageKnown');
  const noAvatarRef = shareReference(d => d.noAvatar, 'avatarKnown');
  const youngRef = shareReference(youngCount, 'ageKnown');
  const volumeRef = dailyAll.length >= 2
    ? lowerQuartile(dailyAll.map(d => d.total.joins)) : null;
  const quarantinedDays = new Set();
  let quarantinedJoins = 0;
  for (const { day, total: d } of dailyAll) {
    const shareJump = (ref, num, den) => ref != null
      && den >= QUARANTINE_TRIGGER_MIN_SAMPLE
      && num / den > ref + QUARANTINE_SHARE_JUMP;
    const anomalous = shareJump(newShareRef, d.newAccounts, d.ageKnown)
      || shareJump(noAvatarRef, d.noAvatar, d.avatarKnown)
      || shareJump(youngRef, youngCount(d), d.ageKnown)
      || (volumeRef != null && d.joins > Math.max(
        QUARANTINE_VOLUME_MULTIPLE * volumeRef,
        volumeRef + QUARANTINE_VOLUME_SLACK));
    if (anomalous) {
      quarantinedDays.add(day);
      quarantinedJoins += d.joins;
    }
  }
  const buckets = allBuckets.filter(
    b => !quarantinedDays.has(dayFloor(b.startMs)));
  const retainedDaily = dailyAll
    .filter(d => !quarantinedDays.has(d.day))
    .map(d => d.total);
  const total = aggregateBuckets(buckets);
  const firstStartMs = buckets.length ? buckets[0].startMs : null;
  const spanMs = firstStartMs == null ? 0
    : Math.max(0, excludeFrom - firstStartMs);
  const distinctDays = retainedDaily.length;

  // Volume: hourly joins over the observed span, zero-filled, so
  // quiet hours count and one raid hour cannot lift "normal". The
  // median alone is 0 for any server whose joins cluster in daytime
  // hours, so the expected rate uses the 75th percentile hour.
  // Quarantined days contribute neither their raid hours nor
  // artificial zeros: those hours are skipped entirely.
  let medianHourlyJoins = null;
  let p75HourlyJoins = null;
  let meanHourlyJoins = null;
  if (buckets.length && spanMs > 0) {
    const byHour = new Map(buckets.map(b => [b.startMs, b.joins]));
    const hours = Math.min(
      Math.ceil(spanMs / HOUR_MS), valid.retentionDays * 24);
    const counts = [];
    for (let i = 0; i < hours; i++) {
      const hourStart = firstStartMs + i * HOUR_MS;
      if (quarantinedDays.has(dayFloor(hourStart))) continue;
      counts.push(byHour.get(hourStart) ?? 0);
    }
    if (counts.length) {
      medianHourlyJoins = median(counts);
      const sorted = [...counts].sort((a, b) => a - b);
      p75HourlyJoins = sorted[Math.min(
        sorted.length - 1, Math.floor(sorted.length * 0.75))];
      meanHourlyJoins = total.joins / counts.length;
    }
  }

  // Daily shares for the robust (median) estimate, retained days
  // only. The pooled fallback caps each day's weight so one huge
  // day cannot dominate a sparse server's share (a plain pooled
  // share is exactly what a single raid day would poison).
  const dailyTotals = retainedDaily.filter(d => d.joins >= 5);
  const useMedian = dailyTotals.length >= 3;
  const cappedPooledShare = (numOf, denOf) => {
    let num = 0;
    let den = 0;
    for (const d of retainedDaily) {
      const dayDen = denOf(d);
      if (dayDen <= 0) continue;
      const weight = Math.min(1, POOLED_DAY_WEIGHT_CAP / dayDen);
      num += numOf(d) * weight;
      den += dayDen * weight;
    }
    return den > 0 ? num / den : null;
  };
  const robustShare = (numKey, denKey) => {
    if (useMedian) {
      const shares = dailyTotals
        .map(d => shareOf(d[numKey], d[denKey])).filter(v => v != null);
      if (shares.length >= 3) return median(shares);
    }
    return cappedPooledShare(d => d[numKey], d => d[denKey]);
  };
  let ageDist = ageDistribution(total);
  ageDist[UNKNOWN_AGE_INDEX] = {
    ...ageDist[UNKNOWN_AGE_INDEX],
    share: cappedPooledShare(
      d => d.age[UNKNOWN_AGE_INDEX], d => d.joins)
  };
  if (!useMedian) {
    // Pooled age shares get the same per-day weight cap as the
    // other pooled shares; counts stay the retained totals.
    ageDist = ageDist.map((entry, i) => ({
      ...entry,
      share: i === UNKNOWN_AGE_INDEX
        ? cappedPooledShare(d => d.age[i], d => d.joins)
        : cappedPooledShare(d => d.age[i], d => d.ageKnown)
    }));
  }
  if (useMedian) {
    const medians = BASELINE_AGE_BUCKETS.map((bucket, i) => {
      if (i === UNKNOWN_AGE_INDEX) return ageDist[i].share;
      const shares = dailyTotals
        .map(d => shareOf(d.age[i], d.ageKnown)).filter(v => v != null);
      return shares.length >= 3 ? median(shares)
        : cappedPooledShare(d => d.age[i], d => d.ageKnown);
    });
    const knownSum = medians.slice(0, UNKNOWN_AGE_INDEX)
      .reduce((a, v) => a + (v ?? 0), 0);
    if (knownSum > 0) {
      ageDist = ageDist.map((entry, i) => ({
        ...entry,
        share: i === UNKNOWN_AGE_INDEX || medians[i] == null
          ? entry.share : medians[i] / knownSum
      }));
    }
  }

  return {
    guildId: valid.guildId,
    joins: total.joins,
    ageKnown: total.ageKnown,
    avatarKnown: total.avatarKnown,
    firstStartMs,
    spanMs,
    distinctDays,
    bucketCount: buckets.length,
    quarantinedDays: quarantinedDays.size,
    quarantinedJoins,
    medianHourlyJoins,
    p75HourlyJoins,
    meanHourlyJoins: meanHourlyJoins == null ? null : round3(meanHourlyJoins),
    newAccountShare: robustShare('newAccounts', 'ageKnown'),
    noAvatarShare: robustShare('noAvatar', 'avatarKnown'),
    ageDistribution: ageDist.map(e => ({
      ...e, share: e.share == null ? null : round3(e.share)
    })),
    shareMethod: useMedian ? 'median-of-days' : 'pooled'
  };
}

function currentAggregate(current, nowMs) {
  const total = emptyBucket(0);
  delete total.startMs;
  if (Array.isArray(current)) {
    for (const obs of current) {
      const traits = observationTraits(obs, nowMs);
      if (traits) addTraits(total, traits);
    }
    return total;
  }
  if (isPlainObject(current)) {
    const int = v => (Number.isInteger(v) && v >= 0
      ? Math.min(v, MAX_BUCKET_JOINS) : 0);
    total.joins = int(current.joins);
    total.ageKnown = Math.min(int(current.ageKnown), total.joins);
    total.newAccounts = Math.min(int(current.newAccounts), total.ageKnown);
    total.avatarKnown = Math.min(int(current.avatarKnown), total.joins);
    total.noAvatar = Math.min(int(current.noAvatar), total.avatarKnown);
    if (Array.isArray(current.age) && current.age.length === AGE_BUCKET_COUNT) {
      total.age = current.age.map(int);
    } else if (Array.isArray(current.ageCounts)
      && current.ageCounts.length === AGE_BUCKET_COUNT) {
      total.age = current.ageCounts.map(int);
    } else {
      // No distribution supplied: derive only what is known, the rest
      // is unknown — never invent an age profile.
      total.age[UNKNOWN_AGE_INDEX] = total.joins - total.ageKnown;
      if (total.newAccounts > 0) total.age[1] = total.newAccounts;
      const rest = total.ageKnown - total.newAccounts;
      if (rest > 0) total.age[UNKNOWN_AGE_INDEX - 1] += rest;
    }
  }
  return total;
}

/**
 * Assess the current window against this server's baseline.
 *
 * `current` is an array of join observations in the window, or a
 * pre-aggregated { joins, newAccounts, ageKnown, noAvatar,
 * avatarKnown, age? }. Returns the relative anomaly factor plus the
 * per-signal factors and bilingual reason codes. Call BEFORE
 * observeJoin for these joins (the overlapping hour bucket is also
 * excluded from the baseline as a second line of defence).
 *
 * Status: 'cold-start' (factor exactly 1) -> 'warming' (raise-only,
 * part-way) -> 'ready' (full factor, bounded [0.75, 3]).
 */
export function assessBaseline(state, current, {
  nowMs = Date.now(),
  windowMs = HOUR_MS,
  minReadyJoins = 100,
  minReadySpanMs = 7 * DAY_MS,
  minReadyDays = 4,
  minWarmingJoins = 30,
  minWarmingSpanMs = DAY_MS,
  locale = 'en'
} = {}) {
  const valid = assertState(state);
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const window = Number.isFinite(windowMs) && windowMs > 0
    ? Math.min(windowMs, 7 * DAY_MS) : HOUR_MS;
  const loc = resolveLocale(locale);
  const baseline = summarizeBaseline(valid, {
    nowMs: now, excludeFromMs: now - window
  });
  const cur = currentAggregate(current, now);
  const curNewShare = shareOf(cur.newAccounts, cur.ageKnown);
  const curNoAvatarShare = shareOf(cur.noAvatar, cur.avatarKnown);
  const curAgeDist = ageDistribution(cur);

  const ready = baseline.joins >= minReadyJoins
    && baseline.spanMs >= minReadySpanMs
    && baseline.distinctDays >= minReadyDays;
  const warming = !ready && baseline.joins >= minWarmingJoins
    && baseline.spanMs >= minWarmingSpanMs;
  const status = ready ? 'ready' : warming ? 'warming' : 'cold-start';
  const confidence = ready ? 1
    : warming ? 0.5
      : round3(clamp(baseline.joins / Math.max(1, minWarmingJoins), 0, 1) * 0.5);

  const reasons = [];
  const addReason = code => reasons.push(
    { code, label: baselineLabel(code, loc) });
  if (status === 'cold-start') addReason('cold-start');
  if (status === 'warming') addReason('warming-up');
  if (cur.joins === 0) addReason('no-current-joins');

  // Per-signal factors. Current shares are shrunk toward the baseline
  // (prior strength 10) so 2 joins cannot produce a wild share factor.
  const PRIOR = 10;
  const shrunkShare = (count, known, baseShare) => {
    if (known <= 0 || baseShare == null) return null;
    return (count + PRIOR * baseShare) / (known + PRIOR);
  };
  const shareFactor = delta => clamp(1 + 1.1 * delta, 0.85, 1.9);

  const expectedJoins = baseline.p75HourlyJoins == null ? null
    : baseline.p75HourlyJoins * (window / HOUR_MS);
  const volumeRatio = expectedJoins == null || cur.joins === 0 ? null
    : cur.joins / Math.max(expectedJoins, 1);
  // Small numbers are noise: 3 joins against an expected 1 is not a
  // volume anomaly. Scale the factor by the absolute excess (or, for
  // a quiet window, by how much volume was expected at all).
  const volumeExcess = expectedJoins == null ? null
    : cur.joins - expectedJoins;
  const volumeScale = volumeRatio == null ? 0
    : volumeRatio >= 1
      ? clamp(Math.max(0, volumeExcess) / 10, 0, 1)
      : clamp(expectedJoins / 10, 0, 1);
  const volumeFactor = volumeRatio == null ? 1
    : clamp(1 + 0.35 * Math.log2(Math.max(volumeRatio, 1 / 64))
      * volumeScale, 0.8, 2.2);

  const effNewShare = shrunkShare(
    cur.newAccounts, cur.ageKnown, baseline.newAccountShare);
  const newDelta = effNewShare == null || baseline.newAccountShare == null
    ? null : effNewShare - baseline.newAccountShare;
  const newFactor = newDelta == null ? 1 : shareFactor(newDelta);

  const effNoAvatarShare = shrunkShare(
    cur.noAvatar, cur.avatarKnown, baseline.noAvatarShare);
  const noAvatarDelta = effNoAvatarShare == null
    || baseline.noAvatarShare == null
    ? null : effNoAvatarShare - baseline.noAvatarShare;
  const noAvatarFactor = noAvatarDelta == null ? 1 : shareFactor(noAvatarDelta);

  // Age shift: excess share in the under-30d buckets vs baseline.
  const youngShare = dist => dist.slice(0, 3)
    .reduce((a, e) => a + (e.share ?? 0), 0);
  const baseYoung = baseline.ageKnown > 0
    ? youngShare(baseline.ageDistribution) : null;
  const curYoungRaw = cur.ageKnown > 0 ? youngShare(curAgeDist) : null;
  const curYoung = curYoungRaw == null || baseYoung == null ? null
    : (curYoungRaw * cur.ageKnown + PRIOR * baseYoung) / (cur.ageKnown + PRIOR);
  const youngDelta = curYoung == null || baseYoung == null
    ? null : curYoung - baseYoung;
  const ageFactor = youngDelta == null ? 1
    : clamp(1 + 0.8 * Math.max(0, youngDelta), 1, 1.6);

  if (cur.joins > 0 && status !== 'cold-start') {
    if (volumeRatio != null && volumeRatio >= 2 && volumeExcess >= 5) addReason('volume-above-baseline');
    else if (volumeRatio != null && volumeRatio <= 0.5 && expectedJoins >= 5) addReason('volume-below-baseline');
    if (newDelta != null && newDelta >= 0.15) addReason('new-share-above-baseline');
    else if (newDelta != null && newDelta <= -0.15) addReason('new-share-below-baseline');
    if (noAvatarDelta != null && noAvatarDelta >= 0.15) addReason('no-avatar-above-baseline');
    if (youngDelta != null && youngDelta >= 0.15) addReason('age-shift-younger');
    if (reasons.every(r => r.code === 'warming-up')) addReason('within-baseline');
  }
  // Transparency, last so it never crowds out the current-window
  // reasons: the admin should know part of history was set aside.
  if (baseline.quarantinedDays > 0) addReason('anomalous-days-quarantined');

  const rawFactor = volumeFactor * newFactor * noAvatarFactor * ageFactor;
  let anomalyFactor;
  let adjustment;
  if (status === 'cold-start' || cur.joins === 0) {
    anomalyFactor = 1;
    adjustment = 'none';
  } else if (status === 'warming') {
    // Raise-only, part-way: thin history never lowers suspicion.
    anomalyFactor = rawFactor <= 1 ? 1
      : clamp(1 + (rawFactor - 1) * confidence, 1, 1.5);
    adjustment = anomalyFactor > 1 ? 'raise-only' : 'none';
  } else {
    anomalyFactor = clamp(rawFactor, 0.75, 3);
    adjustment = anomalyFactor > 1.001 ? 'raise'
      : anomalyFactor < 0.999 ? 'lower' : 'none';
  }

  return {
    guildId: valid.guildId,
    status,
    confidence,
    adjustment,
    anomalyFactor: round3(anomalyFactor),
    windowMs: window,
    baseline,
    current: {
      joins: cur.joins,
      newAccountShare: curNewShare == null ? null : round3(curNewShare),
      noAvatarShare: curNoAvatarShare == null ? null : round3(curNoAvatarShare),
      ageDistribution: curAgeDist.map(e => ({
        ...e, share: e.share == null ? null : round3(e.share)
      }))
    },
    factors: {
      joinVolume: {
        factor: round3(volumeFactor),
        expectedJoins: expectedJoins == null ? null : round3(expectedJoins),
        ratio: volumeRatio == null ? null : round3(volumeRatio)
      },
      newAccountShare: {
        factor: round3(newFactor),
        delta: newDelta == null ? null : round3(newDelta)
      },
      noAvatarShare: {
        factor: round3(noAvatarFactor),
        delta: noAvatarDelta == null ? null : round3(noAvatarDelta)
      },
      ageDistribution: {
        factor: round3(ageFactor),
        youngDelta: youngDelta == null ? null : round3(youngDelta)
      }
    },
    reasons
  };
}
