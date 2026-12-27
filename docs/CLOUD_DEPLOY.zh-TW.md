# 把 VERANTH bot 放到雲端跑（24 小時，不用開終端機）

> [文件總覽](INDEX.zh-TW.md) · [README（繁中）](../README.zh-TW.md) · [bot 設定指南](../bot/SETUP.zh-TW.md)
> 狀態：開源（Apache-2.0）。預設 shadow mode：只建議、不執行。
> 價格與免費額度是 2026-12 整理的大概數字，**以各平台官網為準**，隨時可能變。

## 一句話結論

- **正式給社群用：把 bot 放到雲端**，24 小時自己跑，你不用開著電腦、不用開終端機。
- **自己測試：本機終端機就好**（照 [bot/SETUP.md](../bot/SETUP.zh-TW.md) 第 7 步或雙擊 `launch.html`），
  免費、馬上能試，關掉視窗 bot 就下線也沒關係。
- 不管放哪，bot 都一樣：**只貼建議卡，不踢人、不封鎖、不改身分組**（shadow only 不變），
  最後決定永遠是管理員。

## 先懂三件事（選平台前必看）

1. **這支 bot 是「背景工作者」，不是網站。** 它沒有網頁、不開 port（連接埠），
   只是連著 Discord 等有人加入。所以在雲端平台上要選 **Background Worker（背景工作者）**，
   不要選 Web Service（網站服務）。選錯的常見下場：免費網站方案沒人看網頁就睡著，
   bot 跟著睡，raid 來的時候它不在。
2. **同一支 bot 只能跑一份。** 本機開著、雲端又開著 = 每張建議卡出現兩次。
   搬上雲端後，把本機終端機那份關掉（Ctrl+C）。
3. **鑰匙放「環境變數」，不放進程式碼。** 雲端平台都有一個設定頁讓你填環境變數
   （Environment Variables），把鑰匙填在那裡。不要把 `bot/.env` 上傳到雲端或 GitHub，
   也不要把鑰匙寫進任何檔案再上傳。程式已經寫好：有環境變數就先用環境變數，
   本機測試才讀 `bot/.env`。

## 選哪個平台

| 平台 | 適合誰 | 大概成本 | 要注意 |
|---|---|---|---|
| **Railway** | 想最省事的人（推薦新手） | 試用額度用完後約每月 US$5 起，用多少算多少 | 沒有長期免費方案；帳單要設上限提醒 |
| **Render** | 已經在用 Render 的人 | Background Worker 是付費方案，約每月 US$7 起 | **免費的只有網站服務，會睡著，不能拿來跑 bot** |
| **Fly.io** | 願意打幾行指令、想便宜的人 | 小機器約每月 US$2–5，用多少算多少 | 要裝 flyctl 工具打指令；通常要綁卡 |
| **Oracle 免費 VM** | 想完全免費、願意折騰的人 | Always Free 額度內 US$0 | 註冊要綁卡驗證、免費機器常搶不到、太閒可能被回收 |
| **自己的 VPS**（如 Hetzner 等） | 想最穩、自己管的人 | 約每月 €4–5 起 | 系統更新、安全設定都要自己顧 |

老實說：**沒有「免費又省事又 24 小時不睡」的完美選項。**
免費的（Oracle）要折騰，省事的（Railway）要付一點錢。
bot 本身很輕（零依賴、記憶體用量小），最小規格的機器就夠，不要買大的。

## 共通準備（每個平台都要）

1. 先照 [bot/SETUP.md](../bot/SETUP.zh-TW.md) 第 1–5 步做好：建 bot 帳號、拿鑰匙、
   打開 SERVER MEMBERS INTENT、把 **Public Bot** 關掉（只有你能把 bot 加進伺服器）、
   邀 bot 進伺服器（只給看頻道＋發訊息＋嵌入連結 Embed Links）、
   拿到管理員頻道 ID 與伺服器 ID。雲端版跳過第 6 步的 `.env` 檔案，改填環境變數。
