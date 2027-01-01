// VERANTH Discord bot — activity (event) mode roster matching
// (written by Muse).
//
// A class, orientation or fan event legitimately produces the exact
// shape of a raid: many joins, in a short window, often new accounts.
// Activity mode lets an admin declare the event up front — a time
// window, the expected join source(s), and a roster (seat numbers,
// invite codes, account ids or names) — so joins that match the
// declaration dampen the *batch* component of suspicion.
//
// Real Discord join reality (written by Muse, red-team fix): a
// GUILD_MEMBER_ADD event carries account id + username/global name
// only — NO seat number and NO invite code. So:
//  - 'account' roster entries match the account id (real path).
//  - 'name'/'roster' entries match a presented name (username, and
//    global/display/nick when the caller supplies them).
//  - 'seat' entries match a seat token in a presented name (the
//    whole name or one alphanumeric token / adjacent token pair,
//    seat-normalized: username "a_01" or "class-a01" matches seat
//    "A-01"). Admins must tell students to put their seat in their
//    username/display name; a seat nobody presents cannot match.
//  - Invite/source gates are REFUSED at declaration time unless the
//    caller explicitly passes joinProvidesSource: true (a caller
//    whose join events really carry the source). Declaring an
//    invite gate for Discord joins would claim a check that can
//    never pass and would silently block even roster matches.
//    Legacy persisted source windows still load; a join presenting
//    no source gets reason 'source-not-presented' and normal
//    judgement, never dampening on an unverified source.
//
// Boundaries (deliberate):
//  - Matching NEVER allows an account. A matched join still gets its
//    normal individual judgement; only the batch/cohort factor is
//    dampened, and the dampening is floored (default 0.65, hard floor
//    0.6) so even a fully matched batch keeps some batch signal. An
//    unmatched join is judged exactly as if activity mode did not
//    exist — the batch is never waved through as a whole.
//  - Roster plaintext is never stored. Entries are HMAC-SHA256
//    hashed at declaration time; state carries hashes only, so the
//    serialized window is not a class list. Honest limit: seat
//    numbers are low-entropy, so someone holding the state file can
//    brute-force short entries against the stored salt. Operators
//    who need stronger protection pass a `rosterKey` that is used
//    for the HMAC and never serialized; matching then requires the
//    same key and fails closed (no dampening) without it.
//  - Expected sources (invite codes) are hashed the same way; an
//    invite code is a semi-secret and does not belong in state.
//  - Pure functions over a JSON-serializable state, like
//    bot/baseline.js. No I/O; the caller persists state if it wants.
//  - Reuse is visible: in a batch, the first join matching a roster
//    entry gets the dampening, repeats of the same entry do not
//    (one seat, five accounts is not five students).
import { createHmac, randomBytes } from 'node:crypto';
import { resolveLocale, t } from './i18n.js';

export const ACTIVITY_VERSION = 1;
export const ACTIVITY_ENTRY_KINDS = Object.freeze(
  ['seat', 'invite', 'account', 'name', 'roster']);
export const ACTIVITY_MAX_ROSTER = 10000;
export const ACTIVITY_MAX_SOURCES = 100;
export const ACTIVITY_MAX_WINDOW_MS = 31 * 86400000;
export const ACTIVITY_MIN_BATCH_FACTOR = 0.6;
export const ACTIVITY_DEFAULT_BATCH_FACTOR = 0.65;
const SNOWFLAKE_RE = /^[1-9]\d{16,19}$/;
const HASH_RE = /^h:[0-9a-f]{64}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

