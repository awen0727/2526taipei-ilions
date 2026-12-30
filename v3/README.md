# 群愛獅子會 iLions 活動系統（第三版）

獨立系統：資料庫、程式、LINE 頻道、密鑰都只給 iLions 使用，不與其他案子共用。Cloudflare Workers（`src/`）＋ D1 資料庫（`migrations/`）＋ 靜態網頁（`web/`）。

- 測試：`npm ci` 後執行 `npm test`（真正的 D1 本機模擬器＋瀏覽器操作）
- 示範版：`npm run build`，產生 `dist/demo.html`，資料全為虛構
- 部署：`npm run deploy`（網頁檔由 `tools/pack.mjs` 包進程式）
- LINE 選單圖片：改了 `src/line.js` 的選單後執行 `node tools/menus.cjs`

## 原則

- 這個儲存庫是公開的。會員名單、手機、生日只存在 D1，不可寫進程式或提交到 Git。
- 密鑰只存在 Cloudflare：`SESSION_SECRET`、`OWNER_CODE`、`LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`、`LINE_LOGIN_CHANNEL_SECRET`。

## 獅子會年度

年度為 7/1 到隔年 6/30。管理權限預設到年度結束，出席報表按年度統計。系統不使用職位，會員一律稱獅友；資料庫的 `roles` 表和 `people` 檢視是早期版本留下的，程式不再讀寫。

## 活動登記項目

餐點、尺寸、小活動等題目存在 `forms`，會員的答案存在 `answers`。這兩張表由 `src/form.js` 在啟動時自動建立，不必另外執行 SQL。

## 第一次上線

1. `npx wrangler d1 create ilions-hub`，把得到的 `database_id` 填進 `wrangler.jsonc`。
2. `npx wrangler d1 migrations apply ilions-hub --remote`。
3. 在 Provider「2526 taipei ilions」的 LINE Login 頻道（2008815660）**新增**一個 LIFF 應用程式，Endpoint 填新網址，scope 勾 `openid`、`profile`。官方帳號也在這個 Provider，機器人才認得會員。
4. 填好 `wrangler.jsonc` 的 `SITE_URL`、`LIFF_ID`、`LINE_BOT_CHANNEL_ID`（官方帳號的 Messaging API 頻道，須與 LINE Login 在同一個 Provider）。`SITE_URL` 也要列入 LINE Login 的 Callback URL。
5. 用 `npx wrangler secret put 名稱` 逐一設定上面五個密鑰。`SESSION_SECRET` 用隨機長字串，`OWNER_CODE` 自訂一組不外流的代碼。
6. `npm run deploy`，再開啟 `https://liff.line.me/<LIFF_ID>?i=<OWNER_CODE>` 成為總管理者。此代碼只在還沒有任何管理者時有效。
7. 後台「設定 → LINE 與會員畫面」依檢查清單接上機器人。

## 從第二版搬資料

把第二版的 Google 試算表下載成 Excel，在後台「設定 → 資料與紀錄 → 搬移資料」選擇檔案。會先顯示筆數和問題，確認後才寫入，可重複執行。

- 搬入：會員、活動、報名、出席、攜伴姓名。
- 不帶入：職位、LINE 綁定（第二版的頻道在另一個 Provider，編號不通用，搬完用「邀請綁定」發連結）、人臉資料。
- 第二版沒有活動時間，一律先設為 18:00；手機和生日請用「匯入名冊」補上。
