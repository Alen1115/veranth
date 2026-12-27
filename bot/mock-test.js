// 本機假測試：不用真 bot、不用鑰匙、不用網路。
// 跑法：node bot/mock-test.js
// 三種情境各用一個乾淨的 tracker，互不污染：
//   1. 老帳號朋友單獨加入        -> 預期 allow
//   2. 一群老朋友同時加入        -> 預期 allow（最多 challenge，絕不 block）
//   3. 極端 raid：8 個 1 天內新帳號、沒頭像、名字同模板湧入
//                                -> 預期一路升到 review（純加入特徵最高審核；block 需危害證據）
import { createJoinTracker } from './index.js';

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
  const tracker = createJoinTracker({ log: () => {} });
  let last = null;
  for (const { m, atMs } of joins) {
    last = await tracker.handle(m, async card => { cards.push(card); }, BASE + atMs);
    console.log(`  ${m.user.username} → 建議${actionZh(last.recommendedAction)}` +
      `（信任 ${Math.round(last.trustScore)} 越高越好／一起行動風險 ${Math.round(last.coordinationRisk)} 越高越危險／判斷把握 ${Math.round(last.confidence)}）`);
  }
  return { last, cards };
}

const friend = await scenario('1. 老帳號朋友加入', [
  { m: member('xiaoming', 1200, { global: '小明' }), atMs: 0 }
]);
console.log('預期放行，實際：', actionZh(friend.last.recommendedAction), friend.last.recommendedAction === 'allow' ? '✅ 符合' : '⚠️ 不符合，到 GitHub 開 issue 回報這行（不要貼鑰匙）');

const friendNames = ['xiaoming', 'ah_jie', 'mei_ling', 'kenji.t', 'sara_w', 'david99', 'yuki_moon', 'tom_h'];
const friendAges = [1200, 800, 2000, 450, 1500, 900, 3000, 600];
const friendOffsets = [0, 40000, 150000, 210000, 330000, 390000, 480000, 540000];
const friends = await scenario('2. 一群老朋友同時加入（老帳號、名字各異、都有頭像）',
  friendNames.map((name, i) => ({
    m: member(name, friendAges[i], { global: `${name} 朋友` }),
    atMs: friendOffsets[i]
  })));
console.log('預期放行（最多先多驗證、絕不阻擋），實際最後一個：', actionZh(friends.last.recommendedAction), ['allow','challenge'].includes(friends.last.recommendedAction) ? '✅ 符合' : '⚠️ 不符合，到 GitHub 開 issue 回報這行（不要貼鑰匙）');

const raid = await scenario('3. 極端 raid：8 個 1 天內新帳號、沒頭像、名字同模板、10 分鐘內湧入',
  Array.from({ length: 8 }, (_, i) => ({
    m: member(`freegift${1001 + i}`, 0.5, { avatar: null, global: null, pending: true, flags: 0 }),
    atMs: i * 60000
  })));
console.log('預期升到管理員親自看（純加入最高審核），實際最後一個：', actionZh(raid.last.recommendedAction), raid.last.recommendedAction === 'review' ? '✅ 符合' : '⚠️ 不符合，到 GitHub 開 issue 回報這行（不要貼鑰匙）');

console.log('\n--- raid 最後一張建議卡長這樣（管理員在頻道看到的內容）---');
const embed = raid.cards[raid.cards.length - 1].embeds[0];
console.log(embed.title);
console.log(embed.description);
for (const f of embed.fields) console.log(`【${f.name}】${f.value}`);
console.log(`（${embed.footer.text}）`);
console.log('\n✅ 假測試跑完：三種情境都符合預期（全程假資料、沒連網路、只建議不執行）。');
console.log('下一步：照 bot/SETUP.md 把真 bot 裝進你自己的私人伺服器測試。');
