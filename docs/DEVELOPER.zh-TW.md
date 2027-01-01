# VERANTH 開發者接入

> 由 Muse 撰寫（Built with Muse）。

> [文件總覽](INDEX.zh-TW.md) · [README（繁中）](../README.zh-TW.md) · [快速開始](QUICKSTART.zh-TW.md)

> 開源專案（Apache-2.0，v0.14.1）：已發布到 npm（`npm install veranth`）、沒有託管 API、合成資料校準。
> 目標是證明「外部開發者 10 分鐘能在本機接上並得到可解釋分數」，
> 不是宣稱可直接上線。先用 **shadow mode（只建議模式：只記錄建議、不執行處置）**，不要一開始就封人。
>
> **誠實限制**：合成指標不代表真實準確率（96.6% 是問題帳號佔**有標籤帳號** 52% 時的
> 合成數字；真實比例 1% 時換算約 21.0%，每 1000 名正常新成員約 19 人被
> 軟挑戰）。農場把五個協同訊號壓到約 0.38 以下仍會放行；約 0.45 時
> 拆成 3 人以下小格仍放行、4 人以上小格全挑戰（老帳號、已驗證、行為
> 多樣的量測條件；其他組合不同）——仍可能漏放（知規則底線）。接入順序：shadow 記錄 → `recordFeedback` 比對
> 管理員決定 → 看誤標分片（哪些正常人被誤標）→ 才談 enforce（真的執行處置）。

## 0. 前置條件

- Node.js 20 以上（只用內建模組，零外部依賴，不需 `npm install`）
  - Windows：到 nodejs.org 下載 LTS 安裝程式，一路下一步；裝完開 PowerShell 輸入 `node --version` 確認。
  - clone 下來後在資料夾空白處按右鍵「在終端機中開啟」（或 PowerShell `cd` 到該資料夾）再跑下面指令。
- 本專案，從 GitHub clone（不用下載 zip）：

```bash
git clone https://github.com/Alen1115/veranth.git
cd veranth
```

## 1. 跑測試與範例（2 分鐘）

```bash
npm test
npm run examples
```

五個範例分別示範網站註冊、Discord 加入（mock＝假資料示範，無 token＝不用鑰匙）、
Agent 授權憑證（簽發／驗證／撤銷／越界）、訊號管線（事件 CSV/JSON 轉訊號）、
VERANTH Pass（三個 AI 進社群；`npm run example:pass`）。
整合者注意：bot 流程裡 Pass 只給 Discord **bot 帳號**（一般
帳號不走 Pass；尚未在真 Discord 端到端驗證）；身分證明綁定
確切的 AI 名字與權限包（簽的時候 `agentDisplayName` +
`permissionPack` 必填，不能移植到更大的包或改名）；挑戰由
社群發出、隨機碼新鮮隨機（不能自選），驗證方必須把
`issuedNonces` 傳成完整挑戰紀錄（`{nonce, communityId, action,
agentId, issuedAt, expiresAt}`——只給 nonce 的 Set 會以
`pass-issued-challenge-unbound` 失敗關閉），拒絕自己鑄的／預先
簽好的證明；名字任何位置
命中官方名詞表（英文、繁／簡中文、部分日文詞，範圍見
PASS_SPEC.zh-TW.md）、未證明永不放行，沒命中也不保證沒冒充。
完整說明：
[VERANTH_PASS.zh-TW.md](VERANTH_PASS.zh-TW.md)。

## 2. 最小接入（3 分鐘）

把下面這段存成專案根目錄的 `.mjs` 檔再跑（`./src/index.js` 相對專案根目錄）：

在自己的專案用 npm 套裝的話，先 `npm install veranth`，再把 import
那行換成 `from "veranth"` 就好——範例其餘部分完全相同。老實說，
npm 套件**只有 SDK（沒有 bot、沒有範例、沒有示範頁）**；要那些
請下載整個倉庫。

```js
import { createVeranthClient, explain } from './src/index.js'; // npm 版：from "veranth"

const veranth = createVeranthClient({
  policy: 'balanced',   // conservative | balanced | high-recall
  mode: 'shadow',       // 先 shadow：只記錄建議，不執行處置
  failMode: 'closed',   // 註冊／獎勵流程建議 closed：失敗送審核（永不自動阻擋）；open 僅限低風險流程
  locale: 'zh-TW'       // 理由行語言：'en'（預設英文）| 'zh-TW'（繁體中文）
});

const assessment = veranth.assessAccountSafe({
  id: 'user-123',
  platform: 'web',
  declaredType: 'human',
  signals: {
    accountAgeDays: 0,
    activeDays: 1,
    cadenceRegularity: 0.3,      // 0–1，越高越像機器節奏
    contentSimilarity: 0.15,     // 0–1，與其他帳號內容相似度
    sharedHashClusterSize: 1,    // 共用裝置/IP 雜湊群集大小（雜湊後）
    networkClustering: 0.2,      // 0–1，關係網絡聚集
    verificationLevel: 'email',  // none|email|phone|oauth|community
    behaviorEntropy: 0.75,       // 0–1，行為多樣性
    syncScore: 0.1,              // 0–1，同步活動
    reportsUpheld: 0,
    dataCompleteness: 0.55,      // 缺資料只降信心，不證明有罪
    dataFreshness: 0.95
  }
});

console.log(assessment.recommendedAction); // allow 放行 | challenge 先多驗證 | review 管理員親自看 | block 阻擋建議
console.log(assessment.effectiveAction);   // shadow mode 永遠 allow
console.log(explain(assessment).join('\n')); // 用 client 的 locale
// 單次覆寫：explain(assessment, { locale: 'en' })
```

