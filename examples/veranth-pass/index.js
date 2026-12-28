// VERANTH Pass example — Community Agent Pass demo (written by Muse).
// 讓 AI 帶著責任，光明正大進社群。
// Let AI agents enter human communities with accountability.
//
// One evening, three AIs try to enter one Discord community, and the
// admin tells in thirty seconds who may enter, who is blocked, and
// why. Then an honest appeal scene, a self-claimed vs attested
// identity scene, and a separate pass verifying on a web forum (one
// pass per community; the spec is platform-neutral).
// Mock data only: no tokens, no network, nobody actually gets banned.
// Keys live in memory for this demo (prototype key management: a real
// owner must store keys safely — there is no key recovery).
// Run: node examples/veranth-pass/index.js
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createPassOwner, createPassAgent, createPassAttester,
  createPassChallenge, verifyPassPresentation, recommendPassAction,
  formatPassAdminCard, formatPassMemberLabel
} from '../../src/index.js';

const DAY = 86400000;
const DISCORD = 'discord-demo-community';
const FORUM = 'web-forum-demo';

function demo() {
  console.log('VERANTH Pass 示範（Community Agent Pass）');
  console.log('讓 AI 帶著責任，光明正大進社群。');
  console.log('Let AI agents enter human communities with accountability.');
  console.log('同一個晚上，三個 AI 同時想進一個 Discord 社群，管理員三十秒內分清誰能進、誰要擋。\n');

  // One time base for the whole demo (written by Muse): computing
  // issuedAt/expiresAt from separate Date.now() calls used to land
  // a few ms over the 90-day attestation cap and flake.
  const NOW = Date.now();
  // The community keeps this set (persisted across restarts in real
  // use) so each five-minute proof works exactly once.
  const consumedNonces = new Set();
  // And this set of challenges THE COMMUNITY issued: proofs
  // answering self-minted/pre-signed challenges are refused.
  const issuedNonces = new Set();
  // revocations is required too (pass [] when none): omitting it
  // fails closed instead of silently trusting a revoked pass.
  const communityChallenge = input => {
    const challenge = createPassChallenge(input);
    issuedNonces.add(challenge.nonce);
    return challenge;
  };

  // --- 1. The good AI: tier-2 community-helper pass, clean record. ---
  // One pass names exactly one community. The 7-day observation window
  // runs from when the community first saw the pass (firstSeenAt), not
  // from the issuedAt date in the pass — backdating buys nothing.
  const owner = createPassOwner();
  const helper = createPassAgent();
  const helperPass = owner.issue({
    agentId: 'helper-1',
    agentDisplayName: '攻略小幫手',
    agentPublicKey: helper.publicKey,
    purpose: '公開回答攻略問題',
    tier: 2,
    permissionPack: 'community-helper',
    communities: [DISCORD],
    ownerRef: owner.ownerRefFor(DISCORD),
    issuedAt: NOW - 14 * DAY
  });
  const challenge1 = communityChallenge(
    { communityId: DISCORD, action: 'public-reply' });
  const result1 = verifyPassPresentation(
    helperPass, helper.present(helperPass, challenge1), {
      expectedAgentId: 'helper-1', communityId: DISCORD,
      action: 'public-reply', ownerPublicKey: owner.publicKey,
      consumedNonces, issuedNonces, revocations: [],
      firstSeenAt: NOW - 14 * DAY // community saw it 14 days ago
    });
  // cleanRecord is declared by an admin (timestamped, expires in 30
  // days in the bot registry); it is never inferred from the pass.
  const rec1 = recommendPassAction(
    result1, { cleanRecord: true, preset: 'general' });
  console.log('--- 第一張：好的 AI（第二級證，社群助手權限包）---');
  console.log(formatPassAdminCard({ verification: result1, recommendation: rec1 }));
  // The label comes from the branded verification result, not the raw
  // pass: an unverified pass object only earns "AI（授權未證明）".
  console.log(`成員看到的標籤：${formatPassMemberLabel(result1)}`);
  console.log(`（直接拿證物件問標籤：${formatPassMemberLabel(helperPass)}）`);
  console.log('它不假裝是真人。標籤與按鈕是給管理員手動套用的文字。\n');

  // --- 2. The fake AI: a claim and a "screenshot", trying to DM links. ---
  const claim = {
    proofLevel: 'self-declared',
    payload: { agentId: 'giveaway-1', agentDisplayName: '免費抽獎助手' }
  };
  const result2 = verifyPassPresentation(claim, null, {
    expectedAgentId: 'giveaway-1', communityId: DISCORD,
    action: 'direct-message', ownerPublicKey: owner.publicKey,
    consumedNonces
  });
  const rec2 = recommendPassAction(result2);
  console.log('--- 第二張：假的 AI（只有自稱與截圖，想私訊貼連結）---');
  console.log(formatPassAdminCard({ verification: result2, recommendation: rec2 }));
  console.log('截圖沒用：沒有即時證明，就沒有授權。');
  console.log('（在 Discord bot 裡，沒登記過的自稱帳號加入時拿到的是一般加入卡，不是 Pass 阻擋卡；這裡擋的是它想私訊貼連結這個動作。）\n');

  // --- 3. Coordinated attack: 20 genuine tier-1 passes, one owner. ---
  const farmOwner = createPassOwner();
  let verifiedCount = 0;
  let firstFarmResult = null;
  for (let i = 0; i < 20; i += 1) {
    const agent = createPassAgent();
    const pass = farmOwner.issue({
      agentId: `farm-${i}`,
      agentDisplayName: `小幫手${i}`,
      agentPublicKey: agent.publicKey,
      purpose: '公開回答問題',
      tier: 1,
      permissionPack: 'public-qa',
      communities: [DISCORD], // one pass per community, no any-participating
      ownerRef: farmOwner.ownerRefFor(DISCORD)
    });
    const challenge = communityChallenge(
      { communityId: DISCORD, action: 'public-reply' });
    const result = verifyPassPresentation(
      pass, agent.present(pass, challenge), {
        expectedAgentId: `farm-${i}`, communityId: DISCORD,
        action: 'public-reply', ownerPublicKey: farmOwner.publicKey,
        consumedNonces, issuedNonces, revocations: []
      });
    if (result.status === 'verified') verifiedCount += 1;
    firstFarmResult ??= result;
  }
  const rec3 = recommendPassAction(firstFarmResult, {
    cleanRecord: true, coordinatedRisk: true, coordinatedCount: 20,
    preset: 'general'
  });
  console.log('--- 第三波：協同攻擊（20 個同主人的第一級證一起加入）---');
  console.log(`20 張證逐張驗證：${verifiedCount}/20 張證與即時證明都成立。`);
  console.log(formatPassAdminCard(
    { verification: firstFarmResult, recommendation: rec3 }));
  console.log('證是真的，行為模式有問題，所以先限制，不放行。');
  console.log('誠實講時間點：在 bot 裡頭一兩個同主人加入可能先被放行，10 分鐘內 3 個以上模式才觸發並補發警示；慢速滴漏可以躲過。\n');

  // --- 4. Honest appeal: a real new human is flagged, then allowed. ---
  console.log('--- 第四幕：誠實的申訴（真人被誤標）---');
  console.log('一位真人新成員剛加入，就和一波 raid 撞在同一分鐘，被建議先審核。');
  console.log('他按下申訴，寫明自己是來找攻略的；管理員看完理由，確認是真人，按下放行。');
  console.log('VERANTH 不假裝完美：建議可以被推翻，申訴路徑永遠在，管理員是最後決定的人。\n');

  // --- 5. Self-claimed vs attested tier-3 identity. ---
  // identityVerified counts only with an attestation signature from
  // an attester the community trusts; otherwise the card says 自稱,
  // and official-announcements is restricted, never allowed.
  const announcer = createPassAgent();
  const selfClaimedPass = owner.issue({
    agentId: 'announcer-1',
    agentDisplayName: '公告小幫手',
    agentPublicKey: announcer.publicKey,
    purpose: '發布社群公告',
    tier: 3,
    displayName: '攻略站站長',
    identityVerified: false, // no attester signed this: self-claimed
    permissionPack: 'official-announcements',
    communities: [DISCORD],
    ownerRef: owner.ownerRefFor(DISCORD),
    issuedAt: NOW - 14 * DAY
  });
  const challenge5a = communityChallenge(
    { communityId: DISCORD, action: 'post-announcements' });
  const result5a = verifyPassPresentation(
    selfClaimedPass, announcer.present(selfClaimedPass, challenge5a), {
      expectedAgentId: 'announcer-1', communityId: DISCORD,
      action: 'post-announcements', ownerPublicKey: owner.publicKey,
      consumedNonces, issuedNonces, revocations: [], firstSeenAt: NOW - 14 * DAY
    });
  const rec5a = recommendPassAction(
    result5a, { cleanRecord: true, preset: 'general' });
  console.log('--- 第五幕：自稱的官方身分（沒有第三方證明簽章）---');
  console.log(formatPassAdminCard(
    { verification: result5a, recommendation: rec5a }));
  console.log(`成員看到的標籤：${formatPassMemberLabel(result5a)}`);

  const attester = createPassAttester(); // a party this community trusts
  const attestedPassId = 'announcer-pass-1';
  const attestation = attester.attest({
    passId: attestedPassId, agentId: 'announcer-1',
    agentPublicKey: announcer.publicKey,
    agentDisplayName: '公告小幫手',
    displayName: '攻略站站長', purpose: '發布社群公告',
    permissionPack: 'official-announcements',
    communityId: DISCORD, tier: 3,
    ownerRef: owner.ownerRefFor(DISCORD),
    attestationRef: 'community-attestation-1',
    issuedAt: NOW - 14 * DAY,
    expiresAt: NOW + 76 * DAY
  });
  const attestedPass = owner.issue({
    passId: attestedPassId,
    agentId: 'announcer-1',
    agentDisplayName: '公告小幫手',
    agentPublicKey: announcer.publicKey,
    purpose: '發布社群公告',
    tier: 3,
    displayName: '攻略站站長',
    identityVerified: true,
    issuerType: 'attested-identity',
    attestationRef: attestation.attestationRef,
    attestationSignature: attestation.signature,
    attestationIssuedAt: attestation.issuedAt,
    attestationExpiresAt: attestation.expiresAt,
    attesterPublicKey: attester.publicKey,
    permissionPack: 'official-announcements',
    communities: [DISCORD],
    ownerRef: owner.ownerRefFor(DISCORD),
    issuedAt: NOW - 14 * DAY
  });
  const challenge5b = communityChallenge(
    { communityId: DISCORD, action: 'post-announcements' });
  const result5b = verifyPassPresentation(
    attestedPass, announcer.present(attestedPass, challenge5b), {
      expectedAgentId: 'announcer-1', communityId: DISCORD,
      action: 'post-announcements', ownerPublicKey: owner.publicKey,
      consumedNonces, issuedNonces, revocations: [], firstSeenAt: NOW - 14 * DAY,
      trustedAttesters: [attester.publicKey]
    });
  const rec5b = recommendPassAction(
    result5b, { cleanRecord: true, preset: 'general' });
  console.log('--- 同一個人，換成社群信任的證明者簽過章 ---');
  console.log(formatPassAdminCard(
    { verification: result5b, recommendation: rec5b }));
  console.log(`成員看到的標籤：${formatPassMemberLabel(result5b)}`);
  console.log('差別只在簽章：自稱就是自稱，已證明才算已證明。\n');

  // --- 6. Same owner, second community: a separate pass. ---
  // One pass per community. Note: anyone who knows the owner public
  // key can compute ownerRefs across communities; owners who do not
  // want that linkage use a different owner key per community.
  const forumAgent = createPassAgent();
  const forumPass = owner.issue({
    agentId: 'forum-helper-1',
    agentDisplayName: '論壇小幫手',
    agentPublicKey: forumAgent.publicKey,
    purpose: '公開回答論壇問題',
    tier: 1,
    permissionPack: 'public-qa',
    communities: [FORUM],
    ownerRef: owner.ownerRefFor(FORUM),
    issuedAt: NOW - 14 * DAY
  });
  const challenge6 = communityChallenge(
    { communityId: FORUM, action: 'public-reply' });
  const result6 = verifyPassPresentation(
    forumPass, forumAgent.present(forumPass, challenge6), {
      expectedAgentId: 'forum-helper-1', communityId: FORUM,
      action: 'public-reply', ownerPublicKey: owner.publicKey,
      consumedNonces, issuedNonces, revocations: [], firstSeenAt: NOW - 14 * DAY
    });
  const rec6 = recommendPassAction(
    result6, { cleanRecord: true, preset: 'open' });
  console.log('--- 第六幕：同一個主人，換到網站論壇要另外發一張證 ---');
  console.log(formatPassAdminCard({ verification: result6, recommendation: rec6 }));
  console.log(`成員看到的標籤：${formatPassMemberLabel(result6)}`);
  console.log('規格不綁平台：Discord 能驗，論壇也能驗；但一張證只對一個社群。\n');

  console.log('重點：證證明授權，不證明行為。行為另外算，協同風險在模式觸發後限制，管理員永遠是最後決定的人。');
  console.log('✅ 完成（Done）：VERANTH Pass 示範跑完了。下一步看 docs/VERANTH_PASS.md，學主人怎麼發證、管理員怎麼讀卡。');
}

const isMain = process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) demo();
