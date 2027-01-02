// VERANTH Discord bot — shadow only, zero dependencies.
// Node >= 22 built-in WebSocket + fetch talk to the Discord Gateway/REST.
// It only listens for member joins and posts a suggestion card to the
// admin channel. There is deliberately NO moderation code in this bot:
// no kick, no ban, no timeout, no role changes. A human decides.
//
// Two modes (bot/config.js): self-hosted (default, one guild from
// bot/.env) and official (VERANTH_MODE=official, many guilds, each
// admin runs /veranth setup — bot/official.js + bot/guild-store.js;
// Simple Pass is server-local, no memory file in official mode).
// Shadow only in both.
//
// Run: node bot/index.js   (after filling bot/.env — see bot/SETUP.md)
// Stop: Ctrl+C. Closing this program takes the bot offline; that is fine.
// If the connection drops, it reconnects by itself with backoff+jitter
// and resumes the session when Discord allows it.
//
// Adversarial hardening notes (tests/adversarial-bot.test.js):
//  - one socket at a time; events from a stale socket are ignored, so
//    a dead connection can never kill or impersonate the live one
//  - backoff only resets after a session proves stable, so READY/op7
//    and invalid-session loops back off instead of storming
//  - malformed/oversized gateway payloads and garbage sequence
//    numbers are dropped before they can poison resume
//  - the resume URL is allowlisted: the token is never sent to a
//    foreign host named by a payload
//  - card posts are serialized through a bounded queue with a
//    circuit breaker for 401/403/404 and a Discord nonce, so retries
//    and replays cannot duplicate cards or spam a deleted channel;
//    queue overflow is aggregated into a summary card, never dropped
//  - burst joins (>=12 in 60s, or a saturated card queue) get a cheap
//    pre-check and ONE summary card per 25 aggregated joins instead
//    of a full assessment + card per join (raid CPU/backpressure)
//  - the admin channel must pass the privacy guard immediately
//    before every card posts (channel-privacy.js: a FORCED fresh
//    check, cache TTL 0, before every post and every POST retry —
//    audit round 4 removed the 2s posting cache race — plus a
//    sequence guard so a stale "private" can never overwrite a
//    newer "public"): @everyone explicitly denied View Channel,
//    channel inside the bound guild, or no card at all
//  - S-tier integration (written by Muse): join cards are labelled
//    provisional and rechecked at 10m/1h/24h (bot/recheck.js; cluster
//    updates, downgrade/withdraw warnings, deduped summaries); a
//    per-server baseline + declared activity windows adjust ONLY the
//    batch component (bot/batch-context.js, assess-before-observe,
//    cold start adjusts nothing, dampening never auto-allows); admin
//    feedback buttons/commands + random audit of allowed accounts
//    record calibration labels only (bot/feedback-store.js, opt-in
//    file, Manage Server/Administrator only, no disposition)
//  - delete/disable/remove races (written by Muse): each official
//    guild has a generation/epoch (bot/official.js). Joins capture
//    it; card posting re-checks it when a card leaves the queue
//    (and on every POST retry), overflow summaries are bucketed
//    per generation and dropped when stale, recheck scheduling /
//    running / summaries re-check it, and setup re-checks it
//    before saving. disable/delete-data/GUILD_DELETE/setup bump
//    it, so work captured before an admin turned a guild off can
//    never resurrect it afterwards
//  - bot-layer guards (audit round 3, written by Muse): a human
//    account never takes the Pass path and the card/log say so; an
//    official-looking name without proven authorization warns and
//    never allows; owner-independent batch coordination (join rate
//    + trait cluster) flags key-rotation/multi-owner batches, capped
//    at review; a degraded pass never renders Allow or the
//    authorized label
import { createVeranthClient } from '../src/index.js';
import { loadConfig, validateBotConfig, resolveLogger } from './config.js';
import { resolveLocale, t, localizeBilingualMessage } from './i18n.js';
import { createHash } from 'node:crypto';
import {
  memberToAccount, membersToAccounts, cheapJoinPrecheck,
  batchCoordinationFlag, scamNameFlag, toJoinRecord,
  COHORT_LONG_WINDOW_MS
} from './signals.js';
import {
  buildCard, buildPassCoordinationAlertCard,
  buildBatchCoordinationAlertCard, buildBurstSummaryCard, sanitize,
  buildRecheckUpdateCard, buildRecheckSummaryCard, buildAuditCard,
  isOfficialImpersonationName, alignPassCardText, guardEmbedCard
} from './card.js';
import { createBatchContext, applyBatchFactor } from './batch-context.js';
import {
  createRecheckScheduler, classifyRecheck, createSummaryDeduper,
  recheckStageLabel, RECHECK_STAGES_MS, RECHECK_COHORT_WINDOW_MS
} from './recheck.js';
import { createFeedbackStore } from './feedback-store.js';
export {
  createBatchContext, applyBatchFactor,
  ACTIVITY_MAX_WINDOWS_TOTAL, ACTIVITY_MAX_HASHES_TOTAL,
  ACTIVITY_MAX_HASHES_PER_GUILD
} from './batch-context.js';
export { createFeedbackStore } from './feedback-store.js';
export {
  createRecheckScheduler, classifyRecheck, RECHECK_STAGES_MS
} from './recheck.js';
import {
  checkAdminChannelPrivacy, resetChannelPrivacyCache
} from './channel-privacy.js';
import { createMemoryStore } from './memory.js';
import { createGuildStore } from './guild-store.js';
import {
  createCommandRateLimiter, handleInteraction,
  handleSelfHostedInteraction,
  handleComponentInteraction, registerSlashCommands,
  defaultGuildEpochs
} from './official.js';
export { createGuildStore } from './guild-store.js';
export {
  VERANTH_COMMAND, VERANTH_HELP_COMMAND, buildHelpEmbed,
  createCommandRateLimiter, handleInteraction,
  handleSelfHostedInteraction,
  handleComponentInteraction, parseFeedbackCustomId,
  registerSlashCommands, hasManagePermission,
  createGuildEpochs, defaultGuildEpochs
} from './official.js';
import { createBotPassRegistry } from './pass-registry.js';
export { createBotPassRegistry } from './pass-registry.js';
export { parsePassRegistry, evaluateJoinPass } from './pass-registry.js';
export { createMemoryStore } from './memory.js';
export { checkAdminChannelPrivacy, resetChannelPrivacyCache } from './channel-privacy.js';
import {
  classifyCloseCode, reconnectDelayMs, postJsonWithRetry,
  pruneJoins, shouldHandleMember, DEDUPE_WINDOW_MS, MAX_TRACKED_GUILDS
} from './reliability.js';

const GATEWAY = 'wss://gateway.discord.gg/?v=10&encoding=json';
const API = 'https://discord.com/api/v10';
// Intents: GUILDS (1) + GUILD_MEMBERS (2). GUILD_MEMBERS is privileged:
// it must be switched on in the Developer Portal (see SETUP.md step 3).
// Message-content intent is deliberately NOT requested: we never read
// what anyone says.
export const INTENTS = 1 | 2;

const MAX_GATEWAY_PAYLOAD_BYTES = 1024 * 1024;
const HELLO_DEADLINE_MS = 30000;
const AUTH_DEADLINE_MS = 45000;
const STABLE_SESSION_MS = 60000;
const SMALL_CLOCK_STEP_MS = 5 * 60 * 1000;

const clientsByLocale = {
  en: createVeranthClient({ policy: 'balanced', mode: 'shadow', failMode: 'closed', locale: 'en' }),
  'zh-TW': createVeranthClient({ policy: 'balanced', mode: 'shadow', failMode: 'closed', locale: 'zh-TW' })
};

const clampRandomValue = random => {
  let r;
  try { r = random(); } catch { return 0.5; }
  return Number.isFinite(r) ? Math.min(1, Math.max(0, r)) : 0.5;
};
const cleanShortString = (value, max) =>
  (typeof value === 'string' ? [...value.slice(0, max * 2)].slice(0, max).join('') : null);

/** Keep only the fields signals/card actually read, size-capped. The
 *  raw gateway payload (roles array, huge names, ...) is never retained. */
function trimMember(member) {
  const user = (member?.user && typeof member.user === 'object') ? member.user : {};
  return {
    guild_id: String(member?.guild_id ?? '').slice(0, 32),
    ...(typeof member?.pending === 'boolean' ? { pending: member.pending } : {}),
    ...(typeof member?.nick === 'string'
      ? { nick: cleanShortString(member.nick, 128) } : {}),
    ...(typeof member?.joined_at === 'string'
      ? { joined_at: member.joined_at.slice(0, 64) } : {}),
    user: {
      id: String(user.id ?? '').slice(0, 32),
      username: cleanShortString(user.username, 128) ?? '',
      global_name: cleanShortString(user.global_name, 128),
      avatar: cleanShortString(user.avatar, 128),
      bot: user.bot === true,
      public_flags: Number.isInteger(user.public_flags) ? user.public_flags : null,
      discriminator: typeof user.discriminator === 'string'
        ? user.discriminator.slice(0, 8) : null
    }
  };
}

/**
 * Dedupe key from the join event itself. A gateway replay after resume
 * carries the same joined_at, so it dedupes no matter how late it
 * arrives; a real leave+rejoin carries a new joined_at, so it posts
 * even inside the old 60s window. Implausible timestamps are ignored.
 */
function joinedAtKey(member, nowMs) {
  const raw = member?.joined_at;
  if (typeof raw !== 'string' || raw.length > 64) return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return null;
  if (parsed < nowMs - 7 * 86400000 || parsed > nowMs + SMALL_CLOCK_STEP_MS) return null;
  return raw;
}

/**
 * Join tracker: per-guild recent-join memory (30 min, hard-capped per
 * guild and across guilds), duplicate-event dedupe, batch assessment,
 * card posting. A fresh tracker per test/mock scenario keeps cohorts
 * isolated.
 */
// Merge the engine's join recommendation with the Pass recommendation.
// A valid pass never overrides behavior: engine review/block stands.
// Pass allow can lift an engine challenge (a brand-new bot account is
// not a behavior problem by itself) only when coordination risk is low.
// Pass restrict/review/block raise the final suggestion accordingly.
const ACTION_RANK = { allow: 0, challenge: 1, review: 2, block: 3 };
function mergePassAction(assessment, passResult) {
  const engine = Object.hasOwn(ACTION_RANK, assessment.recommendedAction)
    ? assessment.recommendedAction : 'review';
  if (!passResult) return engine;
  // Bot-layer defense: only a verified, non-degraded pass may allow.
  // A forged/expired/degraded result that somehow says "allow" is
  // treated as review here, whatever the registry composed.
  if (passResult.recommendation === 'allow'
      && (passResult.status !== 'verified' || passResult.degraded === true
        || passResult.proofVerified === false)) {
    return ACTION_RANK.review > ACTION_RANK[engine] ? 'review' : engine;
  }
  if (passResult.recommendation === 'allow') {
    if (engine === 'allow') return 'allow';
    if (engine === 'challenge' && (assessment.coordinationRisk ?? 0) < 50) {
      return 'allow';
    }
    return engine;
  }
  const mapped = { restrict: 'challenge', review: 'review', block: 'block' }[
    passResult.recommendation] ?? 'review';
  return ACTION_RANK[mapped] > ACTION_RANK[engine] ? mapped : engine;
}

// Burst aggregation thresholds (docs: keep in sync). The first
// BURST_THRESHOLD_JOINS-1 joins in a window still get individual
// cards exactly as before; from the 12th join inside 60 seconds (or
// whenever the card-post queue is saturated) joins are aggregated
// and summarized, one summary card per 25 aggregated joins, flushed
// at the latest BURST_FLUSH_MS after the first aggregated join.
export const BURST_WINDOW_MS = 60000;
export const BURST_THRESHOLD_JOINS = 12;
export const BURST_BATCH_SIZE = 25;
export const BURST_FLUSH_MS = 10000;
export const BURST_QUEUE_DEPTH = 40;
export const BURST_BUCKET_MAX_ITEMS = 300;
// Fair-share / retry caps (written by Muse, red-team route 1).
// One guild must not be able to starve the rest of a 256 MB
// official bot, and a summary that cannot post must not retry
// forever (each burst retry re-runs a full batch assessment).
export const BURST_SUMMARY_MAX_RETRIES = 5;
export const RECHECK_MAX_PER_GUILD = 500;
export const RECHECK_MAX_PENDING_TOTAL = 5000;
const RECHECK_SUMMARY_MAX_BUCKETS = 2000;
export const MAX_QUEUED_CARDS_PER_CHANNEL = 10;
export const MAX_OVERFLOW_BUCKETS = 1000;
const MAX_POST_BREAKERS = 1000;