const LABELS = Object.freeze({
  'in-window': ['Inside the declared activity window.', '在宣告的活動時間窗內。'],
  'outside-window': ['Outside the declared activity window; judged normally.',
    '不在宣告的活動時間窗內，照常判斷。'],
  'roster-matched': ['Matches the declared roster (hash compared, list not stored).',
    '符合宣告名單（雜湊比對，不存明文名單）。'],
  'roster-not-matched': ['Not on the declared roster; judged normally.',
    '不在宣告名單上，照常判斷。'],
  'source-matched': ['Joined through an expected source.',
    '經由預期的來源加入。'],
  'source-not-matched': ['Did not join through an expected source; judged normally.',
    '不是經由預期來源加入，照常判斷。'],
  'source-not-presented': ['This join carries no invite/source information (Discord join events do not include it), so the declared source cannot be verified; judged normally.',
    '這次加入沒有邀請／來源資訊（Discord 加入事件不包含），無法驗證宣告的來源，照常判斷。'],
  'seat-presented-name': ['Seat matched from the presented username/display name.',
    '座號由呈現的使用者名稱／顯示名稱比對符合。'],
  'batch-dampened': ['Batch suspicion dampened for this join; individual judgement unchanged, not an automatic allow.',
    '此加入的批次警戒降低；個人判斷不變，不是自動放行。'],
  'normal-judgement': ['Normal judgement applies.', '照常判斷。'],
  'guild-mismatch': ['Activity window belongs to a different server; judged normally.',
    '活動時間窗屬於另一個伺服器，照常判斷。'],
  'key-required': ['This roster was hashed with an operator key that was not supplied; no dampening.',
    '這份名單用了營運者金鑰雜湊，未提供金鑰，不降低警戒。'],
  'roster-entry-reused': ['This roster entry was already used by an earlier join; no dampening for the repeat. If this is the real roster member, an earlier join may have claimed their seat/name — an admin can reset used roster entries (/veranth activity-clear roster-only) or redeclare with account ids.',
    '這個名單項目已被先前的加入使用，重複者不降低警戒。如果這位才是名單本人，可能是先前的加入冒用了他的座號／名字——管理員可重置已用名單（/veranth activity-clear roster-only），或改用帳號 ID 重新宣告。'],
  'seat-name-claim-warning': ['Matched by seat/name claim, not by account id: anyone can present a seat number or name, so this match is weaker than an account-id roster. Prefer account-id rosters when possible.',
    '以座號／名字主張比對，不是帳號 ID：任何人都能呈現座號或名字，所以這種符合比帳號 ID 名單弱。可能的話請優先用帳號 ID 名單。'],
  'roster-entry-contested': ['This roster entry was first claimed by a suspicious-looking join, so this repeat match is allowed with a warning instead of permanently denying the real roster member. Admins: check both joins.',
    '這個名單項目先被一個看起來可疑的加入冒用，所以這次重複符合以警告方式允許，不永久拒絕名單本人。管理員請檢查這兩次加入。'],
  seat: ['Seat number', '座號'],
  invite: ['Invite code', '邀請碼'],
  account: ['Account id', '帳號 ID'],
  name: ['Name', '名字'],
  roster: ['Roster entry', '名單項目']
});

/** Bilingual label for an activity-mode reason / entry-kind code. */
export function activityLabel(code, locale = 'en') {
  const pair = LABELS[code];
  if (!pair) return String(code ?? '');
  return t(resolveLocale(locale), pair[0], pair[1]);
}

const isPlainObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round3 = v => Math.round(v * 1000) / 1000;

/**
 * Normalize one roster/source value by kind, so harmless spelling
 * differences still match and meaningful ones do not:
 *  - seat: case/separator-insensitive ("A-12" == "a 12")
 *  - invite: exact (Discord invite codes are case-sensitive)
 *  - account: exact snowflake digits
 *  - name/roster: NFC, trimmed, inner whitespace collapsed, lowercased
 * Returns '' for an unusable value.
 */
export function normalizeActivityEntry(kind, value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const text = String(value).slice(0, 256);
  switch (kind) {
    case 'seat':
      return text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 32);
    case 'invite':
      return text.trim().slice(0, 64);
    case 'account': {
      const digits = text.trim();
      return SNOWFLAKE_RE.test(digits) ? digits : '';
    }
    case 'name':
    case 'roster':
      return text.normalize('NFC').trim().replace(/\s+/g, ' ')
        .toLowerCase().slice(0, 128);
    default:
      return '';
  }
}

/**
 * Hash one roster/source entry. `salt` is stored in state (it stops
 * cross-event correlation and precomputed tables); `rosterKey`, when
 * supplied, is the HMAC key instead and is never stored. Returns
 * null for an unusable value.
 */
