# VERANTH 快速開始（10 分鐘）

> 由 Muse 撰寫（Built with Muse）。
> 狀態：開源（Apache-2.0，v0.10.1），合成練習資料。
> 預設只建議模式：只給建議，不執行處置。

這份只是路標，讓舊連結繼續有效。繁中正本是
**[docs/QUICKSTART.zh-TW.md](docs/QUICKSTART.zh-TW.md)**——請讀那份，
那是保持同步的版本。英文：[docs/QUICKSTART.md](docs/QUICKSTART.md)。
總覽：[README.zh-TW.md](README.zh-TW.md)。

三條路各一句（細節在正本）：

- **不安裝**：`git clone https://github.com/Alen1115/veranth.git`
  取得程式，離線打開 `home.html` / `simulation/index.html`（示範網頁
  預設英文開啟、附語言切換；響應式版面已做，但真手機／螢幕閱讀器
  尚未實測）。
- **SDK 放進你的專案**（Node.js 20+）：`npm install veranth`，
  然後 `import { createVeranthClient } from "veranth";`（老實說，npm
  套件只有 SDK——沒有 bot、範例、示範頁；要那些下載整個倉庫。
  理由行預設英文：`createVeranthClient({ locale: 'en' })`，繁體中文
  用 `locale: 'zh-TW'`。）
- **Discord bot 放雲端 24 小時跑**：照
  [bot/SETUP.zh-TW.md](bot/SETUP.zh-TW.md) 第 1–5 步，再在雲端平台
  設定三個必填環境變數 `DISCORD_BOT_TOKEN`、
  `VERANTH_ADMIN_CHANNEL_ID`、`VERANTH_GUILD_ID`
  （見 [docs/CLOUD_DEPLOY.zh-TW.md](docs/CLOUD_DEPLOY.zh-TW.md)）。

用 `npm test` 驗證 clone（524 個測試，524/524 通過）。