2. 準備好三個環境變數（等一下填進平台的設定頁）：

   | 名稱 | 填什麼 |
   |---|---|
   | `DISCORD_BOT_TOKEN` | 第 2 步的鑰匙（整串，不要多空格） |
   | `VERANTH_ADMIN_CHANNEL_ID` | 管理員頻道 ID（一串 17–20 位數字） |
   | `VERANTH_GUILD_ID` | 伺服器 ID（**必填**；bot 只綁這一個伺服器，其他伺服器的加入一律忽略） |

   > ⚠️ **警告：** `VERANTH_ADMIN_CHANNEL_ID` 必須是綁定伺服器（`VERANTH_GUILD_ID`）裡
   > 只有管理員／審核人員看得到的私人頻道。建議卡有成員名稱、分數和理由，絕對不要用
   > `#general` 這類公開頻道。bot 在啟動時、定期、和每張卡貼出之前都會查
   > `@everyone` 是否被明確拒絕「看頻道」，並在紀錄印出伺服器名、頻道名與
   > 被允許看的身分組。頻道公開、不在綁定伺服器裡、或查不到權限時，
   > 它會拒絕貼卡並留下警告，不會把卡貼到公開頻道。

3. 啟動指令永遠是同一行，不用先裝套件（零依賴）：

   ```text
   node bot/index.js
   ```

   需要 Node.js **22 以上**（bot 用內建 WebSocket 連 Discord）。
4. 程式碼怎麼上雲端：各平台通常是連你的 GitHub 倉庫自動部署，
   或用平台的指令工具上傳。**上傳前確認 `bot/.env` 不在裡面**
   （專案的 `.gitignore` 已排除它；不要手動把 `.env` 加回去）。

專案根目錄已附好範例設定檔，平台會自動讀：
`Dockerfile`（Fly.io／任何 Docker 平台）、`Procfile`（Railway 等）、
`render.yaml`（Render）、`fly.toml`（Fly.io，記得改 app 名字）。

## 做法 A：Railway（最省事，推薦新手）

1. 到 railway.app 註冊、綁付款方式（試用額度用完才開始扣，記得設用量提醒）。
2. New Project → Deploy from GitHub repo，選放 VERANTH 的倉庫。
   Railway 偵測到根目錄的 `Dockerfile` 會優先用它建置（啟動指令一樣是
   `node bot/index.js`）；沒有 Dockerfile 時才讀 `Procfile` 的 worker。
   不要給它公開網域／Public Networking（不用開 port、不用網域），它只是背景工作者。
3. 進這個服務的 **Variables** 頁，把上面三個環境變數逐一填進去。
4. 按 Deploy，等它跑完，看 **Logs**（紀錄）出現 `✅ VERANTH bot 上線` 就成功。
5. 之後改程式推上 GitHub，它會自動重新部署。想停：服務頁按 Pause／Remove。

注意：Railway 是用多少算多少，bot 24 小時跑著會持續計費，
最小規格大概每月幾美元。先在 Billing 設好提醒，免得嚇到。

## 做法 B：Render（要用付費的 Background Worker）

1. 到 render.com 註冊。⚠️ 不要選 Web Service（免費網站方案閒置會睡著、
   還要求開 port，bot 會跟著睡）；`render.yaml` 裡寫的是 Background Worker。
2. 用 **New → Blueprint** 連 GitHub 倉庫，Render 才會讀專案根目錄的
   `render.yaml`（手動 New → Background Worker 不會讀它，啟動指令與環境變數
   就要自己逐項填）。方案選最小的付費方案（starter）。
3. Blueprint 建立時它會請你填 `render.yaml` 裡標 `sync: false` 的三個必填
   環境變數：鑰匙、管理員頻道 ID 與 `VERANTH_GUILD_ID`（bot 綁定的伺服器 ID；
   鑰匙只填在這裡，不進倉庫）。三個都必填，沒填伺服器 ID bot 不會啟動。
