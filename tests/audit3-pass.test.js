// VERANTH Pass third-audit regressions (written by Muse).
// Items 1/2/4/5/7/9/10 + doc claims (renewal keeps observation,
// register refuses revoked/expired) + large-input performance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, readFileSync, writeFileSync, existsSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createPassOwner, createPassAgent, createPassAttester,
  createPassChallenge, verifyPassPresentation, recommendPassAction,
  revokePass
} from '../src/pass.js';
import {
  parsePassRegistry, createBotPassRegistry, evaluateJoinPass,
  emptyPassState, parsePassState, prunePassState, stampFirstSeen,
  lookupFirstSeen, recordIssuedChallenge, passStateFilePath,
  loadPassStateFile
} from '../bot/pass-registry.js';
import { runPassCli } from '../bot/pass-cli.js';

const DAY = 86400000;
const GUILD = '987654321098765432';
const GUILD_B = '111222333444555666';
const AGENT_ID = '123456789012345678';
const pubText = key =>
  key.export({ type: 'spki', format: 'der' }).toString('base64url');

function corePass({
  passId, tier = 2, pack = 'community-helper', name = '攻略小幫手',
  issuedDaysAgo = 14, community = 'discord-demo', ...rest
} = {}) {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const pass = owner.issue({
    ...(passId !== undefined ? { passId } : {}),
    agentId: 'helper-1', agentDisplayName: name,
    agentPublicKey: agent.publicKey, purpose: '公開回答攻略問題',
    tier, permissionPack: pack, communities: [community],
    ownerRef: owner.ownerRefFor(community),
    issuedAt: Date.now() - issuedDaysAgo * DAY, ...rest
  });
  return { owner, agent, pass, community };
}
function presentCore({ owner, agent, pass, community }, {
  action = 'public-reply', revocations, issuedNonces,
  trustedAttesters, communityApprovedOfficial
} = {}) {
  const challenge = createPassChallenge({ communityId: community, action });
  const proof = agent.present(pass, challenge);
  return verifyPassPresentation(pass, proof, {
    expectedAgentId: 'helper-1', communityId: community, action,
    ownerPublicKey: owner.publicKey, consumedNonces: new Set(),
    firstSeenAt: Date.now() - 14 * DAY,
    revocations: revocations ?? [],
    issuedNonces: issuedNonces ?? [{ nonce: challenge.nonce, communityId: community, action, agentId: 'helper-1', issuedAt: challenge.issuedAt, expiresAt: challenge.expiresAt }],
    ...(trustedAttesters ? { trustedAttesters } : {}),
    ...(communityApprovedOfficial !== undefined
      ? { communityApprovedOfficial } : {})
  });
}

// --- item 1: passId full-character revocation ----------------------
test('audit3-1: Chinese/special passId issues and revokes everywhere', () => {
  for (const passId of ['證-甲/1', '-@%special pass', 'café-證', '🎫 pass 1']) {
    const ctx = corePass({ passId });
    assert.equal(ctx.pass.payload.passId, passId.normalize('NFC'));
    assert.equal(presentCore(ctx).status, 'verified', passId);
    // String revocation, object revocation, and NFD spelling all block.
    assert.equal(presentCore(ctx, { revocations: [passId] }).status,
      'revoked', passId);
    assert.equal(presentCore(ctx, {
      revocations: [ctx.owner.revoke(passId)]
    }).status, 'revoked', passId);
    assert.equal(presentCore(ctx, {
      revocations: [passId.normalize('NFD')]
    }).status, 'revoked', `NFD ${passId}`);
    assert.throws(() => ctx.owner.renew(ctx.pass, {
      revocations: [passId.normalize('NFD')]
    }), /revoked/);
  }
  // Legacy email-shaped passId can still be revoked (never refused).
  assert.equal(revokePass('john.doe@example.com').passId,
    'john.doe@example.com');
  // Registry revocation parsing keeps Chinese/special ids (no silent drop).
  const parsed = parsePassRegistry({
    version: 1, entries: [],
    revocations: ['證-甲/1', { passId: '-@%special pass' },
      { passId: 'café-證'.normalize('NFD'), reason: 'bad\nreason' }]
  });
  assert.equal(parsed.revocationWarnings, 0);
  assert.equal(parsed.revocations.length, 3);
  assert.equal(parsed.revocations[2].passId, 'café-證');
  // State firstSeen accepts Chinese passIds.
  const state = emptyPassState();
  const fp = 'a'.repeat(64);
  assert.equal(stampFirstSeen(state, {
    agentId: AGENT_ID, passId: '證-甲/1', ownerFingerprint: fp,
    now: Date.now(), verifiedProof: true, communityId: GUILD
  }), true);
  assert.equal(parsePassState(state).firstSeen[0].passId, '證-甲/1');
});

