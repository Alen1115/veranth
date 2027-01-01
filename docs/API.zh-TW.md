# VERANTH API 參考（v0.14.1）

> 由 Muse 撰寫（Built with Muse）。

> [文件總覽](INDEX.zh-TW.md) · [README（繁中）](../README.zh-TW.md) · [快速開始](QUICKSTART.zh-TW.md)

已開源（Apache-2.0），已發布到 npm（`npm install veranth`），無託管 API（沒有雲端服務可呼叫）。
以下為本機 SDK（接進自己程式的工具包）介面。這是 **pre-1.0（1.0 之前）**
介面：名稱與欄位在次版本之間仍可能變動；不相容變更會記在
`../CHANGELOG.zh-TW.md`。型別定義見 `../src/index.d.ts`，
JSON Schema 見 `../schemas/`。

> **信任邊界警告（必讀）**：`signals` 與 agent 授權狀態（`proofLevel`、`authorizationStatus`、
> scopes＝授權範圍、revoked＝已撤銷等）**只能由平台後端計算／驗證後填寫，永遠不要接受用戶端或帳號本人送來的值**。
> 把註冊者 POST 的 JSON 直接餵進評估，等於讓對方自己宣稱「已授權」或自己填低風險訊號。
> Agent 保護只來自後端驗證函式（簽章、範圍、到期、撤銷）的結果；宣稱不算數。
> 完整度等訊號同理：由後端依實際欄位計算，不要相信自報值。

## 公開匯出清單（完整）

`import ... from "veranth"`（或倉庫內的 `./src/index.js`）露出的全部
東西。不在這張表裡的就不是公開 API；每項細節見最後一欄指的章節。

| 匯出 | 用途 | 詳細章節 |
|---|---|---|
| `createVeranthClient` | 建立 SDK client（policy／mode／failMode／locale） | createVeranthClient |
| `explain` | 把評估結果轉成白話理由行（`explain(assessment, {locale})`） | explain |
| `hashIdentifier` | 把識別碼 HMAC 雜湊成群組 id | hashIdentifier |
| `validateAccount` | 驗證／正規化單一帳號輸入 | 驗證函式 |
| `validateAccountSignals` | 驗證 signals 物件 | 驗證函式 |
| `validateEvent` | 驗證單一事件（metadata 白名單／剝除） | 驗證函式 |
| `aggregateEvents` | 把單一帳號事件聚合成訊號／群組 | aggregateEvents |
| `parseEventsCsv` | 解析事件 CSV 匯出（有上限） | 事件匯出轉帳號 |
| `parseEventsJson` | 解析事件 JSON 匯出（有上限） | 事件匯出轉帳號 |
| `eventsToAccounts` | 把解析後事件轉成可評估帳號 | 事件匯出轉帳號 |
| `validateFeedbackRecord` | 驗證單筆人工回饋紀錄 | 人工回饋 |
| `applyAppealOutcome` | 依申訴結果調整評估處置 | 人工回饋 |
| `summarizeFeedback` | 由回饋紀錄算觀察到的精確率／召回 | 人工回饋 |
| `feedbackToEvents` | 把已決申訴轉成可餵 aggregateEvents 的事件 | 人工回饋 |
| `createFeedbackStore` | client 用的記憶體回饋儲存 | 人工回饋 |
| `createAgentIssuer` | 記憶體 Ed25519 Agent 憑證發行者 | Agent 授權 |
| `issueAgentCredential` | 簽發 Agent 授權憑證 | Agent 授權 |
| `verifyAgentAuthorization` | 驗證憑證（單一範圍＋預期 agent） | Agent 授權 |
| `agentFromVerification` | 把驗證結果轉成 account.agent 形狀 | Agent 授權 |
| `createPassOwner` | 主人鑰匙助手；owner.issue／revoke／renew | VERANTH Pass |
| `createPassAgent` | AI 鑰匙助手；agent.present（證，挑戰） | VERANTH Pass |
| `createPassAttester` | 第三級身分證明者鑰匙助手 | VERANTH Pass |
| `issuePass` | 簽發通行證（owner.issue 的獨立函式版） | VERANTH Pass |
| `renewPass` | 續期通行證（必填撤銷清單） | VERANTH Pass |
| `revokePass` | 建立通行證撤銷紀錄 | VERANTH Pass |
| `createPassChallenge` | 發出新的 5 分鐘社群挑戰 | VERANTH Pass |
| `presentPass` | 簽即時證明回答挑戰 | VERANTH Pass |
| `verifyPassPresentation` | 驗證證＋證明，失敗一律關閉 | VERANTH Pass |
| `recommendPassAction` | 把驗證＋行為合成處置建議 | VERANTH Pass |
| `evaluatePassPreset` | 用社群模式檢查通行證 | VERANTH Pass |
| `derivePairwiseOwnerRef` | 由主人公鑰算該社群專用主人參照 | VERANTH Pass |
| `ownerKeyFingerprint` | 主人公鑰的穩定 sha256 分組鍵（同一把鑰匙到處同指紋；社群用它分組同主人證，不用 ownerRef） | VERANTH Pass |
| `signIdentityAttestation` | 簽第三級身分證明（綁確切名字＋權限包） | VERANTH Pass |
| `createIdentityAttestation` | 建立身分證明物件 | VERANTH Pass |
| `verifyIdentityAttestation` | 驗證身分證明簽章／有效窗 | VERANTH Pass |
| `formatPassAdminCard` | 由驗證結果產生只講事實的管理員卡片文字 | VERANTH Pass |
| `formatPassMemberLabel` | 由驗證結果產生成員標籤文字 | VERANTH Pass |
| `VeranthValidationError` | 驗證錯誤類別（用 error.code 判斷） | 錯誤與版本 |
| `VERANTH_VERSION` | 套裝版本字串 | 錯誤與版本 |
| `VERANTH_API_VERSION` | API 合約版本字串 | 錯誤與版本 |
| `VERANTH_ERROR_CODES` | 穩定錯誤碼凍結清單 | 錯誤與版本 |
| `VERANTH_REASON_CODES` | 評估理由代碼凍結清單 | 理由代碼 |
| `AGENT_REASON_CODES` | Agent 驗證理由代碼凍結清單 | 理由代碼 |
| `PASS_REASON_CODES` | Pass 驗證理由代碼凍結清單 | 理由代碼 |
| `VERANTH_LIMITS` | SDK 強制執行的輸入硬上限 | client.assessBatch |
| `POLICY_NAMES` | 政策預設名稱 | createVeranthClient |
| `THRESHOLD_KEYS` | 門檻欄位名稱 | createVeranthClient |
| `ACTION_LABEL` | 每個處置的白話標籤（繁體中文） | 處置與顯示提醒 |
| `ACTION_LABEL_EN` | 每個處置的白話標籤（英文） | 處置與顯示提醒 |
| `VERANTH_LOCALES` | 支援的語言代碼（`en`、`zh-TW`） | explain |
| `SIGNAL_FIELDS` | 全部訊號欄位名稱 | client.assessAccount |
| `UNIT_FIELDS` | 0–1 比例訊號欄位 | client.assessAccount |
| `COUNT_FIELDS` | 計數／天數訊號欄位 | client.assessAccount |
| `EVENT_TYPES` | 接受的事件類型名稱 | 驗證函式 |
| `FEEDBACK_SOURCES` | 回饋來源列舉值 | 人工回饋 |
| `HUMAN_LABELS` | 人工標籤列舉值 | 人工回饋 |
| `APPEAL_OUTCOMES` | 申訴結果列舉值 | 人工回饋 |
| `AGENT_VERIFICATION_TTL_MS` | Agent 驗證新鮮度窗（5 分鐘） | Agent 授權 |
| `PERMISSION_PACKS` | Pass 權限包定義 | VERANTH Pass |
| `COMMUNITY_PRESETS` | 社群模式定義（open／general／strict） | VERANTH Pass |
| `PASS_TYPE` | Pass 類型識別字串 | VERANTH Pass |
| `PASS_VERSION` | Pass 格式版本 | VERANTH Pass |
| `PASS_DEFAULT_TTL_DAYS` | Pass 預設有效天數（30） | VERANTH Pass |
| `PASS_MAX_TTL_DAYS` | Pass 最長有效天數（90） | VERANTH Pass |
| `PASS_CHALLENGE_TTL_MS` | 挑戰／證明新鮮度窗（5 分鐘） | VERANTH Pass |
| `PASS_NEW_OBSERVATION_DAYS` | 新證觀察期天數（7） | VERANTH Pass |
| `PASS_ATTESTATION_MAX_TTL_DAYS` | 身分證明最長有效天數（90） | VERANTH Pass |
| `PASS_ATTESTATION_FIELDS` | 身分證明簽章涵蓋的欄位 | VERANTH Pass |
| `isOfficialImpersonationName` | 名字是否命中官方名詞表 | VERANTH Pass |
| `isPassId` | 值是否為合法 pass id | VERANTH Pass |
| `normalizePassId` | 把 pass id 做 NFC 正規化供撤銷比對 | VERANTH Pass |