export function createJoinTracker({
  log, locale = 'en', memoryStore = null, memorySaveIntervalMs = 2000,
  passRegistry = null, simplePassLookup = null,
  assessBatch = null, getQueueDepth = null,
  burstThresholdJoins = BURST_THRESHOLD_JOINS,
  burstBatchSize = BURST_BATCH_SIZE, burstFlushMs = BURST_FLUSH_MS,
  setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout,
  // S-tier (written by Muse): batchContext/feedbackStore are shared
  // across locale trackers in official mode (per-guild isolation
  // lives inside them). Defaults: RAM-only baseline/activity, no
  // feedback storage, recheck on. nowImpl injects the scheduler
  // clock for tests; handle() timestamps remain authoritative.
  batchContext = null, feedbackStore = null, recheckEnabled = true,
  recheckStagesMs = RECHECK_STAGES_MS, recheckSummaryDelayMs = 60000,
  nowImpl = null,
  // Per-guild generation guard (written by Muse, official mode):
  // joins capture the guild epoch and every later visible effect
  // (burst summary, recheck schedule/run/summary) re-checks it, so
  // disable/delete-data/removal cannot be undone by work that was
  // already in flight. Null (self-hosted) = no guard, old behavior.
  guildEpochs = null
} = {}) {
  const epochs = (guildEpochs
    && typeof guildEpochs.capture === 'function'
    && typeof guildEpochs.bump === 'function'
    && typeof guildEpochs.isCurrent === 'function')
    ? guildEpochs : null;
  const captureEpoch = guildKey => {
    if (!epochs || !guildKey) return null;
    // -1 is never a current epoch (values start at 1): a capture
    // failure fails closed instead of silently dropping the guard.
    try { return epochs.capture(guildKey) ?? -1; } catch { return -1; }
  };
  // A null epoch means "no guard" (self-hosted); a captured epoch
  // that is no longer current fails closed.
  const epochCurrent = (guildKey, epoch) => {
    if (!epochs || epoch == null) return true;
    try { return epochs.isCurrent(guildKey, epoch) === true; }
    catch { return false; }
  };
  const safeLog = resolveLogger(log, console.log);
  const lang = resolveLocale(locale);
  const guilds = new Map(); // guildId -> [{id, username, joinedAtMs, member, eventKey, cardState}]
  const burstBuckets = new Map(); // guildId -> {items, firstAtMs, lastAtMs, postCard, timer, flushing}
  const stats = {
    fullAssessments: 0, aggregatedJoins: 0, summariesPosted: 0,
    repostedCards: 0, rechecksRun: 0, recheckCardsPosted: 0,
    auditCardsPosted: 0
  };
  const batchCtx = batchContext ?? createBatchContext({ locale: lang });
  const feedback = feedbackStore ?? null;
  const recheckSummaries = new Map(); // guild:stage -> bucket
  const summaryDeduper = createSummaryDeduper();
  // Per-guild pending-recheck accounting (route 1): the scheduler
  // cap is global (5,000) and evicts oldest-first, so one raided
  // guild scheduling 5,000 rechecks evicted every other guild's.
  // Track expiry times per guild here and refuse past the
  // per-guild fair share instead of evicting strangers.
  const recheckExpiryByGuild = new Map(); // guildId -> [expiryMs asc]
  let recheckScheduler = null; // wired below, after helpers exist
  let lastNowMs = null;
  let lastSweepAtMs = null;
  let handlesSinceSweep = 0;
  let repostInFlight = null;
  // Optional memory file (off by default): when enabled, retention
  // stretches from 30 minutes to the configured days so slow drip
  // cohorts survive restarts; when disabled nothing below runs and
  // behaviour is exactly the old RAM-only tracker.
  const memory = (memoryStore && memoryStore.enabled) ? memoryStore : null;
  // RAM retention is the 2-hour cohort long window (audit
  // 2027-01-01): a 5-10 minute drip and its retro alert need the
  // earlier joins still present. Still RAM-only and capped at
  // MAX_RECENT_JOINS per guild; nothing new is persisted.
  const pruneOptions = memory
    ? { windowMs: Math.max(memory.retentionMs, COHORT_LONG_WINDOW_MS),
        maxEntries: memory.maxEntries }
    : { windowMs: COHORT_LONG_WINDOW_MS };
  let memoryTimer = null;
  let lastMemorySaveAtMs = 0;
  if (memory) {
    const restored = memory.load();
    if (restored.length) guilds.set(String(memory.guildId ?? ''), restored);
  }
  function flushMemory(nowMs = Date.now()) {
    if (!memory) return false;
    if (memoryTimer) { clearTimeout(memoryTimer); memoryTimer = null; }
    lastMemorySaveAtMs = Number.isFinite(nowMs) ? nowMs : Date.now();
    const entries = guilds.get(String(memory.guildId ?? '')) ?? [];
    return memory.save(entries, lastMemorySaveAtMs);
  }
  function scheduleMemorySave(nowMs) {
    if (!memory) return;
    if (nowMs - lastMemorySaveAtMs >= memorySaveIntervalMs) {
      flushMemory(nowMs);
      return;
    }
    if (memoryTimer) return; // one pending save is enough (raid-safe)
    memoryTimer = setTimeout(() => {
      memoryTimer = null;
      flushMemory();
    }, Math.max(0, memorySaveIntervalMs - (nowMs - lastMemorySaveAtMs)));
    memoryTimer.unref?.();
  }

  /**
   * Wall-clock guard. Small backwards steps (NTP) clamp to the last
   * seen time so dedupe/pruning stay monotonic; a large backwards
   * step rebases stored join times by the same delta so the cohort
   * is preserved instead of being pruned or stuck in the future.
   */
  function effectiveNow(nowMs) {
    const now = Number.isFinite(nowMs) && Math.abs(nowMs) <= 8.64e15 ? nowMs : Date.now();
    if (lastNowMs == null) { lastNowMs = now; return now; }
    const delta = now - lastNowMs;
    if (delta >= 0) { lastNowMs = now; return now; }
    if (delta >= -SMALL_CLOCK_STEP_MS) return lastNowMs;
    for (const joins of guilds.values()) {
      for (const entry of joins) entry.joinedAtMs += delta;
    }
    if (lastSweepAtMs != null) lastSweepAtMs += delta;
    if (lastMemorySaveAtMs) lastMemorySaveAtMs += delta;
    lastNowMs = now;
    return now;
  }

  function sweep(nowMs) {
    for (const [guildKey, joins] of guilds) {
      pruneJoins(joins, nowMs, pruneOptions);
      if (!joins.length) guilds.delete(guildKey);
    }
    lastSweepAtMs = nowMs;
    handlesSinceSweep = 0;
  }

  /** One full engine batch assessment (counted for raid tests). */
  function fullAssess(accounts) {
    stats.fullAssessments++;
    return typeof assessBatch === 'function'
      ? assessBatch(accounts) : clientsByLocale[lang].assessBatchSafe(accounts);
  }
  const fallbackAssessment = userId => ({
    accountId: userId, recommendedAction: 'review', trustScore: 0,
    automationRisk: 0, coordinationRisk: 0, confidence: 0, reasons: []
  });
  // Bot-layer Pass section (audit round 3, written by Muse): the
  // registry composes card text/labels before degradation downgrades
  // are applied, so align them here — a degraded or unverified pass
  // never renders Allow and never carries the authorized label, and
  // an official-looking name without proven authorization carries a
  // warning label instead.
  function passSection(passResult, { officialNameWarning = false } = {}) {
    const degraded = passResult.degraded === true;
    // proofVerified (community-challenged proof), not bare status:
    // a self-minted proof can verify cryptographically yet earn
    // nothing (audit round 4, written by Muse).
    const proven = passResult.status === 'verified' && !degraded
      && passResult.proofVerified !== false
      && !officialNameWarning;
    const recommendation = !proven
        && passResult.recommendation === 'allow'
      ? 'review' : passResult.recommendation;
    const warningLabelZh = officialNameWarning
      ? 'AI（授權未證明）⚠️ 名字像官方，不要當官方帳號' : null;
    const warningLabelEn = officialNameWarning
      ? 'AI (authorization not proven) — official-looking name, do not treat as official'
      : null;
    return {
      status: passResult.status,
      recommendation,
      coordinatedCount: passResult.coordinatedCount,
      proofExpired: passResult.proofExpired === true,
      identityAttested: passResult.identityAttested === true,
      communityApprovedOfficial:
        passResult.verification?.communityApprovedOfficial === true,
      officialNameWarning,
      cardTextZh: alignPassCardText(
        passResult.cardTextZh, recommendation, 'zh-TW'),
      cardTextEn: alignPassCardText(
        passResult.cardTextEn, recommendation, 'en'),
      memberLabelZh: proven ? passResult.memberLabelZh
        : (warningLabelZh
          ?? (passResult.memberLabelZh ? 'AI（授權未證明）' : null)),
      memberLabelEn: proven ? passResult.memberLabelEn
        : (warningLabelEn
          ?? (passResult.memberLabelEn
            ? 'AI (authorization not proven)' : null)),
      ownerMemberId: passResult.ownerMemberId ?? null,
      retroactiveAlert: passResult.retroactiveAlert ?? null,
      degraded,
      reloadError: passResult.reloadError ?? null
    };
  }
  // Server nick counts too (audit 2027-01-01): when a nick is
  // present at join time it is a presented name like any other,
  // and an official-looking nick alone must warn.
  const officialNameOf = member =>
    isOfficialImpersonationName(member?.user?.username)
    || isOfficialImpersonationName(member?.user?.global_name)
    || isOfficialImpersonationName(member?.nick);
  /**
   * Bot-layer join guards shared by the individual and burst paths.
   * Returns the floors/notices that mergePassAction alone cannot see:
   * human-vs-bot Pass applicability, official-name impersonation,
   * and owner-independent batch coordination. Pure join evidence
   * floors at review, never block.
   */
  function joinGuards(member, joins, now, passResult, guildKey = null) {
    const isBot = member?.user?.bot === true;
    const officialName = officialNameOf(member);
    const passProven = passResult?.status === 'verified'
      && passResult?.proofVerified !== false
      && passResult?.degraded !== true
      && (passResult?.identityAttested === true
        || passResult?.verification?.communityApprovedOfficial === true
        || !officialName);
    const officialNameWarning = officialName && !passProven;
    let passNotice = null;
    if (passRegistry && !isBot) {
      // Design, stated plainly so the card/log cannot mislead: Pass
      // is only for AI agents on Discord bot accounts. A human
      // account gets no Pass card/section, and that absence is not
      // evidence for or against authorization.
      passNotice = {
        code: 'human-no-pass',
        textZh: '這是一般帳號（不是 Discord bot 帳號）。VERANTH Pass 只給 ' +
          'bot 帳號的 AI 代理，所以這張卡沒有 Pass 判斷；沒有 Pass 欄位' +
          '不代表他是授權 AI，也不代表他有問題。',
        textEn: 'This is a regular account (not a Discord bot account). ' +
          'VERANTH Pass is only for AI agents on bot accounts, so this card ' +
          'has no Pass judgment; having no Pass section does not mean they ' +
          'are an authorized AI, and does not mean anything is wrong.',
        ...(officialNameWarning ? {
          memberLabelZh: '⚠️ 名字像官方，授權未證明，不要當官方帳號',
          memberLabelEn: '⚠️ Official-looking name, authorization not proven — do not treat as official'
        } : {})
      };
    } else if ((passRegistry || simplePassLookup) && isBot && !passResult) {
      passNotice = {
        code: 'bot-unregistered',
        textZh: '這是 bot 帳號，但這個伺服器查不到它的 Pass（沒有有效紀錄），所以沒有 Pass ' +
          '放行依據；bot 標記本身不等於經過授權。管理員可用 /veranth pass 選 bot 與權限包發證。',
        textEn: 'This is a bot account, but no active Pass for it is recorded ' +
          'in this server, so there is no Pass basis to allow it; the bot flag ' +
          'itself does not mean it is authorized. An admin can issue one with ' +
          '/veranth pass by picking the bot and a permission pack.',
        ...(officialNameWarning ? {
          memberLabelZh: 'AI（授權未證明）⚠️ 名字像官方，不要當官方帳號',
          memberLabelEn: 'AI (authorization not proven) ⚠️ Official-looking name — do not treat as official'
        } : {})
      };
    }
    // Persisted coordination window (v0.7.6, Built with Muse):
    // multi-owner verified-bot batches survive a restart through
    // the pass state file; live joins win on duplicate ids.
    let batchJoins = joins;
    try {
      const persisted = guildKey !== null && passRegistry?.batchJoins
        ? passRegistry.batchJoins(guildKey, now) : [];
      if (persisted.length) {
        const liveIds = new Set(joins.map(j => String(j.id)));
        batchJoins = [...joins,
          ...persisted.filter(j => !liveIds.has(String(j.id)))];
      }
    } catch { /* coordination memory is best-effort */ }
    const batch = batchCoordinationFlag(member, batchJoins, now, {
      selfPassVerified: passResult?.proofVerified === true
    });
    // Lone scam-name floor (written by Muse): challenge only, so a
    // single freegift9999 no longer reads as a plain allow, and a
    // name alone never blocks or directly reviews anyone.
    const scamName = scamNameFlag(member, now);
    return {
      isBot, officialName, officialNameWarning, passNotice, batch, scamName
    };
  }
  /** Apply guard floors to a merged action; returns the final action. */
  function applyGuardFloors(action, guards) {
    let final = Object.hasOwn(ACTION_RANK, action) ? action : 'review';
    const raise = floor => {
      if (ACTION_RANK[floor] > ACTION_RANK[final]) final = floor;
    };
    if (guards.officialNameWarning) raise('review');
    if (guards.batch) raise(guards.batch.floorAction);
    if (guards.scamName) raise(guards.scamName.floorAction);
    return final;
  }
  const guardLogSuffix = guards =>
    (guards.passNotice?.code === 'human-no-pass'
      ? t(lang, ' (regular account: no Pass judgment)',
        '（一般帳號不走 Pass，沒有 Pass 判斷）') : '') +
    (guards.officialNameWarning
      ? t(lang, ' (warning: official-looking name, authorization not proven)',
        '（警告：名字像官方，授權未證明）') : '') +
    (guards.batch ? t(lang, ' (batch-join alert)', '（同批加入警示）') : '') +
    (guards.scamName
      ? t(lang, ' (scam-lure name: extra verification only)',
        '（名字像詐騙誘餌：只先多驗證）') : '');
  function guardReasons(guards) {
    const reasons = [];
    if (guards.officialNameWarning) {
      reasons.push({
        code: 'official-name-unproven', direction: 'risk', strength: 0.8,
        text: t(lang,
          'Warning: the name looks official, but authorization is not proven ' +
          '(fake proof or no proof). Do not treat it as an official account, ' +
          'do not apply the "authorized AI" label, and let an admin check first.',
          '警告：名字像官方，但授權沒有被證明（假證明或沒有證明），' +
          '不要當官方帳號，不要套用「授權 AI」標籤，先讓管理員親自確認。')
      });
    }
    if (guards.batch) {
      reasons.push({
        code: 'batch-coordination', direction: 'risk', strength: 0.7,
        text: lang === 'zh-TW' ? guards.batch.textZh
          : (guards.batch.textEn ?? guards.batch.textZh),
        textEn: guards.batch.textEn
      });
    }
    if (guards.scamName) {
      reasons.push({
        code: 'scam-name-pattern', direction: 'risk', strength: 0.6,
        text: lang === 'zh-TW' ? guards.scamName.textZh
          : guards.scamName.textEn,
        textEn: guards.scamName.textEn
      });
    }
    return reasons;
  }
  // --- S-tier helpers (written by Muse) ---------------------------
  const clusterOf = (assessment, guards) => Boolean(guards?.batch)
    || ((assessment?.clusterSize ?? 0) >= 4
      && (assessment?.coordinationRisk ?? 0) >= 55)
    || (assessment?.coordinationRisk ?? 0) >= 68;
  const feedbackFor = (guildKey, userId, action, assessment) => feedback
    ? {
        guildId: guildKey, accountId: userId, action,
        riskScore: Number.isFinite(assessment?.riskScore)
          ? Math.min(1, Math.max(0, assessment.riskScore / 100))
          : Number.isFinite(assessment?.trustScore)
            ? Math.min(1, Math.max(0, (100 - assessment.trustScore) / 100))
            : null
      }
    : null;
  /**
   * Apply the baseline/activity factor to the batch component only.
   * Guard floors and Pass review/block hold dampening up; a proven
   * Pass caps raising at challenge. Never creates block or allow.
   */
  function applyContext(assessment, context, guards, passResult) {
    const preAction = applyGuardFloors(
      mergePassAction(assessment, passResult), guards);
    let floorAction = null;
    if (guards?.officialNameWarning || guards?.batch || guards?.scamName) {
      floorAction = preAction;
    }
    if (passResult && ['review', 'block', 'restrict']
      .includes(passResult.recommendation)) {
      floorAction = preAction;
    }
    const provenPass = passResult?.status === 'verified'
      && passResult?.proofVerified !== false
      && passResult?.degraded !== true
      && passResult?.recommendation === 'allow';
    const applied = applyBatchFactor(
      { ...assessment, recommendedAction: preAction },
      context?.factor ?? 1,
      { floorAction, capAction: provenPass ? 'challenge' : null });
    return { ...applied, preAction };
  }
  function scheduleRecheck({ guildKey, userId, member, entry, postCard,
    joinedAtMs, initial, epoch = null }) {
    if (!recheckScheduler?.enabled) return false;
    // Fair share (route 1): at most RECHECK_MAX_PER_GUILD pending
    // rechecks per guild, and a guild already holding a fair
    // share cannot push the global cap into evicting other
    // guilds' records. A small guild may still schedule when the
    // global cap is full (the scheduler then evicts the oldest
    // record, which belongs to a guild holding far more).
    const stages = recheckScheduler.stagesMs ?? RECHECK_STAGES_MS;
    const expiryMs = joinedAtMs + Math.max(...stages) + 3600000;
    let expiries = recheckExpiryByGuild.get(guildKey);
    if (expiries) {
      const cutoff = joinedAtMs;
      let drop = 0;
      while (drop < expiries.length && expiries[drop] <= cutoff) drop++;
      if (drop) expiries.splice(0, drop);
      if (!expiries.length) {
        recheckExpiryByGuild.delete(guildKey);
        expiries = null;
      }
    }
    const guildPending = expiries?.length ?? 0;
    if (guildPending >= RECHECK_MAX_PER_GUILD) return false;
    if (recheckScheduler.pendingCount() >= RECHECK_MAX_PENDING_TOTAL
      && guildPending >= 50) return false;
    // Re-check the generation before scheduling (written by
    // Muse): the join card post may have been in flight while an
    // admin disabled/deleted the guild (deleteGuild already
    // cancelled pending rechecks); scheduling now would resurrect
    // a recheck for a guild that is off.
    if (!epochCurrent(guildKey, epoch)) return false;
    const scheduled = recheckScheduler.schedule({
      key: `${guildKey}:${userId}:${joinedAtMs}`,
      guildId: guildKey, userId, member, entry, postCard,
      joinedAtMs, initial, last: initial, epoch
    });
    if (scheduled) {
      const list = recheckExpiryByGuild.get(guildKey) ?? [];
      list.push(expiryMs);
      recheckExpiryByGuild.delete(guildKey); // LRU refresh
      recheckExpiryByGuild.set(guildKey, list);
      // The accounting map itself is capped (route 1): guild
      // churn must not grow it forever. Evicting an idle guild's
      // accounting only forgets its count; the scheduler's global
      // cap still bounds total records.
      while (recheckExpiryByGuild.size > 2000) {
        recheckExpiryByGuild.delete(
          recheckExpiryByGuild.keys().next().value);
      }
    }
    return scheduled;
  }
  // Honest insufficient-data label (written by Muse): appended to
  // recheck cards in this wiring layer because bot/card.js renders
  // the fixed outcome texts. A held warning must read as "we could
  // not re-measure the original cohort", never as "turned benign".
  function annotateInsufficientData(card, count = 1) {
    const embed = card?.embeds?.[0];
    if (!embed || !Array.isArray(embed.fields)) return card;
    embed.fields.push({
      name: t(lang, 'Recheck data insufficient — warning held',
        '複評資料不足 — 警示維持'),
      value: t(lang,
        `${count} flagged warning(s) were NOT downgraded or withdrawn ` +
        'at this recheck: the original join cohort had expired out of ' +
        'the 30-minute cohort window (or the recheck assessment ' +
        'failed), so a calmer score would only mean the batch aged ' +
        'out of the input, not that it turned benign. The earlier ' +
        'warning stands until a recheck with sufficient data or an ' +
        'admin decision changes it.',
        `${count} 個警示在這次複評沒有被降級或撤回：原本的加入群集` +
        '已超出 30 分鐘群集窗口（或複評計算失敗），分數變平靜只代表' +
        '這批人已老化出計算範圍，不代表他們變成真人。先前警示維持，' +
        '直到有足夠資料的複評或管理員決定改變它。')
    });
    return card;
  }
  async function flushRecheckSummaries(postCardOverride = null) {
    const results = [];
    for (const [key, bucket] of [...recheckSummaries]) {
      if (bucket.timer) {
        clearTimeoutImpl(bucket.timer);
        bucket.timer = null;
      }
      recheckSummaries.delete(key);
      if (!bucket.outcomes.length) continue;
      // Generation re-check before posting (written by Muse): a
      // summary queued before disable/delete-data/removal (or a
      // re-setup) must not post afterwards.
      if (!epochCurrent(bucket.guildId, bucket.epoch ?? null)) {
        results.push({
          ok: false, dropped: true, reason: 'guild-epoch-stale',
          total: bucket.outcomes.length
        });
        continue;
      }
      const counts = {
        unchanged: 0, downgraded: 0, withdrawn: 0,
        escalated: 0, clusterFormed: 0, insufficientData: 0
      };
      for (const o of bucket.outcomes) {
        if (o.outcome === 'downgrade') counts.downgraded++;
        else if (o.outcome === 'withdraw') counts.withdrawn++;
        else if (o.outcome === 'escalated') counts.escalated++;
        else if (o.outcome === 'cluster-formed') counts.clusterFormed++;
        // Held for insufficient data is its own count, never folded
        // into "unchanged" (written by Muse).
        else if (o.outcome === 'insufficient-data') {
          counts.insufficientData++;
        } else counts.unchanged++;
      }
      const signature = `${key}:${bucket.outcomes
        .map(o => `${o.userId}:${o.outcome}`).sort().join(',')}`;
      if (!summaryDeduper.claim(signature, bucket.lastAtMs)) {
        results.push({ ok: true, deduped: true, total: bucket.outcomes.length });
        continue;
      }
      const postCard = postCardOverride ?? bucket.postCard;
      if (typeof postCard !== 'function') continue;
      try {
        const summaryCard = buildRecheckSummaryCard({
          stageLabel: recheckStageLabel(bucket.stageMs, lang),
          total: bucket.outcomes.length, ...counts,
          sampleIds: bucket.outcomes.map(o => o.userId)
        }, bucket.lastAtMs, lang);
        if (counts.insufficientData > 0) {
          annotateInsufficientData(summaryCard, counts.insufficientData);
        }
        const result = await postCard(summaryCard);
        const ok = !(result && typeof result === 'object'
          && result.ok === false && !result.aggregated);
        if (ok) stats.recheckCardsPosted++;
        results.push({ ok, total: bucket.outcomes.length });
      } catch {
        results.push({ ok: false, total: bucket.outcomes.length });
      }
    }
    return results;
  }
  function queueRecheckSummary(record, stageMs, outcome, now) {
    // Never queue a summary for a stale generation (written by
    // Muse): the recheck card post may have raced a disable or
    // deletion, and queueing would resurrect it as a summary.
    if (!epochCurrent(record.guildId, record.epoch ?? null)) return false;
    const key = `${record.guildId}:${stageMs}`;
    let bucket = recheckSummaries.get(key);
    if (bucket && (bucket.epoch ?? null) !== (record.epoch ?? null)) {
      // Leftover bucket from a previous generation: its outcomes
      // belong to the old setup and must not merge into (or post
      // under) the new one.
      if (bucket.timer) clearTimeoutImpl(bucket.timer);
      recheckSummaries.delete(key);
      bucket = null;
    }
    if (!bucket) {
      // Bucket cap (route 1): guild churn must not grow this map
      // without bound. Summaries are non-material by definition
      // (material rechecks post their own card), so past the cap
      // the summary is skipped, never the warning itself.
      if (recheckSummaries.size >= RECHECK_SUMMARY_MAX_BUCKETS) {
        return false;
      }
      bucket = {
        stageMs, outcomes: [], postCard: record.postCard,
        lastAtMs: now, timer: null,
        guildId: record.guildId, epoch: record.epoch ?? null
      };
      recheckSummaries.set(key, bucket);
    }
    // One outcome per account per stage: replays never double-count.
    if (!bucket.outcomes.some(o => o.userId === record.userId)) {
      bucket.outcomes.push({ userId: record.userId, outcome });
    }
    bucket.lastAtMs = now;
    bucket.postCard = record.postCard;
    if (bucket.outcomes.length >= 25) {
      flushRecheckSummaries().catch(() => {});
      return true;
    }
    if (!bucket.timer && recheckSummaryDelayMs > 0) {
      bucket.timer = setTimeoutImpl(() => {
        bucket.timer = null;
        flushRecheckSummaries().catch(() => {});
      }, recheckSummaryDelayMs);
      bucket.timer?.unref?.();
    }
    return true;
  }
  /**
   * One delayed recheck: recompute with the cohort as it stands now,
   * classify against what admins already saw, post a material update
   * card or queue the deduped summary. Never observes into the
   * baseline again and never consumes roster entries twice.
   */
  async function runRecheck(record, stageMs, now) {
    const guildKey = record.guildId;
    // Generation re-check before running (written by Muse):
    // deleteGuild cancels pending rechecks, but a re-setup bumps
    // the epoch without cancelling — a recheck captured under the
    // old setup must not post (or queue a summary) under the new
    // one, and must not resurrect join memory after deletion.
    if (!epochCurrent(guildKey, record.epoch ?? null)) {
      return {
        outcome: 'dropped-stale-epoch', material: false,
        posted: false, summarized: false, dropped: true,
        reason: 'guild-epoch-stale'
      };
    }
    stats.rechecksRun++;
    const joins = [...(guilds.get(guildKey) ?? [])];
    if (!joins.some(j => j.id === record.userId)) {
      joins.push(record.entry ?? {
        id: record.userId, username: record.member?.user?.username ?? '',
        joinedAtMs: record.joinedAtMs, member: record.member,
        eventKey: null, cardState: 'posted'
      });
    }
    const accountsWithMeta = membersToAccounts(joins, now);
    // At the 24h stage the join is outside the 30-minute cohort
    // window, so membersToAccounts may drop it; the rechecked
    // account itself must always be assessed.
    if (!accountsWithMeta.some(a => a.id === record.userId)) {
      accountsWithMeta.push(memberToAccount(record.member, joins, now));
    }
    const accounts = accountsWithMeta.map(({ _meta, ...clean }) => clean);
    let assessment;
    let assessmentFailed = false;
    try {
      const batch = fullAssess(accounts);
      assessment = batch.assessments.find(a => a.accountId === record.userId)
        ?? null;
      if (!assessment) assessmentFailed = true;
    } catch {
      assessmentFailed = true;
    }
    if (assessmentFailed) assessment = fallbackAssessment(record.userId);
    const guards = joinGuards(record.member, joins, now, null, guildKey);
    const context = batchCtx.assessOnly({
      guildId: guildKey, member: record.member, joins, nowMs: now
    });
    const applied = applyContext(assessment, context, guards, null);
    // Cohort expiry is not exoneration (written by Muse): past the
    // 30-minute cohort window the original batch is no longer in
    // the assessment input (the 1h/24h stages always are), so a
    // calmer score only means the batch aged out. Such a recheck —
    // or one whose assessment failed — has insufficient data to
    // soften a warning; classifyRecheck then only maintains or
    // escalates it.
    const cohortExpired = now - record.joinedAtMs
      > RECHECK_COHORT_WINDOW_MS;
    const current = {
      action: applied.assessment.recommendedAction,
      coordinationRisk: applied.assessment.coordinationRisk,
      cluster: clusterOf(applied.assessment, guards),
      cohortExpired,
      dataSufficient: !cohortExpired && !assessmentFailed
    };
    const verdict = classifyRecheck(record.last ?? record.initial, current);
    // A held warning keeps its earlier baseline for the next stage;
    // storing the collapsed score would silently withdraw it.
    record.last = verdict.effectiveCurrent ?? current;
    if (!verdict.material) {
      const summarized = queueRecheckSummary(
        record, stageMs, verdict.outcome, now);
      return { ...verdict, posted: false, summarized };
    }
    const account = accountsWithMeta.find(a => a.id === record.userId);
    const card = buildRecheckUpdateCard({
      outcome: verdict.outcome,
      stageLabel: recheckStageLabel(stageMs, lang),
      accountId: record.userId,
      displayName: account?.displayName
        ?? record.member?.user?.global_name
        ?? record.member?.user?.username ?? '',
      actionFrom: verdict.actionFrom, actionTo: verdict.actionTo,
      coordinationFrom: verdict.coordinationFrom,
      coordinationTo: verdict.coordinationTo,
      earlierIds: guards.batch?.earlierIds ?? [],
      feedback: feedbackFor(guildKey, record.userId,
        verdict.actionTo ?? current.action, applied.assessment)
    }, now, lang);
    // Escalation on insufficient data still posts, but the card
    // must say the original cohort could not be re-measured.
    if (!verdict.dataSufficient) annotateInsufficientData(card);
    let posted = false;
    try {
      const result = await record.postCard(card);
      posted = !(result && typeof result === 'object'
        && result.ok === false && !result.aggregated);
    } catch { posted = false; }
    let summarized = false;
    if (posted) stats.recheckCardsPosted++;
    else {
      summarized = queueRecheckSummary(
        record, stageMs, verdict.outcome, now);
    }
    return { ...verdict, posted, summarized };
  }
  recheckScheduler = createRecheckScheduler({
    enabled: recheckEnabled !== false,
    stagesMs: recheckStagesMs,
    setTimeoutImpl, clearTimeoutImpl,
    now: typeof nowImpl === 'function' ? nowImpl : Date.now,
    onDue: runRecheck,
    log: safeLog
  });
  /**
   * Random audit of allowed accounts (feedback file opt-in): sampled
   * allows get one audit card with label buttons. Record only; the
   * account stays allowed whatever an admin clicks.
   */
  async function maybeAudit({ guildKey, userId, displayName, action,
    assessment, postCard, now }) {
    if (!feedback || action !== 'allow') return null;
    let sampled;
    try {
      sampled = feedback.maybeSampleForAudit({
        guildId: guildKey, accountId: userId,
        recommendedAction: 'allow',
        riskScore: feedbackFor(guildKey, userId, action, assessment)
          ?.riskScore ?? null,
        nowMs: now
      });
    } catch (err) {
      safeLog(t(lang,
        `[VERANTH] Random audit sampling failed: ${sanitize(err?.message ?? '', 160)}`,
        `[VERANTH] 隨機抽查失敗：${sanitize(err?.message ?? '', 160)}`));
      return null;
    }
    if (!sampled.sampled) return sampled;
    try {
      const result = await postCard(buildAuditCard({
        accountId: userId, displayName,
        feedback: feedbackFor(guildKey, userId, action, assessment)
      }, now, lang));
      if (!(result && typeof result === 'object'
        && result.ok === false && !result.aggregated)) {
        stats.auditCardsPosted++;
      }
    } catch { /* audit card failure never breaks the join */ }
    return sampled;
  }
  // Optional VERANTH Pass registry (off by default): only bot
  // accounts with a registered pass get a Pass section — a human
  // account never takes the pass path, even if its id is in the
  // registry — and a registered pass without fresh live proof
  // never earns allow. Only verified-proof joins are flagged for
  // the coordination window.
  function evaluatePass(member, userId, guildKey, now, joins) {
    if (member?.user?.bot !== true) return null;
    if (!passRegistry && simplePassLookup) {
      let pass = null;
      try { pass = simplePassLookup(guildKey, userId, now); }
      catch { pass = null; }
      if (!pass) return null;
      const packEn = {
        'public-qa': 'Public Q&A',
        'community-helper': 'Community helper',
        'official-announcements': 'Official announcements'
      }[pass.permissionPack] ?? pass.permissionPack;
      const packZh = {
        'public-qa': '公開問答',
        'community-helper': '社群助手',
        'official-announcements': '官方公告'
      }[pass.permissionPack] ?? pass.permissionPack;
      return {
        status: 'verified',
        recommendation: 'allow',
        proofVerified: true,
        degraded: false,
        identityAttested: false,
        verification: {
          communityApprovedOfficial:
            pass.permissionPack === 'official-announcements'
        },
        ownerMemberId: pass.responsibleAdminId,
        memberLabelEn: 'Authorized AI (Simple Pass, this server)',
        memberLabelZh: '授權 AI（簡單 Pass，只限本伺服器）',
        cardTextEn: `Simple Pass verified for this server: ${packEn}. ` +
          `Responsible admin: <@${pass.responsibleAdminId}>. ` +
          `Expires ${pass.expiresAt}. This is a server-local admin-issued ` +
          'pass bound to this Discord bot account, not a portable signed ' +
          'Pass and not proof of official identity. Behavior is still judged.',
        cardTextZh: `本伺服器簡單 Pass 已確認：${packZh}。` +
          `負責管理員：<@${pass.responsibleAdminId}>。` +
          `到期 ${pass.expiresAt}。這是管理員發給這個 Discord bot 帳號的` +
          '本伺服器 Pass，不是可攜式簽章 Pass，也不是官方身分證明。行為仍會被判斷。'
      };
    }
    if (!passRegistry) return null;
    return passRegistry.evaluateJoin({
      agentId: userId, guildId: guildKey, now, isBot: true,
      recentJoins: joins.map(j => ({
        id: j.id, joinedAtMs: j.joinedAtMs,
        verifiedProof: j.passVerified === true
      }))
    });
  }
  /** Persist this bot join into the coordination window so a
   *  restart does not forget a multi-owner batch (v0.7.6, Built
   *  with Muse). Derived name traits only, never raw names. */
  function recordBatchJoin(member, userId, guildKey, now, passResult) {
    if (!passRegistry?.recordBatchJoin ||
        member?.user?.bot !== true) return;
    try {
      const rec = toJoinRecord({ member, joinedAtMs: now }, now);
      const nameHash = v => v
        ? `h:${createHash('sha256').update(String(v), 'utf8')
            .digest('hex').slice(0, 32)}` : '';
      passRegistry.recordBatchJoin({
        agentId: userId, guildId: guildKey, joinedAtMs: now,
        isBot: true,
        passVerified: passResult?.proofVerified === true,
        hasAvatar: rec.hasAvatar === true,
        hasGlobalName: rec.hasGlobalName === true,
        ...(rec.pending !== null && rec.pending !== undefined
          ? { pending: rec.pending === true } : {}),
        ...(Number.isInteger(rec.publicFlags)
          ? { publicFlags: rec.publicFlags } : {}),
        nameLength: rec.name?.length ?? 0,
        nameDigitTail: rec.name?.digitTail ?? 0,
        nameDigitRatio: rec.name?.digitRatio ?? 0,
        nameBaseHash: nameHash(rec.name?.base),
        nameTemplateHash: nameHash(rec.name?.templateKey),
        nameEntropy: rec.name?.entropy ?? 0,
        hasKeyword: rec.name?.hasKeyword === true,
        hasWeakKeyword: rec.name?.hasWeakKeyword === true,
        birthYearTail: rec.name?.birthYearTail === true,
        patternRisk: rec.name?.patternRisk ?? 0
      }, now);
    } catch { /* never break the join handler for memory */ }
  }
  function commitPassProof(passResult, now) {
    if (!passResult?.pendingProof) return;
    // Burn the proof only now that its card (or its burst summary)
    // actually posted — allow, restrict, review, and block alike.
    // A failed post leaves the proof usable for the retry.
    try {
      const committed = passRegistry.commitProof(passResult, now);
      if (!committed.ok) {
        safeLog(t(lang, `[VERANTH] Pass proof was not burned: ${sanitize(committed.message, 200)}`, `[VERANTH] Pass 證明沒有燒掉：${sanitize(committed.message, 200)}`));
      }
    } catch {
      safeLog(t(lang, '[VERANTH] Pass proof was not burned: state file write failed, check permissions.', '[VERANTH] Pass 證明沒有燒掉：狀態檔寫入失敗，請檢查權限。'));
    }
  }
  /** Release the evaluate-time proof reservation when its card
   *  did not post, so the retry can use the same proof. */
  function releasePassProof(passResult, now) {
    if (!passResult?.pendingProof) return;
    try { passRegistry.releaseProof?.(passResult, now); } catch { /* reservation expires with the proof */ }
  }
  /** Carry pending proofs through queue-overflow aggregation
   *  (audit round 4, written by Muse): when a card is aggregated
   *  into an overflow summary instead of posting, the proof is
   *  committed only when that summary actually posts, and
   *  released if the summary ultimately fails. The callbacks ride
   *  on non-enumerable card properties, so they never reach
   *  Discord or card-shape assertions. */
  function attachProofCallbacks(card, passResults, now) {
    const pending = (Array.isArray(passResults) ? passResults : [passResults])
      .filter(r => r?.pendingProof);
    if (!pending.length || !card || typeof card !== 'object') return card;
    try {
      Object.defineProperty(card, '__veranthOnPosted', {
        value: () => { for (const r of pending) commitPassProof(r, now); },
        enumerable: false
      });
      Object.defineProperty(card, '__veranthOnFailed', {
        value: () => { for (const r of pending) releasePassProof(r, now); },
        enumerable: false
      });
    } catch { /* frozen card: reservation stays consumed, fail-safe */ }
    return card;
  }
  async function postRetroAlert(passResult, postCard, now, guards = null,
      currentId = null) {
    // Same-owner retro alert first; the owner-independent batch alert
    // only when it adds information (not a duplicate of the above).
    const jobs = [];
    if (passResult?.retroactiveAlert) {
      jobs.push({
        card: buildPassCoordinationAlertCard(
          passResult.retroactiveAlert, now, lang),
        failLog: t(lang,
          '[VERANTH] The Pass coordination alert card did not post; admins, watch for same-owner accounts joining together.',
          '[VERANTH] Pass 協同警示卡沒有貼成功，請管理員留意同主人帳號一起加入。')
      });
    } else if (guards?.batch?.crossing) {
      jobs.push({
        card: buildBatchCoordinationAlertCard({
          coordinatedCount: guards.batch.coordinatedCount,
          earlierAgentIds: guards.batch.earlierIds,
          currentAgentId: currentId,
          textZh: guards.batch.textZh,
          textEn: guards.batch.textEn
        }, now, lang),
        failLog: t(lang,
          '[VERANTH] The batch-join alert card did not post; admins, watch for accounts joining as a batch.',
          '[VERANTH] 同批加入警示卡沒有貼成功，請管理員留意同批加入的帳號。')
      });
    }
    for (const job of jobs) {
      try {
        const alertResult = await postCard(job.card);
        if (alertResult && typeof alertResult === 'object' &&
            alertResult.ok === false && !alertResult.aggregated) {
          safeLog(job.failLog);
        }
      } catch {
        safeLog(job.failLog);
      }
    }
  }
  const postSucceeded = result =>
    !(result && typeof result === 'object' && result.ok === false);
  const postAggregated = result =>
    Boolean(result && typeof result === 'object' && result.aggregated);

  function scheduleBurstTimer(guildKey, bucket, delayMs = burstFlushMs) {
    if (bucket.timer || !(burstFlushMs > 0)) return;
    bucket.timer = setTimeoutImpl(() => {
      bucket.timer = null;
      flushBurstBucket(guildKey, null, effectiveNow(Date.now()))
        .catch(() => {});
    }, delayMs);
    bucket.timer?.unref?.();
  }

  /**
   * A burst summary failed to post (written by Muse, route 1).
   * Retries are capped with backoff: the old code requeued and
   * re-timered forever, re-running a full batch assessment every
   * burstFlushMs for a channel that might never accept cards
   * (deleted channel, revoked permission) — one guild's broken
   * channel became a permanent CPU/queue tax on every guild.
   * Past BURST_SUMMARY_MAX_RETRIES the batch is dropped loudly,
   * entries marked failed, proofs released; joins that arrived
   * while flushing are a new batch and keep their own retries.
   * Returns true when the batch was dropped.
   */
  function burstSummaryFailed(guildKey, bucket, items,
    overflowCount, overflowPassResults, now) {
    bucket.retries = (bucket.retries ?? 0) + 1;
    for (const item of items) item.entry.cardState = 'failed';
    if (bucket.retries > BURST_SUMMARY_MAX_RETRIES) {
      for (const item of items) releasePassProof(item.passResult, now);
      for (const r of overflowPassResults) releasePassProof(r, now);
      safeLog(t(lang,
        `⚠️ The burst summary for ${items.length + overflowCount} joins still cannot post after ${BURST_SUMMARY_MAX_RETRIES} retries; this batch is dropped instead of retrying forever. Admins, check the admin channel permissions and privacy settings and watch joins from this period.`,
        `⚠️ ${items.length + overflowCount} 人的加入爆量摘要重試 ${BURST_SUMMARY_MAX_RETRIES} 次仍貼不出去；這批摘要已捨棄，不再無限重試。請管理員檢查管理員頻道權限與隱私設定，並留意這段時間的加入。`));
      scheduleMemorySave(now);
      if (bucket.items.length) {
        bucket.retries = 0;
        scheduleBurstTimer(guildKey, bucket);
      }
      return true;
    }
    bucket.items.unshift(...items);
    bucket.overflowCount = (bucket.overflowCount ?? 0) + overflowCount;
    bucket.overflowPassResults = [
      ...overflowPassResults, ...(bucket.overflowPassResults ?? [])];
    scheduleMemorySave(now);
    // Exponential backoff, capped at 5 minutes.
    scheduleBurstTimer(guildKey, bucket, Math.min(
      burstFlushMs * 2 ** bucket.retries,
      Math.max(burstFlushMs, 300000)));
    safeLog(t(lang, '[VERANTH] The burst summary did not post; this batch is kept for a later retry, not silently dropped.', '[VERANTH] 加入爆量摘要沒有貼成功，已保留這批人稍後重貼，不會默默丟掉。'));
    return false;
  }

  /**
   * Post ONE summary card for a guild's aggregated joins: a single
   * full batch assessment for the whole batch (counts by final
   * recommendation, coordinated group noted, sample names capped),
   * never one assessment/card per join. A failed summary keeps its
   * items queued for the next flush and marks entries failed, so
   * nothing is silently dropped.
   */
  function flushBurstBucket(guildKey, postCardOverride, nowMs) {
    const bucket = burstBuckets.get(guildKey);
    if (!bucket) return Promise.resolve(null);
    // Generation re-check before flushing (written by Muse): a
    // burst bucket captured before disable/delete-data/removal or
    // a re-setup is dropped, never summarized afterwards. Pending
    // proofs are released so a rejoin can present them again.
    if (!bucket.flushing
        && !epochCurrent(guildKey, bucket.epoch ?? null)) {
      if (bucket.timer) { clearTimeoutImpl(bucket.timer); bucket.timer = null; }
      burstBuckets.delete(guildKey);
      const droppedAt = effectiveNow(nowMs ?? bucket.lastAtMs ?? Date.now());
      for (const item of bucket.items) {
        item.entry.cardState = 'failed';
        releasePassProof(item.passResult, droppedAt);
      }
      for (const r of bucket.overflowPassResults ?? []) {
        releasePassProof(r, droppedAt);
      }
      const total = bucket.items.length + (bucket.overflowCount ?? 0);
      bucket.items = [];
      bucket.overflowCount = 0;
      bucket.overflowPassResults = [];
      return Promise.resolve({
        ok: false, dropped: true, reason: 'guild-epoch-stale', total
      });
    }
    if (!bucket.items.length) return Promise.resolve(null);
    if (bucket.flushing) return bucket.flushing;
    const postCard = postCardOverride ?? bucket.postCard;
    if (typeof postCard !== 'function') return Promise.resolve(null);
    if (bucket.timer) { clearTimeoutImpl(bucket.timer); bucket.timer = null; }
    const items = bucket.items.splice(0, bucket.items.length);
    const overflowCount = bucket.overflowCount ?? 0;
    bucket.overflowCount = 0;
    const overflowPassResults = bucket.overflowPassResults ?? [];
    bucket.overflowPassResults = [];
    const now = effectiveNow(nowMs ?? bucket.lastAtMs ?? Date.now());
    bucket.flushing = (async () => {
      try {
        const joins = guilds.get(guildKey) ?? items.map(i => i.entry);
        let counts = { allow: 0, challenge: 0, review: 0, block: 0, unknown: 0 };
        let maxCoordinationRisk = 0;
        let passCoordinatedCount = 0;
        let batchCoordinatedCount = 0;
        try {
          const accountsWithMeta = membersToAccounts(joins, now);
          const accounts = accountsWithMeta.map(({ _meta, ...clean }) => clean);
          const batch = fullAssess(accounts);
          const byId = new Map((batch.assessments ?? [])
            .map(a => [a.accountId, a]));
          for (const item of items) {
            const assessment = byId.get(item.entry.id)
              ?? fallbackAssessment(item.entry.id);
            // Same batch-factor rules as individual cards: factor
            // multiplies the coordination component only.
            const applied = item.guards
              ? applyContext(assessment, item.batchContext,
                  item.guards, item.passResult)
              : applyBatchFactor(
                  { ...assessment,
                    recommendedAction: mergePassAction(
                      assessment, item.passResult) },
                  item.batchContext?.factor ?? 1);
            const action = applied.assessment.recommendedAction;
            counts[Object.hasOwn(counts, action) ? action : 'unknown']++;
            maxCoordinationRisk = Math.max(maxCoordinationRisk,
              applied.assessment.coordinationRisk ?? 0);
            passCoordinatedCount = Math.max(passCoordinatedCount,
              item.passResult?.coordinatedCount ?? 0);
            batchCoordinatedCount = Math.max(batchCoordinatedCount,
              item.guards?.batch?.coordinatedCount ?? 0);
          }
        } catch {
          // Assessment failure must not lose the summary: fall back
          // to the cheap provisional actions counted at join time.
          counts = { allow: 0, challenge: 0, review: 0, block: 0, unknown: 0 };
          for (const item of items) {
            counts[Object.hasOwn(counts, item.provisionalAction)
              ? item.provisionalAction : 'unknown']++;
          }
        }
        if (overflowCount > 0) counts.unknown += overflowCount;
        const card = buildBurstSummaryCard({
          total: items.length + overflowCount,
          counts,
          coordinatedCount: items.length,
          passCoordinatedCount,
          batchCoordinatedCount,
          maxCoordinationRisk,
          sampleNames: items.map(i => i.displayName),
          windowSeconds: Math.max(1, Math.round(
            ((bucket.lastAtMs ?? now) - (bucket.firstAtMs ?? now)) / 1000)),
          ...(recheckScheduler.enabled
            ? { recheck: { status: 'provisional' } } : {}),
          batchContext: items.find(i => i.batchContext?.activity?.matched)
            ?.batchContext ?? items[0]?.batchContext ?? null
        }, now, lang);
        // Aggregated into the post-queue overflow summary is NOT
        // posted yet (audit round 4): carry the pending proofs on
        // the summary card so they commit only when that summary
        // actually posts, and release if it ultimately fails.
        attachProofCallbacks(card,
          [...items.map(i => i.passResult), ...overflowPassResults], now);
        const result = await postCard(card);
        if (postSucceeded(result) || postAggregated(result)) {
          bucket.retries = 0;
          stats.summariesPosted++;
          for (const item of items) {
            item.entry.cardState = postAggregated(result)
              ? 'aggregated' : 'posted';
            if (!postAggregated(result)) {
              commitPassProof(item.passResult, now);
            }
          }
          if (!postAggregated(result)) {
            for (const r of overflowPassResults) {
              commitPassProof(r, now);
            }
          }
          for (const item of items) {
            if (!epochCurrent(guildKey, bucket.epoch ?? null)) break;
            await postRetroAlert(
              item.passResult, postCard, now, item.guards, item.entry.id);
          }
          safeLog(t(lang, `[VERANTH] Burst summary posted: ${items.length + overflowCount} joins combined into one card (advice only)`, `[VERANTH] 加入爆量摘要已貼：${items.length + overflowCount} 人合併一張卡（只建議不執行）`));
          scheduleMemorySave(now);
          return { ok: true, total: items.length + overflowCount, counts, aggregated: postAggregated(result) };
        }
        // A stale-generation refusal is final (written by Muse):
        // the guild was disabled/deleted/re-set-up while the
        // summary was queued, so the batch is dropped and its
        // proofs released instead of being kept for a retry that
        // would resurrect it after the admin turned VERANTH off.
        const staleDrop = result?.reason === 'guild-epoch-stale'
          || result?.reason === 'guild-disabled'
          || !epochCurrent(guildKey, bucket.epoch ?? null);
        if (staleDrop) {
          for (const item of items) {
            item.entry.cardState = 'failed';
            releasePassProof(item.passResult, now);
          }
          for (const r of overflowPassResults) {
            releasePassProof(r, now);
          }
          scheduleMemorySave(now);
          return {
            ok: false, dropped: true, reason: 'guild-epoch-stale',
            total: items.length + overflowCount, counts
          };
        }
        // Summary failed: bounded retry with backoff (route 1).
        const dropped = burstSummaryFailed(guildKey, bucket, items,
          overflowCount, overflowPassResults, now);
        return {
          ok: false, dropped,
          ...(dropped ? { reason: 'burst-summary-retries-exhausted' } : {}),
          total: items.length + overflowCount, counts
        };
      } catch {
        for (const item of items) item.entry.cardState = 'failed';
        if (!epochCurrent(guildKey, bucket.epoch ?? null)) {
          for (const item of items) releasePassProof(item.passResult, now);
          for (const r of overflowPassResults) {
            releasePassProof(r, now);
          }
          scheduleMemorySave(now);
          return {
            ok: false, dropped: true, reason: 'guild-epoch-stale',
            total: items.length + overflowCount
          };
        }
        const dropped = burstSummaryFailed(guildKey, bucket, items,
          overflowCount, overflowPassResults, now);
        return {
          ok: false, dropped,
          ...(dropped ? { reason: 'burst-summary-retries-exhausted' } : {}),
          total: items.length + overflowCount
        };
      } finally {
        bucket.flushing = null;
        // Identity check (written by Muse): a newer generation's
        // bucket may have replaced this one in the map while the
        // flush was in flight; deleting by key would drop it.
        if (!bucket.items.length
            && burstBuckets.get(guildKey) === bucket) {
          burstBuckets.delete(guildKey);
        }
      }
    })();
    return bucket.flushing;
  }

  async function flushBurst(postCard = null, nowMs = Date.now()) {
    const results = [];
    for (const guildKey of [...burstBuckets.keys()]) {
      results.push(await flushBurstBucket(guildKey, postCard, nowMs));
    }
    return results;
  }

  function pendingRestoredEntries(exceptId = null) {
    const pending = [];
    for (const [guildKey, joins] of guilds) {
      for (const entry of joins) {
        if (entry.restored && entry.id !== exceptId
            && (entry.cardState === 'pending'
              || entry.cardState === 'failed')) {
          pending.push({ guildKey, entry });
        }
      }
    }
    return pending;
  }

  /**
   * Repost cards that failed before a restart (memory file only):
   * restored entries persisted as cardState 'pending' get their card
   * now that a postCard exists. Raw names were never stored, so the
   * card says so and names the user id. A large pending set becomes
   * one burst summary instead of a flood.
   */
  function repostPending(postCard, nowMs = Date.now(), { exceptId = null } = {}) {
    if (typeof postCard !== 'function') {
      return Promise.reject(new TypeError(
        'createJoinTracker.repostPending requires a postCard function'));
    }
    if (repostInFlight) return repostInFlight;
    const pending = pendingRestoredEntries(exceptId);
    if (!pending.length) return Promise.resolve({ reposted: 0, pending: 0 });
    const now = effectiveNow(nowMs);
    repostInFlight = (async () => {
      let reposted = 0;
      try {
        const byGuild = new Map();
        for (const item of pending) {
          if (!byGuild.has(item.guildKey)) byGuild.set(item.guildKey, []);
          byGuild.get(item.guildKey).push(item.entry);
        }
        for (const [guildKey, entries] of byGuild) {
          const joins = guilds.get(guildKey) ?? entries;
          const accountsWithMeta = membersToAccounts(joins, now);
          const accounts = accountsWithMeta.map(({ _meta, ...clean }) => clean);
          let byId = new Map();
          try {
            byId = new Map((fullAssess(accounts).assessments ?? [])
              .map(a => [a.accountId, a]));
          } catch { /* provisional review below */ }
          if (entries.length >= burstThresholdJoins) {
            const counts = { allow: 0, challenge: 0, review: 0, block: 0, unknown: 0 };
            let maxCoordinationRisk = 0;
            for (const entry of entries) {
              const assessment = byId.get(entry.id)
                ?? fallbackAssessment(entry.id);
              counts[Object.hasOwn(counts, assessment.recommendedAction)
                ? assessment.recommendedAction : 'unknown']++;
              maxCoordinationRisk = Math.max(maxCoordinationRisk,
                assessment.coordinationRisk ?? 0);
            }
            const result = await postCard(buildBurstSummaryCard({
              total: entries.length, counts,
              coordinatedCount: entries.length, maxCoordinationRisk,
              sampleNames: entries.map(e => t(lang, `User ID ${e.id}`, `使用者 ID ${e.id}`))
            }, now, lang));
            if (postSucceeded(result) || postAggregated(result)) {
              for (const entry of entries) {
                entry.cardState = postAggregated(result)
                  ? 'aggregated' : 'posted';
                entry.restored = false;
                reposted++;
              }
              stats.summariesPosted++;
            }
            continue;
          }
          for (const entry of entries) {
            const account = accountsWithMeta.find(a => a.id === entry.id);
            const assessment = byId.get(entry.id)
              ?? fallbackAssessment(entry.id);
            const member = {
              ...entry.member,
              user: {
                ...entry.member.user,
                username: entry.member.user.username
                  || t(lang, `User ID ${entry.id}`, `使用者 ID ${entry.id}`)
              }
            };
            const cardAccount = {
              ...(account ?? memberToAccount(member, joins, now)),
              displayName: t(lang, `(reposted after restart; original name not stored) User ID ${entry.id}`, `（重啟後補貼，原始名字未保存）使用者 ID ${entry.id}`)
            };
            // Same guards as a live join (audit round 3): a restored
            // batch must not repost as allow just because the bot
            // restarted, and the human/bot Pass notice still applies.
            const guards = joinGuards(member, joins, now, null, guildKey);
            const finalAssessment = {
              ...assessment,
              recommendedAction: applyGuardFloors(
                assessment.recommendedAction, guards),
              ...(guards.passNotice ? { passNotice: guards.passNotice } : {}),
              ...(guards.batch ? { batchCoordination: guards.batch } : {})
            };
            const result = await postCard(
              buildCard(member, cardAccount, finalAssessment, now, null, lang));
            if (postSucceeded(result) || postAggregated(result)) {
              entry.cardState = postAggregated(result)
                ? 'aggregated' : 'posted';
              entry.restored = false;
              reposted++;
            } else {
              entry.cardState = 'failed'; // stays pending on disk
            }
          }
        }
      } catch {
        // Entries keep their pending/failed state and retry later.
      } finally {
        stats.repostedCards += reposted;
        scheduleMemorySave(now);
        repostInFlight = null;
      }
      return { reposted, pending: pendingRestoredEntries(exceptId).length };
    })();
    return repostInFlight;
  }

  async function handle(member, postCard, nowMs = Date.now()) {
    if (typeof postCard !== 'function') {
      throw new TypeError('createJoinTracker.handle requires a postCard function');
    }
    if (!shouldHandleMember(member).ok) return null; // malformed payload: no card, no state
    const now = effectiveNow(nowMs);
    if (lastSweepAtMs == null) lastSweepAtMs = now;
    handlesSinceSweep++;
    if (now - lastSweepAtMs >= 60000 || handlesSinceSweep >= 64) sweep(now);

    const guildKey = String(member.guild_id ?? '').slice(0, 32);
    const userId = String(member.user.id);
    // Capture the guild generation before any await (written by
    // Muse). Every later effect of this join — tracker memory,
    // burst bucket, card, recheck, audit, retro alert — re-checks
    // it, so a disable/delete/removal/re-setup that lands while
    // this join is in flight cannot be undone by it.
    const epoch = captureEpoch(guildKey);
    // Cards that failed before a restart are reposted as soon as a
    // postCard exists (first join after restart, or bot start).
    if (pendingRestoredEntries(userId).length) {
      await repostPending(postCard, now, { exceptId: userId });
      if (!epochCurrent(guildKey, epoch)) return null;
    }
    // A stale burst bucket flushes before this join is judged alone.
    const staleBucket = burstBuckets.get(guildKey);
    if (staleBucket?.items.length
        && now - (staleBucket.lastAtMs ?? now) > BURST_WINDOW_MS) {
      await flushBurstBucket(guildKey, postCard, now);
      if (!epochCurrent(guildKey, epoch)) return null;
    }
    let joins;
    if (guilds.has(guildKey)) {
      joins = guilds.get(guildKey);
      guilds.delete(guildKey); // LRU refresh
      guilds.set(guildKey, joins);
    } else {
      if (guilds.size >= MAX_TRACKED_GUILDS) {
        sweep(now);
        while (guilds.size >= MAX_TRACKED_GUILDS) {
          // Fair eviction (route 1): evict the guild holding the
          // FEWEST tracked joins (ties: least recently used), not
          // simply the LRU guild. Churning many one-join guilds
          // used to evict a victim guild's whole 300-join cohort
          // memory; now the churn guilds evict each other first.
          let victimKey = null;
          let victimSize = Infinity;
          for (const [key, list] of guilds) {
            if (list.length < victimSize) {
              victimKey = key;
              victimSize = list.length;
              if (victimSize <= 1) break;
            }
          }
          guilds.delete(victimKey);
        }
      }
      joins = [];
      guilds.set(guildKey, joins);
    }
    pruneJoins(joins, now, pruneOptions);

    const eventKey = joinedAtKey(member, now);
    const existingIdx = joins.findIndex(j => j.id === userId);
    let entry = null;
    if (existingIdx >= 0) {
      const existing = joins[existingIdx];
      const sameEvent = eventKey && existing.eventKey
        ? eventKey === existing.eventKey : null;
      const duplicate = sameEvent === true
        || (sameEvent === null && now - existing.joinedAtMs < DEDUPE_WINDOW_MS);
      if (duplicate) {
        // One card is enough — unless the first attempt failed or
        // was still pending across a restart, in which case this
        // replay is the retry opportunity.
        if (existing.cardState !== 'failed'
            && !(existing.restored && existing.cardState === 'pending')) {
          return null;
        }
        entry = existing;
        entry.member = trimMember(member);
        entry.username = entry.member.user.username;
        entry.restored = false;
        delete entry.restoredTraits;
      } else {
        joins.splice(existingIdx, 1); // left and rejoined: replace, don't duplicate ids in batch
      }
    }
    if (!entry) {
      const trimmed = trimMember(member);
      entry = {
        id: userId, username: trimmed.user.username,
        joinedAtMs: now, member: trimmed, eventKey, cardState: 'pending'
      };
      joins.push(entry);
      pruneJoins(joins, now, pruneOptions);
      if (guildKey === String(memory?.guildId ?? guildKey)) {
        scheduleMemorySave(now);
      }
    }
    entry.cardState = 'pending';

    try {
      // Cheap pre-check BEFORE any full assessment: burst joins (or
      // a saturated card queue) aggregate into a summary instead of
      // paying a full batch assessment + card per join.
      const precheck = cheapJoinPrecheck(member, joins, now, {
        windowMs: BURST_WINDOW_MS
      });
      let queueDepth = 0;
      try {
        queueDepth = typeof getQueueDepth === 'function'
          ? getQueueDepth() : postQueueDepth;
      } catch { queueDepth = 0; }
      const bursting = precheck.joinsInWindow >= burstThresholdJoins
        || queueDepth >= BURST_QUEUE_DEPTH;
      // S-tier batch context: assess against this server's baseline
      // BEFORE observing this join into it (a raid is never compared
      // against itself); a replayed/retry join is assess-only so it
      // is never counted twice.
      const batchContext = entry.batchObserved
        ? batchCtx.assessOnly({
            guildId: guildKey, member, joins, nowMs: now })
        : batchCtx.assessJoin({
            guildId: guildKey, member, joins, nowMs: now });
      entry.batchObserved = true;
      if (bursting) {
        const passResult = evaluatePass(member, userId, guildKey, now, joins);
        entry.passVerified = passResult?.proofVerified === true;
        const guards = joinGuards(member, joins, now, passResult, guildKey);
        recordBatchJoin(member, userId, guildKey, now, passResult);
        const provisionalBase = {
          accountId: userId,
          recommendedAction: precheck.provisionalAction,
          trustScore: 0, automationRisk: 0,
          coordinationRisk: precheck.suspiciousTraits >= 3 ? 70 : 40,
          confidence: 30
        };
        const provisionalApplied = applyContext(
          provisionalBase, batchContext, guards, passResult);
        const provisional = {
          ...provisionalApplied.assessment,
          batchContext,
          ...(recheckScheduler.enabled
            ? { recheck: { status: 'provisional' } } : {}),
          reasons: [{
            code: 'burst-aggregated',
            text: t(lang, 'Join burst in progress; this person is combined into the burst summary card instead of an individual card.', '加入爆量中，這個人合併進爆量摘要卡，沒有逐張貼卡。')
          }, ...guardReasons(guards)],
          burstAggregated: true,
          ...(guards.passNotice ? { passNotice: guards.passNotice } : {}),
          ...(guards.batch ? { batchCoordination: guards.batch } : {}),
          ...(passResult ? {
            pass: passSection(passResult, {
              officialNameWarning: guards.officialNameWarning
            })
          } : {})
        };
        let bucket = burstBuckets.get(guildKey);
        if (bucket && (bucket.epoch ?? null) !== epoch) {
          // Leftover bucket from a previous generation (written by
          // Muse): its joins belong to the old setup and must
          // never post under the new one. Drop them (proofs
          // released) instead of merging generations. A bucket
          // still flushing keeps its own object; its flush result
          // is dropped by the stale-generation path.
          if (bucket.timer) {
            clearTimeoutImpl(bucket.timer);
            bucket.timer = null;
          }
          if (!bucket.flushing) {
            for (const item of bucket.items) {
              item.entry.cardState = 'failed';
              releasePassProof(item.passResult, now);
            }
            for (const r of bucket.overflowPassResults ?? []) {
              releasePassProof(r, now);
            }
          }
          burstBuckets.delete(guildKey);
          bucket = null;
        }
        if (!bucket) {
          bucket = {
            items: [], firstAtMs: now, lastAtMs: now,
            postCard, timer: null, flushing: null, epoch
          };
          burstBuckets.set(guildKey, bucket);
        }
        if (!bucket.items.length) bucket.firstAtMs = now;
        bucket.lastAtMs = now;
        bucket.postCard = postCard;
        if (bucket.items.length >= BURST_BUCKET_MAX_ITEMS) {
          // Summary posting is failing while the raid continues:
          // count overflow instead of growing memory without bound.
          // The count lands in the next summary as unknown. The
          // pending proof still rides along (capped) so it commits
          // only when that summary actually posts.
          bucket.overflowCount = (bucket.overflowCount ?? 0) + 1;
          if (passResult?.pendingProof &&
              (bucket.overflowPassResults ??= []).length < 1000) {
            bucket.overflowPassResults.push(
              { pendingProof: passResult.pendingProof });
          }
        } else {
          bucket.items.push({
            entry, displayName: precheck.displayName,
            provisionalAction: provisional.recommendedAction,
            passResult, guards, joinedAtMs: now, batchContext
          });
        }
        entry.cardState = 'aggregated';
        stats.aggregatedJoins++;
        scheduleMemorySave(now);
        scheduleBurstTimer(guildKey, bucket);
        safeLog(`[VERANTH] ${sanitize(precheck.displayName)} → ` + t(lang, `burst-aggregated (${bucket.items.length} waiting for summary, advice only)`, `爆量聚合（${bucket.items.length} 人待摘要，只建議不執行）`) +
          guardLogSuffix(guards));
        scheduleRecheck({
          guildKey, userId, member: entry.member, entry, postCard,
          joinedAtMs: now, epoch,
          initial: {
            action: provisional.recommendedAction,
            coordinationRisk: provisional.coordinationRisk,
            cluster: clusterOf(provisional, guards)
          }
        });
        while (bucket.items.length >= burstBatchSize) {
          const flushed = await flushBurstBucket(guildKey, postCard, now);
          if (!flushed?.ok) break; // failed summary retries on timer
        }
        return provisional;
      }

      // One shared cohort computation for the whole batch (see
      // signals.js): per-join recomputation starved heartbeats in raids.
      const accountsWithMeta = membersToAccounts(joins, now);
      const account = accountsWithMeta.find(a => a.id === userId)
        ?? memberToAccount(member, joins, now);
      const accounts = accountsWithMeta.map(({ _meta, ...clean }) => clean);
      const batch = fullAssess(accounts);
      const assessment = batch.assessments.find(a => a.accountId === userId)
        ?? batch.assessments[batch.assessments.length - 1]
        ?? fallbackAssessment(userId);
      const passResult = evaluatePass(member, userId, guildKey, now, joins);
      entry.passVerified = passResult?.proofVerified === true;
      const guards = joinGuards(member, joins, now, passResult, guildKey);
      recordBatchJoin(member, userId, guildKey, now, passResult);
      const extraReasons = guardReasons(guards);
      const applied = applyContext(
        assessment, batchContext, guards, passResult);
      let finalAssessment = {
        ...applied.assessment,
        batchContext,
        ...(recheckScheduler.enabled
          ? { recheck: { status: 'provisional' } } : {}),
        ...(feedbackFor(guildKey, userId,
          applied.assessment.recommendedAction, applied.assessment)
          ? { feedback: feedbackFor(guildKey, userId,
              applied.assessment.recommendedAction,
              applied.assessment) } : {}),
        ...(extraReasons.length
          ? { reasons: [...(assessment.reasons ?? []), ...extraReasons] }
          : {}),
        ...(guards.passNotice ? { passNotice: guards.passNotice } : {}),
        ...(guards.batch ? { batchCoordination: guards.batch } : {}),
        ...(passResult ? {
          pass: passSection(passResult, {
            officialNameWarning: guards.officialNameWarning
          })
        } : {})
      };
      const card = attachProofCallbacks(
        buildCard(member, account, finalAssessment, now, null, lang), passResult, now);
      let result;
      try {
        result = await postCard(card);
      } catch (err) {
        releasePassProof(passResult, now); // failed post: proof reusable
        throw err;
      }
      const posted = postSucceeded(result);
      const aggregated = postAggregated(result);
      entry.cardState = posted ? 'posted' : aggregated ? 'aggregated' : 'failed';
      // Aggregated is not posted: the overflow summary commits the
      // proof when it actually posts (attachProofCallbacks).
      if (posted) commitPassProof(passResult, now);
      else if (!aggregated) releasePassProof(passResult, now);
      if (posted || aggregated) {
        scheduleRecheck({
          guildKey, userId, member: entry.member, entry, postCard,
          joinedAtMs: now, epoch,
          initial: {
            action: finalAssessment.recommendedAction,
            coordinationRisk: finalAssessment.coordinationRisk,
            cluster: clusterOf(finalAssessment, guards)
          }
        });
        // Audit sampling records feedback state: skip it when the
        // generation moved during the card post (written by
        // Muse), so a disable/delete is not followed by new
        // per-guild records from this older join.
        if (epochCurrent(guildKey, epoch)) {
          await maybeAudit({
            guildKey, userId, displayName: account.displayName,
            action: finalAssessment.recommendedAction,
            assessment: finalAssessment, postCard, now
          });
        }
      }
      if (epochCurrent(guildKey, epoch)) {
        await postRetroAlert(passResult, postCard, now, guards, userId);
      }
      scheduleMemorySave(now);
      safeLog(`[VERANTH] ${sanitize(account.displayName)} → ${sanitize(finalAssessment.recommendedAction, 32)}` +
        t(lang, ` (trust ${Math.round(finalAssessment.trustScore ?? 0)}, advice only)`, `（信任 ${Math.round(finalAssessment.trustScore ?? 0)}，只建議不執行）`) +
        guardLogSuffix(guards));
      return finalAssessment;
    } catch (err) {
      entry.cardState = 'failed'; // a replayed event may retry the card
      scheduleMemorySave(now);
      throw err;
    }
  }

  function prunedJoins(guildId) {
    const joins = guilds.get(String(guildId));
    if (!joins) return [];
    if (lastNowMs != null) {
      pruneJoins(joins, lastNowMs, pruneOptions);
      if (!joins.length) guilds.delete(String(guildId));
    }
    return joins;
  }

  return {
    handle,
    flushMemory,
    flushBurst,
    repostPending,
    pendingCount() { return pendingRestoredEntries().length; },
    burstPendingCount() {
      let n = 0;
      for (const bucket of burstBuckets.values()) {
        n += bucket.items.length + (bucket.overflowCount ?? 0);
      }
      return n;
    },
    stats() { return { ...stats }; },
    memoryEnabled: Boolean(memory),
    // S-tier surface (written by Muse): tests and bot stop drive
    // rechecks/summaries explicitly; production uses the timer.
    batchContext: batchCtx,
    feedbackStore: feedback,
    recheckEnabled: recheckScheduler.enabled,
    runDueRechecks(nowMs) { return recheckScheduler.runDue(nowMs); },
    flushRecheckSummaries,
    recheckPendingCount() { return recheckScheduler.pendingCount(); },
    stopRechecks() {
      recheckScheduler.stop();
      for (const bucket of recheckSummaries.values()) {
        if (bucket.timer) clearTimeoutImpl(bucket.timer);
      }
      recheckSummaries.clear();
    },
    reset() {
      if (memoryTimer) { clearTimeout(memoryTimer); memoryTimer = null; }
      for (const bucket of burstBuckets.values()) {
        if (bucket.timer) clearTimeoutImpl(bucket.timer);
      }
      burstBuckets.clear();
      guilds.clear();
      recheckScheduler.reset();
      for (const bucket of recheckSummaries.values()) {
        if (bucket.timer) clearTimeoutImpl(bucket.timer);
      }
      recheckSummaries.clear();
      recheckExpiryByGuild.clear();
      summaryDeduper.reset();
      batchCtx.resetMemory();
      lastNowMs = null;
      lastSweepAtMs = null;
      handlesSinceSweep = 0;
      stats.fullAssessments = 0;
      stats.aggregatedJoins = 0;
      stats.summariesPosted = 0;
      stats.repostedCards = 0;
      stats.rechecksRun = 0;
      stats.recheckCardsPosted = 0;
      stats.auditCardsPosted = 0;
    },
    size(guildId = '') { return prunedJoins(guildId).length; },
    joins(guildId = '') { return [...prunedJoins(guildId)]; },
    guildCount() { return guilds.size; },
    /**
     * Forget one guild's RAM join memory and any pending burst
     * summary (official mode GUILD_DELETE / delete-data, written by
     * Muse). The optional memory file is NOT touched here: official
     * mode has none, and self-hosted deletion stays an operator
     * file decision. Returns true when anything was held.
     */
    deleteGuild(guildId) {
      const key = String(guildId ?? '');
      // Invalidate the generation first (written by Muse): work
      // captured before this deletion that is still in flight (a
      // join handle awaiting its card, a burst flush, a recheck
      // about to schedule) re-checks the epoch and drops itself
      // instead of resurrecting memory or cards afterwards.
      try { epochs?.bump(key); } catch { /* guard is best-effort here; cancellation below still runs */ }
      // Pending rechecks/summaries for this guild die with its join
      // memory (disable/delete-data/GUILD_DELETE): no card may post
      // for a guild that paused or deleted its setup. Baseline,
      // activity and feedback records are deleted separately by
      // createBot's onDeleteGuild (delete-data only, not disable).
      let held = false;
      if (recheckScheduler.cancelGuild(key) > 0) held = true;
      for (const [summaryKey, bucket] of [...recheckSummaries]) {
        if (summaryKey.startsWith(`${key}:`)) {
          if (bucket.timer) clearTimeoutImpl(bucket.timer);
          recheckSummaries.delete(summaryKey);
          held = true;
        }
      }
      recheckExpiryByGuild.delete(key);
      held = guilds.delete(key) || held;
      const bucket = burstBuckets.get(key);
      if (bucket) {
        if (bucket.timer) clearTimeoutImpl(bucket.timer);
        burstBuckets.delete(key);
        held = true;
      }
      return held;
    }
  };
}

