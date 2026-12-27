// VERANTH Pass example — Community Agent Pass demo (written by Muse).
// 讓 AI 帶著責任，光明正大進社群。
// Let AI agents enter human communities with accountability.
//
// One evening, three AIs try to enter one Discord community, and the
// admin tells in thirty seconds who may enter, who is blocked, and
// why. Then an honest appeal scene, and the same kind of pass
// verifying on a web forum (the spec is platform-neutral).
// Mock data only: no tokens, no network, nobody actually gets banned.
// Keys live in memory for this demo (prototype key management).
// Run: node examples/veranth-pass/index.js
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createPassOwner, createPassAgent, createPassChallenge,
  verifyPassPresentation, recommendPassAction, formatPassAdminCard,
  formatPassMemberLabel
} from '../../src/index.js';

const DAY = 86400000;
const DISCORD = 'discord-demo-community';
const FORUM = 'web-forum-demo';

function demo() {
  console.log('VERANTH Pass 示範（Community Agent Pass）');
  console.log('讓 AI 帶著責任，光明正大進社群。');
  console.log('Let AI agents enter human communities with accountability.');
  console.log('同一個晚上，三個 AI 同時想進一個 Discord 社群，管理員三十秒內分清誰能進、誰要擋。\n');

  const consumedNonces = new Set();

  // --- 1. The good AI: tier-2 community-helper pass, clean record. ---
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
    issuedAt: Date.now() - 14 * DAY // established pass, observation over
  });
  const challenge1 = createPassChallenge(
    { communityId: DISCORD, action: 'public-reply' });
  const result1 = verifyPassPresentation(
    helperPass, helper.present(helperPass, challenge1), {
      expectedAgentId: 'helper-1', communityId: DISCORD,
      action: 'public-reply', ownerPublicKey: owner.publicKey,
      consumedNonces
    });
  const rec1 = recommendPassAction(
    result1, { cleanRecord: true, preset: 'general' });
  console.log('--- 第一張：好的 AI（第二級證，社群助手權限包）---');
  console.log(formatPassAdminCard({ verification: result1, recommendation: rec1 }));
  console.log(`成員看到的標籤：${formatPassMemberLabel(helperPass)}`);
  console.log('它不假裝是真人。\n');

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
  console.log('截圖沒用：沒有即時證明，就沒有授權。\n');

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
      communities: 'any-participating',
      ownerRef: farmOwner.ownerRefFor(DISCORD)
    });
    const challenge = createPassChallenge(
      { communityId: DISCORD, action: 'public-reply' });
    const result = verifyPassPresentation(
      pass, agent.present(pass, challenge), {
        expectedAgentId: `farm-${i}`, communityId: DISCORD,
        action: 'public-reply', ownerPublicKey: farmOwner.publicKey,
        consumedNonces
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
  console.log('證是真的，行為模式有問題，所以先限制，不放行。\n');

  // --- 4. Honest appeal: a real new human is flagged, then allowed. ---
  console.log('--- 第四幕：誠實的申訴（真人被誤標）---');
  console.log('一位真人新成員剛加入，就和一波 raid 撞在同一分鐘，被建議先審核。');
  console.log('他按下申訴，寫明自己是來找攻略的；管理員看完理由，確認是真人，按下放行。');
  console.log('VERANTH 不假裝完美：建議可以被推翻，申訴路徑永遠在，管理員是最後決定的人。\n');

  // --- 5. Same kind of pass, different platform: a web forum. ---
  const forumOwner = createPassOwner();
  const forumAgent = createPassAgent();
  const forumPass = forumOwner.issue({
    agentId: 'forum-helper-1',
    agentDisplayName: '論壇小幫手',
    agentPublicKey: forumAgent.publicKey,
    purpose: '公開回答論壇問題',
    tier: 1,
    permissionPack: 'public-qa',
    communities: 'any-participating',
    ownerRef: forumOwner.ownerRefFor(FORUM),
    issuedAt: Date.now() - 14 * DAY
  });
  const challenge5 = createPassChallenge(
    { communityId: FORUM, action: 'public-reply' });
  const result5 = verifyPassPresentation(
    forumPass, forumAgent.present(forumPass, challenge5), {
      expectedAgentId: 'forum-helper-1', communityId: FORUM,
      action: 'public-reply', ownerPublicKey: forumOwner.publicKey,
      consumedNonces
    });
  const rec5 = recommendPassAction(
    result5, { cleanRecord: true, preset: 'open' });
  console.log('--- 第五幕：同一種證，換到網站論壇驗證（不是 Discord 專用）---');
  console.log(formatPassAdminCard({ verification: result5, recommendation: rec5 }));
  console.log(`成員看到的標籤：${formatPassMemberLabel(forumPass)}`);
  console.log('規格不綁平台：Discord 能驗，論壇也能驗。\n');

  console.log('重點：證證明授權，不證明行為。行為另外算，協同風險照樣限制，管理員永遠是最後決定的人。');
  console.log('✅ 完成（Done）：VERANTH Pass 示範跑完了。下一步看 docs/VERANTH_PASS.md，學主人怎麼發證、管理員怎麼讀卡。');
}

const isMain = process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) demo();
