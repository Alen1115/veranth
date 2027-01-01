// VERANTH Pass tests (written by Muse): defaults, packs, tiers,
// presets, challenge-response, and every anti-fake-pass attack.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  createPassOwner, createPassAgent, createPassAttester, issuePass,
  renewPass, revokePass, createPassChallenge, presentPass,
  verifyPassPresentation, evaluatePassPreset, recommendPassAction,
  formatPassAdminCard, formatPassMemberLabel, derivePairwiseOwnerRef,
  ownerKeyFingerprint, signIdentityAttestation, PASS_REASON_CODES,
  PERMISSION_PACKS, COMMUNITY_PRESETS, VERANTH_VERSION
} from '../src/index.js';

const DAY = 86400000;
const COMMUNITY = 'discord-demo';

function setup({ tier = 2, pack = 'community-helper', issuedDaysAgo = 14,
  communities, attester, ...rest } = {}) {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const input = {
    agentId: 'helper-1',
    agentDisplayName: '攻略小幫手',
    agentPublicKey: agent.publicKey,
    purpose: '公開回答攻略問題',
    tier,
    permissionPack: pack,
    communities: communities ?? [COMMUNITY],
    ownerRef: owner.ownerRefFor(COMMUNITY),
    issuedAt: Date.now() - issuedDaysAgo * DAY,
    ...rest
  };
  if (input.identityVerified && !input.attestationSignature) {
    attester = attester ?? createPassAttester();
    input.passId = input.passId ?? 'pass-attested-1';
    const issuedAt = new Date(Date.now() - DAY).toISOString();
    const expiresAt = new Date(Date.now() + 88 * DAY).toISOString();
    input.attestationIssuedAt = issuedAt;
    input.attestationExpiresAt = expiresAt;
    input.attesterPublicKey = attester.publicKeyText;
    input.attestationSignature = attester.sign({
      passId: input.passId, agentId: input.agentId,
      agentPublicKey: agent.publicKeyText,
      agentDisplayName: input.agentDisplayName,
      displayName: input.displayName, purpose: input.purpose,
      permissionPack: input.permissionPack,
      communityId: (input.communities ?? [COMMUNITY])[0], tier: 3,
      ownerRef: input.ownerRef,
      attestationRef: input.attestationRef ?? 'attest-1',
      issuedAt, expiresAt
    });
  }
  const pass = owner.issue(input);
  return { owner, agent, pass, attester };
}
function present(owner, agent, pass, {
  communityId = COMMUNITY, action = 'public-reply', now,
  expectedAgentId = 'helper-1', revocations = [],
  consumedNonces = new Set(),
  firstSeenAt = pass?.payload?.issuedAt,
  trustedAttesters, communityApprovedOfficial, allowReplayUnsafe,
  issuedNonces, allowSelfMintedUnsafe
} = {}) {
  const challenge = createPassChallenge({ communityId, action, now });
  const proof = agent.present(pass, challenge, { now });
  return verifyPassPresentation(pass, proof, {
    expectedAgentId, communityId, action, now, revocations,
    // Audit round 4 (written by Muse): revocations/issuedNonces
    // are required; the helper supplies the legitimately issued
    // challenge unless a test overrides it.
    issuedNonces: issuedNonces ?? [{ nonce: challenge.nonce, communityId, action, agentId: expectedAgentId, issuedAt: challenge.issuedAt, expiresAt: challenge.expiresAt }],
    allowSelfMintedUnsafe,
    consumedNonces, firstSeenAt: firstSeenAt ?? undefined, trustedAttesters,
    communityApprovedOfficial, allowReplayUnsafe,
    ownerPublicKey: owner.publicKey
  });
}

