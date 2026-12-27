// Minimal signal pipeline (IMPROVEMENTS #4): CSV/JSON events ->
// signals -> shadow assessment, end to end on the bundled example.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import {
  parseEventsCsv, parseEventsJson, eventsToAccounts,
  createVeranthClient, VeranthValidationError
} from '../src/index.js';
import { runSignalPipeline } from '../examples/signal-pipeline/index.js';

const csvText = readFileSync(
  new URL('../examples/signal-pipeline/events.csv', import.meta.url), 'utf8');

test('bundled CSV export runs events -> signals -> shadow dispositions', () => {
  const events = parseEventsCsv(csvText);
  assert.ok(events.length > 300);
  const { accounts, report, result } = runSignalPipeline(events);
  assert.equal(accounts.length, 11);
  const byId = Object.fromEntries(
    result.assessments.map(a => [a.accountId, a]));
  // Established real + dorm users sharing an exit: allowed.
  for (const id of ['real-1', 'dorm-1', 'dorm-2', 'dorm-3']) {
    assert.equal(byId[id].recommendedAction, 'allow', id);
  }
  // Coordinated farm: flagged (challenge — export lacks sync/network
  // signals, so confidence stays low and nobody is hard-blocked).
  for (let i = 1; i <= 6; i++) {
    assert.notEqual(byId[`farm-${i}`].recommendedAction, 'allow', `farm-${i}`);
    assert.notEqual(byId[`farm-${i}`].recommendedAction, 'block', `farm-${i}`);
  }
  // Sparse new user: challenged, never blocked.
  assert.equal(byId['new-1'].recommendedAction, 'challenge');
  // Shadow: nothing enforced.
  assert.ok(result.assessments.every(a => a.effectiveAction === 'allow' && a.shadow));
  // Cross-account enrichment + honest missing-signal reporting.
  const farmReport = report.find(r => r.accountId === 'farm-1');
  assert.equal(farmReport.sharedHashClusterSize, 6);
  assert.ok(farmReport.missingSignals.includes('syncScore'));
  assert.ok(farmReport.missingSignals.includes('networkClustering'));
});

test('CSV parser rejects raw-identifier columns and bad rows', () => {
  assert.throws(() => parseEventsCsv(
    'type,accountId,timestamp,rawIp\ncontent.posted,u1,2026-12-01T00:00:00Z,1.2.3.4\n'),
    e => e instanceof VeranthValidationError &&
      e.errors.some(x => x.code === 'unknown_field'));
  assert.throws(() => parseEventsCsv(
    'type,accountId,timestamp\nnope,u1,2026-12-01T00:00:00Z\n'),
    e => e instanceof VeranthValidationError);
  assert.throws(() => parseEventsCsv(''), VeranthValidationError);
  // Quoted fields and booleans parse correctly.
  const events = parseEventsCsv(
    'type,accountId,timestamp,templateId,reportUpheld\n' +
    'report.filed,"u,1",2026-12-01T00:00:00Z,"tpl ""a""",true\n');
  assert.equal(events[0].accountId, 'u,1');
  assert.equal(events[0].metadata.templateId, 'tpl "a"');
  assert.equal(events[0].metadata.reportUpheld, true);
});

test('JSON export path reaches the same accounts', () => {
  const events = parseEventsCsv(csvText);
  const fromJson = parseEventsJson(JSON.stringify(events));
  const a = eventsToAccounts(events, { now: '2026-12-27T00:00:00Z' });
  const b = eventsToAccounts(fromJson, { now: '2026-12-27T00:00:00Z' });
  assert.deepEqual(
    b.accounts.map(x => x.id), a.accounts.map(x => x.id));
  assert.throws(() => parseEventsJson('{"not":"an array"}'),
    VeranthValidationError);
  assert.throws(() => parseEventsJson('not json'), VeranthValidationError);
});

test('pipeline output feeds assessBatch and feedback calibration', () => {
  const { accounts } = eventsToAccounts(parseEventsCsv(csvText),
    { now: '2026-12-27T00:00:00Z' });
  const client = createVeranthClient();
  const result = client.assessBatch(accounts);
  assert.equal(result.summary.errorCount, 0);
  for (const a of result.assessments) {
    client.recordFeedback({
      accountId: a.accountId,
      recommendedAction: a.recommendedAction,
      humanLabel: a.accountId.startsWith('farm-')
        ? 'confirmed-abuse' : 'confirmed-legit'
    });
  }
  const summary = client.summarizeFeedback();
  assert.equal(summary.fn, 0);
  assert.equal(summary.fp, 1); // sparse new-1 challenged: the known friction
});

test('signal pipeline example runs locally and prints clear output', () => {
  const out = execFileSync(process.execPath,
    ['examples/signal-pipeline/index.js'],
    { cwd: new URL('..', import.meta.url), encoding: 'utf8', timeout: 30000 });
  assert.ok(out.includes('VERANTH signal pipeline'));
  assert.ok(out.includes('shadow'));
});
