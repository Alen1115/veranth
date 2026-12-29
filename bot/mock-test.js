// 本機假測試：不用真 bot、不用鑰匙、不用網路。
// 跑法：node bot/mock-test.js
// 七種情境各用一個乾淨的 tracker，互不污染：
//   1. 老帳號朋友單獨加入        -> 預期 allow
//   2. 一群老朋友同時加入        -> 預期 allow（最多 challenge，絕不 block）
//   3. 極端 raid：8 個 1 天內新帳號、沒頭像、名字同模板湧入
//                                -> 預期一路升到 review（純加入特徵最高審核；block 需危害證據）
//   4. Pass：第二級證 + 新鮮即時證明 + 行為紀錄乾淨 -> 預期 allow
//   5. Pass：只有登記與自稱、沒有即時證明          -> 預期 restrict，絕不 allow
//   6. Pass：20 張同主人第一級真證一起加入         -> 預期 restrict（協同模式）
//   7. 加入爆量：30 個新帳號 30 秒內湧入            -> 聚合成摘要卡，不貼 30 張
import { createJoinTracker } from './index.js';
import {
  createPassOwner, createPassAgent, createPassChallenge
} from '../src/pass.js';
import {
  createBotPassRegistry, passOwnerFingerprint
} from './pass-registry.js';

// Every expectation is a real check: any mismatch sets a nonzero
// exit code so CI / scripts cannot mistake a failed mock for a pass.
let failures = 0;
function check(label, ok) {
  if (!ok) {
    failures++;
    process.exitCode = 1;
    console.log(`⚠️ 不符合：${label}（到 GitHub 開 issue 回報這行，不要貼鑰匙）`);
  }
  return ok;
}

let seq = 0;
const BASE = Date.now();
function snowflake(daysAgo) {
  const ms = BigInt(Math.floor(BASE - daysAgo * 86400000 - 1420070400000));
  return String((ms << 22n) | BigInt(++seq));
}
const member = (username, daysAgo, opts = {}) => ({
  guild_id: '111', joined_at: new Date(BASE).toISOString(), roles: [],
  pending: opts.pending ?? false,
  user: {
    id: snowflake(daysAgo), username,
    global_name: opts.global === undefined ? username : opts.global,
    avatar: opts.avatar === undefined ? 'abc' : opts.avatar,
    bot: false, public_flags: opts.flags ?? 64, discriminator: '0'
  }
});

const ACTION_ZH = { allow: '放行', challenge: '先多驗證（軟性，不封鎖）', review: '管理員親自看', block: '阻擋建議' };
const actionZh = a => `${ACTION_ZH[a] ?? a}（${a}）`;

async function scenario(title, joins) {
  console.log(`\n--- ${title} ---`);
  const cards = [];
  const tracker = createJoinTracker({ locale: 'zh-TW', log: () => {} });
  let last = null;
  for (const { m, atMs } of joins) {
    last = await tracker.handle(m, async card => { cards.push(card); }, BASE + atMs);
    console.log(`  ${m.user.username} → 建議${actionZh(last.recommendedAction)}` +
      `（信任 ${Math.round(last.trustScore)} 越高越好／一起行動風險 ${Math.round(last.coordinationRisk)} 越高越危險／判斷把握 ${Math.round(last.confidence)}）`);
  }
  return { last, cards, tracker };
}

const friend = await scenario('1. 老帳號朋友加入', [
  { m: member('xiaoming', 1200, { global: '小明' }), atMs: 0 }
]);
console.log('預期放行，實際：', actionZh(friend.last.recommendedAction), check('老帳號朋友放行', friend.last.recommendedAction === 'allow') ? '✅ 符合' : '');

const friendNames = ['xiaoming', 'ah_jie', 'mei_ling', 'kenji.t', 'sara_w', 'david99', 'yuki_moon', 'tom_h'];
const friendAges = [1200, 800, 2000, 450, 1500, 900, 3000, 600];
const friendOffsets = [0, 40000, 150000, 210000, 330000, 390000, 480000, 540000];
const friends = await scenario('2. 一群老朋友同時加入（老帳號、名字各異、都有頭像）',
  friendNames.map((name, i) => ({
    m: member(name, friendAges[i], { global: `${name} 朋友` }),
    atMs: friendOffsets[i]
  })));
console.log('預期放行（最多先多驗證、絕不阻擋），實際最後一個：', actionZh(friends.last.recommendedAction), check('老朋友群不阻擋', ['allow','challenge'].includes(friends.last.recommendedAction)) ? '✅ 符合' : '');

