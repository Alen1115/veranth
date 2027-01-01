# 安全政策

> 由 Muse 撰寫（Built with Muse）。

> [文件總覽](docs/INDEX.zh-TW.md) · [README（繁中）](README.zh-TW.md) · [維護政策](docs/MAINTENANCE.zh-TW.md) · [隱私與安全](docs/PRIVACY_SECURITY.zh-TW.md)

狀態：生效中（2026-12-27；託管 bot 說法於 2027-01-01 更正）。
本專案開源（Apache-2.0），有兩種形態，不能混為一談。由 **Muse** 撰寫。

- **自架程式**（本倉庫的 SDK 與 bot，由採用者自己跑）：專案營運者
  什麼都收不到、不保管任何用戶資料；資料都在採用者自己家裡。
- **官方託管 bot**（已上線、免費，跑在免費主機上，見
  [docs/OFFICIAL_BOT.zh-TW.md](docs/OFFICIAL_BOT.zh-TW.md)）：營運者
  **確實保管**使用它的 guild 的資料——guild 設定、簡單 Pass 紀錄、
  加入當下訊號與建議卡、營運 log，明細見
  [docs/PRIVACY.zh-TW.md](docs/PRIVACY.zh-TW.md)。沒有託管 API、
  不收費；官方 bot 是唯一的託管例外。

## 通報方式

- 優先使用 GitHub repo 的 **Private vulnerability reporting**
  （repo 的 Security 分頁 → Report a vulnerability），安全問題**不要開公開 issue**。
- 沒有專用信箱；零成本原則下只用 GitHub 私下通報。
- 通報請勿附真人個資、原始 IP、私訊內容或可用於攻擊他人的細節；合成重現步驟即可。

## 回應預期（個人維護，盡力而為）

- 確認收到：目標 7 天內（個人因素可能更久）；修復時程依嚴重度與維護者時間，
  **不承諾修復期限或賠償**，見 [docs/MAINTENANCE.md](docs/MAINTENANCE.zh-TW.md)。
- 涉及資料外洩疑慮：**自架**部署本專案不保管資料，請採用者依其平台
  流程處理。**官方託管 bot** 請走上面的 GitHub 私下通報（不要附真人
  資料）；營運者會查託管 bot 存的 guild 資料與 log，必要時先停相關
  收集，程式修復後於 CHANGELOG 公告。guild 管理員隨時可用
  `/veranth delete-data` 或移出 bot 刪除自己 guild 的託管資料
  （見 [docs/PRIVACY.zh-TW.md](docs/PRIVACY.zh-TW.md)）。
- 修復後在 [CHANGELOG.md](CHANGELOG.zh-TW.md) 記錄；通報者同意時致謝，不同意不具名。

## 支援版本

| 版本 | 支援 |
|---|---|
| 0.14.x（目前） | 安全修復（盡力而為）；1.0 前無相容性承諾 |
| 更舊版本 | 不支援，請升級或 fork 自行維護 |

版本政策全文見 [docs/MAINTENANCE.md](docs/MAINTENANCE.zh-TW.md)。

## 範圍

- 在範圍：`src/` 引擎與驗證、schemas、`bot/` Discord bot（自架模式
  **與**跑同一份程式的官方託管 bot）、範例伺服器、儀表板匯入處理、
  Agent 授權／VERANTH Pass 驗證邏輯。權限邊界也算：破壞性動作、
  管理員頻道改向、官方公告權限包的變更都需要「管理員」權限；若只有
  「管理伺服器」就能做這些，那是安全 bug，不是功能。
- 不在範圍：第三方平台本身（Discord、免費主機）、使用者自架環境的
  設定錯誤、合成資料的「誤判」（那是準確率議題，請走一般 issue
  並附合成重現）。
- 已知限制（合成校準、知規則底線、範例伺服器僅供本機）見 [BENCHMARK.md](BENCHMARK.zh-TW.md)
  與 [docs/FAQ.md](docs/FAQ.zh-TW.md)；範例伺服器不要公開部署。

## 安全原則（現行）

- Shadow mode 預設；評估失敗永不自動阻擋；低信心／單一訊號不 block。
- 識別碼先雜湊（假名化，非匿名）；不收私訊內容、證件、生物特徵。
- Agent 授權狀態只能由平台後端驗證後填寫，永遠不接受用戶端宣稱（見 [docs/API.md](docs/API.zh-TW.md)）。
- 試用資料最小化、短保留、可刪除；疑似外洩立即停收集並通知。