## createVeranthClient(options)

完整片段，`npm install veranth` 後可逐字跑（若是 clone 本倉庫，
改從 `"./src/index.js"` import，相對路徑依你的腳本位置調整）：

```js
import { createVeranthClient } from "veranth";

const veranth = createVeranthClient({
  policy: 'balanced',  // 'conservative' | 'balanced' | 'high-recall'
  mode: 'shadow',      // 'shadow'（預設，只記錄）| 'enforce'（執行建議）
  failMode: 'closed',  // 註冊／獎勵／權限提升建議 'closed'（失敗送審核，永不自動阻擋）；'open' 僅限低風險、可用性優先流程
  locale: 'zh-TW'      // 理由行語言：'en'（預設英文）| 'zh-TW'（繁體中文）
})
```

政策預設（沿用 v0.3 dashboard 門檻）：

| 預設 | 取向 | 合成基準參考 |
|---|---|---|
| conservative | 少誤傷、人力有限 | Precision（被標記者真的有問題的比例）97.2%、Recall（真問題被抓到的比例）99.4%、Batch（批次審核單位比例）13.9% |
| balanced | 預設，批次審核 + 高危害優先 | Precision 96.6%、Recall 100.0%、Batch 14.2% |
| high-recall | 攻擊期間，多挑戰多審核 | Precision 95.6%、Recall 100.0%、FPR 5.1%、Batch 15.6% |

> ⚠️ **上面的 96.6% 要誠實讀**：它是**合成數字**，量測時問題帳號佔
> **有標籤帳號**的 52%（共 360、有標籤 330、模稜 30 不進精確率／
> 召回、全部被標記為挑戰）——**不代表真實準確率**。真實比例 1% 時
> 同一組數字換算精確率約 **21.0%**，每 1000 名正常新成員約 19 人
> 被挑戰。引用 96.6% 必須同時講這個比例；完整換算見
> `../BENCHMARK.zh-TW.md`。

