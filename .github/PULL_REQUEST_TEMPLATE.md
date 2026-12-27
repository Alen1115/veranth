<!--規則見 CONTRIBUTING.md，維護節奏見 docs/MAINTENANCE.md -->

## 這個 PR 做什麼

<!-- 一句話 + 連結相關 issue -->

## 檢查清單

- [ ] 只用合成資料；不含真人個資、原始 IP、私訊、token 或試用資料
- [ ] `npm test` 全過（目前 209 個）
- [ ] 若改權重／門檻：已重跑固定與 held-out 基準，並在下方報告指標交換（附分母與問題帳號比例）
- [ ] 安全不變量未破壞：低信心／單一訊號／共用網路不 block、shadow 預設、agent 授權只認後端驗證、處置有理由與申訴路徑
- [ ] 文件核心集已同步（README／QUICKSTART 中英／BENCHMARK／DEVELOPER／API，視改動範圍）
- [ ] commit 含 DCO `Signed-off-by`（Apache-2.0，見 LICENSE）

## 指標交換（改判斷邏輯時必填）

<!-- 例：Precision 98.3%→x、Recall 100.0%→y、FPR 1.9%→z（問題帳號佔 52%，合成；npm run benchmark 重跑） -->
