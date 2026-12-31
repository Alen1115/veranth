// Re-runnable synthetic benchmark (IMPROVEMENTS #3).
//
//   npm run benchmark           human-readable summary
//   npm run --silent benchmark -- --json   machine-readable full result
//
// What it does: loads the dashboard's synthetic generator + evaluation
// definitions from index.html (single source for the data), converts the
// accounts to SDK inputs, scores them with the SDK engine (src/engine.js,
// the same code synced into the dashboard), and reports the metrics.
// It also cross-checks the SDK numbers against the dashboard's own
// runBenchmark() and fails (exit 1) if they diverge — the benchmark is
// the parity guard, not just a report.
//
// Honesty: this is a synthetic adversarial benchmark (360 accounts,
// ~52% positive prevalence). Precision at real-world prevalence is far
// lower; the prevalence-adjusted table below shows the arithmetic.
// These numbers are NOT real-world accuracy.
//
// Bot join benchmark (audit #3/#4): the synthetic numbers above use the
// engine's full signal set (measured beneficiary, shared hash, reports,
// behavior change...). The Discord bot sees only public join-time
// traits, so quoting synthetic recall as bot recall is dishonest.
// runBotJoinBenchmark() below replays fixed join scenarios through the
// exact bot path (bot/signals.js -> strip _meta -> assessBatchSafe,
// balanced/shadow) and reports per-join actions, including the two
// known limits: aged-account farms may all be allowed, and join traits
// alone cap at review (block needs measured harm evidence).
//
// Note: scoring uses the engine directly, not the validating client,
// because synthetic signals deliberately include combinations the input
// validator rejects for real callers (e.g. activeDays > accountAgeDays+1
// for shared-network accounts). The dashboard scores the same raw data,
// so engine-direct is also what makes the parity check exact. Authorized
// synthetic agents are re-issued real Ed25519 credentials and verified
// through the SDK path, since the dashboard's internal brand cannot (and
// must not) transfer across realms.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { assessAll, POLICY_PRESETS, DEFAULT_THRESHOLDS, VERANTH_API_VERSION } from './engine.js';
import { createAgentIssuer, agentFromVerification } from './agent.js';
import { createVeranthClient } from './index.js';
import { membersToAccounts } from '../bot/signals.js';

export function loadDashboardEngine(htmlPath) {
  const html = readFileSync(htmlPath ?? new URL('../index.html', import.meta.url), 'utf8');
  const match = html.match(/<script>([\s\S]*)<\/script>/);
  if (!match) throw new Error('index.html: script block not found');
  const sandbox = { console };
  vm.runInNewContext(match[1], sandbox, { filename: 'index.html' });
  if (!sandbox.VERANTH_ENGINE) throw new Error('index.html: VERANTH_ENGINE not exposed');
  return sandbox.VERANTH_ENGINE;
}

/** Convert one dashboard synthetic account to an SDK-engine account. */
function toSdkAccount(account, issuer) {
  let agent = null;
  if (account.agent) {
    if (account.label === 'authorized-agent' || account.label === 'agent-abused') {
      const credential = issuer.issue({
        principalId: account.agent.principalId,
        agentId: account.id,
        scopes: account.agent.scopes,
        expiresAt: new Date(Date.now() + 180 * 86400000).toISOString()
      });
      const result = issuer.verify(credential, { revocations: [],
        scope: account.agent.scopes[0], expectedAgentId: account.id });
      agent = agentFromVerification(result);
    } else {
      // Declared / expired / revoked claims pass through unbranded;
      // display-only flags (verifiedByPlatform) are stripped.
      agent = {
        principalId: account.agent.principalId,
        scopes: account.agent.scopes,
        proofLevel: account.agent.proofLevel,
        expiresInDays: account.agent.expiresInDays,
        revoked: account.agent.revoked
      };
    }
  }
  return {
    id: account.id,
    displayName: account.displayName,
    platform: account.platform,
    declaredType: account.declaredType,
    label: account.label,
    slice: account.slice,
    slices: account.slices,
    signals: { ...account.signals },
    agent,
    requestedScope: agent?.requestedScope ?? null,
    hashGroup: account.hashGroup,
    contentGroup: account.contentGroup,
    syncGroup: account.syncGroup,
    goalGroup: account.goalGroup,
    longWindowGroup: account.longWindowGroup
  };
}