export function hashActivityEntry(kind, value, { salt = '', rosterKey = null } = {}) {
  if (!ACTIVITY_ENTRY_KINDS.includes(kind)) return null;
  const normalized = normalizeActivityEntry(kind, value);
  if (!normalized) return null;
  const key = typeof rosterKey === 'string' && rosterKey.length > 0
    ? rosterKey : String(salt ?? '');
  if (!key) return null;
  const digest = createHmac('sha256', key)
    .update(`${kind}:${normalized}`, 'utf8').digest('hex');
  return `h:${digest}`;
}

function entryList(entries, defaultKind) {
  // Accepts ['A-01', ...] (defaultKind) or [{ kind, value }, ...].
  const out = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (isPlainObject(entry)) {
      out.push({ kind: entry.kind ?? defaultKind, value: entry.value });
    } else {
      out.push({ kind: defaultKind, value: entry });
    }
  }
  return out;
}

function hashEntries(entries, defaultKind, salt, rosterKey, cap, what, loc) {
  const list = entryList(entries, defaultKind);
  if (list.length > cap) {
    throw new Error(t(loc,
      `Too many ${what} entries (limit ${cap}); nothing was declared.`,
      `${what}項目太多（上限 ${cap}），沒有宣告任何活動。`));
  }
  const hashes = new Set();
  for (const { kind, value } of list) {
    const hash = hashActivityEntry(kind, value, { salt, rosterKey });
    if (!hash) {
      throw new Error(t(loc,
        `One ${what} entry is unusable (bad kind or empty value); nothing was declared. Fix the list and declare again.`,
        `有一筆${what}項目無法使用（種類錯誤或內容空白），沒有宣告任何活動。請修正名單後重新宣告。`));
    }
    hashes.add(hash);
  }
  return [...hashes].sort();
}

const STATE_FIELDS = new Set([
  'version', 'id', 'guildId', 'startsAtMs', 'endsAtMs', 'salt',
  'keyed', 'rosterKind', 'rosterHashes', 'sourceHashes', 'batchFactor'
]);

function validateState(raw) {
  if (!isPlainObject(raw) || raw.version !== ACTIVITY_VERSION) return null;
  for (const key of Object.keys(raw)) if (!STATE_FIELDS.has(key)) return null;
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) return null;
  if (typeof raw.guildId !== 'string' || !SNOWFLAKE_RE.test(raw.guildId)) return null;
  if (!Number.isFinite(raw.startsAtMs) || !Number.isFinite(raw.endsAtMs)
    || raw.endsAtMs <= raw.startsAtMs
    || raw.endsAtMs - raw.startsAtMs > ACTIVITY_MAX_WINDOW_MS) return null;
  if (typeof raw.salt !== 'string' || !/^[0-9a-f]{32,128}$/.test(raw.salt)) return null;
  if (typeof raw.keyed !== 'boolean') return null;
  if (!ACTIVITY_ENTRY_KINDS.includes(raw.rosterKind)) return null;
  if (!Array.isArray(raw.rosterHashes)
    || raw.rosterHashes.length > ACTIVITY_MAX_ROSTER) return null;
  if (!Array.isArray(raw.sourceHashes)
    || raw.sourceHashes.length > ACTIVITY_MAX_SOURCES) return null;
  for (const h of [...raw.rosterHashes, ...raw.sourceHashes]) {
    if (typeof h !== 'string' || !HASH_RE.test(h)) return null;
  }
  if (new Set(raw.rosterHashes).size !== raw.rosterHashes.length) return null;
  if (new Set(raw.sourceHashes).size !== raw.sourceHashes.length) return null;
  if (!Number.isFinite(raw.batchFactor)
    || raw.batchFactor < ACTIVITY_MIN_BATCH_FACTOR || raw.batchFactor > 1) {
    return null;
  }
  return {
    version: ACTIVITY_VERSION,
    id: raw.id,
    guildId: raw.guildId,
    startsAtMs: raw.startsAtMs,
    endsAtMs: raw.endsAtMs,
    salt: raw.salt,
    keyed: raw.keyed,
    rosterKind: raw.rosterKind,
    rosterHashes: [...raw.rosterHashes].sort(),
    sourceHashes: [...raw.sourceHashes].sort(),
    batchFactor: raw.batchFactor
  };
}