// --- item 4: attestation scope binding -----------------------------
function attestedCtx({ pack = 'community-helper', name = '攻略小幫手' } = {}) {
  const owner = createPassOwner();
  const agent = createPassAgent();
  const attester = createPassAttester();
  const now = Date.now();
  const fields = {
    passId: 'att-pass-1', agentId: 'helper-1',
    agentPublicKey: agent.publicKeyText, agentDisplayName: name,
    displayName: '公開負責人', purpose: '公開回答攻略問題',
    permissionPack: pack, communityId: 'discord-demo', tier: 3,
    ownerRef: owner.ownerRefFor('discord-demo'),
    attestationRef: 'attest-1',
    issuedAt: new Date(now - DAY).toISOString(),
    expiresAt: new Date(now + 30 * DAY).toISOString()
  };
  const attestation = attester.attest(fields);
  const issue = (overrides = {}) => owner.issue({
    passId: 'att-pass-1', agentId: 'helper-1', agentDisplayName: name,
    agentPublicKey: agent.publicKey, purpose: '公開回答攻略問題',
    tier: 3, displayName: '公開負責人', identityVerified: true,
    issuerType: 'attested-identity', attestationRef: 'attest-1',
    attestationSignature: attestation.signature,
    attestationIssuedAt: attestation.issuedAt,
    attestationExpiresAt: attestation.expiresAt,
    permissionPack: pack, communities: ['discord-demo'],
    ownerRef: fields.ownerRef, issuedAt: now - 14 * DAY,
    ...overrides
  });
  return { owner, agent, attester, attestation, fields, issue };
}
test('audit3-4: attestation cannot transplant pack or rename agent', () => {
  const ctx = attestedCtx({ pack: 'community-helper' });
  const helperPass = ctx.issue();
  const ok = presentCore(
    { owner: ctx.owner, agent: ctx.agent, pass: helperPass, community: 'discord-demo' },
    { trustedAttesters: [ctx.attester.publicKey] });
  assert.equal(ok.identityAttested, true);
  assert.equal(ok.attestationScopeBound, true);
  // Same signature, upgraded to official-announcements: downgraded.
  const upgraded = ctx.issue({ permissionPack: 'official-announcements' });
  const up = presentCore(
    { owner: ctx.owner, agent: ctx.agent, pass: upgraded, community: 'discord-demo' },
    { action: 'post-announcements', trustedAttesters: [ctx.attester.publicKey] });
  assert.equal(up.identityAttested, false);
  assert.ok(up.reasons.some(r => r.code === 'pass-attestation-scope-unbound'));
  assert.notEqual(recommendPassAction(up,
    { cleanRecord: true, preset: 'general' }).recommendation, 'allow');
  // Same signature, renamed agent: downgraded.
  const renamed = ctx.issue({ agentDisplayName: '改名小幫手' });
  const re = presentCore(
    { owner: ctx.owner, agent: ctx.agent, pass: renamed, community: 'discord-demo' },
    { trustedAttesters: [ctx.attester.publicKey] });
  assert.equal(re.identityAttested, false);
  // Signing without pack/name is refused loudly.
  const { permissionPack, agentDisplayName, ...noScope } = ctx.fields;
  assert.throws(() => ctx.attester.attest(noScope), /permissionPack/);
  // Issue-time check with attester key refuses the transplant too.
  assert.throws(() => ctx.issue({
    permissionPack: 'official-announcements',
    attesterPublicKey: ctx.attester.publicKeyText
  }), /does not verify/);
});

