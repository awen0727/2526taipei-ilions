import { $, ask, field, fmtDate, fmtTime, guestEditor, h, run, toast } from "./ui.js";
import { authed, signIn } from "./session.js";

const app = $("app");

function scannedCode() {
  const params = new URLSearchParams(location.search);
  return params.get("c") || new URLSearchParams((params.get("liff.state") || "").replace(/^.*\?/, "")).get("c") || "";
}

const card = (...children) => h("section", { class: "card" }, ...children);

function bindingCard(state) {
  if (state.bindingPending) {
    return card(h("h2", null, "綁定申請審核中"), h("p", null, "管理員核准後，重新整理這個頁面就能簽到。若您人在現場，可直接請櫃台協助簽到。"),
      h("button", { class: "primary", onclick: event => run(event.target, load) }, "重新整理"));
  }
  const input = h("input", { required: true, maxlength: 40, autocomplete: "name", placeholder: "例：王小明" });
  return card(h("h2", null, "第一次使用"), h("p", null, "請填寫會籍登記的姓名。管理員確認身分後，之後掃碼就能直接簽到。"),
    h("form", { onsubmit: async event => {
      event.preventDefault();
      if (await run(event.submitter, () => authed("requestBinding", { claimedName: input.value.trim() }))) load();
    } }, field("會員姓名", input), h("button", { class: "primary" }, "送出申請")));
}

function checkinCard(event) {
  if (!event) return card(h("h2", null, "目前沒有進行中的簽到"), h("p", null, "活動開始後，掃描現場螢幕上的 QR Code 即可簽到。"));
  const heading = [h("p", { class: "eyebrow" }, fmtDate(event.event_date)), h("h2", null, event.name)];
  if (event.checkedInAt) {
    return h("section", { class: "card done" }, ...heading, h("p", { class: "done-mark" }, "已簽到"), h("p", null, `${fmtTime(event.checkedInAt)} 完成`));
  }
  if (!event.ticket) {
    return card(...heading, h("p", null, scannedCode()
      ? "這個 QR Code 已經更新，請再掃描一次現場螢幕。"
      : "請用 LINE 掃描現場螢幕上的 QR Code 簽到。不方便掃描時，請找櫃台協助。"));
  }
  const guests = guestEditor();
  const note = h("input", { maxlength: 200, placeholder: "例：素食、提早離席" });
  return card(...heading, h("form", { onsubmit: async submit => {
    submit.preventDefault();
    const result = await run(submit.submitter, () => authed("checkIn", { ticket: event.ticket, guests: guests.values(), note: note.value.trim() }));
    // 不論成功或票券過期都重新讀取狀態
    if (result) { history.replaceState(null, "", location.pathname); load(); }
  } }, guests.element, field("備註（選填）", note), h("button", { class: "primary big" }, "確認簽到")));
}

function upcomingCard(events) {
  if (!events.length) return null;
  return card(h("h2", null, "活動報名"), h("ul", { class: "rows" }, events.map(event => h("li", null,
    h("div", null, h("strong", null, event.name), h("small", null, fmtDate(event.event_date))),
    event.registered
      ? h("button", { class: "quiet", onclick: () => ask("取消報名", `確定取消「${event.name}」的報名？`, "取消報名", async () => {
        const result = await authed("cancelRegistration", { eventId: event.event_id }); load(); return result;
      }) }, "已報名")
      : h("button", { class: "secondary", onclick: async click => {
        if (await run(click.target, () => authed("register", { eventId: event.event_id }))) load();
      } }, "報名")))));
}

function historyCard(history) {
  if (!history || !history.events.length) return null;
  const attended = history.events.filter(event => event.attended).length;
  return card(h("h2", null, "我的出席"), h("p", null, `${history.term}出席 ${attended} 場，共 ${history.events.length} 場`),
    h("details", null, h("summary", null, "查看每場紀錄"), h("ul", { class: "rows" }, history.events.map(event => h("li", null,
      h("div", null, h("strong", null, event.name), h("small", null, fmtDate(event.event_date))),
      h("span", { class: event.attended ? "tag good" : "tag" }, event.attended ? "出席" : "未出席"))))));
}

async function load() {
  const state = await authed("home", { code: scannedCode() });
  $("who").textContent = state.member ? `${state.member.position}　${state.member.name}` : "會員簽到";
  $("adminLink").hidden = !state.isAdmin;
  app.replaceChildren(...(state.member
    ? [checkinCard(state.event), upcomingCard(state.upcoming), historyCard(state.history)]
    : [bindingCard(state)]).filter(Boolean));
}

try {
  await signIn();
  await load();
} catch (error) {
  toast(error.message, true);
  app.replaceChildren(card(h("h2", null, "無法載入"), h("p", null, error.message),
    h("button", { class: "primary", onclick: () => location.reload() }, "重新載入")));
}