const raid = await scenario('3. 極端 raid：8 個 1 天內新帳號、沒頭像、名字同模板、10 分鐘內湧入',
  Array.from({ length: 8 }, (_, i) => ({
    m: member(`freegift${1001 + i}`, 0.5, { avatar: null, global: null, pending: true, flags: 0 }),
    atMs: i * 60000
  })));
console.log('預期升到管理員親自看（純加入最高審核），實際最後一個：', actionZh(raid.last.recommendedAction), check('raid 升到審核', raid.last.recommendedAction === 'review') ? '✅ 符合' : '');

console.log('\n--- raid 最後一張建議卡長這樣（管理員在頻道看到的內容）---');
const embed = raid.cards[raid.cards.length - 1].embeds[0];
console.log(embed.title);
console.log(embed.description);
for (const f of embed.fields) console.log(`【${f.name}】${f.value}`);
console.log(`（${embed.footer.text}）`);
console.log(failures
  ? '\n❌ 加入情境假測試有不符合預期的結果（見上面 ⚠️）。'
  : '\n✅ 加入情境假測試跑完：三種情境都符合預期（全程假資料、沒連網路、只建議不執行）。');

// --- VERANTH Pass scenarios (optional registry, off by default) ---
// Same honesty rule as the real bot: a registered pass without fresh
// live proof never earns allow; coordinated same-owner passes restrict
// even when every pass is genuine.
const pubText = key =>
  key.export({ type: 'spki', format: 'der' }).toString('base64url');
let passSeq = 0;
function passEntry({ owner, tier = 2, withProof = true }) {
  const agent = createPassAgent();
  const agentId = String(200000000000000000n + BigInt(++passSeq));
  const pass = owner.issue({
    agentId,
    agentDisplayName: tier === 1 ? `小幫手${passSeq}` : '攻略小幫手',
    agentPublicKey: agent.publicKeyText,
    purpose: '公開回答攻略問題',
    tier,
    ownerRef: owner.ownerRefFor('111'),
    issuerType: tier === 1 ? 'self' : 'community-bound',
    permissionPack: tier >= 2 ? 'community-helper' : 'public-qa',
    communities: ['111'],
    issuedAt: BASE - 10 * 86400000,
    expiresAt: BASE + 20 * 86400000,
    appealRoute: 'community-admin'
  });
  return {
    agentId, ownerPublicKey: pubText(owner.publicKey), pass,
    ...(withProof ? {
      proof: agent.present(pass, createPassChallenge({
        communityId: '111', action: 'public-reply', now: BASE
      }))
    } : {}),
    // A clean record counts only with a date inside 30 days.
    cleanRecord: true,
    cleanRecordAt: new Date(BASE).toISOString()
  };
}
const passMember = (entry, username) => {
  const m = member(username, 900, { global: username });
  m.user.id = entry.agentId;
  m.user.bot = true;
  return m;
};
async function passScenario(title, entries, joins) {
  console.log(`\n--- ${title} ---`);
  const cards = [];
  const tracker = createJoinTracker({ locale: 'zh-TW',
    log: () => {},
    passRegistry: createBotPassRegistry({
      data: { version: 1, preset: 'general', entries },
      // These passes were registered ten days ago, so the new-pass
      // observation window (anchored at firstSeen, not the
      // owner-chosen issuedAt) has already passed.
      stateData: {
        version: 1, consumedNonces: [], recentJoins: [],
        // Observation bound to agent+owner+community+agent key, and
        // each proof answers a challenge the community issued and
        // recorded (pass-cli challenge --registry --agent-id).
        // A self-minted/pre-signed proof would restrict, not allow.
        firstSeen: entries.map(entry => ({
          agentId: entry.agentId,
          passId: entry.pass.payload.passId,
          ownerFingerprint: passOwnerFingerprint(entry.ownerPublicKey),
          firstSeenAtMs: BASE - 10 * 86400000,
          communityId: '111',
          agentPublicKey: entry.pass.payload.agentPublicKey
        })),
        issuedChallenges: entries.filter(e => e.proof).map(entry => ({
          nonce: entry.proof.nonce, communityId: '111',
          action: entry.proof.action, agentId: entry.agentId,
          issuedAtMs: Date.parse(entry.proof.challengeIssuedAt),
          expiresAtMs: Date.parse(entry.proof.challengeExpiresAt)
        }))
      }
    })
  });
  let last = null;
  for (const { m, atMs } of joins) {
    last = await tracker.handle(m, async card => { cards.push(card); }, BASE + atMs);
  }
  console.log(`  Pass 狀態 ${last.pass.status}，Pass 建議 ${last.pass.recommendation}，` +
    `最終建議${actionZh(last.recommendedAction)}`);
  const field = cards[cards.length - 1].embeds[0].fields
    .find(f => f.name.includes('VERANTH Pass'));
  if (field) console.log(`【${field.name}】\n${field.value}`);
  return { ...last, cards, tracker };
}

