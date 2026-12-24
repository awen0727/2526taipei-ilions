import config from "../config.js";
import { ApiError, assertConfigured, call } from "./api.js";

const KEY = "ilions3.session";
const GUARD = "ilions3.relogin";
let current = null;

function read() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY));
    return saved && saved.expiresAt > Date.now() + 60000 ? saved : null;
  } catch { return null; }
}

function relogin() {
  // 避免登入失敗時無限重新導向
  if (Date.now() - Number(sessionStorage.getItem(GUARD) || 0) < 60000) {
    throw new ApiError("AUTH", "無法完成 LINE 登入，請關閉此頁後重新開啟");
  }
  sessionStorage.setItem(GUARD, String(Date.now()));
  sessionStorage.removeItem(KEY);
  if (liff.isLoggedIn()) liff.logout();
  liff.login({ redirectUri: location.href });
  return new Promise(() => {}); // 頁面即將離開
}

export async function signIn() {
  assertConfigured();
  if (!window.liff) throw new ApiError("NETWORK", "LINE 元件載入失敗，請重新整理");
  await liff.init({ liffId: config.liffId });
  current = read();
  if (current) return current;
  if (!liff.isLoggedIn()) { liff.login({ redirectUri: location.href }); return new Promise(() => {}); }
  const claims = liff.getDecodedIDToken();
  if (!claims || claims.exp * 1000 < Date.now() + 30000) return relogin();
  try {
    const { session, expiresAt, name } = await call("login", { idToken: liff.getIDToken() });
    current = { session, expiresAt, name };
  } catch (error) {
    if (error.code === "AUTH") return relogin();
    throw error;
  }
  sessionStorage.setItem(KEY, JSON.stringify(current));
  sessionStorage.removeItem(GUARD);
  return current;
}

export async function authed(action, data) {
  try {
    return await call(action, { ...data, session: current.session });
  } catch (error) {
    if (error.code === "AUTH") return relogin();
    throw error;
  }
}

export function signOut() {
  sessionStorage.removeItem(KEY);
  if (liff.isLoggedIn()) liff.logout();
  location.replace(location.pathname);
}
