# VERANTH 品牌資產（logo 使用說明）


> Built with Muse（由 Muse 撰寫）。
> [專案 README](../README.zh-TW.md) · [品牌頁（瀏覽器開啟）](logo-preview.html) ·
> [常見問題](../docs/FAQ.zh-TW.md)

狀態：**開源（Apache-2.0）。** 這裡的檔案與專案其他部分一樣以 Apache-2.0
授權，只有一個商標限制：授權不授予使用 VERANTH 名稱或 logo 冒充官方／
暗示背書的權利（見 [../NOTICE](../NOTICE)）。fork 與衍生產品請使用
自己的名稱與 logo。

署名：VERANTH 由 **Muse** 撰寫（Built with Muse）。

## Logo 是什麼

已選定 **A「人，在網絡裡」**：V 是驗證，三個實心點是帳號網絡，中間的
空心點加肩膀弧線是一個真人。一句話講完 VERANTH 在做什麼——從一群帳號裡
分辨真人。黑白低調極簡，不用盾牌、鎖頭，不用彩色。

## 檔案清單（用哪一個）

| 檔案 | 用途 | 底色 |
|---|---|---|
| [logo.svg](logo.svg) | 主版：圖標＋VERANTH＋英文副標 | 黑底（自帶） |
| [logo-on-light.svg](logo-on-light.svg) | 白底版：文件、列印、淺色頁面 | 白底（自帶） |
| [logo-transparent.svg](logo-transparent.svg) | 透明底白字：放在深色背景或照片上 | 透明 |
| [logo-mono-white.svg](logo-mono-white.svg) | 單色白：蓋章、單色印刷、深色底 | 透明 |
| [logo-mono-black.svg](logo-mono-black.svg) | 單色黑：蓋章、單色印刷、淺色底 | 透明 |
| [logo-mark.svg](logo-mark.svg) | 只有圖標（白）：頭像、小圖示、品牌列 | 透明 |
| [logo-mark-black.svg](logo-mark-black.svg) | 只有圖標（黑）：白底上的頭像、小圖示 | 透明 |
| [favicon.svg](favicon.svg) | 瀏覽器分頁小圖示（自帶黑底圓角） | 黑底（自帶） |
| [og-image.svg](og-image.svg) | 社群分享圖原始檔 1200×630（黑底＋一句話＋署名） | 黑底（自帶） |
| [og-image.png](og-image.png) | 社群分享圖 PNG 版 1200×630，由 og-image.svg 渲染，給 Open Graph／Twitter 卡片用——`og:image` 要指這個檔 | 黑底（自帶） |
| [showcase.zh-TW.svg](showcase.zh-TW.svg) | 產品展示示意圖（繁中版）1200×675（**示意圖，非截圖**） | 黑底（自帶） |
| [showcase.svg](showcase.svg) | 產品展示示意圖（英文版） | 黑底（自帶） |
| [real-card-example.en.svg](real-card-example.en.svg) | 真實建議卡的英文重繪版（真實 Discord 伺服器跑出來的卡，同一帳號、同分數：信任 81、像機器人 14、一起行動風險 5） | Discord 深色（自帶） |
| [real-card-example.svg](real-card-example.svg) | 同一張真實卡的繁體中文原始截圖，包在 SVG 裡 | Discord 深色（自帶） |
| [logo-preview.html](logo-preview.html) | 品牌頁：大小、底色對照、守則，離線單檔 | — |
| `bot-avatar.png`（本機產生檔，**不在倉庫裡**） | Discord bot 頭像／App Icon，1024×1024 PNG。Discord 不收 SVG 上傳，先跑 `node scripts/make-bot-avatar.mjs` 從 logo-mark.svg 產生，再到 Developer Portal 上傳（見 bot/SETUP.zh-TW.md 第 1 步）。由 Muse 撰寫 | 黑底（自帶） |

