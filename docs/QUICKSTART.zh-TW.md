# VERANTH 快速開始（10 分鐘）

> [文件總覽](INDEX.zh-TW.md) · [README（繁中）](../README.zh-TW.md) · English: [QUICKSTART.md](QUICKSTART.md)
> 狀態：開源（Apache-2.0，v0.14.1）、合成練習資料。預設 shadow mode：只建議、不執行。
> 署名：本專案由 Muse 撰寫（Built with Muse）。
> 語言：所有地方**預設英文**——SDK 理由行（`createVeranthClient({ locale: 'en' })` 或不填）、範例／假測試（`VERANTH_LOCALE=en` 或不設）、bot 卡片、示範網頁（頁面上的語言切換）。要繁體中文用 `locale: 'zh-TW'`／`VERANTH_LOCALE=zh-TW`／示範頁切換。
>
> **誠實限制（跑之前先懂）**：合成指標不代表真實準確率。合成精確率 96.6%
> 是問題帳號佔**有標籤帳號** 52% 時的數字（模稜 30 個不進精確率／召回、全部被標記為挑戰）；真實比例 1% 時換算約 21.0%，每 1000 名正常
> 新成員約 19 人會被軟挑戰（不是封鎖）。農場讀懂規則、把協同訊號壓到約
> 0.38 以下仍會放行；約 0.45 時拆成 3 人以下小格仍放行、4 人以上
> 小格全挑戰（老帳號、已驗證、行為多樣的量測條件；其他組合不同），
> 仍可能被放行（知規則底線）。所以一律先
> shadow（只建議）、只看建議，不要直接 enforce（真的執行處置）封人。完整換算見 `../BENCHMARK.zh-TW.md`。

先取得程式碼：`git clone https://github.com/Alen1115/veranth.git`（專案頁面：https://github.com/Alen1115/veranth），
再進入 `veranth` 資料夾。（已經有資料夾就跳過這步。）

## 路線 A：不用裝，先看畫面（2 分鐘）

1. 在專案根目錄雙擊 `home.html` 看首頁，再雙擊 `simulation/index.html` 玩 10 分鐘模擬（簡化演示，公式與主引擎不同）。示範網頁**預設英文開啟**，用頁面上的語言切換切繁體中文。老實說，響應式小螢幕版面已做，但**尚未在真手機或螢幕閱讀器上實測**。
2. 雙擊 `index.html` 開主儀表板，切「最難的一批（對抗測試）」點帳號看理由。
   斷網也能用，不需要帳號。

## 路線 B：開發者跑 SDK 範例（5 分鐘）

SDK＝給開發者接進自己程式的工具包；這條路線只是跑現成範例看輸出，不用寫程式。

前置：Node.js 20 以上（零外部依賴，不用 `npm install`）。

Windows：到 nodejs.org 下載 LTS（長期支援版）安裝（一路下一步）；在專案資料夾空白處
Shift+右鍵「在終端機中開啟」，或開 PowerShell `cd` 到專案資料夾，然後：

```powershell
node --version      # 應顯示 v20 以上
npm test            # 預期：tests 705 / pass 705 / fail 0
npm run examples    # 預期輸出見下方與 ../examples/README.zh-TW.md
npm run example:pass # VERANTH Pass 示範（只給 bot 帳號；說明：VERANTH_PASS.zh-TW.md）
```

macOS／Linux：終端機 `cd` 到專案資料夾，跑同樣四條指令。

### 預期輸出（節錄）

範例輸出**預設英文**（`VERANTH_LOCALE=en` 或不設）；下面是繁體中文輸出，先設 `VERANTH_LOCALE=zh-TW` 再跑才會印這樣（PowerShell 先 `$env:VERANTH_LOCALE="zh-TW"`；bash 用 `VERANTH_LOCALE=zh-TW npm run examples`）。

```text
--- 正常真人 ---
HTTP 201 → 建立帳號（create-account）（建議 放行 (allow) / 實際 放行 (allow)）
  信任 82.4｜像機器人程度（越高越危險） 15｜一起行動風險（越高越危險） 2｜身分可信程度 84｜判斷把握 60

--- 疑似協同註冊（單帳號視角） ---
HTTP 201 → 建立帳號（create-account）（建議 阻擋建議 (block) / 實際 放行 (allow)）

批次摘要：共 14 個帳號 → 放行 2、先多驗證 0、管理員親自看 0、阻擋建議 12；群集 1 個，管理員只要看 1 個單位（不用逐個看 14 人）
共用網路真人處置（不連坐）：dorm-real-1=放行 (allow)、dorm-real-2=放行 (allow)
```

