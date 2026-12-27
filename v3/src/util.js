/** 共用工具。時間一律是台灣時間文字（YYYY-MM-DDTHH:mm），可直接比大小。 */
export const clock = { offset: 0 }; // 只供測試調整時間
const HOUR8 = 8 * 3600000;
const local = ms => new Date(Date.now() + clock.offset + HOUR8 + ms).toISOString();
export const taipei = (minutes = 0) => local(minutes * 60000).slice(0, 16);
export const today = (days = 0) => local(days * 86400000).slice(0, 10);
export const now = () => local(0).slice(0, 19);
export const epoch = () => Date.now() + clock.offset;
export const shift = (at, minutes) => new Date(Date.parse(`${at}:00Z`) + minutes * 60000).toISOString().slice(0, 16);

export function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

export function text(value, max, label) {
  const result = String(value ?? "").trim();
  if (label && !result) fail("INPUT", `請填寫${label}`);
  if (result.length > max) fail("INPUT", `${label || "內容"}太長`);
  return result;
}

export function localTime(value, label) {
  const result = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(result) || Number.isNaN(Date.parse(`${result}:00Z`)) || shift(result, 0) !== result) fail("INPUT", `${label}格式不正確`);
  return result;
}

export function dateOnly(value, label) {
  return localTime(`${String(value || "").trim()}T00:00`, label).slice(0, 10);
}

export function birthday(value) {
  const clean = String(value || "").trim().replace(/[年月.\-．／]/g, "/").replace(/日/g, "");
  const match = clean.match(/^(?:\d{2,4}\/)?(\d{1,2})\/(\d{1,2})$/) || clean.match(/^(\d{2})(\d{2})$/);
  if (!match) return "";
  const [month, day] = [Number(match[1]), Number(match[2])];
  return month >= 1 && month <= 12 && day >= 1 && day <= [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ? `${month}/${day}` : "";
}

export function phone(value) {
  const digits = String(value || "").replace(/\D/g, "").replace(/^8869/, "09");
  return text(/^9\d{8}$/.test(digits) ? `0${digits}` : digits, 20);
}

export const id = prefix => prefix + crypto.randomUUID().replace(/-/g, "").slice(0, 16);

export async function hmac(secret, message, url = true) {
  if (!secret) fail("SETUP", "後端密鑰尚未設定");
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const base64 = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)))));
  return url ? base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : base64;
}

/** 固定時間比較，避免由回應時間猜出簽章。 */
export function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const all = async (env, sql, ...args) => (await env.DB.prepare(sql).bind(...args).all()).results;
export const first = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).first();
export const run = async (env, sql, ...args) => (await env.DB.prepare(sql).bind(...args).run()).meta.changes;
export const stmt = (env, sql, ...args) => env.DB.prepare(sql).bind(...args);
export const auditStmt = (env, actor, action, detail = "") => stmt(env, "INSERT INTO audit (at, actor, action, detail) VALUES (?, ?, ?, ?)", now(), actor, action, detail);
export const audit = (env, actor, action, detail) => auditStmt(env, actor, action, detail).run();
export const setting = async (env, key) => (await first(env, "SELECT value FROM settings WHERE key = ?", key))?.value || "";

/* ---------- 獅子會年度與職位 ---------- */
/** 年度從 7 月 1 日到隔年 6 月 30 日，以起始西元年代表。 */
export const termOf = (day = today()) => Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 7 ? 1 : 0);
export const termEnd = term => `${term + 1}-06-30`;

const ORDER = ["會長", "上屆會長", "第一副會長", "第二副會長", "第三副會長", "副會長", "秘書", "財務", "總管", "聯絡", "糾察"];
export const GROUPS = ["職員團隊", "理事與委員", "會員"];
/** 名單分組：職稱含理事、委員等字的歸一組，沒有職務的是會員，其餘都是職員。 */
export function groupOf(position) {
  if (/理事|監事|委員|主席|顧問|^前/.test(position)) return GROUPS[1];
  return !position || /^(會員|獅友)$/.test(position) ? GROUPS[2] : GROUPS[0];
}
const rank = position => { const at = ORDER.indexOf(position); return GROUPS.indexOf(groupOf(position)) * 100 + (at < 0 ? 50 : at); };
export const byPosition = (a, b) => rank(a.position) - rank(b.position) || a.position.localeCompare(b.position, "zh-Hant") || a.name.localeCompare(b.name, "zh-Hant");
/** 顯示用姓名「王大明 David」；稱呼「王大明秘書」，沒有職務的稱獅友。 */
export const fullName = row => [row.name, row.english].filter(Boolean).join(" ");
export const honor = row => row.name + (/^(會員|)$/.test(row.position || "") ? "獅友" : row.position);