4. 等部署完成，看 Logs 出現 `✅ VERANTH bot 上線`。
5. 之後推程式到 GitHub 會自動重新部署。

## 做法 C：Fly.io（便宜，要打指令）

1. 到 fly.io 註冊、綁卡，照官網裝 `flyctl` 指令工具並登入（`fly auth login`）。
2. 在專案資料夾改 `fly.toml` 的 app 名字，換成你自己的
   （名字全站唯一、只能用小寫英文字母／數字／連字號，例如 `veranth-bot-mygroup`），
   地區 `nrt`（東京）離台灣近。然後先建立這個 app（沒建就存密鑰會失敗）：
   `fly apps create 你取的名字`（名字要和 `fly.toml` 裡一致）。
3. 把鑰匙存進 Fly 的密鑰庫（不會進程式碼）。在專案資料夾跑，
   把值換成你自己的（三個變數放同一行，只會重啟一次）：

   ```text
   fly secrets set DISCORD_BOT_TOKEN="你的鑰匙" VERANTH_ADMIN_CHANNEL_ID="你的頻道ID" VERANTH_GUILD_ID="你的伺服器ID"
   ```

   ⚠️ 這行含有鑰匙：不要截圖傳給別人，而且它會留在終端機的指令歷史
   （shell history）裡。跑完後清掉那段歷史（例如 PowerShell 的
   `Clear-History` 並刪歷史檔，或 bash 的 `history -c`），
   更穩的做法是事後在 Developer Portal Reset Token 換新鑰匙再更新密鑰。
4. 部署：`fly deploy`（它會讀 `Dockerfile`）。完成後 `fly logs` 看紀錄，
   出現 `✅ VERANTH bot 上線` 就成功。
5. 確認只跑一份：`fly scale count 1`。想停：先 `fly scale count 0`，或 `fly apps destroy 你取的名字` 整個刪掉。

注意：`fly.toml` 裡故意沒有網站（http_service）設定，因為 bot 不是網站，不用開 port。

## 做法 D：Oracle 免費 VM 或自己的 VPS（最省錢／最穩，自己管）

這條路是租（或免費領）一台 Linux 小電腦，把 bot 放在上面用系統服務跑，
開機自動啟動、掛掉自動重啟。Oracle Always Free 和一般 VPS 步驟一樣，
差別只在機器怎麼來：Oracle 註冊要綁卡、免費 ARM 機器常沒貨，
搶到後記得偶爾登入看看（太閒的免費機器可能被回收）；VPS 就是付月費買穩定。

1. 開好一台 Ubuntu 小機器，用 SSH 登入（平台會給你 IP 和登入方式）。
2. 裝 Node.js 22 以上（照 nodejs.org 的 Linux 說明），確認 `node --version` 是 v22 以上。
3. 把專案放上去（`git clone` 你的倉庫，或用 scp 上傳資料夾）。
   **不要把本機的 `bot/.env` 一起傳上去。**
4. 把鑰匙寫進一個只有你能讀的檔案（不在專案資料夾裡）。
   先建好權限 600 的空檔再編輯，避免鑰匙短暫變成大家都能讀：

   ```text
   sudo install -m 600 /dev/null /etc/veranth.env
   sudo nano /etc/veranth.env
   ```

   內容三行（換成你自己的值）：

   ```text
   DISCORD_BOT_TOKEN=你的鑰匙
   VERANTH_ADMIN_CHANNEL_ID=你的頻道ID
   VERANTH_GUILD_ID=你的伺服器ID
   ```

   存檔後再確認一次權限：`sudo chmod 600 /etc/veranth.env`（nano 存檔不會放寬權限，但確認無害）
