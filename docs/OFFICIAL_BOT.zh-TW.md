# VERANTH 官方 bot — 安裝說明（草稿，尚未公開）

> 由 Muse 撰寫（Built with Muse）。
>
> [文件總覽](INDEX.zh-TW.md) · [README（繁體中文）](../README.zh-TW.md) · [隱私政策草稿](PRIVACY.zh-TW.md) · [服務條款草稿](TERMS.zh-TW.md) · [English](OFFICIAL_BOT.md)

> ⚠️ **尚未公開——這一頁現在沒有任何東西可以裝。** 官方（託管）版
> VERANTH bot 模式程式已就緒但**尚未上線：沒有公開邀請連結、還沒有
> 註冊任何雲端主機，也還沒決定上線時間或形式**（沒有在辦邀請制
> 試用），下面流程也尚未在真 Discord 端到端驗證。 這份
> 草稿是讓預定的安裝方式能在公開前先被檢查。今天有人傳給你
> 「VERANTH 官方 bot」邀請，那不是官方的——不要加（見
> [TERMS.zh-TW.md](TERMS.zh-TW.md) 的冒充提醒）。
>
> 現在就想在伺服器裝 bot？**請自架**——這條路今天就能走：
> [../bot/SETUP.zh-TW.md](../bot/SETUP.zh-TW.md)。

## 邀請連結

**今天這裡沒有任何邀請連結可公布。**官方 bot 若真的上線，唯一的
官方邀請連結會在那時公布在本倉庫。這份草稿故意不放任何可能被誤認
為真邀請的連結，因為那會招來冒充。

上線後，唯一的官方邀請連結會是本倉庫
（https://github.com/Alen1115/veranth）公布的那個。收到任何連結，
點之前先回這一頁核對，並檢查它要求的權限（下一節）。

## 安裝方式（草稿）：3 步

> 下面的 `/veranth` 指令已在本倉庫實作（`VERANTH_MODE=official`）並有自動化測試，但**尚未在真 Discord 端到端驗證**，公開前可能改變。

### 第 1 步——邀請 bot

打開官方邀請連結（公布後），選你的伺服器，確認權限。你需要有在
該伺服器加 bot 的權限。

### 第 2 步——建一個私人管理員頻道

建一個只有管理員看得到的頻道（例如 `#veranth-cards`）：

- `@everyone`：**看頻道（View Channel）✕ 拒絕**。
- 你的管理員／審核身分組：**看頻道 ✓ 允許**、**傳送訊息 ✓ 允許**、
  **嵌入連結 ✓ 允許**。
- 把 bot 本身也加進這個頻道，給同樣三個允許。

建議卡會寫新加入者的名字和分數，所以這個頻道必須保持私人。老實
說，程式只能檢查 `@everyone` 被明確拒絕「看頻道」（並印出被允許
的身分組）；它證明不了只有管理員看得到——誰有被允許的身分組，
由你自己負責確認。頻道若之後改成公開，整段卡片歷史都會被看見，
先清空再改。

### 第 3 步——執行 `/veranth setup`

在你的伺服器執行 `/veranth setup` 指令（已實作，尚未在真 Discord
端到端驗證），選：

1. 第 2 步的私人管理員頻道，以及
2. 卡片語言：**英文（預設）**或**繁體中文**。語言是每個伺服器
   各自選的，之後重跑 setup 就能改。

設定完成後，每個新加入會在該頻道產生一張建議卡。原本的舊成員
不會被掃描，設定之前的加入也不會出現。bot 只給建議、永遠不踢人
不封鎖，最後決定永遠是管理員。

## 權限說明（只要最少的）

| 權限 | bot 為什麼需要 |
|---|---|
| 看頻道（View Channels） | 看加入事件與你選的管理員頻道 |
| 傳送訊息（Send Messages） | 貼建議卡 |
| 嵌入連結（Embed Links） | 建議卡是嵌入格式，沒這個權限卡顯示不出來 |

bot **不要求**系統管理員（Administrator）、踢出成員（Kick
Members）或封鎖成員（Ban Members），你也不要給。如果邀請頁要求
超過上面三個權限，停下來——那不是預定的官方 bot。

## 停用與刪資料

- **暫停：** 拿掉 bot 對管理員頻道的存取，或把 bot 移出伺服器
  （見下）。沒有頻道它就貼不了卡。
- **完全停止：** 把 bot 移出（踢出）你的伺服器。收集立刻停止，
  你的 guild 設定會被刪除——確切保留與刪除什麼見
  [隱私政策草稿](PRIVACY.zh-TW.md)。
- **刪已存資料但保留 bot：** 執行 `/veranth delete-data` 指令
  （需要「管理伺服器」權限）。它會刪除這個 guild 的設定、記憶體
  加入紀錄、基準彙總、活動窗與回饋標籤（會留一個雜湊刪除標記，
  避免舊回饋按鈕讓標籤復活；重新 `/veranth setup` 會清掉它）。
  之後要重跑 `/veranth setup`，卡片才會恢復。`/veranth disable`
  是暫停不刪設定；`/veranth status` 看目前設定。
