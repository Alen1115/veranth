// Appeal/label feedback API + API version / error codes / custom
// thresholds (IMPROVEMENTS #18/#19).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createVeranthClient, validateFeedbackRecord, summarizeFeedback,
  feedbackToEvents, applyAppealOutcome, VeranthValidationError,
  validateEvent,
  VERANTH_API_VERSION, VERANTH_ERROR_CODES
} from '../src/index.js';
import { normalSignals, farmSignals } from './fixtures.js';

test('assessments, batches and config carry apiVersion', () => {
  const client = createVeranthClient();
  assert.equal(VERANTH_API_VERSION, '1');
  assert.equal(client.config.apiVersion, '1');
  const a = client.assessAccount({ id: 'u1', signals: normalSignals });
  assert.equal(a.apiVersion, '1');
  const batch = client.assessBatch([{ id: 'u1', signals: normalSignals }]);
  assert.equal(batch.apiVersion, '1');
  const fallback = client.assessAccountSafe({ id: 'bad', signals: { cadenceRegularity: 9 } });
  assert.equal(fallback.apiVersion, '1');
  assert.equal(fallback.error.code, 'VERANTH_VALIDATION_FAILED');
  assert.ok(fallback.error.errors.every(e => typeof e.code === 'string'));
});

test('validation errors carry stable codes, not just messages', () => {
  const client = createVeranthClient();
  assert.throws(
    () => client.assessAccount({ signals: {} }),
    e => e instanceof VeranthValidationError &&
      e.code === 'VERANTH_VALIDATION_FAILED' &&
      e.errors.some(x => x.path.endsWith('id') && x.code === 'required'));
  assert.throws(
    () => client.assessAccount({ id: 'x', signals: { cadenceRegularity: 2 } }),
    e => e.errors.some(x => x.code === 'out_of_range'));
  // Unknown account/event fields are ignored unread since
  // red-team M2 (million-key enumeration DoS), never stored or
  // echoed; the unknown_field code still exists for strict
  // surfaces (CSV columns, options, signed structures).
  const ev = validateEvent({
    type: 'content.posted', accountId: 'x',
    timestamp: '2026-01-01T00:00:00Z', bogusField: 1
  });
  assert.equal(ev.ok, true);
  assert.equal('bogusField' in ev.value, false);
  assert.throws(
    () => createVeranthClient({ policy: 'yolo' }),
    e => e.code === 'VERANTH_INVALID_OPTION');
  for (const code of ['VERANTH_VALIDATION_FAILED', 'VERANTH_INVALID_OPTION',
    'required', 'unknown_field', 'out_of_range', 'duplicate']) {
    assert.ok(VERANTH_ERROR_CODES.includes(code), code);
  }
});

test('custom thresholds merge over preset and change dispositions', () => {
  const base = createVeranthClient();
  const strict = createVeranthClient({ thresholds: { challengeTrust: 95 } });
  assert.equal(strict.config.customThresholds, true);
  assert.equal(strict.config.thresholds.challengeTrust, 95);
  assert.equal(strict.config.thresholds.blockCoordination, 70); // preset kept
  assert.equal(base.config.customThresholds, false);
  // Goal/longWindow evidence present so no autoclear path bypasses the
  // trust thresholds being tested.
  const input = { id: 'u1', signals: { ...normalSignals,
    goalCoordinationScore: 0.6, longWindowCoordination: 0.6 } };
  assert.equal(base.assessAccount(input).recommendedAction, 'allow');
  assert.equal(strict.assessAccount(input).recommendedAction, 'challenge');
});

test('custom thresholds cannot lower blocking safety floors', () => {
  for (const thresholds of [
    { minBlockConfidence: 10 }, { blockCoordination: 20 },
    { blockAutomation: 0 }, { nope: 1 }, { challengeTrust: 101 },
    { challengeTrust: 'high' }, { reviewTrust: 70, challengeTrust: 60 }
  ]) {
    assert.throws(() => createVeranthClient({ thresholds }),
      e => e.code === 'VERANTH_INVALID_OPTION', JSON.stringify(thresholds));
  }
  // Even the most aggressive allowed config never blocks low confidence.
  const aggressive = createVeranthClient({
    mode: 'enforce',
    thresholds: { blockCoordination: 50, blockAutomation: 50, minBlockConfidence: 50 }
  });
  const empty = aggressive.assessAccount({ id: 'e', signals: {} });
  assert.notEqual(empty.recommendedAction, 'block');
});

