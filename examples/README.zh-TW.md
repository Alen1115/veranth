# 範例：跑法與預期輸出

> 由 Muse 撰寫（Built with Muse）。

> [文件總覽](../docs/INDEX.zh-TW.md) · [快速開始](../docs/QUICKSTART.zh-TW.md) · [開發者接入](../docs/DEVELOPER.zh-TW.md)
> 全部 mock（假資料示範）／合成資料，無 token（鑰匙）、不連網、不真的封任何人。預設 shadow mode（只建議、不執行）。
> 輸出以白話為主，括號裡的英文是給開發者對照的代碼（allow＝放行、challenge＝先多驗證、review＝管理員親自看、block＝阻擋建議），一般讀者不用管。**語言預設英文**——先設 `VERANTH_LOCALE=zh-TW` 才是繁體中文（`VERANTH_LOCALE=en` 或不設就是英文；bot 假測試 `node bot/mock-test.js` 用同一個開關）。跑完每個範例最後都會有一行成功確認加下一步（預設英文「✅ done」；中文是「✅ 跑完了」），看到就是成功。由 Muse 撰寫。

## 怎麼跑

前置：Node.js 20+，在專案根目錄（有 `package.json` 那層）執行，不用 `npm install`。

```powershell
# Windows PowerShell（資料夾空白處 Shift+右鍵「在終端機中開啟」）
npm run examples          # 五個全跑
npm run example:web       # 只跑網站註冊
npm run example:discord   # 只跑 Discord 加入（mock）
npm run example:agent     # 只跑 Agent 授權
npm run example:signals   # 只跑訊號管線（事件 CSV → 訊號 → 批次建議）
npm run example:pass      # 只跑 VERANTH Pass（三個 AI 進社群）
```

macOS／Linux 指令相同。中文亂碼先跑 `chcp 65001` 或用 Windows Terminal。
**語言切換：**輸出預設英文。要繁體中文先設 `VERANTH_LOCALE=zh-TW`——
PowerShell `$env:VERANTH_LOCALE="zh-TW"; npm run examples`；bash
`VERANTH_LOCALE=zh-TW npm run examples`。`VERANTH_LOCALE=en`（或不設）
就是英文。bot 假測試用同一個開關：
`VERANTH_LOCALE=zh-TW node bot/mock-test.js`。下面預期輸出是中文版，
記得先設好再對照。
切換執行模式（只影響範例的 mock 動作，仍是假資料）：
PowerShell `$env:VERANTH_MODE="enforce"; npm run example:web`；
bash `VERANTH_MODE=enforce npm run example:web`。

## 預期輸出（v0.14.0，2027-01-01 實跑節錄）

數字可能因隨機 salt／時間戳小幅不同；**處置方向**應一致。
看到「建議 阻擋建議 / 實際 放行」是只建議模式，不是壞掉。

### 1. 網站註冊 `example:web`

示範：註冊當下給建議、HTTP 只回 `next` 不回分數理由、壞輸入回 400 不建帳號。

```text
--- 正常真人 ---
HTTP 201 → 建立帳號（create-account）（建議 放行 (allow) / 實際 放行 (allow)）
  信任 82.4｜像機器人程度（越高越危險） 15.7｜一起行動風險（越高越危險） 2｜身分可信程度 84｜判斷把握 60

--- 新註冊合法用戶 ---
HTTP 201 → 建立帳號（create-account）（建議 放行 (allow) / 實際 放行 (allow)）   ← 資料稀疏但無協同證據，傾向放行觀察

--- 疑似協同註冊（單帳號視角） ---
HTTP 201 → 建立帳號（create-account）（建議 阻擋建議 (block) / 實際 放行 (allow)）
  信任 36｜像機器人程度（越高越危險） 88.1｜一起行動風險（越高越危險） 89.2｜身分可信程度 8.6｜判斷把握 78.7
  [風險] 與 13 個帳號共用同一個裝置／網路出口（已用雜湊比對）。 (shared-hash)
  [風險] 好幾個弱訊號疊在一起互相印證。 (cumulative-evidence-v03)

--- 輸入錯誤（示範：400，不建立帳號） ---
HTTP 400 → 請對方修正輸入（不建立帳號）（fix-request）（建議 管理員親自看 (review) / 實際 放行 (allow)）  ← 失敗送審核，永不自動阻擋
```

### 2. Discord 加入 `example:discord`（楔子場景）

示範：逐一加入看不到協同；**批次評分**才看得到群集，管理員只審 1 個單位，
共用網路真人不連坐。

