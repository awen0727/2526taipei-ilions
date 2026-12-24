import { $, ask, dialog, field, fmtDate, fmtFullDate, fmtStamp, fmtTime, guestEditor, h, run, toast } from "./ui.js";
import { ApiError } from "./api.js";
import { authed, signIn, signOut } from "./session.js";

const app = $("app");
const LEVEL = { staff: 1, admin: 2, owner: 3 };
const ROLE = { staff: "現場人員", admin: "管理員", owner: "擁有者" };
const SOURCE = { LINE: "LINE", ADMIN: "櫃台", FACE: "人臉" };
let state = null;
let report = null;
let reportEventId = "";
let roleTermId = "";
let tab = "live";
let search = { absent: "", members: "", report: "" };

const TABS = [
  ["live", "現場簽到", "staff", liveView], ["members", "會員", "admin", membersView], ["events", "活動", "admin", eventsView],
  ["roles", "年度職位", "admin", rolesView], ["report", "出席統計", "admin", reportView], ["settings", "設定", "admin", settingsView]
];

const can = role => LEVEL[state.me.role] >= LEVEL[role];
const btn = (label, kind, onclick) => h("button", { type: "button", class: kind, onclick }, label);
const card = (...children) => h("section", { class: "card" }, ...children);
const head = (title, note, ...actions) => h("div", { class: "head" }, h("div", null, h("h2", null, title), note && h("small", null, note)), actions.length > 0 && h("div", null, ...actions));
const rows = (items, empty) => items.length ? h("ul", { class: "rows" }, items) : h("p", { class: "hint" }, empty);
const row = (title, detail, ...actions) => h("li", null, h("div", null, h("strong", null, title), h("small", null, detail)), h("div", { class: "do" }, ...actions));
const select = (options, value, props) => h("select", { ...props, value }, options.map(([key, label]) => h("option", { value: key }, label)));
const matches = (text, query) => text.toLowerCase().includes(query.trim().toLowerCase());

/** 只重畫清單，輸入框不會失去焦點 */
function searchable(key, placeholder, renderList) {
  const holder = h("div", { class: "scroll" });
  const draw = () => holder.replaceChildren(renderList(search[key]));
  const input = h("input", { type: "search", placeholder, "aria-label": placeholder, value: search[key], oninput: () => { search[key] = input.value; draw(); } });
  draw();
  return [input, holder];
}

async function refresh() {
  state = await authed("adminOverview");
  report = null;
  render();
}

const act = async (action, data) => {
  const result = await authed(action, data);
  await refresh();
  return result;
};

function render() {
  $("who").textContent = `${state.me.name}　${ROLE[state.me.role]}`;
  const visible = TABS.filter(item => can(item[2]));
  const active = visible.find(item => item[0] === tab) || visible[0];
  tab = active[0];
  $("tabs").replaceChildren(...visible.map(([key, label]) =>
    h("button", { type: "button", "aria-current": key === tab ? "page" : null, onclick: () => { tab = key; history.replaceState(null, "", `#${key}`); render(); } },
      key === "members" && state.bindings && state.bindings.length ? `${label}（${state.bindings.length}）` : label)));
  $("tabs").querySelector("[aria-current]").scrollIntoView({ block: "nearest", inline: "center" });
  app.replaceChildren(...[active[3]()].flat().filter(Boolean));
}

/* ── 現場簽到 ── */

