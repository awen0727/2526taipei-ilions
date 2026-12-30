/* 示範版切換列與 LINE 聊天室模擬。 */
(function () {
  "use strict";
  const { h } = App;
  let backend;
  let user = "Uowner";
  const PEOPLE = [["Uowner", "總管理者"], ["Uevents", "活動管理"], ["Umembers", "會籍管理"], ["Uonsite", "現場人員"], ["Uplain", "一般會員"]];

  function flex(node, act) {
    if (node.type === "text") return h("div", { style: `color:${node.color || "#172035"};font-weight:${node.weight === "bold" ? 700 : 400};text-align:${node.align || "left"};font-size:${{ sm: 13, md: 15, xl: 20, xxl: 26, "3xl": 38 }[node.size] || 15}px` }, node.text);
    if (node.type === "button") return h("button", { className: node.style === "primary" ? "" : "second", onclick: () => act(node.action) }, node.action.label);
    return h("div", { className: "box", style: node.backgroundColor ? `background:${node.backgroundColor}` : "" }, node.contents.map(item => flex(item, act)));
  }

  function chat(where) {
    const group = where === "group";
    const log = h("div", { className: "log" });
    const quick = h("div", { className: "quick" });
    const admin = user !== "Uplain";
    const menu = backend.menus[admin ? "admin" : "member"];
    const input = h("input", { "aria-label": "輸入訊息", placeholder: group ? "例如：＠報名狀況" : "輸入訊息" });
    const add = (mine, ...content) => { log.append(h("div", { className: mine ? "msg mine" : "msg" }, ...content)); log.scrollTop = log.scrollHeight; };
    const source = group ? { type: "group", groupId: "G1", userId: user } : { type: "user", userId: user };
    const act = async action => {
      if (action.type === "uri") {
        const url = new URL(action.uri);
        if (url.host === "liff.line.me") return App.go(url.searchParams.get("view") || "home");
        if (url.protocol === "https:") return window.open(action.uri, "_blank", "noopener");
        return App.toast(`會撥打 ${url.pathname}`);
      }
      return action.type === "postback" ? send(action.displayText, { type: "postback", source, postback: { data: action.data } }) : send(action.text);
    };
    async function send(text, event) {
      if (text) add(true, text);
      quick.replaceChildren();
      const messages = await backend.line(event || { type: "message", source, message: { type: "text", text } });
      if (messages.length > 1 && messages.every(message => message.type === "flex")) add(false, h("div", { className: "carousel" }, messages.map(message => h("div", { className: "bubble" }, card(message)))));
      else messages.forEach(message => add(false, message.type === "text" ? message.text : h("div", { className: "bubble" }, card(message))));
      const last = messages[messages.length - 1];
      if (last && last.quickReply) quick.replaceChildren(...last.quickReply.items.map(item => h("button", { onclick: () => act(item.action) }, item.action.label)));
      log.scrollTop = log.scrollHeight;
    }
    const card = message => ["header", "body", "footer"].map(part => message.contents[part] && h("div", { className: part }, flex(message.contents[part], act)));
    const tab = (key, name) => h("button", { "aria-pressed": String(where === key), onclick: () => App.go("chat", key) }, name);
    App.show(h("main", { className: "chat" },
      h("header", {}, h("div", { className: "segment" }, tab("one", "一對一聊天"), tab("group", "群愛群組"))), log, quick,
      h("form", { onsubmit: event => { event.preventDefault(); const text = input.value.trim(); input.value = ""; if (text) send(text); } }, input, h("button", {}, "傳送")),
      group ? h("div", { className: "chips" }, ["大家早安", "＠活動", "＠報名狀況", "＠行事曆", "＠本月壽星", "＠本月預告", "＠地點", "＠功能"].map(text => h("button", { className: "plain", onclick: () => send(text) }, text)))
        : h("div", { className: "menu", style: `background-image:url(${window.DEMO_MENUS[admin ? "admin" : "member"]})` }, menu.items.map(([label, command], i) => h("button", { "aria-label": label, style: ["left", "top", "width", "height"].map((key, n) => `${key}:${backend.cells[i][n] / (n % 2 ? 16.86 : 25)}%`).join(";"), onclick: () => send(command) })))));
    if (group) add(false, "在群組說任何一句話，機器人會自動送出今天的壽星祝福和活動提醒。");
    else send("", { type: "follow", source });
  }
  App.views.chat = async where => chat(where || "one");

  App.startDemo = async () => {
    backend = await window.DemoBackend.create(await window.initSqlJs(), window.DEMO_SCHEMA);
    App.lineName = "示範使用者";
    // 供畫面測試模擬其他人從群組連結送出申請
    window.demoApply = async rows => { for (const [i, row] of rows.entries()) await backend.call({ action: "apply", ...row, lineName: `群組 ${i + 1}`, session: (await backend.call({ action: "login", idToken: `Ugroup${i}` })).session }); };
    const connect = () => App.connect({ transport: async payload => { await new Promise(resolve => setTimeout(resolve, 60)); return backend.call(payload); }, renew: async () => (await backend.call({ action: "login", idToken: user })).session });
    connect();
    const go = (view, data) => () => { current = view; return App.go(view, typeof data === "function" ? data() : data).catch(error => { App.toast(error.message, true); return App.go("home"); }); };
    let current = "home";
    const who = h("select", { "aria-label": "示範身分", onchange: () => { user = who.value; connect(); go(current === "checkin" || user === "Uplain" && current === "admin" ? "home" : current)(); } }, PEOPLE.map(([value, name]) => h("option", { value }, name)));
    document.body.prepend(h("div", { className: "demo" }, who, h("button", { onclick: go("home") }, "會員"), h("button", { onclick: go("checkin", () => backend.token) }, "掃碼"), h("button", { onclick: go("admin") }, "管理"), h("button", { onclick: go("chat") }, "LINE")));
  };
})();
