# 維護、版本與停更政策

> [文件總覽](INDEX.zh-TW.md) · [README（繁中）](../README.zh-TW.md) · [貢獻指南](../CONTRIBUTING.zh-TW.md) · [安全政策](../SECURITY.zh-TW.md)
> 狀態：生效中（2026-12-27）。

## 誰在維護（先講清楚）

VERANTH 由 **Muse** 撰寫、個人維護。這不是公司產品：
**沒有客服、沒有 SLA、沒有即時回覆承諾**。個人因素可能數週無回應——
這是預期內的，不是棄坑訊號。**不簽約、不收款、不承諾賠償**；
簽約、付費、合作邀約一律不理，純開源（Apache-2.0）。

## 版本政策

- 版本號用語意化版本 `MAJOR.MINOR.PATCH`；首個公開版為 `0.4.0`。
- **1.0 之前 API 不保證相容**：`src/` 匯出、schemas、理由代碼都可能調整；
  每次不相容變更寫進 [../CHANGELOG.md](../CHANGELOG.zh-TW.md) 並升 MINOR。
- 1.0 之後：不相容變更只進 MAJOR，並在 CHANGELOG 寫遷移方式。
- 支援範圍：只支援最新一個 MINOR 線；舊版不回補修復（安全問題視情況例外，
  由維護者判斷）。合成基準數字綁定版本，跨版本不可直接比較，
  引用時必須附版本與問題帳號比例（見 [../BENCHMARK.md](../BENCHMARK.zh-TW.md)）。

## 回應節奏（盡力而為，不是承諾）

- Issue／PR：有空時批次處理；標籤 `needs-info` 超過 60 天無回覆可關閉。
- 安全通報：優先於一般 issue，流程見 [../SECURITY.md](../SECURITY.zh-TW.md)。
- 不接受催修、付費加急或「公司級支援」要求；需要保證的人請自行 fork 自架。
- 只用合成資料討論（見 [../CONTRIBUTING.md](../CONTRIBUTING.zh-TW.md)）；
  含真人個資的 issue 會被編輯或刪除。

## 停更政策（寫在前面，免得日後誤會）

- 維護者可以隨時**暫停或停止維護**，不需事先通知，也不欠任何人新功能。
- 停更時盡力在 README 頂部標示「已暫停維護」與最後版本；做不到時以
  最後一次 commit 為準。
- **歡迎 fork**：在 Apache-2.0（見 [../LICENSE](../LICENSE)）允許範圍內，
  任何人可 fork 自行維護；fork 不得冒充官方，
  也不得使用未授權的商標／名稱暗示背書。
- 停更不影響已取得的授權權利（以正式 LICENSE 為準）；但不提供託管、
  資料保管或遷移服務——本專案本來就不託管任何人的資料。

## 文件核心集（控制維護量）

雙語維護是單人維護文件的主要負擔，因此分級：

- **核心集（改版必同步）**：`README.md`（英文）、`README.zh-TW.md`（繁中）、`docs/QUICKSTART.md`、
  `QUICKSTART.en.md`、`BENCHMARK.md`、`docs/DEVELOPER.md`、`docs/API.md`、
  `CHANGELOG.md`。
- **次要文件**：標日期維護；內容過時先在開頭標「可能過時，以核心集為準」，
  不為同步而同步。清單見 [INDEX.md](INDEX.zh-TW.md)。
- 文件雙語並行：英文為準（canonical），每份 `*.zh-TW.md` 是繁體中文對照版；核心集改版時中英一起更新，次要文件隨時間跟上。
- 新文件先問能否併入既有文件；能併就不開新檔。
