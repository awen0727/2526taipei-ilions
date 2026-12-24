# 群愛獅子會簽到系統 V3

| 頁面 | 使用者 | 用途 |
|---|---|---|
| `index.html` | 會員 | 掃碼簽到、填來賓、活動報名、查自己的出席 |
| `admin.html` | 現場人員、管理員、擁有者 | 櫃台簽到、會員、活動、職位、統計、設定 |
| `board.html` | 投影電腦 | 顯示簽到 QR Code 與到場名單 |

網頁放在 Cloudflare（只發布 `public/`），後端是 Google Apps Script，資料放在 Google 試算表。
V3 沿用 V2 的試算表格式，`setup()` 只補上缺少的分頁與欄位，既有會員、綁定與出席紀錄都會保留。

## 先在電腦上試用

需要 Node.js 22。LINE 登入與試算表都是模擬的，不會碰到真實資料。

```bash
cd v3 && npm run dev
```

執行測試：

```bash
cd v3 && npm test
```

## 正式安裝

### 1. 備份與測試用試算表

在 Google 雲端硬碟把 V2 試算表「建立副本」。先用副本測試，沒問題再把 `SPREADSHEET_ID` 換成正式的那份。
試算表只分享給真正需要的人。能打開試算表的人就能看到全部資料，也能修改 `Admins` 分頁讓自己成為管理員。

### 2. 建立 Apps Script

1. 到 [script.google.com](https://script.google.com) 建立**新的獨立專案**，不要改 V2 的專案。
2. 「專案設定」勾選「顯示 appsscript.json」。
3. 貼上 `apps-script/` 的 `Code.gs`、`Setup.gs`、`appsscript.json`。
4. 「專案設定 → 指令碼屬性」新增：

| 屬性 | 內容 |
|---|---|
| `SPREADSHEET_ID` | 試算表網址 `/d/` 與 `/edit` 之間那一段 |
| `LINE_CHANNEL_ID` | LINE Login Channel 的 Channel ID（不是 LIFF ID） |

5. 在編輯器執行 `setup`，同意授權。
6. 「部署 → 新增部署作業 → 網頁應用程式」，執行身分選「我」，存取權選「所有人」，複製 `/exec` 網址。

### 3. 把網站放上 Cloudflare

1. 先把 V3 合併到 `main`。
2. Cloudflare 後台進入 Workers & Pages，建立 Worker 並連接這個 GitHub 儲存庫。
3. 設定：

| 欄位 | 內容 |
|---|---|
| 專案名稱 | `ilions-checkin`（要和 `wrangler.jsonc` 的 `name` 相同） |
| Production branch | `main` |
| Root directory | `v3` |
| Build command | 留空 |
| Deploy command | `npx wrangler deploy` |

4. 部署後會得到 `https://ilions-checkin.<您的子網域>.workers.dev`。要用自己的網域，請先在該 Worker 的網域設定加入，再做下一步。

之後每次更新 `main` 都會自動發布。使用自有網域時請保持 Rocket Loader 關閉，它會改寫網頁程式，被本站的安全政策擋下。

### 4. 建立 LIFF 並填寫 `config.js`

在同一個 LINE Login Channel 新增一個 LIFF App，不要改 V2 的：

- Endpoint URL：Cloudflare 網址的**根目錄**，例如 `https://ilions-checkin.<您的子網域>.workers.dev/`（管理台才能共用）
- Scope：`openid`、`profile`

把 Apps Script 的 `/exec` 網址與 LIFF ID 填入 `public/config.js`，推送到 `main`。這兩個值本來就是公開的，其他任何密鑰都不要寫進這個檔案。

日後若更換網域，要同步修改 LIFF 的 Endpoint URL，看板也要重新配對。

### 5. 成為第一位擁有者

1. 在 Apps Script 編輯器執行 `createOwnerInvite`，從執行紀錄複製邀請碼（30 分鐘有效）。
2. 開啟 `admin.html`，用 LINE 登入，輸入邀請碼。
3. 之後在「設定 → 邀請人員」加入其他人。建議至少兩位擁有者。

### 6. 停用舊系統

V3 演練正常後，**到 Apps Script 把 V1 與 V2 的部署作業封存**。舊網址只要還開著，V3 的防護就能從舊入口繞過。
並行期間請不要用兩個版本對同一份試算表同時簽到，兩邊的鎖定機制互不相通，可能出現重複紀錄。

## 每次活動

1. 「活動 → 建立活動」，會員即可報名。
2. 投影電腦：「設定 → 新增看板」，在該電腦開啟配對連結。借用的電腦選 1 天。
3. 活動開始時按「開放簽到」，會員掃描投影的 QR Code。
4. 沒帶手機或沒有綁定的會員，由櫃台在「現場簽到」搜尋姓名協助。
5. 結束時按「結束簽到」，試算表的 `AttendanceRecords` 會自動更新。

## 資安設計

| 風險 | V3 的作法 |
|---|---|
| 密鑰寫在公開網頁 | 前端沒有任何密鑰。看板用一次性連結配對，憑證可撤銷、會到期，且只能讀看板 |
| 多人共用一組管理密碼 | 每人用自己的 LINE 登入，分三種權限，停權立即生效，操作紀錄記名 |
| 冒名綁定 | 不再依 LINE 名稱自動核准；已綁定的會員不會被新申請覆蓋 |
| 人不在現場也能簽到 | QR Code 每分鐘更換，掃描後換成只限本人、本場、10 分鐘的簽到票 |
| 網頁注入惡意程式 (XSS) | 全部以純文字輸出，並以 CSP 限制可載入的程式來源 |
| 試算表／CSV 公式注入 | 文字一律以純文字寫入，匯出時另外處理公式開頭 |
| 網頁被嵌入釣魚網站 | `public/_headers` 禁止嵌入，並強制 HTTPS、關閉相機與定位等權限 |
| 過度授權 | Apps Script 只能讀寫試算表與連線到 `api.line.me` |
| 洩漏內部資訊 | 錯誤細節只留在執行紀錄；LINE userId 不傳到瀏覽器 |

### 仍然存在的限制

- 現場的人若立刻把 QR Code 畫面傳給別人，對方在約 3 分鐘內仍可能完成簽到。名單會即時顯示在看板，現場可以察覺並由櫃台撤銷。
- Cloudflare 只保護網頁。Apps Script 網址仍可直接呼叫，所以權限檢查全部在後端執行，不依賴 Cloudflare。
- LINE 官方 SDK 會持續更新，無法鎖定檔案雜湊，只能限制來源網域。
- `noindex` 只請搜尋引擎不要收錄，不是存取限制。

### 出事時

| 情況 | 處理 |
|---|---|
| 看板電腦遺失或忘記登出 | 「設定」撤銷該看板 |
| 管理人員離任或手機遺失 | 「設定」停權 |
| 懷疑登入憑證外洩 | 執行 `signOutEveryone()` |
| 所有擁有者都無法登入 | 執行 `createOwnerInvite()` |

更新 `Code.gs` 後，要到「管理部署作業 → 編輯 → 新版本」才會生效，網址不會改變。

## 第三方程式

`public/vendor/qrcode.mjs`：[qrcode-generator](https://www.npmjs.com/package/qrcode-generator) 2.0.4，MIT 授權。