## client.assessAccount(input) → Assessment

驗證失敗丟 `VeranthValidationError`（含 `errors: [{path, message, code}]`，`error.code === 'VERANTH_VALIDATION_FAILED'`；用 `code` 判斷，不要看訊息文字）。

輸入 `AccountInput`：

| 欄位 | 說明 |
|---|---|
| `id` | 必填，平台內部帳號 id |
| `displayName` / `platform` / `declaredType` | 選填；declaredType 只是宣稱 |
| `signals` | 見下方訊號表；缺欄位只降信心 |
| `agent` | `{principalId, agentId, scopes, proofLevel, expiresInDays/expiresAt, revoked}`；請直接傳 `agentFromVerification()` 回傳的物件本身 |
| `requestedScope` | 這次評估的動作範圍（例如 `reply`）；引擎會自己對照憑證判斷。只有評估的正是剛驗證的那個動作時才可省略 |
| `hashGroup` / `contentGroup` / `syncGroup` / `goalGroup` / `longWindowGroup` | 群集證據群組 id（先雜湊）；也可用 `groups: {hash, content, sync, goal, longWindow}` |

訊號（0–1 除非註明）：`accountAgeDays`（天）、`activeDays`（天）、
`cadenceRegularity`、`contentSimilarity`、`sharedHashClusterSize`（個數）、
`networkClustering`、`verificationLevel`（none|email|phone|oauth|community）、
`behaviorEntropy`、`syncScore`、`reportsUpheld`（次）、`appealsApproved`（次）、
`appealsRejected`（次）、`dataCompleteness`、`dataFreshness`、
`behaviorChangeScore`、`scopeViolationScore`、`signalConflictScore`、
`goalCoordinationScore`、`longWindowCoordination`、`beneficiaryConcentration`、
`templateFamilyScore`、`lifecycleSyncScore`。

輸出 `Assessment` 主要欄位：

| 欄位 | 說明 |
|---|---|
| `trustScore` / `riskScore` | 0–100 排序分數，不是機率 |
| `automationRisk` / `coordinationRisk` / `identityAssurance` | 子分數 0–100 |
| `takeoverRisk` / `scopeViolationRisk` / `cumulativeEvidence` / `clusterRisk` | v0.3 擴充子分數 |
| `confidence` | 資料支持判斷的程度，含證據獨立性（見下）；低信心永不 block |
| `strongEvidence` | 分數 >= 0.55 的獨立證據家族數（不是理由行數）；block 門檻需 >= 3 |
| `agentAuthorization` | none / declared / verified / expired / revoked / out-of-scope |
| `recommendedAction` | allow / challenge / review / block |
| `effectiveAction` | shadow mode 永遠 allow；enforce 等於建議 |
| `reviewPriority` | 審核佇列排序 0–100 |
| `clusterId` | 所屬候選群集或 null |
| `reasons[]` | `{code, direction, strength, text}`，每個處置必有理由 |

安全不變量：低信心不 block、單一訊號不 block、共用網路本身不 block、
授權範圍內 agent **不因自動化被重罰——這不是保證放行**：協同、濫用、越界或行為突變證據仍可把已驗證 agent 送 challenge/review/block（`agent-verified-but-abused`）；越界失去保護；模稜兩可進 challenge/review。
未證明／過期／撤銷 agent 執行自動化動作時至少 challenge（SDK 政策守衛）。

**證據家族（去重）**：相關訊號分家族——automation（節奏／熵）、timing
（同步／長窗／生命週期）、content（相似／模板）、goal（協同／受益者）、
network（群集／共用雜湊）、harm（檢舉／越界）、change（行為突變）；
identity（帳齡／活躍天數／驗證）屬信任側。同一家族第二訊號只加剩餘
headroom 的 30%、第三訊號 12%，堆疊相關加入特徵造不出強度。
`strongEvidence` 數 >= 0.55 的獨立家族；`confidence` 再乘證據獨立性：
量測家族太少或強家族只有 1–2 個時，信心封在 block 等級以下；只有
強家族 >= 3 且量測家族 >= 7 才到得了。純加入證據仍封頂 review——
去重讓上限更難靠堆疊突破，不會更容易。bot 側批次 factor／複評／
回饋／活動行為見 `../bot/SETUP.zh-TW.md`；那是 bot 內部，不是 npm
公開 export。由 Muse 撰寫。


**join-only（只有加入特徵）語意**：若加入之後的證據軸一個都沒量到——
`reportsUpheld`、`scopeViolationScore`、`behaviorChangeScore`、
`beneficiaryConcentration`、`sharedHashClusterSize` 全部缺席——證據就
只有加入當下特徵，建議最高到管理員親自看（`join-only-evidence-cap`），
再像 raid 也不直接阻擋。欄位「有值」代表「你的平台真的量了這一軸」：
只要填了其中任一欄，**包含量到的 0**，就不再是 join-only。所以沒量到
的欄位絕對不要填預設值（預設 0 也算量到，可能因此解鎖阻擋）；
沒量到就省略該欄位。

## client.assessAccountSafe(input) → Assessment

