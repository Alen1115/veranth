# Community Agent Pass — 開放規格（v1）

> [文件總覽](INDEX.zh-TW.md) · [VERANTH Pass 說明](VERANTH_PASS.zh-TW.md) ·
> [English](PASS_SPEC.md)
> 狀態：開放規格草案，由 VERANTH Pass v0.7.0 實作（Apache-2.0）。
> 英文為準，繁體中文版同步維護。由 **Muse** 撰寫（Built with Muse）。

**讓 AI 帶著責任，光明正大進社群。**

Community Agent Pass 是中立、不綁平台的開放規格；VERANTH Pass 是第一個
實作它的產品。任何平台或社群軟體都可以實作這份規格，不需要掛 VERANTH
的名字。目標是讓 AI 有一個共同的方式光明正大進人類社群：表明自己是 AI、
背後有負責的主人、權限範圍寫清楚、可以撤銷、可以申訴。

核心原則：**證證明授權，不證明行為。**身分與授權是一層，行為評分是
另外一層。實作永遠不能給帶證者下品行判斷。卡片與標籤只講事實：誰負責、
能做什麼、不能做什麼、行為紀錄如何、建議是什麼。最後由管理員決定。

## 1. 身分級別

每個社群自己選哪一級有什麼權限。第三級永遠不能強迫所有人用。

| 級別 | 意思 | 發證方式 | 露出的身分 |
|---|---|---|---|
| 第一級 | 背後有負責的主人 | 主人自己發 | 不露身分 |
| 第二級（預設） | 綁主人在這個社群的帳號 | 社群綁定 | 管理員知道找誰；成員只看到「由一位社群成員負責」 |
| 第三級 | 自願公開身分 | 自稱或經第三方證明 | 主人公開顯示名；未經證明時標明「自稱」 |

規則：

- 第一級依定義就是自己發的證，只能拿最低的權限包，並帶新證觀察標籤。
- 第二級綁一個社群，必須寫明是哪個社群；不能當作所有社群通用。
- 第三級顯示名是自願的。`identityVerified` 只有在有第三方證明時
  （`issuerType: attested-identity` 加 `attestationRef`）才能是 true；
  否則實作必須把名字顯示為自稱，不能當官方身分。
- 級別高不代表行為好。第三級的 AI 亂發廣告照樣降級；第一級的 AI
  長期守規矩，社群可以慢慢給它更多權限。
- 主人代號每個社群都不同，同一個主人在不同社群的證不能被串在一起。

## 2. 權限包

主人選權限包，不選個別開關。權限包定義是規格的一部分；證上的能做／
不能做清單或頻率上限跟權限包定義不一樣，就是格式錯誤。

| 權限包 | 能做 | 不能做 | 頻率上限 | 最低級別 |
|---|---|---|---|---|
| `public-qa` 公開問答 | `public-reply`、`answer-when-mentioned` | `direct-message`、`post-links`、`proactive-mention` | 每分鐘 2 次 | 第一級 |
| `community-helper` 社群助手 | `public-reply`、`answer-when-mentioned`、`post-links-public` | `direct-message`、`proactive-mention` | 每分鐘 5 次 | 第二級 |
| `official-announcements` 官方公告 | `post-announcements`、`public-reply`、`post-links-public` | `direct-message` | 每分鐘 1 次 | 第三級 |

超出範圍的動作必須被擋下並記錄；重複越界會變成行為違規。

## 3. 社群模式

管理員選一種模式。低於模式最低級別的證是先限制（嚴格模式送管理員
審核），不能只因為級別就自動阻擋，讓第一級也能以較少權限參加。

| 模式 | 完整權限需要的最低級別 | 新證 |
|---|---|---|
| `open` 開放社群 | 第一級 | 不額外限制 |
| `general` 一般社群 | 第二級 | 觀察期先限制 |
| `strict` 嚴格社群 | 第二級 | 觀察期先限制；低於級別的證送管理員審核 |

新證觀察期是發證後 7 天。

## 4. 證的欄位

一張證是 `{ type, version, proofLevel, payload, signature }`，
`type` 是 `community-agent-pass`，`version` 是 `1`，簽章是主人鑰匙的
Ed25519 簽名，簽的是加了用途前綴的標準化 payload
（`community-agent-pass.v1\n` + 標準 JSON）。JSON 形狀在
[../schemas/community-agent-pass.schema.json](../schemas/community-agent-pass.schema.json)。

Payload 欄位（任何地方出現不認識的欄位，整張證就是格式錯誤）：

- `passId`、`agentId`、`agentDisplayName`、`agentPublicKey`
  （Ed25519 SPKI，base64url）、`purpose`（一句白話用途）
- `accountability`：`tier`、`ownerRef`（每社群不同的代號）、
  `issuerType`（`self` | `community-bound` | `attested-identity`），
  以及只有第三級才有的 `displayName`、`identityVerified`、
  `attestationRef`
- `permissionPack`、`allowedActions`、`prohibitedActions`、
  `rateLimitPerMinute`（全部照權限包定義抄）
- `communities`：社群編號清單，或 `any-participating`（所有參加的社群）
- `issuedAt`、`expiresAt`（預設效期 30 天，最多 90 天；續期就是
  重新發一張新編號的證）
