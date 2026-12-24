import config from "../config.js";

export class ApiError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function assertConfigured() {
  if (!config.apiUrl || !config.liffId) throw new ApiError("CONFIG", "系統尚未完成設定，請依 README 填寫 config.js");
}

export async function call(action, data) {
  let response, result;
  try {
    // text/plain 避免 CORS 預檢，Apps Script 不支援 OPTIONS
    response = await fetch(config.apiUrl, {
      method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ ...data, action }),
      credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(40000)
    });
    result = await response.json();
  } catch (error) {
    throw new ApiError("NETWORK", "連線不穩定，請確認網路後再試一次");
  }
  if (!result.ok) throw new ApiError(result.code, result.error || "操作失敗");
  return result;
}