function liveView() {
  const { event, attendees, guests, absent } = state.live;
  if (!event) {
    const next = (state.events || []).filter(item => item.status === "closed" && item.registerable).reverse();
    return card(head("目前沒有開放簽到的活動", can("admin") ? "選擇一場活動開始簽到" : "請等待管理員開放簽到"),
      can("admin") && rows(next.map(item => row(item.name, fmtDate(item.event_date), btn("開放簽到", "primary", () => openEvent(item)))), "沒有即將到來的活動，請先建立。"),
      can("admin") && h("div", null, btn("建立活動", "secondary", () => eventDialog())));
  }
  const total = attendees.length + absent.length;
  return [
    event.event_date !== state.today && h("p", { class: "notice" }, `這場活動的日期是 ${fmtDate(event.event_date)}，不是今天。請確認沒有開錯場次。`),
    card(head(event.name, `${fmtDate(event.event_date)}　${event.checkin_mode === "onsite" ? "掃描現場 QR 簽到" : "免掃描，可直接簽到"}`,
      btn("登記來賓", "secondary", addGuest),
      can("admin") && btn("結束簽到", "quiet", () => ask("結束簽到", `結束後會員無法再簽到「${event.name}」，需要時可以重新開放。`, "結束簽到",
        () => act("adminSetEventStatus", { eventId: event.event_id, status: "closed" })))),
    h("div", { class: "figures" },
      h("div", null, h("strong", null, `${attendees.length} / ${total}`), "會員已到"),
      h("div", null, h("strong", null, guests.length), "來賓"),
      h("div", null, h("strong", null, total ? `${Math.round(attendees.length / total * 100)}%` : "0%"), "出席率"))),
    h("div", { class: "columns" },
      card(head("尚未簽到", `${absent.length} 位`), ...searchable("absent", "搜尋姓名，協助簽到", query => rows(
        absent.filter(item => matches(item.name + item.position, query)).map(item =>
          row(item.name, item.position + (item.registered ? "　已報名" : ""), btn("簽到", "secondary", () => staffCheckIn(item)))), "沒有符合的會員"))),
      h("div", { class: "stack" },
        card(head("已簽到", `${attendees.length} 位`), h("div", { class: "scroll" }, rows(
          [...attendees].sort((a, b) => String(b.checkin_at).localeCompare(String(a.checkin_at))).map(item =>
            row(item.name, [item.position, `${fmtTime(item.checkin_at)} ${SOURCE[item.source] || item.source}`, item.guest_count ? `來賓 ${item.guest_count} 位` : "", item.note].filter(Boolean).join("　"),
              btn("撤銷", "quiet", () => ask("撤銷簽到", `將移除 ${item.name} 的簽到與其登記的來賓。`, "撤銷簽到", () => act("adminUndoCheckIn", { memberId: item.member_id }))))), "還沒有人簽到"))),
        card(head("來賓", `${guests.length} 位`), rows(guests.map(item =>
          row(item.name, item.host_name ? `${item.host_name} 的${item.type}` : item.type,
            item.guest_id && btn("移除", "quiet", () => ask("移除來賓", `確定移除 ${item.name}？`, "移除", () => act("adminRemoveGuest", { guestId: item.guest_id }))))), "還沒有來賓"))))
  ];
}

const openEvent = event => ask("開放簽到", `開放後，會員就能為「${event.name}」簽到。`, "開放簽到", async () => {
  const result = await act("adminSetEventStatus", { eventId: event.event_id, status: "open" });
  tab = "live";
  render();
  return result;
}, false);

function staffCheckIn(member) {
  const guests = guestEditor();
  const note = h("input", { maxlength: 200 });
  dialog({ title: `協助 ${member.name} 簽到`, body: h("div", { class: "stack" }, guests.element, field("備註（選填）", note)), submitText: "確認簽到",
    submit: () => act("adminCheckIn", { memberId: member.member_id, guests: guests.values(), note: note.value.trim() }) });
}

function addGuest() {
  const name = h("input", { required: true, maxlength: 40 });
  const type = select([["來賓", "來賓"], ["貴賓", "貴賓"]], "來賓");
  dialog({ title: "登記來賓", body: h("div", { class: "stack" }, field("姓名", name), field("類型", type)), submitText: "登記",
    submit: () => act("adminAddGuest", { name: name.value.trim(), type: type.value }) });
}

/* ── 會員 ── */