function scoreWithSdk(dashboard, accounts, thresholds) {
  const issuer = createAgentIssuer();
  const sdkAccounts = accounts.map(a => toSdkAccount(a, issuer));
  const { graph, assessments } = assessAll(sdkAccounts, thresholds);
  return {
    overall: dashboard.evaluate(sdkAccounts, assessments, graph),
    slices: dashboard.evaluateSlices(sdkAccounts, assessments)
  };
}

const round4 = v => (v == null ? null : Math.round(v * 10000) / 10000);

/** Precision if the same recall/FPR met a realistic positive prevalence. */
export function prevalenceAdjustedPrecision(recall, fpr, prevalence) {
  const inUnit = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
  if (!inUnit(recall) || !inUnit(fpr) || !inUnit(prevalence)) return null;
  const tp = recall * prevalence;
  const fp = fpr * (1 - prevalence);
  return tp + fp > 0 ? round4(tp / (tp + fp)) : null;
}

/* ============================================================
   Bot join benchmark (audit #3/#4) — join-time public signals only.
   Fixed scenarios replayed incrementally (each join assessed with
   the cohort visible at that moment, like the bot tracker), through
   the exact bot path. Deterministic: fixed base time in the past,
   snowflake ages relative to it. These are scenario outcomes, not
   accuracy rates: there is no labeled real-world bot dataset.
   ============================================================ */
const BOT_BASE_MS = Date.UTC(2026, 0, 1);
const BOT_DAY_MS = 86400000;

function botScenarioJoins(build) {
  let seq = 0;
  const snowflake = ageDays => String(
    ((BigInt(Math.floor(BOT_BASE_MS - ageDays * BOT_DAY_MS - 1420070400000))) << 22n)
    | BigInt(++seq));
  const member = (username, ageDays, opts = {}) => ({
    guild_id: '111', pending: opts.pending ?? false,
    user: {
      id: snowflake(ageDays), username,
      global_name: opts.global === undefined ? username : opts.global,
      avatar: opts.avatar === undefined ? 'abc' : opts.avatar,
      bot: false, public_flags: opts.flags ?? 64, discriminator: '0'
    }
  });
  return build(member);
}

const DIVERSE_NAMES = ['mei_ling', 'kenji.t', 'sara_w', 'omar_k', 'ivy_chen',
  'pavel_r', 'luna_park', 'tom_h', 'ah_jie', 'yuki_moon', 'david99', 'xiaoming',
  'nora_f', 'ben_oka', 'zoe_lin', 'max_v'];

const BOT_SCENARIOS = [
  {
    id: 'aged-batch', kind: 'miss-limit',
    label: '12 aged accounts (400d+, avatars, diverse names), 1/min',
    joins: () => botScenarioJoins(m => DIVERSE_NAMES.slice(0, 12)
      .map((name, i) => ({ member: m(name, 400 + i * 37), atMs: i * 60000 })))
  },
  {
    id: 'aged-drip', kind: 'miss-limit',
    label: '12 aged accounts (400d+, avatars, diverse names), 1 per 5 min',
    joins: () => botScenarioJoins(m => DIVERSE_NAMES.slice(0, 12)
      .map((name, i) => ({ member: m(name, 400 + i * 37), atMs: i * 300000 })))
  },
  {
    id: 'seat-number-class', kind: 'legit-collective',
    label: '20 brand-new seat-number accounts (student01..20, no avatar), 30s total',
    joins: () => botScenarioJoins(m => Array.from({ length: 20 }, (_, i) => ({
      member: m(`student${String(i + 1).padStart(2, '0')}`, 0.5,
        { avatar: null, global: null, flags: 0, pending: true }),
      atMs: i * 1500
    })))
  },
  {
    id: 'orientation', kind: 'legit-collective',
    label: '16 new diverse-name accounts joining over ~10 min (orientation)',
    joins: () => botScenarioJoins(m => DIVERSE_NAMES.map((name, i) => ({
      member: m(name, i % 20,
        { avatar: i % 2 ? 'abc' : null, flags: i % 3 ? 64 : 0 }),
      atMs: i * 40000 + (i % 3) * 7000
    })))
  },
  {
    id: 'fan-event', kind: 'legit-collective',
    label: '16 mixed-age diverse accounts bursting in 5s apart (fan event)',
    joins: () => botScenarioJoins(m => DIVERSE_NAMES.map((name, i) => ({
      member: m(name, i % 2 ? 800 + i * 50 : 2 + i), atMs: i * 5000
    })))
  },
  {
    id: 'new-drip', kind: 'raid-traits',
    label: '12 brand-new seat-number accounts dripping in 1 per 5 min',
    joins: () => botScenarioJoins(m => Array.from({ length: 12 }, (_, i) => ({
      member: m(`student${String(i + 1).padStart(2, '0')}`, 0.5,
        { avatar: null, global: null, flags: 0, pending: true }),
      atMs: i * 300000
    })))
  },
  {
    id: 'template-raid', kind: 'raid-traits',
    label: '8 brand-new template-name accounts (freegift1001..), 1/min',
    joins: () => botScenarioJoins(m => Array.from({ length: 8 }, (_, i) => ({
      member: m(`freegift${1001 + i}`, 0.5,
        { avatar: null, global: null, flags: 0, pending: true }),
      atMs: i * 60000
    })))
  },
  {
    id: 'template-raid-plus-harm', kind: 'raid-plus-harm',
    label: 'same template raid + measured harm (4 upheld reports, scope 0.9)',
    harm: true,
    joins: () => botScenarioJoins(m => Array.from({ length: 8 }, (_, i) => ({
      member: m(`freegift${1001 + i}`, 0.5,
        { avatar: null, global: null, flags: 0, pending: true }),
      atMs: i * 60000
    })))
  }
];