- **已貼出的卡**會留在管理員頻道，直到管理員刪除；移出 bot
  不會刪掉它們。

## VERANTH Pass 不在官方版第一版裡

官方版第一版只做加入建議。**VERANTH Pass**（讓經授權的 AI 帶著
責任進社群、出事知道找哪位主人）**不包含**在內。需要 Pass 請
自架 bot，並看 [VERANTH_PASS.zh-TW.md](VERANTH_PASS.zh-TW.md)。
Pass 也尚未在真 Discord 端到端驗證——先在你自己的私人伺服器試，
不要直接用在正式社群。

## 官方版 vs. 自架版

| | 官方版（尚未上線，形式未定） | 自架版（現在就能用） |
|---|---|---|
| 狀態 | **尚未公開**；無邀請連結、無已註冊雲端主機 | 今天就能從本倉庫取得 |
| 安裝 | 邀請 → 私人頻道 → `/veranth setup`（草稿） | 自己建 Discord bot、保管鑰匙、自己跑：[../bot/SETUP.zh-TW.md](../bot/SETUP.zh-TW.md) |
| 誰在跑 | VERANTH 營運者的主機 | 你的電腦或你的雲端帳號（雲端可能付費：[CLOUD_DEPLOY.zh-TW.md](CLOUD_DEPLOY.zh-TW.md)） |
| 費用 | 尚未決定上線或收費；未來若提供託管，會在加入前講清費用，且可能中斷、改版或結束 | 軟體免費；你選的主機費用你自己付 |
| 加入資料去哪 | 營運者主機，依 [PRIVACY.zh-TW.md](PRIVACY.zh-TW.md) | 留在你手上；什麼都不送到營運者那裡 |
| 語言 | 每個 guild 在 setup 選（預設英文／繁體中文） | `VERANTH_LOCALE` 設定（預設英文／`zh-TW`） |
| VERANTH Pass | 第一版沒有 | 有（尚未真 Discord 驗證） |
| 權限 | 只看頻道／傳送訊息／嵌入連結 | 同樣三個；永遠不要系統管理員／踢人／封鎖 |
| 行為 | 只給建議；永遠不踢人不封鎖 | 只給建議；永遠不踢人不封鎖 |

## 依賴它之前先知道

- 分數不是判決，bot 不保證抓到所有假帳號——老帳號農場可能通過，
  真新人也可能被誤標。先讀 [README](../README.zh-TW.md) 的誠實
  限制與[服務條款草稿](TERMS.zh-TW.md)。
- 保留你原本的管理做法；未來託管服務可能停機、改版或結束，本草稿
  不承諾提前通知期。
- 對被你處置的人提供申訴管道。申訴由你社群自己的管道處理，
  不是 bot 內建功能。

由 Muse 撰寫（Built with Muse）。

## 給營運者：跑官方模式（尚未公開）

官方模式已在本倉庫實作，但**尚未上線**：沒有註冊雲端、沒有公開邀請連結。
私下測試時只設這些環境變數（鑰匙絕不進倉庫）：

```text
DISCORD_BOT_TOKEN=<官方 bot 鑰匙，只放主機上>
VERANTH_MODE=official
VERANTH_GUILD_STORE_FILE=./veranth-guilds.json
# 選配：營運者預設語言（log 與首次設定用）
#VERANTH_LOCALE=en
```

- 官方模式不要設 `VERANTH_GUILD_ID`／`VERANTH_ADMIN_CHANNEL_ID`、Pass
  登記檔／模式或記憶檔——設了 bot 會拒絕啟動（Pass 不在官方版第一版）。
- 營運者選配儲存，沒設檔案變數就關閉：`VERANTH_BASELINE_FILE`、
  `VERANTH_FEEDBACK_FILE`（加 `VERANTH_FEEDBACK_AUDIT_RATE`）、
  `VERANTH_ACTIVITY_FILE`；沒設時基準／活動只放記憶體、回饋標籤關閉。
  `VERANTH_RECHECK=off` 可關暫定卡複評（預設開）。
- 每個伺服器的管理員用 `/veranth setup` 設定自己的私人頻道與語言；設定
  存在主機上的 guild 設定檔。記得備份；同一個檔案只能跑**一個** bot 程序。
- 官方 bot 用專屬的 Discord 應用程式：啟動時會為該應用程式註冊全域
  `/veranth` 指令，會取代它其他全域指令。
- 公開前必須：決定並公布上線形式、[PRIVACY.zh-TW.md](PRIVACY.zh-TW.md)
  的聯絡方式、log 保存期限、主機與地區，並在真 Discord 驗證完整流程。
