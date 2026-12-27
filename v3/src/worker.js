/** 正式環境入口：網頁檔由 tools/pack.mjs 包進程式，一起部署。 */
import app from "./index.js";
import files from "../dist/files.js";

const ASSETS = {
  async fetch(request) {
    const { pathname, search } = new URL(request.url);
    if (pathname.startsWith("//")) return new Response(null, { status: 302, headers: { Location: `${pathname.replace(/^\/+/, "/")}${search}` } }); // LIFF 端點結尾有斜線時會多一條
    const file = files[["/", "/admin"].includes(pathname) ? "/index.html" : pathname];
    if (!file) return new Response("找不到頁面", { status: 404, headers: { "Content-Type": "text/plain;charset=utf-8" } });
    const headers = { "Content-Type": file.type, "Cache-Control": "no-cache", ETag: file.tag, "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" };
    if ((request.headers.get("If-None-Match") || "").includes(file.tag.slice(1, -1))) return new Response(null, { status: 304, headers });
    return new Response(file.base64 ? Uint8Array.from(atob(file.body), char => char.charCodeAt(0)) : file.body, { headers });
  }
};

export default {
  fetch: (request, env, context) => app.fetch(request, { ...env, ASSETS }, context),
  scheduled: (event, env, context) => app.scheduled(event, { ...env, ASSETS }, context)
};
