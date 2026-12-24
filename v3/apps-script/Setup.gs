/**
 * 以下函式只能在 Apps Script 編輯器內手動執行，不會被網頁呼叫。
 * 順序：填好指令碼屬性 → setup() → createOwnerInvite()
 */

/** 建立／補齊資料表。只會新增缺少的分頁與欄位，不會刪除或覆蓋既有 V2 資料。可重複執行。 */
function setup() {
  property_("LINE_CHANNEL_ID");
  const spreadsheet = SpreadsheetApp.openById(property_("SPREADSHEET_ID"));

  Object.keys(SCHEMA).forEach(name => {
    const sheet = spreadsheet.getSheetByName(name) || spreadsheet.insertSheet(name);
    const width = sheet.getLastColumn();
    const headers = width ? sheet.getRange(1, 1, 1, width).getValues()[0].map(String) : [];
    const missing = SCHEMA[name].filter(header => !headers.includes(header));
    if (missing.length) sheet.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
    sheet.setFrozenRows(1);
  });

  const properties = PropertiesService.getScriptProperties();
  if (!properties.getProperty("SIGNING_SECRET")) properties.setProperty("SIGNING_SECRET", randomCode_());
  console.log("設定完成。接著請執行 createOwnerInvite() 取得第一位擁有者的邀請碼。");
}

/** 產生擁有者邀請碼（30 分鐘、限用一次），用於第一次設定，或所有管理員都無法登入時。 */
function createOwnerInvite() {
  const code = createGrant_("invite", { role: "owner", by: "script-editor" }, 30);
  console.log("擁有者邀請碼（30 分鐘內有效，限用一次）：\n" + code);
}

/** 懷疑登入憑證外洩時執行：所有人立即登出，現場 QR 也會更新。看板裝置請另外在管理台撤銷。 */
function signOutEveryone() {
  PropertiesService.getScriptProperties().setProperty("SIGNING_SECRET", randomCode_());
  console.log("已更換簽章金鑰，所有人都需要重新登入。");
}