function membersView() {
  const active = state.members.filter(item => item.status === "active");
  return [
    state.bindings.length > 0 && card(head("待核准的 LINE 綁定", "請確認申請人就是本人再核准。LINE 名稱可以隨意更改，不能當作身分證明。"),
      rows(state.bindings.map(bindingRow), "")),
    card(head("會員名單", `在籍 ${active.length} 位，已綁定 LINE ${active.filter(item => item.bound).length} 位`,
      btn("批次匯入", "quiet", importDialog), btn("新增會員", "primary", () => memberDialog())),
    ...searchable("members", "搜尋會員", query => rows(state.members.filter(item => matches(item.name + item.line_name, query)).map(memberRow), "沒有符合的會員")))
  ];
}

function bindingRow(request) {
  const options = state.members.filter(item => item.status === "active" && !item.bound).map(item => [item.member_id, item.name]);
  const choice = select([["", "選擇對應會員"], ...options], request.suggested, { "aria-label": "對應會員" });
  return row(request.claimed_name, `LINE 名稱：${request.line_name || "未提供"}　${fmtStamp(request.created_at)}`, choice,
    btn("核准", "primary", event => run(event.target, () => {
      if (!choice.value) throw new ApiError("INPUT", "請先選擇對應的會員");
      return act("adminResolveBinding", { requestId: request.request_id, memberId: choice.value });
    })),
    btn("退回", "quiet", () => ask("退回申請", `退回 ${request.claimed_name} 的綁定申請？`, "退回", () => act("adminResolveBinding", { requestId: request.request_id }))));
}

function memberRow(member) {
  const active = member.status === "active";
  return row(member.name, [active ? "" : "已停用", member.bound ? `LINE：${member.line_name || "已綁定"}` : "尚未綁定 LINE"].filter(Boolean).join("　"),
    btn("編輯", "quiet", () => memberDialog(member)),
    member.bound && btn("解除綁定", "quiet", () => ask("解除 LINE 綁定", `${member.name} 需要重新申請綁定才能用 LINE 簽到。`, "解除綁定", () => act("adminUnbindMember", { memberId: member.member_id }))),
    active
      ? btn("停用", "quiet", () => ask("停用會員", `${member.name} 將無法簽到，歷史紀錄會保留。`, "停用", () => act("adminSetMemberStatus", { memberId: member.member_id, status: "inactive" })))
      : btn("重新啟用", "secondary", event => run(event.target, () => act("adminSetMemberStatus", { memberId: member.member_id, status: "active" }))));
}

function memberDialog(member) {
  const chinese = h("input", { required: true, maxlength: 40, value: member ? member.chinese_name : "" });
  const english = h("input", { maxlength: 40, value: member ? member.english_name : "" });
  const joined = h("input", { type: "date", value: member ? member.join_date : "" });
  dialog({ title: member ? "編輯會員" : "新增會員", body: h("div", { class: "stack" }, field("中文姓名", chinese), field("英文名（選填）", english),
    field("入會日期（選填）", joined, "填寫後，入會前的活動不會算成缺席")),
  submit: () => act("adminSaveMember", { memberId: member && member.member_id, chineseName: chinese.value, englishName: english.value, joinDate: joined.value }) });
}

function importDialog() {
  const term = select(state.terms.map(item => [item.term_id, item.name]), state.currentTermId);
  const text = h("textarea", { required: true, placeholder: "王小明,會長\n陳大文,David,秘書" });
  dialog({ title: "批次匯入", body: h("div", { class: "stack" }, field("年度", term),
    field("名單", text, "每行一位：姓名,職位 或 姓名,英文名,職位。可以直接從試算表複製貼上，同名會員只會更新職位。")), submitText: "匯入",
  submit: () => act("adminImportMembers", { termId: term.value, text: text.value }) });
}

/* ── 活動 ── */

