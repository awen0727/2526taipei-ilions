import fs from "node:fs";
import crypto from "node:crypto";
import { getPlatformProxy } from "wrangler";
import { FORM_TABLES } from "../src/form.js";
import worker from "../src/index.js";
import { clock, taipei, today } from "../src/util.js";

const proxy = await getPlatformProxy({ persist: false });
export const mf = { dispose: () => proxy.dispose(), getD1Database: () => proxy.env.DB };
const schema = fs.readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8").split(";").map(part => part.trim()).filter(Boolean).concat(FORM_TABLES);
const TABLES = [...schema.join("\n").matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(\w+)/g)].map(match => match[1]);

/** 真正的 D1（本機模擬器）＋假的 LINE 伺服器。 */
export async function setup() {
  clock.offset = 0;
  const DB = await mf.getD1Database("DB");
  if (!setup.ready) { await DB.batch(schema.map(sql => DB.prepare(sql))); setup.ready = true; }
  await DB.batch([...TABLES].reverse().sort(name => (["registrations", "attendance"].includes(name) ? -1 : 1)).map(name => DB.prepare(`DELETE FROM ${name}`)));
  const sent = [];
  const line = { quota: 200, used: 0, fail: false };
  const env = {
    DB, sent, line, SESSION_SECRET: "s", SITE_URL: "https://new", LINE_BOT_CHANNEL_ID: "bot", LIFF_ID: "liff", LINE_LOGIN_CHANNEL_ID: "c", LINE_CHANNEL_ACCESS_TOKEN: "t", LINE_CHANNEL_SECRET: "hook", OWNER_CODE: "owner-code",
    ASSETS: { fetch: async () => new Response("png") },
    FETCH: async (url, options = {}) => {
      const path = url.replace(/^https:\/\/[^/]+\/(v2\/bot\/)?/, "");
      if (path === "oauth2/v2.1/verify") { const token = options.body.get("id_token"); return token.startsWith("U") ? Response.json({ aud: "c", sub: token }) : new Response("", { status: 400 }); }
      if (path === "oauth2/v2.1/token" && options.body.get("client_secret") !== "ls") return Response.json({ error: "invalid_client" }, { status: 400 });
      if (path === "oauth2/v2.1/token") return options.body.get("code") === "good" && options.body.get("client_secret") === "ls" && options.body.get("redirect_uri") === "https://new/" ? Response.json({ id_token: "Uo" }) : new Response("", { status: 400 });
      if (path === "message/quota") return Response.json({ type: "limited", value: line.quota });
      if (path === "message/quota/consumption") return Response.json({ totalUsage: line.used });
      if (path.endsWith("/members/count")) return Response.json({ count: 100 });
      if (url.endsWith("/v2/oauth/verify")) return Response.json({ client_id: line.otherBot ? "other" : "bot" });
      if (path === "info") return Response.json({ displayName: "測試帳號" });
      if (path.startsWith("profile/")) return path === "profile/Uo" && !line.stranger ? Response.json({}) : new Response("", { status: 404 });
      if (path === "channel/webhook/endpoint" && options.method === "GET") return Response.json({ active: true, endpoint: line.hook || "https://old" });
      if (path === "channel/webhook/test") return Response.json({ success: !line.badSecret, statusCode: line.badSecret ? 401 : 200 });
      if (path === "channel/webhook/endpoint") line.hook = JSON.parse(options.body).endpoint;
      if (path === "richmenu/list") return Response.json({ richmenus: [] });
      sent.push({ path, method: options.method, body: typeof options.body === "string" ? JSON.parse(options.body) : options.body });
      if (line.fail) return new Response("fail", { status: 500 });
      return Response.json(path === "richmenu" ? { richMenuId: `menu${sent.length}` } : {});
    }
  };
  const request = async (path, body, headers) => { const jobs = []; const response = await worker.fetch(new Request(`https://x${path}`, { method: "POST", body, headers }), env, { waitUntil: job => jobs.push(job) }); await Promise.all(jobs); return response.json(); };
  const sessions = {};
  const call = async (user, action, data = {}) => {
    sessions[user] ||= (await request("/api", JSON.stringify({ action: "login", idToken: user }))).session;
    return request("/api", JSON.stringify({ ...data, action, session: sessions[user] }));
  };
  const hook = async (events, secret = "hook") => {
    const body = JSON.stringify({ events });
    const from = sent.length;
    const result = await request("/webhook", body, { "x-line-signature": crypto.createHmac("sha256", secret).update(body).digest("base64") });
    return { result, sent: sent.slice(from), text: JSON.stringify(sent.slice(from)) };
  };
  const source = (user, groupId) => (groupId ? { type: "group", groupId, userId: user } : { type: "user", userId: user });
  const say = (user, text, groupId) => hook([{ type: "message", replyToken: "r", source: source(user, groupId), message: { type: "text", text } }]);
  const tap = (user, data) => hook([{ type: "postback", replyToken: "r", source: source(user), postback: { data } }]);
  const cron = async expression => { const jobs = []; const from = sent.length; await worker.scheduled({ cron: expression }, env, { waitUntil: job => jobs.push(job) }); await Promise.all(jobs); return sent.slice(from); };
  const rows = async sql => (await DB.prepare(sql).all()).results;

  await DB.batch([
    ["A", "Ann", "Ua"], ["B", "", null], ["C", "", "Uc"]
  ].map(([key, english, user]) => DB.prepare("INSERT INTO members (member_id, name, english, phone, line_user_id) VALUES (?, ?, ?, '0912345678', ?)").bind(key, `${key}君`, english, user)));
  const year = `${today().slice(0, 4)}-12-31`;
  await DB.batch([["Uo", "總管", 1, "", ""], ["Ue", "活動", 0, "events", year], ["Um", "會籍", 0, "members", year], ["Us", "現場", 0, "onsite", year], ["Ux", "過期", 0, "events", today(-1)]]
    .map(row => DB.prepare("INSERT INTO admins (line_user_id, name, owner, perms, expires_on, admin_id) VALUES (?, ?, ?, ?, ?, ?)").bind(...row, `AD${row[0]}`)));
  const event = async (days = 1, more = {}) => (await call("Uo", "saveEvent", { title: "餐會", start_at: `${today(days)}T23:58`, reg_deadline: `${today(days)}T23:58`, location: "餐廳", ...more })).eventId;
  const at = text => { clock.offset = Date.parse(`${text}:00+08:00`) - Date.now(); };
  return { worker, env, call, hook, say, tap, cron, rows, event, at, today, taipei, sent, line, request };
}
