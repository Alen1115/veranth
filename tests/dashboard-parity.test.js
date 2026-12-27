// Dashboard <-> SDK parity (IMPROVEMENTS #1/#26): the same account must
// get the same disposition in index.html and in the SDK. The dashboard
// engine is a synced copy of src/engine.js; these tests fail if someone
// edits one side only, or if behavior diverges on the audit cases
// (empty signals used to be allow/trust-79 in the dashboard).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createVeranthClient } from '../src/index.js';
import { loadDashboardEngine, runSyntheticBenchmark } from '../src/benchmark.js';
import { syncDashboardHtml } from '../src/sync-dashboard-engine.js';
import {
  normalSignals, newUserSignals, farmSignals, slowFarmSignals,
  sharedNetworkSignals, aiAssistedSignals, agentSignals,
  compromisedSignals, farmBatch
} from './fixtures.js';

const dashboard = loadDashboardEngine();
const client = createVeranthClient({ mode: 'enforce' });

function assertParity(name, accounts) {
  const dash = dashboard.assessAll(
    accounts.map(a => ({ ...a, signals: { ...a.signals } })),
    dashboard.DEFAULT_THRESHOLDS).assessments;
  const sdk = client.assessBatch(accounts).assessments;
  for (const a of sdk) {
    const d = dash.get(a.accountId);
    assert.ok(d, `${name}/${a.accountId} missing in dashboard`);
    assert.equal(d.recommendedAction, a.recommendedAction,
      `${name}/${a.accountId} action dashboard=${d.recommendedAction} sdk=${a.recommendedAction}`);
    assert.equal(d.trustScore, a.trustScore, `${name}/${a.accountId} trust`);
    assert.equal(d.confidence, a.confidence, `${name}/${a.accountId} confidence`);
    assert.equal(d.agentAuthorization, a.agentAuthorization,
      `${name}/${a.accountId} agentAuthorization`);
    assert.equal(d.apiVersion, a.apiVersion, `${name}/${a.accountId} apiVersion`);
  }
  return sdk;
}

test('index.html engine is byte-identical to the synced src/engine.js', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const engine = readFileSync(new URL('../src/engine.js', import.meta.url), 'utf8');
  assert.equal(syncDashboardHtml(html, engine), html,
    'run: npm run sync:dashboard');
});

test('empty / sparse signals: challenge in both, never allow, never block', () => {
  const [empty] = assertParity('empty', [{ id: 'empty', signals: {} }]);
  assert.equal(empty.recommendedAction, 'challenge');
  assert.equal(empty.trustScore, 50);
  assert.equal(empty.dataCompleteness, 0);
  assertParity('sparse', [
    { id: 'sparse-1', signals: { accountAgeDays: 900, dataCompleteness: 1 } },
    { id: 'sparse-2', signals: { cadenceRegularity: 0.2 } }
  ]);
});

test('core archetypes agree between dashboard and SDK', () => {
  assertParity('archetypes', [
    { id: 'normal', signals: normalSignals },
    { id: 'new', signals: newUserSignals },
    { id: 'shared', signals: sharedNetworkSignals, hashGroup: 'h_dorm' },
    { id: 'ai-assisted', signals: aiAssistedSignals },
    { id: 'compromised', signals: compromisedSignals },
    { id: 'slow-single', signals: slowFarmSignals }
  ]);
  assertParity('farm-batch', farmBatch(12));
  assertParity('slow-farm-batch', farmBatch(10, slowFarmSignals, 'slow'));
});

test('agent claims agree: self-declared verified / expired / out-of-scope', () => {
  assertParity('agent-claims', [
    { id: 'claim-verified', declaredType: 'agent', signals: agentSignals,
      agent: { principalId: 'p1', scopes: ['reply'], proofLevel: 'signed',
        authorizationStatus: 'verified', expiresInDays: 90, revoked: false } },
    { id: 'claim-expired', declaredType: 'agent', signals: agentSignals,
      agent: { principalId: 'p1', scopes: ['reply'], proofLevel: 'platform-verified',
        expiresInDays: -5, revoked: false } },
    { id: 'claim-revoked', declaredType: 'agent', signals: agentSignals,
      agent: { principalId: 'p1', scopes: ['reply'], proofLevel: 'platform-verified',
        expiresInDays: 90, revoked: true } },
    { id: 'out-of-scope', declaredType: 'agent',
      signals: { ...agentSignals, scopeViolationScore: 0.1 },
      agent: { principalId: 'p1', scopes: ['reply'],
        authorizationStatus: 'out-of-scope', expiresInDays: 90, revoked: false } }
  ]);
});

test('dashboard synthetic authorized agents are verified via internal brand only', () => {
  const accounts = dashboard.generateDataset('adversarial');
  const { assessments } = dashboard.assessAll(accounts, dashboard.DEFAULT_THRESHOLDS);
  for (const account of accounts.filter(a => a.label === 'authorized-agent')) {
    const a = assessments.get(account.id);
    assert.equal(a.agentAuthorization, 'verified', account.id);
    assert.notEqual(a.recommendedAction, 'block', account.id);
  }
  // The same account shape arriving as imported JSON (brand cannot
  // survive serialization) must NOT be verified in either engine.
  const imported = JSON.parse(JSON.stringify(
    accounts.find(a => a.label === 'authorized-agent')));
  delete imported.label; delete imported.slice; delete imported.slices;
  delete imported.agent.verifiedByPlatform;
  const [sdk] = client.assessBatch([imported]).assessments;
  assert.notEqual(sdk.agentAuthorization, 'verified');
});

test('synthetic benchmark reruns and dashboard/SDK numbers match exactly', () => {
  const r = runSyntheticBenchmark();
  assert.equal(r.parity.match, true, JSON.stringify(r.parity));
  assert.equal(r.accountCount, 360);
  assert.equal(r.overall.negativeBlocked, 0);
  assert.equal(r.overall.hardFalsePositiveRate, 0);
  assert.ok(r.overall.recall >= 0.98, `recall ${r.overall.recall}`);
  assert.ok(r.aggregateHeldOut.negativeBlocked === 0);
  // Honesty guard: prevalence-adjusted precision must be far below the
  // synthetic headline, and the disclaimer must say so. (2026-12-27
  // engine fixes raised synthetic precision to ~98% / FPR ~1.9%, so the
  // 1%-prevalence figure is now ~35% — still a collapse vs the headline,
  // which is what this guard asserts, not a fixed ceiling.)
  const at1 = r.prevalenceAdjusted.find(x => x.prevalence === 0.01);
  assert.ok(at1.precision < 0.5, `1% prevalence precision ${at1.precision}`);
  assert.ok(at1.precision < r.overall.precision * 0.5,
    `1% prevalence precision ${at1.precision} vs headline ${r.overall.precision}`);
  assert.match(r.disclaimer, /Not real-world accuracy/);
});
