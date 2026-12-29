/** LINE Messaging API：回覆免額度，推播依收件人數計入額度。 */
import { all, audit, fail, first, run, setting, text, today, now } from "./util.js";
import { can, liffUrl } from "./auth.js";
import { requireEvent, totals, upcoming } from "./core.js";
import { birthdayCard, eventCard, say } from "./flex.js";

async function call(env, path, body, host = "api.line.me", type = "application/json", method = "") {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN) fail("SETUP", "尚未設定 LINE 官方帳號權杖");
  const response = await (env.FETCH || fetch)(`https://${host}/v2/bot/${path}`, {
    method: method || (body === undefined ? "GET" : body === null ? "DELETE" : "POST"), headers: { Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`, ...(body ? { "Content-Type": type } : {}) },
    body: body ? (type === "application/json" ? JSON.stringify(body) : body) : undefined
  });
  if (!response.ok) {
    console.error("LINE", path, response.status, await response.text());
    fail("LINE", `LINE 連線失敗（${response.status}）`);
  }
  return response.json().catch(() => ({}));
}

export const replyLine = (env, replyToken, messages) => call(env, "message/reply", { replyToken, messages: [messages].flat().slice(0, 5) });
export const push = (env, to, messages) => call(env, "message/push", { to, messages: [messages].flat() });
async function multicast(env, users, message) {
  for (let i = 0; i < users.length; i += 500) await call(env, "message/multicast", { to: users.slice(i, i + 500), messages: [message] });
}

export async function quota(env) {
  try {
    const [plan, used] = await Promise.all([call(env, "message/quota"), call(env, "message/quota/consumption")]);
    return { limit: plan.type === "limited" ? plan.value : null, used: used.totalUsage };
  } catch (_error) {
    return null;
  }
}

const attempt = work => work.catch(() => null);
const webhookUrl = env => `${env.SITE_URL}/webhook`;

/** 權杖屬於哪個 Messaging API 頻道；避免接到別的官方帳號。 */
async function rightChannel(env) {
  const response = await (env.FETCH || fetch)("https://api.line.me/v2/oauth/verify", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ access_token: env.LINE_CHANNEL_ACCESS_TOKEN }) });
  return response.ok && String((await response.json()).client_id) === env.LINE_BOT_CHANNEL_ID;
}

/** 檢查機器人設定，只讀取、不更動 LINE。mine：LINE 目前是否把訊息送到本系統。 */
export async function lineCheck(env, _payload, admin) {
  const secrets = { token: Boolean(env.LINE_CHANNEL_ACCESS_TOKEN), secret: Boolean(env.LINE_CHANNEL_SECRET), channel: env.LINE_BOT_CHANNEL_ID };
  if (!secrets.token) return { ...secrets, bot: "", right: false, mine: false, known: false };
  const [right, info, hook, profile] = await Promise.all([attempt(rightChannel(env)), attempt(call(env, "info")), attempt(call(env, "channel/webhook/endpoint")), attempt(call(env, `profile/${admin.line_user_id}`))]);
  // 讀得到總管理者的個人檔案，代表登入與機器人在同一個 Provider，而且已加好友
  return { ...secrets, bot: info?.displayName || "", right: Boolean(right), mine: Boolean(hook?.active && hook.endpoint === webhookUrl(env)), known: Boolean(profile) };
}

/** 把官方帳號接到本系統。先讓 LINE 試連新網址，成功才切換，失敗時舊設定不變。 */
export async function connectBot(env, _payload, admin) {
  if (!env.LINE_CHANNEL_SECRET) fail("SETUP", "尚未設定 Channel secret");
  if (!await rightChannel(env)) fail("LINE", "權杖不是指定的官方帳號，設定沒有變更");
  const endpoint = webhookUrl(env);
  const trial = await call(env, "channel/webhook/test", { endpoint });
  if (!trial.success) fail("LINE", trial.statusCode === 401 ? "Channel secret 不正確，請重新複製 Messaging API 頻道的 Channel secret" : `LINE 連不到本系統（${trial.reason || trial.statusCode}），設定沒有變更`);
  await call(env, "channel/webhook/endpoint", { endpoint }, undefined, undefined, "PUT");
  await audit(env, admin.name, "接上 LINE 機器人");
  const linked = await attempt(syncMenus(env));
  return { message: linked === null ? "機器人已接上，但選單更新失敗，請再按一次「更新選單」" : "機器人已接上，選單也更新了" };
}

/** 即時通知只推給選擇「即時」的管理者；其他人看每日彙整。失敗不影響原本的操作。 */
export async function notifyAdmins(env, perm, message) {
  try {
    const admins = (await all(env, "SELECT * FROM admins WHERE notify = 'now' AND (owner = 1 OR expires_on >= ?)", today())).filter(admin => can(admin, perm));
    if (admins.length) await multicast(env, admins.map(admin => admin.line_user_id), say(message));
  } catch (error) {
    console.error(error.message);
  }
}

/* ---------- 後台推播 ---------- */
const AUDIENCE = {
  groups: "已勾選的群組", all: "所有已綁定會員", silent: "尚未回覆的會員", going: "已報名的會員", absent: "已報名但尚未簽到的會員"
};
async function audience(env, event, payload) {
  const { kind } = payload;
  if (!Object.hasOwn(AUDIENCE, kind)) fail("INPUT", "請選擇通知對象");
  if (event.status !== "active" || event.start_at.slice(0, 10) < today()) fail("INPUT", "活動已結束或取消");
  if (kind === "groups") {
    const wanted = Array.isArray(payload.groupIds) ? payload.groupIds : [];
    const groups = (await all(env, "SELECT * FROM line_groups WHERE status = 'enabled'")).filter(group => wanted.includes(group.group_id));
    if (!groups.length) fail("INPUT", "請勾選群組");
    const sizes = await Promise.all(groups.map(group => call(env, `group/${group.group_id}/members/count`).then(result => result.count)));
    return { targets: groups.map(group => group.group_id), count: sizes.reduce((sum, size) => sum + size, 0) };
  }
  const where = { all: "1", silent: "r.member_id IS NULL", going: "r.going = 1", absent: "r.going = 1 AND a.member_id IS NULL" }[kind];
  const rows = await all(env, `SELECT m.line_user_id FROM members m LEFT JOIN registrations r ON r.member_id = m.member_id AND r.event_id = ?1
    LEFT JOIN attendance a ON a.member_id = m.member_id AND a.event_id = ?1 WHERE m.active = 1 AND m.line_user_id IS NOT NULL AND ${where}`, event.event_id);
  return { targets: rows.map(row => row.line_user_id), count: rows.length };
}

export async function pushPreview(env, payload) {
  const [{ count }, usage] = await Promise.all([audience(env, await requireEvent(env, payload.eventId), payload), quota(env)]);
  return { count, quota: usage };
}

export async function pushEvent(env, payload, admin) {
  const event = await requireEvent(env, payload.eventId);
  const [{ targets, count }, usage] = await Promise.all([audience(env, event, payload), quota(env)]);
  if (!count) fail("INPUT", "目前沒有符合的對象");
  if (usage?.limit != null && usage.used + count > usage.limit) fail("INPUT", `本月額度不足：需要 ${count} 則，只剩 ${Math.max(0, usage.limit - usage.used)} 則`);
  const group = payload.kind === "groups";
  const head = { silent: "請撥空回覆", going: "活動提醒", absent: "今天見，記得掃碼簽到" }[payload.kind] || "活動通知";
  const card = eventCard(event, head, { url: liffUrl(env), members: group ? (await totals(env, event.event_id)).members : 0, chat: !group });
  if (group) {
    const failed = (await Promise.allSettled(targets.map(target => push(env, target, card)))).filter(result => result.status === "rejected").length;
    if (failed) fail("LINE", `${targets.length - failed} 個群組已送出，${failed} 個失敗，請勿整批重送`);
  } else await multicast(env, targets, card);
  await audit(env, admin.name, "LINE 推播", `${event.title}：${AUDIENCE[payload.kind]}，約 ${count} 則`);
  return { message: `已送出，約使用 ${count} 則` };
}

/* ---------- 圖文選單 ---------- */
export const MENUS = {
  member: { name: "會員選單", image: "/menu-member.jpg", items: [["活動報名", "活動"], ["我的報名", "我的報名"], ["活動行事曆", "行事曆"], ["地點導航", "地點"], ["出席紀錄", "出席紀錄"], ["聯絡管理者", "聯絡管理者"]] },
  admin: { name: "管理者選單", image: "/menu-admin.jpg", items: [["活動報名", "活動"], ["我的報名", "我的報名"], ["訂餐人數", "訂餐人數"], ["今日簽到", "今日簽到"], ["未回覆名單", "未回覆"], ["待審核", "待審核"]] }
};
/** 每格的位置 [x, y, 寬, 高]：第一格是主要功能，做大；圖片與點擊範圍共用。 */
export const MENU_CELLS = [[0, 0, 1560, 860], [1560, 0, 940, 860], [0, 860, 625, 826], [625, 860, 625, 826], [1250, 860, 625, 826], [1875, 860, 625, 826]];
const menuBody = menu => ({
  size: { width: 2500, height: 1686 }, selected: true, name: menu.name, chatBarText: "選單",
  areas: menu.items.map(([label, command], i) => ({ bounds: Object.fromEntries(["x", "y", "width", "height"].map((key, n) => [key, MENU_CELLS[i][n]])), action: { type: "message", label, text: command } }))
});

export async function syncMenus(env) {
  const old = (await call(env, "richmenu/list")).richmenus.filter(menu => Object.values(MENUS).some(item => item.name === menu.name));
  const ids = {};
  for (const [key, menu] of Object.entries(MENUS)) {
    const image = await env.ASSETS.fetch(new Request(`https://assets.local${menu.image}`));
    if (!image.ok) fail("SETUP", "找不到選單圖片");
    ids[key] = (await call(env, "richmenu", menuBody(menu))).richMenuId;
    await call(env, `richmenu/${ids[key]}/content`, await image.arrayBuffer(), "api-data.line.me", "image/jpeg");
  }
  await call(env, `user/all/richmenu/${ids.member}`, {});
  await run(env, "INSERT INTO settings (key, value) VALUES ('admin_menu', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", ids.admin);
  await run(env, "DELETE FROM notices WHERE key LIKE 'menu|%'");
  const linked = await linkAdminMenus(env);
  await Promise.all(old.map(menu => call(env, `richmenu/${menu.richMenuId}`, null).catch(() => {})));
  return linked;
}

/** 讓管理者選單跟著任期走：新任套用，到期或移除後恢復會員選單。 */
export async function linkAdminMenus(env) {
  const menu = await setting(env, "admin_menu");
  if (!menu) return 0;
  const users = (await all(env, "SELECT line_user_id FROM admins WHERE owner = 1 OR expires_on >= ?", today())).map(row => row.line_user_id);
  const linked = (await all(env, "SELECT key FROM notices WHERE key LIKE 'menu|%'")).map(row => row.key.slice(5));
  const add = users.filter(user => !linked.includes(user));
  const remove = linked.filter(user => !users.includes(user));
  const each = async (list, work) => { for (const user of list) await work(user).catch(error => console.error(error.message)); };
  await each(add, async user => { await call(env, `user/${user}/richmenu/${menu}`, {}); await run(env, "INSERT OR IGNORE INTO notices (key, sent_at) VALUES (?, ?)", `menu|${user}`, now()); });
  await each(remove, async user => { await call(env, `user/${user}/richmenu`, null); await run(env, "DELETE FROM notices WHERE key = ?", `menu|${user}`); });
  return users.length;
}

/* ---------- 每日排程 ---------- */
export async function birthdayPeople(env, date) {
  return all(env, "SELECT * FROM members WHERE active = 1 AND greet = 1 AND birthday = ?", `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`);
}
export const claim = (env, key) => run(env, "INSERT OR IGNORE INTO notices (key, sent_at) VALUES (?, ?)", key, now());
export const release = (env, key) => run(env, "DELETE FROM notices WHERE key = ?", key);

/** 先登記再送出，避免重複；送出失敗就還原，下次可再送。 */
async function once(env, key, work) {
  if (!await claim(env, key)) return;
  try { await work(); } catch (error) { await release(env, key); console.error(error.message); }
}

export async function morning(env) {
  if (await setting(env, "birthday_private") !== "off") {
    for (const person of (await birthdayPeople(env, today())).filter(row => row.line_user_id)) await once(env, `${today()}|birthday|${person.member_id}`, () => push(env, person.line_user_id, birthdayCard([person])));
  }
  if (await setting(env, "auto_remind") === "on") {
    for (const event of (await upcoming(env)).filter(item => item.start_at.slice(0, 10) === today(1))) {
      const { targets, count } = await audience(env, event, { kind: "going" });
      const usage = await quota(env);
      if (count && (usage?.limit == null || usage.used + count <= usage.limit)) await once(env, `${today()}|remind|${event.event_id}`, () => multicast(env, targets, eventCard(event, "明天見", { url: liffUrl(env), chat: true })));
    }
  }
  await linkAdminMenus(env).catch(error => console.error(error.message));
  await run(env, "DELETE FROM notices WHERE key NOT LIKE 'menu|%' AND sent_at < ?", today(-7));
}

/** 每日彙整：當天沒有新動態就不送，不浪費額度。 */
export async function evening(env) {
  const since = today();
  const changes = await all(env, `SELECT e.title, SUM(r.going) going, SUM(1 - r.going) declined FROM registrations r JOIN events e USING (event_id) WHERE r.updated_at >= ? AND r.recorded_by = '本人' GROUP BY e.event_id`, since);
  const waiting = (await first(env, "SELECT COUNT(*) n FROM applications WHERE status = 'pending'")).n;
  for (const admin of await all(env, "SELECT * FROM admins WHERE notify = 'daily' AND (owner = 1 OR expires_on >= ?)", today())) {
    const lines = [
      ...(can(admin, "events") ? changes.map(row => `${row.title}：今日報名 ${row.going} 位，不克出席 ${row.declined} 位`) : []),
      ...(can(admin, "members") && waiting ? [`待審核 ${waiting} 位`] : [])
    ];
    if (lines.length) await once(env, `${since}|digest|${admin.admin_id}`, () => push(env, admin.line_user_id, say(text(`今日彙整\n${lines.join("\n")}`, 4000))));
  }
}
