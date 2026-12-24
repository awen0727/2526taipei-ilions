// 在 Node 裡模擬 Apps Script 服務，讓「正式的」Code.gs 能在本機執行與測試。
// 刻意模擬試算表的危險行為：= 開頭會變公式、像日期的字串會變成日期。
import { createHash, createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const signed = buffer => [...buffer].map(byte => (byte > 127 ? byte - 256 : byte));
const unsigned = bytes => Buffer.from(bytes.map(byte => byte & 255));

function parseInput(value) {
  if (typeof value !== "string") return value;
  if (value.startsWith("'")) return value.slice(1);
  if (/^[=+]/.test(value)) return "#FORMULA_EXECUTED";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T00:00:00+08:00`);
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

class Sheet {
  constructor() { this.data = []; this.maxRows = 5; }
  getLastRow() { return this.data.length; }
  getLastColumn() { return Math.max(0, ...this.data.map(row => row.length)); }
  getMaxRows() { return this.maxRows; }
  insertRowsAfter(_, count) { this.maxRows += count; }
  setFrozenRows() {}
  deleteRow(row) { this.data.splice(row - 1, 1); }
  getDataRange() { return this.getRange(1, 1, this.getLastRow(), this.getLastColumn()); }
  getRange(row, column, height = 1, width = 1) {
    if (row + height - 1 > this.maxRows) throw new Error("The coordinates of the range are outside the dimensions of the sheet.");
    const cells = () => Array.from({ length: height }, (_, r) =>
      Array.from({ length: width }, (_, c) => this.data[row - 1 + r]?.[column - 1 + c] ?? ""));
    const setValues = values => values.forEach((line, r) => line.forEach((value, c) => {
      while (this.data.length < row + r) this.data.push([]);
      const target = this.data[row - 1 + r];
      while (target.length < column + c) target.push("");
      target[column - 1 + c] = parseInput(value);
    }));
    return {
      getValues: cells, setValues, setValue: value => setValues([[value]]),
      clearContent: () => {
        setValues(cells().map(line => line.map(() => "")));
        while (this.data.length && this.data.at(-1).every(cell => cell === "")) this.data.pop();
      }
    };
  }
}

export function createBackend({ channelId = "1234567890" } = {}) {
  const sheets = {};
  const properties = { LINE_CHANNEL_ID: channelId, SPREADSHEET_ID: "sheet" };
  const cache = new Map();
  const logs = [];
  const clock = { offset: 0 };
  let locked = false;

  class MockDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(Date.now() + clock.offset); }
    static now() { return Date.now() + clock.offset; }
  }
  const spreadsheet = {
    getSheetByName: name => sheets[name] || null,
    insertSheet: name => (sheets[name] = new Sheet())
  };
  const blob = data => {
    const buffer = typeof data === "string" ? Buffer.from(data, "utf8") : unsigned(data);
    return { getBytes: () => signed(buffer), getDataAsString: () => buffer.toString("utf8") };
  };
  const line = { calls: 0, status: 200 };

  const sandbox = {
    Date: MockDate,
    console: Object.fromEntries(["log", "warn", "error"].map(level => [level, text => logs.push(String(text))])),
    SpreadsheetApp: { openById: () => spreadsheet, flush() {} },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => properties[key] ?? null,
      getProperties: () => ({ ...properties }),
      setProperty: (key, value) => { properties[key] = value; },
      deleteProperty: key => { delete properties[key]; }
    }) },
    CacheService: { getScriptCache: () => ({ get: key => cache.get(key) ?? null, put: (key, value) => cache.set(key, value) }) },
    LockService: { getScriptLock: () => ({
      tryLock: () => { if (locked) throw new Error("nested lock"); locked = true; return true; },
      releaseLock: () => { locked = false; }
    }) },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: text => ({ setMimeType: () => ({ getContent: () => text }) }) },
    Utilities: {
      Charset: { UTF_8: "utf8" }, DigestAlgorithm: { SHA_256: "sha256" },
      getUuid: randomUUID, newBlob: blob,
      computeDigest: (_, value) => signed(createHash("sha256").update(value, "utf8").digest()),
      computeHmacSha256Signature: (value, key) => signed(createHmac("sha256", key).update(value, "utf8").digest()),
      base64EncodeWebSafe: bytes => unsigned(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_"),
      base64DecodeWebSafe: text => signed(Buffer.from(text, "base64url")),
      formatDate: (date, timeZone) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date)
    },
    // 假的 LINE 驗證端點：簽章欄位為 "valid" 才通過
    UrlFetchApp: { fetch: (_, { payload }) => {
      line.calls++;
      const [, body, signature] = payload.id_token.split(".");
      const ok = signature === "valid";
      return { getResponseCode: () => (ok ? 200 : 400), getContentText: () => (ok ? Buffer.from(body, "base64url").toString("utf8") : "{\"error\":\"invalid\"}") };
    } }
  };
  vm.createContext(sandbox);
  for (const file of ["Code.gs", "Setup.gs"]) {
    vm.runInContext(readFileSync(new URL(`../apps-script/${file}`, import.meta.url), "utf8"), sandbox, { filename: file });
  }
  sandbox.setup();

  return {
    sheets, properties, logs, clock, line, sandbox,
    raw: body => JSON.parse(sandbox.doPost({ postData: { contents: body } }).getContent()),
    call(action, data = {}) { return this.raw(JSON.stringify({ action, ...data })); },
    idToken: (sub, name, extra = {}) => ["e30", Buffer.from(JSON.stringify({
      iss: "https://access.line.me", sub, name, aud: channelId, exp: Math.floor((Date.now() + clock.offset) / 1000) + 3600, ...extra
    })).toString("base64url"), "valid"].join("."),
    login(sub, name) { return this.call("login", { idToken: this.idToken(sub, name) }).session; },
    ownerInvite() { sandbox.createOwnerInvite(); return logs.at(-1).split("\n")[1]; }
  };
}