5. 建系統服務，讓它開機自動跑、掛掉自動重啟：

   ```text
   sudo nano /etc/systemd/system/veranth-bot.service
   ```

   內容（`User` 和路徑換成你的帳號與專案位置）：

   ```ini
   [Unit]
   Description=VERANTH Discord bot (shadow only)
   After=network-online.target
   Wants=network-online.target

   [Service]
   User=ubuntu
   WorkingDirectory=/home/ubuntu/veranth
   EnvironmentFile=/etc/veranth.env
   ExecStart=/usr/bin/node bot/index.js
   Restart=on-failure
   RestartSec=10
   StartLimitIntervalSec=300
   StartLimitBurst=5

   [Install]
   WantedBy=multi-user.target
   ```

   （`ExecStart` 的 node 路徑用 `which node` 查到的為準。`StartLimit*` 是防止
   鑰匙填錯時每 10 秒重啟一次、一直敲 Discord：5 分鐘內失敗 5 次就停，
   修好設定後跑 `sudo systemctl reset-failed veranth-bot` 再啟動。）
6. 啟動並設開機自動跑：

   ```text
   sudo systemctl daemon-reload
   sudo systemctl enable --now veranth-bot
   journalctl -u veranth-bot -f
   ```

   最後一行是看即時紀錄，看到 `✅ VERANTH bot 上線` 就成功，Ctrl+C 離開看紀錄
   （bot 不會停）。之後常用：`sudo systemctl restart veranth-bot`（重啟）、
   `sudo systemctl stop veranth-bot`（停掉）。
7. 自己管機器就要自己顧：系統定期更新（`sudo apt update && sudo apt upgrade`）、
   SSH 只用金鑰登入、不要把 `/etc/veranth.env` 傳給任何人。

## 上線後檢查（每個平台都一樣）

1. 看平台 Logs 有 `✅ VERANTH bot 上線`。
2. **把本機終端機那份 bot 關掉**（如果還開著），避免建議卡出現兩次。
3. 用小帳或請朋友加入伺服器，看管理員頻道有沒有出現建議卡。
4. Discord 裡 bot 顯示綠點（線上）。雲端機器重啟或平台維護時它會短暫下線，
   程式會自己退避重連，不用你動手。

## 常見問題

- **建議卡出現兩次**：bot 跑了兩份。檢查本機終端機是不是還開著、
  平台是不是開了兩個實例（Fly.io 跑 `fly scale count 1`），只留一份。
- **bot 一直睡著／沒反應**：多半選錯成網站服務（Web Service）的免費方案，
  閒置就睡。改成 Background Worker，或換 Railway／VM。
- **鑰匙錯誤／上線失敗**：環境變數裡的鑰匙貼錯或多了空格，
  或鑰匙已被 Reset。回 Developer Portal 重新複製，更新平台的環境變數後重新部署。
- **沒開 SERVER MEMBERS INTENT**：照 [bot/SETUP.md](../bot/SETUP.zh-TW.md) 第 3 步打開開關，
  再重新部署／重啟。
- **免費額度用完 bot 停了**：免費方案都有額度或休眠規則，
  到平台的用量頁看還剩多少；要 24 小時穩定就升級最小付費方案。
- **怎麼更新程式**：推新版到 GitHub（Railway／Render 自動重新部署），
  Fly.io 重跑 `fly deploy`，VM 上 `git pull` 後 `sudo systemctl restart veranth-bot`。
- **鑰匙好像外洩了**：立刻回 Developer Portal 按 Reset Token，
  把新鑰匙更新到平台環境變數，重新部署。舊鑰匙立刻失效。
- **想完全停掉**：平台上 Pause／刪除服務，或 VM 上 `sudo systemctl disable --now veranth-bot`。
  bot 停掉只是不再貼建議卡，不影響你的伺服器和成員。