const defaultTracker = createJoinTracker();
export function handleMemberAdd(member, postCard, nowMs = Date.now()) {
  return defaultTracker.handle(member, postCard, nowMs);
}
export function resetRecentJoins() { defaultTracker.reset(); }

// --- card posting: bounded serial queue + circuit breaker + nonce ---
let postQueueTail = Promise.resolve();
let postQueueDepth = 0;
// Per-channel queued-card counts (route 1): the global queue cap
// alone let one guild fill all 50 slots while every other guild's
// cards aggregated into summaries. A channel may hold at most
// MAX_QUEUED_CARDS_PER_CHANNEL queued cards; its excess aggregates
// into its own overflow summary, leaving room for other guilds.
const queuedByChannel = new Map(); // channelId -> queued count
const postBreakers = new Map(); // channelId -> {untilMs, status, message}
let nonceCounter = 0;
const lastPrivacyLog = new Map(); // channelId -> {atMs, message}
// Queue overflow is aggregated per channel into ONE summary card
// posted as soon as the queue drains — never silently dropped.
// Buckets are keyed per channel AND per guild generation (written
// by Muse): cards aggregated before a disable/delete/re-setup
// must not merge into, or post as, the next generation's summary.
const overflowBuckets = new Map(); // bucketKey -> {channelId, guard, count, samples, cfg, deps, firstAtMs, lastAtMs, scheduled}