function eventsView() {
  const label = { open: ["簽到中", "tag good"], archived: ["已封存", "tag"] };
  return card(head("活動", null, btn("建立活動", "primary", () => eventDialog())), rows(state.events.map(event => {
    const [text, style] = label[event.status] || (event.registerable ? ["開放報名", "tag warn"] : ["已結束", "tag"]);
    const unused = !event.attendance && !event.registrations;
    return row(event.name, `${fmtFullDate(event.event_date)}　報名 ${event.registrations}　出席 ${event.attendance}`,
      h("span", { class: style }, text),
      event.status !== "open" && btn("開放簽到", "secondary", () => openEvent(event)),
      event.attendance > 0 && btn("出席名單", "quiet", () => { reportEventId = event.event_id; openReport(event.term_id); }),
      btn("編輯", "quiet", () => eventDialog(event)),
      event.status === "closed" && !unused && btn("封存", "quiet", () => ask("封存活動", `封存後「${event.name}」不再開放報名，紀錄會保留。`, "封存", () => act("adminSetEventStatus", { eventId: event.event_id, status: "archived" }), false)),
      event.status !== "open" && unused && btn("刪除", "quiet", () => ask("刪除活動", `確定刪除「${event.name}」？刪除後無法復原。`, "刪除", () => act("adminDeleteEvent", { eventId: event.event_id }))));
  }), "還沒有活動"));
}

function eventDialog(event) {
  const name = h("input", { required: true, maxlength: 80, value: event ? event.name : "", placeholder: "例：六月第二次例會" });
  const date = h("input", { type: "date", required: true, value: event ? event.event_date : state.today });
  const mode = select([["onsite", "需掃描現場 QR（建議）"], ["open", "免掃描，綁定會員即可簽到"]], event ? event.checkin_mode : "onsite");
  dialog({ title: event ? "編輯活動" : "建立活動", body: h("div", { class: "stack" }, field("活動名稱", name), field("日期", date),
    field("簽到方式", mode, "免掃描時，不在現場的會員也能簽到，適合線上會議或沒有投影設備的場合")),
  submit: () => act("adminSaveEvent", { eventId: event && event.event_id, name: name.value, eventDate: date.value, checkinMode: mode.value }) });
}

/* ── 年度職位 ── */

function rolesView() {
  if (!state.terms.length) return card(head("年度職位", "還沒有年度資料", btn("建立年度", "primary", termDialog)));
  if (!state.terms.some(item => item.term_id === roleTermId)) roleTermId = state.currentTermId || state.terms[0].term_id;
  const roles = Object.fromEntries(state.roles.filter(item => item.term_id === roleTermId).map(item => [item.member_id, item]));
  const lines = state.members.filter(item => item.status === "active").map(member => {
    const role = roles[member.member_id];
    return { member, position: h("input", { maxlength: 50, required: true, value: role ? role.position : "會員", "aria-label": `${member.name} 的職位` }),
      order: h("input", { type: "number", min: 1, max: 999, required: true, value: role ? Number(role.sort_order) || 999 : 999, "aria-label": `${member.name} 的順序` }) };
  }).sort((a, b) => a.order.value - b.order.value);
  return card(h("form", { onsubmit: event => {
    event.preventDefault();
    run(event.submitter, () => act("adminSaveRoles", { termId: roleTermId, roles: lines.map(line => ({ memberId: line.member.member_id, position: line.position.value, sortOrder: Number(line.order.value) })) }));
  } },
    head("年度職位", "順序數字越小，在名單中越前面", btn("建立年度", "quiet", termDialog), h("button", { class: "primary" }, "儲存全部")),
    field("年度", select(state.terms.map(item => [item.term_id, item.name]), roleTermId, { onchange: event => { roleTermId = event.target.value; render(); } })),
    h("div", { class: "table" }, h("table", null, h("thead", null, h("tr", null, ["會員", "職位", "順序"].map(text => h("th", null, text)))),
      h("tbody", null, lines.map(line => h("tr", null, h("td", null, line.member.name), h("td", null, line.position), h("td", null, line.order))))))));
}

function termDialog() {
  const latest = state.terms[0];
  const year = h("input", { type: "number", min: 2020, max: 2100, required: true, value: latest ? Number(latest.start_date.slice(0, 4)) + 1 : Number(state.today.slice(0, 4)) });
  const source = select([["", "不複製"], ...state.terms.map(item => [item.term_id, item.name])], latest ? latest.term_id : "");
  dialog({ title: "建立年度", body: h("div", { class: "stack" }, field("起始年份（西元）", year, "年度為當年 7 月 1 日到隔年 6 月 30 日"), field("複製職位自", source)), submitText: "建立",
    submit: async () => {
      const result = await authed("adminCreateTerm", { startYear: Number(year.value), copyFrom: source.value });
      roleTermId = result.termId;
      await refresh();
      return result;
    } });
}

