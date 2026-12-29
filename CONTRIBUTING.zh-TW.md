# 貢獻指南

> 由 Muse 撰寫（Built with Muse）。

> [文件總覽](docs/INDEX.zh-TW.md) · [README（繁中）](README.zh-TW.md) · [維護／版本／停更政策](docs/MAINTENANCE.zh-TW.md) · [安全政策](SECURITY.zh-TW.md)

狀態：生效中（2026-12-27）。本專案以 Apache-2.0 開源（見 [LICENSE](LICENSE)），
歡迎 issue 與 PR；由 **Muse** 撰寫。簽約、付費、合作邀約一律不理，純開源。

## 先知道維護節奏

個人維護、盡力而為、可能數週無回應；版本與停更政策見
[docs/MAINTENANCE.md](docs/MAINTENANCE.zh-TW.md)。需要即時支援或保證的人請 fork 自架。

## 基本規則

1. **只用合成資料**：issue、PR、測試不得含真人個資、原始 IP、私訊、token 或試用資料；
   含個資的內容會被編輯或刪除。安全問題不要開公開 issue，見 [SECURITY.md](SECURITY.zh-TW.md)。
2. **誠實指標**：任何效能宣稱附分母、問題帳號比例與 FPR；合成結果標明合成，
   不宣稱真實準確率（比例換算見 [BENCHMARK.md](BENCHMARK.zh-TW.md)）。
3. **安全不變量**：低信心／單一訊號／共用網路不 block；shadow 預設；
   agent 授權只能後端驗證；每個處置有理由與申訴路徑。改動這些需附測試與說明。
4. **命名**：指標用 Flagged／Human Review／Batch Review Burden 定義（見 [BENCHMARK.md](BENCHMARK.zh-TW.md)），
   不用含糊的「Review Burden」。
5. **測試**：`npm test` 全過（目前 496 個，496/496）；改權重／門檻用 `npm run benchmark` 重跑固定與 held-out 基準，
   並在 PR 報告指標交換。CI 會自動跑測試與範例（`.github/workflows/ci.yml`）。
6. **文件**：改行為就同步文件核心集（清單見 [docs/MAINTENANCE.md](docs/MAINTENANCE.zh-TW.md)）；
   文件雙語並行：英文為準（canonical），每份 *.zh-TW.md 是繁體中文對照版，改動時中英一起同步。
7. **授權**：貢獻即同意以 Apache-2.0 授權；commit 請加 DCO `Signed-off-by`，不簽 CLA。
8. **行為準則**：見 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.zh-TW.md)。
