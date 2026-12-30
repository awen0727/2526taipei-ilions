/** 示範版：在瀏覽器內執行真正的後端程式與 SQLite，只把 LINE 伺服器換成模擬。資料全是虛構。 */
import worker from "../src/index.js";
import { MENUS, MENU_CELLS } from "../src/line.js";
import { FORM_TABLES } from "../src/form.js";
import { checkinToken } from "../src/auth.js";
import { clock, hmac, shift, taipei, termEnd, termOf, today } from "../src/util.js";

function d1(db) {
  const prepare = (sql, args = []) => {
    const query = () => { const statement = db.prepare(sql); try { statement.bind(args); const rows = []; while (statement.step()) rows.push(statement.getAsObject()); return rows; } finally { statement.free(); } };
    return { bind: (...values) => prepare(sql, values), all: async () => ({ results: query() }), first: async () => query()[0] || null, run: async () => { query(); return { meta: { changes: db.getRowsModified() } }; }, query };
  };
  return { prepare, batch: async list => { db.run("BEGIN"); try { const out = list.map(item => ({ results: item.query(), meta: { changes: db.getRowsModified() } })); db.run("COMMIT"); return out; } catch (error) { db.run("ROLLBACK"); throw error; } } };
}

export async function create(SQL, schema) {
  // 群組祝福早上 10 點後才會送；深夜試用時，把示範時間調到上午
  if (taipei().slice(11) < "10:00") clock.offset = Date.parse(`${today()}T10:05:00+08:00`) - Date.now();
  const db = new SQL.Database();
  db.run(schema);
  FORM_TABLES.forEach(sql => db.run(sql));
  let replies = [];
  let used = 37;
  let hooked = "https://old.invalid";
  const env = {
    DB: d1(db), SESSION_SECRET: "demo", SITE_URL: "https://demo.invalid", LINE_BOT_CHANNEL_ID: "bot", LIFF_ID: "demo", LINE_LOGIN_CHANNEL_ID: "demo", LINE_CHANNEL_ACCESS_TOKEN: "demo", LINE_CHANNEL_SECRET: "demo", ASSETS: { fetch: async () => new Response("png") },
    FETCH: async (url, options = {}) => {
      const path = url.replace(/^https:\/\/[^/]+\/(v2\/bot\/)?/, "");
      if (path === "oauth2/v2.1/verify") return Response.json({ aud: "demo", sub: options.body.get("id_token") });
      if (path === "message/quota") return Response.json({ type: "limited", value: 200 });
      if (path === "message/quota/consumption") return Response.json({ totalUsage: used });
      if (path.endsWith("/members/count")) return Response.json({ count: 32 });
      if (url.endsWith("/v2/oauth/verify")) return Response.json({ client_id: "bot" });
      if (path === "info") return Response.json({ displayName: "群愛獅子會（示範）" });
      if (path === "channel/webhook/endpoint" && options.method !== "PUT") return Response.json({ active: true, endpoint: hooked });
      if (path === "channel/webhook/endpoint") hooked = JSON.parse(options.body).endpoint;
      if (path === "channel/webhook/test") return Response.json({ success: true, statusCode: 200 });
      if (path === "richmenu/list") return Response.json({ richmenus: [] });
      if (path === "message/reply") replies.push(...JSON.parse(options.body).messages);
      if (path === "message/push") used += JSON.parse(options.body).to.startsWith("G") ? 32 : 1;
      if (path === "message/multicast") used += JSON.parse(options.body).to.length;
      return Response.json({ richMenuId: "demo" });
    }
  };
  const insert = (table, rows) => rows.forEach(row => db.run(`INSERT INTO ${table} (${Object.keys(row).join(",")}) VALUES (${Object.keys(row).map(() => "?").join(",")})`, Object.values(row)));
  const day = today();
  const md = `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
  const [family, given, english] = ["王李陳林張黃吳劉蔡楊許鄭", ["大明", "小華", "志強", "淑芬", "建國", "美玲", "文雄", "雅惠"], ["David", "Amy", "Jason", "Grace", "Kevin", "May", "Eric", "Joyce", "Peter", "Linda", "Tony", "Irene"]];
  const users = ["Uowner", "Uevents", "Umembers", "Uplain", "Uonsite"];
  const members = Array.from({ length: 28 }, (_, i) => ({
    member_id: `P${i + 1}`, name: family[i % 12] + given[(i * 5 + Math.floor(i / 12) * 3) % 8], english: i % 9 === 8 ? "" : english[(i * 7) % 12],
    phone: `09000000${String(i).padStart(2, "0")}`, birthday: i === 6 ? md : i === 20 ? "" : `${i % 12 + 1}/${i % 28 + 1}`, line_user_id: i < 22 ? users[i] || `Umember${i}` : null, line_name: i < 22 ? `示範 ${i + 1}` : ""
  }));
  insert("members", members);
  const event = (id, title, at, more) => ({ event_id: id, title, start_at: at, location: "示範餐廳 3 樓宴會廳", address: "台北市信義區市府路 1 號", reg_deadline: shift(at, -90), ...more });
  const details = { fee: "會員免費，攜伴每位 1,000 元", dress: "獅子背心", parking: "地下停車場，可折抵 3 小時" };
  insert("events", [
    event("EV1", "十月份例會", `${today(-75)}T18:00`), event("EV2", "十一月份例會", `${today(-45)}T18:00`), event("EV3", "歲末聯合例會", `${today(-14)}T18:00`, { link_url: "https://example.com/photos" }),
    event("EVtoday", "今日會員餐敘", `${day}T18:00`, { reg_deadline: `${day}T23:59`, note: "示範用：可以試試報名，再按上方「掃碼」。", ...details }), event("EVnext", "一月份例會", `${today(14)}T18:00`, { reg_deadline: `${today(11)}T18:00`, note: "歡迎攜伴與小朋友一起參加。", ...details })
  ]);
  const reply = (id, list, no = []) => insert("registrations", list.map((i, n) => ({ event_id: id, member_id: `P${i + 1}`, going: no.includes(i) ? 0 : 1, adults: no.includes(i) ? 0 : n % 3, children: n === 2 ? 2 : 0, vegetarian: n % 4 === 1 && !no.includes(i) ? 1 : 0, guests: n % 3 === 1 && !no.includes(i) ? "林小姐" : "", recorded_by: "本人", updated_at: `${day}T09:00:00` })));
  const seen = (id, list, date) => insert("attendance", list.map((i, n) => ({ event_id: id, member_id: `P${i + 1}`, checkin_at: `${date}T17:${String(30 + n).padStart(2, "0")}:00`, source: n % 7 === 6 ? "協助簽到" : "QR" })));
  const some = (step, from = 0) => members.map((_, i) => i).filter(i => i % step !== from);
  reply("EV1", some(3, 1)); seen("EV1", some(3, 1).filter(i => i % 5 && i !== 3), today(-75));
  reply("EV2", some(4)); seen("EV2", some(4).filter(i => i % 6 !== 2), today(-45));
  reply("EV3", some(5, 2)); seen("EV3", some(5, 2).filter(i => i % 7 !== 4), today(-14));
  reply("EVtoday", [1, 2, 3, 4, 6, 7, 8, 9, 12, 13, 15, 17, 20, 21, 24], [9, 17]); seen("EVtoday", [1, 6, 8, 12, 15], day);
  reply("EVnext", [1, 2, 4, 6, 7, 10, 11, 14, 19], [7]);
  const meal = { id: "Qmeal", name: "餐點", options: ["牛肉", "雞肉", "魚", "素食"], each: true };
  insert("forms", [{ event_id: "EVtoday", questions: JSON.stringify([meal, { id: "Qsize", name: "衣服尺寸", options: ["S", "M", "L", "XL"], each: false }, { id: "Qdiy", name: "DIY 想做什麼", options: [], each: false }]) }]);
  insert("answers", [1, 2, 3, 4, 6, 7, 8, 12, 13, 15].map((i, n) => ({ event_id: "EVtoday", member_id: `P${i + 1}`, answers: JSON.stringify({ Qmeal: Array.from({ length: 5 }, (_, k) => meal.options[(n + k) % 4]), Qsize: ["SMLL"[n % 4]], Qdiy: n % 4 ? [""] : ["皮革鑰匙圈"] }) })));
  const term = termEnd(termOf());
  insert("admins", [["Uowner", "示範總管理者", 1, ""], ["Uevents", "示範活動組", 0, "events"], ["Umembers", "示範會籍組", 0, "members"], ["Uonsite", "示範現場組", 0, "onsite"]]
    .map(([user, name, owner, perms]) => ({ admin_id: `AD${user}`, line_user_id: user, name, owner, perms, expires_on: owner ? "" : term })));
  insert("line_groups", [{ group_id: "G1", name: "群愛大家庭", status: "enabled" }]);
  insert("settings", [{ key: "contact_name", value: "示範秘書處" }, { key: "contact_phone", value: "02-0000-0000" }]);
  insert("applications", [{ line_user_id: "Uelder", application_id: "AP1", line_name: "阿國", name: members[24].name, phone: members[24].phone, created_at: `${day}T09:00:00` }]);
  insert("audit", [{ at: `${day}T08:30:00`, actor: "示範活動組", action: "建立活動", detail: "一月份例會" }]);

  const post = async (path, body, headers) => {
    const jobs = [];
    const response = await worker.fetch(new Request(`https://demo.invalid${path}`, { method: "POST", body, headers }), env, { waitUntil: job => jobs.push(job) });
    await Promise.all(jobs);
    return response.json();
  };
  return {
    menus: MENUS, cells: MENU_CELLS, token: await checkinToken(env, "EVtoday"), used: () => used,
    call: payload => post("/api", JSON.stringify(payload)),
    /** 送出一個 LINE 事件，回傳機器人的回覆。 */
    async line(event) {
      replies = [];
      const body = JSON.stringify({ events: [{ replyToken: "demo", ...event }] });
      await post("/webhook", body, { "x-line-signature": await hmac("demo", body, false) });
      return replies;
    }
  };
}
