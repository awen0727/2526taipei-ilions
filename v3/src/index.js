import { fail, hmac, same } from "./util.js";
import { adminOf, can, login, requireUser } from "./auth.js";
import * as member from "./member.js";
import * as admin from "./admin.js";
import { connectBot, evening, lineCheck, morning, pushEvent, pushPreview } from "./line.js";
import { webhook } from "./bot.js";
import { prepare } from "./form.js";
import { importOld } from "./migrate.js";
import { draw, drawAbsent, drawReset, drawSave, drawState } from "./draw.js";

const USER = { home: member.home, saveProfile: member.saveProfile, invitePeek: member.invitePeek, inviteAccept: member.inviteAccept, apply: member.apply, rsvp: member.rsvp, checkin: member.checkin };
/** 管理動作與所需權限（符合其一即可；空陣列＝任何管理者；owner＝僅總管理者）。 */
const ADMIN = {
  adminData: [admin.adminData, []], eventDetail: [admin.eventDetail, []], setNotify: [admin.setNotify, []],
  rsvpFor: [admin.rsvpFor, ["events", "onsite"]], manualCheckin: [admin.manualCheckin, ["events", "onsite"]], undoCheckin: [admin.undoCheckin, ["events", "onsite"]], display: [admin.display, ["events", "onsite"]],
  saveEvent: [admin.saveEvent, ["events"]], setEvent: [admin.setEvent, ["events"]], deleteEvent: [admin.deleteEvent, ["events"]], pushPreview: [pushPreview, ["events"]], pushEvent: [pushEvent, ["events"]],
  drawState: [drawState, ["events", "onsite"]], drawSave: [drawSave, ["events", "onsite"]], draw: [draw, ["events", "onsite"]], drawAbsent: [drawAbsent, ["events", "onsite"]], drawReset: [drawReset, ["events", "onsite"]],
  report: [admin.report, ["events", "members"]],
  saveMember: [admin.saveMember, ["members"]], setActive: [admin.setActive, ["members"]], unbind: [admin.unbind, ["members"]], removeMember: [admin.removeMember, ["members"]], inviteMember: [admin.inviteMember, ["members"]], inviteBatch: [admin.inviteBatch, ["members"]], resolveApplication: [admin.resolve, ["members"]], importRoster: [admin.importRoster, ["members"]],
  inviteAdmin: [admin.inviteAdmin, ["owner"]], saveAdmin: [admin.saveAdmin, ["owner"]], removeAdmin: [admin.removeAdmin, ["owner"]], setGroup: [admin.setGroup, ["owner"]],
  importOld: [importOld, ["owner"]], saveSettings: [admin.saveSettings, ["owner"]], auditLog: [admin.auditLog, ["owner"]], lineStatus: [admin.lineStatus, ["owner", "events"]], installMenus: [admin.installMenus, ["owner"]], lineCheck: [lineCheck, ["owner"]], connectBot: [connectBot, ["owner"]]
};

async function route(env, payload) {
  const action = String(payload.action || "");
  if (action === "login") return login(env, payload);
  const userId = await requireUser(env, payload.session);
  if (Object.hasOwn(USER, action)) return USER[action](env, payload, userId);
  if (!Object.hasOwn(ADMIN, action)) fail("INPUT", "不支援的操作");
  const user = await adminOf(env, userId);
  if (!user) fail("DENIED", "您沒有管理權限，或任期已到期");
  const [work, perms] = ADMIN[action];
  if (perms.length && !can(user, ...perms)) fail("DENIED", "您沒有這項權限");
  return work(env, payload, user);
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json;charset=utf-8", "Cache-Control": "no-store" } });

export default {
  async fetch(request, env, context) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api" && request.method === "POST") {
      try {
        const body = await request.text();
        if (body.length > 2000000) fail("INPUT", "資料太大");
        let payload;
        try { payload = JSON.parse(body); } catch (_error) { fail("INPUT", "資料格式不正確"); }
        await prepare(env);
        return json({ ok: true, ...await route(env, payload) });
      } catch (error) {
        if (!error.code) console.error(error.stack);
        return json({ ok: false, code: error.code || "ERROR", error: error.code ? error.message : "系統發生錯誤，請稍後再試" });
      }
    }
    if (pathname === "/config.js") {
      const config = { liffId: env.LIFF_ID, webLogin: { channel: env.LINE_LOGIN_CHANNEL_ID, url: `${env.SITE_URL}/` } };
      return new Response(`window.HUB_CONFIG = ${JSON.stringify(config)};`, { headers: { "Content-Type": "text/javascript;charset=utf-8", "Cache-Control": "no-store" } });
    }
    if (pathname === "/webhook" && request.method === "POST") {
      const body = await request.text();
      if (!env.LINE_CHANNEL_SECRET || !same(await hmac(env.LINE_CHANNEL_SECRET, body, false), request.headers.get("x-line-signature") || "")) return json({ ok: false }, 401);
      context.waitUntil(prepare(env).then(() => webhook(env, JSON.parse(body))));
      return json({ ok: true });
    }
    return env.ASSETS.fetch(request);
  },
  /** 台灣時間 10:00 祝福與提醒；20:00 管理者彙整。 */
  async scheduled(event, env, context) {
    context.waitUntil(prepare(env).then(() => (event.cron === "0 12 * * *" ? evening(env) : morning(env))));
  }
};