// --- items 5 + 10 (names): fake attestation + official name --------
test('audit3-5/10: official-like name anywhere never allows unattested', () => {
  // x官方客服 and friends are refused at issuance (not just prefix).
  for (const name of ['x官方客服', '我的官方小幫手', 'Theofficialbot',
    'HelperAdmin', '小幫手管理員', 'Claimed Official']) {
    assert.throws(() => corePass({ name }), /must not contain/, name);
  }
  // Legit names still issue.
  assert.ok(corePass({ name: 'Badminton Helper' }).pass);
  assert.ok(corePass({ name: '攻略小幫手' }).pass);
  // Audit round 4 (written by Muse): a garbage attestation can
  // no longer mint an official-looking tier-3 pass at all.
  assert.throws(() => corePass({
    tier: 3, pack: 'community-helper', name: '官方客服小幫手',
    displayName: '官方客服', identityVerified: true,
    issuerType: 'attested-identity', attestationRef: 'fake-1',
    passId: 'fake-att-1',
    attestationSignature: 'A'.repeat(86),
    attestationIssuedAt: new Date(Date.now() - DAY).toISOString(),
    attestationExpiresAt: new Date(Date.now() + 30 * DAY).toISOString()
  }), /attesterPublicKey/);
  // A validly attested official name whose attester this
  // community does not trust: restrict, never allow.
  const att = attestedCtx({ name: '官方客服小幫手' });
  const ctx = {
    owner: att.owner, agent: att.agent, community: 'discord-demo',
    pass: att.issue({ attesterPublicKey: att.attester.publicKeyText })
  };
  const res = presentCore(ctx, {
    trustedAttesters: [createPassAttester().publicKey]
  });
  assert.equal(res.status, 'verified');
  assert.equal(res.identityAttested, false);
  assert.equal(res.officialLikeName, true);
  const rec = recommendPassAction(res,
    { cleanRecord: true, preset: 'general' });
  assert.equal(rec.recommendation, 'restrict');
  assert.equal(rec.reasons[0].code, 'pass-official-name-unattested');
  // Explicit community approval is the admin's call and can allow.
  const approved = presentCore(ctx, { communityApprovedOfficial: true });
  assert.equal(recommendPassAction(approved,
    { cleanRecord: true, preset: 'general' }).recommendation, 'allow');
});

// --- item 9: 90-day boundary ---------------------------------------
test('audit3-9: 90-day boundary ms race clamps, beyond still refused', () => {
  const ctx = attestedCtx();
  const base = Date.now();
  // issued = base-14d, expires = base+76d+500ms (two-clock race).
  const att = ctx.attester.attest({
    ...ctx.fields,
    issuedAt: new Date(base - 14 * DAY).toISOString(),
    expiresAt: new Date(base + 76 * DAY + 500).toISOString()
  });
  assert.equal(Date.parse(att.expiresAt) - Date.parse(att.issuedAt),
    90 * DAY);
  assert.throws(() => ctx.attester.attest({
    ...ctx.fields,
    issuedAt: new Date(base).toISOString(),
    expiresAt: new Date(base + 90 * DAY + 5000).toISOString()
  }), /90 days/);
  // Pass lifetime boundary clamps the same way.
  const owner = createPassOwner();
  const agent = createPassAgent();
  const pass = owner.issue({
    agentId: 'helper-1', agentDisplayName: '攻略小幫手',
    agentPublicKey: agent.publicKey, purpose: '公開回答攻略問題',
    tier: 2, permissionPack: 'community-helper',
    communities: ['discord-demo'], ownerRef: owner.ownerRefFor('discord-demo'),
    issuedAt: base - 14 * DAY, expiresAt: base + 76 * DAY + 500
  });
  assert.equal(Date.parse(pass.payload.expiresAt) -
    Date.parse(pass.payload.issuedAt), 90 * DAY);
});

