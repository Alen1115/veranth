英文版：[README.md](README.md) · 繁體中文（本頁）

# VERANTH

<img src="https://raw.githubusercontent.com/Alen1115/veranth/main/assets/logo.svg" alt="VERANTH — Account Trust Infrastructure（logo A：人，在網絡裡）" width="320">

`開源 · Apache-2.0` `只建議模式（shadow）` `離線示範` `免費自架（雲端可能付費）` `716 個測試全過` `Built with Muse`

**給中型 Discord 社群的管理員：raid／假帳號農場灌進來時，不用再一個
一個看帳號。** VERANTH 把一批新帳號先分群，**14 個帳號變成只要看
1 個單位**，每個帳號都附白話建議和理由。它只給建議、永遠不封人，
最後決定永遠是管理員。

**從這裡開始：**

- ▶ **先看示範（不用裝）：**[線上示範](https://alen1115.github.io/veranth/home.html)——合成練習資料，點開就能看。
- 🛠 **管理員（現在就能用）：**[安裝 bot](bot/SETUP.zh-TW.md) 到你自己的伺服器（自架、只給建議）。
- ☁️ **官方託管 bot（已上線，免費）：**[**把 VERANTH 加進你的伺服器**](https://discord.com/oauth2/authorize?client_id=1586463576959221974&permissions=19456&scope=bot%20applications.commands)，
  建一個私人管理員頻道，再執行 `/veranth setup` 選該頻道與卡片語言。
  只要求看頻道、傳送訊息、嵌入連結——永遠不要系統管理員、踢人或封鎖。
  完整步驟見 [docs/OFFICIAL_BOT.zh-TW.md](docs/OFFICIAL_BOT.zh-TW.md)；
  隱私／條款見 [docs/PRIVACY.zh-TW.md](docs/PRIVACY.zh-TW.md)、
  [docs/TERMS.zh-TW.md](docs/TERMS.zh-TW.md)。
  它在免費主機 24 小時運作，可能短暫中斷。任何人都能在伺服器跑
  `/veranth help` 看設定步驟與全部指令的白話說明（私下回覆，
  不用管理員權限）。要跑 bot
  請用上面自架的方式。
- 👩‍💻 **開發者：**[快速開始](docs/QUICKSTART.zh-TW.md)——SDK（給開發者接進自己程式的工具包）已上 npm，零依賴。
- 💬 **社群：**[加入 VERANTH Discord 社群](https://discord.gg/54aWSUnhWD)——最新更新、提問與討論。（這是社群伺服器邀請，不是上面的官方 bot 邀請。）

**VERANTH Pass** 讓經授權的 AI 帶著責任進社群，出事知道找哪位主人——[教學](docs/VERANTH_PASS.zh-TW.md)。官方 bot 的**簡單 Pass** 一個指令完成：`/veranth pass`，選 bot 與權限包就好（只限本伺服器，預設 30 天）。

> **誠實範圍，先講在第一屏（看下面賣點之前先讀）：**
> - **批次賣點與真 bot 的落差：**「14 個帳號 → 看 1 個單位」是
>   SDK／儀表板的批次畫面。真 Discord bot 是**逐張貼卡**（每人加入
>   一張，附「這波加入」上下文）；湧入**摘要卡要到 60 秒內第 12 個
>   加入才開始彙總**（每 25 個一張摘要、10 秒內貼出）。它不會從
>   第一個加入就把 raid 變成一張卡。
> - **老帳號農場可能全放行：** 12 個 400 天以上老帳號、有頭像、名字
>   多樣，可能**全部被放行**（bot 加入基準 12/12）——只看加入特徵
>   跟老朋友分不出來。加入證據單獨最高只建議管理員親自看（review），
>   沒有加入之後的危害證據就**不建議封鎖**。
> - **可攜式簽章 VERANTH Pass 尚未在真 Discord 端到端驗證**（只有單元測試＋
>   假測試）——先在你自己的私人伺服器試，不要直接用在正式社群。
> - **npm 套件只有 SDK——沒有 bot、沒有範例、沒有示範頁。**要跑
>   Discord bot（或範例／示範頁）必須下載整個倉庫（從 GitHub clone
>   或下載 ZIP）；只 `npm install veranth` 是拿不到 bot 的。
> - **語言：** bot 卡片、SDK 理由行、範例／假測試、示範網頁，以及
>   SDK 獨立函式 `formatPassAdminCard`／`formatPassMemberLabel`
>   都預設英文；繁體中文都是一個開關切換（`'zh-TW'`／
>   `VERANTH_LOCALE=zh-TW`）。由 Muse 撰寫。

![VERANTH 產品展示示意圖：14 個帳號同批加入，管理員只看 1 個群集單位，2 名共用網路真人放行](https://raw.githubusercontent.com/Alen1115/veranth/main/assets/showcase.zh-TW.svg)

*上圖是照下方範例實跑數字畫的**示意圖，不是截圖**，資料是練習資料；
合成指標不代表真實準確率（問題帳號佔 1% 時換算約 21.0%，見下方比例警告）。
品牌資產與 logo 守則見 [assets/README.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/assets/README.zh-TW.md)，
常見問題先看 [docs/FAQ.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/FAQ.zh-TW.md)。*

## 真實的卡長這樣

<img src="https://raw.githubusercontent.com/Alen1115/veranth/main/assets/real-card-zh-TW.svg" alt="真實 Discord 伺服器跑出來的 VERANTH 建議卡：建議放行、信任 81、像機器人 14、一起行動風險 5，附白話理由" width="420">

*這是**真實伺服器跑出來的卡**，不是示意圖——一個新帳號加入，bot 就把
這張卡貼進私人管理員頻道，設計上只給管理員／審核人員看，
加入的人看不到自己的卡。老實說，程式只證明 `@everyone` 被明確
拒絕「看頻道」（並印出被允許看的身分組清單）；它證明不了只有
管理員看得到——誰有被允許的身分組，由管理員自己負責確認。卡上白話
寫清楚：信任 81、像機器人 14、一起行動風險 5，還有為什麼——而且它
只給建議，最後由人決定。卡片語言預設英文，設
`VERANTH_LOCALE=zh-TW` 就是這張繁體中文卡（見 bot/SETUP.zh-TW.md
「卡片語言」）。（Built with Muse／由 Muse 撰寫。）*

## 30 秒看懂：一個範例

12 個協同 raid 帳號 + 2 名共用宿舍網路的真人，同一批加入。下面是
`npm run example:discord` 的**輸出節錄**（需先 clone 倉庫；只
`npm install veranth` 不含範例也不含 bot，要下載整個倉庫）。
範例輸出**預設英文**；下面節錄是繁體中文輸出，先設
`VERANTH_LOCALE=zh-TW` 再跑（PowerShell 先
`$env:VERANTH_LOCALE="zh-TW"`，bash 用
`VERANTH_LOCALE=zh-TW npm run example:discord`）才會印這樣。
群集 id 由成員帳號 id 推導，
換一批帳號 id 就不同：

```text
批次摘要：共 14 個帳號 → 放行 2、先多驗證 0、管理員親自看 0、阻擋建議 12；群集 1 個，管理員只要看 1 個單位（不用逐個看 14 人）
群集 cluster-f530f672c53ee8e5bfe5e5da84a7fb5a：14 人，群集風險 76.9（0–100，越高越危險），證據：長時間一起行動、共用裝置/IP 雜湊、共同目標/任務窗口、內容相似、同步活動；群內處置：放行 2、先多驗證 0、管理員親自看 0、阻擋建議 12（逐帳號算，不整群連坐）
批次審核佇列（管理員看單位，不逐帳號看）：
  群集單位 cluster-f530f672c53ee8e5bfe5e5da84a7fb5a（14 人，審核優先序 52.5，越高越先看）
共用網路真人處置（不連坐）： dorm-real-1=放行 (allow)、dorm-real-2=放行 (allow)
```

也就是：**14 個帳號 → 管理員看 1 個單位**，每條建議都附白話理由。
誠實範圍：申訴與管理員改判**不是 Discord bot 內建功能**——可以在
離線儀表板（`index.html`）練習、用 SDK 回饋 API 記錄決定，但社群
要自己提供申訴管道（表單或能私訊的管理員）。自己跑一次（需先 clone 倉庫）：`npm run example:discord`，輸出預設英文、最後有「✅ done」確認行就是成功；想看中文先設 `VERANTH_LOCALE=zh-TW`，最後看到「✅ 跑完了」就是成功
（預期輸出見 [examples/README.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/examples/README.zh-TW.md)）。

## 狀態與誠實限制

> 狀態：**開源（Apache-2.0）、免費自架**（v0.14.2；bot 放雲端平台可能
> 要付費，見 [docs/CLOUD_DEPLOY.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/CLOUD_DEPLOY.zh-TW.md)）。
> 練習資料為合成資料、示範頁離線可用，官方託管 bot 已在免費主機
> 上線、免費使用（可能短暫中斷；安裝見
> [docs/OFFICIAL_BOT.zh-TW.md](docs/OFFICIAL_BOT.zh-TW.md)）；自架也
> 能用，控制權最完整。不收款、不簽約。授權見 [LICENSE](LICENSE) 與 [NOTICE](NOTICE)。英文版：[README.md](README.md)
> 署名：本專案由 **Muse** 撰寫（Built with Muse）。

## ⚠️ 先講比例，再看任何準確率數字

合成基準裡問題帳號佔**有標籤帳號的 52%**，真實社群通常低得多。這些數字量的是
**完整訊號的合成引擎**（有實測的誰受益、共用裝置/IP 雜湊、檢舉成立、
行為突變等真實平台未必拿得到的訊號），**不是** Discord bot 的數字：
bot 只看加入當下公開訊號（見下方「bot 訊號範圍」），不能拿合成召回
當 bot 召回宣傳。用合成的召回 100.0%、
誤標率 1.9% 示意換算：問題帳號佔 **1%** 時，被標記者真的有問題的只剩約
**21.0%**；每 1000 名正常新成員約 **19 人會被挑戰**（軟性處置：延遲權限／
額外驗證／限速／觀察，不是封鎖、不是 CAPTCHA，見
[docs/CHALLENGE_MENU.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/CHALLENGE_MENU.zh-TW.md)）。
佔 0.1% 時精確率約 5.0%。**合成指標不代表真實世界準確率**，
完整換算見 [BENCHMARK.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/BENCHMARK.zh-TW.md)「先講比例」。這也是為什麼預設是
shadow mode（只建議模式：只給建議、不執行）。還有知規則底線（量測條件：
老帳號、已驗證、行為多樣、五個協同訊號一起動）：把協同訊號壓到約 0.38
以下仍全放行；約 0.45 時拆成 3 人以下小格仍放行、4 人以上小格全挑戰
——其他訊號組合結果不同，不能宣傳成「抓得到所有假帳號」（見 [BENCHMARK.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/BENCHMARK.zh-TW.md) 與 [docs/FAQ.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/FAQ.zh-TW.md)）。

## 你是誰？從這裡進去

> ⚠️ **從舊版（v0.4.x）升級 bot 到 v0.5.0？有兩件事變成必填。**
> 設定裡要補上 `VERANTH_GUILD_ID`（你的伺服器 ID），並確認建議頻道是
> 私人頻道、`@everyone` 看不到。老實說，程式只證明 `@everyone`
> 被明確拒絕「看頻道」（並印出被允許看的身分組清單）；它證明不了
> 只有管理員看得到——誰有被允許的身分組，由管理員自己負責確認。
> 少了任何
> 一件，bot 會拒絕貼卡——這是防呆在工作，不是壞掉。細節見
> [bot/SETUP.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/bot/SETUP.zh-TW.md) 與 [CHANGELOG.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/CHANGELOG.zh-TW.md)。

給管理員：bot 接上之後，只有**之後新加入的人**會出現在建議卡上，名字是他們自己在你社群裡的真名字。原本就在社群裡的舊成員不會被掃描、不會出現；示範頁裡的假名字也不會出現。預設 bot 完全不寫檔、重開就忘記加入紀錄；另有**選配記憶檔**（預設關閉，`VERANTH_MEMORY_FILE`）可在你自己機器保留 7 天最小加入特徵，讓跨天慢速進來的假帳號被當同一群算——不存原始名字、不存鑰匙。這不等於「什麼都不留」：建議卡會留在你的 Discord 管理員頻道，直到你自己刪除；終端機／雲端 log 會保留 bot 印出的內容；選配的 Pass 登記檔與其 state 檔會留在管理員的機器上。細節見 [bot/SETUP.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/bot/SETUP.zh-TW.md) 第 6 步。

| 你是 | 先看 |
|---|---|
| 社群管理員／想試用的人 | [simulation/README.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/simulation/README.zh-TW.md)（先玩模擬）→ [bot/SETUP.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/bot/SETUP.zh-TW.md)（裝 bot）；bot 正式用放雲端 24 小時跑：[docs/CLOUD_DEPLOY.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/CLOUD_DEPLOY.zh-TW.md) |
| 開發者，想接 SDK | [docs/QUICKSTART.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/QUICKSTART.zh-TW.md) → [docs/DEVELOPER.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/DEVELOPER.zh-TW.md) → [docs/API.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/API.zh-TW.md) |
| 想先玩玩看（不用裝） | 雙擊 `simulation/index.html`（10 分鐘模擬）→ 再開 `index.html`（主儀表板） |
| 評估可信度／隱私 | [docs/FAQ.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/FAQ.zh-TW.md)（白話問答）→ [BENCHMARK.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/BENCHMARK.zh-TW.md)、[docs/PRIVACY_SECURITY.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/PRIVACY_SECURITY.zh-TW.md)、[SECURITY.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/SECURITY.zh-TW.md) |
| 想貢獻／看維護節奏 | [CONTRIBUTING.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/CONTRIBUTING.zh-TW.md)、[docs/MAINTENANCE.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/MAINTENANCE.zh-TW.md) |
| 全部文件地圖 | [docs/INDEX.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/INDEX.zh-TW.md) |

文件以英文為準、繁體中文版在旁邊（`*.zh-TW.md`）。示範網頁
（`home.html`、`index.html`、`simulation/index.html`、`launch.html`）
**預設英文開啟、頁面上有語言切換**可切繁體中文——直接用頁面上的
切換就好，不用改設定。

## 怎麼打開（不用安裝）

最快：[線上示範](https://alen1115.github.io/veranth/home.html)
（合成練習資料；就是下面這些頁面，放在 GitHub Pages 上）。

想離線看，先取得程式碼（或在同一頁下載 ZIP）：
`git clone https://github.com/Alen1115/veranth.git`，再進入 `veranth` 資料夾。
專案頁面：https://github.com/Alen1115/veranth

> **下載跳警告，正常嗎？** VERANTH 沒有 `.exe`/`.msi` 安裝檔、也沒有
> 安裝腳本，所以正規路徑**不會**跳「未知發行者」警告：線上示範
> （不用下載）、`git clone`、`npm install veranth`（實測乾淨安裝、
> 零依賴）。有兩種警告仍可能出現，都是正常的：
> (1) 從 GitHub 下載 **ZIP**、在 Windows 雙擊 `bot/start.bat` 時，
> SmartScreen 可能跳「Windows 已保護您的電腦／未知發行者」——因為
> 從網路來的 `.bat` 檔沒有數位簽章（我們不買程式碼簽章憑證；
> 專案是免費開源）。這**不代表**抓到病毒。要繼續就按
> **「其他資訊」→「仍要執行」**——但前提是 ZIP 來自上面官方專案頁。
> 也可以完全不用 `start.bat`，改在終端機跑 `node bot/index.js`，
> 不會觸發 SmartScreen。
> (2) 瀏覽器下載 ZIP 時可能問要不要保留（「這類檔案可能會損害您的
> 電腦」）——只有來自官方 GitHub 專案頁或 npm 套裝頁
> （https://www.npmjs.com/package/veranth）的檔案才按**「保留」**。
> **以下情況不要繼續、直接刪掉**：來源不是官方 GitHub/npm、要求
> 系統管理員權限、或檔名不是 `veranth`／`veranth-main`。
> (3) Windows **智慧型應用程式控制**（Smart App Control）更嚴格：
> 如果它是開啟的，開啟本專案檔案時可能直接被擋下（未簽章檔案），連「仍要執行」按鈕
> 都沒有。關掉它能避開阻擋，但會降低電腦保護。新版 Windows
> （2026 年更新後）關掉還能再開啟；舊版可能要重設 Windows
> 才開得回來——所以先更新 Windows，也不要為了這個專案就關掉它。
> 先用終端機跑 `node bot/index.js` 避開；
> 真的還是被擋，再自己決定要不要關。由 Muse 撰寫。

1. 用瀏覽器直接打開 `home.html`（首頁）或 `index.html`（儀表板）（Chrome／Edge／Safari／Firefox 皆可，斷網也能用）。
2. 第一次來先玩 `simulation/index.html`（自己伺服器模擬，約 10 分鐘，
   說明見 [simulation/README.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/simulation/README.zh-TW.md)；它是簡化演示，
   公式與主引擎不同，結果不能推論主引擎）。
3. 示範頁已做響應式版面（小螢幕自動調整；關係圖在手機上建議搭配
   帳號列表看）——老實說，**尚未在真手機或螢幕閱讀器上實測**，
   手機體驗請當未驗證，不要當保證可用。

在自己的專案使用 SDK（需 Node.js 20+）：

```bash
npm install veranth
```

老實說：npm 套件**只有 SDK——不含 Discord bot、不含範例、不含
示範頁**。要 bot／範例／示範頁，請下載整個倉庫（從 GitHub clone
或下載 ZIP）。

之後每次發行（Release）都會透過 Trusted Publishing（OIDC）自動同步發布到 npm，不需要、也不儲存任何 npm token。

```js
import { createVeranthClient, explain } from "veranth";

const veranth = createVeranthClient({
  policy: 'balanced',   // conservative | balanced | high-recall
  mode: 'shadow',       // 先用只建議模式：只記錄建議、不執行處置
  failMode: 'closed',   // 評估失敗送管理員親自看，永不自動阻擋
  locale: 'zh-TW'       // 理由行語言：'en'（預設英文）| 'zh-TW'（繁體中文）
});

// 訊號由「你的伺服器」依自己的事件計算，永遠不要接受註冊者自填的值。
// 缺欄位只會降低判斷把握，不會直接定罪。
const assessment = veranth.assessAccountSafe({
  id: 'user-123', platform: 'web', declaredType: 'human',
  signals: { accountAgeDays: 0, activeDays: 1, cadenceRegularity: 0.3,
    contentSimilarity: 0.15, sharedHashClusterSize: 1, networkClustering: 0.2,
    verificationLevel: 'email', behaviorEntropy: 0.75, syncScore: 0.1,
    reportsUpheld: 0, dataCompleteness: 0.55, dataFreshness: 0.95 }
});

console.log(assessment.recommendedAction); // allow | challenge | review | block
console.log(assessment.effectiveAction);   // 只建議模式下永遠是 allow
console.log(explain(assessment).join('\n')); // 用 client 的 locale
// 單次覆寫：explain(assessment, { locale: 'en' })
```

會印出兩行 `allow`（建議放行；只建議模式下實際也放行），接著是白話理由。
**語言設定：**理由行**預設英文**（`locale: 'en'` 或不填）；在
`createVeranthClient({...})` 填 `locale: 'zh-TW'` 就是繁體中文，
也可以單次覆寫：`explain(assessment, { locale: 'zh-TW' })`。
處置／理由代碼兩種語言都是英文。
完整 API 見 [docs/API.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/API.zh-TW.md)；批次評分與
Agent 憑證見 [docs/DEVELOPER.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/DEVELOPER.zh-TW.md)。

套裝頁面：https://www.npmjs.com/package/veranth

從這個倉庫開發（需 Node.js 20+，零外部依賴，不用 `npm install`）：

```powershell
# Windows PowerShell：在專案資料夾空白處 Shift+右鍵「在終端機中開啟」，或 cd 進來
node --version
npm test            # 716 個測試（716/716 全過）
npm run benchmark   # 重跑合成基準（數字見 BENCHMARK.md）
npm run examples    # 網站註冊 / Discord 加入（mock）/ Agent 授權 / 訊號管線 / VERANTH Pass
```

macOS／Linux 同樣四條指令。預期輸出與常見卡點見
[examples/README.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/examples/README.zh-TW.md) 與 [docs/QUICKSTART.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/QUICKSTART.zh-TW.md)。

## 定位：先打一個楔子

第一個楔子是**中型 Discord 社群（約 1,000–20,000 成員）的批次審核省時**：
加入事件集中、群集訊號最容易取得、管理員已有審核流程可比對。
分辨授權 AI 代理是同引擎的能力，但不是現在的主打痛點。
不做：CAPTCHA、KYC、生物辨識、反 AI、雲端 API、收款。唯一的託管
例外是已上線的官方託管 bot，免費跑在免費主機上（見
[docs/OFFICIAL_BOT.zh-TW.md](docs/OFFICIAL_BOT.zh-TW.md)）；其餘維持
自架，個人維護才做得起。

## 判斷原則

- **不亂封真人**：資料不足、訊號衝突或模稜兩可 → 挑戰或審核，不直接阻擋。
- **共用網路不是罪證**：宿舍／公司出口要結合身分、內容與共同目標，不能全員連坐。
- **合法 AI 不是敵人**：授權已證明且在範圍內的 agent 不因自動化被重罰；越界失去保護。
- **自動化單獨不定罪**；**老帳號也會被盜**，年齡不能洗白行為突變。
- **每個處置都要有理由**，被誤判者要有申訴管道；分數是風險建議，不是事實宣判。

## VERANTH Pass：授權 AI，帶著責任進社群

**讓 AI 帶著責任，光明正大進社群。**
VERANTH Pass（開放規格：[Community Agent Pass](https://github.com/Alen1115/veranth/blob/main/docs/PASS_SPEC.zh-TW.md)）
是主人發給自己 AI 的通行證：誰負責、能進哪一個社群（一張證只對一個
社群）、能做什麼、不能做什麼、頻率上限、什麼時候到期（預設 30 天）、
怎麼申訴。身分分三級、社群自己選：第一級有人負責（不露身分）、
第二級綁主人在這個社群的帳號（預設；登記檔有寫主人成員編號時，
管理員才知道找誰）、第三級自願公開身分（給官方 AI，永遠不強迫；
只有社群信任的證明者簽了章才算已驗證，否則卡片寫「自稱」）。主人選
三種權限包之一——公開問答、社群助手、官方公告（官方公告還需要
已證明身分或社群明確核准）；管理員選一種模式——開放、一般、嚴格。

證證明的是**授權，不是行為**：行為另外算，同主人的證一起大量加入，
模式觸發後照樣限制（頭一兩個可能先被放行，慢速滴漏可以躲過），
只有截圖或自稱、沒有即時證明，什麼都拿不到。卡片只講事實，最後由
管理員決定；成員標籤和按鈕是給管理員手動套用的文字。沒有中央個資
資料庫，證與撤銷清單留在每個社群自己家。Discord bot 只在**加入時**
看證（選配本機登記檔，預設關閉；證明流程用 `bot/pass-cli.js`——
登記了證但沒有新鮮即時證明，永遠不會建議放行；加入之後權限包和
頻率上限不由 bot 執行）。跑示範看（`npm run example:pass`，需先 clone 倉庫）：同一個
晚上三個 AI 想進 Discord 社群，接著另一張證換到網站論壇驗證。說明：
第三級身分用 `bot/pass-cli.js` 的 `attest` 指令證明（綁定確切的
AI 名字**與權限包**、會到期；社群助手包的證明不能移植到官方公告
包，過期或對不上的證明讀作「自稱」）。7 天觀察期從第一次**驗證
成功**、且回答的是社群發出並登記的挑戰
（`pass-cli challenge --registry --agent-id`）起算，不從登記起算；
自己鑄的／預先簽好的證明會被限制、不會放行。續期保留觀察期；
換主人／AI 鑰匙／社群／權限包／名字時，舊核准、乾淨紀錄、聯絡人
與觀察紀錄重置（違規保留）。⚠️ **Pass 只給 Discord bot 帳號**
（AI 自己的 bot 帳號）：一般（真人）帳號不走 Pass、卡片上沒有
Pass 欄位；查不到 Pass 的 bot 帳號也會明講。老實說，Pass 加入
流程**尚未在真 Discord 端到端驗證**——目前靠單元測試與假測試
覆蓋，先在你自己的私人伺服器試。協同老實話：換鑰匙或分給不同
主人躲不過同批判斷（加入速率＋共同特徵會標記，最高到管理員
親自看），但慢速滴入、間隔超過 10 分鐘、多樣老帳號仍可能躲過，
頭一兩個也可能在模式觸發前先被放行。說明：
[docs/VERANTH_PASS.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/VERANTH_PASS.zh-TW.md)；規格：
[docs/PASS_SPEC.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/PASS_SPEC.zh-TW.md)。

## 合成基準（讀完上面的比例警告再看）

v0.3 固定基準（共 360 帳號；有標籤 330 個，其中問題帳號 172 個，
即佔**有標籤帳號的 52%**；另有 30 個模稜帳號不進 Precision／
Recall，而且 30 個全部被標記為軟挑戰、不是默默放行）：Precision 96.6%、Recall 100.0%、
F1 98.3%、FPR 3.8%、Hard FP 0.0%、負例零阻擋（TP 172 / FP 3 / TN 155 / FN 0）；
慢速與真人代操農場標記率皆 100%（多為挑戰）。人工逐帳號審核負擔 20.6%，
批次審核 45 單位（12.5%，含被盜帳號逐帳號復原審核）。Held-out（換種子＋參數擾動，1080 帳號）：
Precision 97.5%、Recall 99.8%、F1 98.7%、FPR 2.7%；extended held-out x10（3,600 帳號）：Precision 96.0%、Recall 96.6%、FPR 4.4%。本輪弱點修復後誤標只剩 3 人軟挑戰（宿舍真人、稀疏新用戶摩擦大幅下降），Hard FP 仍 0.0%；代價是人工審核負擔上升（被盜帳號改逐帳號復原審核）。可用 `npm run benchmark` 重跑驗證。
方法、分片、校準、消融與錯誤分析見 [BENCHMARK.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/BENCHMARK.zh-TW.md)。
Risk Score 不是機率，只能排序，不能講成「幾 % 是假帳號」。
這些數字的適用範圍：只有完整訊號合成引擎——不是 bot（bot 只看加入
當下公開訊號），也不是真實世界準確率。

### bot 訊號範圍（引用任何 bot 數字前先讀）

Discord bot 只量加入當下的公開特徵：帳號年齡、名字模板、有沒有頭像/
顯示名、加入速度。看不到訊息內容、IP/裝置、誰受益、檢舉成立、活躍
天數；量不到的欄位直接省略，不編造。由此有兩個限制，已用 bot 加入
基準實測（`npm run benchmark` 的 `botJoin` 段，細節見
[BENCHMARK.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/BENCHMARK.zh-TW.md)）：

- **老帳號農場可能全放行。** 12 個 400 天以上老帳號、有頭像、名字多樣，
  每分鐘加入 1 個或每 5 分鐘滴入 1 個，在加入特徵上跟老朋友完全分不出來：
  兩個情境都是 12/12 放行。bot 沒有引擎的完整訊號，也抓不到 100% 農場。
- **純加入特徵最高送管理員親自看（review），不建議阻擋。** 班級、迎新、
  粉絲活動整批加入，在加入特徵上跟 raid 長得一樣（20 個座號新帳號半分鐘
  加入，第 5 個起送審核），所以純加入證據永遠不建議 block。block 需要
  額外實測危害證據（檢舉成立、越界行為、濫用）或更完整的加入後訊號；
  加上危害證據後，同一波模板 raid 確實會升到 block。管理員永遠可以自己
  處置——上限限制的是建議，不是人。

**預期大量加入（活動模式）：** 班級/迎新/粉絲活動前，管理員事前宣告
活動窗，該窗內以「只審核、整批處理」應對：bot 仍逐張貼卡
（60 秒內第 12 個加入起另有湧入摘要），對照預期名單/來源確認後
整批放行。若有啟用選配活動儲存，官方模式可用 `/veranth activity`
登記活動窗與雜湊名單；比對到只降批次分量，**永不自動放行**。
絕不能把加入特徵白名單化，因為農場可以挑你的活動時間混進來。
一旦出現危害證據（垃圾訊息檢舉、越界濫用），立刻離開活動處理。
見 [docs/FAQ.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/FAQ.zh-TW.md)。

### 暫定卡、複評、基準、回饋、活動窗

加入卡標示**（暫定）**，並在 10 分鐘、1 小時、24 小時複評（只存記憶體；
`VERANTH_RECHECK=off` 可關）。後來形成群集時，管理員會收到群集更新卡；
若被標記的人群在 cohort 仍可量測時（10 分鐘階段）看起來是正常集體，
會貼降級／撤回卡，提醒重新考慮或解除限制。1 小時／24 小時 cohort 已
老化出計算範圍，複評只能維持（標示資料不足）或升級——分數變平靜永不
默默撤回警示。沒變化的複評合併成去重摘要，不洗版。複評只貼卡——永遠不踢人、
不封鎖、不禁言、不改身分組。

這些功能的落盤是 opt-in（把 env 設成檔案路徑才跨重開保存，見
[bot/SETUP.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/bot/SETUP.zh-TW.md)），
但處理本身不是：基準永遠在記憶體運作、宣告的活動窗永遠住在記憶體；
只有回饋沒設檔案時完全關閉：

- **每伺服器基準**（永遠在記憶體；`VERANTH_BASELINE_FILE` 讓它落盤）：
  學每個伺服器平常的加入
  節奏。先判斷、後觀察；冷啟動不調整，factor 只乘批次分量——可把放行
  升到挑戰／審核，但永不產生阻擋，也永不把已標記建議降成放行。
- **管理員回饋**（`VERANTH_FEEDBACK_FILE`）：卡片有「確認有問題／真人／
  不確定」按鈕（僅 Manage Server、只記錄不處置），放行者隨機抽查
  （`VERANTH_FEEDBACK_AUDIT_RATE`，預設 5%），`/veranth feedback-stats`
  看每伺服器統計。統計永不自動改門檻。
- **活動窗**（宣告後住在記憶體；`VERANTH_ACTIVITY_FILE` 讓它落盤）：
  用 `/veranth activity` 宣告預期
  活動並附名單（Discord 加入事件不會說用了哪個邀請碼，所以不提供邀請
  比對；座號名單比對加入者使用者名稱／顯示名稱中的座號）。名單只存
  雜湊；比對到的加入只降批次分量，
  **永不自動放行**，同一名單項目重複使用不會一直降。

官方 bot 模式每伺服器的基準／回饋／活動資料以 guild 分開；
`/veranth delete-data`（或移除 bot）刪除該伺服器紀錄。自架模式支援相同
opt-in 檔案與回饋按鈕；slash 指令僅官方模式。由 Muse 撰寫。

## 這版能測什麼

- **六種情境**：預設混合、正常社群、Discord 大量湧入、抽獎農場、授權 AI 代理群、最難的一批（對抗測試）。
- **帳號審核**：搜尋／篩選／排序；點帳號看分數、理由與群集證據。
- **關係圖、政策預設**（保守／平衡（預設）／抓更多）、門檻滑桿即時重算。
- **儀表板裡的申訴與改判**（練習流程，填理由、進頁面稽核紀錄；
  Discord bot 沒有內建申訴／改判，社群要自己跑申訴管道，決定可
  用 SDK 回饋 API 記錄）。
- **匯入匯出**：本機貼 JSON 訊號評分；匯出 JSON／CSV 審核報告。
- **SDK**：`src/` 零依賴引擎、`schemas/`、`examples/`（已發布到 npm，套裝名 `veranth`；無託管 API）。
- **Discord bot（自架）**：`bot/` 是自架、只建議不執行的 bot（不會踢人／封鎖），
  說明見 [bot/README.zh-TW.md](bot/README.zh-TW.md)；尚未在真實大型社群長期驗證，先 shadow 觀察再談處置。
  本機終端機跑法只適合測試；正式用推薦放到雲端 24 小時跑（不用開終端機），
  教學見 [docs/CLOUD_DEPLOY.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/CLOUD_DEPLOY.zh-TW.md)，範例設定檔
  `Dockerfile`／`Procfile`／`render.yaml`／`fly.toml` 在專案根目錄。

bot 現實對照（群集說法）：SDK／儀表板審的是「群集單位」；Discord
bot 是每有人加入貼一張建議卡（附「這波加入」上下文），大量湧入時
再多一張這波的摘要卡，佇列才看得懂（60 秒內第 12 個加入起聚合，每 25 個一張摘要、10 秒內貼出，佇列溢出合併成摘要不默默丟卡）。bot **不是單帳號詐騙偵測器**：
例如一個叫 `freegift1234` 的帳號單獨加入，現在會因詐騙誘餌名字本身
被軟性挑戰（先多驗證，永不封鎖、永不直接送審核——名字單獨證明不了
什麼），但抓單獨詐騙者仍需要訊息／檢舉訊號，而 bot 刻意不讀那些；
管理員還是要靠檢舉與訊息內容自己處置。所有呈現的名字都會檢查
（使用者名稱、顯示名稱、暱稱），一波人共用同一個頭像、同一個顯示
名稱會被當成一個 cohort，不是各自獨立的老朋友。

建議測試順序：切「最難的一批（對抗測試）」看評估區 → 點慢速／真人代操農場看證據 →
點誤標的共用網路真人 → 比較授權／越界／過期 Agent → 看疑似被盜老帳號 →
拉門檻滑桿 → 批准一個申訴查稽核紀錄 → 匯入範例再匯出報告。

回報時請講：哪個帳號判不準、為什麼；漏判還缺什麼證據；哪個理由看不懂；
門檻拉到多少開始不能接受；還缺什麼才能放心用在大社群。

## 怎麼開始用

- 先看[線上示範](https://alen1115.github.io/veranth/home.html)（合成練習資料），或離線玩模擬器：clone 倉庫後雙擊本機的 `simulation/index.html`（10 分鐘；在 GitHub 網頁上點該檔只會看到原始碼，要下載到本機開）。
- 社群管理員：照 [bot/SETUP.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/bot/SETUP.zh-TW.md) 自架 bot，先 shadow 只建議觀察；
  ⚠️ 建議卡有成員名稱、分數和理由，只能放在私人頻道，絕對不要用
  `#general` 這類公開頻道。老實說，程式只證明 `@everyone` 被明確
  拒絕「看頻道」（並印出被允許看的身分組清單）；它證明不了只有
  管理員看得到，啟動前請管理員自己確認誰有被允許的身分組。
  正式用放雲端，見 [docs/CLOUD_DEPLOY.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/CLOUD_DEPLOY.zh-TW.md)。
- 開發者：[docs/QUICKSTART.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/QUICKSTART.zh-TW.md) → [docs/DEVELOPER.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/DEVELOPER.zh-TW.md) → [docs/API.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/API.zh-TW.md)。

## 授權與維護

**Apache-2.0 開源**，見 [LICENSE](LICENSE) 與 [NOTICE](NOTICE)：可以自由使用、
修改、商用，保留授權與署名即可；VERANTH 名稱與 logo 不授予冒充官方的權利。
維護節奏、版本政策與停更政策（個人維護、盡力而為、歡迎 fork）見
[docs/MAINTENANCE.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/MAINTENANCE.zh-TW.md)；安全通報見 [SECURITY.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/SECURITY.zh-TW.md)。
本專案不收款、不簽約；簽約、付費、合作邀約一律不理。程式碼純開源；
唯一的託管部分是已上線的官方託管 bot，免費跑在免費主機上（見
[docs/OFFICIAL_BOT.zh-TW.md](docs/OFFICIAL_BOT.zh-TW.md)）。

## 常見問題（先看這裡，省得猜）

完整白話問答（誤封、隱私、資料放哪、收費、AI 代理、申訴、雲端、開源狀態，
中英摘要）：[docs/FAQ.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/FAQ.zh-TW.md)。先講最常被問的六題：

- **它會自動封人嗎？** 不會。預設 shadow mode 只給建議卡與理由，
  程式裡沒有踢人／封鎖功能，最後決定永遠是管理員。
- **96.6% 是真實準確率嗎？** 不是。那是問題帳號佔**有標籤帳號 52%** 的合成基準；
  真實比例 1% 時換算精確率約 21.0%（見上方比例警告）。
- **要花錢／要裝東西嗎？** 看畫面雙擊 HTML 就好、免費；
  跑範例要 Node.js 20+（bot 要 22+），零外部依賴；從複製（clone）下來的倉庫跑不用 `npm install`（把 SDK 裝進自己專案則是上面的 `npm install veranth`）。
  在自己機器自架免費；bot 放雲端平台超出免費方案可能要付費。
- **bot 要一直開著電腦嗎？** 本機終端機只適合測試；正式用放雲端
  24 小時跑，見 [docs/CLOUD_DEPLOY.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/CLOUD_DEPLOY.zh-TW.md)。
- **真人被誤判怎麼辦？** 挑戰是軟性處置（延遲權限／額外驗證等，
  不是封鎖）。申訴／改判是儀表板練習加 SDK 回饋、不是 bot 內建，
  社群要自己提供申訴管道；共用宿舍網路不連坐。
- **現在能公開用／商用嗎？** 可以。Apache-2.0 開源，保留授權與署名即可，
  見「授權與維護」。

## 術語白話表

| 術語 | 白話 |
|---|---|
| Precision（精確率） | 被標記的人裡真的有問題的比例；假帳號越少，這數字越低 |
| Recall（召回） | 真有問題的人裡被抓到的比例 |
| FPR | 正常人被誤標的比例；1.9% ≈ 每 1000 名正常新成員約 19 人被挑戰 |
| Hard FP | 正常人被建議「審核／阻擋」的比例（挑戰不算） |
| Flagged / Human Review / Batch Review Burden | 被標記比例／需逐帳號人工看的比例／合併群集後實際要看的單位比例 |
| Shadow mode | 只給建議、不執行；管理員做最後決定 |
| Challenge（挑戰） | 軟性處置：延遲權限／額外驗證／限速／觀察，不是封鎖、不是 CAPTCHA |
| Held-out | 換種子與參數的合成測試；仍是同一生成器，不代表真實泛化 |
| 改判（override） | 管理員不照建議、改成自己決定的處置（要填理由；儀表板／SDK，不是 bot 功能） |
| Benchmark（基準測試） | 用固定合成資料重跑評分、看數字有沒有變差的檢查；不是真實準確率 |
| Fail-open（出錯先放行） | 系統出錯時先放行並記錄，不亂封真人；相反的 fail-closed 是出錯先送管理員親自看（review），不是直接阻擋 |
| 群集（cluster） | 一群一起行動的帳號（同時加入、做同樣的事）；管理員整群一起審，不用逐個看 |
| 假名化 | 用雜湊代號代替原始識別碼；仍可能被反推，不等於匿名 |

## 文件與交付狀態

- 品牌資產（logo A 黑底／白底／單色／透明、分享圖、展示示意圖、使用守則）：
  [assets/README.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/assets/README.zh-TW.md)，瀏覽器開 `assets/logo-preview.html` 看品牌頁。
- 版本紀錄：[CHANGELOG.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/CHANGELOG.zh-TW.md)（最新在上）。
- 全部文件地圖：[docs/INDEX.zh-TW.md](https://github.com/Alen1115/veranth/blob/main/docs/INDEX.zh-TW.md)。
- 授權：[LICENSE](LICENSE)（Apache-2.0）與 [NOTICE](NOTICE)（署名 Muse）。

## 社群

加入 [VERANTH Discord 社群](https://discord.gg/54aWSUnhWD)，看最新
更新、提問與討論。這個邀請只是社群伺服器，不是官方 bot 邀請；
官方 bot 邀請見上方說明。

## 署名

VERANTH 由 Muse 撰寫（Built with Muse）——程式碼、文件與介面皆然。