// Validation/Set caches (written by Muse, red-team route 1):
// matchActivityJoin runs per join per declared window, and
// validateState copies + sorts every roster hash — with a
// 10,000-entry roster that was an O(n log n) sort on EVERY join.
// States are immutable by convention (every function here returns
// a new state), so cache the validated snapshot by object identity
// in a WeakMap: repeat matches are O(1) to validate and O(1) per
// hash via a Set. Mutating a state object after first use does
// not change the snapshot already taken (fail-safe: the cached
// copy, not the mutated original, is what matching sees).
const validatedCache = new WeakMap(); // state object -> valid copy
const hashSetCache = new WeakMap(); // valid copy -> {roster, source}

function assertState(state, locale = 'en') {
  if (state && typeof state === 'object') {
    const cached = validatedCache.get(state);
    if (cached) return cached;
  }
  const valid = validateState(state);
  if (valid && state && typeof state === 'object') {
    validatedCache.set(state, valid);
    validatedCache.set(valid, valid);
  }
  if (!valid) {
    throw new Error(t(resolveLocale(locale),
      'Invalid activity window state; refusing to use it.',
      '活動時間窗狀態不正確，拒絕使用。'));
  }
  return valid;
}

/**
 * Declare one activity window. Roster/source plaintext is hashed
 * here and never stored. At least one of roster / expectedSources
 * must be non-empty — a bare time window would dampen every join in
 * it, which is exactly the whole-batch wave-through this module
 * refuses to provide. `batchFactor` (matched-join batch dampening)
 * is clamped to [0.6, 1]; source-only matching dampens less.
 */
export function createActivityWindow({
  id = null, guildId, startsAtMs, endsAtMs,
  roster = [], rosterKind = 'roster',
  expectedSources = [], sourceKind = 'invite',
  batchFactor = ACTIVITY_DEFAULT_BATCH_FACTOR,
  salt = null, rosterKey = null, locale = 'en',
  // Only a caller whose join events really carry the invite/source
  // may declare a source gate (written by Muse). Discord
  // GUILD_MEMBER_ADD does not, so the bot path never sets this.
  joinProvidesSource = false
} = {}) {
  const loc = resolveLocale(locale);
  if (typeof guildId !== 'string' || !SNOWFLAKE_RE.test(guildId)) {
    throw new Error(t(loc, 'An activity window needs a valid guild id.',
      '活動時間窗需要正確的伺服器 ID。'));
  }
  if (!Number.isFinite(startsAtMs) || !Number.isFinite(endsAtMs)
    || endsAtMs <= startsAtMs
    || endsAtMs - startsAtMs > ACTIVITY_MAX_WINDOW_MS) {
    throw new Error(t(loc,
      'The activity window must end after it starts and last at most 31 days.',
      '活動時間窗結束必須晚於開始，且最多 31 天。'));
  }
  if (!ACTIVITY_ENTRY_KINDS.includes(rosterKind)
    || !ACTIVITY_ENTRY_KINDS.includes(sourceKind)) {
    throw new Error(t(loc,
      `Entry kind must be one of ${ACTIVITY_ENTRY_KINDS.join(', ')}.`,
      `項目種類只能是 ${ACTIVITY_ENTRY_KINDS.join('、')} 其中之一。`));
  }
  const windowId = id == null
    ? `act-${randomBytes(6).toString('hex')}` : String(id);
  if (!ID_RE.test(windowId)) {
    throw new Error(t(loc,
      'Activity id must be 1-64 letters, digits, dashes or underscores.',
      '活動 ID 只能是 1–64 個英數字、連字號或底線。'));
  }
  if (joinProvidesSource !== true) {
    const sourceDeclared = (Array.isArray(expectedSources)
      && expectedSources.length > 0)
      || entryList(roster, rosterKind)
        .some(entry => entry.kind === 'invite');
    if (sourceDeclared) {
      throw new Error(t(loc,
        'Not declared: Discord join events do not say which invite was used, so an invite/source gate could never match. Declare a roster instead: account ids, usernames, or seat numbers students put in their username/display name.',
        '沒有宣告：Discord 加入事件不會說用了哪個邀請碼，邀請／來源門檻永遠不會符合。請改宣告名單：帳號 ID、使用者名稱，或學生放在使用者名稱／顯示名稱裡的座號。'));
    }
  }
  const useSalt = typeof salt === 'string' && /^[0-9a-f]{32,128}$/.test(salt)
    ? salt : randomBytes(16).toString('hex');
  const keyed = typeof rosterKey === 'string' && rosterKey.length > 0;
  const rosterHashes = hashEntries(
    roster, rosterKind, useSalt, rosterKey, ACTIVITY_MAX_ROSTER,
    loc === 'zh-TW' ? '名單' : 'roster', loc);
  const sourceHashes = hashEntries(
    expectedSources, sourceKind, useSalt, rosterKey,
    ACTIVITY_MAX_SOURCES, loc === 'zh-TW' ? '來源' : 'source', loc);
  if (rosterHashes.length === 0 && sourceHashes.length === 0) {
    throw new Error(t(loc,
      'Declare a roster and/or expected sources: a bare time window would dampen every join in it, so it is refused.',
      '請宣告名單和／或預期來源：只有時間窗會降低所有加入者的警戒，因此拒絕宣告。'));
  }
  const factor = Number.isFinite(batchFactor)
    ? clamp(batchFactor, ACTIVITY_MIN_BATCH_FACTOR, 1)
    : ACTIVITY_DEFAULT_BATCH_FACTOR;
  return {
    version: ACTIVITY_VERSION,
    id: windowId,
    guildId,
    startsAtMs,
    endsAtMs,
    salt: useSalt,
    keyed,
    rosterKind,
    rosterHashes,
    sourceHashes,
    batchFactor: factor
  };
}

