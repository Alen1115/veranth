// Audit fix #5: agent credential binding.
// - verify requires expectedAgentId and compares it to the signed
//   payload (missing/mismatch fail closed with explicit reason codes)
// - the brand binds ONE requested scope + verifiedAt (5-minute TTL);
//   the engine downgrades stale brands and judges out-of-scope from
//   account.requestedScope itself, no caller-raised score needed
// - a revocation discovered in-process invalidates earlier brands
//   for the same credentialId (registry); the TTL bounds the same
//   window across processes
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createVeranthClient, createAgentIssuer, agentFromVerification,
  validateAccount, AGENT_REASON_CODES, VERANTH_REASON_CODES,
  AGENT_VERIFICATION_TTL_MS
} from '../src/index.js';
import {
  agentAuthorizationStatus, scoreAccount, __brandAgentAuthorization
} from '../src/engine.js';
import { agentSignals } from './fixtures.js';

const enforce = createVeranthClient({ mode: 'enforce' });
const DAY = 86400000;
function issue(issuer, overrides = {}) {
  return issuer.issue({
    principalId: 'principal-alice', agentId: 'agent-1',
    scopes: ['reply', 'schedule'],
    expiresAt: new Date(Date.now() + 90 * DAY).toISOString(), ...overrides
  });
}
const assess = (agent, requestedScope, signals = agentSignals) =>
  enforce.assessAccount({
    id: 'agent-1', declaredType: 'agent', agent, requestedScope, signals
  });

test('binding: missing or malformed expectedAgentId is invalid, never verified', () => {
  const issuer = createAgentIssuer();
  const credential = issue(issuer);
  // The pre-fix call shape must now fail closed, explicitly.
  for (const options of [
    { scope: 'reply' },
    { revocations: [], scope: 'reply', expectedAgentId: '' },
    { revocations: [], scope: 'reply', expectedAgentId: 42 },
    { revocations: [], scope: 'reply', expectedAgentId: ' agent-1 ' },
    { revocations: [], scope: 'reply', expectedAgentId: 'x'.repeat(129) },
    { revocations: [], scope: 'reply', expectedAgentId: null }
  ]) {
    const r = issuer.verify(credential, options);
    assert.equal(r.status, 'invalid', JSON.stringify(options));
    assert.equal(r.protected, false);
    assert.equal(r.reasons[0].code, 'agent-expected-id-required');
  }
  assert.ok(AGENT_REASON_CODES.includes('agent-expected-id-required'));
  assert.ok(AGENT_REASON_CODES.includes('agent-id-mismatch'));
});

test('binding: credential issued to another agent cannot be replayed', () => {
  const issuer = createAgentIssuer();
  const credential = issue(issuer);
  const r = issuer.verify(credential,
    { revocations: [], scope: 'reply', expectedAgentId: 'agent-2' });
  assert.equal(r.status, 'invalid');
  assert.equal(r.protected, false);
  assert.equal(r.reasons[0].code, 'agent-id-mismatch');
  const a = assess(agentFromVerification(r), 'reply');
  assert.equal(a.agentAuthorization, 'declared');
  assert.notEqual(a.effectiveAction, 'allow');
  // Identity is judged on the signature-verified payload only: a
  // forged credential reports the signature failure, not a mismatch.
  const forged = issuer.verify(
    { ...credential, payload: { ...credential.payload, agentId: 'agent-2' } },
    { revocations: [], scope: 'reply', expectedAgentId: 'agent-2' });
  assert.equal(forged.reasons[0].code, 'agent-signature-invalid');
  // Mismatch also wins over expiry: wrong agent is wrong agent.
  const expired = issue(issuer, {
    issuedAt: new Date(Date.now() - 10 * DAY).toISOString(),
    expiresAt: new Date(Date.now() - DAY).toISOString()
  });
  assert.equal(issuer.verify(expired,
    { revocations: [], scope: 'reply', expectedAgentId: 'agent-2' }).reasons[0].code,
    'agent-id-mismatch');
  // Even a declared-only claim naming another agent is a mismatch.
  assert.equal(issuer.verify(
    { proofLevel: 'self-declared', payload: credential.payload },
    { revocations: [], scope: 'reply', expectedAgentId: 'agent-2' }).reasons[0].code,
    'agent-id-mismatch');
});

