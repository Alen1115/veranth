# 常見問題 FAQ（白話版）

> [文件總覽](INDEX.zh-TW.md) · [README（繁中）](../README.zh-TW.md) · [品牌資產](../assets/README.zh-TW.md)

先講狀態：VERANTH 是**開源（Apache-2.0）、免費自架**（雲端平台可能收費，見第 5 題）。
預設是只建議模式（shadow mode）：只給建議和理由，不執行任何處置，
最後決定永遠是人。由 **Muse** 撰寫（Built with Muse）。

每題先中文白話，後面一行英文摘要。

## 1. 它會自動封人嗎？真人被誤封怎麼辦？

不會。程式裡沒有踢人／封鎖功能，它只貼建議卡給管理員看，
管理員決定要不要動手。就算建議錯了，被標記的人通常先遇到的是
「挑戰」這種軟性處置（延遲權限、額外驗證、限速、觀察），不是封鎖，
而且有申訴與改判路徑（見第 7 題）。資料不足、訊號衝突時，
原則是先挑戰或審核，不直接建議阻擋。

*EN: It never bans anyone. There is no kick/ban code path — it only posts
recommendation cards, and a moderator always decides.*

## 2. 96.6% 是真實準確率嗎？

不是。那是合成練習資料的數字，裡面問題帳號佔**有標籤帳號的 52%**，比真實社群高很多。
把同樣的數字換算到真實一點的比例：問題帳號佔 1% 時，被標記的人裡
真的有問題的只剩約 21.0%；每 1000 名正常新成員約 19 人會被挑戰
（軟性處置，不是封鎖）。所以它才預設只建議、不執行。
合成基準共 360 帳號，有標籤 330 個（問題帳號 172 個），另有 30 個
模稜帳號不進精確率／召回分母、且全部被標記為軟挑戰，不是默默放行；
所以 96.6% 不是「加入的人 96.6% 都判對」。完整換算見
[../BENCHMARK.zh-TW.md](../BENCHMARK.zh-TW.md)「先講比例」。

*EN: No. 96.6% is a synthetic benchmark at a 52% problem-account rate among labeled accounts;
at a realistic 1% rate the same figures imply about 21.0% precision.*

## 3. 它會看我的訊息嗎？隱私怎麼辦？

不看私訊、不看訊息內容、不收證件、不做人臉／生物辨識、不要求真名。
它看的是加入／註冊當下的訊號：帳號年齡、加入節奏、名字是不是同一個
模板、是不是一群人同時湧入這類。Discord bot 版只看加入時的公開資料。
識別碼（IP、裝置等）先雜湊成代號再用；雜湊是假名化，不等於完全匿名，
這點文件有老實寫。建議卡會留在你的私人管理員頻道直到你刪掉（老實說，
程式只證明 `@everyone` 被明確拒絕「看頻道」並印出被允許看的身分組
清單；證明不了只有管理員看得到，誰有被允許身分組由管理員確認）——
頻道若改成公開，完整歷史都會曝光，改公開前先清頻道。細節見
[PRIVACY_SECURITY.zh-TW.md](PRIVACY_SECURITY.zh-TW.md)。

*EN: No message content, no DMs, no ID documents, no biometrics.
It uses join-time signals only, with identifiers hashed first.*

## 4. 資料放在哪裡？會上傳到哪裡嗎？

儀表板／SDK 不上傳任何東西。官方託管 bot 已上線、免費（見
[OFFICIAL_BOT.zh-TW.md](OFFICIAL_BOT.zh-TW.md)）；若你用它，只有
[PRIVACY.zh-TW.md](PRIVACY.zh-TW.md) 列的加入訊號會送到它的免費主機。
儀表板是離線單檔，匯入的資料只在你自己的瀏覽器裡評分。bot「只放
記憶體」要修正：預設加入 cohort 放 RAM、重開就忘，但建議卡（成員
名稱、分數、理由）會留在你的 Discord 管理員頻道直到你刪掉，
終端機／雲端紀錄會留 bot 印過的東西，選配記憶檔（預設關閉）會在
你機器上保留最小加入特徵，選配基準／回饋／活動儲存會保留每伺服器
彙總、標籤與雜湊名單，選配 Pass 登記檔與狀態檔會保留證、證明、
撤銷與首次見到紀錄。請訂卡片與紀錄的刪除習慣（見
[MAINTENANCE.zh-TW.md](MAINTENANCE.zh-TW.md)）。匯出的審核報告是
檔案，放在你手上，請比照個資等級保管。練習資料全部是合成的，
沒有真實用戶資料。