/**
 * Add roster entries to a declared window (pure: returns a new
 * state). Plaintext is hashed and discarded, same as declaration.
 * A keyed window requires the same rosterKey here.
 */
export function addRosterEntries(state, entries, {
  rosterKind = null, rosterKey = null, locale = 'en',
  joinProvidesSource = false
} = {}) {
  const valid = assertState(state, locale);
  const loc = resolveLocale(locale);
  if (valid.keyed && !(typeof rosterKey === 'string' && rosterKey.length > 0)) {
    throw new Error(t(loc,
      'This roster was hashed with an operator key; supply the same key to add entries.',
      '這份名單用了營運者金鑰雜湊；新增項目需要提供同一把金鑰。'));
  }
  if (joinProvidesSource !== true
    && entryList(entries, rosterKind ?? valid.rosterKind)
      .some(entry => entry.kind === 'invite')) {
    throw new Error(t(loc,
      'Not added: Discord join events do not say which invite was used, so invite entries could never match. Add account ids, usernames, or seat numbers instead.',
      '沒有新增：Discord 加入事件不會說用了哪個邀請碼，邀請項目永遠不會符合。請改加帳號 ID、使用者名稱或座號。'));
  }
  const added = hashEntries(
    entries, rosterKind ?? valid.rosterKind, valid.salt, rosterKey,
    ACTIVITY_MAX_ROSTER, loc === 'zh-TW' ? '名單' : 'roster', loc);
  const merged = [...new Set([...valid.rosterHashes, ...added])].sort();
  if (merged.length > ACTIVITY_MAX_ROSTER) {
    throw new Error(t(loc,
      `Too many roster entries (limit ${ACTIVITY_MAX_ROSTER}); nothing was added.`,
      `名單項目太多（上限 ${ACTIVITY_MAX_ROSTER}），沒有新增任何項目。`));
  }
  return { ...valid, rosterHashes: merged };
}

/** JSON-safe deep copy of an activity window (hashes only). */
export function serializeActivityWindow(state) {
  const valid = assertState(state);
  // Deep copy: assertState may return the cached snapshot, and a
  // caller mutating the serialized form must not corrupt it.
  return {
    ...valid,
    rosterHashes: [...valid.rosterHashes],
    sourceHashes: [...valid.sourceHashes]
  };
}