```text
--- Raid 批次（12 個協同帳號 + 2 名共用網路真人）---
批次摘要：共 14 個帳號 → 放行 2、先多驗證 0、管理員親自看 0、阻擋建議 12；群集 1 個，管理員只要看 1 個單位（不用逐個看 14 人）
群集 cluster-f530f672c53ee8e5bfe5e5da84a7fb5a：14 人，群集風險 76.9（0–100，越高越危險），證據：長時間一起行動、共用裝置/IP 雜湊、共同目標/任務窗口、內容相似、同步活動；群內處置：放行 2、先多驗證 0、管理員親自看 0、阻擋建議 12（逐帳號算，不整群連坐）
批次審核佇列（管理員看單位，不逐帳號看）：
  群集單位 cluster-f530f672c53ee8e5bfe5e5da84a7fb5a（14 人，審核優先序 52.5，越高越先看）
共用網路真人處置（不連坐）：dorm-real-1＝放行 (allow)、dorm-real-2＝放行 (allow)
  [只建議不執行 shadow] member-normal：建議放行 (allow)，實際上什麼都沒做
```

（群集 id 由成員帳號 id 推導，換一批帳號 id 就不同。）

### 3. Agent 授權 `example:agent`

示範：授權憑證簽發／驗證／撤銷；範圍內自動化不重罰，越界失去保護。
（原型金鑰管理，勿直接上線。）

```text
--- 範圍內動作：回覆（reply） ---
驗證結果：授權已證明（verified），評估時授權狀態：verified → 建議處置：放行 (allow)（信任 83.8，越高越好）
  [風險] 活動節奏過度規律（0.85），不像自然使用。 (cadence-regular)
  [信任] AI 代理授權已證明，動作在授權範圍內。 (agent-verified)

--- 越界動作：轉帳（transfer-funds，不在授權範圍） ---
驗證結果：超出授權範圍（out-of-scope），評估時授權狀態：out-of-scope → 建議處置：先多驗證（軟性，不封鎖） (challenge)（信任 83.8，越高越好）
```

### 4. 訊號管線 `example:signals`

示範：把事件匯出（CSV/JSON）聚合成帳號訊號，再批次評分。
這是給「我只有事件紀錄、還沒有訊號」的接入者看的原型管線
（`parseEventsCsv`／`parseEventsJson` → `eventsToAccounts` → `assessBatchSafe`），
**未經真實資料驗證**；量不到的訊號直接省略、降低完整度與信心，不假造。匯出預設以它自己最後一筆事件的時間為基準判斷（程式裡可另外指定較晚的基準時間），所以附帶示範不會隨著日曆時間往前跑而漂移。

```text
VERANTH signal pipeline（訊號管線範例）：365 筆事件 → 11 個帳號（只建議模式 shadow：只記錄、不執行）
  dorm-1：32 筆事件，共用雜湊群集大小 3（同一個雜湊網路代號的帳號數），缺：受益者集中、越界分數、關係網絡聚集、同步活動
  farm-1：39 筆事件，共用雜湊群集大小 6（同一個雜湊網路代號的帳號數），缺：越界分數、關係網絡聚集、同步活動
建議處置（只建議模式：實際一律放行，先跟人工決定比對）：
  dorm-1：放行 (allow)（信任 81 越高越好、判斷把握 44.2、資料完整度 0.62）— 帳號年齡 656 天，具長期穩定歷史。
  farm-1：先多驗證（軟性，不封鎖） (challenge)（信任 61.7 越高越好、判斷把握 58.1、資料完整度 0.65）— 行為多樣性低，動作模式單一，像照同一個模板做事。
  new-1：先多驗證（軟性，不封鎖） (challenge)（信任 54 越高越好、判斷把握 4、資料完整度 0.08）— 帳號很新（0 天），歷史證據有限，但新不等於有罪。
摘要：共 11 個帳號 → 放行 4、先多驗證 7、管理員親自看 0、阻擋建議 0；群集 2 個。
批次審核單位：0 個（這批沒有需要整群審的單位）
```

看懂三件事：共用網路的 dorm 帳號放行（不連坐）；farm 帳號因行為單一被
軟挑戰（不是封鎖）；資料太少的新帳號信心只有 4，所以只挑戰、不硬判。
換自己的資料：`node examples/signal-pipeline/index.js my.csv`
（或 `my.json`）。CSV 必填欄位 `type,accountId,timestamp`，其餘只准用
附帶 `events.csv` 表頭的欄位；識別碼必須先雜湊，**不准匯出原始 IP／
裝置 id／email**，欄位不對會直接報錯（見下方錯誤情境）。