*EN: The official bot is live and free; only listed join signals go to
its free host. Cards, logs, and opt-in stores persist where the bot runs.*

## 5. 要花錢嗎？之後會收費嗎？

軟體本身免費：看畫面雙擊 HTML 就好，跑範例只要 Node.js，零外部依賴。
官方託管 bot 免費、不向本專案付款，也沒有付費版。一個誠實的例外：自架 bot 放雲端平台 24 小時
跑，超出該平台免費方案可能要付費給平台（不是付給 VERANTH），見
[CLOUD_DEPLOY.zh-TW.md](CLOUD_DEPLOY.zh-TW.md)。簽約、付費、合作
邀約一律不理，不會偷偷開始扣錢。

*EN: The official hosted bot is free; no payments and no paid tier.*

## 6. AI 代理（agent）會被當假帳號打嗎？

不會——這正是它要分辨的其中一件事。經授權、且在授權範圍內做事的
AI 代理，不會只因為「是自動化」就被重罰；但如果它越界（做授權外
的事），保護就消失，跟一般帳號一樣被挑戰或審核。自動化本身不定罪，
要看有沒有授權、行為合不合理。

*EN: Authorized, in-scope AI agents are not punished for being automated;
out-of-scope behavior loses that protection.*

## 7. 被誤判了，怎麼申訴？

設計上要有真的有人看的申訴管道：被限制的人要知道自己被限制什麼、
多久、理由類別（例如「新帳號＋與一群帳號同時加入」），但不公開
標籤他是假帳號；申訴成立就解除限制、修正或刪除錯誤標籤，
管理員改判要填理由，全部進稽核紀錄。挑戰類軟性限制本身也要有
自動解除期限，見 [CHALLENGE_MENU.zh-TW.md](CHALLENGE_MENU.zh-TW.md)。
申訴與改判**不是 Discord bot 內建功能**：先在離線儀表板練習、用 SDK 回饋 API 記錄決定，社群要自己給成員一個真的申訴管道（表單或能私訊的管理員）。

*EN: Flagged users get a reason category and a real appeal path;
a successful appeal clears the label, and overrides are audited.*

## 8. bot 要一直開著我的電腦嗎？可以放雲端嗎？

