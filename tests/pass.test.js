// VERANTH Pass tests (written by Muse): defaults, packs, tiers,
// presets, challenge-response, and every anti-fake-pass attack.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createPassOwner, createPassAgent, issuePass, renewPass, revokePass,
  createPassChallenge, presentPass, verifyPassPresentation,
  evaluatePassPreset, recommendPassAction, formatPassAdminCard,
  formatPassMemberLabel, derivePairwiseOwnerRef,
  PERMISSION_PACKS, COMMUNITY_PRESETS, VERANTH_VERSION
} from '../src/index.js';

const DAY = 86400000;
const COMMUNITY = 'discord-demo';

function setup({ tier = 2, pack = 'community-helper', issuedDaysAgo = 14,
  communities, ...rest } = {}) {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const pass = owner.issue({
    agentId: 'helper-1',
    agentDisplayName: '攻略小幫手',
    agentPublicKey: agent.publicKey,
    purpose: '公開回答攻略問題',
    tier,
    permissionPack: pack,
    communities: communities ?? (tier === 2 ? [COMMUNITY] : 'any-participating'),
    ownerRef: owner.ownerRefFor(COMMUNITY),
    issuedAt: Date.now() - issuedDaysAgo * DAY,
    ...rest
  });
  return { owner, agent, pass };
}
function present(owner, agent, pass, {
  communityId = COMMUNITY, action = 'public-reply', now,
  expectedAgentId = 'helper-1', revocations, consumedNonces
} = {}) {
  const challenge = createPassChallenge({ communityId, action, now });
  const proof = agent.present(pass, challenge);
  return verifyPassPresentation(pass, proof, {
    expectedAgentId, communityId, action, now, revocations,
    consumedNonces, ownerPublicKey: owner.publicKey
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
  assert.equal(VERANTH_VERSION, '0.7.0');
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
  const { owner, agent, pass } = setup({
    tier: 3, pack: 'official-announcements', displayName: 'Claimed Official'
  });
  assert.equal(pass.payload.accountability.identityVerified, false);
  const res = present(owner, agent, pass, { action: 'post-announcements' });
  assert.equal(res.status, 'verified');
  const card = formatPassAdminCard(
    { verification: res, behavior: { cleanRecord: true } });
  assert.match(card, /自稱是：Claimed Official（未經第三方證明）/);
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
    action: 'direct-message', ownerPublicKey: owner.publicKey
  });
  assert.equal(noProof.status, 'declared');
  assert.equal(noProof.authorized, false);
  assert.equal(recommendPassAction(noProof).recommendation, 'block');
  const claimOnly = verifyPassPresentation(
    { proofLevel: 'self-declared', payload: pass.payload }, null, {
      expectedAgentId: 'helper-1', communityId: COMMUNITY,
      action: 'public-reply', ownerPublicKey: owner.publicKey
    });
  assert.equal(claimOnly.status, 'declared');
  assert.equal(recommendPassAction(claimOnly).recommendation, 'review');
});