同上，但不丟例外：失敗時依 `failMode`（出錯時的預設做法）回傳 fallback（備援）assessment
（open → allow；closed → review），並附 `error` 與 `assessment-failed` 理由。

## client.assessBatch(inputs) / assessCluster(inputs)

回傳 `{ assessments, clusters, reviewQueue, summary, config }`。
`clusters[]` 含成員、證據、`clusterRisk`、良性／可疑占比與處置計數；
`reviewQueue[]` 是批次審核單位（同群集只計一單位），依 `reviewPriority` 排序。
重複帳號 id 或任一輸入無效時丟 `VeranthValidationError`。
單批上限 1000 個帳號（`VERANTH_LIMITS.maxBatchSize`）；超過請拆批，
或用下面的 `assessBatchSafe`（注意：分塊後看不到跨塊群集）。

## client.assessBatchSafe(inputs)

不因單筆問題丟例外：無效／重複的帳號拿到 fallback assessment 並進
`errors[]`，有效帳號一起評（內部分塊、每塊 1000，總量上限 20000）。
訊號管線範例（`examples/signal-pipeline/`）用的就是它。
代價：分塊邊界兩側的群集看不到，raid 批次請盡量同一批送。


記憶體代價：分塊只限制每一塊的群集計算，**不**限制總記憶體。整個輸入
陣列、每筆驗證後帳號、每筆評估結果都同時留在記憶體裡，所以一次餵
20,000 個帳號就需要約 20,000 筆帳號＋評估結果的記憶體。大量匯入時
請自己切分輸入、分段處理／串流輸出，不要靠一次巨大的
`assessBatchSafe` 呼叫。

## 驗證函式

- `validateAccountSignals(signalsOrAccount)` → `{ok, errors, value}`
- `validateAccount(input)` → 正規化帳號或錯誤清單。只讀已知的
  account／signal／agent／group 欄位；未知欄位一律不讀、不存、
  不回顯，不管物件帶了多少個——為了警告拼字錯誤而列舉全部欄位
  每次都要 O(欄位數) 成本，百萬鍵物件會變成 CPU 放大器。代價是
  欄位名拼錯會靜默丟掉該欄位（訊號／agent 主張只會降低完整度／
  信任，不會提高）；請對照 schema／SDK 型別檢查欄位名。
  私鑰形狀的頂層欄位名（`privateKey`、`seedPhrase`、`mnemonic`
  等）仍會大聲報錯。字串欄位拒絕控制、bidi、格式與 tag 字元
  （含 U+2066–U+2069 isolate、U+061C、U+180E、U+00AD、U+034F、
  U+E0000–U+E007F tag）與孤立代理字元。正常 emoji 可通過，包括
  緊跟在可見字元後的呈現選擇符（U+FE0E／U+FE0F）、以及嚴格在
  emoji 序列內的 ZWJ（家庭／職業／旗幟 emoji）；獨立的選擇符或
  把字母拆開的 ZWJ 會被拒絕。JSON schema 鏡像同一組字元，只有一
  處更嚴：schema 拒絕 runtime 顯示名稱檢查接受的 ZWJ emoji 序列，
  所以 schema 通過 ⇒ runtime 通過，反過來不保證。id 或顯示名稱
  經 confusable 折疊後只是「看起來像」保留角色字（西里爾-аdmin、
  ADMIN、adm1n）仍是不同且合法的 id，但會拿到驗證 **warning**
  ——在意冒充就自己比對名冊的 confusable skeleton；有限的折疊表
  是警告輔助，不是證明。錯誤 path／message 裡的 CR/LF 等不安全
  字元會被換掉，惡意欄位名不能偽造 log 行。
- `validateEvent(event)` → 事件類型／accountId／timestamp 檢查。
  只讀已知事件／metadata 欄位；未知欄位一律不讀、不存、不回顯，
  不管物件帶了多少個——跟上面 `validateAccount` 同一個列舉
  DoS 上限。代價是欄位名拼錯會靜默丟掉該欄位／metadata（證據
  變少、完整度降低）；請對照 schema／SDK 型別檢查欄位名，或在
  你的邊界跑 `schemas/event.schema.json` 做嚴格拼字拒絕。
  事件或 metadata 頂層的私鑰形狀欄位名（`privateKey`、
  `seedPhrase` 等）仍會大聲報錯。已知欄位型別錯誤仍是錯誤。

事件類型：`account.created`、`community.joined`、`content.posted`、
`invite.sent`、`reward.claimed`、`report.filed`、`appeal.submitted`、`agent.action`。

## aggregateEvents(events, {now})

把單一帳號事件聚合為原型訊號與群組 id。不是 feature store（特徵資料庫）；
跨帳號訊號（共用雜湊群集大小、網絡聚集、同步）仍由平台計算。
metadata 只放已最小化／已雜湊的值（`hashedNetworkId`、`templateId`、
`targetId`、`verificationLevel`、`inScope`、`reportUpheld`、`appealApproved` 等）。


單帳號事件上限：一次 `aggregateEvents` 最多接受 10,000 筆事件
（`VERANTH_LIMITS.maxEventsPerAggregate`），且全部事件必須同一個
`accountId`。歷史很長時先切時間窗（例如最近 30–90 天）再聚合，
不要把一輩子的事件一次送進來。

## 事件匯出轉帳號（訊號管線原型）

