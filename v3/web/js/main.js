(async function () {
  "use strict";
  const { h, show, run } = App;
  const config = window.HUB_CONFIG || {};

  function message(title, detail, label, action) {
    show(h("main", { className: "welcome" }, App.logo(), h("section", { className: "stack" }, h("h1", {}, title), h("p", {}, detail), action && h("button", { className: "wide", onclick: action }, label))));
  }
  const KEY = "hub-session";

  function clearQuery() {
    try { history.replaceState(null, "", location.pathname); } catch (_error) { /* 示範檔可能不允許改網址 */ }
  }

  const keep = ({ session, name }) => { sessionStorage.setItem(KEY, session); App.lineName = name; return session; };

  /** 在 LINE 裡開啟時由 LIFF 自動登入。設定不符或憑證過期就回傳空值，改用網頁登入，不會卡住。 */
  async function liffLogin() {
    if (!window.liff || !/\bLine\//.test(navigator.userAgent)) return "";
    try {
      await liff.init({ liffId: config.liffId });
      const idToken = liff.isInClient() && liff.isLoggedIn() && liff.getIDToken();
      return idToken ? keep(await App.send({ action: "login", idToken })) : "";
    } catch (error) {
      console.warn("LIFF", error.message);
      return "";
    }
  }

  /** LINE 網頁登入。登入後可能換到另一個分頁，所以狀態存在 localStorage。 */
  function askLogin() {
    const { channel, url } = config.webLogin;
    message("群愛獅子會", "請用 LINE 登入，查看活動並報名。", "使用 LINE 登入", () => {
      const state = crypto.randomUUID();
      localStorage.setItem("hub-login", JSON.stringify({ state, path: location.pathname + location.search }));
      location.assign(`https://access.line.me/oauth2/v2.1/authorize?${new URLSearchParams({ response_type: "code", client_id: channel, redirect_uri: url, state, scope: "openid profile" })}`);
    });
  }

  async function signIn() {
    const query = new URLSearchParams(location.search);
    if (query.get("state")) {
      const saved = JSON.parse(localStorage.getItem("hub-login") || "{}");
      localStorage.removeItem("hub-login");
      history.replaceState(null, "", saved.path || "/");
      if (query.get("code") && saved.state === query.get("state")) return keep(await App.send({ action: "login", code: query.get("code") }));
    }
    const session = sessionStorage.getItem(KEY) || await liffLogin();
    // 不在 LINE 裡時，LIFF 連結帶的路徑放在 liff.state，自己還原
    const target = new URLSearchParams(location.search).get("liff.state");
    if (target && /^[/?]/.test(target)) history.replaceState(null, "", target.startsWith("?") ? `/${target}` : target.replace(/^\/+/, "/"));
    return session;
  }

  async function start() {
    try {
      if (App.startDemo) await App.startDemo();
      else {
        if (!await signIn()) return askLogin();
        App.connect({ renew: async expired => {
          if (!expired) return sessionStorage.getItem(KEY);
          sessionStorage.removeItem(KEY);
          const session = await liffLogin();
          if (session) return session;
          askLogin();
          return new Promise(() => {});
        } });
      }
      const query = new URLSearchParams(location.search);
      if (query.get("c")) { clearQuery(); await App.go("checkin", query.get("c")); }
      else if (query.get("i")) { await App.go("invite", query.get("i")); clearQuery(); }
      else if (location.pathname === "/admin" || query.get("view") === "admin") await App.go("admin");
      else await App.go(query.get("view") === "record" ? "record" : "home");
    } catch (error) {
      message("無法開啟", error.message, "再試一次", run(async () => { clearQuery(); await start(); }));
    }
  }
  await start();
})();