export function runBotJoinBenchmark() {
  const client = createVeranthClient(
    { policy: 'balanced', mode: 'shadow', failMode: 'closed' });
  const scenarios = BOT_SCENARIOS.map(scenario => {
    const joins = scenario.joins();
    const actions = [];
    let last = null;
    for (let i = 0; i < joins.length; i++) {
      const now = BOT_BASE_MS + joins[i].atMs;
      const entries = joins.slice(0, i + 1)
        .map(j => ({ member: j.member, joinedAtMs: BOT_BASE_MS + j.atMs }));
      // Exact bot path: strip _meta, assess the whole visible cohort.
      const accounts = membersToAccounts(entries, now)
        .map(({ _meta, ...clean }) => clean);
      if (scenario.harm) {
        // Post-join measured harm a platform could supply later; the
        // bot itself never observes this at join time.
        for (const a of accounts) {
          a.signals = { ...a.signals, reportsUpheld: 4, scopeViolationScore: 0.9 };
        }
      }
      const batch = client.assessBatchSafe(accounts);
      last = batch.assessments.find(a => a.accountId === joins[i].member.user.id);
      actions.push(last.recommendedAction);
    }
    const counts = { allow: 0, challenge: 0, review: 0, block: 0 };
    for (const a of actions) counts[a] += 1;
    const firstReview = actions.findIndex(a => a === 'review' || a === 'block');
    return {
      id: scenario.id, kind: scenario.kind, label: scenario.label,
      joins: joins.length, actions, counts,
      firstReviewAtJoin: firstReview === -1 ? null : firstReview + 1,
      finalAction: actions[actions.length - 1],
      joinOnlyEvidence: last.joinOnlyEvidence,
      harmEvidence: last.harmEvidence
    };
  });
  return {
    kind: 'bot-join-scenarios',
    signalScope: 'public join-time traits only (account age, name template, ' +
      'avatar/global-name presence, join burst); no message content, IP/device, ' +
      'beneficiary, reports, or active-days',
    scenarios,
    disclaimer:
      'Scenario outcomes on fixed synthetic joins, not bot accuracy. ' +
      'Aged-account farms with avatars and diverse names may all be allowed ' +
      '(aged-batch/aged-drip); join traits alone cap at review, so a ' +
      'legitimate class/orientation/fan crowd is never block-recommended ' +
      'on join traits, and block requires measured harm evidence ' +
      '(template-raid-plus-harm). Engine-wide synthetic recall does not ' +
      'apply to this signal scope.'
  };
}

/** Extended held-out seeds (written by Muse): ten more perturbed
 *  seeds from the same generator, aggregated so a threshold tweak
 *  cannot hide behind the three headline held-out seeds. Still the
 *  same synthetic generator — this rules out seed-memorizing, it
 *  does not prove real-world generalization. */
export const EXTENDED_HELD_OUT_SEEDS = Object.freeze(
  Array.from({ length: 10 }, (_, i) => 20280101 + i * 137));

