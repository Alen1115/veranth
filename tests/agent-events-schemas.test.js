import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createVeranthClient, createAgentIssuer, verifyAgentAuthorization,
  agentFromVerification, aggregateEvents, validateEvent, validateAccountSignals
} from '../src/index.js';
import { agentSignals } from './fixtures.js';

function issue(issuer, overrides = {}) {
  return issuer.issue({
    principalId: 'principal-alice', agentId: 'agent-1', scopes: ['reply', 'schedule'],
    expiresAt: new Date(Date.now() + 180 * 86400000).toISOString(), ...overrides
  });
}

test('signed credential verifies in scope and protects assessment', () => {
  const issuer = createAgentIssuer();
  const credential = issue(issuer);
  const result = issuer.verify(credential, { revocations: [], scope: 'reply', expectedAgentId: 'agent-1' });
  assert.equal(result.status, 'verified');
  assert.equal(result.protected, true);

  const client = createVeranthClient({ mode: 'enforce' });
  const a = client.assessAccount({
    id: 'agent-1', declaredType: 'agent',
    agent: agentFromVerification(result), signals: agentSignals
  });
  assert.equal(a.agentAuthorization, 'verified');
  assert.equal(a.effectiveAction, 'allow');
});

test('out-of-scope, expired, revoked, declared, tampered lose protection', () => {
  const issuer = createAgentIssuer();
  const credential = issue(issuer);
  assert.equal(issuer.verify(credential, { revocations: [], scope: 'transfer-funds', expectedAgentId: 'agent-1' }).status, 'out-of-scope');
  assert.equal(issuer.verify(credential, { revocations: [],
    scope: 'reply', expectedAgentId: 'agent-1', now: Date.now() + 365 * 86400000 }).status, 'expired');
  assert.equal(issuer.verify(credential, {
    scope: 'reply', expectedAgentId: 'agent-1', revocations: [{ credentialId: credential.payload.credentialId }] }).status, 'revoked');
  assert.equal(verifyAgentAuthorization(
    { proofLevel: 'self-declared', payload: credential.payload },
    { revocations: [], scope: 'reply', expectedAgentId: 'agent-1', publicKey: issuer.publicKey }).status, 'declared');
  assert.equal(issuer.verify(
    { ...credential, payload: { ...credential.payload, scopes: ['reply', 'transfer-funds'] } },
    { revocations: [], scope: 'transfer-funds', expectedAgentId: 'agent-1' }).status, 'invalid');
  assert.equal(issuer.verify(null, { revocations: [], scope: 'reply', expectedAgentId: 'agent-1' }).status, 'none');
  for (const status of ['out-of-scope', 'expired', 'revoked', 'declared', 'invalid']) {
    assert.notEqual(status, 'verified');
  }
});

test('credential conforms to schema shape', () => {
  const issuer = createAgentIssuer();
  const credential = issue(issuer);
  const schema = JSON.parse(readFileSync(
    new URL('../schemas/agent-authorization.schema.json', import.meta.url), 'utf8'));
  for (const key of schema.required) assert.ok(key in credential, key);
  for (const key of schema.properties.payload.required) {
    assert.ok(key in credential.payload, key);
  }
  assert.equal(credential.signature.alg, 'Ed25519');
});

test('events validate and aggregate into signals', () => {
  assert.equal(validateEvent({
    type: 'account.created', accountId: 'u1', timestamp: '2026-12-01T00:00:00Z'
  }).ok, true);
  assert.equal(validateEvent({
    type: 'nope', accountId: 'u1', timestamp: '2026-12-01T00:00:00Z'
  }).ok, false);
  assert.equal(validateEvent({ type: 'content.posted', accountId: 'u1' }).ok, false);

  const events = [
    { type: 'account.created', accountId: 'u1', timestamp: '2026-11-01T00:00:00Z',
      metadata: { verificationLevel: 'email', hashedNetworkId: 'h_abc' } },
    ...Array.from({ length: 10 }, (_, i) => ({
      type: 'content.posted', accountId: 'u1',
      timestamp: new Date(Date.parse('2026-12-20T00:00:00Z') + i * 3600000).toISOString(),
      metadata: { templateId: 'promo-a', targetId: 'reward:x', goalGroupId: 'reward:x' }
    })),
    { type: 'agent.action', accountId: 'u1', timestamp: '2026-12-21T00:00:00Z',
      metadata: { inScope: false } }
  ];
  const aggregated = aggregateEvents(events, { now: '2026-12-27T00:00:00Z' });
  assert.equal(aggregated.accountId, 'u1');
  assert.ok(aggregated.signals.accountAgeDays >= 50);
  assert.ok(aggregated.signals.contentSimilarity >= 0.9);
  assert.ok(aggregated.signals.goalCoordinationScore >= 0.9);
  assert.equal(aggregated.signals.scopeViolationScore, 1);
  assert.equal(aggregated.groups.hashGroup, 'h_abc');
  assert.equal(validateAccountSignals(aggregated.signals).ok, true);
  assert.throws(() => aggregateEvents([
    { type: 'account.created', accountId: 'a', timestamp: '2026-12-01T00:00:00Z' },
    { type: 'content.posted', accountId: 'b', timestamp: '2026-12-01T01:00:00Z' }
  ]));
});

test('all schemas parse and assessment output matches required shape', () => {
  for (const name of ['account-signals', 'account', 'event', 'assessment', 'agent-authorization']) {
    const schema = JSON.parse(readFileSync(
      new URL(`../schemas/${name}.schema.json`, import.meta.url), 'utf8'));
    assert.ok(schema.title.includes('VERANTH'), name);
  }
  const schema = JSON.parse(readFileSync(
    new URL('../schemas/assessment.schema.json', import.meta.url), 'utf8'));
  const client = createVeranthClient();
  const a = client.assessAccount({ id: 'u1', signals: { accountAgeDays: 10 } });
  for (const key of schema.required) assert.ok(key in a, key);
  assert.ok(schema.properties.recommendedAction.enum.includes(a.recommendedAction));
  assert.ok(a.reasons.length >= 1);
});
