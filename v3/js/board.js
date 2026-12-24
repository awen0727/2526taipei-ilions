import config from "../config.js";
import { $, fmtDate, fmtTime, h } from "./ui.js";
import { assertConfigured, call } from "./api.js";
import { qrcode } from "../vendor/qrcode.mjs";

const KEY = "ilions3.device";
const POLL_MS = 10000;
let board = null;
let clockSkew = 0;
let shownCode = "";
let seen = null;

function drawQr(code) {
  if (code === shownCode) return;
  shownCode = code;
  const canvas = $("qr");
  $("qrBox").classList.toggle("stale", !code);
  if (!code) return;
  const qr = qrcode(0, "M");
  qr.addData(`https://liff.line.me/${config.liffId}?c=${code}`);
  qr.make();
  const count = qr.getModuleCount(), quiet = 4, scale = 12;
  canvas.width = canvas.height = (count + quiet * 2) * scale;
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#001b3d";
  for (let row = 0; row < count; row++) for (let column = 0; column < count; column++) {
    if (qr.isDark(row, column)) context.fillRect((column + quiet) * scale, (row + quiet) * scale, scale, scale);
  }
}

function tick() {
  if (!board || !board.qr) return drawQr("");
  const now = Date.now() + clockSkew; // 以伺服器時間為準，投影電腦時鐘不準也沒關係
  const active = board.qr.find(item => now >= item.from && now < item.until);
  drawQr(active ? active.code : "");
}

function render() {
  const { event, attendees, guests } = board;
  $("live").hidden = !event;
  $("idle").hidden = Boolean(event);
  if (!event) { $("idleText").textContent = "尚未開放簽到"; seen = null; return; }
  $("eventName").textContent = event.name;
  $("eventDate").textContent = fmtDate(event.event_date);
  $("memberCount").textContent = attendees.length;
  $("guestCount").textContent = guests.length;
  const people = [
    ...attendees.map(person => ({ name: person.name, role: person.position, at: person.checkin_at })),
    ...guests.map(person => ({ name: person.name, role: person.host_name ? `${person.host_name} 的${person.type}` : person.type, at: person.created_at, guest: true }))
  ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const keys = new Set(people.map(person => person.name + person.at));
  $("people").replaceChildren(...people.map(person => h("li", {
    class: [person.guest && "guest", seen && !seen.has(person.name + person.at) && "new"].filter(Boolean).join(" ")
  }, h("small", null, person.role), h("strong", null, person.name), h("time", null, fmtTime(person.at)))));
  $("empty").hidden = people.length > 0;
  seen = keys;
}

async function poll() {
  try {
    board = await call("board", { deviceToken: localStorage.getItem(KEY) });
    clockSkew = board.serverTime - Date.now();
    $("status").textContent = "";
    render();
  } catch (error) {
    if (error.code === "DEVICE") { board = null; drawQr(""); return showIdle(error.message); }
    $("status").textContent = "連線中斷，正在重試";
  }
  setTimeout(poll, POLL_MS);
}

function showIdle(message) {
  $("live").hidden = true;
  $("idle").hidden = false;
  $("idleText").textContent = message;
}

async function pair() {
  const code = new URLSearchParams(location.hash.slice(1)).get("pair");
  if (!code) return;
  history.replaceState(null, "", location.pathname); // 配對碼不留在網址與瀏覽紀錄
  const { deviceToken } = await call("pairDevice", { code });
  localStorage.setItem(KEY, deviceToken);
}

$("fullscreen").addEventListener("click", () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
});

try {
  assertConfigured();
  await pair();
  if (localStorage.getItem(KEY)) { poll(); setInterval(tick, 500); }
  else showIdle("這台螢幕尚未配對。請在管理台的「設定」新增看板，並在這台電腦開啟配對連結。");
} catch (error) {
  showIdle(error.message);
}
