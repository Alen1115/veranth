# VERANTH 官方 bot — 安裝說明

> 由 Muse 撰寫（Built with Muse）。
>
> [文件總覽](INDEX.zh-TW.md) · [README（繁體中文）](../README.zh-TW.md) · [隱私政策](PRIVACY.zh-TW.md) · [服務條款](TERMS.zh-TW.md) · [English](OFFICIAL_BOT.md)

> ✅ **已上線，免費。**官方託管 VERANTH bot 在 Bot-Hosting.net
> 免費方案 24 小時運作，你自己的電腦關機也沒關係。免費主機可能
> 中斷、變慢或結束服務，請保留原本的管理做法。加入不需要終端機、
> 不需要鑰匙、不用付錢。
>
> 想把加入資料留在自己機器上？**請自架**：
> [../bot/SETUP.zh-TW.md](../bot/SETUP.zh-TW.md)。

## 邀請連結

[**把官方 VERANTH bot 加進你的伺服器**](https://discord.com/oauth2/authorize?client_id=1586463576959221974&permissions=19456&scope=bot%20applications.commands)

這是唯一官方邀請連結，公布在本倉庫
（https://github.com/Alen1115/veranth）。它要求 `permissions=19456`：
看頻道＋傳送訊息＋嵌入連結，外加 `/veranth` 需要的 `bot` 與
`applications.commands` 範圍。任何邀請若要求系統管理員、踢出成員、
封鎖成員或其他額外權限，停下來——那不是預定的官方 bot。名字和
頭像誰都能抄，連結先回這一頁核對。

## 安裝方式：3 步

### 第 1 步——邀請 bot

打開上面的官方邀請連結，選你的伺服器，確認三個權限。你需要有
「管理伺服器」權限（或系統管理員）才能加入並設定 bot。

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

在你的伺服器執行 `/veranth setup channel:#你的私人頻道`
（可加 `locale:English` 或 `locale:繁體中文`），選：

1. 第 2 步的私人管理員頻道，以及
2. 卡片語言：**英文（預設）**或**繁體中文**。語言是每個伺服器
   各自選的，之後重跑 setup 就能改。

setup 成功回覆會列出到底誰看得到那個頻道（被允許的身分組、管理員
身分組、個別被允許的成員）——請看完並確認他們都是審核人員，
特別是如果有一個很大的身分組被允許看。

設定完成後，每個新加入會在該頻道產生一張建議卡。原本的舊成員
不會被掃描，設定之前的加入也不會出現。bot 只給建議、永遠不踢人
不封鎖，最後決定永遠是管理員。

## 不知道從哪開始？`/veranth help`

伺服器裡任何人都能跑 `/veranth help`——不用管理員權限，還沒設定
或暫停中也能用。它會私下回覆（只有你看得到）：VERANTH 是什麼、
3 步設定、全部指令的白話說明，以及示範、文件、支援社群與
GitHub 連結。其他 `/veranth` 指令仍需要「管理伺服器」或
「管理員」，bot 每次都會自己檢查；在 Discord 清單裡看得到指令
不代表有權限。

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
  [隱私政策](PRIVACY.zh-TW.md)。
- **刪已存資料但保留 bot：** 執行 `/veranth delete-data` 指令
  （需要**「管理員」權限**——破壞性動作、setup 後更改管理員頻道、
  官方公告權限包的變更都需要「管理員」；只有「管理伺服器」只夠做
  日常 setup／status 與另外兩種簡單 Pass 權限包）。它會刪除這個 guild 的設定、簡單 Pass、記憶體
  加入紀錄、基準彙總、活動窗與回饋標籤（會留一個雜湊刪除標記，
  避免舊回饋按鈕讓標籤復活；重新 `/veranth setup` 會清掉它）。
  之後要重跑 `/veranth setup`，卡片才會恢復。`/veranth disable`
  是暫停不刪設定；`/veranth status` 看目前設定。
- **setup 是加入開關**（由 Muse 撰寫）：`/veranth feedback`、
  `feedback-stats`、`activity`、`activity-clear`、`pass`（發證）只在
  跑過 `/veranth setup` 且伺服器未停用時能用。未設定、暫停中或
  `delete-data` 之後，它們不儲存也不讀取任何資料。暫停中有兩個
  安全例外：`/veranth pass-list` 與 `/veranth pass-revoke` 停用時
  仍可用，被盜 bot 的 Pass 不必先重開卡片就能撤銷（撤銷官方公告
  Pass 仍需 Administrator）。
- **活動名單重置**（由 Muse 撰寫）：座號／名字名單是任何人都能
  冒用的宣稱、不是秘密，優先用帳號 ID 名單。座號被別人先佔走
  時，`/veranth activity-clear roster-only:true`（Manage Server）
  只清已佔座號追蹤，讓真成員能重新宣稱，不刪活動窗。
- **已貼出的卡**會留在管理員頻道，直到管理員刪除；移出 bot
  不會刪掉它們。
- **進行中的工作不能把關閉 undo 回來**（由 Muse 撰寫）：每個伺服器
  有一個 generation（世代）計數器。`/veranth disable`、
  `/veranth delete-data`、把 bot 移出、以及每次成功的
  `/veranth setup` 都會推進它。在那之前開始、還沒完成的 setup
  （還在檢查頻道）、還在貼卡佇列裡等的卡、排隊溢出或爆量摘要、
  以及待執行的延遲複評，都會被捨棄，不會在事後才貼出或存檔——
  就算中間又重新 setup 也一樣。只有在那一刻已經送到 Discord 的
  請求無法收回。

## 簡單 Pass：選 bot、選權限包，完成

跑完 `/veranth setup` 後，有「管理伺服器」權限的管理員可用一個指令
發**簡單 Pass**：

1. 先把 AI bot 帳號邀請進伺服器。
2. 打 `/veranth pass`。
3. 選 **bot** 與一個**權限包**：**公開問答**、**社群助手**或
   **官方公告**。
4. 可選**天數**（預設 30 天，最多 90 天），送出指令。

就這樣——不用終端機、鑰匙或檔案。執行指令的管理員會被記錄為這個
bot 在**本伺服器**的負責管理員。權限包選項本身就寫明意思（公開
問答：公開回答，不能私訊或貼連結；社群助手：公開回覆與連結，
不能私訊；官方公告：發布公告與公開回覆）。**官方公告另外需要
「管理員」權限**——只有「管理伺服器」不夠，因為它能讓 bot 看
起來像伺服器的官方聲音；另外兩種有「管理伺服器」就夠。

- **續發**：同一個負責管理員對同一個 bot 用同一個權限包再跑
  `/veranth pass`，剩下的天數保留、新天數往後加，**上限是從今天起
  90 天**：提早續發不浪費剩餘時間，*除非*被上限裁掉——例如剩
  80 天再加 30 天會變 90 天、不是 110 天，回覆會明講有裁切。
  一個 guild 最多 **100 張有效簡單 Pass**；超過會被拒絕，要等
  一張到期或被撤銷。
- **換發**：選不同權限包、或由不同管理員發證，新 Pass 從今天
  起算；回覆會寫明取代了哪個權限包、哪位負責管理員、原本到期日。
- **查詢**：`/veranth pass-list` 依快到期排序列出有效 Pass 並標出
  7 天內到期的（`/veranth status` 也會標）；
  `/veranth pass-list bot:<@bot>` 查單一 bot 的權限包、負責
  管理員與到期日。清單回覆會截斷到 Discord 訊息上限（約 1,950 字）
  並在截斷時明講——Pass 很多時請逐一查單一 bot，不要以為整份
  清單都塞得下。沒有主動推播提醒——請在到期前自己查。
- **撤銷**：`/veranth pass-revoke` 立即結束一張 Pass；回覆會確認
  結束的是哪個權限包、誰的責任。

誠實限制：簡單 Pass 是綁定確切 Discord bot 帳號的本伺服器管理員
發證紀錄，**不是**可攜式簽章 [VERANTH Pass](VERANTH_PASS.zh-TW.md)，
不證明官方身分，不執行權限包、不改 Discord 身分組。VERANTH 只建議；
行為仍會被判斷，名字像官方仍會警告，除非管理員刻意選官方公告。
可攜式簽章 Pass 仍是自架，且尚未在真 Discord 端到端驗證。

## 官方版 vs. 自架版

| | 官方版（已上線，免費） | 自架版（現在就能用） |
|---|---|---|
| 狀態 | **已上線**於 Bot-Hosting.net 免費方案；邀請連結在上方 | 今天就能從本倉庫取得 |
| 安裝 | 邀請連結 → 私人頻道 → `/veranth setup` | 自己建 Discord bot、保管鑰匙、自己跑：[../bot/SETUP.zh-TW.md](../bot/SETUP.zh-TW.md) |
| 誰在跑 | VERANTH 營運者，Bot-Hosting.net 免費方案 | 你的電腦或你的雲端帳號（雲端可能付費：[CLOUD_DEPLOY.zh-TW.md](CLOUD_DEPLOY.zh-TW.md)） |
| 費用 | 免費；免費主機可能中斷、改版或結束 | 軟體免費；你選的主機費用你自己付 |
| 加入資料去哪 | 營運者主機，依 [PRIVACY.zh-TW.md](PRIVACY.zh-TW.md) | 留在你手上；什麼都不送到營運者那裡 |
| 語言 | 每個 guild 在 setup 選（預設英文／繁體中文） | `VERANTH_LOCALE` 設定（預設英文／`zh-TW`） |
| VERANTH Pass | 簡單 Pass：`/veranth pass` 選 bot＋權限包 | 可攜式簽章 Pass（尚未真 Discord 驗證） |
| 權限 | 只看頻道／傳送訊息／嵌入連結 | 同樣三個；永遠不要系統管理員／踢人／封鎖 |
| 行為 | 只給建議；永遠不踢人不封鎖 | 只給建議；永遠不踢人不封鎖 |

## 依賴它之前先知道

- 分數不是判決，bot 不保證抓到所有假帳號——老帳號農場可能通過，
  真新人也可能被誤標。先讀 [README](../README.zh-TW.md) 的誠實
  限制與[服務條款](TERMS.zh-TW.md)。
- 保留你原本的管理做法；免費主機可能停機、改版或結束，
  不保證可用時間。
- 對被你處置的人提供申訴管道。申訴由你社群自己的管道處理，
  不是 bot 內建功能。

由 Muse 撰寫（Built with Muse）。

## 給營運者：跑官方模式

公開官方 bot 在 Bot-Hosting.net 免費方案跑這個模式。營運者必須
每 4 天手動續約免費方案，否則 bot 會被暫停。自己跑官方模式時
只設這些環境變數（鑰匙絕不進倉庫）：

```text
DISCORD_BOT_TOKEN=<官方 bot 鑰匙，只放主機上>
VERANTH_MODE=official
VERANTH_GUILD_STORE_FILE=./veranth-guilds.json
# 選配：營運者預設語言（log 與首次設定用）
#VERANTH_LOCALE=en
```

- 官方模式不要設 `VERANTH_GUILD_ID`／`VERANTH_ADMIN_CHANNEL_ID`、Pass
  登記檔／模式或記憶檔——設了 bot 會拒絕啟動（簡單 Pass 存在 guild 設定檔；可攜式簽章登記檔只供自架）。
- 營運者選配儲存，沒設檔案變數就關閉：`VERANTH_BASELINE_FILE`、
  `VERANTH_FEEDBACK_FILE`（加 `VERANTH_FEEDBACK_AUDIT_RATE`）、
  `VERANTH_ACTIVITY_FILE`；沒設時基準／活動只放記憶體、回饋標籤關閉。
  `VERANTH_RECHECK=off` 可關暫定卡複評（預設開）。
- 每個伺服器的管理員用 `/veranth setup` 設定自己的私人頻道與語言；設定
  存在主機上的 guild 設定檔。記得備份；同一個檔案只能跑**一個** bot 程序。
- 官方 bot 用專屬的 Discord 應用程式：啟動時會為該應用程式註冊全域
  `/veranth` 指令，會取代它其他全域指令。
- 主機、聯絡方式或 log 處理改變時，同步更新
  [PRIVACY.zh-TW.md](PRIVACY.zh-TW.md)；每 4 天續約免費主機。