/**
 * Generation guard carried in deps.postGuard (written by Muse):
 * { key, isCurrent() }. Official mode captures the guild epoch at
 * join time; the queue re-checks it at dequeue and on every POST
 * attempt, so checking `enabled` at enqueue time is no longer the
 * only line of defense. Absent guard (self-hosted) = old behavior.
 */
function postGuardOf(deps) {
  const guard = deps?.postGuard;
  if (!guard || typeof guard.isCurrent !== 'function') return null;
  return {
    key: String(guard.key ?? '').slice(0, 96),
    isCurrent: guard.isCurrent
  };
}
function postGuardCurrent(guard) {
  if (!guard) return true;
  try { return guard.isCurrent() === true; } catch { return false; }
}
function staleEpochResult(locale) {
  return {
    ok: false, status: null, attempts: 0, blocked: true,
    dropped: true, reason: 'guild-epoch-stale',
    message: t(locale,
      'This guild disabled, deleted, or re-ran its VERANTH setup after this card was queued; the card was dropped instead of posting.',
      '這張卡排隊後，這個伺服器已停用、刪除或重新設定 VERANTH；這張卡已捨棄，沒有貼出。')
  };
}
const overflowBucketKey = (channelId, guard) =>
  `${channelId}|${guard?.key ?? ''}`;

