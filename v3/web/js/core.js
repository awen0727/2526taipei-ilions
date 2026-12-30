window.App = (function () {
  "use strict";
  const root = () => document.getElementById("app");

  /** 建立 DOM；文字一律用 textContent，不會執行使用者輸入的 HTML。 */
  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    Object.entries(props || {}).forEach(([key, value]) => {
      if (value == null || value === false) return;
      if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (key in node && key !== "list" && key !== "form") node[key] = value;
      else node.setAttribute(key, value === true ? "" : value);
    });
    node.append(...children.flat(3).filter(child => child != null && child !== false).map(child => (child instanceof Node ? child : String(child))));
    return node;
  }

  function show(...nodes) {
    root().replaceChildren(...nodes.filter(Boolean));
  }

  let toastTimer = 0;
  function toast(message, bad) {
    const box = document.getElementById("toast");
    box.textContent = message;
    box.className = bad ? "on bad" : "on";
    // 對話框在最上層，提示需移到對話框內才看得到
    (document.querySelector("dialog[open]") || document.body).append(box);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.className = ""; }, bad ? 6000 : 3000);
  }

  function dialog(title, ...content) {
    const box = h("dialog", { "aria-label": title });
    const close = () => box.close();
    box.append(h("div", { className: "stack" }, h("div", { className: "head" }, h("h2", {}, title), h("button", { type: "button", className: "quiet", onclick: close }, "關閉")), ...content));
    box.addEventListener("close", () => {
      const note = box.querySelector("#toast");
      if (note) document.body.append(note);
      box.remove();
    });
    document.body.append(box);
    box.showModal();
    return close;
  }

  function confirm(title, detail, label, danger) {
    return new Promise(resolve => {
      let answer = false;
      const close = dialog(title, detail && h("p", { className: "note" }, detail),
        h("button", { type: "button", className: danger ? "warn" : "", onclick: () => { answer = true; close(); } }, label || "確定"));
      document.querySelector("dialog:last-of-type").addEventListener("close", () => resolve(answer));
    });
  }

  /** 執行期間鎖住按鈕，避免重複送出；失敗會顯示原因並恢復。 */
  function run(work) {
    return async event => {
      event.preventDefault();
      const button = event.submitter || event.currentTarget;
      button.disabled = true;
      try {
        await work(event);
      } catch (error) {
        toast(error.message, true);
      } finally {
        button.disabled = false;
      }
    };
  }

  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  function apiError(code, message) {
    return Object.assign(new Error(message), { code });
  }

  let transport = async payload => {
    const response = await fetch("/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    return response.json();
  };
  let renew = null;
  let session = "";

  async function send(payload) {
    // 可重複執行的動作遇到斷線會自動再試兩次；其餘只在忙線（尚未寫入）時重試
    for (let attempt = 0; ; attempt += 1) {
      let result;
      try {
        result = await transport(payload);
      } catch (_error) {
        result = { ok: false, code: "NETWORK", error: "連線失敗，請檢查網路後再試" };
      }
      if (result.ok) return result;
      const again = result.code === "BUSY" || (result.code === "NETWORK" && !["saveEvent", "saveMember", "inviteMember", "inviteAdmin", "pushEvent", "deleteEvent", "removeAdmin", "inviteAccept", "resolveApplication", "undoCheckin", "login"].includes(payload.action));
      if (!again || attempt >= 2) throw apiError(result.code, result.error || "操作失敗");
      await pause(800 * (attempt + 1) + Math.random() * 600);
    }
  }

  async function api(action, data) {
    if (!session) session = await renew(false);
    try {
      return await send({ ...data, action, session });
    } catch (error) {
      if (error.code !== "LOGIN") throw error;
      session = await renew(true);
      return send({ ...data, action, session });
    }
  }

  const WEEK = "日一二三四五六";
  const time = {
    month: at => `${Number(at.slice(5, 7))}月`,
    day: at => Number(at.slice(8, 10)),
    week: at => `週${WEEK[new Date(`${at.slice(0, 10)}T00:00:00Z`).getUTCDay()]}`,
    clock: at => at.slice(11, 16),
    short: at => (at ? `${Number(at.slice(5, 7))}/${Number(at.slice(8, 10))} ${at.slice(11, 16)}` : ""),
    full: at => `${at.slice(0, 4)}/${Number(at.slice(5, 7))}/${Number(at.slice(8, 10))}（${WEEK[new Date(`${at.slice(0, 10)}T00:00:00Z`).getUTCDay()]}）${at.slice(11, 16)}`
  };

  /** 獅子會年度：7 月到隔年 6 月。 */
  const termName = term => `${term}-${term + 1} 年度`;
  // 顯示以英文名為主；roster 只用在會員名單與核對身分
  const label = person => [person.english, person.name].filter(Boolean).join(" ");
  const roster = person => [person.name, person.english].filter(Boolean).join(" ");
  const nick = (person, people) => (!person.english ? person.name : people.filter(other => other.english.toLowerCase() === person.english.toLowerCase()).length > 1 ? label(person) : person.english);

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast("已複製");
    } catch (_error) {
      dialog("請長按複製", h("textarea", { readOnly: true, value: text, onfocus: event => event.target.select() }));
    }
  }

  function shareLine(text) {
    window.open(`https://line.me/R/share?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  }

  function qr(text) {
    const code = window.qrcode(0, "M");
    code.addData(text);
    code.make();
    const holder = document.createElement("div");
    holder.innerHTML = code.createSvgTag({ scalable: true, margin: 8 });
    return holder.firstElementChild;
  }

  return {
    daysTo: at => Math.round((Date.parse(at.slice(0, 10)) - Date.parse(new Date().toLocaleDateString("sv", { timeZone: "Asia/Taipei" }))) / 86400000),
    h, show, toast, dialog, confirm, run, api, send, time, termName, label, roster, nick, copy, shareLine, qr, views: {},
    connect(options) { if (options.transport) transport = options.transport; renew = options.renew; session = ""; },
    go(view, ...data) { document.getElementById("toast").className = ""; clearInterval(App.timer); window.scrollTo(0, 0); return App.views[view](...data); }
  };
})();