// --- item 10: nonce self-mint / pre-sign ---------------------------
test('audit3-10: self-minted challenge proof refused when issued set given', () => {
  assert.throws(() => createPassChallenge({
    communityId: 'discord-demo', action: 'public-reply',
    nonce: 'A'.repeat(43)
  }), /nonce cannot be chosen/);
  const ctx = corePass();
  const challenge = createPassChallenge({
    communityId: ctx.community, action: 'public-reply'
  });
  const proof = ctx.agent.present(ctx.pass, challenge);
  const consumed = new Set();
  const refused = verifyPassPresentation(ctx.pass, proof, {
    expectedAgentId: 'helper-1', communityId: ctx.community,
    action: 'public-reply', ownerPublicKey: ctx.owner.publicKey,
    consumedNonces: consumed, issuedNonces: new Set(),
    revocations: [], firstSeenAt: Date.now() - 14 * DAY
  });
  assert.equal(refused.status, 'invalid');
  assert.equal(refused.reasons.at(-1).code, 'pass-challenge-not-issued');
  assert.equal(consumed.size, 0); // nonce not burned by refusal
  const ok = verifyPassPresentation(ctx.pass, proof, {
    expectedAgentId: 'helper-1', communityId: ctx.community,
    action: 'public-reply', ownerPublicKey: ctx.owner.publicKey,
    consumedNonces: consumed, issuedNonces: [{ nonce: challenge.nonce, communityId: ctx.community, action: 'public-reply', agentId: 'helper-1', issuedAt: challenge.issuedAt, expiresAt: challenge.expiresAt }],
    revocations: [], firstSeenAt: Date.now() - 14 * DAY
  });
  assert.equal(ok.status, 'verified');
});
test('audit3-10: state eviction never washes unexpired nonces/joins', () => {
  const now = Date.now();
  const state = emptyPassState();
  state.consumedNonces = Array.from({ length: 20000 }, (_, i) => ({
    nonce: `nonce-${i}`.padEnd(43, 'x'), expiresAtMs: now + 60000
  }));
  state.recentJoins = Array.from({ length: 2000 }, (_, i) => ({
    agentId: String(100000000000000000n + BigInt(i)),
    ownerFingerprint: 'b'.repeat(64), joinedAtMs: now - 1000,
    guildId: GUILD, verifiedProof: true
  }));
  prunePassState(state, now);
  assert.equal(state.consumedNonces.length, 20000);
  assert.equal(state.recentJoins.length, 2000);
  // Expired records still prune.
  state.consumedNonces.push({
    nonce: 'old'.padEnd(43, 'y'), expiresAtMs: now - 10 * 60000
  });
  prunePassState(state, now);
  assert.equal(state.consumedNonces.length, 20000);
});

// --- bot flow helpers ------------------------------------------------
function botEntry({ owner = createPassOwner(), agent = createPassAgent(),
  guild = GUILD, passId, issuedDaysAgo = 14, ...entryExtra } = {}) {
  const pass = owner.issue({
    ...(passId ? { passId } : {}),
    agentId: AGENT_ID, agentDisplayName: '攻略小幫手',
    agentPublicKey: agent.publicKeyText, purpose: '公開回答攻略問題',
    tier: 2, permissionPack: 'community-helper', communities: [guild],
    ownerRef: owner.ownerRefFor(guild),
    issuedAt: Date.now() - issuedDaysAgo * DAY
  });
  const challenge = createPassChallenge({
    communityId: guild, action: 'public-reply'
  });
  const proof = agent.present(pass, challenge);
  const entry = {
    agentId: AGENT_ID, ownerPublicKey: pubText(owner.publicKey),
    pass, proof, cleanRecord: true,
    cleanRecordAt: new Date().toISOString(), ...entryExtra
  };
  return { owner, agent, pass, proof, challenge, entry, guild };
}
function botState({ entry, challenge, guild = GUILD, firstSeenDaysAgo = 14,
  issued = true }) {
  const state = emptyPassState();
  if (issued) {
    recordIssuedChallenge(state, {
      nonce: challenge.nonce, communityId: guild,
      action: 'public-reply', agentId: AGENT_ID,
      issuedAtMs: Date.parse(challenge.issuedAt),
      expiresAtMs: Date.parse(challenge.expiresAt)
    });
  }
  if (firstSeenDaysAgo !== null) {
    stampFirstSeen(state, {
      agentId: AGENT_ID, passId: entry.pass.payload.passId,
      ownerFingerprint: parsePassRegistry({
        version: 1, entries: [entry]
      }).entries.get(AGENT_ID).ownerFingerprint,
      now: Date.now() - firstSeenDaysAgo * DAY, verifiedProof: true,
      communityId: guild,
      agentPublicKey: entry.pass.payload.agentPublicKey
    });
  }
  return state;
}
function evaluate(entry, state, guild = GUILD) {
  const registry = parsePassRegistry({ version: 1, entries: [entry] });
  return evaluateJoinPass(registry, {
    agentId: AGENT_ID, guildId: guild, now: Date.now(),
    state, isBot: true
  });
}