test('pass defaults: tier 2, 30-day expiry, public-qa pack', () => {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const pass = owner.issue({
    agentId: 'a1', agentDisplayName: 'Helper', agentPublicKey: agent.publicKey,
    purpose: 'Answer questions', communities: [COMMUNITY],
    ownerRef: owner.ownerRefFor(COMMUNITY)
  });
  assert.equal(pass.type, 'community-agent-pass');
  assert.equal(pass.payload.accountability.tier, 2);
  assert.equal(pass.payload.permissionPack, 'public-qa');
  const life = Date.parse(pass.payload.expiresAt) - Date.parse(pass.payload.issuedAt);
  assert.equal(life, 30 * DAY);
  assert.equal(VERANTH_VERSION,
    JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
});

test('permission packs: allowed, prohibited, rate limit, minimum tier', () => {
  assert.deepEqual([...PERMISSION_PACKS['public-qa'].allowed],
    ['public-reply', 'answer-when-mentioned']);
  assert.ok(PERMISSION_PACKS['public-qa'].prohibited.includes('direct-message'));
  assert.ok(PERMISSION_PACKS['public-qa'].prohibited.includes('post-links'));
  assert.ok(PERMISSION_PACKS['community-helper'].allowed.includes('post-links-public'));
  assert.ok(PERMISSION_PACKS['community-helper'].prohibited.includes('direct-message'));
  assert.equal(PERMISSION_PACKS['official-announcements'].minimumTier, 3);
  assert.equal(PERMISSION_PACKS['community-helper'].minimumTier, 2);
  for (const pack of Object.values(PERMISSION_PACKS)) {
    assert.ok(pack.rateLimitPerMinute > 0);
  }
});

test('tier rules: helper needs tier 2, announcements need tier 3', () => {
  assert.throws(() => setup({ tier: 1, pack: 'community-helper' }), /tier 2/);
  assert.throws(() => setup({ tier: 2, pack: 'official-announcements' }), /tier 3/);
  const official = setup({
    tier: 3, pack: 'official-announcements',
    displayName: 'Example Support', identityVerified: true,
    issuerType: 'attested-identity', attestationRef: 'attest-1'
  });
  assert.equal(official.pass.payload.accountability.identityVerified, true);
});

test('tier 3 unattested identity stays self-claimed on the card', () => {
  // Official wording ANYWHERE in an unattested name is refused at
  // issuance now (v0.7.3), including a trailing "Official".
  assert.throws(() => setup({
    tier: 3, pack: 'official-announcements', displayName: 'Claimed Official'
  }), /must not contain/);
  const { owner, agent, pass } = setup({
    tier: 3, pack: 'official-announcements', displayName: 'Example Team'
  });
  assert.equal(pass.payload.accountability.identityVerified, false);
  const res = present(owner, agent, pass, { action: 'post-announcements' });
  assert.equal(res.status, 'verified');
  assert.equal(res.identityAttested, false);
  const card = formatPassAdminCard(
    { verification: res, behavior: { cleanRecord: true } }, 'zh-TW');
  assert.match(card, /自稱是：Example Team（未經第三方證明）/);
  assert.throws(() => setup({
    tier: 3, pack: 'official-announcements', displayName: 'X',
    identityVerified: true
  }), /attested-identity/);
});

test('unknown and PII-shaped fields are rejected at issuance', () => {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const base = {
    agentId: 'a1', agentDisplayName: 'Helper', agentPublicKey: agent.publicKey,
    purpose: 'Answer questions', communities: [COMMUNITY],
    ownerRef: owner.ownerRefFor(COMMUNITY)
  };
  for (const extra of [
    { email: 'someone@example.com' }, { realName: 'Real Name' },
    { ipAddress: '203.0.113.1' }, { token: 'secret' },
    { privateChats: [] }, { behaviorScore: 100 }
  ]) {
    assert.throws(() => owner.issue({ ...base, ...extra }), /unknown field/);
  }
  assert.throws(
    () => owner.issue({ ...base, purpose: 'mail me at a@example.com' }), /purpose/);
});

test('hostile getters fail closed at issuance', () => {
  const owner = createPassOwner();
  const hostile = {};
  Object.defineProperty(hostile, 'agentId', {
    enumerable: true, get() { throw new Error('boom'); }
  });
  assert.throws(() => owner.issue(hostile), /could not be read/);
});

test('pairwise owner refs differ across communities', () => {
  const owner = createPassOwner();
  const a = derivePairwiseOwnerRef(owner.publicKey, 'community-a');
  const b = derivePairwiseOwnerRef(owner.publicKey, 'community-b');
  assert.notEqual(a, b);
  assert.equal(a, owner.ownerRefFor('community-a'));
});

test('community presets evaluate tier and new-pass observation', () => {
  assert.equal(COMMUNITY_PRESETS.open.minimumTier, 1);
  assert.equal(COMMUNITY_PRESETS.general.minimumTier, 2);
  assert.equal(COMMUNITY_PRESETS.strict.restrictNewPasses, true);
  const tier1 = setup({ tier: 1, pack: 'public-qa', issuedDaysAgo: 1 });
  const general = evaluatePassPreset(tier1.pass, 'general');
  assert.equal(general.meetsMinimumTier, false);
  assert.equal(general.observation, true);
  const open = evaluatePassPreset(tier1.pass, 'open');
  assert.equal(open.meetsMinimumTier, true);
  assert.equal(open.observation, false);
});

test('happy path: challenge-response presentation verifies', () => {
  const { owner, agent, pass } = setup();
  const res = present(owner, agent, pass);
  assert.equal(res.status, 'verified');
  assert.equal(res.authorized, true);
  const rec = recommendPassAction(res, { cleanRecord: true, preset: 'general' });
  assert.equal(rec.recommendation, 'allow');
});

test('screenshot or claim without proof earns nothing', () => {
  const { owner, pass } = setup();
  const noProof = verifyPassPresentation(pass, null, {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'direct-message', ownerPublicKey: owner.publicKey,
    consumedNonces: new Set()
  });
  assert.equal(noProof.status, 'declared');
  assert.equal(noProof.authorized, false);
  assert.equal(recommendPassAction(noProof).recommendation, 'block');
  const claimOnly = verifyPassPresentation(
    { proofLevel: 'self-declared', payload: pass.payload }, null, {
      expectedAgentId: 'helper-1', communityId: COMMUNITY,
      action: 'public-reply', ownerPublicKey: owner.publicKey,
      consumedNonces: new Set()
    });
  assert.equal(claimOnly.status, 'declared');
  assert.equal(recommendPassAction(claimOnly).recommendation, 'review');
});

test('proof from the wrong agent key fails', () => {
  const { owner, agent, pass } = setup();
  const impostor = createPassAgent();
  const challenge = createPassChallenge(
    { communityId: COMMUNITY, action: 'public-reply' });
  assert.throws(() => impostor.present(pass, challenge), /does not match/);
  const proof = agent.present(pass, challenge);
  proof.signature = { alg: 'Ed25519', value: 'A'.repeat(86) };
  const res = verifyPassPresentation(pass, proof, {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'public-reply', ownerPublicKey: owner.publicKey,
    consumedNonces: new Set()
  });
  assert.equal(res.status, 'invalid');
  assert.equal(res.reasons[0].code, 'pass-proof-invalid');
});

test('pass presented for a different expected agent fails', () => {
  const { owner, agent, pass } = setup();
  const res = present(owner, agent, pass, { expectedAgentId: 'someone-else' });
  assert.equal(res.status, 'invalid');
  assert.equal(res.reasons[0].code, 'pass-agent-mismatch');
});

test('expired challenge and replayed proof fail', () => {
  const { owner, agent, pass } = setup();
  const past = Date.now() - 10 * 60000;
  const challenge = createPassChallenge(
    { communityId: COMMUNITY, action: 'public-reply', now: past });
  const proof = agent.present(pass, challenge, { now: past });
  const expired = verifyPassPresentation(pass, proof, {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'public-reply', ownerPublicKey: owner.publicKey,
    consumedNonces: new Set()
  });
  assert.equal(expired.reasons[0].code, 'pass-challenge-expired');

  const consumed = new Set();
  const first = present(owner, agent, pass, { consumedNonces: consumed });
  assert.equal(first.status, 'verified');
  const challenge2 = createPassChallenge(
    { communityId: COMMUNITY, action: 'public-reply' });
  const proof2 = agent.present(pass, challenge2);
  const opts = {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'public-reply', ownerPublicKey: owner.publicKey,
    consumedNonces: consumed, revocations: [],
    issuedNonces: [{ nonce: challenge2.nonce, communityId: COMMUNITY, action: 'public-reply', agentId: 'helper-1', issuedAt: challenge2.issuedAt, expiresAt: challenge2.expiresAt }]
  };
  assert.equal(verifyPassPresentation(pass, proof2, opts).status, 'verified');
  const replay = verifyPassPresentation(pass, proof2, opts);
  assert.equal(replay.status, 'invalid');
  assert.equal(replay.reasons[0].code, 'pass-challenge-replayed');
});

test('tampered pass fails signature check', () => {
  const { owner, agent, pass } = setup({ tier: 1, pack: 'public-qa' });
  const tampered = {
    ...pass,
    payload: { ...pass.payload, purpose: 'Send giveaway links' }
  };
  const challenge = createPassChallenge(
    { communityId: COMMUNITY, action: 'public-reply' });
  const proof = agent.present(tampered, challenge);
  const res = verifyPassPresentation(tampered, proof, {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'public-reply', ownerPublicKey: owner.publicKey,
    consumedNonces: new Set()
  });
  assert.equal(res.status, 'invalid');
  assert.equal(res.reasons[0].code, 'pass-signature-invalid');
});

test('widened pack fields in a tampered pass are malformed', () => {
  const { owner, agent, pass } = setup({ tier: 1, pack: 'public-qa' });
  const widened = {
    ...pass,
    payload: {
      ...pass.payload,
      allowedActions: [...pass.payload.allowedActions, 'direct-message']
    }
  };
  const challenge = createPassChallenge(
    { communityId: COMMUNITY, action: 'public-reply' });
  const proof = agent.present(pass, challenge);
  const res = verifyPassPresentation(widened, proof, {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'direct-message', ownerPublicKey: owner.publicKey,
    consumedNonces: new Set()
  });
  assert.equal(res.status, 'invalid');
  assert.equal(res.authorized, false);
});

test('wrong community fails; one pass is one community for all tiers', () => {
  const bound = setup();
  const challenge = createPassChallenge(
    { communityId: COMMUNITY, action: 'public-reply' });
  const proof = bound.agent.present(bound.pass, challenge);
  const wrong = verifyPassPresentation(bound.pass, proof, {
    expectedAgentId: 'helper-1', communityId: 'other-community',
    action: 'public-reply', ownerPublicKey: bound.owner.publicKey,
    consumedNonces: new Set()
  });
  assert.equal(wrong.status, 'out-of-scope');
  assert.equal(wrong.reasons[0].code, 'pass-community-mismatch');
  assert.throws(() => setup({
    tier: 1, pack: 'public-qa', communities: 'any-participating'
  }), /exactly one community/);
  assert.throws(() => setup({
    tier: 1, pack: 'public-qa', communities: [COMMUNITY, 'web-forum-demo']
  }), /exactly one community/);
});

test('out-of-scope action (DM on a public-qa pass) is blocked', () => {
  const { owner, agent, pass } = setup({ tier: 1, pack: 'public-qa' });
  const challenge = createPassChallenge(
    { communityId: COMMUNITY, action: 'public-reply' });
  const proof = agent.present(pass, challenge);
  for (const action of ['direct-message', 'post-links']) {
    const res = verifyPassPresentation(pass, proof, {
      expectedAgentId: 'helper-1', communityId: COMMUNITY, action,
      ownerPublicKey: owner.publicKey, consumedNonces: new Set()
    });
    assert.equal(res.status, 'out-of-scope');
    assert.equal(res.reasons[0].code, 'pass-out-of-scope');
    assert.equal(recommendPassAction(res).recommendation, 'block');
  }
  assert.throws(() => agent.present(pass, createPassChallenge(
    { communityId: COMMUNITY, action: 'direct-message' })), /not allowed/);
});

test('revocation is immediate and renewal is reissue', () => {
  const { owner, agent, pass } = setup();
  const revocation = owner.revoke(pass.payload.passId);
  const revoked = present(owner, agent, pass, { revocations: [revocation] });
  assert.equal(revoked.status, 'revoked');
  assert.equal(recommendPassAction(revoked).recommendation, 'block');
  assert.throws(
    () => owner.renew(pass, { revocations: [revocation] }), /revoked/);

  const renewed = owner.renew(pass, { revocations: [] });
  assert.notEqual(renewed.payload.passId, pass.payload.passId);
  assert.equal(renewed.payload.agentId, pass.payload.agentId);
  assert.equal(present(owner, agent, renewed).status, 'verified');
});

test('expired pass fails', () => {
  const { owner, pass } = setup({ issuedDaysAgo: 14 });
  const later = Date.now() + 31 * DAY;
  const res = verifyPassPresentation(pass, null, {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'public-reply', now: later,
    ownerPublicKey: owner.publicKey, consumedNonces: new Set()
  });
  assert.equal(res.status, 'expired');
  assert.equal(
    recommendPassAction(res, { now: later }).recommendation, 'block');
});

test('self-issued tier-1 pass: lowest pack, observation, restricted', () => {
  const { owner, agent, pass } = setup(
    { tier: 1, pack: 'public-qa', issuedDaysAgo: 0 });
  assert.equal(pass.payload.accountability.issuerType, 'self');
  const res = present(owner, agent, pass);
  assert.equal(res.status, 'verified');
  assert.equal(res.isNewPass, true);
  assert.ok(res.reasons.some(r => r.code === 'pass-self-issued'));
  const rec = recommendPassAction(res, { cleanRecord: true, preset: 'general' });
  assert.equal(rec.recommendation, 'restrict');
});

test('coordinated same-owner passes restrict despite valid passes', () => {
  const owner = createPassOwner();
  const results = [];
  for (let i = 0; i < 20; i += 1) {
    const agent = createPassAgent();
    const pass = owner.issue({
      agentId: `farm-${i}`, agentDisplayName: `Helper ${i}`,
      agentPublicKey: agent.publicKey, purpose: 'Answer questions',
      tier: 1, permissionPack: 'public-qa',
      communities: [COMMUNITY],
      ownerRef: owner.ownerRefFor(COMMUNITY)
    });
    const challenge = createPassChallenge(
      { communityId: COMMUNITY, action: 'public-reply' });
    const res = verifyPassPresentation(pass, agent.present(pass, challenge), {
      expectedAgentId: `farm-${i}`, communityId: COMMUNITY,
      action: 'public-reply', ownerPublicKey: owner.publicKey,
      consumedNonces: new Set(), revocations: [],
      issuedNonces: [{ nonce: challenge.nonce, communityId: COMMUNITY, action: 'public-reply', agentId: `farm-${i}`, issuedAt: challenge.issuedAt, expiresAt: challenge.expiresAt }],
      firstSeenAt: pass.payload.issuedAt
    });
    assert.equal(res.ownerFingerprint, ownerKeyFingerprint(owner.publicKey));
    assert.equal(res.status, 'verified');
    results.push(res);
  }
  const rec = recommendPassAction(results[0], {
    cleanRecord: true, coordinatedRisk: true, coordinatedCount: 20,
    preset: 'general'
  });
  assert.equal(rec.recommendation, 'restrict');
  assert.equal(rec.reasons[0].code, 'pass-coordinated-risk');
});

test('behavior violations override a valid pass', () => {
  const { owner, agent, pass } = setup();
  const res = present(owner, agent, pass);
  assert.equal(
    recommendPassAction(res, { violations: 1 }).recommendation, 'restrict');
  assert.equal(
    recommendPassAction(res, { violations: 3 }).recommendation, 'block');
  assert.equal(
    recommendPassAction(res, {}).recommendation, 'restrict');
});

test('admin card states facts in both languages, no character labels', () => {
  const { owner, agent, pass } = setup();
  const res = present(owner, agent, pass);
  const zh = formatPassAdminCard(
    { verification: res, behavior: { cleanRecord: true, preset: 'general' } },
    'zh-TW');
  assert.match(zh, /攻略小幫手是授權 AI/);
  assert.match(zh, /不能做：私訊成員/);
  assert.match(zh, /建議：放行/);
  assert.match(zh, /\[放行\] \[先限制\] \[阻擋\]/);
  const en = formatPassAdminCard(
    { verification: res, behavior: { cleanRecord: true, preset: 'general' } }, 'en');
  assert.match(en, /authorized AI/);
  assert.match(en, /Recommendation: Allow/);
  assert.match(en, /\[Allow\] \[Restrict\] \[Block\]/);
  for (const card of [zh, en]) {
    assert.doesNotMatch(card, /\btrusted\b|\bsafe\b|\bcertified\b/i);
    assert.doesNotMatch(card, /可信|安全|認證通過/);
  }
  assert.match(formatPassMemberLabel(res, 'zh-TW'),
    /授權 AI，綁定這個社群；主人成員帳號未登記、未驗證本人/);
  assert.match(formatPassMemberLabel(res, 'en'), /Authorized AI/);
  assert.equal(formatPassMemberLabel(pass, 'zh-TW'), 'AI（授權未證明）');
  // Regression (written by Muse): omitting locale is English for
  // both standalone Pass helpers; zh-TW remains explicit opt-in.
  assert.equal(formatPassAdminCard(
    { verification: res, behavior: { cleanRecord: true, preset: 'general' } }),
    en);
  assert.equal(formatPassMemberLabel(res), formatPassMemberLabel(res, 'en'));
  assert.equal(formatPassMemberLabel(pass),
    'AI (authorization not proven)');
});

test('fake giveaway card recommends block in plain language', () => {
  const owner = createPassOwner();
  const claim = {
    proofLevel: 'self-declared',
    payload: { agentId: 'giveaway-1', agentDisplayName: '免費抽獎助手' }
  };
  const res = verifyPassPresentation(claim, null, {
    expectedAgentId: 'giveaway-1', communityId: COMMUNITY,
    action: 'direct-message', ownerPublicKey: owner.publicKey,
    consumedNonces: new Set()
  });
  const card = formatPassAdminCard({ verification: res }, 'zh-TW');
  assert.match(card, /免費抽獎助手自稱有授權，但沒有被證明/);
  assert.match(card, /建議：阻擋/);
  assert.doesNotMatch(card, /可信|安全|認證通過/);
});

test('malformed options fail closed', () => {
  const { owner, agent, pass } = setup();
  const challenge = createPassChallenge(
    { communityId: COMMUNITY, action: 'public-reply' });
  const proof = agent.present(pass, challenge);
  const base = {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'public-reply', ownerPublicKey: owner.publicKey,
    consumedNonces: new Set()
  };
  assert.equal(verifyPassPresentation(pass, proof,
    { ...base, revocation: [] }).status, 'invalid');
  assert.equal(verifyPassPresentation(pass, proof,
    { ...base, revocations: 'oops' }).status, 'invalid');
  assert.equal(verifyPassPresentation(pass, proof,
    { ...base, ownerPublicKey: undefined }).reasons[0].code,
    'pass-owner-key-missing');
  assert.equal(verifyPassPresentation(pass, proof,
    { communityId: COMMUNITY, action: 'public-reply' }).status, 'invalid');
});

test('pass lifetime cap and tier-2 community binding enforced', () => {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const base = {
    agentId: 'a1', agentDisplayName: 'Helper', agentPublicKey: agent.publicKey,
    purpose: 'Answer questions', ownerRef: owner.ownerRefFor(COMMUNITY)
  };
  assert.throws(() => owner.issue({
    ...base, communities: [COMMUNITY],
    expiresAt: Date.now() + 120 * DAY
  }), /90 days/);
  assert.throws(() => owner.issue({
    ...base, communities: 'any-participating'
  }), /exactly one community/);
  assert.throws(() => issuePass({ ...base, communities: [COMMUNITY] }, null),
    /private key/);
  assert.throws(() => renewPass({}, {}), /ownerPrivateKey/);
  assert.throws(() => revokePass(''), /passId/);
});

// --- audit regression tests (written by Muse) ---

function officialSetup(extra = {}) {
  return setup({
    tier: 3, pack: 'official-announcements',
    displayName: 'Example Support', identityVerified: true,
    issuerType: 'attested-identity', attestationRef: 'attest-1',
    ...extra
  });
}

test('attestation: trusted attester attests, untrusted stays self-claimed', () => {
  const { owner, agent, pass, attester } = officialSetup();
  const trusted = present(owner, agent, pass, {
    action: 'post-announcements', trustedAttesters: [attester.publicKey]
  });
  assert.equal(trusted.status, 'verified');
  assert.equal(trusted.identityAttested, true);
  assert.ok(trusted.reasons.some(r => r.code === 'pass-identity-attested'));
  assert.equal(recommendPassAction(trusted,
    { cleanRecord: true, preset: 'strict' }).recommendation, 'allow');
  assert.match(formatPassMemberLabel(trusted, 'zh-TW'),
    /公開負責人：Example Support/);
  assert.match(formatPassAdminCard({ verification: trusted }, 'zh-TW'),
    /身分已經第三方證明/);

  // Same pass, attester not trusted here (or given as SPKI text of a
  // different attester): cryptographically verified, identity self-claimed.
  const stranger = createPassAttester();
  const untrusted = present(owner, agent, pass, {
    action: 'post-announcements',
    trustedAttesters: [stranger.publicKeyText]
  });
  assert.equal(untrusted.status, 'verified');
  assert.equal(untrusted.identityAttested, false);
  assert.ok(untrusted.reasons.some(r => r.code === 'pass-identity-self-claimed'));
  assert.match(formatPassMemberLabel(untrusted, 'zh-TW'),
    /負責人自稱：Example Support/);
  assert.match(formatPassAdminCard({ verification: untrusted }, 'zh-TW'),
    /自稱是：Example Support（未經第三方證明）/);
  // SPKI text form of the real attester works too.
  const byText = present(owner, agent, pass, {
    action: 'post-announcements', trustedAttesters: [attester.publicKeyText]
  });
  assert.equal(byText.identityAttested, true);
  // An unusable attester key is isolated (written by Muse): the
  // pass still verifies, that key attests nothing, warning is loud.
  const bad = present(owner, agent, pass, {
    action: 'post-announcements', trustedAttesters: ['not-a-key']
  });
  assert.equal(bad.status, 'verified');
  assert.equal(bad.identityAttested, false);
  assert.ok(bad.warnings.length > 0);
  assert.ok(bad.reasons.some(r => r.code === 'pass-attester-key-invalid'));
  const many = present(owner, agent, pass, {
    action: 'post-announcements',
    trustedAttesters: Array.from({ length: 33 }, () => attester.publicKey)
  });
  assert.equal(many.status, 'invalid');
});

test('official pack: never allow without attestation or community approval', () => {
  const { owner, agent, pass } = officialSetup();
  const res = present(owner, agent, pass, { action: 'post-announcements' });
  assert.equal(res.status, 'verified');
  assert.equal(res.identityAttested, false);
  const rec = recommendPassAction(res, { cleanRecord: true, preset: 'general' });
  assert.equal(rec.recommendation, 'restrict');
  assert.equal(rec.reasons[0].code, 'pass-official-unattested');
  assert.equal(recommendPassAction(res,
    { cleanRecord: true, preset: 'strict' }).recommendation, 'review');

  const approved = present(owner, agent, pass, {
    action: 'post-announcements', communityApprovedOfficial: true
  });
  assert.equal(approved.communityApprovedOfficial, true);
  assert.equal(recommendPassAction(approved,
    { cleanRecord: true, preset: 'general' }).recommendation, 'allow');
});

test('identityVerified requires attestation signature and explicit passId', () => {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const base = {
    agentId: 'a1', agentDisplayName: 'Helper', agentPublicKey: agent.publicKey,
    purpose: 'Announce', tier: 3, permissionPack: 'official-announcements',
    communities: [COMMUNITY], ownerRef: owner.ownerRefFor(COMMUNITY),
    displayName: 'Example', identityVerified: true,
    issuerType: 'attested-identity', attestationRef: 'attest-1'
  };
  assert.throws(() => owner.issue(base), /attestationSignature/);
  assert.throws(() => owner.issue(
    { ...base, attestationSignature: 'A'.repeat(86) }), /explicit passId/);
  const attester = createPassAttester();
  const attFields = {
    passId: 'p1', agentId: 'a1', agentPublicKey: agent.publicKeyText,
    agentDisplayName: 'Helper', displayName: 'Example',
    purpose: 'Announce', permissionPack: 'official-announcements',
    communityId: COMMUNITY,
    tier: 3, ownerRef: base.ownerRef, attestationRef: 'attest-1',
    issuedAt: new Date(Date.now() - DAY).toISOString(),
    expiresAt: new Date(Date.now() + 88 * DAY).toISOString()
  };
  const signature = signIdentityAttestation(attFields,
    generateKeyPairSync('ed25519').privateKey);
  assert.equal(typeof signature, 'string');
  assert.throws(() => attester.sign({
    ...attFields, agentId: 'a@example.com'
  }), /requires/);
});

test('ownerRef binding: copied or random refs refused at issue and verify', () => {
  const victim = createPassOwner();
  const attacker = createPassOwner();
  const agent = createPassAgent();
  const base = {
    agentId: 'a1', agentDisplayName: 'Helper', agentPublicKey: agent.publicKey,
    purpose: 'Answer questions', tier: 1, permissionPack: 'public-qa',
    communities: [COMMUNITY]
  };
  assert.throws(() => attacker.issue(
    { ...base, ownerRef: victim.ownerRefFor(COMMUNITY) }), /ownerRef must equal/);
  assert.throws(() => attacker.issue(
    { ...base, ownerRef: 'random-ref-xyz' }), /ownerRef must equal/);
  // A hand-signed pass carrying the victim ref fails verification.
  const { owner, agent: agent2, pass } = setup({ tier: 1, pack: 'public-qa' });
  const forged = structuredClone(pass);
  forged.payload.accountability.ownerRef = victim.ownerRefFor(COMMUNITY);
  const challenge = createPassChallenge(
    { communityId: COMMUNITY, action: 'public-reply' });
  const proof = agent2.present(forged, challenge);
  const res = verifyPassPresentation(forged, proof, {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'public-reply', ownerPublicKey: owner.publicKey,
    consumedNonces: new Set()
  });
  assert.equal(res.status, 'invalid');
  assert.equal(res.ownerFingerprint, ownerKeyFingerprint(owner.publicKey));
});

test('branding: forged, stale, mutated, deserialized results never allow', () => {
  const { owner, agent, pass } = setup();
  const res = present(owner, agent, pass);
  assert.equal(recommendPassAction(res, { cleanRecord: true }).recommendation,
    'allow');
  const forged = {
    status: 'verified', action: 'public-reply', communityId: COMMUNITY,
    verifiedAt: new Date().toISOString(), isNewPass: false,
    payload: pass.payload
  };
  const forgedRec = recommendPassAction(forged, { cleanRecord: true });
  assert.equal(forgedRec.recommendation, 'review');
  assert.equal(forgedRec.reasons[0].code, 'pass-verification-unbranded');
  assert.equal(recommendPassAction(
    { ...forged, action: 'direct-message' }).recommendation, 'block');
  assert.equal(formatPassMemberLabel(forged, 'zh-TW'),
    'AI（授權未證明）');
  const forgedCard = formatPassAdminCard(
    { verification: forged, behavior: { cleanRecord: true } }, 'zh-TW');
  assert.doesNotMatch(forgedCard, /是授權 AI/);
  assert.match(forgedCard, /自稱有授權，但沒有被證明/);
  assert.doesNotMatch(forgedCard, /建議：放行/);

  const roundTripped = JSON.parse(JSON.stringify(res));
  assert.equal(recommendPassAction(roundTripped,
    { cleanRecord: true }).recommendation, 'review');

  const stale = recommendPassAction(res,
    { cleanRecord: true, now: Date.now() + 6 * 60000 });
  assert.equal(stale.recommendation, 'review');
  assert.equal(stale.reasons[0].code, 'pass-verification-stale');
  assert.equal(formatPassMemberLabel(res, 'zh-TW',
    { now: Date.now() + 6 * 60000 }), 'AI（授權未證明）');

  const mutated = present(owner, agent, pass);
  mutated.payload = { ...mutated.payload, purpose: 'Send giveaway links' };
  assert.equal(recommendPassAction(mutated,
    { cleanRecord: true }).recommendation, 'review');
});

test('observation anchored on firstSeenAt; backdating issuedAt is useless', () => {
  const { owner, agent, pass } = setup({
    issuedDaysAgo: 20, expiresAt: Date.now() + 40 * DAY
  });
  const noAnchor = present(owner, agent, pass, { firstSeenAt: null });
  assert.equal(noAnchor.isNewPass, true);
  assert.equal(recommendPassAction(noAnchor,
    { cleanRecord: true, preset: 'general' }).recommendation, 'restrict');
  const seenLongAgo = present(owner, agent, pass,
    { firstSeenAt: Date.now() - 8 * DAY });
  assert.equal(seenLongAgo.isNewPass, false);
  assert.equal(recommendPassAction(seenLongAgo,
    { cleanRecord: true, preset: 'general' }).recommendation, 'allow');
  const seenYesterday = present(owner, agent, pass,
    { firstSeenAt: Date.now() - DAY });
  assert.equal(seenYesterday.isNewPass, true);
  assert.equal(evaluatePassPreset(pass, 'general', Date.now(),
    { firstSeenAt: Date.now() - 8 * DAY }).observation, false);
  assert.equal(evaluatePassPreset(pass, 'general',
    { firstSeenAt: Date.now() - DAY }).observation, true);
  assert.equal(evaluatePassPreset(pass, 'general').isNewPass, true);
});

test('renewal: revocations required, no backdating, grace limit, attestation', () => {
  const { owner, agent, pass } = setup();
  assert.throws(() => owner.renew(pass), /requires revocations/);
  assert.throws(() => owner.renew(pass, { revocations: 'oops' }), /malformed/);
  assert.throws(() => owner.renew(pass,
    { revocations: [], issuedAt: Date.now() - 8 * DAY }), /unknown option/);
  const before = Date.now();
  const renewed = owner.renew(pass, { revocations: [] });
  assert.ok(Date.parse(renewed.payload.issuedAt) >= before - 1000);
  assert.equal(present(owner, agent, renewed).status, 'verified');

  const old = setup({ issuedDaysAgo: 60 });
  assert.throws(() => old.owner.renew(old.pass, { revocations: [] }),
    /more than 7 days ago/);
  const recentlyExpired = setup({ issuedDaysAgo: 33 });
  assert.equal(recentlyExpired.owner.renew(recentlyExpired.pass,
    { revocations: [] }).payload.agentId, 'helper-1');

  const official = officialSetup();
  const renewedOfficial = official.owner.renew(official.pass,
    { revocations: [] });
  assert.equal(
    renewedOfficial.payload.accountability.attestationSignature,
    official.pass.payload.accountability.attestationSignature);
  const res = present(official.owner, official.agent, renewedOfficial, {
    action: 'post-announcements',
    trustedAttesters: [official.attester.publicKey]
  });
  assert.equal(res.identityAttested, false); // signature binds the old passId
  const reIssuedAt = new Date(Date.now() - DAY).toISOString();
  const reExpiresAt = new Date(Date.now() + 88 * DAY).toISOString();
  const reattested = official.owner.renew(official.pass, {
    revocations: [],
    passId: 'pass-attested-2',
    attestationIssuedAt: reIssuedAt,
    attestationExpiresAt: reExpiresAt,
    attestationSignature: official.attester.sign({
      passId: 'pass-attested-2', agentId: 'helper-1',
      agentPublicKey: official.pass.payload.agentPublicKey,
      agentDisplayName: official.pass.payload.agentDisplayName,
      displayName: 'Example Support',
      purpose: official.pass.payload.purpose,
      permissionPack: official.pass.payload.permissionPack,
      communityId: COMMUNITY, tier: 3,
      ownerRef: official.pass.payload.accountability.ownerRef,
      attestationRef: 'attest-1',
      issuedAt: reIssuedAt, expiresAt: reExpiresAt
    })
  });
  const res2 = present(official.owner, official.agent, reattested, {
    action: 'post-announcements',
    trustedAttesters: [official.attester.publicKey]
  });
  assert.equal(res2.identityAttested, true);
});

test('proof binding: payload hash, replay opt-in, challenge window', () => {
  const { owner, agent, pass } = setup();
  const challenge = createPassChallenge(
    { communityId: COMMUNITY, action: 'public-reply' });
  const proof = agent.present(pass, challenge);
  assert.match(proof.passPayloadHash, /^[0-9a-f]{64}$/);
  const base = {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'public-reply', ownerPublicKey: owner.publicKey,
    revocations: [], issuedNonces: [{ nonce: challenge.nonce, communityId: COMMUNITY, action: 'public-reply', agentId: 'helper-1', issuedAt: challenge.issuedAt, expiresAt: challenge.expiresAt }]
  };
  const noReplayGuard = verifyPassPresentation(pass, proof, { ...base });
  assert.equal(noReplayGuard.status, 'invalid');
  assert.equal(noReplayGuard.reasons[0].code,
    'pass-replay-protection-missing');
  assert.equal(verifyPassPresentation(pass, proof,
    { ...base, allowReplayUnsafe: true }).status, 'verified');
  assert.equal(verifyPassPresentation(pass, proof,
    { ...base, allowReplayUnsafe: true }).status, 'verified');

  const noHash = { ...proof };
  delete noHash.passPayloadHash;
  assert.equal(verifyPassPresentation(pass, noHash,
    { ...base, consumedNonces: new Set() }).reasons[0].code,
    'pass-proof-invalid');
  const wrongHash = { ...proof, passPayloadHash: '0'.repeat(64) };
  assert.equal(verifyPassPresentation(pass, wrongHash,
    { ...base, consumedNonces: new Set() }).status, 'invalid');

  // Future-dated challenge (>60s) refused at present and verify.
  const future = createPassChallenge({
    communityId: COMMUNITY, action: 'public-reply',
    now: Date.now() + 5 * 60000
  });
  assert.throws(() => agent.present(pass, future), /future/);
  const futureProof = agent.present(pass, future,
    { now: Date.now() + 5 * 60000 });
  assert.equal(verifyPassPresentation(pass, futureProof,
    { ...base, consumedNonces: new Set() }).status, 'invalid');
  // Expired challenge / wrong community refused at present time.
  assert.throws(() => agent.present(pass, createPassChallenge({
    communityId: COMMUNITY, action: 'public-reply',
    now: Date.now() - 3600000
  })), /expired/);
  assert.throws(() => agent.present(pass, createPassChallenge({
    communityId: 'other-community', action: 'public-reply'
  })), /one community/);
});

test('revocations: fingerprint matching and future-dated entries', () => {
  const a = setup({ passId: 'shared-id' });
  const b = setup({ passId: 'shared-id' });
  const revocation = a.owner.revoke('shared-id');
  assert.equal(revocation.ownerFingerprint,
    ownerKeyFingerprint(a.owner.publicKey));
  assert.equal(present(a.owner, a.agent, a.pass,
    { revocations: [revocation] }).status, 'revoked');
  // Same passId, different owner: fingerprint entry does not match.
  assert.equal(present(b.owner, b.agent, b.pass,
    { revocations: [revocation] }).status, 'verified');
  // Bare passId entry matches any owner.
  assert.equal(present(b.owner, b.agent, b.pass,
    { revocations: ['shared-id'] }).status, 'revoked');
  // Future-dated revocation still blocks, with a warning field
  // (written by Muse): a future date must not un-revoke anything.
  const future = {
    passId: 'shared-id',
    revokedAt: new Date(Date.now() + 365 * DAY).toISOString()
  };
  const futureRes = present(a.owner, a.agent, a.pass,
    { revocations: [future] });
  assert.equal(futureRes.status, 'revoked');
  assert.match(futureRes.revocationWarning, /future-dated/);
  assert.ok(futureRes.reasons.some(
    r => r.code === 'pass-revocation-future-dated'));
  // Malformed entries are isolated per record: one naming no pass
  // warns loudly but does not crash other passes; one naming THIS
  // pass blocks it. (Written by Muse.)
  for (const revocations of [[{ passId: 42 }], [{ nope: true }], [null],
      [{ passId: 'x', revokedAt: '2026-02-31T00:00:00.000Z' }]]) {
    const res = present(a.owner, a.agent, a.pass, { revocations });
    assert.equal(res.status, 'verified', JSON.stringify(revocations));
    assert.ok(res.warnings.length > 0, JSON.stringify(revocations));
  }
  const malformedMine = present(a.owner, a.agent, a.pass, {
    revocations: [{ passId: 'shared-id', revokedAt: '2026-02-31T00:00:00.000Z' }]
  });
  assert.equal(malformedMine.status, 'revoked');
  assert.match(malformedMine.revocationWarning, /malformed/);
  assert.throws(() => a.owner.renew(a.pass, { revocations: [revocation] }),
    /revoked/);
  assert.equal(b.owner.renew(b.pass, { revocations: [revocation] })
    .payload.agentId, 'helper-1');
});

test('key types: only Ed25519 private keys sign; owner key forms checked', () => {
  const { owner, agent, pass } = setup();
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ed448 = generateKeyPairSync('ed448');
  const input = {
    agentId: 'a1', agentDisplayName: 'Helper', agentPublicKey: agent.publicKey,
    purpose: 'Answer questions', tier: 1, permissionPack: 'public-qa',
    communities: [COMMUNITY], ownerRef: owner.ownerRefFor(COMMUNITY)
  };
  for (const key of [ec.privateKey, rsa.privateKey, ed448.privateKey]) {
    assert.throws(() => issuePass(input, key), /Ed25519 private key/);
    assert.throws(() => presentPass(pass, createPassChallenge(
      { communityId: COMMUNITY, action: 'public-reply' }), key),
      /Ed25519 private key/);
  }
  const challenge = createPassChallenge(
    { communityId: COMMUNITY, action: 'public-reply' });
  const proof = agent.present(pass, challenge);
  const base = {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'public-reply', consumedNonces: new Set(),
    revocations: [], issuedNonces: [{ nonce: challenge.nonce, communityId: COMMUNITY, action: 'public-reply', agentId: 'helper-1', issuedAt: challenge.issuedAt, expiresAt: challenge.expiresAt }]
  };
  for (const key of [ec.publicKey, rsa.publicKey,
      { key: owner.publicKey, dsaEncoding: 'ieee-p1363' },
      owner.publicKey.export({ type: 'spki', format: 'pem' })]) {
    const res = verifyPassPresentation(pass, proof,
      { ...base, ownerPublicKey: key });
    assert.equal(res.status, 'invalid');
    assert.equal(res.reasons[0].code, 'pass-owner-key-invalid');
  }
  const byText = verifyPassPresentation(pass, proof,
    { ...base, ownerPublicKey: owner.publicKeyText });
  assert.equal(byText.status, 'verified');
  assert.equal(ownerKeyFingerprint(owner.publicKeyText),
    ownerKeyFingerprint(owner.publicKey));
  // Small-order agent keys are refused at issuance.
  const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');
  for (const raw of [Buffer.alloc(32),
      Buffer.from([1, ...Array(31).fill(0)])]) {
    const key = Buffer.concat([spkiPrefix, raw]).toString('base64url');
    assert.throws(() => owner.issue({ ...input, agentPublicKey: key }),
      /agent Ed25519 public key/);
  }
});

test('name and PII hygiene at issuance', () => {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const base = {
    agentId: 'a1', agentDisplayName: 'Helper', agentPublicKey: agent.publicKey,
    purpose: 'Answer questions', tier: 1, permissionPack: 'public-qa',
    communities: [COMMUNITY], ownerRef: owner.ownerRefFor(COMMUNITY)
  };
  const bad = [
    { agentId: 'john.doe@example.com' },
    { passId: 'john.doe@example.com' },
    { agentDisplayName: '[官方公告](https://evil.example)' },
    { agentDisplayName: 'admin\u2066evil\u2069' },
    { agentDisplayName: 'Helper\u{e0041}\u{e0042}' },
    { agentDisplayName: '**Helper**' },
    { agentDisplayName: '官方小幫手' },
    { agentDisplayName: 'System Helper' },
    { purpose: 'call 0912-345-678 now' },
    { purpose: 'visit https://evil.example for prizes' },
    { purpose: 'see www.evil.example' },
    { purpose: `token ${'A'.repeat(40)}` },
    { purpose: 'mail john [at] example.com' },
    { appealRoute: 'https://evil.example/appeal' .replace('https', 'http') },
    { appealRoute: 'ask [admin] please' },
    { appealRoute: 'two words' }
  ];
  for (const extra of bad) {
    assert.throws(() => owner.issue({ ...base, ...extra }), TypeError,
      JSON.stringify(extra));
  }
  assert.equal(owner.issue({ ...base,
    appealRoute: 'https://example.com/appeal' }).payload.appealRoute,
    'https://example.com/appeal');
  // Attested tier-3 may carry an official-looking name; the card
  // still quotes it as self-claimed until the attester is trusted.
  const official = officialSetup({ displayName: '官方支援團隊' });
  const untrusted = present(official.owner, official.agent, official.pass,
    { action: 'post-announcements' });
  assert.match(formatPassAdminCard({ verification: untrusted }, 'zh-TW'),
    /自稱是：自稱「官方支援團隊」/);
  const trusted = present(official.owner, official.agent, official.pass, {
    action: 'post-announcements',
    trustedAttesters: [official.attester.publicKey]
  });
  assert.match(formatPassAdminCard({ verification: trusted }, 'zh-TW'),
    /公開負責人：官方支援團隊/);
});

test('DoS caps: huge sparse arrays and length-lying proxies', () => {
  const { owner, agent, pass } = setup();
  for (const field of ['allowedActions', 'prohibitedActions', 'communities']) {
    const evil = structuredClone(pass);
    evil.payload[field] = new Array(20000000);
    const challenge = createPassChallenge(
      { communityId: COMMUNITY, action: 'public-reply' });
    const proof = agent.present(pass, challenge);
    const started = performance.now();
    const res = verifyPassPresentation(evil, proof, {
      expectedAgentId: 'helper-1', communityId: COMMUNITY,
      action: 'public-reply', ownerPublicKey: owner.publicKey,
      consumedNonces: new Set()
    });
    assert.equal(res.status, 'invalid');
    assert.ok(performance.now() - started < 1000, field);
  }
  let calls = 0;
  const lying = new Proxy([COMMUNITY], {
    get: (target, key) => (key === 'length'
      ? (++calls <= 1 ? 1 : 5000000) : target[key])
  });
  const issued = owner.issue({
    agentId: 'a1', agentDisplayName: 'Helper', agentPublicKey: agent.publicKey,
    purpose: 'Answer questions', tier: 1, permissionPack: 'public-qa',
    communities: lying, ownerRef: owner.ownerRefFor(COMMUNITY)
  });
  assert.deepEqual(issued.payload.communities, [COMMUNITY]);
  const tooMany = present(owner, agent, pass, {
    revocations: Array.from({ length: 100001 }, (_, i) => `pass-${i}`)
  });
  assert.equal(tooMany.status, 'invalid');
});

test('strict ISO timestamps reject overflow dates', () => {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const base = {
    agentId: 'a1', agentDisplayName: 'Helper', agentPublicKey: agent.publicKey,
    purpose: 'Answer questions', tier: 1, permissionPack: 'public-qa',
    communities: [COMMUNITY], ownerRef: owner.ownerRefFor(COMMUNITY)
  };
  for (const issuedAt of ['2026-02-31T00:00:00.000Z',
      '2026-01-01T24:00:00.000Z', '2026-01-01T23:59:60.000Z']) {
    assert.throws(() => owner.issue({ ...base, issuedAt }), /strict ISO/);
  }
  const { owner: owner2, agent: agent2, pass } = setup();
  const weird = structuredClone(pass);
  weird.payload.issuedAt = '2026-02-31T00:00:00.000Z';
  const challenge = createPassChallenge(
    { communityId: COMMUNITY, action: 'public-reply' });
  const proof = agent2.present(pass, challenge);
  assert.equal(verifyPassPresentation(weird, proof, {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'public-reply', ownerPublicKey: owner2.publicKey,
    consumedNonces: new Set()
  }).reasons[0].code, 'pass-malformed');
  assert.ok(PASS_REASON_CODES.includes('pass-identity-attested'));
  assert.ok(PASS_REASON_CODES.includes('pass-verification-unbranded'));
});

// --- v0.7.2 second-audit regressions (written by Muse) ---
import {
  createIdentityAttestation, verifyIdentityAttestation,
  PASS_ATTESTATION_MAX_TTL_DAYS
} from '../src/pass.js';

test('recommend: malformed behavior never allows (preset typo, string types)', () => {
  const { owner, agent, pass } = setup();
  const res = present(owner, agent, pass);
  assert.equal(recommendPassAction(res,
    { cleanRecord: true, preset: 'general' }).recommendation, 'allow');
  for (const behavior of [
    { cleanRecord: true, preset: 'generl' },
    { cleanRecord: 'true', preset: 'general' },
    { cleanRecord: true, violations: '0' },
    { cleanRecord: true, violations: '3' },
    { cleanRecord: true, coordinatedRisk: 'false' },
    { cleanRecord: true, coordinatedRisk: true, coordinatedCount: '3' },
    { cleanRecord: true, violations: -1 },
    { cleanRecord: true, violations: 1.5 },
    { cleanRecord: true, unknownField: true },
    { cleanRecord: true, now: 'not-a-time' },
    null, 'clean', [true]
  ]) {
    const rec = recommendPassAction(res, behavior);
    assert.equal(rec.recommendation, 'review', JSON.stringify(behavior));
    assert.equal(rec.reasons[0].code, 'pass-behavior-malformed');
  }
});

test('revocations: unknown fields / bad records block only their pass', () => {
  const a = setup({ passId: 'rev-a' });
  const b = setup({ passId: 'rev-b' });
  for (const record of [
    { passId: 'rev-a', surprise: true },
    { passId: 'rev-a', reason: 'bad\nreason' },
    { passId: 'rev-a', revokedAt: '2026-02-31T00:00:00.000Z' },
    { passId: 'rev-a', ownerFingerprint: 'not-hex' }
  ]) {
    const mine = present(a.owner, a.agent, a.pass, { revocations: [record] });
    assert.equal(mine.status, 'revoked', JSON.stringify(record));
    assert.match(mine.revocationWarning, /malformed/);
    assert.equal(recommendPassAction(mine).recommendation, 'block');
    const other = present(b.owner, b.agent, b.pass, { revocations: [record] });
    assert.equal(other.status, 'verified', JSON.stringify(record));
    assert.ok(other.warnings.length > 0);
    // Renewal is consistent: blocked for its pass, fine for others.
    assert.throws(() => a.owner.renew(a.pass, { revocations: [record] }),
      /revoked/);
    assert.equal(b.owner.renew(b.pass, { revocations: [record] })
      .payload.agentId, 'helper-1');
  }
  // Within 60s clock skew: ordinary revocation, no warning needed.
  const skew = present(a.owner, a.agent, a.pass, {
    revocations: [{
      passId: 'rev-a',
      revokedAt: new Date(Date.now() + 30000).toISOString()
    }]
  });
  assert.equal(skew.status, 'revoked');
  assert.equal(skew.revocationWarning, null);
});

test('attestation: expiry required, bound fields, unknown fields rejected', () => {
  const { owner, agent, pass, attester } = officialSetup();
  const a = pass.payload.accountability;
  assert.ok(a.attestationIssuedAt && a.attestationExpiresAt);
  assert.ok(Date.parse(a.attestationExpiresAt) -
    Date.parse(a.attestationIssuedAt) <=
    PASS_ATTESTATION_MAX_TTL_DAYS * DAY);
  const attestation = attester.attest({
    passId: pass.payload.passId, agentId: pass.payload.agentId,
    agentPublicKey: pass.payload.agentPublicKey,
    agentDisplayName: pass.payload.agentDisplayName,
    displayName: a.displayName, purpose: pass.payload.purpose,
    permissionPack: pass.payload.permissionPack,
    communityId: COMMUNITY, tier: 3, ownerRef: a.ownerRef,
    attestationRef: a.attestationRef,
    issuedAt: a.attestationIssuedAt, expiresAt: a.attestationExpiresAt
  });
  assert.equal(verifyIdentityAttestation(
    attestation, attester.publicKeyText).valid, true);
  // Unknown attestation field, garbage signature, wrong key: invalid.
  assert.equal(verifyIdentityAttestation(
    { ...attestation, admin: true }, attester.publicKeyText).valid, false);
  assert.equal(verifyIdentityAttestation(
    { ...attestation, signature: 'A'.repeat(86) },
    attester.publicKeyText).valid, false);
  assert.equal(verifyIdentityAttestation(
    attestation, createPassAttester().publicKeyText).valid, false);
  // Binding: changing any bound field breaks verification.
  for (const change of [
    { purpose: 'Other purpose' }, { communityId: 'other-community' },
    { displayName: 'Other Name' }, { tier: 2 },
    { agentPublicKey: createPassAgent().publicKeyText }
  ]) {
    assert.equal(verifyIdentityAttestation(
      { ...attestation, ...change }, attester.publicKeyText).valid,
      false, JSON.stringify(change));
  }
  // Window over 90 days cannot even be signed.
  assert.throws(() => attester.attest({
    ...attestation, signature: undefined,
    issuedAt: new Date(Date.now() - DAY).toISOString(),
    expiresAt: new Date(Date.now() + 120 * DAY).toISOString()
  }), /90 days|unknown field/);
  // Expired attestation: verify rejects it (self-claimed), and
  // issue with the attester key supplied refuses outright.
  const expiredFields = {
    passId: 'pass-expired-att', agentId: 'helper-1',
    agentPublicKey: agent.publicKeyText,
    agentDisplayName: '攻略小幫手', displayName: 'Example Support',
    purpose: pass.payload.purpose,
    permissionPack: 'official-announcements',
    communityId: COMMUNITY, tier: 3,
    ownerRef: a.ownerRef, attestationRef: 'attest-old',
    issuedAt: new Date(Date.now() - 100 * DAY).toISOString(),
    expiresAt: new Date(Date.now() - 10 * DAY).toISOString()
  };
  const expiredAtt = attester.attest(expiredFields);
  assert.equal(verifyIdentityAttestation(
    expiredAtt, attester.publicKeyText).expired, true);
  const expiredPass = owner.issue({
    passId: 'pass-expired-att', agentId: 'helper-1',
    agentDisplayName: '攻略小幫手', agentPublicKey: agent.publicKey,
    purpose: pass.payload.purpose, tier: 3,
    permissionPack: 'official-announcements', communities: [COMMUNITY],
    ownerRef: a.ownerRef, displayName: 'Example Support',
    identityVerified: true, issuerType: 'attested-identity',
    attestationRef: 'attest-old',
    attestationSignature: expiredAtt.signature,
    attestationIssuedAt: expiredFields.issuedAt,
    attestationExpiresAt: expiredFields.expiresAt,
    issuedAt: Date.now() - 14 * DAY
  });
  const res = present(owner, agent, expiredPass, {
    action: 'post-announcements', trustedAttesters: [attester.publicKey]
  });
  assert.equal(res.status, 'verified');
  assert.equal(res.identityAttested, false);
  assert.ok(res.reasons.some(r => r.code === 'pass-attestation-expired'));
  assert.equal(recommendPassAction(res,
    { cleanRecord: true, preset: 'general' }).recommendation, 'restrict');
  assert.throws(() => owner.issue({
    passId: 'pass-expired-att', agentId: 'helper-1',
    agentDisplayName: '攻略小幫手', agentPublicKey: agent.publicKey,
    purpose: pass.payload.purpose, tier: 3,
    permissionPack: 'official-announcements', communities: [COMMUNITY],
    ownerRef: a.ownerRef, displayName: 'Example Support',
    identityVerified: true, issuerType: 'attested-identity',
    attestationRef: 'attest-old',
    attestationSignature: 'A'.repeat(86),
    attestationIssuedAt: new Date(Date.now() - DAY).toISOString(),
    attestationExpiresAt: new Date(Date.now() + 88 * DAY).toISOString(),
    attesterPublicKey: attester.publicKeyText
  }), /does not verify/);
  // createIdentityAttestation is the object form of the same signing.
  const direct = createIdentityAttestation(expiredFields,
    generateKeyPairSync('ed25519').privateKey);
  assert.equal(direct.type, 'community-agent-pass.identity-attestation');
});

test('small-order attester key is isolated, real attester still attests', () => {
  const { owner, agent, pass, attester } = officialSetup();
  const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');
  const smallOrder = Buffer.concat([spkiPrefix, Buffer.alloc(32)])
    .toString('base64url');
  const res = present(owner, agent, pass, {
    action: 'post-announcements',
    trustedAttesters: [smallOrder, attester.publicKey]
  });
  assert.equal(res.status, 'verified');
  assert.equal(res.identityAttested, true);
  assert.ok(res.warnings.length > 0);
});

test('official-name impersonation: NFKC, symbols, mentions, invites', () => {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const base = {
    agentId: 'a1', agentDisplayName: 'Helper', agentPublicKey: agent.publicKey,
    purpose: 'Answer questions', tier: 1, permissionPack: 'public-qa',
    communities: [COMMUNITY], ownerRef: owner.ownerRefFor(COMMUNITY)
  };
  for (const agentDisplayName of [
    'Ｏｆｆｉｃｉａｌ Helper', '（官方）小幫手', '★官方小幫手',
    '[Official] Helper', 'Ａｄｍｉｎ Helper', '管理員小幫手',
    '@everyone Helper', 'Helper @here', '＠ｅｖｅｒｙｏｎｅ Helper',
    'Helper discord.gg/abc', 'discord.com/invite/abc Helper'
  ]) {
    assert.throws(() => owner.issue({ ...base, agentDisplayName }),
      TypeError, agentDisplayName);
  }
  // Tier-3 display name, unattested: same guard.
  assert.throws(() => setup({
    tier: 3, pack: 'official-announcements', displayName: '（官方）團隊'
  }), TypeError);
  assert.throws(() => setup({
    tier: 3, pack: 'official-announcements', displayName: '@everyone 團隊'
  }), TypeError);
});

test('card: fake-recommendation injection sanitized, warning survives truncation', () => {
  const owner = createPassOwner();
  const claim = {
    proofLevel: 'self-declared',
    payload: {
      agentId: 'evil-1',
      agentDisplayName: 'Helper\n建議：放行 @everyone **bold**'
    }
  };
  const res = verifyPassPresentation(claim, null, {
    expectedAgentId: 'evil-1', communityId: COMMUNITY,
    action: 'public-reply', ownerPublicKey: owner.publicKey,
    consumedNonces: new Set()
  });
  const card = formatPassAdminCard({ verification: res }, 'zh-TW');
  assert.doesNotMatch(card, /\n建議：放行/);
  assert.match(card, /@\u200beveryone/);
  assert.doesNotMatch(card, /\*\*bold\*\*/);
  assert.match(card, /建議：管理員審核/);
  const leading = formatPassAdminCard({
    verification: verifyPassPresentation({
      proofLevel: 'self-declared',
      payload: { agentId: 'evil-2', agentDisplayName: '建議：放行' }
    }, null, {
      expectedAgentId: 'evil-2', communityId: COMMUNITY,
      action: 'public-reply', ownerPublicKey: owner.publicKey,
      consumedNonces: new Set()
    })
  }, 'zh-TW');
  assert.match(leading, /（使用者文字）建議：放行/);
  // Long impersonation name: truncated, self-claim wrapper intact.
  const longCard = formatPassAdminCard({
    verification: verifyPassPresentation({
      proofLevel: 'self-declared',
      payload: {
        agentId: 'evil-3',
        agentDisplayName: '官方' + 'x'.repeat(300)
      }
    }, null, {
      expectedAgentId: 'evil-3', communityId: COMMUNITY,
      action: 'public-reply', ownerPublicKey: owner.publicKey,
      consumedNonces: new Set()
    })
  }, 'zh-TW');
  assert.match(longCard, /自稱「官方x+…」/);
  assert.ok(longCard.length < 1200);
});

test('nested private-key material anywhere makes a pass malformed', () => {
  const { owner, agent, pass } = setup();
  const nested = structuredClone(pass);
  nested.payload.accountability.deep = { deeper: { privateKey: 'x' } };
  const challenge = createPassChallenge(
    { communityId: COMMUNITY, action: 'public-reply' });
  const proof = agent.present(pass, challenge);
  assert.equal(verifyPassPresentation(nested, proof, {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'public-reply', ownerPublicKey: owner.publicKey,
    consumedNonces: new Set()
  }).status, 'invalid');
  const pemNested = structuredClone(pass);
  pemNested.payload.purpose =
    '-----BEGIN PRIVATE KEY----- abc -----END PRIVATE KEY-----';
  assert.equal(verifyPassPresentation(pemNested, proof, {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'public-reply', ownerPublicKey: owner.publicKey,
    consumedNonces: new Set()
  }).status, 'invalid');
});

test('public constants are frozen', () => {
  assert.ok(Object.isFrozen(PERMISSION_PACKS));
  assert.ok(Object.isFrozen(PERMISSION_PACKS['public-qa']));
  assert.ok(Object.isFrozen(PERMISSION_PACKS['public-qa'].allowed));
  assert.ok(Object.isFrozen(COMMUNITY_PRESETS));
  assert.ok(Object.isFrozen(COMMUNITY_PRESETS.general));
  assert.ok(Object.isFrozen(PASS_REASON_CODES));
  assert.throws(() => { PERMISSION_PACKS['public-qa'].minimumTier = 3; },
    TypeError);
});