function aggregateOverall(rows) {
  const agg = rows.reduce((acc, row) => {
    for (const key of ['tp', 'fp', 'tn', 'fn', 'flaggedCount', 'humanReviewCount',
      'batchReviewUnits', 'negativeBlocked']) acc[key] += row.overall[key] || 0;
    acc.accountCount += row.accountCount;
    return acc;
  }, { accountCount: 0, tp: 0, fp: 0, tn: 0, fn: 0, flaggedCount: 0,
    humanReviewCount: 0, batchReviewUnits: 0, negativeBlocked: 0 });
  const ratio = (n, d) => (d ? round4(n / d) : null);
  agg.precision = ratio(agg.tp, agg.tp + agg.fp);
  agg.recall = ratio(agg.tp, agg.tp + agg.fn);
  agg.f1 = agg.precision && agg.recall
    ? round4(2 * agg.precision * agg.recall / (agg.precision + agg.recall)) : null;
  agg.falsePositiveRate = ratio(agg.fp, agg.fp + agg.tn);
  agg.flaggedBurden = ratio(agg.flaggedCount, agg.accountCount);
  agg.humanReviewBurden = ratio(agg.humanReviewCount, agg.accountCount);
  agg.batchReviewBurden = ratio(agg.batchReviewUnits, agg.accountCount);
  return agg;
}

export function runSyntheticBenchmark() {
  const dashboard = loadDashboardEngine();
  const accounts = dashboard.generateDataset('adversarial');
  const main = scoreWithSdk(dashboard, accounts, DEFAULT_THRESHOLDS);

  const heldOut = dashboard.HELD_OUT_SEEDS.map(seed => {
    const heldAccounts = dashboard.generateHeldOutDataset(seed);
    const result = scoreWithSdk(dashboard, heldAccounts, DEFAULT_THRESHOLDS);
    return { seed, accountCount: heldAccounts.length, overall: result.overall };
  });
  const agg = aggregateOverall(heldOut);
  const extendedHeldOut = EXTENDED_HELD_OUT_SEEDS.map(seed => {
    const heldAccounts = dashboard.generateHeldOutDataset(seed);
    const result = scoreWithSdk(dashboard, heldAccounts, DEFAULT_THRESHOLDS);
    return { seed, accountCount: heldAccounts.length, overall: result.overall };
  });
  const aggExtended = aggregateOverall(extendedHeldOut);

  const presets = Object.entries(POLICY_PRESETS).map(([key, preset]) => ({
    key,
    name: preset.name,
    overall: scoreWithSdk(dashboard, accounts, preset.thresholds).overall
  }));

  // Parity: dashboard's own benchmark must agree with the SDK engine.
  const dashBench = dashboard.runBenchmark('adversarial');
  const parityKeys = ['tp', 'fp', 'tn', 'fn', 'flaggedCount', 'humanReviewCount',
    'batchReviewUnits', 'negativeBlocked'];
  const parity = {
    dashboard: Object.fromEntries(parityKeys.map(k => [k, dashBench.overall[k]])),
    sdk: Object.fromEntries(parityKeys.map(k => [k, main.overall[k]])),
    heldOutDashboard: Object.fromEntries(
      parityKeys.map(k => [k, dashBench.aggregateHeldOut[k] ?? null])),
    heldOutSdk: Object.fromEntries(parityKeys.map(k => [k, agg[k] ?? null]))
  };
  parity.match = parityKeys.every(k =>
    parity.dashboard[k] === parity.sdk[k] &&
    parity.heldOutDashboard[k] === parity.heldOutSdk[k]);

  return {
    apiVersion: VERANTH_API_VERSION,
    kind: 'synthetic-adversarial-benchmark',
    scenario: 'adversarial',
    seed: dashboard.SCENARIOS.adversarial.seed,
    accountCount: accounts.length,
    thresholds: { ...DEFAULT_THRESHOLDS },
    overall: main.overall,
    slices: main.slices,
    heldOut,
    aggregateHeldOut: agg,
    extendedHeldOutSeeds: [...EXTENDED_HELD_OUT_SEEDS],
    aggregateExtendedHeldOut: aggExtended,
    presets,
    prevalenceAdjusted: [0.10, 0.05, 0.01, 0.001].map(prevalence => ({
      prevalence,
      precision: prevalenceAdjustedPrecision(
        main.overall.recall, main.overall.falsePositiveRate, prevalence)
    })),
    parity,
    botJoin: runBotJoinBenchmark(),
    disclaimer:
      'Synthetic adversarial benchmark only (~52% positive prevalence). ' +
      'Not real-world accuracy; see prevalenceAdjusted for the arithmetic ' +
      'at realistic prevalence, assuming recall/FPR held (they will not). ' +
      'Bot join scenarios (botJoin) use join-time public signals only and ' +
      'have their own disclaimer; synthetic recall is not bot recall.'
  };
}