/* ── 出席統計 ── */

async function openReport(termId) {
  tab = "report";
  report = null;
  render();
  await loadReport(termId);
}

async function loadReport(termId) {
  try {
    report = await authed("adminReport", { termId });
    if (tab === "report") render();
  } catch (error) { toast(error.message, true); }
}

function reportView() {
  if (!report) { loadReport(); return card(h("p", null, "正在整理出席資料…")); }
  if (!report.events.length) {
    return card(head("出席統計", "這個年度還沒有舉辦過的活動"), termFilter());
  }
  const event = report.events.find(item => item.event_id === reportEventId) || report.events.at(-1);
  reportEventId = event.event_id;
  const present = report.members.filter(item => item.attended[event.event_id]);
  const missing = report.members.filter(item => !item.attended[event.event_id] && item.eligible.includes(event.event_id));
  const registered = new Set(event.registered);
  return [
    card(head("單場名單", `出席 ${present.length} 位，未出席 ${missing.length} 位，來賓 ${event.guests.length} 位`, btn("匯出 CSV", "secondary", () => exportCsv(event, present, missing))),
      h("div", { class: "grid" }, termFilter(), field("活動", select([...report.events].reverse().map(item => [item.event_id, `${fmtFullDate(item.event_date)} ${item.name}`]), event.event_id,
        { onchange: change => { reportEventId = change.target.value; render(); } }))),
      h("div", { class: "columns" },
        h("div", null, h("h3", null, "出席"), rows(present.map(item => { const record = item.attended[event.event_id];
          return row(item.name, [record.position, fmtTime(record.at), SOURCE[record.source] || record.source, record.guests ? `來賓 ${record.guests} 位` : "", record.note].filter(Boolean).join("　")); }), "沒有出席紀錄")),
        h("div", null, h("h3", null, "未出席"), rows(missing.map(item => row(item.name, item.position + (registered.has(item.member_id) ? "　有報名" : ""))), "全員到齊"),
          event.guests.length > 0 && h("h3", null, "來賓"), event.guests.length > 0 && rows(event.guests.map(item => row(item.name, item.host_name ? `${item.host_name} 的${item.type}` : item.type)), "")))),
    card(head(`${report.term.name}出席率`, `共 ${report.events.length} 場。未來、取消及入會前的活動不列入計算。`,
      btn("更新試算表明細", "quiet", click => run(click.target, () => authed("adminSyncRecords")))),
    ...searchable("report", "搜尋會員", query => h("div", { class: "table" }, h("table", null,
      h("thead", null, h("tr", null, h("th", null, "會員"), h("th", null, "職位"), h("th", { class: "num" }, "出席"), h("th", { class: "num" }, "應出席"), h("th", null, "出席率"))),
      h("tbody", null, report.members.filter(item => matches(item.name + item.position, query)).map(item => {
        const count = Object.keys(item.attended).length, rate = item.eligible.length ? Math.round(count / item.eligible.length * 100) : 0;
        return h("tr", null, h("td", null, btn(item.name, "quiet", () => memberHistory(item))), h("td", null, item.position), h("td", { class: "num" }, count), h("td", { class: "num" }, item.eligible.length),
          h("td", null, item.eligible.length ? [h("progress", { max: 100, value: rate, "aria-hidden": "true" }), ` ${rate}%`] : "無紀錄"));
      }))))))
  ];
}

const termFilter = () => field("年度", select(state.terms.map(item => [item.term_id, item.name]), report.term ? report.term.term_id : "",
  { onchange: event => { reportEventId = ""; loadReport(event.target.value); } }));

const memberHistory = member => dialog({ title: `${member.name} 的出席紀錄`, body: h("div", { class: "scroll" }, rows(
  report.events.filter(event => member.eligible.includes(event.event_id)).reverse().map(event => {
    const record = member.attended[event.event_id];
    return row(event.name, fmtFullDate(event.event_date) + (record ? `　${fmtTime(record.at)}` : ""), h("span", { class: record ? "tag good" : "tag" }, record ? "出席" : "未出席"));
  }), "沒有紀錄")) });