/** Current card-post queue depth (burst backpressure signal). */
export function cardPostQueueDepth() { return postQueueDepth; }
/** Cards currently waiting in overflow summaries (tests/diagnostics). */
export function cardOverflowPendingCount() {
  let n = 0;
  for (const bucket of overflowBuckets.values()) n += bucket.count;
  return n;
}
/** Overflow proof callbacks currently retained (tests/diagnostics).
 *  Capped by flushing a summary at MAX_OVERFLOW_CALLBACKS instead
 *  of growing without bound during a raid (v0.7.6). */
export const MAX_OVERFLOW_CALLBACKS = 100;
export function cardOverflowCallbackCount() {
  let n = 0;
  for (const bucket of overflowBuckets.values()) {
    n += bucket.callbacks?.length ?? 0;
  }
  return n;
}

/** Test/maintenance hook: forget breaker/overflow state. */
export function resetCardPostState() {
  postBreakers.clear();
  lastPrivacyLog.clear();
  for (const bucket of overflowBuckets.values()) {
    if (bucket.timer) clearTimeout(bucket.timer);
  }
  overflowBuckets.clear();
  resetChannelPrivacyCache();
}

/** LRU-capped set (route 1): per-channel breaker/privacy-log maps
 *  must not grow one entry per guild channel forever. */
function setCapped(map, key, value, cap = MAX_POST_BREAKERS) {
  map.delete(key);
  map.set(key, value);
  while (map.size > cap) map.delete(map.keys().next().value);
}

function makeNonce(deps) {
  if (typeof deps.nonce === 'string' && deps.nonce) return deps.nonce.slice(0, 25);
  nonceCounter = (nonceCounter + 1) % 1000000;
  let rand = '';
  try {
    rand = globalThis.crypto?.randomUUID?.().replace(/-/g, '').slice(0, 8) ?? '';
  } catch { rand = ''; }
  if (!rand) rand = Math.floor(Math.random() * 0xffffffff).toString(16);
  // Discord nonce: max 25 chars. Same nonce + enforce_nonce across
  // retries makes a retried POST unable to create a duplicate card.
  return `v${Date.now().toString(36)}-${nonceCounter.toString(36)}-${rand}`.slice(0, 25);
}

const clampOption = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
};

function overflowSample(card) {
  try {
    const embed = card.embeds?.[0] ?? {};
    const title = typeof embed.title === 'string' ? embed.title : '';
    const description = typeof embed.description === 'string'
      ? embed.description.split('\n')[0] : '';
    return sanitize(`${title} ${description}`.trim(), 80) || 'suggestion card';
  } catch { return 'suggestion card'; }
}

/** Enqueue the overflow summary for a bucket once the queue has
 *  room. The summary itself bypasses the overflow check (it IS the
 *  overflow), still passes the privacy guard, and a failed summary
 *  is re-bucketed with a loud log instead of vanishing. A bucket
 *  whose guild generation went stale (disable/delete/re-setup) is
 *  dropped instead, proofs released (written by Muse). */