const goodEntry = passEntry({ owner: createPassOwner(), tier: 2 });
const good = await passScenario(
  '4. VERANTH Pass：第二級證 + 新鮮即時證明 + 行為紀錄乾淨',
  [goodEntry], [{ m: passMember(goodEntry, 'guide-helper'), atMs: 0 }]);
console.log('預期 Pass 建議放行，實際：', good.pass.recommendation,
  check('Pass 有效證明放行', good.pass.recommendation === 'allow') ? '✅ 符合' : '');

const claimEntry = passEntry({
  owner: createPassOwner(), tier: 2, withProof: false
});
const claim = await passScenario(
  '5. VERANTH Pass：只有登記與自稱、沒有即時證明（截圖沒用）',
  [claimEntry], [{ m: passMember(claimEntry, 'free-giveaway'), atMs: 0 }]);
console.log('預期先限制、絕不放行，實際：', claim.pass.recommendation,
  check('Pass 無證明先限制', claim.pass.recommendation === 'restrict') ? '✅ 符合' : '');

const farmOwner = createPassOwner();
const farmEntries = Array.from({ length: 20 }, () =>
  passEntry({ owner: farmOwner, tier: 1 }));
const farm = await passScenario(
  '6. VERANTH Pass：20 張同主人第一級真證一起加入',
  farmEntries,
  farmEntries.map((entry, i) => ({
    m: passMember(entry, `helper${i}`), atMs: i * 1000
  })));
console.log('預期先限制（證是真的，模式有問題），實際：', farm.pass.recommendation,
  check('Pass 協同真證先限制', farm.pass.recommendation === 'restrict') ? '✅ 符合' : '');
// 20 joins inside a minute cross the burst threshold: the tail is
// aggregated, so flush the summary card explicitly here.
await farm.tracker.flushBurst(async card => { farm.cards.push(card); }, BASE + 30000);
const farmSummary = farm.cards.find(c =>
  c.embeds[0].title.includes('爆量摘要'));
console.log('爆量摘要卡：', farmSummary ? farmSummary.embeds[0].title : '（沒有）',
  check('Pass 農場爆量有摘要卡', Boolean(farmSummary)) ? '✅ 符合' : '');

// --- Burst scenario: 30 joins in 30 seconds ---
const burst = await scenario('7. 加入爆量：30 個新帳號 30 秒內湧入',
  Array.from({ length: 30 }, (_, i) => ({
    m: member(`freegift${3001 + i}`, 0.5, { avatar: null, global: null, pending: true, flags: 0 }),
    atMs: i * 1000
  })));
await burst.tracker.flushBurst(async card => { burst.cards.push(card); }, BASE + 40000);
const summaries = burst.cards.filter(c =>
  c.embeds[0].title.includes('爆量摘要'));
console.log(`30 人共貼 ${burst.cards.length} 張卡（個別卡 + ${summaries.length} 張摘要），` +
  `完整評估 ${burst.tracker.stats().fullAssessments} 次。`);
check('爆量摘要存在', summaries.length >= 1);
check('爆量不洗版', burst.cards.length < 30);
check('爆量完整評估有上限', burst.tracker.stats().fullAssessments < 30);
if (summaries.length) {
  const embed = summaries[summaries.length - 1].embeds[0];
  console.log(embed.title);
  for (const f of embed.fields) console.log(`【${f.name}】${f.value}`);
}

console.log(failures
  ? `\n❌ Pass 假測試有 ${failures} 項不符合預期（見上面 ⚠️）。`
  : '\n✅ Pass 假測試跑完：證明成立才放行，沒證明先限制，協同真證也先限制。');
console.log('下一步：照 bot/SETUP.md 把真 bot 裝進你自己的私人伺服器測試；Pass 登記照 bot/SETUP.md「選配：VERANTH Pass 登記檔」。');