**語言設定：**理由行預設英文（`createVeranthClient({ locale: 'en' })`
或不填）；填 `locale: 'zh-TW'` 就是繁體中文，也可以單次覆寫
`explain(assessment, { locale: 'zh-TW' })`。代碼兩種語言都是英文。

## 3. 批次與群集（raid／抽獎農場）

單帳號看不出協同；一批一起評才看得到群集與批次審核佇列：

```js
const batch = veranth.assessBatch(accounts); // accounts: AccountInput[]
console.log(batch.summary);      // allow/challenge/review/block 計數
console.log(batch.clusters);     // 群集、證據、clusterRisk
console.log(batch.reviewQueue);  // 管理員看「單位」，不逐帳號看
```

群集證據來自共用群組 id（先雜湊，不要傳原始 IP／裝置 id）：

```js
import { hashIdentifier } from './src/index.js';
// salt（保護雜湊的秘密字串）是每個租戶的秘密，放 secret manager（保管秘密的工具），不要寫死在程式碼
const hashGroup = hashIdentifier(rawIp, { salt: process.env.VERANTH_HASH_SALT, purpose: 'ip' }); // HMAC-SHA256，purpose 讓 ip／裝置／email 雜湊互不相等
```


兩個批次語意要弄對：

- **join-only 上限**：`reportsUpheld`、`scopeViolationScore`、
  `behaviorChangeScore`、`beneficiaryConcentration`、
  `sharedHashClusterSize` 一個都沒填時，證據只有加入當下特徵，
  建議最高到管理員親自看。只要填了其中任一欄——**包含量到的 0**——
  就算「量過加入之後的證據」，可能解鎖阻擋。沒量到的欄位絕對不要
  填預設 0；省略它。
- **`assessBatchSafe` 記憶體**：分塊（每塊 1,000、總上限 100,000）
  只限制每塊群集計算，不限制記憶體——輸入、驗證後帳號、全部評估
  結果同時留在記憶體。大量匯入請自己切分、分段串流輸出。

## 4. 事件轉訊號（原型）

平台已有事件流時，可先用原型聚合器把單帳號事件轉成訊號；
跨帳號訊號（共用雜湊群集大小、網絡聚集、長窗協同）仍由平台計算。

```js
import { aggregateEvents } from './src/index.js';

const { signals, groups } = aggregateEvents([
  { type: 'account.created', accountId: 'user-123',
    timestamp: '2026-12-01T00:00:00Z',
    metadata: { verificationLevel: 'email', hashedNetworkId: hashGroup } },
  { type: 'content.posted', accountId: 'user-123',
    timestamp: '2026-12-20T00:00:00Z',
    metadata: { templateId: 'promo-a', targetId: 'reward:x' } }
]);
const assessment = veranth.assessAccountSafe({ id: 'user-123', signals, groups });
```

事件類型：`account.created`、`community.joined`、`content.posted`、
`invite.sent`、`reward.claimed`、`report.filed`、`appeal.submitted`、`agent.action`。

只有事件匯出、還沒有訊號時，用訊號管線原型（未經真實資料驗證）：
`parseEventsCsv`／`parseEventsJson` 解析匯出 → `eventsToAccounts`
逐帳號聚合（量不到的訊號省略並列在 `report[].missingSignals`，
只降信心、不證明清白）→ `assessBatchSafe` 批次評分。直接跑
`npm run example:signals`，或換自己的檔案：
`node examples/signal-pipeline/index.js my.csv`。CSV 必填
`type,accountId,timestamp`，識別碼先雜湊、不准匯出原始 IP／email；
欄位不對會報錯停下，不會硬算。掃描當下有硬上限：文字 32 MiB、
50,000 列、1,000 帳號、每欄 4,096 字元、每列欄位數不超過已知
欄位（`too_large`）；更大的匯出先切窗。預期輸出與錯誤情境見
`../examples/README.zh-TW.md` 範例 4。


單帳號上限：`aggregateEvents` 一次最多吃一個帳號 10,000 筆事件
（`VERANTH_LIMITS.maxEventsPerAggregate`）；歷史很長先切時間窗
（例如最近 30–90 天）再聚合。

## 5. Agent 授權

合法 AI agent 不該被當農場；宣稱不算數，每個動作都要驗身分、簽章、範圍、到期、撤銷：