test('audit3-10: bot restricts self-minted proof, allows issued proof', () => {
  const ctx = botEntry();
  const selfMinted = evaluate(ctx.entry,
    botState({ ...ctx, issued: false }));
  assert.equal(selfMinted.challengeIssued, false);
  assert.equal(selfMinted.recommendation, 'restrict');
  assert.equal(selfMinted.pendingProof, null);
  assert.equal(selfMinted.memberLabelZh, null);
  assert.ok(selfMinted.reasons.some(
    r => r.code === 'pass-challenge-not-issued'));
  const issued = evaluate(ctx.entry, botState(ctx));
  assert.equal(issued.challengeIssued, true);
  assert.equal(issued.recommendation, 'allow');
});

// --- item 7 + doc claim: observation guild-bound, renewal keeps ----
test('audit3-7: observation never crosses guilds; renewal keeps it', () => {
  const a = botEntry({ guild: GUILD });
  const stateA = botState(a);
  assert.equal(evaluate(a.entry, stateA, GUILD).recommendation, 'allow');
  // Same agent/owner/agent-key/passId, different guild: no inherit.
  const b = botEntry({
    owner: a.owner, agent: a.agent, guild: GUILD_B,
    passId: a.pass.payload.passId
  });
  const stateB = botState({ ...b, guild: GUILD_B, firstSeenDaysAgo: null });
  stateB.firstSeen = stateA.firstSeen; // sighting only in guild A
  const inB = evaluate(b.entry, stateB, GUILD_B);
  assert.equal(inB.isNewPass, true);
  assert.notEqual(inB.recommendation, 'allow');
  // Renewal: new passId, same continuity -> observation kept.
  const renewed = a.owner.renew(a.pass, { revocations: [] });
  const challenge = createPassChallenge({
    communityId: GUILD, action: 'public-reply'
  });
  const renewedEntry = {
    ...a.entry, pass: renewed,
    proof: a.agent.present(renewed, challenge)
  };
  const stateR = botState({
    entry: renewedEntry, challenge, firstSeenDaysAgo: null
  });
  stateR.firstSeen = stateA.firstSeen; // bound record under OLD passId
  const afterRenew = evaluate(renewedEntry, stateR, GUILD);
  assert.equal(afterRenew.isNewPass, false);
  assert.equal(afterRenew.recommendation, 'allow');
  // New agent key does not inherit.
  const otherAgent = createPassAgent();
  const rekeyed = a.owner.issue({
    agentId: AGENT_ID, agentDisplayName: '攻略小幫手',
    agentPublicKey: otherAgent.publicKeyText, purpose: '公開回答攻略問題',
    tier: 2, permissionPack: 'community-helper', communities: [GUILD],
    ownerRef: a.owner.ownerRefFor(GUILD),
    issuedAt: Date.now() - 14 * DAY
  });
  const ch2 = createPassChallenge({
    communityId: GUILD, action: 'public-reply'
  });
  const rekeyedEntry = {
    ...a.entry, pass: rekeyed, proof: otherAgent.present(rekeyed, ch2)
  };
  const stateK = botState({
    entry: rekeyedEntry, challenge: ch2, firstSeenDaysAgo: null
  });
  stateK.firstSeen = stateA.firstSeen;
  assert.equal(evaluate(rekeyedEntry, stateK, GUILD).isNewPass, true);
});

// --- CLI flows -------------------------------------------------------
function cliHarness() {
  const dir = mkdtempSync(join(tmpdir(), 'veranth-audit3-'));
  const lines = [];
  const run = args => runPassCli(args, {
    log: (...a) => lines.push(a.join(' ')),
    errorLog: (...a) => lines.push(a.join(' ')),
    now: Date.now(), env: {}
  });
  const keygen = (name, role) => {
    assert.equal(run(['keygen', '--out', join(dir, name),
      ...(role ? ['--role', role] : [])]), 0, lines.join('\n'));
    const match = lines.join('\n').match(/(?:Public key[^:]*|公鑰[^：]*)[:：]\s*(\S+)/g);
    return match.at(-1).split(/[:：]\s*/).at(-1);
  };
  return { dir, lines, run, keygen };
}
function cliIssue(h, { ownerPub, agentPub, passId, days, name = '攻略小幫手',
  extra = [] }) {
  const args = ['issue', '--owner-key', join(h.dir, 'owner.private.pem'),
    '--agent-id', AGENT_ID, '--agent-name', name,
    '--agent-public-key', agentPub, '--purpose', '公開回答攻略問題',
    '--community', GUILD, '--out', join(h.dir, 'pass.json'), '--force',
    ...(passId ? ['--pass-id', passId] : []),
    ...(days ? ['--days', String(days)] : []), ...extra];
  return h.run(args);
}