test('proof from the wrong agent key fails', () => {
  const { owner, pass } = setup();
  const impostor = createPassAgent();
  const challenge = createPassChallenge(
    { communityId: COMMUNITY, action: 'public-reply' });
  const proof = impostor.present(pass, challenge);
  const res = verifyPassPresentation(pass, proof, {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'public-reply', ownerPublicKey: owner.publicKey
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
  const proof = agent.present(pass, challenge);
  const expired = verifyPassPresentation(pass, proof, {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'public-reply', ownerPublicKey: owner.publicKey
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
    consumedNonces: consumed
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
    action: 'public-reply', ownerPublicKey: owner.publicKey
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
    { communityId: COMMUNITY, action: 'direct-message' });
  const proof = agent.present(pass, challenge);
  const res = verifyPassPresentation(widened, proof, {
    expectedAgentId: 'helper-1', communityId: COMMUNITY,
    action: 'direct-message', ownerPublicKey: owner.publicKey
  });
  assert.equal(res.status, 'invalid');
  assert.equal(res.authorized, false);
});

test('wrong community fails; any-participating pass verifies on a forum', () => {
  const bound = setup();
  const wrong = present(bound.owner, bound.agent, bound.pass,
    { communityId: 'other-community' });
  assert.equal(wrong.status, 'out-of-scope');
  assert.equal(wrong.reasons[0].code, 'pass-community-mismatch');

  const roaming = setup({ tier: 1, pack: 'public-qa', issuedDaysAgo: 14 });
  const forum = present(roaming.owner, roaming.agent, roaming.pass,
    { communityId: 'web-forum-demo' });
  assert.equal(forum.status, 'verified');
});

test('out-of-scope action (DM on a public-qa pass) is blocked', () => {
  const { owner, agent, pass } = setup({ tier: 1, pack: 'public-qa' });
  const res = present(owner, agent, pass, { action: 'direct-message' });
  assert.equal(res.status, 'out-of-scope');
  assert.equal(res.reasons[0].code, 'pass-out-of-scope');
  assert.equal(recommendPassAction(res).recommendation, 'block');
  const links = present(owner, agent, pass, { action: 'post-links' });
  assert.equal(links.status, 'out-of-scope');
});

test('revocation is immediate and renewal is reissue', () => {
  const { owner, agent, pass } = setup();
  const revocation = owner.revoke(pass.payload.passId);
  const revoked = present(owner, agent, pass, { revocations: [revocation] });
  assert.equal(revoked.status, 'revoked');
  assert.equal(recommendPassAction(revoked).recommendation, 'block');
  assert.throws(
    () => owner.renew(pass, { revocations: [revocation] }), /revoked/);

  const renewed = owner.renew(pass);
  assert.notEqual(renewed.payload.passId, pass.payload.passId);
  assert.equal(renewed.payload.agentId, pass.payload.agentId);
  assert.equal(present(owner, agent, renewed).status, 'verified');
});

test('expired pass fails', () => {
  const { owner, agent, pass } = setup({ issuedDaysAgo: 14 });
  const later = Date.now() + 31 * DAY;
  const res = present(owner, agent, pass, { now: later });
  assert.equal(res.status, 'expired');
  assert.equal(recommendPassAction(res).recommendation, 'block');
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
      communities: 'any-participating',
      ownerRef: owner.ownerRefFor(COMMUNITY)
    });
    const challenge = createPassChallenge(
      { communityId: COMMUNITY, action: 'public-reply' });
    const res = verifyPassPresentation(pass, agent.present(pass, challenge), {
      expectedAgentId: `farm-${i}`, communityId: COMMUNITY,
      action: 'public-reply', ownerPublicKey: owner.publicKey
    });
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
    { verification: res, behavior: { cleanRecord: true, preset: 'general' } });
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
  assert.match(formatPassMemberLabel(pass), /授權 AI，由一位社群成員負責/);
  assert.match(formatPassMemberLabel(pass, 'en'), /Authorized AI/);
});

test('fake giveaway card recommends block in plain language', () => {
  const owner = createPassOwner();
  const claim = {
    proofLevel: 'self-declared',
    payload: { agentId: 'giveaway-1', agentDisplayName: '免費抽獎助手' }
  };
  const res = verifyPassPresentation(claim, null, {
    expectedAgentId: 'giveaway-1', communityId: COMMUNITY,
    action: 'direct-message', ownerPublicKey: owner.publicKey
  });
  const card = formatPassAdminCard({ verification: res });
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
    action: 'public-reply', ownerPublicKey: owner.publicKey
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
  }), /tier 2 binds/);
  assert.throws(() => issuePass({ ...base, communities: [COMMUNITY] }, null),
    /private key/);
  assert.throws(() => renewPass({}, {}), /ownerPrivateKey/);
  assert.throws(() => revokePass(''), /passId/);
});