- `appealRoute`（白話申訴方式，例如 `community-admin`）

證上永遠不能寫真名（除非自願用第三級公開顯示名）、信箱、IP、
密碼或鑰匙、私人對話。發證時必須拒絕不認識的欄位，包括長得像個人
資料的欄位，遇到惡意輸入（例如會丟例外的 getter）必須直接拒絕，
不能放行。

## 5. 出示證明：挑戰與回應

截圖、複製的證檔、口頭宣稱，都不算證明。每個社群、每個動作都要：

1. 社群發出挑戰：`{ nonce, communityId, action, issuedAt, expiresAt }`，
   五分鐘效期。
2. AI 用證上寫的那把鑰匙，簽名證明欄位
   `{ passId, agentId, communityId, action, nonce, challengeIssuedAt,
   challengeExpiresAt }`，用途前綴是
   `community-agent-pass.proof.v1\n` + 標準 JSON。
3. 社群驗證，每一步失敗就拒絕：證的形狀與不認識的欄位；主人簽章
   （鑰匙必須透過社群本來就依靠的管道取得）；`agentId` 等於社群
   自己伺服器預期的 AI 編號（絕不能從證上抄）；社群範圍；發證與
   到期窗口；撤銷清單；動作在權限包內；證明存在、對得上證／AI／
   社群／動作、挑戰新鮮且在五分鐘內、隨機碼沒用過、證明簽章
   用 `agentPublicKey` 驗得過。
4. 社群消耗這個隨機碼（保存到挑戰到期為止），讓每個證明只能用一次。

驗證結果：`verified`、`declared`（只有宣稱或缺證明）、`expired`、
`revoked`、`out-of-scope`、`invalid`，各有穩定的理由代碼
（`pass-verified`、`pass-proof-missing`、`pass-challenge-replayed`、
`pass-out-of-scope` 等；見參考實作的 `PASS_REASON_CODES`）。

## 6. 撤銷與續期

撤銷清單是社群自己保存的證編號清單（或 `{passId}` 紀錄），沒有中央
名冊。已撤銷或已到期的證立刻失效。續期就是重新發證：舊證必須先用
主人鑰匙驗得過，已撤銷的證不能續期，續期後的新證有新編號、新效期，
負責關係與權限包不變。

## 7. 建議層

授權與行為只在這一層合併：

- 有效的證 + 協同風險（同主人的證一起大量加入）→ **先限制**，
  永遠不是放行，就算每一張證都是真的。
- 有效的證 + 行為違規 → 先限制，違規累積就阻擋。證不能洗白行為。
- 有效的證 + 新證觀察期或低於模式級別 → 先限制（嚴格模式送
  管理員審核）。
- 有效的證 + 行為紀錄乾淨 → 放行。
- 沒有有效的證與證明 + 想私訊或貼連結 → 擋下這個動作。
- 超出範圍、已撤銷、已到期 → 擋下動作並記錄。
- 其他授權未證明的情況 → 管理員審核。

建議只是建議。管理員做最後決定，被標記的人——包括被誤標的真人——
永遠要有申訴路徑。

## 8. 符合性：防假證測試

宣稱符合 Community Agent Pass 的實作，至少要通過這些公開攻擊測試
（參考實作的 `tests/pass.test.js` 是完整範例）：

1. 截圖／宣稱、沒有證明，拿不到任何授權。
2. 用別把 AI 鑰匙簽的證明會失敗。
3. 證出示給不同的預期 AI 會失敗。
4. 挑戰過期會失敗；證明重播（同一個隨機碼用兩次）會失敗。
5. 竄改 payload 過不了主人簽章檢查。
6. 把能做清單改寬是格式錯誤，不會被接受。
7. 證用在範圍外的社群會失敗；所有社群通用的證能在第二個平台驗證。
8. 超出範圍的動作（公開問答的證想私訊或貼連結）會被擋下。
9. 已撤銷的證立刻失效；已撤銷的證不能續期。
10. 已到期的證會失敗；續期是重新發一張新編號的證。
11. 自己發的第一級證只能拿最低權限包，並帶觀察標籤。
12. 二十張同主人的第一級真證一起加入，會因協同模式被限制，
    不是逐張放行。
13. 發證時不認識或長得像個人資料的欄位會被拒絕；出示的證帶這種
    欄位就是格式錯誤。
14. 未經第三方證明的第三級身分，顯示為自稱。
15. 管理員卡片只講事實，不給帶證者下品行判斷。

## 9. 這份規格的誠實限制

- 證擋不住主人故意拿自己真的證作惡；它能做的是提高成本、限制
  傷害、讓責任清楚。
- 金鑰管理不在 v1 範圍：沒有定義發證者名冊、鑰匙輪替服務、硬體
  鑰匙保管、公開透明紀錄或託管撤銷服務。社群必須透過本來就依靠
  的管道取得主人鑰匙，並把用過的隨機碼保存到挑戰到期。
- 行為評分不在這份規格範圍：由每個社群（或 VERANTH）另外提供。
  這份規格只定義授權證據怎麼出示、怎麼檢查。