/** Parse a serialized activity window; throws on anything malformed. */
export function parseActivityWindow(raw, locale = 'en') {
  let parsed = raw;
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw); } catch { parsed = null; }
  }
  const valid = validateState(parsed);
  if (!valid) {
    throw new Error(t(resolveLocale(locale),
      'The activity window state is corrupted or in an unexpected shape; it was refused, not repaired.',
      '活動時間窗狀態損壞或格式不正確，已拒絕使用，不會自行修復。'));
  }
  return valid;
}

function hashSetsOf(valid) {
  let sets = hashSetCache.get(valid);
  if (!sets) {
    sets = {
      roster: new Set(valid.rosterHashes),
      source: new Set(valid.sourceHashes)
    };
    hashSetCache.set(valid, sets);
  }
  return sets;
}

/**
 * Seat candidates presented by a name (written by Muse): Discord
 * joins carry no seat field, so a seat roster matches the seat a
 * student presents in their username/display name — the whole name
 * seat-normalized ("a_01" -> A01), each alphanumeric token
 * ("class-a01" -> A01), or an adjacent token pair ("a-01" -> A01).
 * Bounded and deduplicated; a seat is a roster claim, not a secret,
 * and dampening stays floored + single-use per entry.
 */
export function seatCandidatesFromName(name) {
  if (typeof name !== 'string' && typeof name !== 'number') return [];
  const text = String(name).slice(0, 256);
  const tokens = text.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)
    .slice(0, 16);
  const out = new Set();
  const whole = normalizeActivityEntry('seat', text);
  if (whole) out.add(whole);
  for (let i = 0; i < tokens.length; i++) {
    out.add(tokens[i].slice(0, 32));
    if (i + 1 < tokens.length) {
      out.add((tokens[i] + tokens[i + 1]).slice(0, 32));
    }
  }
  return [...out].filter(Boolean);
}

/**
 * Match one join against a declared window.
 * join: { guildId, joinedAtMs?, seat?, inviteCode?, source?,
 *         accountId?/id?, name?, username?, globalName?,
 *         displayName?, nick?, names?, rosterValue?, rosterKind? }
 * Real Discord joins supply accountId + presented names only (see
 * header): seat matches a presented-name seat token, and a source
 * gate with no presented source never dampens.
 * Every configured gate must pass: inside the window, expected
 * source (when declared), roster entry (when declared). A match
 * dampens only the batch factor; `disposition` is always
 * 'normal-judgement' — this module never allows anyone.
 */