function exportCsv(event, present, missing) {
  // 開頭是 = + - @ 的內容會被 Excel 當成公式執行，加上單引號避免
  const cell = value => { const text = String(value ?? ""); return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll("\"", "\"\"")}"`; };
  const lines = [["狀態", "姓名", "職位", "簽到時間", "來源", "來賓數", "備註"],
    ...present.map(item => { const record = item.attended[event.event_id]; return ["出席", item.name, record.position, fmtStamp(record.at), SOURCE[record.source] || record.source, record.guests, record.note]; }),
    ...missing.map(item => ["未出席", item.name, item.position]),
    ...event.guests.map(item => [item.type, item.name, "", "", "", "", item.host_name ? `介紹人 ${item.host_name}` : ""])];
  const url = URL.createObjectURL(new Blob(["\ufeff", lines.map(line => line.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
  h("a", { href: url, download: `${event.event_date} ${event.name.replace(/[\\/:*?"<>|]/g, "-")} 出席名單.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ── 設定 ── */

function settingsView() {
  return [
    card(head("現場看板", "只有配對過的螢幕能顯示簽到名單與 QR Code", btn("新增看板", "primary", deviceDialog)),
      rows(state.devices.map(item => row(item.name, `${item.created_by} 建立，${fmtStamp(item.expires_at)} 到期`,
        btn("撤銷", "quiet", () => ask("撤銷看板", `「${item.name}」會立即停止顯示。`, "撤銷", () => act("adminRevokeDevice", { deviceId: item.device_id }))))), "還沒有配對的看板")),
    can("owner") && card(head("管理人員", "每個人用自己的 LINE 登入，可以個別停權", btn("邀請人員", "primary", inviteDialog)),
      rows(state.admins.map(adminRow), "")),
    can("owner") && card(head("操作紀錄", "最近 200 筆", btn("載入紀錄", "quiet", event => run(event.target, showLogs))), h("div", { id: "logs", class: "scroll" }))
  ];
}

function deviceDialog() {
  const name = h("input", { required: true, maxlength: 40, value: "例會投影螢幕" });
  const days = select([["1", "1 天（單場活動）"], ["30", "30 天"], ["180", "180 天"]], "1");
  dialog({ title: "新增看板", body: h("div", { class: "stack" }, field("名稱", name), field("有效期限", days, "公用或借用的電腦請選 1 天")), submitText: "產生配對連結",
    submit: async () => {
      const result = await authed("adminCreateDevice", { name: name.value, days: days.value });
      const link = `${new URL("board.html", location.href).href.split("#")[0]}#pair=${result.code}`;
      secretDialog("看板配對連結", "請在要投影的電腦開啟這個連結。10 分鐘內有效，只能使用一次。", link, h("a", { class: "button", href: link, target: "_blank", rel: "noopener noreferrer" }, "在這台電腦開啟"));
      return {};
    } });
}

function inviteDialog() {
  const role = select([["staff", "現場人員：協助簽到、登記來賓"], ["admin", "管理員：會員、活動、統計"], ["owner", "擁有者：包含管理人員權限"]], "staff");
  dialog({ title: "邀請管理人員", body: field("權限", role), submitText: "產生邀請碼", submit: async () => {
    const { code } = await authed("adminCreateInvite", { role: role.value });
    secretDialog("邀請碼", "請私下傳給對方，並請對方開啟管理台、登入 LINE 後輸入。24 小時內有效，只能使用一次。", code);
    return {};
  } });
}

function secretDialog(title, detail, secret, extra) {
  dialog({ title, body: h("div", { class: "stack" }, h("p", null, detail), h("p", { class: "secret" }, secret),
    h("div", { class: "head" }, btn("複製", "secondary", () => run(null, async () => { await navigator.clipboard.writeText(secret); return { message: "已複製" }; })), extra)) })
    .addEventListener("close", () => run(null, refresh));
}

function adminRow(item) {
  const self = item.admin_id === state.me.admin_id;
  if (item.status !== "active") {
    return row(item.name, "已停權", btn("恢復權限", "quiet", event => run(event.target, () => act("adminUpdateAdmin", { adminId: item.admin_id, role: item.role, status: "active" }))));
  }
  return row(item.name + (self ? "（您）" : ""), `${fmtStamp(item.created_at)} 加入`,
    select(Object.entries(ROLE), item.role, { "aria-label": `${item.name} 的權限`, onchange: async event => {
      if (!await run(event.target, () => act("adminUpdateAdmin", { adminId: item.admin_id, role: event.target.value, status: "active" }))) render();
    } }),
    !self && btn("停權", "quiet", () => ask("停權", `${item.name} 將立即無法使用管理台。`, "停權", () => act("adminUpdateAdmin", { adminId: item.admin_id, role: item.role, status: "revoked" }))));
}

async function showLogs() {
  const names = { check_in: "簽到", undo_check_in: "撤銷簽到", add_guest: "登記來賓", remove_guest: "移除來賓", register: "活動報名", cancel_registration: "取消報名",
    request_binding: "申請綁定", approve_binding: "核准綁定", reject_binding: "退回綁定", unbind_line: "解除綁定", create_member: "新增會員", update_member: "編輯會員",
    set_member_status: "變更會員狀態", import_members: "匯入會員", create_event: "建立活動", update_event: "編輯活動", set_event_status: "變更活動狀態", delete_event: "刪除活動",
    create_term: "建立年度", save_roles: "儲存職位", create_pair_code: "產生看板配對碼", pair_device: "看板完成配對", revoke_device: "撤銷看板", create_invite: "產生邀請碼",
    redeem_invite: "使用邀請碼", update_admin: "變更管理權限", sync_records: "更新試算表明細" };
  const { logs } = await authed("adminAuditLog");
  $("logs").replaceChildren(rows(logs.map(item => row(`${names[item.action] || item.action}　${item.target}`, [item.actor, item.details, fmtStamp(item.created_at)].filter(Boolean).join("　"))), "沒有紀錄"));
}

/* ── 啟動 ── */

function inviteView() {
  const code = h("input", { required: true, autocomplete: "off", spellcheck: "false" });
  $("who").textContent = "尚未取得權限";
  app.replaceChildren(card(h("h2", null, "輸入邀請碼"), h("p", null, "您的 LINE 帳號還沒有管理權限。請向擁有者索取邀請碼。"),
    h("form", { onsubmit: async event => {
      event.preventDefault();
      if (await run(event.submitter, () => authed("redeemInvite", { code: code.value.trim() }))) run(null, refresh);
    } }, field("邀請碼", code), h("button", { class: "primary" }, "啟用管理權限"))));
}

setInterval(async () => {
  if (!state || tab !== "live" || document.hidden || document.querySelector("dialog") || app.contains(document.activeElement) && document.activeElement.matches("input")) return;
  try {
    const { ok, ...live } = await authed("adminLive");
    if (document.querySelector("dialog") || tab !== "live") return;
    if (JSON.stringify(live) === JSON.stringify(state.live)) return;
    const scroll = [...document.querySelectorAll(".scroll")].map(item => item.scrollTop);
    state.live = live;
    render();
    document.querySelectorAll(".scroll").forEach((item, index) => { item.scrollTop = scroll[index] || 0; });
  } catch { /* 下一輪再試；操作時的錯誤會另外提示 */ }
}, 15000);

$("signOut").addEventListener("click", signOut);
try {
  if (TABS.some(item => item[0] === location.hash.slice(1))) tab = location.hash.slice(1);
  await signIn();
  await refresh();
} catch (error) {
  if (error.code === "FORBIDDEN") inviteView();
  else {
    $("who").textContent = "無法載入";
    app.replaceChildren(card(h("h2", null, "無法載入"), h("p", null, error.message), btn("重新載入", "primary", () => location.reload())));
  }
}