test('audit3-2/doc: CLI register resets identity change, refuses revoked/expired', () => {
  const h = cliHarness();
  const ownerPub = h.keygen('owner');
  const agentPub = h.keygen('agent', 'agent');
  assert.equal(cliIssue(h, { ownerPub, agentPub, passId: '證-甲/1' }), 0,
    h.lines.join('\n'));
  const registry = join(h.dir, 'registry.json');
  assert.equal(h.run(['register', '--registry', registry,
    '--agent-id', AGENT_ID, '--owner-public-key', ownerPub,
    '--pass', join(h.dir, 'pass.json'), '--clean-record',
    '--owner-member-id', '123456789012345679',
    '--community-approved-official', '--violations', '2']), 0,
    h.lines.join('\n'));
  // New owner key + new pass for same agent: approval/clean/contact reset.
  const owner2Pub = h.keygen('owner2');
  writeFileSync(join(h.dir, 'owner.private.pem'),
    readFileSync(join(h.dir, 'owner2.private.pem')));
  assert.equal(cliIssue(h, {
    ownerPub: owner2Pub, agentPub, passId: '證-乙/2'
  }), 0, h.lines.join('\n'));
  h.lines.length = 0;
  assert.equal(h.run(['register', '--registry', registry,
    '--agent-id', AGENT_ID, '--owner-public-key', owner2Pub,
    '--pass', join(h.dir, 'pass.json')]), 0, h.lines.join('\n'));
  assert.match(h.lines.join('\n'), /WARNING.*reset/);
  assert.match(h.lines.join('\n'), /WARNING/);
  const data = JSON.parse(readFileSync(registry, 'utf8'));
  assert.equal(data.entries[0].communityApprovedOfficial, false);
  assert.equal(data.entries[0].cleanRecord, false);
  assert.equal(data.entries[0].ownerMemberId, undefined);
  assert.equal(data.entries[0].violations, 2); // kept, not laundered
  // Revoked (Chinese passId) registration refused.
  data.revocations = ['證-乙/2'];
  writeFileSync(registry, JSON.stringify(data));
  assert.equal(h.run(['register', '--registry', registry,
    '--agent-id', AGENT_ID, '--owner-public-key', owner2Pub,
    '--pass', join(h.dir, 'pass.json')]), 1);
  assert.match(h.lines.join('\n'), /已被撤銷|revoked/);
  // Expired registration refused.
  const h2 = cliHarness();
  const o2 = h2.keygen('owner');
  const a2 = h2.keygen('agent', 'agent');
  assert.equal(cliIssue(h2, { ownerPub: o2, agentPub: a2, days: 1 }), 0);
  const pass = JSON.parse(readFileSync(join(h2.dir, 'pass.json'), 'utf8'));
  // Re-issue backdated via core would be needed; instead move clock:
  const later = runPassCli(['register', '--registry',
    join(h2.dir, 'registry.json'), '--agent-id', AGENT_ID,
    '--owner-public-key', o2, '--pass', join(h2.dir, 'pass.json')], {
    log: (...a) => h2.lines.push(a.join(' ')),
    errorLog: (...a) => h2.lines.push(a.join(' ')),
    now: Date.parse(pass.payload.expiresAt) + 1000, env: {}
  });
  assert.equal(later, 1);
  assert.match(h2.lines.join('\n'), /已到期|expired/);
});

