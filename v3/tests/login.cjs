// 以假的 LIFF 與後端，檢查各種開啟方式的登入流程
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const SITE = "https://site.test";
const LINE = "Mozilla/5.0 (iPhone) Line/14.0.0 LIFF";
const TYPE = { html: "text/html", js: "text/javascript", css: "text/css", webp: "image/webp" };
const sdk = ({ broken, idToken = "Ugood" }) => `window.liff={init:async()=>{${broken ? 'throw new Error("endpoint")' : ""}},isInClient:()=>true,isLoggedIn:()=>true,getIDToken:()=>${JSON.stringify(idToken)}};`;
const cases = {
  "LINE 內自動登入": { url: "/", ua: LINE, liff: {}, want: "home" },
  "LINE 內開後台": { url: "/admin", ua: LINE, liff: {}, want: "admin" },
  "LIFF 設定不符時改用網頁登入": { url: "/", ua: LINE, liff: { broken: true }, want: "login" },
  "憑證過期時改用網頁登入": { url: "/", ua: LINE, liff: { idToken: "expired" }, want: "login" },
  "電腦瀏覽器": { url: "/admin", liff: {}, want: "login", back: "admin" },
  "電腦開 LIFF 連結帶路徑": { url: "/?liff.state=%2Fadmin", liff: {}, want: "login", back: "admin" },
  "電腦開 LIFF 連結帶參數": { url: "/?liff.state=%3Fview%3Dadmin", liff: {}, want: "login", back: "admin" }
};
(async () => {
  const browser = await chromium.launch();
  const results = await Promise.allSettled(Object.entries(cases).map(async ([name, item]) => {
    const page = await (await browser.newContext(item.ua ? { userAgent: item.ua } : {})).newPage();
    page.setDefaultTimeout(8000);
    const seen = [];
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.host === "static.line-scdn.net") return route.fulfill({ contentType: TYPE.js, body: sdk(item.liff) });
      if (url.host === "access.line.me") return route.fulfill({ contentType: TYPE.html, body: `<script>location.replace("${SITE}/?code=good&state=${url.searchParams.get("state")}")</script>` });
      if (url.origin !== SITE) return route.abort();
      if (url.pathname === "/config.js") return route.fulfill({ contentType: TYPE.js, body: `window.HUB_CONFIG={liffId:"L",webLogin:{channel:"c",url:"${SITE}/"}}` });
      if (url.pathname === "/api") {
        const body = route.request().postDataJSON();
        seen.push(body.action);
        const ok = body.action !== "login" || body.idToken === "Ugood" || body.code === "good";
        return route.fulfill({ json: body.action === "login" ? (ok ? { ok, session: "s", name: "n" } : { ok, code: "LOGIN", error: "過期" }) : { ok: false, code: "STOP", error: `到達 ${body.action}` } });
      }
      const file = ["/", "/admin"].includes(url.pathname) ? "index.html" : url.pathname.slice(1);
      return route.fulfill({ contentType: TYPE[file.split(".").pop()] || "text/plain", body: fs.readFileSync(path.join(__dirname, "../web", file)) });
    });
    const reached = async want => page.waitForSelector(want === "login" ? "text=使用 LINE 登入" : `text=到達 ${want === "admin" ? "adminData" : "home"}`).catch(() => { throw new Error(`${name}：沒有到達 ${want}（${seen}）`); });
    await page.goto(`${SITE}${item.url}`);
    await reached(item.want);
    if (item.back) { await page.getByRole("button", { name: "使用 LINE 登入" }).click(); await reached(item.back); }
  }));
  await browser.close();
  const failed = results.filter(result => result.status === "rejected").map(result => result.reason.message);
  assert.deepEqual(failed, []);
  console.log(`登入測試通過：${Object.keys(cases).length} 種開啟方式`);
})().catch(error => { console.error(error.message); process.exit(1); });