看到「建議 阻擋建議 (block) / 實際 放行 (allow)」不是壞掉，是只建議模式在只記錄不執行。每個範例跑完最後有一行成功確認加下一步（預設英文「✅ done」；設 `VERANTH_LOCALE=zh-TW` 是「✅ 跑完了」），看到就是成功。
完整預期輸出與每個範例在示範什麼：[../examples/README.zh-TW.md](../examples/README.zh-TW.md)。

### 卡住怎麼辦

| 症狀 | 處理 |
|---|---|
| `node` 不是內部或外部命令 | Node 沒裝好或終端機沒重開；重開 PowerShell 再試 |
| `npm test` 找不到檔案 | 你不在專案根目錄（要有 `package.json` 的那層） |
| 中文亂碼 | PowerShell 先跑 `chcp 65001`，或改用 Windows Terminal |
| 範例數字跟文件差一點 | 正常：範例含隨機 salt（保護雜湊的秘密字串）／時間戳；看處置方向（放行／阻擋建議）即可 |
| `ERR_MODULE_NOT_FOUND`／找不到 `src/index.js` | 路線 C 的 `.mjs` 檔不在專案根目錄；移到根目錄，或把 import 路徑改成指向 `src/index.js` 的正確相對路徑 |
| `--serve` 一啟動就退出、說缺 `VERANTH_HASH_SALT` | 故意設計：示範伺服器沒 salt 不啟動。設 32 字元以上隨機 salt＝秘密字串（PowerShell：`$env:VERANTH_HASH_SALT="你的隨機字串"`）再跑；不要把這個秘密寫進檔案上傳 |
| 訊號管線報 `unknown column`／`required column ... is missing` | 你的 CSV 欄位不對：必填 `type,accountId,timestamp`，其餘只准用範例 `events.csv` 表頭那些欄位；原始 IP／email 不准匯出，先雜湊 |
| 訊號管線報 `ENOENT` | 檔案路徑打錯或不在目前資料夾；用完整路徑，或先 `cd` 到檔案所在資料夾 |
| PowerShell 跑 `VERANTH_MODE=enforce npm ...` 沒反應／報錯 | 那是 bash 寫法。PowerShell 要先 `$env:VERANTH_MODE="enforce"` 再跑指令（只影響 mock 範例，不會真的封人） |
| bot 啟動失敗但範例正常 | bot 要 Node 22+（SDK 範例只要 20+）；`node --version` 確認，太舊就升級 LTS |

## 路線 C：接進自己的程式（3 分鐘最小版）

把下面這段存成專案根目錄的 `.mjs` 檔再跑（`./src/index.js` 是相對專案根目錄的路徑；
放在別的資料夾要改路徑）：

在自己的專案用 npm 套裝的話，先 `npm install veranth`，再把 import
那行換成 `from "veranth"` 就好——範例其餘部分完全相同。老實說，
npm 套件**只有 SDK（沒有 bot、沒有範例、沒有示範頁）**；要那些
請下載整個倉庫（從 GitHub clone 或下載 ZIP）。

```js
import { createVeranthClient, explain } from './src/index.js'; // npm 版：from "veranth"

const veranth = createVeranthClient({
  policy: 'balanced',   // conservative | balanced | high-recall
  mode: 'shadow',       // 先 shadow：只記錄建議
  failMode: 'closed',   // 評估失敗送審核，永不自動阻擋
  locale: 'zh-TW'       // 理由行語言：'en'（預設英文）| 'zh-TW'（繁體中文）
});

const assessment = veranth.assessAccountSafe({
  id: 'user-123', platform: 'web', declaredType: 'human',
  signals: { accountAgeDays: 0, activeDays: 1, cadenceRegularity: 0.3,
    contentSimilarity: 0.15, sharedHashClusterSize: 1, networkClustering: 0.2,
    verificationLevel: 'email', behaviorEntropy: 0.75, syncScore: 0.1,
    reportsUpheld: 0, dataCompleteness: 0.55, dataFreshness: 0.95 }
});

console.log(assessment.recommendedAction); // allow | challenge | review | block
console.log(assessment.effectiveAction);   // shadow mode 永遠 allow
console.log(explain(assessment).join('\n')); // 用 client 的 locale
// 單次覆寫：explain(assessment, { locale: 'en' })
```