- `parseEventsCsv(text)` / `parseEventsJson(text)` → 事件陣列。
  CSV 必填欄位 `type,accountId,timestamp`，其餘只准
  `verificationLevel,hashedNetworkId,templateId,targetId,beneficiaryId,
  syncGroupId,goalGroupId,longWindowGroupId,inScope,reportUpheld,
  appealApproved`；未知欄位或缺必填欄位丟 `VeranthValidationError`
  （逐欄位說明）。CSV 的 `timestamp` 格子必須是 ISO-8601 時間戳
  字串（例如 `2026-01-01T00:00:00Z`）；epoch 毫秒數字只接受
  JSON／物件輸入，不接受 CSV 格子文字。原始 IP／裝置 id／email
  不准匯出，先雜湊。
  硬上限在 CSV 掃描**當下**就執行（串流、一次一列）：文字最多
  32 MiB、事件最多 50,000 列、帳號最多 1,000 個、每欄最多
  4,096 字元、每列欄位數不超過已知欄位數——逗號／換行洪水會
  以 `too_large` 拒絕，不會放大成幾百萬個列物件。撞到上限
  先把匯出切窗。
- `eventsToAccounts(events, {now})` → `{accounts, report, notes}`：
  逐帳號聚合訊號、算共用雜湊群集大小；`report[].missingSignals`
  列出量不到而省略的訊號（省略只降完整度／信心，不證明清白）。
  原型，未經真實資料驗證；完整範例見 `../examples/README.zh-TW.md` 範例 4。

## 人工回饋（shadow 比對用，不自動調參）

- `client.recordFeedback({accountId, recommendedAction, humanLabel, ...})`
  記錄管理員的最終判斷（`humanLabel`：`confirmed-abuse`／
  `confirmed-legit`／`authorized-agent`／`ambiguous`／`unknown`；
  另可帶 `source`、`appealOutcome`、`clusterId`、`decidedAt`）。
  只讀已知紀錄欄位；未知欄位（自由文字／個人資料）一律不讀、
  不存、不回顯——跟 `validateAccount` 同一個列舉 DoS 上限。
  私鑰形狀欄位名仍會大聲報錯。
- `client.summarizeFeedback()` → 觀察到的精確率／召回／誤標率與申訴
  統計（樣本不足時為 null 並附 notes）；**永遠不會自動改門檻**。
- `client.listFeedback()` / `client.feedbackEvents()` /
  `client.clearFeedback()`；獨立版：`createFeedbackStore()`、
  `summarizeFeedback(records)`、`validateFeedbackRecord()`、
  `applyAppealOutcome(assessment, outcome)`。
- 用法：shadow 期間每筆管理員決定都記一筆，週期看 summarize，
  再人工決定要不要調政策——這是從合成數字走向真實證據的路。

## VERANTH Pass（Community Agent Pass）

讓 AI 帶著責任，光明正大進社群。證證明授權，不證明行為；行為另外算，
只在建議那一步合併。說明：[VERANTH_PASS.zh-TW.md](VERANTH_PASS.zh-TW.md)；
開放規格：[PASS_SPEC.zh-TW.md](PASS_SPEC.zh-TW.md)。

- `createPassOwner()` / `createPassAgent()` / `createPassAttester()`
  → 記憶體 Ed25519 鑰匙輔助工具（私鑰留在閉包裡；原型金鑰管理——
  程式一結束鑰匙就沒了，除非呼叫者自己安全保存；鑰匙遺失、被偷、
  轉手都沒有救援，撤銷加重新發證）
- `owner.issue({agentId, agentDisplayName, agentPublicKey, purpose,
  tier = 2, permissionPack = 'public-qa', communities: [一個社群編號],
  ownerRef})` → 簽好的通行證；效期預設 30 天（最多 90 天）。
  **一張證只對一個社群**：`communities` 剛好一個編號，`ownerRef`
  必須等於 `derivePairwiseOwnerRef(ownerPublicKey, communityId)`
  （驗證方會重算對照）。級別：第一級有人負責、第二級社群綁定
  （預設）、第三級自願公開身分。權限包：`public-qa` 公開問答、
  `community-helper` 社群助手（第二級以上）、
  `official-announcements` 官方公告（第三級，還需要已證明身分或
  社群明確核准，否則先限制或審核）。第三級 `identityVerified: true`
  需要 `issuerType: 'attested-identity'`、`attestationRef`、明確的
  `passId`，和 `attester.sign({passId, agentId, agentPublicKey,
  agentDisplayName, displayName, purpose, permissionPack,
  communityId, tier, ownerRef, attestationRef, issuedAt, expiresAt})`
  的 `attestationSignature`——`agentDisplayName` 與
  `permissionPack`（確切範圍）必填，移植到更大的包或改名就
  降級為自稱；沒有社群信任的證明者簽章，身分顯示為
  「自稱」。不認識或長得像個人資料的欄位直接丟錯拒絕。知道主人
  公鑰的人能算出主人在任何社群的 `ownerRef`——不想被串，每個社群
  用不同的主人鑰匙。
- `createPassChallenge({communityId, action})` → 五分鐘挑戰，
  隨機碼是新鮮的 32 位元組隨機值（不能自選，傳 `nonce` 直接
  丟錯）；`agent.present(pass, challenge)` → 簽好的即時證明。
  未證明身分的名字任何位置有官方／管理員／系統字眼，發證
  拒絕、永不放行——範圍限已知詞表（英文、繁／簡中文、部分
  日文詞；見 PASS_SPEC.zh-TW.md，沒命中不等於保證沒冒充）。
