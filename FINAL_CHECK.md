# VERANTH 上傳前最終把關（FINAL_CHECK）

> 由 **Muse** 撰寫（Built with Muse）。2026-12-27 完成。
> 結論：**可以上傳了。** 本機已 git commit 就緒，只差把 repo 推上 GitHub。

## 定案決定

- [x] 授權：**Apache-2.0**，正式 `LICENSE`（全文）＋ `NOTICE`（署名 Muse、
      商標說明：名稱/logo 不授予冒充官方權利）
- [x] 版本號：**v0.4.0**（首個公開版；`package.json` 與引擎 `VERANTH_VERSION` 同步）
- [x] Repo 名建議：**`veranth`**（若被占用，用 `veranthhq`）
- [x] 套件名 `veranth`、`license: Apache-2.0`；`private: true` 保留，
      防止誤發 npm（不影響 GitHub 開源）
- [x] 政策定案：不託管、不收款、不簽約；簽約／付費／合作邀約一律不理，純開源

## 洩漏掃描（公開檔案集全掃）

- [x] 無真鑰匙／token／密碼／API key（Discord token 格式、GitHub/OpenAI/AWS
      金鑰格式、私鑰檔頭全掃，零命中；只有 `.env.example` 佔位）
- [x] 無 `.env` 實檔（只有範例）；`.gitignore` 完整（`.env*`、金鑰、憑證、
      `internal/`、zip、匯出報告）
- [x] 無個人資料：無姓名、無私人路徑、無 Discord 應用程式／伺服器／頻道 ID、
      無信箱、無聊天紀錄
- [x] 內部過程文件（稽核、決策草稿、私人測試包、試用包、舊版 zip 等）
      已移入 `internal/`，本機保留、**不進公開 repo**
- [x] 公開文件已移除私人脈絡措辭（年齡、家人、未定案草稿字眼全清）

## 文件最終版

- [x] README 中英（開源狀態、Apache-2.0、署名 Muse、比例警告在前）
- [x] 快速開始中英、FAQ（第 10 題改為「可以公開用／商用」）
- [x] SECURITY（生效版：GitHub 私下通報）、CONTRIBUTING（DCO、Apache-2.0）、
      CODE_OF_CONDUCT（生效版）、維護政策（不簽約不收款）
- [x] CHANGELOG 新增 v0.4.0 首個公開版條目
- [x] 首頁／儀表板／模擬器／啟動頁／品牌頁徽章改「開源 · Apache-2.0」，
      頁尾署名 Muse；連結檢查零斷裂（測試把關）

## 功能／美觀／安心開心最終驗收

- [x] `npm test` **209/209 全過**（本機含 internal 檢查）
- [x] 公開 repo 模擬（移除 `internal/` 後複製到乾淨資料夾）：**209/209 全過**，
      證明陌生人 clone 下來就能跑、CI 不會因缺內部檔失敗
- [x] `npm run benchmark` 重跑一致（合成 Precision 98.3%、Recall 100%；
      問題帳號佔 1% 換算約 34.7%，不代表真實準確率）
- [x] `npm run examples` 四範例全跑完（✅）
- [x] 介面稽核 `scripts/ui-audit.mjs`：high 0、medium 1（靜態誤報：
      外層 label 已 44px）、low 11（裝飾 svg aria，低風險）
- [x] Bot 維持 shadow only：無踢人／封鎖 API、權限最小、鑰匙只放環境變數

## 誠實剩下（上傳不解決、也不假裝解決）

- 沒真機手機／螢幕閱讀器實測（程式碼層級稽核＋寬度核算）
- 新版 bot 沒連真 Discord 長期驗證；有人加入時建議卡待實機確認
- 合成數字 ≠ 真實準確率；真實校準需要真實社群 shadow 資料
- 知規則攻擊者把協同訊號壓到約 0.38 以下仍可能放行（文件已明講）
- OG 分享圖是 SVG，公開部署網站時要轉 PNG 才會顯示預覽
- `.github/ISSUE_TEMPLATE/config.yml` 裡的 `OWNER/REPO` 上傳後換成正式 repo

## 上傳步驟（白話版）

本機已經 commit 好（`git log` 可看），推上去就公開。兩條路選一條：

**路線 A：用 GitHub 網頁（不用打指令）**

1. 登入 GitHub → 右上角 `+` → New repository
2. Repository name 填 `veranth`，選 **Public**，不要勾 README／.gitignore／LICENSE
   （專案裡都有了）→ Create repository
3. 照 GitHub 顯示的「push an existing repository」指令，在專案資料夾終端機逐行貼上
   （`git remote add origin ...`、`git branch -M main`、`git push -u origin main`）
4. 推完到 repo 的 Settings → Security → 啟用 Private vulnerability reporting
5. 把 `.github/ISSUE_TEMPLATE/config.yml` 的 `OWNER/REPO` 換成你的帳號/repo 名

**路線 B：把 GitHub 連結給 Muse**

把新建 repo 的網址給 Muse，Muse 幫你推（需要你先在 GitHub 建好空 repo，
並確認推送權限）。推完一樣做上面第 4、5 步。

推上去之後：別人可以自由使用、修改、商用（保留授權與署名）；
收不回來，但你不保管資料、不簽約、不收款、不扛責任。
有人找簽約／付錢／合作——不理就好。