預期輸出：前兩行各印一個 `allow`（allow＝放行；建議放行、
只建議模式下實際也放行），接著白話理由，含「資料稀疏但無協同…傾向放行並持續觀察」。
若前兩行不都是 `allow`，先檢查 signals 有沒有抄錯欄位名。

訊號每個欄位怎麼算、批次評分、事件聚合、Agent 憑證：[DEVELOPER.zh-TW.md](DEVELOPER.zh-TW.md)；
API 全表：[API.zh-TW.md](API.zh-TW.md)；隱私底線：[PRIVACY_SECURITY.zh-TW.md](PRIVACY_SECURITY.zh-TW.md)。
**先講清楚**：核心協同訊號目前多半要接入者自己從事件推估；雖有訊號管線原型（`examples/signal-pipeline/`、`eventsToAccounts`），仍是原型、未經真實資料驗證；
接之前先讀 [DEVELOPER.zh-TW.md](DEVELOPER.zh-TW.md) 的界線說明，別直接上 enforce。

## 路線 D：Discord bot 放到雲端 24 小時跑（正式用推薦）

bot 是背景工作者、不是網站（不開 port），正式給社群用不要叫管理員一直開著終端機：

1. 先照 [../bot/SETUP.zh-TW.md](../bot/SETUP.zh-TW.md) 第 1–5 步建 bot、拿鑰匙、
   開 SERVER MEMBERS INTENT、把 **Public Bot** 關掉（只有你能把 bot 加進伺服器）、邀進伺服器、準備私人管理員頻道（把 bot 本身
   與審核身分組加進頻道並允許看頻道＋發訊息＋嵌入連結；`@everyone` 拒絕
   看頻道），再複製管理員頻道 ID **和伺服器 ID**（對伺服器名稱按右鍵 →
   複製伺服器 ID；先開開發者模式）。
   ⚠️ 那個頻道必須是設計上只給管理員／審核人員看的私人頻道：建議卡
   有成員名稱、分數和理由，絕對不要用 `#general` 這類公開頻道。
   老實說，程式只證明 `@everyone` 被明確拒絕「看頻道」（並印出被
   允許看的身分組清單）；它證明不了只有管理員看得到，啟動前請
   管理員自己確認誰有被允許的身分組。
2. 照 [CLOUD_DEPLOY.zh-TW.md](CLOUD_DEPLOY.zh-TW.md) 選平台把 bot 放上去：
   Railway（最省事）、Render Background Worker、Fly.io、Oracle 免費 VM 或自己的 VPS。
   在平台設定**三個必填**環境變數：`DISCORD_BOT_TOKEN`、
   `VERANTH_ADMIN_CHANNEL_ID`、`VERANTH_GUILD_ID`（第 1 步的伺服器 ID；
   必填，bot 只綁這一個伺服器），不進程式碼、不上傳 `.env`；
   啟動指令 `node bot/index.js`（Node 22+、零依賴），範例設定檔
   `Dockerfile`／`Procfile`／`render.yaml`／`fly.toml` 已附在專案根目錄。
3. 看平台 Logs 出現成功行（預設英文 `✅ VERANTH bot online`；設 `VERANTH_LOCALE=zh-TW` 才印中文 `✅ VERANTH bot 上線`），並把本機終端機那份關掉（只跑一份）。

本機終端機跑法（SETUP 第 7 步、`launch.html`）只適合測試：關掉視窗 bot 就下線。
雲端成本與免費方案限制（會睡、額度）誠實寫在 [CLOUD_DEPLOY.zh-TW.md](CLOUD_DEPLOY.zh-TW.md)，
shadow only 不變：雲端版一樣只貼建議卡，不踢人、不封鎖。
選配：`VERANTH_MEMORY_FILE`（預設關閉）可保留 7 天最小加入特徵，讓重開
接回群集、跨天慢速假帳號當同一群算；多數雲端檔案系統重開會清空，
主要幫自己的電腦／VPS。見 [../bot/SETUP.zh-TW.md](../bot/SETUP.zh-TW.md) 第 6 步。
