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
      const result = issuer.verify(credential, { scope: account.agent.scopes[0] });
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

export function runSyntheticBenchmark() {
  const dashboard = loadDashboardEngine();
  const accounts = dashboard.generateDataset('adversarial');
  const main = scoreWithSdk(dashboard, accounts, DEFAULT_THRESHOLDS);

  const heldOut = dashboard.HELD_OUT_SEEDS.map(seed => {
    const heldAccounts = dashboard.generateHeldOutDataset(seed);
    const result = scoreWithSdk(dashboard, heldAccounts, DEFAULT_THRESHOLDS);
    return { seed, accountCount: heldAccounts.length, overall: result.overall };
  });
  const agg = heldOut.reduce((acc, row) => {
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
    presets,
    prevalenceAdjusted: [0.10, 0.05, 0.01, 0.001].map(prevalence => ({
      prevalence,
      precision: prevalenceAdjustedPrecision(
        main.overall.recall, main.overall.falsePositiveRate, prevalence)
    })),
    parity,
    disclaimer:
      'Synthetic adversarial benchmark only (~52% positive prevalence). ' +
      'Not real-world accuracy; see prevalenceAdjusted for the arithmetic ' +
      'at realistic prevalence, assuming recall/FPR held (they will not).'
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