export function matchActivityJoin(state, join, {
  nowMs = Date.now(), rosterKey = null, locale = 'en',
  // Optional roster entry kinds actually present in this window
  // (written by Muse): when the caller knows the declaration used
  // a single kind, candidates of other kinds are never hashed —
  // a seat-only roster otherwise paid ~30 HMACs per presented
  // name per join for name/roster/account candidates that cannot
  // match. Null/omitted = every kind (loaded state, mixed roster).
  candidateKinds = null
} = {}) {
  const valid = assertState(state, locale);
  const loc = resolveLocale(locale);
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const j = isPlainObject(join) ? join : {};
  const joinedAtMs = Number.isFinite(j.joinedAtMs) ? j.joinedAtMs : now;
  const reasons = [];
  const addReason = code => reasons.push(
    { code, label: activityLabel(code, loc) });
  const base = {
    activityId: valid.id,
    guildId: valid.guildId,
    matched: false,
    inWindow: joinedAtMs >= valid.startsAtMs && joinedAtMs <= valid.endsAtMs,
    sourceMatched: valid.sourceHashes.length ? false : null,
    rosterMatched: valid.rosterHashes.length ? false : null,
    matchedBy: [],
    matchedRosterHash: null,
    effect: 'none',
    batchFactor: 1,
    disposition: 'normal-judgement',
    // Alert-visible warnings (audit 2027-01-01): seat/name
    // matches are claims anyone can present, not identity.
    warnings: [],
    rosterReused: false,
    rosterContested: false
  };
  const finish = () => ({ ...base, reasons });

  const joinGuild = j.guildId ?? j.guild_id;
  if (joinGuild != null && String(joinGuild) !== valid.guildId) {
    addReason('guild-mismatch');
    addReason('normal-judgement');
    return finish();
  }
  if (!base.inWindow) {
    addReason('outside-window');
    addReason('normal-judgement');
    return finish();
  }
  addReason('in-window');
  if (valid.keyed && !(typeof rosterKey === 'string' && rosterKey.length > 0)) {
    addReason('key-required');
    addReason('normal-judgement');
    return finish();
  }

  if (valid.sourceHashes.length) {
    const presentedSource = [j.inviteCode, j.invite, j.source]
      .find(v => (typeof v === 'string' && v.trim().length > 0)
        || typeof v === 'number');
    if (presentedSource === undefined) {
      // Discord join events carry no invite/source: unverifiable is
      // not matched, and the reason says so instead of pretending
      // the join used a wrong invite.
      base.sourceMatched = false;
      addReason('source-not-presented');
    } else {
      const candidates = [
        ['invite', j.inviteCode ?? j.invite],
        ['invite', j.source],
        ['roster', j.source]
      ];
      const sourceSet = hashSetsOf(valid).source;
      base.sourceMatched = candidates.some(([kind, value]) => {
        if (value == null) return false;
        const hash = hashActivityEntry(
          kind, value, { salt: valid.salt, rosterKey });
        return hash !== null && sourceSet.has(hash);
      });
      addReason(base.sourceMatched ? 'source-matched' : 'source-not-matched');
      if (base.sourceMatched) base.matchedBy.push('source');
    }
  }

  if (valid.rosterHashes.length) {
    // Every name the join actually presents (written by Muse):
    // username is what the real Discord path supplies today;
    // global/display/nick/names are honoured when a caller has them.
    const presentedNames = [
      j.name, j.username, j.globalName, j.global_name,
      j.displayName, j.nick, j.user?.username, j.user?.global_name,
      ...(Array.isArray(j.names) ? j.names.slice(0, 8) : [])
    ].filter(v => typeof v === 'string' && v.trim().length > 0);
    const uniqueNames = [...new Set(presentedNames)].slice(0, 8);
    const kinds = candidateKinds == null ? null
      : new Set(candidateKinds);
    const kindWanted = kind => kinds === null || kinds.has(kind);
    const candidates = [];
    const seenCandidate = new Set();
    const addCandidate = (kind, value, viaName) => {
      if (value == null || !kindWanted(kind)) return;
      const key = `${kind}\u0000${String(value)}`;
      if (seenCandidate.has(key)) return;
      seenCandidate.add(key);
      candidates.push([kind, value, viaName]);
    };
    addCandidate('seat', j.seat, false);
    addCandidate('invite', j.inviteCode ?? j.invite, false);
    addCandidate('account', j.accountId ?? j.id ?? j.user?.id, false);
    addCandidate(j.rosterKind ?? valid.rosterKind, j.rosterValue, false);
    for (const name of uniqueNames) {
      addCandidate('name', name, false);
      addCandidate('roster', name, false);
      // Seat roster via presented name: the only seat path a real
      // Discord join can take (see header).
      if (kindWanted('seat')) {
        for (const seat of seatCandidatesFromName(name)) {
          addCandidate('seat', seat, true);
        }
      }
    }
    const rosterSet = hashSetsOf(valid).roster;
    for (const [kind, value, viaName] of candidates) {
      const hash = hashActivityEntry(
        kind, value, { salt: valid.salt, rosterKey });
      if (hash && rosterSet.has(hash)) {
        base.rosterMatched = true;
        base.matchedRosterHash = hash;
        base.matchedBy.push(`roster:${kind}`);
        if (viaName) {
          base.matchedBy.push('seat-presented-name');
          addReason('seat-presented-name');
        }
        break;
      }
    }
    addReason(base.rosterMatched ? 'roster-matched' : 'roster-not-matched');
  }

  const gatesPass = base.sourceMatched !== false
    && base.rosterMatched !== false
    && (base.sourceMatched === true || base.rosterMatched === true);
  if (!gatesPass) {
    addReason('normal-judgement');
    return finish();
  }
  base.matched = true;
  base.effect = 'dampen-batch';
  if (base.matchedBy.some(m => m === 'roster:seat'
    || m === 'roster:name' || m === 'roster:roster'
    || m === 'seat-presented-name')) {
    base.warnings.push('seat-name-claim');
    addReason('seat-name-claim-warning');
  }
  // Roster+source is the strongest declaration; source-only (an
  // invite can leak) dampens less. Floored either way.
  base.batchFactor = base.rosterMatched === true
    ? valid.batchFactor
    : round3(clamp((valid.batchFactor + 1) / 2, ACTIVITY_MIN_BATCH_FACTOR, 1));
  addReason('batch-dampened');
  return finish();
}