- `verifyPassPresentation(pass, proof, {expectedAgentId, communityId,
  action, now, revocations, ownerPublicKey, consumedNonces,
  issuedNonces, trustedAttesters, communityApprovedOfficial,
  firstSeenAt})`——把**你社群發出的挑戰**用 `issuedNonces`
  傳入，格式是**完整挑戰紀錄**陣列 `{nonce, communityId, action,
  agentId, issuedAt, expiresAt}`（`issuedAtMs`／`expiresAtMs`
  毫秒數字可代替 ISO 字串），在發出挑戰時就保存：自己鑄的／預先
  簽好的證明會被拒絕（`pass-challenge-not-issued`，隨機碼不
  消耗）。只給 nonce 的 Set／陣列、或紀錄缺任何綁定欄位，會以
  `pass-issued-challenge-unbound` 失敗關閉——光有 nonce 綁不住
  到期／社群／動作／agent，因為收到挑戰的人可以之後用新的時間戳
  重簽。結果另帶
  `officialLikeName` 與 `attestationScopeBound`。
  → 帶品牌標記的 `{status, authorized, reasons, payload, action,
  communityId, verifiedAt, isNewPass, identityAttested}`；截圖／自稱、
  重播、竄改、到期、撤銷、冒用別人證、進錯社群、`ownerRef` 對不上、
  超出範圍，全部直接拒絕。`consumedNonces` 是社群跨重啟保存的
  `Set`，讓每個證明只能用一次。`firstSeenAt` 是第一次**驗證成功**出示的時間（只是登記／自稱不
  起算）；7 天觀察期從那時起算，不是證上的 `issuedAt`（倒填沒用）。
- `recommendPassAction(verification, {cleanRecord, violations,
  coordinatedRisk, coordinatedCount, preset})` → 放行／先限制／審核／
  阻擋，附白話理由；協同風險就算每張證都是真的也先限制（在 bot 裡
  頭一兩個同主人加入可能先被放行，10 分鐘內 3 個以上才觸發；慢速
  滴漏可以躲過）。`cleanRecord` 是管理員宣告、帶時間戳、30 天過期。
  只有新鮮的品牌驗證結果能拿到放行。bot 的同批判斷不看主人
  （換鑰匙／多主人拆分被速率加特徵標記，最高到審核）；慢速
  滴入、間隔超過 10 分鐘、多樣老帳號可以躲過。
- `formatPassAdminCard({verification, recommendation}, locale)` 與
  `formatPassMemberLabel(verification, locale)` → 只講事實的管理員
  卡片與成員標籤。**這兩個函式預設英文**（`locale = 'en'`），
  要繁體中文請明確傳 `'zh-TW'`。（bot 與示範會傳入選定語言，所以
  它們的卡跟著 `VERANTH_LOCALE`，預設英文。）要傳**驗證結果**，
  不是證物件本身：未驗證的證物件預設只會拿到
  「AI (authorization not proven)」，傳 `'zh-TW'` 則是
  「AI（授權未證明）」。標籤與
  按鈕是給管理員手動套用的文字；這些函式不改暱稱或身分組，也不
  執行權限包與頻率上限——社群要逐動作自己執行（Discord bot 只在
  加入時檢查）。
- `owner.revoke(passId)` / `owner.renew(pass, {revocations})` →
  撤銷紀錄／重新發證。續期**必須帶**社群撤銷清單，已撤銷的證不能
  續期，續期保留社群的首次見到時間。`evaluatePassPreset(pass, preset)`
  與 `derivePairwiseOwnerRef(ownerPublicKey, communityId)` 處理社群
  模式與每社群不同的代號


驗證時**必填、不是選填**的輸入：每次 `verifyPassPresentation` 都必須
傳 `revocations`（社群目前的撤銷清單）與 `issuedNonces`（你的社群
實際發出過的挑戰），連同 `consumedNonces`。缺任何一個都失敗關閉——
結果永遠拿不到放行——因為沒有它們，分不出撤銷的證、自己鑄的／
預先簽好的證明跟真的差在哪。空陣列是合法的「明確表示沒有發過」；
把選項整個省略不是，只給 nonce 的 Set 也不是（見上方
`pass-issued-challenge-unbound`）。遷移方式：呼叫
`createPassChallenge` 時把整個挑戰加上發給哪個 `agentId` 一起保存，
驗證時傳回那些紀錄——不要只存 `challenge.nonce`。時鐘偏差：證的 `issuedAt` 在未來 5 分鐘內視為
時鐘偏差容忍；超過就拒絕。發證與驗證端請用 NTP 同步時鐘，不要靠
這個容忍額度。第二級標籤：第二級證宣稱綁主人在社群的帳號，但除非
你的社群自己驗證過這個綁定（例如用自己的流程登記了
`ownerMemberId`），成員標籤／卡片必須把該成員標示為**未驗證**——
不要把第二級顯示成「已證明主人是誰」。

## Agent 授權

- `createAgentIssuer()` → 記憶體 Ed25519（簽章演算法）金鑰對 + `issue` / `verify`（原型）
- `issueAgentCredential({principalId, agentId, scopes, expiresAt}, privateKey)`
- `verifyAgentAuthorization(credential, {scope, expectedAgentId, now, revocations, publicKey})`
  → `{status, protected, reasons, payload, requestedScope, verifiedAt, expectedAgentId}`；
  只有 `verified` 受保護