const pct = v => (v == null ? 'n/a' : `${(v * 100).toFixed(1)}%`);

function printHuman(r) {
  const o = r.overall;
  console.log('VERANTH synthetic benchmark (adversarial, seed ' + r.seed +
    ', ' + r.accountCount + ' accounts) — synthetic only, not real-world accuracy');
  console.log(`  precision ${pct(o.precision)}  recall ${pct(o.recall)}  F1 ${pct(o.f1)}` +
    `  FPR ${pct(o.falsePositiveRate)}  hard-FP ${pct(o.hardFalsePositiveRate)}`);
  console.log(`  TP ${o.tp} FP ${o.fp} TN ${o.tn} FN ${o.fn}` +
    `  flagged ${pct(o.reviewBurden)}  human-review ${pct(o.humanReviewBurden)}` +
    `  batch units ${o.batchReviewUnits} (${pct(o.batchReviewBurden)})`);
  console.log(`  negative blocked ${o.negativeBlocked}  authorized false-block ` +
    `${pct(o.authorizedFalseBlockRate)}  ambiguous safe-route ${pct(o.ambiguousSafeRate)}`);
  const h = r.aggregateHeldOut;
  console.log(`  held-out x3 (${h.accountCount} accounts): precision ${pct(h.precision)}` +
    ` recall ${pct(h.recall)} F1 ${pct(h.f1)} FPR ${pct(h.falsePositiveRate)}` +
    ` negative blocked ${h.negativeBlocked}`);
  const x = r.aggregateExtendedHeldOut;
  console.log(`  extended held-out x10 (${x.accountCount} accounts): precision ${pct(x.precision)}` +
    ` recall ${pct(x.recall)} F1 ${pct(x.f1)} FPR ${pct(x.falsePositiveRate)}` +
    ` TP ${x.tp} FP ${x.fp} TN ${x.tn} FN ${x.fn} negative blocked ${x.negativeBlocked}`);
  for (const p of r.presets) {
    console.log(`  preset ${p.key}: precision ${pct(p.overall.precision)}` +
      ` recall ${pct(p.overall.recall)} FPR ${pct(p.overall.falsePositiveRate)}` +
      ` human-review ${pct(p.overall.humanReviewBurden)}`);
  }
  console.log('  prevalence-adjusted precision (same recall/FPR assumed): ' +
    r.prevalenceAdjusted.map(x => `${pct(x.prevalence)} -> ${pct(x.precision)}`).join(', '));
  console.log('  slices (flag rate):');
  for (const s of r.slices) {
    console.log(`    ${s.slice} (${s.kind}, n=${s.total}): flagged ${pct(s.flagRate)}` +
      ` block ${pct(s.blockRate)} avgTrust ${s.avgTrust?.toFixed(1)}`);
  }
  console.log('  dashboard/SDK parity: ' + (r.parity.match ? 'MATCH' : 'MISMATCH'));
  console.log('  ' + r.disclaimer);
  console.log('VERANTH bot join benchmark (public join-time signals only) — ' +
    'scenario outcomes, not bot accuracy');
  for (const s of r.botJoin.scenarios) {
    console.log(`  ${s.id} (${s.kind}, n=${s.joins}): allow ${s.counts.allow} ` +
      `challenge ${s.counts.challenge} review ${s.counts.review} block ${s.counts.block}` +
      (s.firstReviewAtJoin ? ` first-review at join #${s.firstReviewAtJoin}` : ''));
  }
  console.log('  ' + r.botJoin.disclaimer);
}

function main() {
  const result = runSyntheticBenchmark();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printHuman(result);
  }
  if (!result.parity.match) {
    console.error('PARITY FAILURE: dashboard and SDK benchmark numbers diverge. ' +
      'Run `npm run sync:dashboard` and investigate before trusting either.');
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