- **紀錄警告建議卡被暫停（頻道公開或查不到權限）**：bot 無法確認管理員頻道對
  `@everyone` 明確關閉了「看頻道」，或頻道不在綁定的伺服器（`VERANTH_GUILD_ID`）裡，
  或權限查詢失敗，所以拒絕貼卡，寧可不貼也不要貼到公開頻道。
  把頻道權限改好即可，下一張卡貼出前即時重查（數秒內），不用重新部署。
- **上線了但貼卡失敗 403**：bot 在管理員頻道缺權限，私人頻道最常漏
  Embed Links（嵌入連結）。回 [bot/SETUP.md](../bot/SETUP.zh-TW.md) 第 4 步
  確認三個權限都有，並檢查頻道本身的權限覆寫；404 則是頻道 ID 填錯。
- **Logs 沒出現「✅ VERANTH bot 上線」**：依序查——啟動指令是不是
  `node bot/index.js`、Node 是不是 22 以上、三個環境變數有沒有填
  （鑰匙多空格最常見）、SERVER MEMBERS INTENT 有沒有開。改完環境變數
  要重新部署／重啟才生效。

## 安全守則（雲端版）

- 鑰匙只放平台的環境變數／密鑰庫或 VM 的 `/etc/veranth.env`（權限 600），
  不進程式碼、不進 GitHub、不截圖、不傳給任何人。
- 雲端平台帳號開兩步驟驗證（2FA）；能登入平台的人等於能拿到鑰匙。
- bot 權限維持最小：看頻道＋發訊息＋嵌入連結（Embed Links）＋SERVER MEMBERS INTENT；
  不開訊息內容意圖，不給踢人／封鎖／管理員權限。
- 預設加入群集只放記憶體（近 30 分鐘加入紀錄），程式重啟就清空
  ——但建議卡會留在 Discord 管理員頻道、平台紀錄會留印過的東西，
  直到你刪掉；不收集私訊、IP、證件。選配記憶檔（`VERANTH_MEMORY_FILE`，預設關閉）
  可保留 7 天最小加入特徵，但多數雲端檔案系統重開／重新部署會清空，
  在雲端可能留不住——它最適合自己的電腦或有持久硬碟的 VPS。
  見 [bot/SETUP.md](../bot/SETUP.zh-TW.md) 第 6 步。
- 只裝在你自己有權管理的伺服器；成員加入前先公告這是只建議的測試、隨時可退出。

---

## English summary

VERANTH's Discord bot is a **background worker, not a website**: it opens no
port and only posts suggestion cards (shadow mode — no kick/ban/role APIs).
For real community use, run it in the cloud 24/7 instead of keeping a local
terminal open; local terminal runs are for testing only.

- **Pick a worker, not a web service.** Free web tiers sleep when idle and
  require a port; the bot would sleep through raids. Options: Railway
  (easiest, ~US$5/mo after trial), Render Background Worker (paid, ~US$7/mo;
  the free web tier is unsuitable), Fly.io (cheap, CLI-based, ~US$2–5/mo),
  Oracle Always Free VM (US$0 but card verification, scarce capacity, idle
  reclaim), or your own VPS (~€4–5/mo, you maintain it). Prices as of
  2026-12; check each platform. There is no free + effortless + always-on
  option.
- **Secrets go in environment variables**, never in code or the repo:
  `DISCORD_BOT_TOKEN`, `VERANTH_ADMIN_CHANNEL_ID`, `VERANTH_GUILD_ID`
  (all three required; the guild id binds the bot to one server, and
  Public Bot must be off). The bot reads env vars first and only falls
  back to a local
  `bot/.env` for testing. Never upload `.env`.
- **Start command:** `node bot/index.js` on Node.js 22+. Zero dependencies,
  nothing to install. Example configs are included: `Dockerfile`,
  `Procfile`, `render.yaml`, `fly.toml` (rename the app), plus a systemd
  unit example above for VMs.
- **Run exactly one instance** — local + cloud together means duplicate
  cards. After deploying, stop the local copy and check the platform logs
  for `✅ VERANTH bot 上線`.