```js
import { createAgentIssuer, agentFromVerification } from './src/index.js';

const issuer = createAgentIssuer(); // 原型：金鑰在記憶體，無註冊/輪替/HSM（專用金鑰保管硬體）
const credential = issuer.issue({
  principalId: 'principal-alice', agentId: 'agent-1',
  scopes: ['reply', 'schedule'],
  expiresAt: new Date(Date.now() + 180 * 86400000).toISOString()
});
// expectedAgentId 必填：你的伺服器預期這個帳號是誰，就填誰。
// 絕不能從憑證本身抄，否則別人憑證冒用也看不出來。缺失是 invalid
// （agent-expected-id-required），不符是 invalid（agent-id-mismatch）；
// 舊呼叫沒帶它現在會 fail closed（不放行）。
// revocations 也必填（Muse 撰寫）：傳目前名單，沒撤銷就傳 []。
// 省略是 invalid（agent-revocations-missing），絕不靜默當成沒人被撤銷。
const verification = issuer.verify(credential, {
  scope: 'reply', expectedAgentId: 'agent-1', revocations: [] });
// verification.status: verified | declared | expired | revoked | out-of-scope | invalid | none
const assessment = veranth.assessAccount({
  id: 'agent-1', declaredType: 'agent', signals,
  agent: agentFromVerification(verification), // 傳物件本身，不要複製
  requestedScope: 'reply' // 這次要做的動作；引擎自己判斷有沒有越界
});
```

讓綁定有意義的規則：

- 一次驗證只保護**一個範圍、5 分鐘**（`AGENT_VERIFICATION_TTL_MS`）。
  每個動作前重新驗證；快取結果拿去做別的範圍
  （`agent-scope-mismatch`）或超過 5 分鐘（`agent-verification-stale`）
  都會降為 `declared`。
- 引擎會自己用 `requestedScope` 判越界，不需要接入者手動把
  `scopeViolationScore` 拉高。
- 每次 verify 都傳最新 `revocations` 名單。同一程序內一旦發現撤銷，
  先前快取的同憑證結果立刻失去保護；跨程序靠 5 分鐘新鮮度上限。

完整範例：`node examples/agent-authorization/index.js`。

## 6. 從 shadow 到 enforce

1. **Shadow（預設）**：記錄 `recommendedAction` 與理由，和管理員實際決定比對。
2. 看誤判分片：共用網路真人、AI 輔助真人、新用戶是否被大量挑戰。
3. 調政策預設：`conservative` 少誤傷、`high-recall` 攻擊期間多審核。
4. 確認申訴與人工改判流程存在後，才切 `mode: 'enforce'`，
   且先只執行 challenge/review，block 留給多證據高信心案例。

## 7. 常見錯誤

- 傳原始 IP／email／裝置 id → 先 `hashIdentifier`，只傳群組 id。
- 把 Risk Score 講成「幾 % 是假帳號」→ 它是排序分數，不是機率。
- 一開始就 enforce + block → 先 shadow，保留申訴管道。
- 只評單帳號抓農場 → 用 `assessBatch` 看群集與批次佇列。
- 讓 agent 自行宣稱授權 → 驗簽章與範圍，宣稱不給保護。
- verify 不帶 `expectedAgentId`、或從憑證抄它 → 必須來自伺服器對帳號的預期，否則別人的憑證可以冒用。
- 把驗證結果跨動作／跨時間快取 → 它只綁一個範圍 5 分鐘；每個動作重新驗證並填 `requestedScope`。
- 把用戶端送來的 JSON 直接餵進評估 → signals 與 agent 狀態只能由你的後端計算／驗證後填。
- 用 `innerHTML` 顯示 `explain()`／理由文字 → 一律 `textContent`，避免 XSS（把用戶輸入當程式碼執行）。
- 註冊／領獎流程用 `failMode: 'open'` → 壞資料會被放行；改 `'closed'` 送審核。
- `hashIdentifier` 報 salt 太弱 → salt 要 16 字元以上且字元多樣
  （建議 32+ 隨機字元放 secret manager）；全是同一個字元會被拒。
- `assessBatch` 報超過 1000 → 拆批，或用 `assessBatchSafe` 分塊
  （但跨塊群集看不到，raid 批次盡量同一批）。
- 批次裡有重複 id／壞資料整批失敗 → `assessBatch` 是全有全無；
  想要壞的單獨 fallback（備援處置：壞資料送審核、不亂封）、用 `assessBatchSafe` 並看 `errors[]`。
- 看到建議 block 但實際 allow 以為壞掉 → 那是 shadow mode；
  先用 `recordFeedback` 比對管理員決定，不要急著切 enforce。

- 把 `agentFromVerification()` 物件掛到別的帳號、接受用戶端送來的、或快取它 → 它是 bearer 物件：保護跟著物件走。只能在伺服器端綁你驗證過的那個帳號／agent、單一範圍、5 分鐘。
- 匯出 CSV 沒跳脫 → 顯示名稱／理由文字可能以 `=`、`+`、`-`、`@` 開頭（試算表公式注入），或含逗號／引號／換行。格子要加引號，公式開頭文字前面加單引號。

更多：`API.zh-TW.md`、`PRIVACY_SECURITY.zh-TW.md`、`../schemas/`。