- `agentFromVerification(result)` → 轉成 `account.agent` 形狀餵給評估
  （傳 result 物件本身，不要複製或序列化）
- `AGENT_VERIFICATION_TTL_MS` → 驗證新鮮度上限（5 分鐘）

**憑證綁定（breaking）：`scope` 與 `expectedAgentId` 都必填。**
`expectedAgentId` 是*你的伺服器*預期這個帳號／動作的 agent id，必須等於簽章
payload 裡的 `agentId`——絕不能從憑證本身抄，否則別人憑證冒用也看不出來。
缺失或格式錯誤是 `invalid`（理由 `agent-expected-id-required`），不符是
`invalid`（理由 `agent-id-mismatch`）。舊的 verify 呼叫沒帶 `expectedAgentId`
現在會回 `invalid` 而不是 `verified`；遷移方式就是補上預期的 agent id。

一次驗證只綁**一個**要求範圍與驗證時間 `verifiedAt`：只保護同範圍
（`account.requestedScope`）的評估、且只保護 5 分鐘。換一個憑證內的其他
範圍要重新驗證（`agent-scope-mismatch`，狀態 `declared`）；驗證太舊也是
`declared`（`agent-verification-stale`）。每個動作前重新驗證，不要把結果
物件跨動作、跨時間快取重用。

狀態：`verified`、`declared`（只宣稱）、`expired`、`revoked`、
`out-of-scope`、`invalid`（簽章／結構／身分錯誤）、`none`。
引擎會自己用 `requestedScope` 對照憑證範圍判越界，不再需要接入者手動
把 `scopeViolationScore` 拉高（那個分數仍用來量測實際觀察到的越界行為）。
撤銷：**每次 verify 都必須傳 `revocations`**（Muse 撰寫）——傳目前的
名單，沒撤銷任何憑證就傳空陣列。省略是 `invalid`
（`agent-revocations-missing`），絕不靜默當成「沒人被撤銷」；只有明示
`allowMissingRevocationsUnsafe: true` 才接受那個風險。同一程序內一旦某次
verify 發現憑證已撤銷，先前同 `credentialId` 的驗證結果／agent 物件立刻
失去保護，之後帶空名單再驗也仍是 `revoked`。跨程序時，5 分鐘新鮮度上限
限制了快取結果能比撤銷多活多久。
**演算法綁定：**簽章／驗證鑰匙本身必須是 Ed25519。
`issueAgentCredential` 拒絕 RSA／ECDSA／Ed448 私鑰，verify 拒絕非
Ed25519（或小階 Ed25519）發行者公鑰（`agent-issuer-key-invalid`），不管
憑證的 `alg` 標籤寫什麼——RSA-512 簽章剛好 64 bytes，以前能在
「Ed25519」標籤下驗過，而 RSA-512 是可分解的。


**agent 物件是 bearer（持有者即受保護）物件——必須綁帳號。**
`agentFromVerification()` 回傳的物件帶著保護；它被掛到誰的評估上，
誰就拿到保護。你的伺服器只能把它掛到你驗證過的那個確切帳號／agent
（`expectedAgentId` 來自你自己的紀錄），只留在伺服器端，永遠不要接受
用戶端送來的 agent 物件（或它的序列化副本）、不要在帳號之間搬移、
不要跨動作／時間快取（5 分鐘新鮮度、單一範圍）。複製／序列化會讓
品牌與保護一起消失——這是刻意的，不要改去信任純欄位來繞過。

## explain(assessment, {locale}?) → string[]

給管理員介面／稽核紀錄的人類可讀說明行。

**語言設定：**理由行**預設英文**。在 client 設定一次——
`createVeranthClient({ locale: 'en' })`（預設）或
`createVeranthClient({ locale: 'zh-TW' })`（繁體中文）——
`explain(assessment)`／`client.explain(assessment)` 就跟著 client
的 locale。單次覆寫用 `explain(assessment, { locale: 'zh-TW' })`
（或 `'en'`）。處置與理由代碼兩種語言都是英文；程式判斷看代碼，
不要看人類可讀文字。

## hashIdentifier(value, {salt, purpose}) → string

HMAC-SHA256 雜湊群組 id（`h_` 加 32 個 hex 字元），用 salt 當金鑰
——不是單純加鹽雜湊。值會先去空白、NFC 正規化、轉小寫（大小寫
變體會撞在一起：email/IP 類識別碼沒問題，大小寫敏感的裝置 id
要先想清楚）。選填 `purpose`（例如 `'ip'`）做領域分隔，IP 雜湊
永遠不會等於裝置雜湊。salt 要 16–1024 字元、至少 8 種不同字元
（建議 32+ 隨機 bytes），每租戶不同、放 secret manager；太弱或
單一重複字元的 salt 丟 `TypeError`。原始 IP／裝置 id／email
永遠不要送進 VERANTH。

## 理由代碼（節錄）