分不清透明版與單色版時：透明版（logo-transparent）副標是灰的，是主版的
去底版；單色版整支只有一種顏色，給印刷、蓋章、只能用一色的場合。

社群分享圖的部署注意事項：多數平台的分享預覽（Open Graph）只吃 PNG／JPG，
不吃 SVG，而且 `og:image` 要用絕對網址。所以倉庫裡附了渲染好的
[og-image.png](og-image.png)（1200×630）放在 SVG 原始檔旁邊，`home.html`
的 `og:image`／`twitter:image` 指向 GitHub Pages 上的 PNG 絕對網址。
改了 `og-image.svg` 就要在同一次修改裡把 `og-image.png` 以 1200×630
重新渲染，不要直接掛 SVG 假裝會顯示。

展示圖的誠實提醒：`showcase.zh-TW.svg` 是照範例實跑數字畫的**示意圖**，
不是產品截圖，圖上也這樣標。引用時不要拿掉「示意圖，非截圖 · 練習資料」
的說明，不要讓人誤會那是真實社群畫面。

## 間距（安全距離）

logo 四周至少留「圖標裡空心點的直徑」這麼寬的空白，裡面不要放文字、
按鈕或其他圖標。白話版：logo 旁邊先空出一小塊呼吸空間，不要貼著邊、
不要跟別的東西擠在一起。主版檔案本身已經內建留白，整張圖直接用就好；
自己排版時比照那個比例留。

## 最小尺寸（再小就不要用）

| 用法 | 最小寬度 | 理由 |
|---|---:|---|
| 圖標＋VERANTH＋副標（主版） | 160px | 副標小字再小就糊 |
| 圖標＋VERANTH（無副標） | 110px | 字距要看得出來 |
| 只有圖標 | 20px | 再小只剩一團線 |
| 分頁圖示 favicon | 16px | 已另外加粗線條，專為小尺寸 |

低於最小尺寸時，寧可只用圖標、或只用文字「VERANTH」，不要把整支 logo
硬縮到看不清。

## 顏色（只有黑白灰）

| 顏色 | 用在哪 |
|---|---|
| `#0a0a0a` | 背景黑、單色黑 |
| `#f4f4f4` | 主文字白、白底版底色、單色白 |
| `#a8a8a8` | 次要文字（深色底上仍清楚） |
| `#262626` | 卡片邊框、分隔線 |

不要加藍色或其他彩色，不要漸層，不要發光。VERANTH 的質感來自留白與
對比，不是顏色。

## 不要怎麼用

- ✕ 不要拉伸或壓扁（寬高比要保持原樣）。
- ✕ 不要換顏色、加漸層、加陰影、加外框光暈。
- ✕ 不要改字距、換字體、把副標拿掉又放大主字。
- ✕ 不要放在花俏照片或低對比背景上（白字放淺色底＝看不見）。
- ✕ 不要把 B、C 兩個未採用方向拿去用（只留作紀錄，見品牌頁）。
- ✕ 不要用 logo 暗示「官方認證／官方背書」。
- ✕ 不要裁掉圖標的節點或把空心點填實（那個「人」會消失）。

## 下載與使用

這些大多是 SVG 向量檔：瀏覽器、簡報、文件都能直接開，放大不糊。
例外是 `og-image.png`（分享預覽不吃 SVG，所以附上，見上方部署注意事項）、
`real-card-example.svg`（截圖包在 SVG 裡）、`logo-preview.html`，
以及本機產生、不在倉庫裡的 `bot-avatar.png`。
在專案裡引用用相對路徑，例如 `home.html` 以
`assets/real-card-example.en.svg` 載入真實卡；GitHub 上的 README 則用
`raw.githubusercontent.com` 絕對網址引用 logo、展示圖與真實卡。
需要其他 PNG 時用任何 SVG 轉圖工具以目標尺寸的 2 倍輸出再縮小，邊緣最乾淨；
除了 `og-image.png`，本專案不預先附 PNG，避免多一份會過期的檔案。