### 5. VERANTH Pass `example:pass`

示範：同一個晚上，三個 AI 同時想進一個 Discord 社群。第二級小幫手
授權已證明、但還沒有行為紀錄，先被限制觀察；只有自稱和截圖、想私訊貼連結的
「免費抽獎助手」被阻擋；二十張同主人的第一級真證逐張驗證成立，
然後因協同模式被限制（在 bot 裡，頭一兩個同主人加入可能在模式
觸發前先被放行，10 分鐘內 3 個以上觸發並補發警示；慢速滴漏可以
躲過）。接著是真人誤標的申訴場景（管理員看完申訴放行）、第三級
自稱身分與已證明身分的對照（自稱會標明「自稱」），最後同類小幫手
用另一張為論壇發的證在網站論壇驗證——一張證只對一個社群。
成員標籤與按鈕是給管理員手動套用的文字。證證明授權，不證明行為。說明：
[../docs/VERANTH_PASS.zh-TW.md](../docs/VERANTH_PASS.zh-TW.md)；規格：
[../docs/PASS_SPEC.zh-TW.md](../docs/PASS_SPEC.zh-TW.md)。

```text
攻略小幫手是授權 AI，綁定這個社群；主人成員帳號未驗證本人（登記檔若有寫，是管理員登記的，未證明那個帳號就是主人）。
能做：公開回覆、被標記時回答、在公開頻道貼連結。不能做：私訊成員、主動標記成員。每分鐘最多 5 次。
授權已證明，但還沒有行為紀錄：先限制，觀察看看。
建議：先限制。最後由管理員決定。
免費抽獎助手自稱有授權，但沒有被證明。…… 建議：阻擋。
20 張證逐張驗證：20/20 張證與即時證明都成立。…… 建議：先限制。
```

## 錯誤情境（故意試，確認它不會亂封人）

| 情境 | 實際行為（2026-12-30 實跑） | 白話意思 |
|---|---|---|
| 網站註冊送壞輸入 | HTTP 400 → `fix-request`，不建帳號，建議 review | 壞資料送人工看，不自動阻擋、也不放行 |
| `web-signup --serve` 沒設 `VERANTH_HASH_SALT` | 直接拒絕啟動（exit 1）並說明要設 32 字元以上隨機 salt | 沒秘密鑰匙就不開伺服器，避免雜湊被反推 |
| 訊號管線 CSV 欄位寫錯 | 報 `unknown column`＋缺必填欄位（exit 1），不產生建議 | 欄位不對就停，不猜、不硬算 |
| 訊號管線檔案路徑打錯 | 報 `ENOENT`（exit 1） | 先確認路徑；這不是引擎壞掉 |
| 切 `VERANTH_MODE=enforce` | 只影響範例的 mock 動作紀錄，仍是假資料 | 範例永遠不會真的封任何人；真接入也先 shadow |
| Agent 憑證過期／撤銷／越界／竄改 | 保護失效，處置升為 challenge／review（見範例 3） | 宣稱不算數；任一驗證不過就不給授權保護 |

## 訊號數字是怎麼來的？（不是魔法數字）

範例 1–3 的訊號（`cadenceRegularity: 0.9` 之類）是**手寫的合成假設**，
模擬「平台已從事件算好訊號」的狀態。範例 4 是訊號管線原型，能把事件
匯出聚合成部分訊號，但跨帳號訊號（長窗協同、受益者集中等）多半仍要
平台自己算，且管線未經真實資料驗證——合成範例跑得順，不代表真實
社群也準。真實比例 1% 時精確率換算約 21.0%、每 1000 名正常新成員約
19 人被軟挑戰；農場壓低協同訊號或拆小群仍可能漏放（知規則底線）。
所以接入順序永遠是：先 shadow 比對管理員決定，再談 enforce。
欄位定義與推估方向見 [../docs/DEVELOPER.md](../docs/DEVELOPER.zh-TW.md) 與
[../schemas/account-signals.schema.json](../schemas/account-signals.schema.json)。

補充（v0.14.0，2027-01-01 實跑更新）：96.6% 是問題帳號佔**有標籤帳號** 52% 時的合成數字（共 360、有標籤 330、模稜 30 不進精確率／召回且全部被標記為挑戰）；程式輸出預設英文，設 `VERANTH_LOCALE=zh-TW` 才是繁中加英文處置碼。