本機終端機跑法只適合測試。正式用建議放雲端 24 小時跑，不用一直開著
電腦，教學見 [CLOUD_DEPLOY.zh-TW.md](CLOUD_DEPLOY.zh-TW.md)（有免費方案的步驟）。
bot 的鑰匙只放在你自己的雲端／電腦設定裡，不要傳給任何人，
也不要寫進程式碼。雲端是「你自己的」雲端帳號。也可以完全不用
自己託管：[官方託管 bot](https://discord.com/oauth2/authorize?client_id=1586463576959221974&permissions=19456&scope=bot%20applications.commands) 已上線、免費——邀請它、建私人
管理員頻道、執行 `/veranth setup`（見 [OFFICIAL_BOT.zh-TW.md](OFFICIAL_BOT.zh-TW.md)）。
不知道從哪開始？任何人都能在伺服器跑 `/veranth help`——私下回覆
設定步驟、全部指令與支援連結，不用管理員權限。

*EN: Local terminal runs are for testing; for real use, deploy the
self-hosted bot to your own cloud account, or use the live free
official bot.*

## 9. 共用宿舍／公司網路，會不會全員連坐？

設計上不會。共用網路本身不是罪證，要結合身分、行為與共同目標一起看：
範例裡 12 個協同帳號被建議阻擋，同批的 2 名共用宿舍網路真人被放行。
老實說殘差還在：合成基準裡共用網路真人仍有少數會被挑戰（軟性處置），
所以才需要申訴路徑，不能看到標記就封。

*EN: Shared dorm/company networks are not guilt by association;
the example allows the 2 shared-network real users while flagging the raid.*

## 10. 現在開源了嗎？我可以公開用或商用嗎？

可以。VERANTH 以 **Apache-2.0** 開源，見 [../LICENSE](../LICENSE) 與
[../NOTICE](../NOTICE)：可以公開使用、修改、商用，保留授權與署名
（由 Muse 撰寫）即可；VERANTH 名稱與 logo 不能拿來冒充官方。
詳細使用步驟見 [QUICKSTART.zh-TW.md](QUICKSTART.zh-TW.md)。

*EN: Yes — Apache-2.0 open source; public and commercial use allowed
with license and attribution kept.*

## 11. 一整個班級／迎新／粉絲活動要同時加入，活動模式怎麼做？

事前向管理員宣告活動窗（什麼時候、大約多少人、從哪個來源/名單來）。
活動窗內 bot 仍逐張貼卡，60 秒內第 12 個加入起另有湧入摘要——
座號班級半分鐘整批加入，大約第 5 個起送審核——整批處理：對照
預期名單/來源確認後一起放行。若有啟用選配活動儲存，官方模式可用
`/veranth activity` 登記活動窗與雜湊名單；比對到只降批次分量，
永不自動放行。（Discord 加入事件不會說用了哪個邀請碼，所以不提供
邀請比對；座號名單比對加入者名稱中的座號。）
純加入特徵永遠不建議阻擋，所以合法集體不會只因一起加入就被建議
block。活動模式是管理員流程，**不是**自動放行開關：絕不能把加入
特徵白名單化、也不能為了活動把 bot 關掉，因為農場可以挑你的活動
時間混進來。一旦出現危害證據（垃圾訊息檢舉、越界濫用），該帳號
立刻離開活動處理，改依危害判斷。

*EN: Declare the event window in advance, batch-verify the cluster
card against the expected roster/source, and never auto-allow join
traits — a farm can time itself to your event.*

## 12. bot 抓得到老帳號農場嗎？

常常抓不到，文件明講。bot 只看加入當下公開特徵（帳號年齡、呈現
名字模板與詐騙字眼、頭像、加入速度），看不到訊息內容、IP/裝置、
誰受益、檢舉。12 個 400 天以上老帳號、頭像各不相同、呈現名字多樣，
每分鐘加入 1 個或每 5 分鐘滴入 1 個，跟老朋友完全一樣，可能全
放行（bot 加入基準實測，`npm run benchmark`）。以前會漏掉的那種
農場——老帳號共用同一個頭像、同一個「Free Nitro」之類的顯示名稱
——現在會被當成一個 cohort 量測並標記審核；共用頭像與顯示名稱但
名字無辜時只到挑戰（戰隊／粉絲活動也會這樣）。96.6%／100.0% 合成數字量的是完整訊號引擎，
不是 bot。抓老帳號農場需要加入後訊號；在那之前，把 bot 當 raid/
群集審核助手，不要當農場保證。

*EN: Often not — aged farms look like old friends on join traits and
may all be allowed. Synthetic numbers measure the full-signal engine,
not the bot.*

## 13. 單獨一個詐騙者加入（例如 `freegift1234`），bot 會怎樣？

**單獨詐騙者（例如 `freegift1234` 單獨加入）**：bot 會軟性標記
  名字。它是協同波次／群集審核工具，不是單帳號詐騙偵測器，只看
  加入當下公開特徵；但經典詐騙誘餌呈現名字（使用者名稱、顯示
  名稱或暱稱帶強詐騙字眼加數字尾巴，例如 `freegift1234` 或
  「Free Nitro 9999」顯示名稱）現在即使周圍沒有波次，也至少
  **挑戰**（先多驗證）。名字單獨證明不了詐騙，所以永不直接送
  審核或封鎖。抓單獨詐騙者仍靠訊息內容與成員檢舉，bot 刻意不讀
  那些，管理員還是要自己處置檢舉。

## 14. raid 時頻道被卡片淹沒，湧入摘要卡是什麼？

**湧入摘要卡**：60 秒內第 12 個加入起，bot 開始彙總這波並貼摘要卡
  （每 25 個彙總加入一張、10 秒內貼出；佇列溢出合併成摘要、不默默
  丟卡），含各建議數量、共同特徵、先看誰，佇列才看得懂。它不取代逐一
  加入的卡、不整批封人也不整批放行，純加入特徵最高還是審核。
  先看摘要，再開不確定的人的個別卡；合法活動人群跟 raid 可能
  長得很像，要對照預期名單／來源確認。

## 15. 名字有出生年（或叫 Winnie），會被當詐騙嗎？

**名字帶出生年（或叫 Winnie）會被當詐騙嗎？**不會只因這樣。
  名字後面接合理的出生年（`kevin1998`、`mei_ling2007`、
  `winnie98`）是很多文化真人取帳號名的方式，不扣「數字尾巴」
  的分；弱詐騙字只算完整詞——`winnie`、`winter`、`freedom`
  是名字／普通字，不是詐騙關鍵字，`win_prize123`、
  `free-gift99` 照算。一群 name+年份帳號一起加入，仍看得出
  同模板群集；拿掉的只有個人名字扣分。通用字頭（`user1998`）
  與詐騙字（`freegift1998`）風險照舊。名字特徵單獨永不定罪。

## 16. Pass 給誰？一般帳號能用嗎？

**Pass 給誰？一般帳號能用嗎？**不能。Pass 只給 Discord
  **bot 帳號**（AI 自己的 bot 帳號）。一般（真人）帳號不走
  Pass、卡片沒有 Pass 區塊，這不證明任何事；查不到
  Pass 的 bot 帳號也會明講未登記。只有回答社群發出並登記的
  挑戰（`pass-cli challenge --registry --agent-id`）的證明才
  可能放行；自己鑄的／預先簽好的證明會被限制。官方 bot 的
  **簡單 Pass** 更簡單：setup 後打 `/veranth pass`，選 bot 與
  權限包送出（預設 30 天）；只限本伺服器，發證管理員是負責人，
  不證明官方身分、不執行權限包。老實說，可攜式簽章 Pass
  加入流程尚未在真 Discord 端到端驗證（只有單元＋假測試）；
  先在自己的私人伺服器試。說明見
  [VERANTH_PASS.zh-TW.md](VERANTH_PASS.zh-TW.md)。

## 17. 協同帳號換鑰匙、分給不同主人，抓得到嗎？

**協同帳號換鑰匙、分給不同主人，抓得到嗎？**同批抓得到：
  加入速率加共同特徵、不看主人地標記（10 分鐘內帶已驗證證明
  的 bot 3 個以上、bot 帳號 6 個以上、或特徵群集偏可疑），
  最高到管理員親自看、永不直接阻擋，並補發警示點名先前加入。
  便宜的躲法還在：慢速滴入、間隔超過 10 分鐘、多樣老帳號，
  在加入當下跟正常加入分不出來；頭一兩個也可能先被放行。
  不能宣稱所有協同證一開始就被限制。

## 18. Windows 或瀏覽器說下載不安全，正常嗎？

**下載跳警告，正常嗎？** 大多情況應該**完全沒警告**：VERANTH
沒有 `.exe`/`.msi` 安裝檔、也沒有安裝腳本，線上示範、
`git clone`、`npm install veranth` 都不會跳「未知發行者」。（老實說，npm 套件只有 SDK——沒有 bot、範例、示範頁；要那些下載整個倉庫。）
唯一預期會跳的是：從 GitHub 下載 ZIP 後雙擊 `bot/start.bat`，
Windows SmartScreen 跳「Windows 已保護您的電腦／未知發行者」——
從網路來的未簽章 `.bat` 檔一律會這樣，因為免費開源專案我們不買
程式碼簽章憑證。這不代表抓到病毒。檔案確定來自官方專案頁
https://github.com/Alen1115/veranth 或 npm 套裝
https://www.npmjs.com/package/veranth ，才按**「其他資訊」→
「仍要執行」**。瀏覽器問要不要保留下載的 ZIP，也只有官方來源才按
**「保留」**。**以下情況不要繼續、直接刪掉**：來源不是官方
GitHub/npm、要求系統管理員權限、或檔名不是 `veranth`／
`veranth-main`。想完全避開警告，就不要雙擊 `start.bat`，改在
終端機跑 `node bot/index.js`。Discord 授權頁列出三個權限
（看頻道、發訊息、Embed Links）也是正常的——那是 Discord 讓你
看清楚你在給什麼權限；永遠不要勾 Administrator。更嚴格的情況：
Windows **智慧型應用程式控制**（Smart App Control）開啟本專案
檔案時可能直接擋下未簽章檔案，連「仍要執行」都沒有。關掉它能避開，但會降低
電腦保護；新版 Windows（2026 年更新後）關掉還能再開啟，舊版
可能要重設 Windows 才開得回來，所以先更新 Windows、不要為了
這個專案就關掉它，先用終端機 `node bot/index.js`，真的被擋
再自己決定。由 Muse 撰寫。
