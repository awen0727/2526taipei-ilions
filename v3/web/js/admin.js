(function () {
  "use strict";
  const { h, show, toast, dialog, confirm, run, api, time, label, roster, nick, termName } = App;
  let data = null;

  const can = (...perms) => data.admin.owner || perms.some(perm => data.admin.perms.includes(perm));
  const APP_URL = () => data.appUrl;

  async function reload() {
    data = await api("adminData"); // 會員已依姓名排好
  }

  /** 送出後重新整理目前頁面，再顯示結果。 */
  async function save(action, payload, back) {
    const result = await api(action, payload);
    await reload();
    await back();
    toast(result.message);
    return result;
  }

  function frame(tab, ...content) {
    const tabs = [["home", "首頁"], ["events", "活動"], can("members") && ["members", "會員"], can("events", "members") && ["report", "報表"], data.admin.owner && ["settings", "設定"]].filter(Boolean);
    const title = data.admin.owner ? "總管理者" : [...data.admin.perms.map(perm => data.permNames[perm]), `任期至 ${data.admin.expires_on}`].join("・");
    show(h("div", { className: "admin" },
      h("header", { className: "side" }, h("div", { className: "brand" }, App.logo(), h("div", {}, h("strong", {}, "群愛獅子會"), h("small", {}, `${data.admin.name}・${title}`))),
        h("nav", { className: "tabs", "aria-label": "管理功能" }, tabs.map(([key, name]) => h("button", { "aria-current": key === tab ? "page" : null, onclick: run(async () => { await reload(); await PAGES[key](); window.scrollTo(0, 0); }) },
          name, key === "members" && data.applications.length > 0 && h("i", { "aria-label": `${data.applications.length} 位待審核` }, data.applications.length)))),
        h("div", { className: "tools" }, h("button", { onclick: notifyForm }, "我的通知"), h("button", { onclick: run(() => App.go("home")) }, "會員畫面"))),
      h("main", { className: "page broad" }, ...content.filter(Boolean))));
  }

  function notifyForm() {
    const choices = [["now", "即時通知", "每筆報名、異動或申請都傳 LINE，占用訊息額度"], ["daily", "每日彙整", "晚上 8 點傳一則，沒有新動態就不傳"], ["off", "不通知", "需要時自己到後台或 LINE 查看"]];
    const close = dialog("我的 LINE 通知", choices.map(([value, name, detail]) => h("button", { className: data.admin.notify === value ? "choice on" : "choice", "aria-pressed": String(data.admin.notify === value), onclick: run(async () => {
      const result = await api("setNotify", { notify: value });
      data.admin.notify = value;
      close();
      toast(result.message);
    }) }, h("strong", {}, name), h("span", { className: "small" }, detail))));
  }

  function searchList(items, text, row, options, tools) {
    const list = h("ul", { className: "list" });
    const input = h("input", { type: "search", placeholder: "搜尋姓名或英文名", "aria-label": "搜尋姓名或英文名" });
    const filter = options && h("select", { "aria-label": "篩選" }, options.map(([name], index) => h("option", { value: index }, name)));
    const draw = () => {
      const words = input.value.trim().toLowerCase().split(/\s+/);
      const found = items.filter(item => words.every(word => text(item).toLowerCase().includes(word)) && (!filter || options[filter.value][1](item)));
      if (tools) tools(found);
      list.replaceChildren(...(found.length ? found.map(row) : [h("li", { className: "none" }, "沒有符合的會員")]));
    };
    input.addEventListener("input", draw);
    if (filter) filter.addEventListener("change", draw);
    draw();
    return h("div", { className: "stack" }, h("div", { className: "filters" }, input, filter), list);
  }

  /* ---------- 首頁 ---------- */
  const figure = (name, number, main) => h("div", { className: main ? "main num" : "num" }, name, h("b", {}, number));

  /** 需要處理的事；沒有就不顯示。 */
  function todoList() {
    const active = data.members.filter(member => member.active);
    const full = can("members");
    const now = new Date(Date.now() + 8 * 3600000);
    const day = by => { const date = new Date(now.getTime() + by * 86400000); return `${date.getUTCMonth() + 1}/${date.getUTCDate()}`; };
    const stars = by => active.filter(member => member.birthday === day(by) && member.greet).map(member => nick(member, active)).join("、");
    const unbound = active.filter(member => !member.bound).length;
    const blank = active.filter(member => !member.birthday).length;
    const go = (name, index) => h("button", { className: "plain compact", onclick: () => membersPage(index) }, name);
    const items = !full ? [] : [
      data.applications.length && [`${data.applications.length} 位會員等待確認身分`, "核准後就能用 LINE 報名", go("去審核")],
      stars(0) && [`今天生日：${stars(0)}`, "群組有人說話時會送出祝福卡片"], stars(1) && [`明天生日：${stars(1)}`, "可以先準備祝福"],
      unbound && [`${unbound} 位會員還沒綁定 LINE`, "產生個人連結，傳給本人就能綁定", h("button", { className: "plain compact", onclick: run(inviteList) }, "邀請綁定")],
      blank && [`${blank} 位會員沒有生日資料`, "補上後才收得到生日祝福", go("去補資料", 2)]
    ].filter(Boolean);
    return items.length > 0 && h("section", { className: "stack" }, h("h2", {}, "待處理"), h("ul", { className: "todo" }, items.map(([name, hint, action]) => h("li", {}, h("div", {}, h("strong", {}, name), h("div", { className: "small soft" }, hint)), action))));
  }

  async function homePage() {
    const next = data.events.find(event => !event.past && event.status === "active");
    if (!next) {
      const active = data.members.filter(member => member.active).length;
      const last = data.events.filter(event => event.past && event.status === "active").pop();
      const counted = data.events.filter(event => event.past && event.attended).pop(); // 出席還沒登錄的場次不拿來當參考
      frame("home", h("section", { className: "empty" }, h("div", {}, h("p", { className: "soft" }, "目前沒有近期活動"), h("h1", {}, "準備下一場例會"), h("p", {}, "建立活動後，這裡會顯示每位會員的回覆狀況、訂餐人數和提醒工具。"),
        can("events", "onsite") && h("div", { className: "row", style: "margin-top:18px" }, h("button", { className: "plain", onclick: run(() => App.go("draw")) }, "現場抽獎")),
        can("events") && h("div", { className: "row", style: "margin-top:18px" }, h("button", { onclick: () => eventForm() }, "建立活動"), last && h("button", { className: "plain", onclick: () => eventForm(last, true) }, "沿用上一場"))),
      h("div", { className: "figures" }, figure("會員", active, true), counted && figure(`${Number(counted.start_at.slice(5, 7))} 月活動出席`, counted.attended))), todoList());
      return;
    }
    const detail = await api("eventDetail", { eventId: next.event_id });
    const event = detail.event;
    const people = peopleOf(detail);
    const again = async () => homePage();
    const days = App.daysTo(event.start_at);
    frame("home", h("section", { className: "stack" }, h("div", { className: "row between end" },
      h("div", {}, h("p", { className: "soft num" }, days ? `下一場，還有 ${days} 天` : "就是今天"), h("h1", { className: "title" }, event.title), h("p", { className: "num" }, [time.full(event.start_at), event.location].filter(Boolean).join("　"))),
      h("div", { className: "row" }, eventActions(event, people, detail), h("button", { className: "plain compact", onclick: run(() => App.go("adminEvent", event.event_id)) }, "活動設定"))),
    wall(event, people, detail, again)), todoList());
  }

  const peopleOf = detail => {
    const replies = Object.fromEntries(detail.replies.map(row => [row.member_id, row]));
    const arrivals = Object.fromEntries(detail.attendance.map(row => [row.member_id, row]));
    return data.members.filter(member => member.active || arrivals[member.member_id]).map(member => ({ ...member, reply: replies[member.member_id], arrival: arrivals[member.member_id] })).sort((a, b) => label(a).localeCompare(label(b), "zh-Hant"));
  };

  function eventActions(event, people, { totals, tally }) {
    const silent = people.filter(person => !person.reply);
    const live = event.status !== "canceled" && !event.past;
    return [
      live && can("events", "onsite") && h("button", { className: event.today ? "compact" : "plain compact", onclick: run(() => App.go("display", event.event_id)) }, "簽到 QR Code"),
      event.status !== "canceled" && can("events", "onsite") && h("button", { className: "plain compact", onclick: run(() => App.go("draw", event.event_id)) }, "抽獎"),
      live && can("events") && event.reg_open && silent.length > 0 && h("button", { className: event.today ? "plain compact" : "compact", onclick: () => shareDialog(event, `${inviteText(event)}\n\n還沒回覆的獅友，請撥空回覆：\n${silent.map(person => nick(person, people)).join("、")}`) }, `提醒 ${silent.length} 位未回覆`),
      totals.members > 0 && h("button", { className: "plain compact", onclick: () => goingDialog(event, people, totals) }, "參加名單"),
      h("button", { className: "plain compact", onclick: () => exportEvent(event, totals, people, tally) }, event.past ? "匯出名單" : "訂餐名單")
    ];
  }

  const stateOf = person => (person.arrival ? "here" : !person.reply ? "wait" : person.reply.going ? "yes" : "no");
  const STATES = { here: "已簽到", yes: "會參加", wait: "未回覆", no: "不克出席" };

  /** 名單牆：全部會員一次攤開，顏色就是狀態，點名字即可處理。 */
  function wall(event, people, { totals, tally }, back) {
    const chips = people.map(person => { const chip = h("button", { className: `chip ${stateOf(person)}`, title: `${label(person)}・${STATES[stateOf(person)]}`, onclick: () => personDialog(event, person, back) }, nick(person, people), person.reply && person.reply.total > 1 && h("small", { className: "num" }, `+${person.reply.total - 1}`)); return [person, chip]; });
    let only = "";
    const input = h("input", { type: "search", placeholder: "找姓名", "aria-label": "找姓名", oninput: () => draw() });
    const keys = Object.entries(STATES).map(([key, name]) => [key, people.filter(person => stateOf(person) === key).length, name]).filter(([key, count]) => count || key !== "here")
      .map(([key, count, name]) => { const button = h("button", { className: `chip ${key}`, "aria-pressed": "false", onclick: () => { only = only === key ? "" : key; draw(); } }, `${name} ${count}`); button.dataset.key = key; return button; });
    const draw = () => {
      const word = input.value.trim();
      keys.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.key === only)));
      chips.forEach(([person, chip]) => chip.classList.toggle("dim", Boolean(only && stateOf(person) !== only || word && !label(person).toLowerCase().includes(word.toLowerCase()))));
    };
    return h("div", { className: "stack" }, h("div", { className: "keys" }, keys, input),
      h("p", { className: "eat num" }, [["訂餐", totals.total], ["會員", totals.members], ["攜伴大人", totals.adults], ["小孩", totals.children], ["吃素", totals.vegetarian]].map(([name, count]) => h("span", {}, name, " ", h("b", {}, count)))),
      tally.length > 0 && tallyPanel(tally),
      h("div", { className: "wall names" }, chips.map(([, chip]) => chip)));
  }

  /** 登記項目統計，點選項看是哪些人。 */
  function tallyPanel(tally) {
    const names = (title, list) => dialog(title, h("p", {}, list.join("、") || "目前沒有"));
    return h("dl", { className: "facts tally" }, tally.map(row => [h("dt", {}, row.name), h("dd", {},
      row.free ? h("button", { className: "chip", onclick: () => dialog(row.name, h("ul", { className: "list" }, row.groups.length ? row.groups.map(group => h("li", {}, h("strong", {}, group.names.join("、")), h("span", {}, group.value))) : h("li", { className: "none" }, "還沒有人填"))) }, `${row.groups.reduce((sum, group) => sum + group.count, 0)} 筆，看內容`)
        : [row.groups.map(group => h("button", { className: "chip", onclick: () => names(`${row.name}：${group.value} ${group.count} 份`, group.names) }, `${group.value} `, h("b", { className: "num" }, group.count))),
          row.blank > 0 && h("button", { className: "chip bad", onclick: () => names(`${row.name}：${row.blank} 份未填`, row.waiting) }, `未填 ${row.blank}`)])]));
  }

  const rights = event => {
    const live = event.status !== "canceled";
    return { checkin: live && (event.today ? can("events", "onsite") : event.past && can("events")), reply: live && !event.past && can("events", "onsite") };
  };

  function personDialog(event, person, back) {
    const allow = rights(event);
    const { reply, arrival } = person;
    const act = (action, extra) => run(async () => { await save(action, { eventId: event.event_id, memberId: person.member_id, ...extra }, async () => { close(); await back(); }); });
    const form = allow.reply && !arrival && App.partyForm(reply && reply.going ? reply : null, event.questions);
    const answer = !reply ? "還沒回覆" : reply.going ? `報名共 ${reply.total} 位${reply.vegetarian ? `，${reply.vegetarian} 位吃素` : ""}${reply.guests ? `；同行：${reply.guests}` : ""}` : "已回覆不克出席";
    const close = dialog(label(person),
      h("p", {}, h("strong", { className: "num" }, arrival ? `${time.clock(arrival.at)} 已簽到` : answer)),
      !form && reply && reply.going && App.answerList(event.questions, reply.answers),
      allow.checkin && !arrival && h("button", { className: "wide", onclick: act("manualCheckin") }, event.past ? "補登出席" : "協助簽到"),
      form && [form.node, h("div", { className: "row" }, h("button", { className: allow.checkin ? "plain" : "", onclick: run(async () => { await save("rsvpFor", { eventId: event.event_id, memberId: person.member_id, ...form.read() }, async () => { close(); await back(); }); }) }, reply && reply.going ? (event.questions.length ? "更新報名" : "更新人數") : "登記參加"),
        !(reply && !reply.going) && h("button", { className: "plain", onclick: act("rsvpFor", { going: false }) }, "登記不克出席"))],
      arrival && allow.checkin && h("button", { className: "warn", onclick: run(async () => { if (await confirm("撤銷簽到？", label(person), "撤銷簽到", true)) await save("undoCheckin", { eventId: event.event_id, memberId: person.member_id }, async () => { close(); await back(); }); }) }, "撤銷簽到"));
  }

  /* ---------- 活動 ---------- */
  function eventTag(event) {
    if (event.status === "canceled") return h("span", { className: "tag bad" }, "已取消");
    if (event.past) return h("span", { className: "tag" }, `出席 ${event.attended}`);
    if (event.today) return h("span", { className: "tag good" }, `今天・簽到 ${event.attended}`);
    return h("span", { className: event.reg_open ? "tag blue" : "tag" }, event.reg_open ? `報名中・共 ${event.totals.total} 位` : `已截止・共 ${event.totals.total} 位`);
  }

  function eventsPage() {
    const people = data.members.filter(member => member.active).length;
    const card = event => {
      const { totals } = event;
      const replied = totals.members + totals.declined;
      return h("li", { className: event.status === "canceled" ? "off" : "" }, h("button", { onclick: run(() => App.go("adminEvent", event.event_id)) },
        h("span", { className: "tile num" }, h("small", {}, `${Number(event.start_at.slice(5, 7))} 月`), h("b", {}, time.day(event.start_at)), h("small", {}, time.week(event.start_at))),
        h("span", { className: "grow" }, h("strong", {}, event.title), h("span", { className: "soft num" }, [time.clock(event.start_at), event.location].filter(Boolean).join("　")),
          !event.past && event.status !== "canceled" && h("span", { className: "num" }, `會參加 ${totals.members} 位，未回覆 ${Math.max(0, people - replied)} 位，訂餐 ${totals.total} 位`),
          !event.past && event.status !== "canceled" && h("span", { className: "meter" }, h("b", { style: `width:${people ? Math.min(100, replied / people * 100) : 0}%` }))),
        eventTag(event)));
    };
    const list = events => (events.length ? h("ul", { className: "events" }, events.map(card)) : h("div", { className: "empty" }, h("p", {}, "目前沒有近期活動。建立後，會員就能報名。")));
    const past = data.events.filter(event => event.past).reverse();
    frame("events",
      h("section", { className: "stack" }, h("div", { className: "row between" }, h("h1", {}, "近期活動"), h("div", { className: "row" }, can("events", "onsite") && h("button", { className: "plain", onclick: run(() => App.go("draw")) }, "現場抽獎"), can("events") && h("button", { onclick: () => eventForm() }, "建立活動"))), list(data.events.filter(event => !event.past))),
      past.length > 0 && h("section", { className: "stack" }, h("h2", {}, "過去活動"), list(past)));
  }

  /** source 為要修改的活動；copy 為 true 時以它為範本建立新活動。 */
  function eventForm(source, copy) {
    const value = source || {};
    const editing = source && !copy;
    const area = (key, placeholder) => h("textarea", { maxLength: key === "note" ? 500 : 200, rows: 2, value: value[key] || "", placeholder });
    const fields = {
      title: h("input", { required: true, maxLength: 60, value: value.title || "", placeholder: "例如：一月份例會" }),
      start_at: h("input", { required: true, type: "datetime-local", value: editing ? value.start_at : "" }),
      reg_deadline: h("input", { type: "datetime-local", value: editing ? value.reg_deadline : "" }),
      location: h("input", { maxLength: 60, value: value.location || "", placeholder: "餐廳名稱、樓層或廳名" }),
      address: h("input", { maxLength: 100, value: value.address || "", placeholder: "用於地圖導航" }),
      fee: area("fee", "例如：會員免費，攜伴每位 1,000 元"), dress: area("dress", "例如：獅子背心"), parking: area("parking", "例如：地下停車場，可折抵 3 小時"), note: area("note", "其他要讓會員知道的事"),
      link_url: h("input", { type: "url", maxLength: 500, value: editing ? value.link_url : "", placeholder: "https:// 開頭的相簿或雲端連結" })
    };
    const questions = questionEditor(value.questions || [], !editing);
    const close = dialog(editing ? "修改活動" : "建立活動", h("form", { className: "stack", onsubmit: run(async () => {
      const result = await api("saveEvent", { ...Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value])), questions: questions.read(), eventId: editing ? value.event_id : undefined });
      await reload();
      close();
      await App.go("adminEvent", result.eventId);
      toast(result.message);
    }) },
    h("label", {}, "活動名稱", fields.title), h("div", { className: "fields" }, h("label", {}, "活動時間", fields.start_at), h("label", {}, "回覆截止", fields.reg_deadline, h("span", { className: "hint" }, "不填則為活動前 90 分鐘"))),
    h("label", {}, "地點", fields.location), h("label", {}, "地址", fields.address),
    questions.node,
    h("p", { className: "small soft" }, "以下選填。會員在 LINE 問「費用」「停車」「服裝」時，機器人會用這些內容回答。"),
    h("label", {}, "費用", fields.fee), h("label", {}, "服裝", fields.dress), h("label", {}, "停車", fields.parking), h("label", {}, "說明", fields.note), h("label", {}, "照片或資料連結", fields.link_url), h("button", {}, editing ? "儲存修改" : "建立活動")));
  }

  const PRESETS = [["餐點", "牛肉、雞肉、魚、素食", true], ["衣服尺寸", "XS、S、M、L、XL、2XL、3XL", true], ["DIY 活動", "", false], ["其他備註", "", false]];
  /** 登記項目編輯器。copy 時換新編號，兩場活動的答案才不會混在一起。 */
  function questionEditor(start, copy) {
    const rows = [];
    const list = h("div", { className: "stack" });
    const add = ({ id, name = "", options = [], each = false }, focus) => {
      const row = {
        id: copy ? undefined : id, name: h("input", { maxLength: 30, value: name, placeholder: "例如：餐點", "aria-label": "項目名稱" }),
        options: h("input", { maxLength: 640, value: options.join("、"), placeholder: "例如：牛肉、魚、素食", "aria-label": "選項" }), each: h("input", { type: "checkbox", checked: each })
      };
      row.node = h("div", { className: "question stack" }, h("div", { className: "row between" }, h("strong", {}, "登記項目"), h("button", { type: "button", className: "quiet compact", onclick: () => { rows.splice(rows.indexOf(row), 1); row.node.remove(); } }, "移除項目")),
        h("div", { className: "fields" }, h("label", {}, "項目名稱", row.name), h("label", {}, "選項", row.options, h("span", { className: "hint" }, "用頓號分開；留白就讓會員自己寫"))),
        h("label", { className: "check" }, row.each, "同行親友也要各填一份"));
      rows.push(row);
      list.append(row.node);
      if (focus) (name ? row.options : row.name).focus();
    };
    start.forEach(question => add(question));
    const node = h("section", { className: "stack" }, h("div", {}, h("strong", {}, "報名時要登記的項目（選填）"), h("p", { className: "small soft" }, "例如餐點、衣服尺寸、想參加的小活動。會員報名時一起填，後台會自動統計。")), list,
      h("div", { className: "row" }, [...PRESETS, ["", "", false]].map(([name, options, each]) => h("button", { type: "button", className: "plain compact", onclick: () => {
        if (rows.length >= 8) return toast("登記項目最多 8 項", true);
        return add({ name, options: options ? options.split("、") : [], each }, true);
      } }, name ? `＋${name}` : "＋自訂"))));
    return { node, read: () => rows.map(row => ({ id: row.id, name: row.name.value, options: row.options.value.split(/[、,，;；\n]/).map(option => option.trim()).filter(Boolean), each: row.each.checked })) };
  }

  function inviteText(event) {
    return [`【${event.title}】`, time.full(event.start_at), event.location, event.address, event.reg_open && `請在 ${time.short(event.reg_deadline)} 前回覆`, "", `報名：${APP_URL()}`].filter(line => line || line === "").join("\n");
  }

  /** 參加名單：可直接貼到群組，或存成 Excel。 */
  function goingDialog(event, people, totals) {
    const going = people.filter(person => person.reply && person.reply.going && person.active);
    const lines = going.map((person, i) => `${i + 1}. ${nick(person, people)}${person.reply.total > 1 ? ` +${person.reply.total - 1}` : ""}`);
    const content = h("textarea", { value: [`【${event.title}】參加名單`, time.full(event.start_at), `${totals.members} 位獅友，連同親友共 ${totals.total} 位`, "", ...lines].join("\n"), rows: 14, "aria-label": "參加名單" });
    dialog("參加名單", content, h("div", { className: "row" }, h("button", { onclick: () => App.shareLine(content.value) }, "分享到 LINE"), h("button", { className: "plain", onclick: () => App.copy(content.value) }, "複製名單")),
      h("p", { className: "soft small" }, "「+2」是同行親友人數。會員也能在活動頁看到名單，或在 LINE 輸入「＠參加名單」；要不要列出姓名，在「設定」調整。"));
  }

  function shareDialog(event, reminder) {
    const text = h("textarea", { value: reminder || inviteText(event), rows: 8, "aria-label": "通知內容" });
    dialog(reminder ? "提醒尚未回覆的會員" : "發送活動通知", text,
      h("div", { className: "row" }, h("button", { onclick: () => App.shareLine(text.value) }, "分享到 LINE"), h("button", { className: "plain", onclick: () => App.copy(text.value) }, "複製文字")),
      !reminder && h("p", { className: "soft small" }, "也可以在群組輸入「＠活動」，機器人會回覆報名卡片。這幾種方式都不占訊息額度。"),
      !reminder && can("events") && pushPanel(event));
  }

  /** 官方帳號推播：先算則數與剩餘額度，再送出。 */
  function pushPanel(event) {
    const groups = data.lineGroups.filter(group => group.status === "enabled");
    const kinds = [["silent", "尚未回覆的會員"], ["going", "已報名的會員（活動提醒）"], ["all", "所有已綁定的會員"], event.today && ["absent", "已報名但還沒簽到的會員"], groups.length && ["groups", "LINE 群組"]].filter(Boolean);
    const select = h("select", {}, kinds.map(([value, name]) => h("option", { value }, name)));
    const checks = groups.map(group => h("input", { type: "checkbox", value: group.group_id, checked: groups.length === 1 }));
    const picker = h("div", { hidden: true }, groups.map((group, index) => h("label", { className: "check" }, checks[index], group.name)));
    const result = h("p", { className: "small" }, "先按「計算則數」，確認後再送出。");
    const send = h("button", { type: "button", disabled: true, onclick: run(async () => { const done = await api("pushEvent", payload()); lock(); result.textContent = done.message; toast(done.message); }) }, "確認送出");
    const payload = () => ({ eventId: event.event_id, kind: select.value, groupIds: checks.filter(check => check.checked).map(check => check.value) });
    // run() 結束時會恢復按鈕，因此用計時器在其後鎖回
    const lock = () => setTimeout(() => { send.disabled = true; });
    const reset = () => { picker.hidden = select.value !== "groups"; lock(); result.textContent = "先按「計算則數」，確認後再送出。"; };
    [select, ...checks].forEach(field => field.addEventListener("change", reset));
    return h("details", {}, h("summary", {}, "改用官方帳號推播（占用額度）"), h("div", { className: "stack", style: "margin-top:12px" }, h("label", {}, "通知對象", select), picker,
      h("div", { className: "row" }, h("button", { type: "button", className: "plain", onclick: run(async () => {
        const { count, quota } = await api("pushPreview", payload());
        const left = quota && quota.limit != null ? Math.max(0, quota.limit - quota.used) : null;
        result.textContent = `這次約用 ${count} 則${left == null ? "" : `，本月還剩 ${left} 則`}`;
        send.disabled = !count || (left != null && count > left);
      }) }, "計算則數"), send), result));
  }

  App.views.adminEvent = async eventId => {
    if (!data) await reload();
    const detail = await api("eventDetail", { eventId });
    const { event } = detail;
    const again = () => App.views.adminEvent(eventId);
    const people = peopleOf(detail);
    const canceled = event.status === "canceled";

    const toggle = (field, title, hint) => {
      const button = (value, name) => h("button", { "aria-pressed": String(event[field] === value), onclick: run(() => save("setEvent", { eventId, field, value }, again)) }, name);
      return h("div", { className: "setting" }, h("div", {}, h("strong", {}, title), h("div", { className: "small soft" }, hint)), h("div", { className: "segment" }, button("open", "開放"), button("closed", "關閉")));
    };
    frame("events",
      h("section", { className: "stack" }, h("div", {}, h("button", { className: "quiet", onclick: run(async () => { await reload(); eventsPage(); }) }, "← 所有活動")),
        h("div", { className: "row between" }, h("div", {}, h("h1", { className: "title" }, event.title), h("p", { className: "num" }, [time.full(event.start_at), event.location].filter(Boolean).join("　"))), canceled && h("span", { className: "tag bad" }, "已取消")),
        h("div", { className: "row" },
          eventActions(event, people, detail), !canceled && !event.past && can("events") && h("button", { className: "plain compact", onclick: () => shareDialog(event) }, "發送通知"),
          can("events") && h("button", { className: "quiet compact", onclick: () => eventForm(event) }, "修改"), can("events") && h("button", { className: "quiet compact", onclick: () => eventForm(event, true) }, "複製成新活動"))),
      h("section", { className: "stack" }, h("div", {}, h("h2", {}, "回覆名單"), h("p", { className: "soft small" }, event.past ? "點名字可以補登出席或撤銷" : "點名字可以代為登記或協助簽到")), wall(event, people, detail, again)),
      can("events") && !event.past && h("section", { className: "panel" },
        !canceled && toggle("reg_status", "報名", `回覆截止 ${time.full(event.reg_deadline)}${event.reg_status === "open" && !event.reg_open ? "，已經過了，會員無法報名。請按「修改」調整" : ""}`), !canceled && toggle("checkin_status", "簽到", "只限活動當天"),
        h("div", { className: "setting" }, h("div", {}, h("strong", {}, canceled ? "恢復活動" : "取消活動"), h("div", { className: "small soft" }, "報名資料會保留")),
          h("button", { className: canceled ? "plain compact" : "warn compact", onclick: run(async () => {
            if (!canceled && !await confirm("取消這場活動？", `${event.title}\n會員會看到「活動已取消」。系統不會自動通知，請另外發訊息。`, "取消活動", true)) return;
            await save("setEvent", { eventId, field: "status", value: canceled ? "active" : "canceled" }, again);
          }) }, canceled ? "恢復活動" : "取消活動"))),
      can("events") && removePanel(detail));
  };

  /** 移除活動：有紀錄的要輸入活動名稱，避免誤刪。 */
  function removePanel({ event, replies, attendance }) {
    if (attendance.length && !data.admin.owner) return null;
    const records = [replies.length && `${replies.length} 筆回覆`, attendance.length && `${attendance.length} 筆簽到`].filter(Boolean).join("、");
    const remove = async () => save("deleteEvent", { eventId: event.event_id, withRecords: Boolean(records) }, eventsPage);
    const ask = async () => {
      if (!records) { if (await confirm("移除這場活動？", `${event.title}\n移除後無法復原。`, "移除", true)) await remove(); return; }
      const typed = h("input", { required: true, autocomplete: "off", placeholder: event.title });
      const close = dialog("移除這場活動？", h("form", { className: "stack", onsubmit: run(async () => {
        if (typed.value.trim() !== event.title.trim()) throw new Error("活動名稱不一致，請再確認");
        await remove();
        close();
      }) }, h("p", {}, `${records}會一起刪除，無法復原${attendance.length ? "，出席統計也會少算這一場" : ""}。需要留底的話，請先匯出名單。`),
      h("label", {}, `請輸入活動名稱「${event.title}」`, typed), h("button", { className: "warn" }, "確定移除")));
    };
    return h("section", { className: "panel" }, h("div", { className: "setting" }, h("div", {}, h("strong", {}, "移除活動"), h("div", { className: "small soft" }, records ? `連同 ${records}一起刪除，無法復原` : "建錯或測試用的活動，可以整場刪除")), h("button", { className: "warn compact", onclick: run(ask) }, "移除活動")));
  }

  /* ---------- 匯出 ---------- */
  function download(rows, name) {
    const type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const link = h("a", { href: URL.createObjectURL(new Blob([window.HubXlsx.create(rows, "名單")], { type })), download: `${name.replace(/[\\/:*?"<>|]/g, "-")}.xlsx` });
    document.body.append(link);
    link.click();
    setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 30000);
  }

  function exportEvent(event, totals, people, tally) {
    const { questions } = event;
    download([["英文名", "姓名", "回覆", "攜伴大人", "小孩", "素食", "合計", "同行者", ...questions.map(question => question.name), "簽到時間"],
      ...people.map(({ reply, arrival, ...person }) => [person.english, person.name, !reply ? "未回覆" : reply.going ? "參加" : "不克出席",
        ...(reply && reply.going ? [reply.adults, reply.children, reply.vegetarian, reply.total, reply.guests, ...questions.map(question => reply.answers[question.id].map(answer => answer || "未填").join("、"))] : ["", "", "", "", "", ...questions.map(() => "")]), arrival ? time.short(arrival.at) : ""]),
      ["合計", `${totals.members} 位會員`, "", totals.adults, totals.children, totals.vegetarian, totals.total, "", ...tally.map(row => (row.free ? "" : row.groups.filter(group => group.count).map(group => `${group.value} ${group.count}`).join("、"))), ""]], `${event.start_at.slice(0, 10)} ${event.title}`);
  }

  /* ---------- 會員 ---------- */
  const unbound = () => data.members.filter(member => member.active && !member.bound);
  /** 姓名、手機都與名冊相符的會員。 */
  const exact = application => unbound().find(member => member.phone && member.name === application.name && member.phone === application.phone);

  /** 貼群組後會一次進來很多申請；兩項都相符的可以一起核准，其餘逐筆看。 */
  function approveAll() {
    const matched = data.applications.filter(exact);
    return matched.length > 1 && h("div", {}, h("button", { onclick: run(async () => {
      if (!await confirm(`核准這 ${matched.length} 位？`, `${matched.map(row => row.name).join("、")}\n姓名和手機都與名冊相符。`, "全部核准")) return;
      const failed = [];
      for (const row of matched) {
        try { await api("resolveApplication", { applicationId: row.application_id, memberId: exact(row).member_id }); } catch (_error) { failed.push(row.name); }
      }
      await reload();
      membersPage();
      toast(failed.length ? `已核准 ${matched.length - failed.length} 位；${failed.join("、")} 沒有成功，請個別處理` : `已核准 ${matched.length} 位`, failed.length > 0);
    }) }, `一次核准相符的 ${matched.length} 位`));
  }

  function applicationRow(application) {
    const same = unbound();
    const known = exact(application);
    const guess = known || same.find(member => member.name === application.name);
    const select = h("select", { "aria-label": "對應的會員" }, h("option", { value: "" }, "選擇對應的會員"), !guess && h("option", { value: "new" }, `名冊沒有，新增「${application.name}」`), same.map(member => h("option", { value: member.member_id, selected: member === guess }, roster(member))));
    return h("div", { className: "panel stack" },
      h("div", { className: "row between" }, h("div", {}, h("strong", {}, application.name), h("div", { className: "small soft" }, `LINE 名稱：${application.line_name || "未提供"}　手機：${application.phone}`)),
        h("span", { className: known ? "tag good" : "tag" }, known ? "手機與名冊相符" : "手機未核對")),
      h("p", { className: "small soft" }, "核准前請確認是本人。"), select,
      h("div", { className: "row" }, h("button", { className: "compact", onclick: run(async () => {
        if (!select.value) throw new Error("請選擇對應的會員");
        const memberId = select.value === "new" ? (await api("saveMember", { name: application.name, phone: application.phone })).memberId : select.value;
        await save("resolveApplication", { applicationId: application.application_id, memberId }, membersPage);
      }) }, "核准"), h("button", { className: "warn compact", onclick: run(async () => {
        if (await confirm("拒絕這筆申請？", application.name, "拒絕申請", true)) await save("resolveApplication", { applicationId: application.application_id }, membersPage);
      }) }, "拒絕")));
  }

  function linkDialog(title, text, url) {
    dialog(title, h("p", {}, text), h("textarea", { readOnly: true, value: url, "aria-label": "邀請連結" }),
      h("div", { className: "row" }, h("button", { onclick: () => App.shareLine(`${text}\n${url}`) }, "分享到 LINE"), h("button", { className: "plain", onclick: () => App.copy(`${text}\n${url}`) }, "複製")));
  }

  function memberForm(member) {
    const value = member || { active: true, greet: true };
    const input = (key, props) => h("input", { value: value[key] || "", ...props });
    const fields = {
      name: input("name", { required: true, maxLength: 30 }), english: input("english", { maxLength: 30, placeholder: "例如 David" }),
      phone: input("phone", { type: "tel", inputMode: "numeric" }), birthday: input("birthday", { placeholder: "例如 7/27" })
    };
    const greet = h("input", { type: "checkbox", checked: value.greet });
    const close = dialog(member ? roster(member) : "新增會員",
      member && h("div", { className: "row between" }, h("span", { className: member.bound ? "tag good" : "tag" }, member.bound ? `LINE：${member.line_name || "已綁定"}` : "尚未綁定 LINE"),
        member.bound ? h("button", { className: "warn compact", onclick: run(async () => { if (await confirm("解除 LINE 綁定？", "解除後，這位會員需要新的邀請連結才能使用。", "解除綁定", true)) { await save("unbind", { memberId: member.member_id }, membersPage); close(); } }) }, "解除綁定")
          : member.active && h("button", { className: "compact", onclick: run(async () => {
            const { url } = await api("inviteMember", { memberId: member.member_id });
            close();
            linkDialog(`給 ${roster(member)} 的邀請`, inviteMessage(member), url);
          }) }, "產生邀請連結")),
      h("form", { className: "stack", onsubmit: run(async () => {
        const values = Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value]));
        const result = await api("saveMember", { ...values, memberId: member && member.member_id, active: value.active, greet: greet.checked });
        close();
        await reload();
        membersPage();
        toast(result.message);
      }) }, h("div", { className: "fields" }, h("label", {}, "姓名", fields.name), h("label", {}, "英文名", fields.english),
        h("label", {}, "手機", fields.phone), h("label", {}, "生日", fields.birthday)),
      h("label", { className: "check" }, greet, "送生日祝福"), h("button", {}, "儲存")),
      member && h("div", { className: "setting" }, h("div", { className: "small soft" }, member.active ? "移除後就不能報名，也不列入名單" : "目前已離會"),
        h("div", { className: "row" }, !member.active && h("button", { className: "plain compact", onclick: run(async () => { await save("setActive", { memberIds: [member.member_id], active: true }, membersPage); close(); }) }, "恢復會員"),
          member.active && h("button", { className: "warn compact", onclick: run(async () => {
            if (!await confirm("移除這位會員？", `${roster(member)}\n沒有活動紀錄的會直接刪除，無法復原；有報名或出席紀錄的改列「已離會」，過去的統計不變，之後也能恢復。`, "移除會員", true)) return;
            await save("removeMember", { memberIds: [member.member_id] }, membersPage);
            close();
          }) }, "移除會員"))));
  }

  function membersPage(preset) {
    const active = data.members.filter(member => member.active);
    const picked = new Set();
    let visible = [];
    let picking = false;
    const summary = h("span", { className: "grow" });
    const bulk = value => run(async () => {
      if (!picked.size) throw new Error("請先勾選會員");
      const memberIds = [...picked];
      if (value) { if (await confirm("恢復為會員？", `已勾選 ${picked.size} 位。`, "確定恢復")) await save("setActive", { memberIds, active: true }, membersPage); return; }
      const bound = data.members.filter(member => picked.has(member.member_id) && member.bound).length;
      if (await confirm(`移除 ${picked.size} 位會員？`, `${bound ? `其中 ${bound} 位已綁定 LINE，刪除後要重新綁定。\n` : ""}沒有活動紀錄的會直接刪除，無法復原；有報名或出席紀錄的改列「已離會」，過去的統計不變。`, "確定移除", true)) await save("removeMember", { memberIds }, membersPage);
    });
    const bar = h("div", { className: "panel row", hidden: true }, summary, h("button", { className: "quiet compact", onclick: () => { visible.forEach(member => picked.add(member.member_id)); redraw(); } }, "全選目前名單"),
      h("button", { className: "plain compact", onclick: bulk(true) }, "恢復會員"), h("button", { className: "warn compact", onclick: bulk(false) }, "移除勾選的會員"));
    const row = member => {
      const check = picking && h("input", { type: "checkbox", className: "pick", "aria-label": roster(member), checked: picked.has(member.member_id), onchange: () => { if (check.checked) picked.add(member.member_id); else picked.delete(member.member_id); count(); } });
      return h("li", {}, check, h("button", { className: "item", onclick: () => (picking ? check.click() : memberForm(member)) }, h("strong", {}, roster(member))),
        h("span", { className: !member.active ? "tag" : member.bound ? "tag blue" : "tag" }, !member.active ? "已離會" : member.bound ? "已綁定" : "未綁定"));
    };
    const count = () => { summary.textContent = `已勾選 ${picked.size} 位`; };
    const list = searchList(data.members, label, row,
      [["全體會員", member => member.active], ["尚未綁定 LINE", member => member.active && !member.bound], ["沒有生日", member => member.active && !member.birthday], ["已離會", member => !member.active]], found => { visible = found; });
    const redraw = () => { count(); list.querySelector("input[type=search]").dispatchEvent(new Event("input")); };
    if (typeof preset === "number") { list.querySelector("select[aria-label=篩選]").value = preset; redraw(); }
    frame("members",
      data.applications.length > 0 && h("section", { className: "stack" }, h("h2", {}, "等待確認身分"), approveAll(), data.applications.map(applicationRow)),
      h("section", { className: "stack" }, h("div", { className: "row between" }, h("div", {}, h("h1", {}, "會員名單"), h("p", { className: "soft num" }, `共 ${active.length} 位，已綁定 LINE ${active.filter(member => member.bound).length} 位。點名字可以修改或移除`)),
        h("div", { className: "row" }, h("button", { className: "quiet compact", onclick: () => { picking = !picking; bar.hidden = !picking; redraw(); } }, "批次移除"), h("button", { className: "quiet compact", onclick: run(inviteList) }, "邀請綁定"), h("button", { className: "quiet compact", onclick: exportMembers }, "匯出"), h("button", { className: "plain compact", onclick: rosterForm }, "匯入名冊"), h("button", { className: "compact", onclick: () => memberForm() }, "新增會員"))),
      bar, list));
  }

  const inviteMessage = member => `${member.english ? `${member.english} 獅友` : `${member.name}獅友`}您好，請點連結完成群愛獅子會身分確認。連結只能使用一次，請勿轉傳。`;

  /** 還沒綁定的會員：逐位分享，或匯出整份清單。 */
  async function inviteList() {
    const waiting = unbound();
    const holder = h("div", { className: "stack" });
    const group = h("textarea", { rows: 6, "aria-label": "群組邀請訊息", value: `各位獅友好，群愛獅子會改用新的活動報名系統。\n\n請點連結，用 LINE 登入後填寫中文姓名和手機。管理者確認後，就能報名活動和簽到：\n${APP_URL()}` });
    dialog("邀請會員綁定 LINE",
      h("h3", {}, "貼到群組"), h("p", { className: "soft" }, "大家共用一個連結，沒有期限。會員填寫姓名和手機後，會出現在這一頁的「等待確認身分」，由您核准。"), group,
      h("div", { className: "row" }, h("button", { onclick: () => App.shareLine(group.value) }, "分享到 LINE 群組"), h("button", { className: "plain", onclick: () => App.copy(group.value) }, "複製訊息")),
      h("h3", { style: "margin-top:18px" }, "個別傳送"), h("p", { className: "soft" }, waiting.length ? "每人一個專屬連結，點開就完成，不用核准。14 天內有效，只能用一次，請傳給本人，不要貼在群組。" : "名冊上的會員都已綁定，不需要專屬連結。"),
      waiting.length > 0 && h("button", { className: "plain", onclick: run(async () => {
        const { invites, fresh } = await api("inviteBatch", { memberIds: waiting.map(member => member.member_id) });
        const urls = Object.fromEntries(invites.map(row => [row.member_id, row]));
        const rows = waiting.filter(member => urls[member.member_id]);
        holder.replaceChildren(h("div", { className: "row between" }, h("strong", { className: "num" }, `${rows.length} 位的連結已備妥`), h("button", { className: "plain compact", onclick: () => download([["姓名", "英文名", "手機", "有效到", "邀請訊息"], ...rows.map(member => [member.name, member.english, member.phone, time.short(urls[member.member_id].until), `${inviteMessage(member)}\n${urls[member.member_id].url}`])], "邀請連結") }, "匯出清單")),
          h("ul", { className: "list" }, rows.map(member => { const text = `${inviteMessage(member)}\n${urls[member.member_id].url}`; return h("li", {}, h("div", { className: "grow" }, h("strong", {}, roster(member))), h("button", { className: "quiet compact", onclick: () => App.copy(text) }, "複製"), h("button", { className: "plain compact", onclick: event => { App.shareLine(text); event.currentTarget.textContent = "再傳一次"; } }, "傳 LINE")); })));
        toast(fresh ? `新產生 ${fresh} 位的連結` : "沿用還有效的連結");
      }) }, "產生連結"), holder);
  }

  function exportMembers() {
    download([["姓名", "英文名", "手機", "生日", "狀態", "LINE"], ...data.members.map(member => [member.name, member.english, member.phone, member.birthday, member.active ? "會員" : "已離會", member.bound ? "已綁定" : ""])], "會員名單");
  }

  const HEADERS = { name: ["姓名", "中文姓名", "中文名", "會員姓名", "會員"], english: ["英文名", "英文姓名", "英文", "獅名"], phone: ["電話", "手機", "手機號碼", "聯絡電話"], birthday: ["生日", "出生日期", "生日月日"] };
  App.parseRoster = text => {
    const lines = String(text).replace(/\r/g, "").split("\n").filter(line => line.trim()).map(line => line.split("\t").map(cell => cell.trim().replace(/^"|"$/g, "")));
    const at = Object.fromEntries(Object.entries(HEADERS).map(([key, names]) => [key, (lines[0] || []).findIndex(cell => names.includes(cell))]));
    if (at.name < 0) throw new Error("找不到「姓名」欄位，請連同標題列一起複製");
    const people = lines.slice(1).map(cells => Object.fromEntries(Object.keys(HEADERS).map(key => [key, at[key] < 0 ? "" : cells[at[key]] || ""])));
    const rows = people.filter(person => person.name)
      .map(person => ({ ...person, phone: person.phone.replace(/\D/g, "").replace(/^(9\d{8})$/, "0$1") }));
    return { rows, skipped: people.length - rows.length };
  };

  function rosterForm() {
    const text = h("textarea", { rows: 8, placeholder: "姓名\t英文名\t手機\t生日", "aria-label": "名冊內容" });
    const preview = h("p", { className: "soft" }, "會依姓名新增或更新，不會刪除任何人；空白的欄位不會蓋掉原有資料。");
    const send = h("button", { disabled: true, onclick: run(async () => {
      const { rows } = App.parseRoster(text.value);
      const result = await api("importRoster", { rows });
      close();
      await reload();
      membersPage();
      toast(result.message);
    }) }, "匯入");
    text.addEventListener("input", () => {
      try {
        const { rows, skipped } = App.parseRoster(text.value);
        const fresh = rows.filter(person => !data.members.some(member => member.name === person.name)).length;
        preview.textContent = `讀到 ${rows.length} 位：新增 ${fresh} 位，比對更新 ${rows.length - fresh} 位${skipped ? `；略過 ${skipped} 列（缺姓名）` : ""}`;
        send.disabled = !rows.length;
      } catch (error) {
        preview.textContent = error.message;
        send.disabled = true;
      }
    });
    const close = dialog("匯入名冊", h("p", {}, "在 Excel 或 Google 試算表選取名冊，連同標題列複製，貼到下方。"), text, preview, send);
  }

  /* ---------- 報表 ---------- */
  const STATE = ["未出席", "報名未到", "已出席"];

  async function reportPage(range) {
    const period = range && range.view ? range : { term: data.term, view: "members" };
    const report = await api("report", { term: period.term });
    const { events } = report;
    const people = report.members.map(member => ({ ...member, count: member.marks.filter(mark => mark.state === 2).length })).sort((a, b) => b.count - a.count);
    const rate = count => (events.length ? `${Math.round(count / events.length * 100)}%` : "—");
    const term = h("select", { "aria-label": "獅子會年度", onchange: run(() => reportPage({ term: Number(term.value), view: period.view })) }, report.terms.map(year => h("option", { value: year, selected: year === report.term }, termName(year))));
    const total = people.reduce((sum, person) => sum + person.count, 0);
    const view = (key, name) => h("button", { "aria-pressed": String(period.view === key), onclick: run(() => reportPage({ term: report.term, view: key })) }, name);

    const detail = person => dialog(label(person), h("p", { className: "num" }, `出席 ${person.count} 場，共 ${events.length} 場，出席率 ${rate(person.count)}`), h("ul", { className: "list" }, events.map((event, i) => {
      const mark = person.marks[i];
      return h("li", {}, h("div", {}, event.title, h("div", { className: "small soft num" }, `${time.full(event.start_at)}${mark.at ? `　${time.clock(mark.at)} ${mark.source}` : ""}`)), h("span", { className: ["tag", "tag bad", "tag good"][mark.state] }, STATE[mark.state]));
    }).reverse()));
    const memberView = () => searchList(people, label, person => h("li", {},
      h("button", { className: "item", onclick: () => detail(person) }, h("strong", {}, label(person))),
      h("span", { className: "num" }, `${person.count}／${events.length}　`, h("strong", {}, rate(person.count)))), [["全部", () => true], ["全勤", person => person.count === events.length], ["從未出席", person => !person.count]]);

    const eventView = () => {
      const holder = h("div", { className: "stack" });
      const select = h("select", {}, events.map((event, i) => h("option", { value: i }, `${time.full(event.start_at).slice(0, -5)} ${event.title}`)).reverse());
      const draw = () => {
        const i = Number(select.value);
        const rows = report.members.map(member => ({ ...member, mark: member.marks[i] }));
        holder.replaceChildren(h("div", { className: "panel figures" }, STATE.map((name, state) => h("div", { className: "num" }, name, h("b", {}, rows.filter(row => row.mark.state === state).length))).reverse()),
          h("div", {}, h("button", { className: "plain compact", onclick: () => download([["英文名", "姓名", "狀態", "簽到時間", "來源"], ...rows.map(row => [row.english, row.name, STATE[row.mark.state], row.mark.at ? time.short(row.mark.at) : "", row.mark.source || ""])], `${events[i].start_at.slice(0, 10)} ${events[i].title} 出席`) }, "匯出這場")),
          searchList(rows, label, row => h("li", {}, h("div", {}, h("strong", {}, label(row)), row.mark.at && h("div", { className: "small soft num" }, `${time.clock(row.mark.at)} ${row.mark.source}`)), h("span", { className: ["tag", "tag bad", "tag good"][row.mark.state] }, STATE[row.mark.state])),
            [["全部", () => true], ["已出席", row => row.mark.state === 2], ["未出席", row => row.mark.state !== 2], ["報名未到", row => row.mark.state === 1]]));
      };
      select.addEventListener("change", draw);
      draw();
      return h("div", { className: "stack" }, h("label", {}, "活動", select), holder);
    };

    frame("report", h("section", { className: "stack" },
      h("div", { className: "row between" }, h("h1", {}, "出席統計"), h("button", { className: "plain compact", disabled: !events.length, onclick: () => download([
        ["英文名", "姓名", "出席", "出席率", ...events.map(event => `${event.start_at.slice(0, 10)} ${event.title}`)],
        ...people.map(person => [person.english, person.name, person.count, rate(person.count), ...person.marks.map(mark => (mark.state ? STATE[mark.state] : ""))])], `${termName(report.term)} 出席統計`) }, "匯出全部")),
      h("label", { className: "term" }, "年度（7 月到隔年 6 月）", term)),
    events.length ? [
      h("section", { className: "figures" }, h("div", { className: "num" }, "活動場次", h("b", {}, events.length)), h("div", { className: "num" }, "平均出席會員", h("b", {}, Math.round(total / events.length))), h("div", { className: "num" }, "整體出席率", h("b", {}, people.length ? `${Math.round(total / events.length / people.length * 100)}%` : "—"))),
      h("div", {}, h("div", { className: "segment" }, view("members", "依會員"), view("events", "依活動"))),
      { members: memberView, events: eventView }[period.view]()
    ] : h("div", { className: "panel soft" }, "這個年度還沒有結束的活動。"));
  }

  /* ---------- 設定 ---------- */
  /** 管理權限預設跟著獅子會年度到 6/30；快換屆時直接給到下一屆。 */
  const termEnds = () => { const end = `${data.term + 1}-06-30`; return new Date(end) - Date.now() < 60 * 86400000 ? `${data.term + 2}-06-30` : end; };

  function adminForm(admin, successor) {
    const value = admin || { perms: ["events"], expires_on: termEnds() };
    const hints = { events: "建立活動、報名、通知、報表", members: "會員資料、審核綁定、名冊；看得到手機和生日", onsite: "查名單、協助簽到、投影 QR Code" };
    const name = h("input", { required: true, maxLength: 30, value: value.name || "" });
    const expires = h("input", { required: true, type: "date", value: successor ? `${Number(value.expires_on.slice(0, 4)) + 1}${value.expires_on.slice(4)}` : value.expires_on });
    const checks = Object.keys(data.permNames).map(perm => h("input", { type: "checkbox", value: perm, checked: value.perms.includes(perm) }));
    const editing = admin && !successor;
    const close = dialog(editing ? `修改 ${admin.name}` : successor ? `${admin.name} 換人` : "新增管理者",
      successor && h("p", {}, `新任接受邀請後，${admin.name} 的管理權限會自動移除。`),
      h("form", { className: "stack", onsubmit: run(async () => {
        const values = { perms: checks.filter(check => check.checked).map(check => check.value), expires_on: expires.value };
        if (editing) { await save("saveAdmin", { ...values, adminId: admin.admin_id, name: name.value }, settingsPage); close(); return; }
        const { url } = await api("inviteAdmin", { ...values, replaces: successor ? admin.admin_id : undefined });
        close();
        linkDialog("管理者邀請", "請點連結成為群愛獅子會管理者。連結 3 天內有效，只能使用一次，請勿轉傳。", url);
      }) }, editing && h("label", {}, "姓名", name), h("fieldset", {}, h("legend", {}, "權限（可複選）"), checks.map((check, i) => h("label", { className: "check" }, check, h("span", {}, data.permNames[check.value], h("span", { className: "hint" }, hints[check.value]))))),
      h("label", {}, "任期到", expires, h("span", { className: "hint" }, "隔天自動失去權限，不必手動移除")), h("button", {}, editing ? "儲存" : "產生邀請連結")));
  }

  /** 舊系統試算表：先預覽筆數與問題，確認後才寫入。 */
  function migrateForm() {
    const result = h("div", { className: "stack" });
    const file = h("input", { type: "file", accept: ".xlsx", "aria-label": "舊系統 Excel 檔" });
    file.addEventListener("change", async () => {
      result.replaceChildren(h("p", { className: "soft" }, "讀取中…"));
      try {
        const book = await window.readXlsx(file.files[0]);
        const source = Object.fromEntries(["Members", "Events", "EventRegistrations", "Attendance", "Guests"].map(name => [name, book[name] || []]));
        const preview = await api("importOld", source);
        result.replaceChildren(h("div", { className: "panel figures" }, [["會員", preview.members], ["活動", preview.events], ["報名", preview.registrations], ["出席", preview.attendance]].map(([name, count]) => h("div", { className: "num" }, name, h("b", {}, count)))),
          h("ul", { className: "small" }, preview.problems.map(problem => h("li", {}, problem))),
          h("button", { onclick: run(async () => { const done = await api("importOld", { ...source, confirm: true }); close(); await reload(); await settingsPage(); toast(done.message); }) }, "確認搬入"));
      } catch (error) { result.replaceChildren(h("p", { className: "answer no" }, error.message)); }
    });
    const close = dialog("搬移舊系統資料", h("p", {}, "在第二版簽到系統的 Google 試算表按「檔案 → 下載 → Microsoft Excel」，再選擇下載的檔案。舊試算表不會被更動，重複搬入也不會產生兩份。"), file, result);
  }

  /** 機器人接線狀態：缺什麼就說怎麼補，都就緒才能切換。 */
  function botPanel(check) {
    const items = [
      [check.token, "官方帳號權杖", "在 Cloudflare 新增 LINE_CHANNEL_ACCESS_TOKEN"], [check.secret, "Channel secret", "在 Cloudflare 新增 LINE_CHANNEL_SECRET"],
      [check.bot, check.bot ? `官方帳號：${check.bot}` : "官方帳號", "權杖無法使用，請到 LINE 重新發行"],
      [check.right, "是指定的官方帳號", /^\d+$/.test(check.channel) ? `這個權杖不屬於頻道 ${check.channel}，請重新複製` : "設定檔還沒填官方帳號的 Channel ID；權杖不用重新複製"],
      [check.known, "認得您的 LINE", "請先把官方帳號加為好友。已經是好友的話，代表登入和機器人不在同一個 Provider，請先不要接上"],
      [check.mine, "訊息送到本系統", "最後一步：按下方「接上機器人」，LINE 的訊息才會送來這裡，選單也會一起裝好"]
    ];
    const ready = check.token && check.secret && check.bot && check.right && check.known;
    const wait = items.findIndex(([ok]) => !ok);
    return h("section", { className: "stack" }, h("h2", {}, "機器人連線"), h("ul", { className: "list" }, items.map(([ok, name, fix], i) => h("li", {}, h("div", { className: "grow" }, h("strong", {}, name), !ok && i === wait && h("div", { className: "small soft" }, fix)), h("span", { className: ok ? "tag blue" : "tag" }, ok ? "完成" : "未完成")))),
      !check.mine && h("div", {}, h("button", { disabled: !ready, onclick: run(async () => {
        if (await confirm("接上機器人？", "官方帳號的訊息會改由這個系統回覆，舊機器人會停止回應，聊天室選單也會換成新的。會先試連，失敗就不變更。", "接上機器人")) await save("connectBot", {}, settingsPage);
      }) }, "接上機器人")));
  }

  let settingsTab = "admins";
  async function settingsPage() {
    const [{ quota }, log, check] = await Promise.all([api("lineStatus"), api("auditLog"), api("lineCheck")]);
    const setting = data.settings;
    const value = (key, props) => h("input", { value: setting[key] || "", ...props });
    const contactName = value("contact_name", { maxLength: 40, placeholder: "例如：秘書處 王小姐" });
    const contactPhone = value("contact_phone", { type: "tel", maxLength: 40 });
    const welcome = h("textarea", { maxLength: 300, rows: 3, value: setting.welcome || "", placeholder: "新成員加入群組或加好友時顯示" });
    const birthday = h("input", { type: "checkbox", checked: setting.birthday_private !== "off" });
    const remind = h("input", { type: "checkbox", checked: setting.auto_remind === "on" });
    const names = h("input", { type: "checkbox", checked: setting.show_names === "on" });
    const others = data.admins.filter(admin => !admin.owner);
    const holder = h("ul", { className: "list" });
    const drawLog = size => holder.replaceChildren(...(log.rows.length ? log.rows.slice(0, size).map(row => h("li", {}, h("div", {}, `${row.actor}　${row.action}`, h("div", { className: "small soft num" }, `${time.short(row.at)}　${row.detail}`)))) : [h("li", { className: "none" }, "還沒有紀錄")]),
      ...(log.rows.length > size ? [h("li", { className: "none" }, h("button", { className: "quiet", onclick: () => drawLog(300) }, "顯示更多"))] : []));
    drawLog(8);
    const parts = {
      admins: () => [h("section", { className: "stack" }, h("div", { className: "row between" }, h("div", {}, h("h1", {}, "管理者"), h("p", { className: "soft" }, `總管理者 1 位，管理者 ${others.filter(admin => !admin.expired).length} 位`)), h("button", { className: "compact", onclick: () => adminForm() }, "新增管理者")),
        h("ul", { className: "list" }, data.admins.map(admin => h("li", { className: "wrap" }, h("div", { className: "grow" }, h("strong", {}, admin.name), " ", admin.expired && h("span", { className: "tag bad" }, "任期已到"),
          h("div", { className: "small soft" }, admin.owner ? "總管理者" : `${admin.perms.map(perm => data.permNames[perm]).join("、")}　任期至 ${admin.expires_on}`)),
        admin.owner ? h("span", { className: "tag blue" }, "您") : h("div", { className: "row" }, h("button", { className: "quiet compact", onclick: () => adminForm(admin) }, "修改"), h("button", { className: "quiet compact", onclick: () => adminForm(admin, true) }, "換人"),
          h("button", { className: "warn compact", onclick: run(async () => { if (await confirm("移除管理者？", admin.name, "移除", true)) await save("removeAdmin", { adminId: admin.admin_id }, settingsPage); }) }, "移除"))))))],
      line: () => [botPanel(check), h("section", { className: "stack" }, h("h2", {}, "LINE 官方帳號"),
        h("div", { className: "panel stack" }, quota ? h("div", {}, h("div", { className: "row between" }, h("strong", {}, "本月訊息額度"), h("span", { className: "num" }, quota.limit == null ? `已用 ${quota.used} 則` : `已用 ${quota.used}／${quota.limit} 則`)), quota.limit != null && h("div", { className: "meter" }, h("b", { style: `width:${Math.min(100, quota.used / quota.limit * 100)}%` }))) : h("p", { className: "soft" }, "目前無法讀取額度，請確認官方帳號設定。"),
          h("div", { className: "row between" }, h("div", {}, h("strong", {}, "聊天室選單"), h("div", { className: "small soft" }, "管理者會看到專屬選單，更換管理者後隔天早上自動調整")), h("button", { className: "plain compact", onclick: run(async () => toast((await api("installMenus")).message)) }, "更新選單"))),
        h("form", { className: "panel stack", onsubmit: run(() => save("saveSettings", { contact_name: contactName.value, contact_phone: contactPhone.value, welcome: welcome.value, birthday_private: birthday.checked ? "on" : "off", auto_remind: remind.checked ? "on" : "off", show_names: names.checked ? "on" : "off" }, settingsPage)) },
          h("div", { className: "fields" }, h("label", {}, "聯絡人", contactName), h("label", {}, "聯絡電話", contactPhone)), h("label", {}, "歡迎詞", welcome),
          h("label", { className: "check" }, birthday, h("span", {}, "早上 10 點私訊壽星", h("span", { className: "hint" }, "每位 1 則"))), h("label", { className: "check" }, remind, h("span", {}, "活動前一天私訊已報名的會員", h("span", { className: "hint" }, "每位 1 則；額度不夠時不送"))), h("label", { className: "check" }, names, h("span", {}, "會員可看到誰會參加", h("span", { className: "hint" }, "關閉時只顯示人數；未回覆和不克出席的名字永遠不顯示"))), h("div", {}, h("button", { className: "compact" }, "儲存設定")))),
      h("section", { className: "stack" }, h("h2", {}, "LINE 群組"), h("p", { className: "soft" }, "把官方帳號加入群組，輸入「＠綁定群組 群組名稱」，再回來啟用。"),
        h("ul", { className: "list" }, data.lineGroups.length ? data.lineGroups.map(group => { const on = group.status === "enabled"; const set = status => () => save("setGroup", { groupId: group.group_id, status }, settingsPage); return h("li", { className: "wrap" }, h("div", { className: "grow" }, h("strong", {}, group.name), " ", h("span", { className: on ? "tag good" : "tag" }, on ? "已啟用" : "未啟用")),
          h("div", { className: "row" }, h("button", { className: "plain compact", onclick: run(set(on ? "disabled" : "enabled")) }, on ? "停用" : "啟用"), !on && h("button", { className: "warn compact", onclick: run(async () => { if (await confirm("移除群組？", group.name, "移除", true)) await set("deleted")(); }) }, "移除"))); }) : h("li", { className: "none" }, "還沒有登記群組")))],
      data: () => [h("section", { className: "stack" }, h("div", { className: "row between" }, h("h2", {}, "舊系統資料"), h("button", { className: "plain compact", onclick: migrateForm }, "搬移資料"))),
      h("section", { className: "stack" }, h("h2", {}, "操作紀錄"), holder)]
    };
    const tab = (key, name) => h("button", { "aria-pressed": String(settingsTab === key), onclick: () => { settingsTab = key; draw(); } }, name);
    const draw = () => frame("settings", h("div", {}, h("div", { className: "segment" }, tab("admins", "管理者"), tab("line", "LINE 與會員畫面"), tab("data", "資料與紀錄"))), ...parts[settingsTab]());
    draw();
  }

  const PAGES = { home: homePage, events: eventsPage, members: membersPage, report: reportPage, settings: settingsPage };
  App.views.admin = async () => { await reload(); await homePage(); };
})();