test('binding: brand protects only the one scope it was verified for', () => {
  const issuer = createAgentIssuer();
  const credential = issue(issuer);
  const agent = agentFromVerification(issuer.verify(credential,
    { revocations: [], scope: 'reply', expectedAgentId: 'agent-1' }));
  assert.equal(agent.requestedScope, 'reply');
  assert.equal(assess(agent, 'reply').agentAuthorization, 'verified');
  assert.equal(assess(agent, 'reply').effectiveAction, 'allow');
  // Omitting requestedScope assesses the verified action itself.
  assert.equal(assess(agent, undefined).agentAuthorization, 'verified');
  // 'schedule' is inside the credential scopes but is not the bound
  // scope: protection withheld until re-verified for schedule.
  const mismatch = assess(agent, 'schedule');
  assert.equal(mismatch.agentAuthorization, 'declared');
  assert.ok(mismatch.reasons.some(r => r.code === 'agent-scope-mismatch'));
  assert.notEqual(mismatch.effectiveAction, 'allow');
  const reverified = agentFromVerification(issuer.verify(credential,
    { revocations: [], scope: 'schedule', expectedAgentId: 'agent-1' }));
  assert.equal(assess(reverified, 'schedule').agentAuthorization, 'verified');
  // Mutating the agent object cannot rebind the brand.
  agent.requestedScope = 'transfer-funds';
  agent.scopes.push('transfer-funds');
  assert.equal(assess(agent, 'reply').agentAuthorization, 'verified');
  assert.equal(assess(agent, 'transfer-funds').agentAuthorization,
    'out-of-scope');
});

test('binding: engine judges out-of-scope itself, no raised score needed', () => {
  const issuer = createAgentIssuer();
  const credential = issue(issuer);
  const agent = agentFromVerification(issuer.verify(credential,
    { revocations: [], scope: 'reply', expectedAgentId: 'agent-1' }));
  // scopeViolationScore deliberately 0: requestedScope alone decides.
  const a = assess(agent, 'transfer-funds',
    { ...agentSignals, scopeViolationScore: 0 });
  assert.equal(a.agentAuthorization, 'out-of-scope');
  assert.equal(a.effectiveAction, 'challenge');
  assert.ok(a.reasons.some(r => r.code === 'agent-out-of-scope'));
  // Even an unbranded declared agent is judged against its claimed
  // scopes (safe direction: claims never grant, only withhold).
  const declared = assess(
    { principalId: 'p', agentId: 'agent-1', scopes: ['reply'],
      proofLevel: 'self-declared' },
    'transfer-funds', { ...agentSignals, scopeViolationScore: 0 });
  assert.equal(declared.agentAuthorization, 'out-of-scope');
  assert.notEqual(declared.effectiveAction, 'allow');
  // Malformed requestedScope fails closed at both layers.
  assert.equal(validateAccount({
    id: 'agent-1', signals: agentSignals, agent, requestedScope: 42
  }).ok, false);
  const raw = scoreAccount({
    id: 'agent-1', signals: agentSignals, agent, requestedScope: 42
  });
  assert.equal(raw.agentAuthorization, 'declared');
  assert.ok(raw.reasons.some(r => r.code === 'agent-scope-mismatch'));
});

test('binding: verification freshness is 5 minutes, then re-verify', () => {
  assert.equal(AGENT_VERIFICATION_TTL_MS, 5 * 60 * 1000);
  const issuer = createAgentIssuer();
  const credential = issue(issuer, {
    issuedAt: new Date(Date.now() - 10 * 60000).toISOString()
  });
  const staleResult = issuer.verify(credential, { revocations: [],
    scope: 'reply', expectedAgentId: 'agent-1',
    now: Date.now() - 6 * 60000
  });
  assert.equal(staleResult.status, 'verified'); // valid when verified
  const staleAgent = agentFromVerification(staleResult);
  assert.equal(staleAgent.authorizationStatus, 'declared'); // stale now
  const a = assess(staleAgent, 'reply');
  assert.equal(a.agentAuthorization, 'declared');
  assert.ok(a.reasons.some(r => r.code === 'agent-verification-stale'));
  assert.notEqual(a.effectiveAction, 'allow');
  assert.ok(VERANTH_REASON_CODES.includes('agent-verification-stale'));
  assert.ok(VERANTH_REASON_CODES.includes('agent-scope-mismatch'));

  // Exact boundary, via injectable engine time.
  const fresh = issuer.verify(credential,
    { revocations: [], scope: 'reply', expectedAgentId: 'agent-1' });
  const freshAgent = agentFromVerification(fresh);
  const t = Date.parse(fresh.verifiedAt);
  assert.equal(agentAuthorizationStatus(
    { agent: freshAgent, requestedScope: 'reply' }, t), 'verified');
  assert.equal(agentAuthorizationStatus(
    { agent: freshAgent, requestedScope: 'reply' },
    t + AGENT_VERIFICATION_TTL_MS), 'verified');
  assert.equal(agentAuthorizationStatus(
    { agent: freshAgent, requestedScope: 'reply' },
    t + AGENT_VERIFICATION_TTL_MS + 1), 'declared');

  // A verifiedAt far in the future is not yet valid either.
  const future = issuer.verify(credential, { revocations: [],
    scope: 'reply', expectedAgentId: 'agent-1',
    now: Date.now() + 10 * 60000
  });
  assert.equal(future.status, 'verified');
  assert.equal(agentFromVerification(future).authorizationStatus, 'declared');
});