test('audit3-10: CLI challenge --registry flow; self-minted register refused', () => {
  const h = cliHarness();
  const ownerPub = h.keygen('owner');
  const agentPub = h.keygen('agent', 'agent');
  assert.equal(cliIssue(h, { ownerPub, agentPub }), 0, h.lines.join('\n'));
  const registry = join(h.dir, 'registry.json');
  // Self-minted challenge (no --registry): present ok, register refused.
  assert.equal(h.run(['challenge', '--community', GUILD,
    '--out', join(h.dir, 'challenge.json')]), 0);
  assert.match(h.lines.join('\n'), /WARNING.*--registry/);
  assert.equal(h.run(['present', '--pass', join(h.dir, 'pass.json'),
    '--challenge', join(h.dir, 'challenge.json'),
    '--agent-key', join(h.dir, 'agent.private.pem'),
    '--out', join(h.dir, 'proof.json')]), 0, h.lines.join('\n'));
  assert.equal(h.run(['register', '--registry', registry,
    '--agent-id', AGENT_ID, '--owner-public-key', ownerPub,
    '--pass', join(h.dir, 'pass.json'),
    '--proof', join(h.dir, 'proof.json')]), 1);
  assert.match(h.lines.join('\n'), /不是社群發出|not answer a recorded/);
  assert.equal(existsSync(registry), false);
  // Recorded challenge flow succeeds end to end.
  assert.equal(h.run(['challenge', '--community', GUILD,
    '--registry', registry, '--agent-id', AGENT_ID,
    '--out', join(h.dir, 'challenge2.json')]), 0, h.lines.join('\n'));
  assert.equal(h.run(['present', '--pass', join(h.dir, 'pass.json'),
    '--challenge', join(h.dir, 'challenge2.json'),
    '--agent-key', join(h.dir, 'agent.private.pem'),
    '--out', join(h.dir, 'proof2.json')]), 0, h.lines.join('\n'));
  assert.equal(h.run(['register', '--registry', registry,
    '--agent-id', AGENT_ID, '--owner-public-key', ownerPub,
    '--pass', join(h.dir, 'pass.json'),
    '--proof', join(h.dir, 'proof2.json'), '--clean-record']), 0,
    h.lines.join('\n'));
  const state = loadPassStateFile(passStateFilePath(registry));
  assert.equal(state.issuedChallenges.length, 1);
});

test('audit3-4: CLI attest helper draft cannot issue official pack', () => {
  const h = cliHarness();
  const ownerPub = h.keygen('owner');
  const agentPub = h.keygen('agent', 'agent');
  h.keygen('attester', 'attester');
  // Tier-3 helper-pack draft, attest it, then try official issue.
  assert.equal(h.run(['issue', '--owner-key',
    join(h.dir, 'owner.private.pem'), '--agent-id', AGENT_ID,
    '--agent-name', '攻略小幫手', '--agent-public-key', agentPub,
    '--purpose', '公開回答攻略問題', '--community', GUILD,
    '--tier', '3', '--pack', 'community-helper',
    '--display-name', '公開負責人', '--pass-id', 'draft-1',
    '--out', join(h.dir, 'draft.json')]), 0, h.lines.join('\n'));
  assert.equal(h.run(['attest', '--attester-key',
    join(h.dir, 'attester.private.pem'),
    '--pass', join(h.dir, 'draft.json'),
    '--out', join(h.dir, 'attestation.json')]), 0, h.lines.join('\n'));
  const att = JSON.parse(
    readFileSync(join(h.dir, 'attestation.json'), 'utf8'));
  assert.equal(att.permissionPack, 'community-helper');
  assert.equal(att.agentDisplayName, '攻略小幫手');
  assert.equal(h.run(['issue', '--owner-key',
    join(h.dir, 'owner.private.pem'), '--agent-id', AGENT_ID,
    '--agent-name', '攻略小幫手', '--agent-public-key', agentPub,
    '--purpose', '公開回答攻略問題', '--community', GUILD,
    '--tier', '3', '--pack', 'official-announcements',
    '--display-name', '公開負責人',
    '--attestation', join(h.dir, 'attestation.json'),
    '--out', join(h.dir, 'official.json')]), 1);
  assert.match(h.lines.join('\n'), /permissionPack|對不上/);
  void ownerPub;
});

// --- performance / large input ---------------------------------------
test('audit3-perf: large revocation/state inputs stay bounded', () => {
  const ctx = corePass({ passId: '證-perf' });
  const revocations = Array.from({ length: 100000 },
    (_, i) => `pass-${i}`);
  const started = performance.now();
  const res = presentCore(ctx, { revocations });
  assert.equal(res.status, 'verified');
  assert.ok(performance.now() - started < 3000,
    `100k revocations took ${performance.now() - started}ms`);
  const blocked = presentCore(ctx, {
    revocations: [...revocations.slice(0, 99999), '證-perf']
  });
  assert.equal(blocked.status, 'revoked');
  // Long impersonation-looking name is linear, not explosive.
  const longName = 'x'.repeat(10000) + '官方客服';
  const t2 = performance.now();
  assert.throws(() => corePass({ name: longName }), TypeError);
  assert.ok(performance.now() - t2 < 1000);
});