function maybePostOverflowSummary(bucketKey, { force = false } = {}) {
  const bucket = overflowBuckets.get(bucketKey);
  if (!bucket || !bucket.count || bucket.scheduled) return;
  if (!postGuardCurrent(bucket.guard)) {
    overflowBuckets.delete(bucketKey);
    if (bucket.timer) { clearTimeout(bucket.timer); bucket.timer = null; }
    for (const cb of bucket.callbacks ?? []) {
      try { cb.onFailed?.(); } catch { /* release is best-effort */ }
    }
    if (typeof bucket.deps?.log === 'function') {
      try {
        bucket.deps.log(t(bucket.cfg.locale,
          `[VERANTH] Dropped a queue-overflow summary (${bucket.count} cards): the guild disabled, deleted, or re-ran its VERANTH setup.`,
          `[VERANTH] 已捨棄一張貼卡排隊溢出摘要（${bucket.count} 張）：伺服器已停用、刪除或重新設定 VERANTH。`));
      } catch { /* logging never breaks posting */ }
    }
    return;
  }
  const maxQueue = clampOption(bucket.deps.maxQueue, 1, 500, 50);
  // force: the callback cap was reached — one summary card in the
  // queue is cheaper than unbounded retained callbacks, and the
  // aggregated safety cards are summarized, never dropped.
  if (!force && postQueueDepth >= maxQueue) return; // retried on drain
  if (force && postQueueDepth >= 500) {
    // Hard ceiling (route 1): forced summaries from many channels
    // must not grow the serial queue without bound either. Keep
    // the bucket and retry shortly; callbacks stay retained.
    if (!bucket.timer) {
      bucket.timer = setTimeout(() => {
        bucket.timer = null;
        maybePostOverflowSummary(bucketKey, { force: true });
      }, 61000);
      bucket.timer.unref?.();
    }
    return;
  }
  bucket.scheduled = true;
  const { cfg, deps } = bucket;
  const total = bucket.count;
  const samples = bucket.samples;
  const windowSeconds = Math.max(1, Math.round(
    ((bucket.lastAtMs ?? Date.now()) - (bucket.firstAtMs ?? Date.now())) / 1000));
  const callbacks = bucket.callbacks ?? [];
  overflowBuckets.delete(bucketKey);
  const card = buildBurstSummaryCard({
    total, overflow: true, windowSeconds,
    counts: { unknown: total },
    sampleNames: samples
  }, Date.now(), cfg.locale);
  enqueueCardPost(cfg, card, deps, { isOverflowSummary: true })
    .then(result => {
      if (result.ok) {
        // The summary actually posted: only now do the aggregated
        // cards' pending proofs commit (audit round 4).
        for (const cb of callbacks) {
          try { cb.onPosted?.(); } catch { /* commit is best-effort */ }
        }
        return;
      }
      if (!result.ok) {
        if (result.reason === 'guild-epoch-stale'
            || !postGuardCurrent(bucket.guard)) {
          // Stale generation (written by Muse): final, no retry —
          // retrying would resurrect the summary after the admin
          // disabled/deleted the guild. Release the proofs.
          for (const cb of callbacks) {
            try { cb.onFailed?.(); } catch { /* release is best-effort */ }
          }
          return;
        }
        const errorLog = resolveLogger(deps.errorLog, console.error);
        errorLog(t(cfg.locale, `⚠️ The queue-overflow summary card (${total} cards combined) did not post: ${result.message ?? ''} Admins, watch joins from this period.`, `⚠️ 貼卡排隊溢出的摘要卡（${total} 張合併）沒有貼成功：${result.message ?? ''}請管理員留意這段時間的加入。`));
        // Re-bucket so a later drain retries instead of dropping.
        const retry = overflowBuckets.get(bucketKey) ?? {
          channelId: bucket.channelId, guard: bucket.guard,
          count: 0, samples: [], cfg, deps,
          firstAtMs: bucket.firstAtMs, lastAtMs: bucket.lastAtMs,
          scheduled: false
        };
        retry.count += total;
        retry.callbacks = [...callbacks, ...(retry.callbacks ?? [])];
        retry.samples = [...samples, ...retry.samples].slice(0, 10);
        retry.scheduled = false;
        retry.retries = (bucket.retries ?? 0) + 1;
        if (retry.retries <= 5) {
          overflowBuckets.set(bucketKey, retry);
          const timer = setTimeout(
            () => maybePostOverflowSummary(bucketKey), 61000);
          timer.unref?.();
        } else {
          errorLog(t(cfg.locale, `⚠️ The queue-overflow summary card (${total} cards combined) still cannot post after retries; admins, check the admin channel permissions and privacy settings.`, `⚠️ 貼卡排隊溢出的摘要卡（${total} 張合併）重試多次仍貼不出去，請管理員檢查管理員頻道權限與隱私設定。`));
          // Summary will never post: release the aggregated
          // proofs so a rejoin can present them again.
          for (const cb of callbacks) {
            try { cb.onFailed?.(); } catch { /* release is best-effort */ }
          }
        }
      }
    })
    .catch(() => {});
}

/**
 * Post one card, retrying 429/5xx/network with backoff. Never throws.
 * Immediately before posting (inside the serial queue, not at
 * enqueue time), the admin channel must pass the privacy guard
 * (channel-privacy.js): public or unverifiable means no card, and a
 * newer in-flight privacy verdict is awaited rather than posting on
 * a stale cached "private". Posts are serialized (a raid cannot
 * burst the REST rate limit), the queue is bounded, and overflow is
 * aggregated into a summary card instead of being dropped.
 * 401/403/404 trip a per-channel breaker so a deleted channel or
 * missing permission is reported once, not on every join. The
 * channel id is validated before it reaches a URL.
 */
export async function postToAdminChannel(config, card, deps = {}) {
  const errorLog = resolveLogger(deps.errorLog, console.error);
  if (config?.mode === 'official') {
    // Official mode has no single admin channel: cards post through
    // the per-guild channel from /veranth setup (synthesized
    // self-hosted config in createBot), never through this entry
    // point with the whole-bot config.
    const message = t(config?.locale,
      'Official mode posts cards to each guild\'s configured channel, not one admin channel; this card was not posted.',
      '官方模式把卡貼到各伺服器自己設定的頻道，不是單一管理員頻道；這張卡沒有貼出。');
    errorLog(t(config?.locale, `⚠️ Card post failed: ${message}`, `⚠️ 貼卡片失敗：${message}`));
    return { ok: false, status: null, attempts: 0, message };
  }
  let cfg;
  try {
    cfg = validateBotConfig(config);
  } catch (err) {
    errorLog(t(config?.locale, `⚠️ Card post failed: ${err.message}`, `⚠️ 貼卡片失敗：${err.message}`));
    return { ok: false, status: null, attempts: 0, message: err.message };
  }
  let cardValid = false;
  try {
    cardValid = Boolean(card) && typeof card === 'object' && !Array.isArray(card)
      && Array.isArray(card.embeds);
  } catch { cardValid = false; }
  if (!cardValid) {
    const message = t(cfg.locale, 'The card format is wrong; this is a program bug. Please open a GitHub issue with this line (never paste your token).', '卡片格式不對，這是程式問題，請到 GitHub 開 issue 回報這行（不要貼鑰匙）。');
    errorLog(t(cfg.locale, `⚠️ Card post failed: ${message}`, `⚠️ 貼卡片失敗：${message}`));
    return { ok: false, status: null, attempts: 0, message };
  }
  return enqueueCardPost(cfg, card, deps, {});
}

function enqueueCardPost(cfg, card, deps, { isOverflowSummary = false } = {}) {
  // Size guard at the posting boundary (written by Muse): builders
  // already guard, but no present or future caller may post a card
  // Discord would reject whole for crossing an embed limit (6000
  // total / per-field caps, emoji counted both ways). Normal cards
  // pass through unchanged.
  card = guardEmbedCard(card);
  const errorLog = resolveLogger(deps.errorLog, console.error);
  const nowFn = typeof deps.now === 'function' ? deps.now : Date.now;
  const safeNow = () => {
    try {
      const n = nowFn();
      return Number.isFinite(n) ? n : Date.now();
    } catch { return Date.now(); }
  };
  const breakerResult = () => {
    const breaker = postBreakers.get(cfg.channelId);
    if (!breaker || breaker.untilMs <= safeNow()) return null;
    return {
      ok: false, status: breaker.status, attempts: 0, suppressed: true,
      message: breaker.message + t(cfg.locale, ' (cooling down; card posting paused to avoid spam)', '（冷卻中，暫停貼卡，避免洗版）')
    };
  };
  // Generation guard (written by Muse): a card captured under a
  // stale guild epoch is dropped at enqueue, at dequeue, and on
  // every POST attempt — never aggregated into an overflow summary
  // that would post after the guild was disabled or deleted.
  const guard = postGuardOf(deps);
  if (!postGuardCurrent(guard)) {
    return Promise.resolve(staleEpochResult(cfg.locale));
  }
  const suppressed = breakerResult();
  // A 429 cooldown aggregates into the overflow summary instead of
  // losing the card: rate limiting is transient, unlike 401/403/404
  // config breakers which suppress (v0.7.6, Built with Muse).
  const rateLimited = suppressed?.status === 429;
  if (suppressed && !isOverflowSummary && !rateLimited) {
    return Promise.resolve(suppressed);
  }

  const maxQueue = clampOption(deps.maxQueue, 1, 500, 50);
  const maxPerChannel = clampOption(
    deps.maxQueuePerChannel, 1, 500, MAX_QUEUED_CARDS_PER_CHANNEL);
  const channelQueued = queuedByChannel.get(cfg.channelId) ?? 0;
  if (!isOverflowSummary && (rateLimited || postQueueDepth >= maxQueue
    || channelQueued >= maxPerChannel)) {
    // Overflow: aggregate into a summary card, never silently drop.
    // Bucketed per channel + generation (written by Muse) so a
    // stale generation's cards cannot ride the next one's summary.
    const now = safeNow();
    const bucketKey = overflowBucketKey(cfg.channelId, guard);
    let bucket = overflowBuckets.get(bucketKey);
    if (!bucket && overflowBuckets.size >= MAX_OVERFLOW_BUCKETS) {
      // Bucket cap (route 1): one bucket per channel+generation
      // across 10,000 guilds is itself unbounded state. Flush the
      // oldest bucket's summary to free a slot; if the queue
      // ceiling prevents even that, refuse loudly instead of
      // retaining state forever (proofs released, never silent).
      const oldestKey = overflowBuckets.keys().next().value;
      maybePostOverflowSummary(oldestKey, { force: true });
      if (overflowBuckets.size >= MAX_OVERFLOW_BUCKETS) {
        errorLog(t(cfg.locale, '⚠️ Card queue overflow capacity is full across all servers; this card could not be aggregated and was not posted. Admins, watch joins from this period.', '⚠️ 所有伺服器的貼卡溢出容量已滿；這張卡無法合併摘要，也沒有貼出。請管理員留意這段時間的加入。'));
        try { card.__veranthOnFailed?.(); } catch { /* best effort */ }
        return Promise.resolve({
          ok: false, status: null, attempts: 0, dropped: true,
          aggregated: false, reason: 'overflow-capacity-full',
          message: t(cfg.locale, 'Card queue overflow capacity is full; card not posted.', '貼卡溢出容量已滿，建議卡沒有貼出。')
        });
      }
    }
    if (!bucket) {
      bucket = {
        channelId: cfg.channelId, guard,
        count: 0, samples: [], cfg, deps,
        firstAtMs: now, lastAtMs: now, scheduled: false
      };
      overflowBuckets.set(bucketKey, bucket);
      errorLog(t(cfg.locale, '⚠️ Card queue is full (joins too dense): overflow cards will be combined into one summary card and posted automatically once the queue drains; nothing is dropped.', '⚠️ 貼卡排隊已滿（加入太密集）：溢出的建議卡會合併成一張摘要卡，排隊消化後自動貼出，不會被丟掉。'));
    }
    bucket.count++;
    bucket.lastAtMs = now;
    bucket.cfg = cfg;
    bucket.deps = deps;
    bucket.guard = guard;
    if (typeof card.__veranthOnPosted === 'function' ||
        typeof card.__veranthOnFailed === 'function') {
      (bucket.callbacks ??= []).push({
        onPosted: card.__veranthOnPosted,
        onFailed: card.__veranthOnFailed
      });
    }
    if (bucket.samples.length < 10) bucket.samples.push(overflowSample(card));
    if (rateLimited && !bucket.timer) {
      const breaker = postBreakers.get(cfg.channelId);
      const waitMs = Math.max(250,
        (breaker?.untilMs ?? now) - now + 250);
      bucket.timer = setTimeout(() => {
        bucket.timer = null;
        maybePostOverflowSummary(bucketKey, { force: true });
      }, Math.min(waitMs, 61000));
      bucket.timer.unref?.();
    }
    if ((bucket.callbacks?.length ?? 0) >= MAX_OVERFLOW_CALLBACKS) {
      maybePostOverflowSummary(bucketKey, { force: true });
    }
    return Promise.resolve({
      ok: false, status: null, attempts: 0,
      dropped: false, aggregated: true, overflow: true,
      summaryScheduled: true,
      message: t(cfg.locale, 'Card queue is full; this card was combined into the overflow summary and will post shortly.', '貼卡排隊已滿，這張卡已合併進溢出摘要卡，稍後自動貼出。')
    });
  }

  postQueueDepth++;
  queuedByChannel.set(cfg.channelId,
    (queuedByChannel.get(cfg.channelId) ?? 0) + 1);
  const run = async () => {
    try {
      // Dequeue generation re-check (written by Muse): the card
      // may have waited in the queue while an admin disabled or
      // deleted the guild; enqueue-time checks cannot see that.
      if (!postGuardCurrent(guard)) return staleEpochResult(cfg.locale);
      const stillSuppressed = breakerResult();
      if (stillSuppressed) return stillSuppressed;
      // Re-verify privacy immediately before posting: a FORCED
      // fresh check with cache TTL 0 on every post (audit round
      // 4, written by Muse — the old 2s posting cache let a
      // channel turned public keep receiving cards inside the
      // cache window). A caller asking for a cache cannot widen
      // the posting window; the sequence guard in
      // channel-privacy.js still voids stale verdicts.
      const logPrivacyBlock = privacy => {
        // Fail closed, but do not spam the log on every join in a raid:
        // repeat the same warning at most once a minute per channel.
        const nowMs = safeNow();
        const last = lastPrivacyLog.get(cfg.channelId);
        if (!last || last.message !== privacy.message
          || nowMs - last.atMs >= 60000 || nowMs < last.atMs) {
          setCapped(lastPrivacyLog, cfg.channelId,
            { atMs: nowMs, message: privacy.message });
          errorLog(privacy.message);
        }
      };
      const privacy = await checkAdminChannelPrivacy(cfg, {
        ...deps, forcePrivacyCheck: true, privacyCacheTtlMs: 0
      });
      // The privacy GET is an await too: re-check the generation
      // before any POST is attempted (written by Muse).
      if (!postGuardCurrent(guard)) return staleEpochResult(cfg.locale);
      if (!privacy.ok) {
        if (privacy.reason === 'rate-limited') {
          setCapped(postBreakers, cfg.channelId, {
            untilMs: safeNow() + clampOption(
              privacy.retryAfterMs, 1000, 60000, 5000),
            status: 429, message: privacy.message
          });
        }
        logPrivacyBlock(privacy);
        return {
          ok: false, status: null, attempts: 0, blocked: true,
          reason: privacy.reason, message: privacy.message, privacy
        };
      }
      // Every POST retry re-checks privacy with a forced fresh check
      // (audit round 3, written by Muse): backoff can span the
      // moment an admin makes the channel public, and a retry must
      // never post on the pre-public verdict. The sequence guard in
      // channel-privacy.js voids a stale result that resolves after
      // a newer check, so a late "private" cannot reopen posting.
      const rawFetch = deps.fetchImpl ?? globalThis.fetch;
      let postAttempts = 0;
      let retryPrivacyBlock = null;
      let epochBlock = false;
      const guardedFetch = typeof rawFetch !== 'function' ? rawFetch
        : async (url, opts = {}) => {
          if ((opts?.method ?? 'GET') === 'POST') {
            postAttempts++;
            // Every POST attempt (first and retries) re-checks the
            // guild generation (written by Muse): retry backoff
            // can span a disable/delete, and the retry must not
            // post into a guild that was just turned off.
            if (!postGuardCurrent(guard)) {
              epochBlock = true;
              return {
                ok: false, status: 403,
                headers: { get: () => null },
                json: async () => ({}),
                clone() { return { json: async () => ({}) }; }
              };
            }
            if (postAttempts > 1) {
              const recheck = await checkAdminChannelPrivacy(cfg, {
                ...deps, fetchImpl: rawFetch, forcePrivacyCheck: true
              });
              if (!recheck.ok) {
                retryPrivacyBlock = recheck;
                // Non-retryable synthetic response; intercepted below
                // so it neither trips the breaker nor misreports 403.
                return {
                  ok: false, status: 403,
                  headers: { get: () => null },
                  json: async () => ({}),
                  clone() { return { json: async () => ({}) }; }
                };
              }
            }
          }
          return rawFetch(url, opts);
        };
      const result = await postJsonWithRetry({
        fetchImpl: guardedFetch,
        url: `${API}/channels/${cfg.channelId}/messages`,
        token: cfg.token,
        body: { ...card, nonce: makeNonce(deps), enforce_nonce: true },
        sleep: deps.sleep,
        random: deps.random,
        timeoutMs: deps.timeoutMs,
        maxRetries: deps.maxRetries,
        locale: cfg.locale
      });
      if (epochBlock) {
        return {
          ...staleEpochResult(cfg.locale),
          attempts: Math.max(0, result.attempts - 1)
        };
      }
      if (retryPrivacyBlock) {
        logPrivacyBlock(retryPrivacyBlock);
        return {
          ok: false, status: null,
          attempts: Math.max(0, result.attempts - 1),
          blocked: true, reason: retryPrivacyBlock.reason,
          message: retryPrivacyBlock.message, privacy: retryPrivacyBlock
        };
      }
      if (result.ok) {
        postBreakers.delete(cfg.channelId);
      } else if (result.status === 429) {
        setCapped(postBreakers, cfg.channelId, {
          untilMs: safeNow() + clampOption(
            result.retryAfterMs, 1000, 60000, 5000),
          status: 429, message: result.message
        });
      } else if ([401, 403, 404].includes(result.status)) {
        const cooldownMs = clampOption(deps.breakerCooldownMs, 0, 600000, 60000);
        if (cooldownMs > 0) {
          setCapped(postBreakers, cfg.channelId, {
            untilMs: safeNow() + cooldownMs,
            status: result.status,
            message: result.message
          });
        }
      }
      if (!result.ok) errorLog(t(cfg.locale, `⚠️ Card post failed: ${result.message}`, `⚠️ 貼卡片失敗：${result.message}`));
      return result;
    } catch (err) {
      const message = t(cfg.locale, `Card post failed (${String(err?.message ?? 'unknown').slice(0, 120)}).`, `貼卡片失敗（${String(err?.message ?? 'unknown').slice(0, 120)}）。`);
      errorLog(`⚠️ ${message}`);
      return { ok: false, status: null, attempts: 0, message };
    } finally {
      postQueueDepth--;
      const remaining = (queuedByChannel.get(cfg.channelId) ?? 1) - 1;
      if (remaining > 0) queuedByChannel.set(cfg.channelId, remaining);
      else queuedByChannel.delete(cfg.channelId);
      // Queue drained a slot: overflow summaries may now post
      // (route 1: every channel's bucket, not only this card's —
      // a bucket whose guild never joins again used to sit
      // forever while other guilds' posts drained the queue.
      // Stale-generation buckets are dropped inside
      // maybePostOverflowSummary; stop once the queue refills).
      for (const bucketKey of [...overflowBuckets.keys()]) {
        if (postQueueDepth >= 50) break;
        maybePostOverflowSummary(bucketKey);
      }
    }
  };
  const queued = postQueueTail.then(run, run);
  postQueueTail = queued.then(() => {}, () => {});
  return queued;
}

/**
 * Gateway client with heartbeat-ACK zombie detection, session resume
 * (op 6), op 7/op 9 handling, and exponential backoff + jitter.
 * All side effects are injectable for tests.
 */
