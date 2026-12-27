# VERANTH Discord bot（自架、只建議）

真 bot 程式，零依賴（不用裝任何套件）：Node ≥22 內建 WebSocket
（即時連線）直連 Discord Gateway（Discord 的即時事件通道），
fetch（內建網路請求）貼建議卡。不用 discord.js、不用 npm install。
第一次裝照 [SETUP.md](SETUP.zh-TW.md) 一步步做就好，這頁是給開發者看的摘要。

- 有人加入 → 算公開加入訊號（帳號年齡、1/10/30 分鐘加入速率、同批同齡比例、
  無頭像比例、名稱模板、pending＝還沒完成入群篩選、public_flags＝公開徽章等）→ VERANTH 批次評估
  （看得到群集）→ 管理員頻道貼白話建議卡（含這波加入上下文與誠實限制）
- 純加入特徵最高到 review（審核）：就算極端 raid（多個新帳號、無頭像、
  同模板同時湧入）也最多建議審核、永遠不會 block。block 建議需要加入
  之外的實測危害證據（例如檢舉成立、越界濫用），只看加入的 bot 沒有
  收集這些。一群老朋友同時加入最多 challenge。量不到的訊號（受益者、IP、檢舉等）
  直接省略不假造，把握因此有上限——見 [SETUP.md](SETUP.zh-TW.md)「它怎麼判斷」
- **Shadow only（只建議模式）**：程式裡沒有踢人／封鎖／改身分組的 API（呼叫介面），永遠只建議；卡片含分數方向、管理員下一步與申訴提醒
- ⚠️ **只能放私人頻道，而且 bot 會自己把關**：建議卡有成員名稱、分數和理由，管理員頻道
  只能讓管理員／審核人員看，絕對不要用 `#general` 這類公開頻道。
  bot 在啟動時、定期、和每張卡貼出之前都會查（結果快取 60 秒）：
  `@everyone` 必須被明確拒絕「看頻道」、頻道必須在綁定的伺服器裡，
  被允許看的身分組會印在紀錄裡讓你確認。公開或查不到權限就拒絕貼卡（寧可不貼）。
- **只綁一個伺服器**：`VERANTH_GUILD_ID` 必填，其他伺服器的加入一律忽略。
  Developer Portal 裡的 **Public Bot** 要關掉，只有你能把 bot 加進伺服器（SETUP 第 3 步）。
- 權限最小：View Channels + Send Messages + Embed Links（建議卡是 embed，私人頻道少了會 403）+ SERVER MEMBERS INTENT；
  不開 MESSAGE CONTENT INTENT，不讀訊息內容
- 健壯性：斷線退避＋jitter（隨機抖動，避免大家同時重連）重連、session resume（接續舊連線）、心跳 ACK（確認連線還活著的回應）殭屍偵測、
  貼卡 429/5xx 自動重試、重複加入去重、記憶體上限、設定驗證白話錯誤
- token 只從 `bot/.env` 或環境變數讀，`.env` 已 gitignore，絕不上傳

開始：照 [SETUP.md](SETUP.zh-TW.md) 一步步做；啟動／重啟看專案根目錄 `launch.html`
（離線單檔，一鍵複製指令）或 `bot/start.bat`／`bot/start.sh` 範本，
也可以 `npm run bot`。本機終端機跑法只適合測試；
**正式用推薦放到雲端 24 小時跑**（不用開終端機），教學見
[../docs/CLOUD_DEPLOY.md](../docs/CLOUD_DEPLOY.zh-TW.md)，範例設定檔
`Dockerfile`／`Procfile`／`render.yaml`／`fly.toml` 在專案根目錄，
鑰匙放平台環境變數、不進程式碼。
假測試（免鑰匙免網路，跑完看到「✅ 假測試跑完」就是成功）：`node bot/mock-test.js`

## 誠實限制（裝之前先懂）

- 合成校準不代表真實準確率：合成精確率 98.3% 是問題帳號佔 52% 時的
  數字；真實比例 1% 時換算約 34.7%，被標記者多數是正常人，所以建議卡
  以軟性挑戰為主、永遠不自動封鎖（shadow only）。
- 量不到的訊號（IP、訊息內容、檢舉、受益者）直接省略，卡片上的
  「判斷把握」有上限（約 62）；前幾個 raid 帳號證據未累積時可能先被
  建議放行，要看卡片的「這波加入」上下文。
- 農場讀懂規則、壓低協同訊號或拆成小群慢慢進來，仍可能漏放
  （知規則底線）；bot 是幫管理員省審核時間，不是保證抓光假帳號。
- 版本注意：bot 要 Node 22+，SDK 範例只要 Node 20+，別裝錯版。

選配記憶檔（預設關閉）：設定 `VERANTH_MEMORY_FILE` 可在自己機器保留
7 天最小加入特徵，讓重開接回群集、跨天慢速假帳號當同一群算。
不存原始名字、不存鑰匙。見 [SETUP.md](SETUP.zh-TW.md) 第 6 步。

選配 VERANTH Pass 登記檔（預設關閉）：設定
`VERANTH_PASS_REGISTRY=./veranth-passes.json`（可加
`VERANTH_PASS_PRESET=open|general|strict`，預設 general）後，
有登記 [VERANTH Pass](../docs/VERANTH_PASS.zh-TW.md) 的帳號加入時，
建議卡會多一個 Pass 區塊——誰負責、能做什麼、不能做什麼、證明
狀態、建議、成員標籤。Discord 加入事件沒辦法當場挑戰加入者，
所以證明用 `bot/pass-cli.js` 在旁邊完成（挑戰 → 回答 → 登記 →
五分鐘內加入）；登記了證但沒有新鮮即時證明，永遠不會建議放行；
同主人多證協同加入，就算證都是真的也先限制。登記檔只有公開資料
（證、主人公鑰、證明、撤銷清單），留在管理員自己機器上。沒設定
的舊安裝完全不變。完整教學：[SETUP.md](SETUP.zh-TW.md) 第 6 步。
由 Muse 撰寫。