test('binding: revocation invalidates cached brands in this process', () => {
  const issuer = createAgentIssuer();
  const credential = issue(issuer);
  const result = issuer.verify(credential,
    { revocations: [], scope: 'reply', expectedAgentId: 'agent-1' });
  const cachedAgent = agentFromVerification(result);
  assert.equal(assess(cachedAgent, 'reply').agentAuthorization, 'verified');
  assert.equal(assess(cachedAgent, 'reply').effectiveAction, 'allow');

  const revoked = issuer.verify(credential, {
    scope: 'reply', expectedAgentId: 'agent-1',
    revocations: [credential.payload.credentialId]
  });
  assert.equal(revoked.status, 'revoked');

  // The previously cached object, and even the old result object,
  // stop protecting immediately — no waiting for the TTL.
  const after = assess(cachedAgent, 'reply');
  assert.equal(after.agentAuthorization, 'revoked');
  assert.notEqual(after.effectiveAction, 'allow');
  assert.ok(after.reasons.some(r => r.code === 'agent-revoked'));
  assert.equal(agentFromVerification(result).authorizationStatus, 'revoked');
  // Forgetting the revocation list later does not resurrect it.
  assert.equal(issuer.verify(credential,
    { revocations: [], scope: 'reply', expectedAgentId: 'agent-1' }).status, 'revoked');
  // A different credential for the same agent is unaffected.
  const reissued = issue(issuer);
  assert.equal(issuer.verify(reissued,
    { revocations: [], scope: 'reply', expectedAgentId: 'agent-1' }).status, 'verified');
});

test('binding: validateAccount carries requestedScope and brand fields', () => {
  const issuer = createAgentIssuer();
  const credential = issue(issuer);
  const agent = agentFromVerification(issuer.verify(credential,
    { revocations: [], scope: 'reply', expectedAgentId: 'agent-1' }));
  const filled = validateAccount(
    { id: 'agent-1', signals: agentSignals, agent });
  assert.equal(filled.ok, true);
  assert.equal(filled.value.requestedScope, 'reply');
  assert.equal(filled.value.agent.credentialId,
    credential.payload.credentialId);
  assert.equal(filled.value.agent.requestedScope, 'reply');
  assert.ok(filled.value.agent.verifiedAt);
  assert.equal(filled.value.agent.authorizationStatus, 'verified');
  // Explicit account-level scope wins and is judged as a mismatch.
  const explicit = validateAccount({
    id: 'agent-1', signals: agentSignals, agent,
    requestedScope: 'schedule'
  });
  assert.equal(explicit.ok, true);
  assert.equal(explicit.value.requestedScope, 'schedule');
  assert.equal(explicit.value.agent.authorizationStatus, 'declared');
});

test('binding: dashboard synthetic brands keep working (no verifiedAt)', () => {
  // index.html makeAgent brands synthetic agents without credentialId
  // or verifiedAt; they must not decay while the dashboard sits open.
  const agent = __brandAgentAuthorization({
    principalId: 'principal-100', scopes: ['reply', 'schedule'],
    proofLevel: 'signed', expiresInDays: 90, revoked: false
  }, {
    status: 'verified', principalId: 'principal-100',
    agentId: 'synthetic-agent-1', scopes: ['reply', 'schedule']
  });
  assert.equal(agentAuthorizationStatus({ agent }), 'verified');
  assert.equal(agentAuthorizationStatus(
    { agent }, Date.now() + 365 * DAY), 'verified');
});