export function createBot(config, deps = {}) {
  const cfg = validateBotConfig(config);
  const WebSocketImpl = deps.WebSocketImpl ?? globalThis.WebSocket;
  if (typeof WebSocketImpl !== 'function') {
    throw new Error(t(cfg.locale, 'This Node version has no built-in WebSocket; run the bot with Node 22 or newer.', '這個 Node 版本沒有內建 WebSocket，請用 Node 22 以上版本執行 bot。'));
  }
  const setTimeoutImpl = typeof deps.setTimeoutImpl === 'function' ? deps.setTimeoutImpl : setTimeout;
  const clearTimeoutImpl = typeof deps.clearTimeoutImpl === 'function' ? deps.clearTimeoutImpl : clearTimeout;
  const setIntervalImpl = typeof deps.setIntervalImpl === 'function' ? deps.setIntervalImpl : setInterval;
  const clearIntervalImpl = typeof deps.clearIntervalImpl === 'function' ? deps.clearIntervalImpl : clearInterval;
  const random = typeof deps.random === 'function' ? deps.random : Math.random;
  const nowFn = typeof deps.now === 'function' ? deps.now : Date.now;
  const safeNow = () => {
    try {
      const n = nowFn();
      return Number.isFinite(n) ? n : Date.now();
    } catch { return Date.now(); }
  };
  const log = resolveLogger(deps.log, console.log);
  const errorLog = resolveLogger(deps.errorLog, console.error);
  const exit = typeof deps.exit === 'function' ? deps.exit : (code => process.exit(code));
  // Official multi-guild mode (written by Muse): per-guild settings
  // from the guild store, one join tracker per card language (each
  // tracker already isolates cohorts by guild id), no memory file,
  // no Pass registry — config.js refuses those settings here. A
  // corrupt guild store throws out of createBot: fail closed at
  // startup instead of forgetting every guild's setup.
  const official = cfg.mode === 'official';
  // S-tier shared state (written by Muse): ONE batch context and
  // ONE feedback store per bot, shared by both locale trackers in
  // official mode; per-guild isolation lives inside them. Storage
  // files are opt-in env (default: baseline/activity RAM-only,
  // feedback off; processing itself is always on, written by Muse).
  // A corrupt opt-in file throws here: fail closed at startup.
  const batchContext = deps.batchContext ?? createBatchContext({
    baselineFile: cfg.baselineFile, activityFile: cfg.activityFile,
    locale: cfg.locale, log, errorLog
  });
  const feedbackStore = deps.feedbackStore ?? (cfg.feedbackFile
    ? createFeedbackStore({
        filePath: cfg.feedbackFile,
        auditRate: cfg.feedbackAuditRate ?? 0.05,
        log, errorLog, locale: cfg.locale,
        ...(typeof deps.feedbackRng === 'function'
          ? { rng: deps.feedbackRng } : {})
      })
    : null);
  const sTierTrackerDeps = {
    batchContext, feedbackStore,
    recheckEnabled: cfg.recheck !== false,
    setTimeoutImpl, clearTimeoutImpl,
    nowImpl: safeNow
  };
  // Per-guild generation registry (written by Muse): ONE instance
  // shared by the trackers, /veranth commands, card posting and
  // GUILD_DELETE, so disable/delete/removal invalidates every
  // piece of work captured before it. Official mode only;
  // self-hosted behavior is unchanged.
  const guildEpochs = (deps.guildEpochs
    && typeof deps.guildEpochs.capture === 'function'
    && typeof deps.guildEpochs.bump === 'function'
    && typeof deps.guildEpochs.isCurrent === 'function')
    ? deps.guildEpochs : defaultGuildEpochs;
  // Deletion must not fake success (written by Muse): attempt
  // every store, then rethrow the first failure so the caller can
  // report the deletion as not completed. In-memory deletions
  // stand; a retry re-attempts the failed writes.
  const onDeleteGuild = guildId => {
    let failure = null;
    try { batchContext.deleteGuild(guildId); } catch (err) { failure ??= err; }
    try { feedbackStore?.deleteGuild(guildId); } catch (err) { failure ??= err; }
    if (failure) throw failure;
  };
  let guildStore = null;
  let trackers = null;
  let commandRateLimiter = null;
  if (official) {
    if (deps.tracker) {
      throw new Error(t(cfg.locale,
        'Official mode uses one join tracker per language; pass deps.trackers { en, "zh-TW" } instead of deps.tracker.',
        '官方模式每個語言用一個 join tracker；請傳 deps.trackers { en, "zh-TW" }，不要傳 deps.tracker。'));
    }
    guildStore = deps.guildStore ?? createGuildStore({
      filePath: cfg.guildStoreFile, log, errorLog, locale: cfg.locale
    });
    const simplePassLookup = (guildId, botId, nowMs) =>
      guildStore.getSimplePass?.(guildId, botId, nowMs) ?? null;
    trackers = deps.trackers ?? {
      en: createJoinTracker(
        { log, locale: 'en', ...sTierTrackerDeps, guildEpochs,
          simplePassLookup }),
      'zh-TW': createJoinTracker(
        { log, locale: 'zh-TW', ...sTierTrackerDeps, guildEpochs,
          simplePassLookup })
    };
    for (const lang of ['en', 'zh-TW']) {
      if (typeof trackers[lang]?.handle !== 'function'
        || typeof trackers[lang]?.deleteGuild !== 'function') {
        throw new Error(t(cfg.locale,
          `Official mode needs a join tracker with handle() and deleteGuild() for locale ${lang}.`,
          `官方模式需要語言 ${lang} 的 join tracker 有 handle() 與 deleteGuild()。`));
      }
    }
    commandRateLimiter = deps.commandRateLimiter
      ?? createCommandRateLimiter();
  } else {
    // Self-hosted has no slash commands, but feedback buttons still
    // need the same per guild+user rate limit.
    commandRateLimiter = deps.commandRateLimiter
      ?? createCommandRateLimiter();
  }
  // Always a per-bot tracker with THIS bot's logger (audit round 3):
  // the shared default tracker logs join names to console, which
  // bypassed a custom deps.log setting whenever neither the memory
  // file nor the Pass registry was enabled.
  const tracker = official ? null : (deps.tracker ?? createJoinTracker({
      log, locale: cfg.locale, ...sTierTrackerDeps,
      memoryStore: cfg.memoryFile ? createMemoryStore({
        filePath: cfg.memoryFile, guildId: cfg.guildId,
        retentionDays: cfg.memoryDays, maxEntries: cfg.memoryMaxEntries,
        log, errorLog, locale: cfg.locale
      }) : null,
      // Pass registry is off unless VERANTH_PASS_REGISTRY is set.
      // cfg.passPreset null means the registry file's own preset
      // wins; a set value overrides it. A malformed registry at
      // startup refuses to start (fail closed, no last-good copy
      // yet) with a plain bilingual error; corruption at runtime
      // instead degrades through the grace period in
      // pass-registry.js rather than crashing the bot.
      passRegistry: cfg.passRegistryFile
        ? createBotPassRegistry({
          filePath: cfg.passRegistryFile, preset: cfg.passPreset,
          log, errorLog, locale: cfg.locale
        })
        : null
    }));
  if (!official && (!tracker || typeof tracker.handle !== 'function')) {
    throw new Error(t(cfg.locale, 'createBot needs a join tracker with handle().', 'createBot 需要一個有 handle() 的 join tracker。'));
  }

  let currentConn = null;
  let seq = null;
  let sessionId = null;
  let resumeUrl = null;
  let selfId = null;
  let attempt = 0;
  let started = false;
  let stopped = false;
  let awaitingAck = false;
  let lastBeatKind = null; // 'interval' | 'requested'
  let lastOp1BeatAtMs = 0;
  let lastReadyAtMs = null;
  let heartbeatTimer = null;
  let firstBeatTimer = null;
  let helloTimer = null;
  let reconnectTimer = null;
  let privacyTimer = null;
  let lastPrivacySignature = null;
  let lastPrivacyResult = null;
  let lastPrivacySequence = 0;
  let pendingReconnect = null; // {resume, delayMs?} set by op7/op9/zombie/deadlines
  let commandsRegistered = false; // /veranth registered once (full official / help-only self-hosted)

  const isCurrent = conn => conn === currentConn && !conn.closed;

  function sendRaw(conn, payload) {
    if (!isCurrent(conn) || conn.socket.readyState !== 1) return false;
    try {
      conn.socket.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }
  function clearHeartbeat() {
    if (heartbeatTimer) clearIntervalImpl(heartbeatTimer);
    if (firstBeatTimer) clearTimeoutImpl(firstBeatTimer);
    heartbeatTimer = null;
    firstBeatTimer = null;
    awaitingAck = false;
    lastBeatKind = null;
  }
  function clearHelloTimer() {
    if (helloTimer) clearTimeoutImpl(helloTimer);
    helloTimer = null;
  }
  function clearSession() {
    sessionId = null;
    resumeUrl = null;
    seq = null;
  }
  function closeSocket(conn, code) {
    if (conn.closed) return;
    conn.closing = true;
    try {
      conn.socket.close(code);
    } catch {
      handleClose(conn, { code }); // close() itself failed: treat as closed
    }
  }
  function sendBeat(conn, kind) {
    if (!isCurrent(conn) || conn.socket.readyState !== 1) return false;
    awaitingAck = true;
    lastBeatKind = kind;
    const ok = sendRaw(conn, { op: 1, d: seq });
    if (!ok) awaitingAck = false;
    return ok;
  }
  function heartbeatTick(conn) {
    if (!isCurrent(conn) || conn.socket.readyState !== 1) return;
    if (conn.authSent && !conn.readySeen
      && safeNow() - conn.authSentAtMs > AUTH_DEADLINE_MS) {
      // Identified/resumed but never READY/RESUMED: silently offline
      // is the worst state. Recycle with a fresh identify.
      errorLog(t(cfg.locale, '⚠️ Login never completed after connecting; reconnecting…', '⚠️ 連線登入後一直沒有完成，重新連線中…'));
      clearSession();
      pendingReconnect = {
        resume: false, delayMs: reconnectDelayMs(attempt++, { random })
      };
      closeSocket(conn, 4000);
      return;
    }
    if (awaitingAck && lastBeatKind === 'interval') {
      // Zombie connection: a full interval passed with no ACK for an
      // interval beat. (A beat the server just requested via op 1
      // does not count: its ACK may legitimately still be in flight.)
      errorLog(t(cfg.locale, '⚠️ Connection looks stuck (no heartbeat ACK); reconnecting…', '⚠️ 連線看似卡住（心跳沒得到回應），重新連線中…'));
      pendingReconnect = { resume: true };
      closeSocket(conn, 4000);
      return;
    }
    if (!sendBeat(conn, 'interval')) {
      pendingReconnect = { resume: true };
      closeSocket(conn, 4000);
    }
  }
  function startHeartbeat(conn, intervalMs) {
    clearHeartbeat();
    const interval = Number.isFinite(intervalMs) && intervalMs >= 100 && intervalMs <= 120000
      ? intervalMs : 41250;
    // Discord asks for the first beat after interval * jitter.
    firstBeatTimer = setTimeoutImpl(() => {
      firstBeatTimer = null;
      heartbeatTick(conn);
      if (isCurrent(conn)) {
        heartbeatTimer = setIntervalImpl(() => heartbeatTick(conn), interval);
      }
    }, Math.floor(interval * clampRandomValue(random)));
  }

  function scheduleReconnect(resume, delayMs) {
    if (stopped || !started || reconnectTimer) return;
    reconnectTimer = setTimeoutImpl(() => {
      reconnectTimer = null;
      connect(resume);
    }, delayMs);
  }

  function maybeResetAttempt() {
    const now = safeNow();
    // Only a session that stayed up a while earns a backoff reset.
    // READY -> op7 -> RESUMED -> op7 loops keep backing off.
    if (lastReadyAtMs == null || now - lastReadyAtMs >= STABLE_SESSION_MS) {
      attempt = 0;
    }
    lastReadyAtMs = now;
  }

  function validResumeUrl(raw) {
    if (typeof raw !== 'string' || raw.length > 256) return null;
    let url;
    try { url = new URL(raw); } catch { return null; }
    if (url.protocol !== 'wss:' || url.username || url.password) return null;
    // The token is sent on this connection: only Discord's gateway
    // hosts may receive it. (resume.example is the one exception:
    // .example is RFC-reserved and never resolves to a real host;
    // it exists for tests/fixtures.)
    const host = url.hostname.toLowerCase();
    if (host !== 'gateway.discord.gg' && !host.endsWith('.discord.gg')
      && host !== 'resume.example') {
      return null;
    }
    return `${url.origin}${url.pathname === '/' ? '' : url.pathname}`;
  }

  async function onPayload(conn, payload) {
    if (Number.isInteger(payload.s) && payload.s >= 0
      && (seq == null || payload.s > seq)) {
      seq = payload.s; // monotonic: garbage/backwards seq never poisons resume
    }
    if (payload.op === 10) { // Hello -> heartbeat + identify/resume
      if (conn.helloSeen) return; // duplicate Hello must not re-identify
      conn.helloSeen = true;
      clearHelloTimer();
      startHeartbeat(conn, payload.d?.heartbeat_interval);
      let sent;
      if (conn.resumeWanted && sessionId && seq != null) {
        sent = sendRaw(conn, { op: 6, d: { token: cfg.token, session_id: sessionId, seq } });
      } else {
        seq = null; // fresh session: sequence restarts
        sent = sendRaw(conn, {
          op: 2,
          d: {
            token: cfg.token, intents: INTENTS,
            properties: { os: process.platform, browser: 'veranth', device: 'veranth' }
          }
        });
      }
      conn.authSent = true;
      conn.authSentAtMs = safeNow();
      if (!sent) {
        errorLog(t(cfg.locale, '⚠️ Failed to send login on the connection; reconnecting…', '⚠️ 連線送出登入失敗，重新連線中…'));
        clearSession();
        pendingReconnect = {
          resume: false, delayMs: reconnectDelayMs(attempt++, { random })
        };
        closeSocket(conn, 4000);
      }
    } else if (payload.op === 11) { // Heartbeat ACK
      awaitingAck = false;
    } else if (payload.op === 1) { // server asks for a heartbeat now
      if (!conn.authSent) return;
      const now = safeNow();
      if (now - lastOp1BeatAtMs < 1000) return; // op1 spam cannot storm beats
      lastOp1BeatAtMs = now;
      if (!sendBeat(conn, 'requested')) {
        pendingReconnect = { resume: true };
        closeSocket(conn, 4000);
      }
    } else if (payload.op === 7) { // Reconnect: resume on a fresh socket
      if (!conn.helloSeen || conn.closing) return;
      pendingReconnect = { resume: true };
      closeSocket(conn, 4000);
    } else if (payload.op === 9) { // Invalid session
      if (!conn.helloSeen || conn.closing) return;
      if (payload.d === true) {
        pendingReconnect = { resume: true };
      } else {
        clearSession();
        // Discord asks clients to wait 1-5s before re-identifying;
        // repeated invalid sessions back off beyond that window.
        const waitMs = 1000 + Math.floor(clampRandomValue(random) * 4000);
        pendingReconnect = {
          resume: false,
          delayMs: Math.max(waitMs, reconnectDelayMs(attempt++, { random }))
        };
      }
      closeSocket(conn, 4000);
    } else if (payload.op === 0 && payload.t === 'READY') {
      if (!conn.authSent || conn.readySeen) return; // duplicate READY cannot overwrite session
      conn.readySeen = true;
      const d = (payload.d && typeof payload.d === 'object') ? payload.d : {};
      sessionId = typeof d.session_id === 'string'
        && d.session_id.length >= 1 && d.session_id.length <= 128
        && !/[\s\u0000-\u001f\u007f]/.test(d.session_id) ? d.session_id : null;
      resumeUrl = sessionId ? validResumeUrl(d.resume_gateway_url) : null;
      selfId = /^\d{1,20}$/.test(String(d.user?.id ?? '')) ? String(d.user.id) : null;
      maybeResetAttempt();
      log(t(cfg.locale, `✅ VERANTH bot online: ${sanitize(d.user?.username ?? '')} (shadow only: no kicks, no bans)`, `✅ VERANTH bot 上線：${sanitize(d.user?.username ?? '')}（只建議模式 shadow only，不踢人、不封鎖）`));
      if (official) {
        log(t(cfg.locale,
          `Official mode: ${guildStore.size()} guild(s) configured. Guild admins run /veranth setup to choose their private admin channel and language; unconfigured guilds get no cards.`,
          `官方模式：已設定 ${guildStore.size()} 個伺服器。各伺服器管理員跑 /veranth setup 選自己的私人管理員頻道與語言；沒設定的伺服器不會貼卡。`));
      } else {
        log(t(cfg.locale, 'It works: when someone joins, a suggestion card is posted to the admin channel and you decide.', '成功了：有人加入伺服器時，建議卡會貼到管理員頻道，你看卡再決定。'));
      }
      if (!commandsRegistered) {
        // Registration failure only logs (official.js) and retries
        // on the next READY; it never blocks join handling.
        // Official registers the full command; self-hosted only
        // /veranth help (setup stays in bot/.env) — written by
        // Muse, v0.14.2.
        registerSlashCommands({
          token: cfg.token, applicationId: selfId,
          fetchImpl: deps.fetchImpl, log, errorLog, locale: cfg.locale,
          mode: cfg.mode
        }).then(ok => { if (ok) commandsRegistered = true; })
          .catch(() => {});
      }
      log(t(cfg.locale, 'It only looks at public join-time data, never message content. Keep this window open (minimizing is fine); Ctrl+C stops it.', '它只看加入時的公開資料，不看訊息內容。這個視窗不要關（可以最小化）；按 Ctrl+C 關閉。'));
    } else if (payload.op === 0 && payload.t === 'RESUMED') {
      if (!conn.authSent || conn.readySeen) return;
      conn.readySeen = true;
      maybeResetAttempt();
      log(t(cfg.locale, '✅ VERANTH bot reconnected (session resumed).', '✅ VERANTH bot 已重新連上（接續之前的連線）。'));
    } else if (payload.op === 0 && payload.t === 'GUILD_MEMBER_ADD') {
      if (!conn.authSent) return; // joins before identify are not ours to judge
      const member = payload.d;
      try {
        if (official) {
          const verdict = shouldHandleMember(member, { selfId });
          if (!verdict.ok) return;
          const guildId = String(member.guild_id ?? '');
          const guildCfg = guildStore.getGuild(guildId);
          // Unconfigured or disabled guild: no card, no tracker
          // memory. Setup is the guild admin's explicit opt-in.
          if (!guildCfg || !guildCfg.enabled) return;
          const guildTracker = trackers[guildCfg.locale]
            ?? trackers[resolveLocale(guildCfg.locale)];
          // Post through the guild's CURRENT setting, re-read at
          // post time: disable/delete-data/channel change between
          // assessment and posting (burst summary, queue wait) is
          // honored, and the privacy guard inside postToAdminChannel
          // still runs forced-fresh before every card. Burst joins
          // aggregate in the tracker exactly as self-hosted.
          // Generation guard (written by Muse): capture the epoch
          // at join time and carry it into the card queue, which
          // re-checks it at dequeue and on every POST attempt.
          // Re-reading `enabled` here only covers enqueue time; a
          // card that waits in the queue (or an overflow summary,
          // or a recheck card reusing this closure days later)
          // must not post after disable/delete/re-setup — even if
          // the guild was re-enabled in between.
          const joinEpoch = guildEpochs.capture(guildId);
          const postCard = card => {
            const current = guildStore.getGuild(guildId);
            if (!current || !current.enabled
                || !guildEpochs.isCurrent(guildId, joinEpoch)) {
              return Promise.resolve({
                ok: false, status: null, attempts: 0, blocked: true,
                dropped: true, reason: 'guild-epoch-stale',
                message: t(guildCfg.locale,
                  'This guild disabled, deleted, or re-ran its VERANTH setup after this join; card not posted.',
                  '這次加入之後，這個伺服器已停用、刪除或重新設定 VERANTH；建議卡沒有貼出。')
              });
            }
            return postToAdminChannel({
              mode: 'self-hosted', token: cfg.token,
              channelId: current.channelId, guildId,
              locale: current.locale
            }, card, {
              ...deps,
              postGuard: {
                key: `${guildId}:${joinEpoch}`,
                isCurrent: () => guildEpochs.isCurrent(guildId, joinEpoch)
              }
            });
          };
          await guildTracker.handle(member, postCard);
          return;
        }
        const verdict = shouldHandleMember(member, { guildId: cfg.guildId, selfId });
        if (!verdict.ok) return;
        await tracker.handle(member, card => postToAdminChannel(cfg, card, deps));
      } catch (err) {
        errorLog(t(cfg.locale, '⚠️ This join event was not handled cleanly (members unaffected, bot keeps running, nothing for you to do; if it keeps happening, open a GitHub issue with this line — never paste your token).', '⚠️ 這次加入事件沒處理好（不影響成員，bot 繼續運作，你不用做事；一直出現就請到 GitHub 開 issue 回報這行（不要貼鑰匙））。'));
      }
    } else if (payload.op === 0 && payload.t === 'INTERACTION_CREATE') {
      if (!conn.authSent) return;
      try {
        if (payload.d?.type === 3) {
          // Feedback buttons (both modes, record only). Official:
          // guild comes from the button + interaction; self-hosted
          // additionally binds the configured guild + admin channel.
          const guildCfg = official
            ? guildStore.getGuild(String(payload.d.guild_id ?? ''))
            : null;
          // Old-button guard (written by Muse): after delete-data
          // (or disable) the guild has no enabled setup, and after
          // a re-setup cards from before that setup are stale.
          // Either way the button must not recreate labels, so it
          // is handed no feedback store and records nothing. The
          // card message snowflake carries its creation time; the
          // current setup's createdAt is the epoch boundary.
          let buttonFeedbackStore = feedbackStore;
          if (official) {
            const messageId = String(payload.d.message?.id ?? '');
            const messageMs = /^[1-9]\d{16,19}$/.test(messageId)
              ? Number(BigInt(messageId) >> 22n) + 1420070400000
              : null;
            const setupMs = Date.parse(guildCfg?.createdAt ?? '');
            if (!guildCfg || !guildCfg.enabled
              || (messageMs !== null && Number.isFinite(setupMs)
                && messageMs < setupMs)) {
              buttonFeedbackStore = null;
            }
          }
          await handleComponentInteraction(payload.d, {
            feedbackStore: buttonFeedbackStore,
            // Defense in depth (route 1): the component handler
            // itself refuses when the guild is not setup/enabled.
            ...(official ? { guildStore } : {}),
            rateLimiter: commandRateLimiter,
            locale: cfg.locale,
            guildLocale: guildCfg?.locale ?? cfg.locale,
            ...(official ? {} : {
              guildId: cfg.guildId, channelId: cfg.channelId
            }),
            deps
          });
        } else if (official) {
          const interactionResult = await handleInteraction(payload.d, {
            token: cfg.token, guildStore, trackers,
            rateLimiter: commandRateLimiter, locale: cfg.locale, deps,
            // Bot's own user id (READY) for the self-pass check
            // when Discord omits interaction.application_id.
            botUserId: selfId,
            feedbackStore, batchContext, recheck: cfg.recheck,
            onDeleteGuild, guildEpochs
          });
          // Fresh setup re-enables feedback (written by Muse):
          // clear the delete-data tombstone so new cards/commands
          // can record labels again. Pre-deletion buttons stay
          // blocked by the card-age guard above. Generation
          // re-check first: a delete-data that landed while the
          // setup reply was in flight keeps its tombstone.
          if (interactionResult?.reason === 'setup' && feedbackStore
              && (interactionResult.epoch == null
                || guildEpochs.isCurrent(
                  String(payload.d.guild_id ?? ''),
                  interactionResult.epoch))) {
            try {
              feedbackStore.clearGuildDeletion(
                String(payload.d.guild_id ?? ''));
            } catch {
              errorLog(t(cfg.locale,
                '⚠️ Setup saved, but the feedback deletion marker could not be cleared; feedback labels stay blocked for this server until setup is run again. The operator should check the feedback file path and permissions.',
                '⚠️ 設定已儲存，但回饋刪除標記清不掉；這個伺服器的回饋標籤會先保持封鎖，直到再跑一次 setup。請營運者檢查回饋檔路徑與權限。'));
            }
          }
        } else {
          // Self-hosted: only /veranth help (written by Muse).
          await handleSelfHostedInteraction(payload.d, {
            rateLimiter: commandRateLimiter, locale: cfg.locale, deps
          });
        }
      } catch {
        errorLog(t(cfg.locale, '⚠️ A /veranth command was not handled cleanly (nothing was changed, bot keeps running).', '⚠️ 有一個 /veranth 指令沒處理好（沒有任何設定被改動，bot 繼續運作）。'));
      }
    } else if (payload.op === 0 && payload.t === 'GUILD_DELETE') {
      if (!official || !conn.authSent) return;
      const d = (payload.d && typeof payload.d === 'object') ? payload.d : {};
      // unavailable=true is a Discord outage, not a removal: the
      // guild's settings and memory must survive it.
      if (d.unavailable === true) return;
      const guildId = String(d.id ?? '');
      // Invalidate the generation first (written by Muse): an
      // in-flight setup, queued card, overflow summary or pending
      // recheck from before the removal must not resurrect this
      // guild's settings or cards afterwards.
      guildEpochs.bump(guildId);
      // Attempt every deletion, report failure as failure (written
      // by Muse): a store whose write failed keeps its in-memory
      // deletion and a retry/rejoin+delete re-attempts the write;
      // the success log line only prints when all writes landed.
      let deleted = false;
      let deleteFailure = null;
      try { deleted = guildStore.deleteGuild(guildId); }
      catch (err) { deleteFailure ??= err; }
      for (const guildTracker of Object.values(trackers)) {
        try { guildTracker.deleteGuild(guildId); } catch { /* RAM only */ }
      }
      try { onDeleteGuild(guildId); } catch (err) { deleteFailure ??= err; }
      if (deleteFailure) {
        errorLog(t(cfg.locale,
          `⚠️ Removed from guild ${guildId}, but deleting its stored data did NOT fully persist: ${sanitize(deleteFailure?.message ?? '', 200)}`,
          `⚠️ 已離開伺服器 ${guildId}，但刪除其儲存資料沒有完全寫入：${sanitize(deleteFailure?.message ?? '', 200)}`));
      } else if (deleted) {
        log(t(cfg.locale,
          `[VERANTH] Removed from guild ${guildId}: its settings, join memory, baseline, activity windows and feedback labels were deleted.`,
          `[VERANTH] 已離開伺服器 ${guildId}：它的設定、加入記憶、基準線、活動時間窗與回饋標籤已刪除。`));
      }
    }
  }

  function handleClose(conn, event) {
    if (conn !== currentConn || conn.closed) return; // stale/duplicate close
    conn.closed = true;
    clearHeartbeat();
    clearHelloTimer();
    if (conn.errorTimer) clearTimeoutImpl(conn.errorTimer);
    if (stopped || !started) return;
    const verdict = classifyCloseCode(event?.code, cfg.locale);
    if (verdict.action === 'fatal') {
      started = false;
      stopped = true;
      pendingReconnect = null;
      if (reconnectTimer) clearTimeoutImpl(reconnectTimer);
      reconnectTimer = null;
      errorLog(`❌ ${verdict.message}`);
      try { exit(1); } catch { /* exit hook must not crash the close path */ }
      return;
    }
    const pending = pendingReconnect;
    pendingReconnect = null;
    const resumeNext = pending ? pending.resume : verdict.resume;
    if (!resumeNext) clearSession();
    const delayMs = pending?.delayMs
      ?? Math.max(verdict.minDelayMs ?? 0, reconnectDelayMs(attempt++, { random }));
    log(verdict.message + t(cfg.locale, ` (in about ${Math.max(1, Math.round(delayMs / 1000))}s)`, `（約 ${Math.max(1, Math.round(delayMs / 1000))} 秒後）`));
    scheduleReconnect(resumeNext, delayMs);
  }

  /**
   * Startup + periodic admin-channel privacy check. Logs the bound
   * guild and channel names (only when Discord confirms them) and the
   * roles allowed to see the channel, so the admin can confirm the
   * cards go to the right private place. A failed check does not stop
   * the bot; it only refuses cards (postToAdminChannel re-checks,
   * forced fresh check, TTL 0, on every post and retry) until the channel is private again. Repeat results
   * are not re-logged every period; changes always are.
   */
  async function runPrivacyCheck(force = false) {
    try {
      const result = await checkAdminChannelPrivacy(cfg,
        { ...deps, forcePrivacyCheck: force });
      // Sequence guard: a slow stale check resolving after a newer
      // one must not overwrite the newer verdict or its log line.
      if (Number.isFinite(result.sequence)
          && result.sequence < lastPrivacySequence) {
        return lastPrivacyResult;
      }
      if (Number.isFinite(result.sequence)) {
        lastPrivacySequence = result.sequence;
      }
      lastPrivacyResult = result;
      const signature = `${result.ok}:${result.reason}:${result.message}`;
      if (signature !== lastPrivacySignature) {
        lastPrivacySignature = signature;
        if (result.ok) log(result.message);
        else errorLog(result.message);
      }
      return result;
    } catch {
      // checkAdminChannelPrivacy never throws by design; stay silent-safe.
      return lastPrivacyResult;
    }
  }

  function connect(resume = false) {
    if (stopped || !started) return;
    if (currentConn && !currentConn.closed
      && (currentConn.socket.readyState === 0 || currentConn.socket.readyState === 1)) {
      return; // already connecting/open: never open a second socket
    }
    if (reconnectTimer) {
      clearTimeoutImpl(reconnectTimer);
      reconnectTimer = null;
    }
    const resumeWanted = Boolean(resume && sessionId && seq != null);
    const url = resumeWanted && resumeUrl
      ? `${resumeUrl}?v=10&encoding=json`
      : GATEWAY;
    let socket;
    try {
      socket = new WebSocketImpl(url);
    } catch (err) {
      // e.g. a malformed resume URL: fall back to a fresh identify
      // after backoff instead of crashing the process.
      errorLog(t(cfg.locale, '⚠️ Could not open the connection; it will reconnect automatically, nothing for you to do.', '⚠️ 連線建立失敗，稍等一下自動重新連線，你不用做事。'));
      clearSession();
      scheduleReconnect(false, reconnectDelayMs(attempt++, { random }));
      return;
    }
    const conn = {
      socket, resumeWanted,
      helloSeen: false, authSent: false, authSentAtMs: 0,
      readySeen: false, closed: false, closing: false, errorTimer: null
    };
    currentConn = conn;
    awaitingAck = false;
    lastBeatKind = null;
    // A socket that never says Hello is a zombie too.
    clearHelloTimer();
    helloTimer = setTimeoutImpl(() => {
      helloTimer = null;
      if (!isCurrent(conn) || conn.helloSeen) return;
      errorLog(t(cfg.locale, '⚠️ Connection never responded; reconnecting…', '⚠️ 連線一直沒有回應，重新連線中…'));
      if (conn.resumeWanted) clearSession();
      pendingReconnect = {
        resume: false, delayMs: reconnectDelayMs(attempt++, { random })
      };
      closeSocket(conn, 4000);
    }, HELLO_DEADLINE_MS);
    socket.addEventListener('message', event => {
      if (!isCurrent(conn)) return; // stale socket: ignore everything it says
      const data = event?.data;
      let text = null;
      if (typeof data === 'string') {
        if (data.length > MAX_GATEWAY_PAYLOAD_BYTES) return;
        text = data;
      } else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
        const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
        if (bytes.byteLength > MAX_GATEWAY_PAYLOAD_BYTES) return;
        text = new TextDecoder().decode(bytes);
      } else if (data && typeof data === 'object' && Number.isFinite(data.size)) {
        return; // Blob/binary frames are not gateway JSON we asked for
      } else {
        return;
      }
      let payload;
      try { payload = JSON.parse(text); } catch { return; }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
      if (!Number.isInteger(payload.op)) return;
      onPayload(conn, payload).catch(() => errorLog(t(cfg.locale, '⚠️ A connection message was not handled cleanly (members unaffected, bot keeps running).', '⚠️ 有一則連線訊息沒處理好（不影響成員，bot 繼續運作）。')));
    });
    socket.addEventListener('close', event => handleClose(conn, event));
    socket.addEventListener('error', () => {
      // Normally 'close' follows. If it never does, recycle the socket
      // instead of sitting on a dead connection forever.
      if (!isCurrent(conn) || conn.errorTimer) return;
      conn.errorTimer = setTimeoutImpl(() => {
        conn.errorTimer = null;
        if (!isCurrent(conn)) return;
        pendingReconnect = { resume: true };
        closeSocket(conn, 4000);
      }, 5000);
    });
  }

  return {
    start() {
      if (started) return; // double start must not open a second socket
      started = true;
      stopped = false;
      if (!official) {
        // Prove the admin channel is private up front (and say which
        // guild/channel/roles that means), then keep re-checking so a
        // channel made public later is caught even between joins.
        // Official mode has no single channel: setup and every card
        // post run the same guard per guild instead.
        lastPrivacySignature = null; // startup always logs the result
        runPrivacyCheck(true).catch(() => {});
        // Cards that failed before a restart (memory file) repost now;
        // postToAdminChannel still privacy-guards every card.
        try {
          tracker.repostPending?.(
            card => postToAdminChannel(cfg, card, deps))?.catch?.(() => {});
        } catch { /* repost retries on the first join */ }
        const intervalMs = deps.privacyCheckIntervalMs === 0 ? 0
          : clampOption(deps.privacyCheckIntervalMs, 1000, 3600000, 300000);
        if (intervalMs > 0 && !privacyTimer) {
          privacyTimer = setIntervalImpl(() => {
            runPrivacyCheck(true).catch(() => {});
          }, intervalMs);
        }
      }
      connect(false);
    },
    /** Re-run the admin-channel privacy check now (logs on change).
     *  Official mode has no single channel: resolves null. */
    checkChannelPrivacy() {
      return official ? Promise.resolve(null) : runPrivacyCheck(true);
    },
    stop() {
      if (official) {
        // Flush each tracker's burst summaries through the per-guild
        // postCard captured at join time (no override: one summary
        // per guild must land in that guild's own channel).
        for (const guildTracker of Object.values(trackers)) {
          try { guildTracker.flushBurst?.()?.catch?.(() => {}); }
          catch { /* summary is RAM-only in official mode */ }
        }
      } else {
        // Flush any aggregated burst summary, then persist memory.
        // Aggregated entries persist as pending until their summary
        // posts, so a hard stop still reposts after restart.
        try {
          tracker.flushBurst?.(
            card => postToAdminChannel(cfg, card, deps))?.catch?.(() => {});
        } catch { /* summary retries via pending memory state */ }
        try { tracker.flushMemory?.(); } catch { /* memory never blocks stop */ }
      }
      // S-tier: flush opt-in files, stop recheck timers/summaries.
      try { batchContext.flush(safeNow()); } catch { /* best effort */ }
      for (const tkr of official ? Object.values(trackers) : [tracker]) {
        try { tkr?.stopRechecks?.(); } catch { /* best effort */ }
      }
      started = false;
      stopped = true;
      clearHeartbeat();
      clearHelloTimer();
      if (privacyTimer) clearIntervalImpl(privacyTimer);
      privacyTimer = null;
      if (reconnectTimer) clearTimeoutImpl(reconnectTimer);
      reconnectTimer = null;
      pendingReconnect = null;
      const conn = currentConn;
      currentConn = null;
      if (conn && !conn.closed) {
        conn.closed = true;
        if (conn.errorTimer) clearTimeoutImpl(conn.errorTimer);
        try { conn.socket.close(1000); } catch { /* already closed */ }
      }
    },
    getState() {
      return {
        attempt, seq, selfId, awaitingAck,
        hasSession: Boolean(sessionId), stopped, started,
        mode: cfg.mode,
        guildId: cfg.guildId, channelId: cfg.channelId, locale: cfg.locale,
        configuredGuilds: official ? guildStore.size() : null,
        commandsRegistered,
        memoryEnabled: Boolean(cfg.memoryFile),
        passRegistryEnabled: Boolean(cfg.passRegistryFile),
        recheckEnabled: cfg.recheck !== false,
        baselineFileEnabled: Boolean(cfg.baselineFile),
        feedbackEnabled: Boolean(feedbackStore),
        activityFileEnabled: Boolean(cfg.activityFile),
        channelPrivacy: lastPrivacyResult
          ? {
              ok: lastPrivacyResult.ok, reason: lastPrivacyResult.reason,
              sequence: lastPrivacyResult.sequence ?? null
            }
          : null,
        cardQueueDepth: postQueueDepth,
        cardOverflowPending: cardOverflowPendingCount()
      };
    }
  };
}

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const isMain = process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  try {
    const bot = createBot(loadConfig());
    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.on(signal, () => { bot.stop(); process.exit(0); });
    }
    bot.start();
  } catch (err) {
    const lang = resolveLocale(process.env.VERANTH_LOCALE);
    console.error(t(lang, '❌ The bot did not start (no member is affected):', '❌ bot 沒有啟動（不會影響任何成員）：'),
      localizeBilingualMessage(err.message, lang));
    console.error(t(lang, 'Fix the line above and run it again; see bot/SETUP.md FAQ if it is unclear.', '照上面那行修好再重跑；看不懂就查 bot/SETUP.md「常見問題」。'));
    process.exit(1);
  }
}