test('feedback records validate, ignore free text unread, reject empty signals', () => {
  assert.equal(validateFeedbackRecord({
    accountId: 'a1', recommendedAction: 'challenge', humanLabel: 'confirmed-legit'
  }).ok, true);
  // Unknown fields (free text / personal data) are ignored unread
  // since the red-team M2 residual: never stored or echoed, and
  // never enumerated on an attacker-sized record.
  const withNote = validateFeedbackRecord({
    accountId: 'a1', recommendedAction: 'challenge',
    humanLabel: 'confirmed-legit', note: 'looks fine to me'
  });
  assert.equal(withNote.ok, true);
  assert.equal('note' in withNote.value, false);
  assert.equal(JSON.stringify(withNote.value).includes('looks fine'), false);
  // A private-key-shaped field name still errors loudly.
  assert.equal(validateFeedbackRecord({
    accountId: 'a1', recommendedAction: 'challenge',
    humanLabel: 'confirmed-legit', privateKey: 'x'
  }).ok, false);
  assert.equal(validateFeedbackRecord({
    accountId: 'a1', recommendedAction: 'challenge'
  }).ok, false); // no human signal teaches nothing
  assert.equal(validateFeedbackRecord({
    accountId: 'a1', recommendedAction: 'challenge', appealOutcome: 'approved'
  }).ok, true);
});

test('client feedback loop: record, summarize, export events, dedupe', () => {
  const client = createVeranthClient();
  client.recordFeedback({ accountId: 'f1', recommendedAction: 'review',
    humanLabel: 'confirmed-abuse', source: 'manual-review' });
  client.recordFeedback({ accountId: 'u1', recommendedAction: 'challenge',
    humanLabel: 'confirmed-legit', appealOutcome: 'approved',
    source: 'appeal', decidedAt: '2026-12-27T00:00:00Z' });
  client.recordFeedback({ accountId: 'u2', recommendedAction: 'allow',
    humanLabel: 'confirmed-legit' });
  client.recordFeedback({ accountId: 'f2', recommendedAction: 'allow',
    humanLabel: 'confirmed-abuse' });
  const summary = client.summarizeFeedback();
  assert.equal(summary.total, 4);
  assert.deepEqual([summary.tp, summary.fp, summary.tn, summary.fn], [1, 1, 1, 1]);
  assert.equal(summary.observedPrecision, 0.5);
  assert.equal(summary.observedRecall, 0.5);
  assert.equal(summary.appeals.approvalRate, 1);
  assert.ok(summary.notes.some(n => /never changes thresholds automatically|不會自動改門檻/.test(n)));
  const events = client.feedbackEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'appeal.submitted');
  assert.equal(events[0].metadata.appealApproved, true);
  // Duplicate caller id cannot double-count one human decision.
  client.recordFeedback({ id: 'decision-1', accountId: 'x',
    recommendedAction: 'allow', humanLabel: 'ambiguous' });
  assert.throws(() => client.recordFeedback({ id: 'decision-1', accountId: 'y',
    recommendedAction: 'allow', humanLabel: 'ambiguous' }),
    e => e.code === 'VERANTH_DUPLICATE_FEEDBACK');
  assert.equal(client.listFeedback().length, 5);
  client.clearFeedback();
  assert.equal(client.summarizeFeedback().total, 0);
});

test('summarizeFeedback is pure and rejects invalid records', () => {
  assert.throws(() => summarizeFeedback([{ accountId: 'x' }]),
    e => e instanceof VeranthValidationError);
  assert.throws(() => feedbackToEvents([{
    accountId: 'x', recommendedAction: 'review', appealOutcome: 'approved'
  }]), /decidedAt/); // decided appeal needs a timestamp to become an event
});

test('applyAppealOutcome: approved allows, rejected never escalates', () => {
  const client = createVeranthClient({ mode: 'enforce' });
  const a = client.assessAccount({ id: 'f1', signals: farmSignals,
    hashGroup: 'h', contentGroup: 'c', syncGroup: 's', goalGroup: 'g',
    longWindowGroup: 'l' });
  assert.notEqual(a.recommendedAction, 'allow');
  const approved = applyAppealOutcome(a, 'approved');
  assert.equal(approved.finalAction, 'allow');
  assert.equal(approved.recommendedAction, a.recommendedAction); // kept for calibration
  assert.ok(approved.reasons.some(r => r.code === 'appeal-approved'));
  for (const outcome of ['rejected', 'pending', 'none']) {
    assert.equal(applyAppealOutcome(a, outcome).finalAction, a.recommendedAction);
  }
  assert.throws(() => applyAppealOutcome(a, 'whatever'),
    e => e instanceof VeranthValidationError);
});

test('feedback schema parses and matches the record shape', () => {
  const schema = JSON.parse(readFileSync(
    new URL('../schemas/feedback.schema.json', import.meta.url), 'utf8'));
  assert.ok(schema.title.includes('VERANTH'));
  const client = createVeranthClient();
  const record = client.recordFeedback({
    accountId: 'a1', recommendedAction: 'challenge', humanLabel: 'confirmed-legit'
  });
  for (const key of Object.keys(record)) {
    assert.ok(key in schema.properties, key);
  }
});