/**
 * Assess a whole batch of joins against a declared window. The
 * batch factor is proportional to the matched share — unmatched
 * joins keep factor 1 and normal judgement, so a raid hiding inside
 * a real event does not inherit the event's dampening. Repeat use
 * of one roster entry loses dampening after the first join.
 * `disposition` is always 'normal-judgement' for every join.
 */
export const ACTIVITY_MAX_BATCH_JOINS = 1000;
export function assessActivityBatch(state, joins, {
  nowMs = Date.now(), rosterKey = null, locale = 'en'
} = {}) {
  const valid = assertState(state, locale);
  const loc = resolveLocale(locale);
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  // Join cap (audit 2027-01-01): 100k joins must not buy 100k
  // HMAC candidate sets. Excess joins are reported truncated,
  // never silently assessed.
  const input = Array.isArray(joins) ? joins : [];
  const truncated = Math.max(0, input.length - ACTIVITY_MAX_BATCH_JOINS);
  const list = input.slice(0, ACTIVITY_MAX_BATCH_JOINS)
    .map((join, index) => ({ join, index }))
    .sort((a, b) => {
      const at = Number.isFinite(a.join?.joinedAtMs) ? a.join.joinedAtMs : now;
      const bt = Number.isFinite(b.join?.joinedAtMs) ? b.join.joinedAtMs : now;
      return at - bt || a.index - b.index;
    });
  const usedRosterHashes = new Map(); // hash -> {count, suspicious}
  const results = new Array(list.length);
  let matched = 0;
  let reused = 0;
  let contested = 0;
  let factorSum = 0;
  for (const { join, index } of list) {
    const result = matchActivityJoin(
      valid, join, { nowMs: now, rosterKey, locale: loc });
    if (result.matched && result.matchedRosterHash) {
      const prior = usedRosterHashes.get(result.matchedRosterHash);
      if (prior && prior.suspicious && prior.count === 1) {
        // Seat stealing (audit 2027-01-01): a suspicious first
        // claim must not permanently deny the real member. The
        // second match is allowed WITH a warning; a third is not.
        prior.count += 1;
        contested += 1;
        result.rosterContested = true;
        result.warnings = [...(result.warnings ?? []),
          'roster-entry-contested'];
        result.reasons.push(
          { code: 'roster-entry-contested', label: activityLabel('roster-entry-contested', loc) });
      } else if (prior) {
        reused += 1;
        result.matched = false;
        result.effect = 'none';
        result.batchFactor = 1;
        result.rosterReused = true;
        result.warnings = [...(result.warnings ?? []),
          'roster-entry-reused'];
        result.reasons = result.reasons
          .filter(r => r.code !== 'batch-dampened');
        result.reasons.push(
          { code: 'roster-entry-reused', label: activityLabel('roster-entry-reused', loc) },
          { code: 'normal-judgement', label: activityLabel('normal-judgement', loc) });
      } else {
        usedRosterHashes.set(result.matchedRosterHash, {
          count: 1, suspicious: join?.suspicious === true
        });
      }
    }
    if (result.matched) matched += 1;
    factorSum += result.batchFactor;
    results[index] = result;
  }
  const total = list.length;
  return {
    activityId: valid.id,
    guildId: valid.guildId,
    total,
    matched,
    unmatched: total - matched,
    reusedRosterEntries: reused,
    contestedRosterEntries: contested,
    inputTotal: input.length,
    truncated,
    matchedShare: total ? round3(matched / total) : 0,
    // Share-weighted: all matched -> the floored factor, none -> 1,
    // half matched -> halfway. Never a whole-batch wave-through.
    batchFactor: total ? round3(factorSum / total) : 1,
    disposition: 'normal-judgement',
    results
  };
}
