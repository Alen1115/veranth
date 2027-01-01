# VERANTH 文件總覽

> [README (English)](../README.md) · [README.zh-TW.md（繁體中文）](../README.zh-TW.md)
> 狀態：開源（Apache-2.0，見 ../LICENSE）。英文為準（canonical），繁體中文版以 `.zh-TW.md` 並行維護、內容同步。
> 署名：本專案由 Muse 撰寫（Built with Muse）。

## 30 秒入口（不知道從哪開始就看這裡）

- **只想看懂它在幹嘛**：[../README.zh-TW.md](../README.zh-TW.md) 開頭 30 秒範例
- **想自己跑跑看**：[QUICKSTART.zh-TW.md](QUICKSTART.zh-TW.md) 路線 A（不用裝）或 B（跑範例，看到成功行就是成功——預設英文「✅ done」，設 `VERANTH_LOCALE=zh-TW` 才是「✅ 跑完了」）
- **想裝 Discord bot 測試**：[../bot/SETUP.zh-TW.md](../bot/SETUP.zh-TW.md)（白話步驟；自架、只建議、不踢人）
- **想要官方託管 bot**：[加進你的伺服器](https://discord.com/oauth2/authorize?client_id=1586463576959221974&permissions=19456&scope=bot%20applications.commands)，再看 [OFFICIAL_BOT.zh-TW.md](OFFICIAL_BOT.zh-TW.md) 的 3 步設定；旁邊有[隱私政策](PRIVACY.zh-TW.md)與[服務條款](TERMS.zh-TW.md)
- **擔心誤封／隱私／申訴**：[FAQ.zh-TW.md](FAQ.zh-TW.md)（白話問答），再看 [PRIVACY_SECURITY.zh-TW.md](PRIVACY_SECURITY.zh-TW.md) 開頭白話版
- **想看最新更新或提問**：[加入 VERANTH Discord 社群](https://discord.gg/54aWSUnhWD)——社群伺服器邀請，不是官方 bot 邀請（不是官方 bot 邀請）

## 依身分走

### 社群管理員／試用者
1. [../simulation/README.zh-TW.md](../simulation/README.zh-TW.md) — 先玩模擬器（離線、練習資料）
2. [../bot/SETUP.zh-TW.md](../bot/SETUP.zh-TW.md) — 自架 Discord bot 白話步驟
3. [CHALLENGE_MENU.zh-TW.md](CHALLENGE_MENU.zh-TW.md) — 「挑戰」到底做什麼：軟性處置選單
4. [../bot/README.zh-TW.md](../bot/README.zh-TW.md) — Discord bot（自架、只建議不執行）
5. [CLOUD_DEPLOY.zh-TW.md](CLOUD_DEPLOY.zh-TW.md) — 把 bot 放到雲端 24 小時跑（正式用推薦；本機終端機只適合測試）
6. [VERANTH_PASS.zh-TW.md](VERANTH_PASS.zh-TW.md) — VERANTH Pass：簡單 Pass 一個指令，加可攜式簽章五步發證
7. [OFFICIAL_BOT.zh-TW.md](OFFICIAL_BOT.zh-TW.md) — 官方託管 bot：邀請連結、3 步設定、權限（簡單 Pass：選 bot 與權限包）
8. [PRIVACY.zh-TW.md](PRIVACY.zh-TW.md)／[TERMS.zh-TW.md](TERMS.zh-TW.md) — 官方 bot 隱私政策與服務條款
9. [FAQ.zh-TW.md](FAQ.zh-TW.md) — 管理員最常問的：誤封、隱私、申訴怎麼辦（白話問答）

### 開發者
1. [QUICKSTART.zh-TW.md](QUICKSTART.zh-TW.md) — 10 分鐘跑起來（含 Windows 指令與預期輸出）；英文正本是 [QUICKSTART.md](QUICKSTART.md)，根目錄 [../QUICKSTART.en.md](../QUICKSTART.en.md) 只是指向正本的轉址頁，不會再兩份漂移
2. [../examples/README.zh-TW.md](../examples/README.zh-TW.md) — 五個範例的預期輸出與訊號來源
3. [DEVELOPER.zh-TW.md](DEVELOPER.zh-TW.md) — 接入指南：訊號、批次、事件、Agent 憑證
4. [API.zh-TW.md](API.zh-TW.md) — API 參考
5. [PRIVACY_SECURITY.zh-TW.md](PRIVACY_SECURITY.zh-TW.md) — 隱私與安全底線
6. [../ARCHITECTURE.zh-TW.md](../ARCHITECTURE.zh-TW.md) — 架構規劃
7. [PASS_SPEC.zh-TW.md](PASS_SPEC.zh-TW.md) — Community Agent Pass 開放規格：級別、權限包、社群模式、挑戰回應、符合性測試

### 評估可信度／做決策
- [FAQ.zh-TW.md](FAQ.zh-TW.md) — 白話問答：誤封、隱私、申訴、單帳號限制、湧入摘要卡
- [PRIVACY.zh-TW.md](PRIVACY.zh-TW.md)／[TERMS.zh-TW.md](TERMS.zh-TW.md) — 官方 bot 隱私／條款；信任任一版前先跟自架版資料流向比較
- [../BENCHMARK.zh-TW.md](../BENCHMARK.zh-TW.md) — 合成基準、比例換算（先看）、分片、消融

### 維護與社群
- [VERANTH Discord 社群](https://discord.gg/54aWSUnhWD) — 最新更新、提問與討論（社群伺服器邀請，不是官方 bot 邀請）
- [MAINTENANCE.zh-TW.md](MAINTENANCE.zh-TW.md) — 版本政策、維護節奏、停更政策、文件核心集
- [../SECURITY.zh-TW.md](../SECURITY.zh-TW.md) — 安全通報政策
- [../CONTRIBUTING.zh-TW.md](../CONTRIBUTING.zh-TW.md) — 貢獻指南
- [../CODE_OF_CONDUCT.zh-TW.md](../CODE_OF_CONDUCT.zh-TW.md) — 行為準則
- [../LICENSE](../LICENSE) / [../NOTICE](../NOTICE) — Apache-2.0 授權與署名（Muse）
- [../CHANGELOG.zh-TW.md](../CHANGELOG.zh-TW.md) — 版本紀錄

## 誠實限制速查（任何對外說法先對這幾條）

1. **合成 ≠ 真實**：合成指標不代表真實準確率，引用必附問題帳號比例。
2. **1% 換算**：合成精確率 96.6%（問題帳號佔有標籤帳號 52%）→ 真實 1% 時約 21.0%；
   每 1000 名正常新成員約 19 人被軟挑戰。詳見 `../BENCHMARK.zh-TW.md`「先講比例」。
3. **知規則底線**：五個協同訊號壓到約 0.38 以下仍放行；約 0.45 時 ≤3 人小格仍放行、≥4 人小格全挑戰（老帳號、已驗證、行為多樣；其他組合不同）；
   公開後效果下降，宣傳不得超過這條。詳見 [../BENCHMARK.zh-TW.md](../BENCHMARK.zh-TW.md)。
4. **Shadow only**：只建議、不執行、不自動封鎖；管理員永遠是最後決定者，
   被標記者要有申訴路徑。挑戰是軟性處置，見 [CHALLENGE_MENU.zh-TW.md](CHALLENGE_MENU.zh-TW.md)。
5. **批次賣點與真 bot 落差**：「14 個帳號 → 看 1 個單位」是 SDK／儀表板批次畫面；
   真 bot 逐張貼卡，湧入摘要要到 60 秒內第 12 個加入才開始彙總。
6. **老帳號農場／加入證據上限**：400 天以上老帳號農場可能全放行（bot 加入基準
   12/12）；加入證據單獨最高只建議 review，不建議封鎖。
7. **Pass 未真測**：VERANTH Pass 加入流程尚未在真 Discord 端到端驗證
   （只有單元＋假測試）——先在自己的私人伺服器試。
8. **npm 只有 SDK**：npm 套件不含 bot、範例、示範頁；要那些下載整個倉庫。
9. **手機／螢幕閱讀器未測**：響應式版面已做，真手機與螢幕閱讀器尚未實測。
10. **頻道隱私**：程式只證明 `@everyone` 被拒絕「看頻道」（並印出被允許身分組）；
    證明不了只有管理員看得到，誰有被允許身分組由管理員負責確認。
11. **語言**：SDK 理由行（`locale: 'en'`）、獨立函式
    `formatPassAdminCard`／`formatPassMemberLabel`、範例／假測試／bot
    （`VERANTH_LOCALE=en`）、示範網頁（預設英文開啟附切換）都預設英文；
    繁體中文用 `locale: 'zh-TW'`／`VERANTH_LOCALE=zh-TW`／示範頁切換。
12. **官方 bot 已上線，免費主機**：託管官方版**已上線、免費**，跑在
    Bot-Hosting.net 免費方案（邀請與設定見 [OFFICIAL_BOT.zh-TW.md](OFFICIAL_BOT.zh-TW.md)；
    [PRIVACY.zh-TW.md](PRIVACY.zh-TW.md) 與 [TERMS.zh-TW.md](TERMS.zh-TW.md) 管它）。
    免費主機可能中斷服務。簡單 Pass 只限本伺服器；可攜式簽章 Pass 仍是自架。

## 文件維護規則（防雙語與文件量爆炸）

- **核心集**（每次改版必同步）：README.md＋README.zh-TW.md、docs/QUICKSTART.md＋docs/QUICKSTART.zh-TW.md、
  BENCHMARK.md＋BENCHMARK.zh-TW.md、docs/DEVELOPER.md＋docs/DEVELOPER.zh-TW.md、docs/API.md＋docs/API.zh-TW.md。
  其餘文件標日期，過時先標「可能過時」不硬撐。
- 文件雙語並行：英文為準（canonical），繁體中文版以 `.zh-TW.md` 並行；改核心集時中英一起更新。
- 新文件先問：能不能併進既有文件？能就不開新檔。詳見 [MAINTENANCE.zh-TW.md](MAINTENANCE.zh-TW.md)。
