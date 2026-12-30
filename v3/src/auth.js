import { epoch, fail, first, hmac, same, text, today } from "./util.js";

const SESSION_HOURS = 12;
/** 可勾選的權限；總管理者擁有全部。 */
export const PERMS = { events: "活動管理", members: "會籍管理", onsite: "現場人員" };

/** 在 LINE 以外的瀏覽器開啟時，用同一個 LINE Login 頻道的網頁登入。 */
async function exchange(env, code) {
  if (!env.SITE_URL || !env.LINE_LOGIN_CHANNEL_SECRET) fail("LOGIN", "網站尚未設定 LINE 登入");
  const response = await (env.FETCH || fetch)("https://api.line.me/oauth2/v2.1/token", { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: `${env.SITE_URL}/`, client_id: env.LINE_LOGIN_CHANNEL_ID, client_secret: env.LINE_LOGIN_CHANNEL_SECRET }) });
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({}));
    // invalid_client 是密鑰與頻道不符，重試沒有用；其他多半是登入碼過期或重複使用
    fail("LOGIN", error === "invalid_client" ? "LINE_LOGIN_CHANNEL_SECRET 與登入頻道不符，請管理者重新設定" : "LINE 登入沒有完成，請再試一次");
  }
  return (await response.json()).id_token || "";
}

export async function login(env, payload) {
  const idToken = payload.code ? await exchange(env, text(payload.code, 500)) : text(payload.idToken, 4000);
  if (!idToken) fail("LOGIN", "請重新登入 LINE");
  const response = await (env.FETCH || fetch)("https://api.line.me/oauth2/v2.1/verify", { method: "POST", body: new URLSearchParams({ id_token: idToken, client_id: env.LINE_LOGIN_CHANNEL_ID }) });
  if (!response.ok) fail("LOGIN", "LINE 登入已過期，請重新登入");
  const profile = await response.json();
  if (String(profile.aud) !== String(env.LINE_LOGIN_CHANNEL_ID) || !/^U\w+$/.test(profile.sub || "")) fail("LOGIN", "LINE 身分驗證失敗");
  const body = `${profile.sub}.${epoch() + SESSION_HOURS * 3600000}`;
  return { session: `${body}.${await hmac(env.SESSION_SECRET, `session.${body}`)}`, name: text(profile.name, 80) };
}

export async function requireUser(env, session) {
  const [user, expires, signature] = String(session || "").split(".");
  if (!signature || Number(expires) < epoch() || !same(signature, await hmac(env.SESSION_SECRET, `session.${user}.${expires}`))) fail("LOGIN", "請重新登入");
  return user;
}

export const memberOf = (env, userId) => first(env, "SELECT * FROM members WHERE line_user_id = ? AND active = 1", userId);
export const requireMember = async (env, userId) => (await memberOf(env, userId)) || fail("UNBOUND", "請先完成身分綁定");

/** 任期到期當天仍有效，隔天自動失去權限。 */
export const adminOf = (env, userId) => first(env, "SELECT * FROM admins WHERE line_user_id = ? AND (owner = 1 OR expires_on >= ?)", userId, today());
export const can = (admin, ...perms) => Boolean(admin && (admin.owner || perms.some(perm => admin.perms.split(",").includes(perm))));

export const checkinToken = async (env, eventId) => `${eventId}.${(await hmac(env.SESSION_SECRET, `checkin.${eventId}`)).slice(0, 24)}`;
export async function readCheckinToken(env, token) {
  const eventId = String(token || "").split(".")[0];
  if (!eventId || !same(await checkinToken(env, eventId), String(token))) fail("QR", "這不是有效的簽到 QR Code");
  return eventId;
}
/** 對外連結一律走 LIFF。 */
export const liffUrl = (env, query = "") => `https://liff.line.me/${env.LIFF_ID}${query}`;
