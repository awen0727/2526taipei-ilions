// 禁止被其他網站嵌入，避免誘導管理員誤點
if (window.top !== window.self) {
  document.documentElement.replaceChildren();
  throw new Error("不允許嵌入");
}

export const $ = id => document.getElementById(id);

/** 建立元素。文字一律走 textContent，全站沒有任何 innerHTML。 */
export function h(tag, props, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) element.addEventListener(key.slice(2), value);
    else if (key === "class") element.className = value;
    else if (key === "value") element.value = value;
    else element.setAttribute(key, value === true ? "" : value);
  }
  element.append(...children.flat().filter(child => child != null && child !== false));
  if (props && props.value != null) element.value = props.value; // select 要等選項加入後才能設定
  return element;
}

export function toast(message, isError) {
  const box = $("toast");
  box.textContent = message;
  box.className = isError ? "toast show error" : "toast show";
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { box.className = "toast"; }, isError ? 6000 : 3000);
}

/** 執行期間停用按鈕並顯示結果；回傳 undefined 代表失敗。 */
export async function run(button, work) {
  if (button) { button.disabled = true; button.setAttribute("aria-busy", "true"); }
  try {
    const result = await work();
    if (result && result.message) toast(result.message);
    return result ?? {};
  } catch (error) {
    toast(error.message, true);
    return undefined;
  } finally {
    if (button) { button.disabled = false; button.removeAttribute("aria-busy"); }
  }
}

/** 對話框。submit 失敗時保持開啟並顯示原因，讓使用者修正。 */
export function dialog({ title, body, submitText, submit, danger }) {
  const action = submit && h("button", { class: danger ? "danger" : "primary", type: "submit" }, submitText || "儲存");
  const problem = h("p", { class: "problem", role: "alert", hidden: true });
  const box = h("dialog", { "aria-label": title },
    h("form", { onsubmit: async event => {
      event.preventDefault();
      problem.hidden = true;
      action.disabled = true;
      try {
        const result = await submit(event.target);
        box.close();
        if (result && result.message) toast(result.message);
      } catch (error) {
        problem.textContent = error.message; // 對話框蓋在最上層，錯誤要顯示在裡面才看得到
        problem.hidden = false;
      }
      action.disabled = false;
    } },
      h("h2", null, title), body, problem,
      h("div", { class: "actions" }, h("button", { type: "button", class: "quiet", onclick: () => box.close() }, submit ? "取消" : "關閉"), action)));
  box.addEventListener("close", () => box.remove());
  document.body.append(box);
  box.showModal();
  return box;
}

export const ask = (title, detail, submitText, submit, danger = true) =>
  dialog({ title, body: h("p", null, detail), submitText, submit, danger });

export const field = (label, control, hint) => h("label", { class: "field" }, h("span", null, label), control, hint && h("small", null, hint));

const zone = { timeZone: "Asia/Taipei" };
export const fmtDate = value => value
  ? new Intl.DateTimeFormat("zh-TW", { ...zone, month: "numeric", day: "numeric", weekday: "short" }).format(new Date(`${value}T12:00:00+08:00`)) : "";
export const fmtFullDate = value => (value || "").replaceAll("-", "/");
export const fmtTime = value => value
  ? new Intl.DateTimeFormat("zh-TW", { ...zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value)) : "";
export const fmtStamp = value => value
  ? new Intl.DateTimeFormat("zh-TW", { ...zone, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value)) : "";

/** 來賓欄位：可逐位增減，姓名可留空。 */
export function guestEditor() {
  const list = h("div", { class: "guest-list" });
  const add = h("button", { type: "button", class: "quiet", onclick: () => {
    const input = h("input", { maxlength: 40, placeholder: "來賓姓名（可留空）", "aria-label": "來賓姓名" });
    const row = h("div", { class: "guest-row" }, input,
      h("button", { type: "button", class: "quiet", "aria-label": "移除這位來賓", onclick: () => { row.remove(); add.hidden = false; } }, "移除"));
    list.append(row);
    add.hidden = list.children.length >= 10;
    input.focus();
  } }, "新增一位來賓");
  return { element: h("div", { class: "field" }, h("span", null, "同行來賓"), list, add), values: () => [...list.querySelectorAll("input")].map(input => input.value.trim()) };
}