方向看每條理由的 `reasons[].direction`（`risk`｜`trust`｜`neutral`），
不要用代碼名猜——尤其 `agent-out-of-scope` 是 **risk**，不是 trust。
風險（節錄）：`cadence-regular`、`low-entropy`、`content-similar`、`shared-hash`、
`sync-activity`、`network-cluster`、`cumulative-weak-evidence`、
`cumulative-evidence-v03`、`beneficiary-concentration`、`template-family`、
`cluster-member`、`reports-upheld`、`behavior-change`、`scope-violation`、
`agent-out-of-scope`、`agent-expired`、`agent-revoked`。
另有：`agent-credential-shared`（同一已驗證憑證在一批裡用在多個
帳號，只有一個保留保護）、`sparse-large-cluster`（大群集內不給
稀疏乾淨放行）、`join-only-evidence-cap`（只有加入特徵最高到
審核）、`takeover-recovery-review`（疑似被盜帳號復原審核）、
`takeover-suspect-challenge`（身分已建立帳號中度突變＋佐證異常，
軟挑戰重新驗證身分；assessment 旗標 `takeoverSuspect`）、
`cluster-peer-evidence`（中等協同混在多數可疑的大群集，整批軟
挑戰；assessment 旗標 `clusterPeerEvidence`）。兩旗標皆為新增
assessment 欄位；都不阻擋、也不把本已符合審核的帳號降級。Pass 驗證缺必填輸入回
`pass-revocations-missing`／`pass-issued-nonces-missing`，未綁定
（只給 nonce 或紀錄不完整）回 `pass-issued-challenge-unbound`；
`allowSelfMintedUnsafe:true` 是僅針對 `issuedNonces` 的明示
不安全例外。
信任（節錄）：`agent-verified`、`shared-network-autoclear`、
`sparse-benign`、`long-history`、`strong-verification`、
`appeal-approved`、`no-anomaly`。
中性（節錄）：`agent-verified-but-abused`、`agent-scope-mismatch`、
`agent-verification-stale`、`shared-network-protected`、
`ai-assisted-context`、`agent-declared-only`、
`agent-unverified-action`、`signal-conflict`、`new-account`、
`low-data`、`stale-signals`、`assessment-failed`。
（上面的 `cluster-member` 一般是 risk；只有共用雜湊證據、或共用
網路看起來良性時是 neutral。）
完整凍結清單匯出為 `VERANTH_REASON_CODES`（agent 驗證：
`AGENT_REASON_CODES`；Pass：`PASS_REASON_CODES`）。

## 錯誤與版本

- 輸入錯誤：`VeranthValidationError`（`code: 'VERANTH_VALIDATION_FAILED'`），`errors[]` 逐欄位 `{path, message, code}`；欄位碼：`required`、`unknown_field`、`invalid_type`、`invalid_enum`、`invalid_value`、`out_of_range`、`too_large`、`duplicate`。設定錯誤（policy/mode/failMode/locale/options 不合法）：`TypeError` 加 `code: 'VERANTH_INVALID_OPTION'`；其他穩定碼 `VERANTH_ASSESSMENT_FAILED`、`VERANTH_FEEDBACK_STORE_FULL`、`VERANTH_DUPLICATE_FEEDBACK`，完整清單匯出為 `VERANTH_ERROR_CODES`，用 `code` 判斷、不要看訊息文字。
- 版本 `0.14.1`（`VERANTH_VERSION`）：1.0 之前無相容性承諾；API 可能調整，棄用政策尚待定義。

## 處置與顯示提醒

- `challenge` 是軟性處置選單（延遲權限、限速、額外驗證、觀察期、獎勵保留），
  不是 CAPTCHA；平台須選定組合、設期限與申訴方式，見 [CHALLENGE_MENU.zh-TW.md](CHALLENGE_MENU.zh-TW.md)。
- `failMode`：註冊、領獎、權限提升等流程建議 `'closed'`（失敗送審核、永不自動阻擋），
  避免攻擊者故意送壞資料繞過；`'open'` 只用於低風險且可用性優先的流程，並監控錯誤率。
- `explain()` 與 `reasons[].text` 顯示到網頁時一律用 `textContent`，**不要用 `innerHTML`**：
  理由文字可能含帳號名稱等用戶輸入，innerHTML 會變成 XSS（把用戶輸入當程式碼執行）入口。
- 把評估／理由匯出成 CSV（你自己的匯出程式，或要進試算表的報告）時，
  每個文字格都要跳脫：含逗號／引號／換行的格子要加引號（內部引號
  加倍），**而且**要中和試算表公式開頭字元（`=`、`+`、`-`、`@`、
  Tab／CR，含前置空白之後的）——在前面加單引號。帳號 id 本來就拒絕
  公式開頭字元，但顯示名稱與理由文字受使用者影響、可能以公式字元
  開頭；沒跳脫的匯出檔在試算表打開可能被當公式執行。
- 合成指標比例提醒：Precision 96.6% 是問題帳號佔**有標籤帳號** 52% 時的合成數字（共 360、有標籤 330、模稜 30 不進精確率／召回且全部被標記為挑戰），
  不代表真實準確率；1% 時換算約 21.0%，每 1000 名新成員約 24 人被挑戰
  （其中約 19 人是正常人，即每 1000 名正常新成員約 19 人被軟挑戰）。
  Hard FP 0.0%（誤標 3 人全為軟挑戰）；可用 `npm run benchmark` 重跑。
  對外引用附比例與 FPR，見 `../BENCHMARK.zh-TW.md`。
- 知規則底線：農場讀懂規則、把五個協同訊號壓到約 0.38 以下仍會放行；
  約 0.45 時拆成 3 人以下小格仍放行、4 人以上小格全挑戰（量測條件為
  老帳號、已驗證、行為多樣；其他訊號組合結果不同）。公開權重／門檻後
  偵測效果會下降，不要把
  合成召回講成真實保證（見 `../BENCHMARK.zh-TW.md`）。
