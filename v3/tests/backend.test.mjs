import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mf, setup } from "./helper.mjs";
import { checkinToken } from "../src/auth.js";
after(() => mf.dispose());
const codeOf = url => new URL(url).searchParams.get("i");

test("登入：未登入、偽造工作階段都被拒絕", async () => {
  const { request } = await setup();
  const post = body => request("/api", JSON.stringify(body));
  assert.equal((await post({ action: "home" })).code, "LOGIN");
  assert.equal((await post({ action: "login", idToken: "bad" })).code, "LOGIN");
  const [, expires, sign] = (await post({ action: "login", idToken: "Ua" })).session.split(".");
  assert.equal((await post({ action: "adminData", session: `Uo.${expires}.${sign}` })).code, "LOGIN");
  assert.equal((await request("/api", "{bad")).code, "INPUT");
});

test("權限矩陣", async () => {
  const { call, event } = await setup();
  const eventId = await event(0);
  const allow = {
    rsvpFor: ["Ue", "Us"], manualCheckin: ["Ue", "Us"], undoCheckin: ["Ue", "Us"], display: ["Ue", "Us"], drawState: ["Ue", "Us"], drawSave: ["Ue", "Us"], draw: ["Ue", "Us"], drawAbsent: ["Ue", "Us"], drawReset: ["Ue", "Us"], saveEvent: ["Ue"], setEvent: ["Ue"], deleteEvent: ["Ue"], pushEvent: ["Ue"], pushPreview: ["Ue"], report: ["Ue", "Um"],
    saveMember: ["Um"], setActive: ["Um"], unbind: ["Um"], removeMember: ["Um"], inviteMember: ["Um"], inviteBatch: ["Um"], lineCheck: [], connectBot: [], resolveApplication: ["Um"], importRoster: ["Um"], inviteAdmin: [], saveAdmin: [], removeAdmin: [], setGroup: [], saveSettings: [], auditLog: [], lineStatus: ["Ue"], installMenus: [], importOld: []
  };
  for (const [action, users] of Object.entries(allow)) {
    for (const user of ["Ue", "Um", "Us"]) assert.equal((await call(user, action, { eventId: action === "deleteEvent" ? "none" : eventId })).code === "DENIED", !users.includes(user), `${user} ${action}`);
    for (const user of ["Ua", "Ux"]) assert.equal((await call(user, action)).code, "DENIED", `${user} ${action}`);
  }
  assert.equal((await call("Uo", "constructor")).code, "INPUT");
});

test("個資只給會籍管理", async () => {
  const { call, event } = await setup();
  const eventId = await event(1);
  for (const user of ["Ue", "Us"]) { const text = JSON.stringify(await call(user, "adminData")); assert.ok(!text.includes("0912345678") && !text.includes('"birthday"'), user); }
  assert.ok(JSON.stringify(await call("Um", "adminData")).includes("0912345678"));
  assert.deepEqual((await call("Ue", "adminData")).members.map(row => row.member_id), ["A", "B", "C"]);
  assert.ok((await call("Ue", "rsvpFor", { eventId, memberId: "A", going: true, adults: 1, guests: "林小姐" })).ok);
  await call("Us", "rsvpFor", { eventId, memberId: "C", going: true });
  assert.equal((await call("Ue", "eventDetail", { eventId })).totals.total, 3);
  assert.equal("admins" in await call("Ue", "adminData"), false);
});

test("管理者任期：邀請、到期失效、換人交接、總管理者只有一位", async () => {
  const { call, today, at, rows } = await setup();
  const ends = today(30);
  assert.equal((await call("Uo", "inviteAdmin", { perms: ["events"], expires_on: today(-1) })).code, "INPUT");
  assert.equal((await call("Uo", "inviteAdmin", { perms: ["owner"], expires_on: ends })).code, "INPUT");
  const { url } = await call("Uo", "inviteAdmin", { perms: ["events", "onsite"], expires_on: ends, replaces: "ADUe" });
  assert.ok((await call("Un", "inviteAccept", { code: codeOf(url), lineName: "新人" })).ok);
  assert.equal((await call("Uy", "inviteAccept", { code: codeOf(url) })).code, "INVITE");
  assert.equal((await call("Ue", "adminData")).code, "DENIED");
  assert.deepEqual((await call("Un", "adminData")).admin.perms, ["events", "onsite"]);
  assert.equal((await call("Uo", "removeAdmin", { adminId: "ADUo" })).code, "INPUT");
  assert.equal((await call("Uq", "inviteAccept", { code: "owner-code" })).code, "INVITE");
  at(`${today(31)}T00:10`);
  assert.ok((await rows("SELECT * FROM admins WHERE name = '新人'")).length);
});

test("管理者任期到期隔天自動失效", async () => {
  const { call, at, today } = await setup();
  const { url } = await call("Uo", "inviteAdmin", { perms: ["events"], expires_on: today() });
  await call("Un", "inviteAccept", { code: codeOf(url) });
  assert.ok((await call("Un", "adminData")).ok);
  at(`${today(1)}T00:01`);
  const other = await import("../src/auth.js");
  assert.equal(await other.adminOf((await import("./helper.mjs")).mf && { DB: await mf.getD1Database("DB") }, "Un"), null);
});

test("首次設定總管理者", async () => {
  const { call, env } = await setup();
  await env.DB.prepare("DELETE FROM admins").run();
  assert.ok((await call("Uq", "inviteAccept", { code: "owner-code", lineName: "新任" })).ok);
  assert.ok((await call("Uq", "adminData")).admin.owner);
});

test("報名規則與統計", async () => {
  const { call, event, today, env } = await setup();
  const eventId = await event(1);
  assert.match((await call("Ua", "rsvp", { eventId, going: true, adults: 1, children: 2, vegetarian: 1 })).message, /4 位/);
  assert.equal((await call("Ua", "rsvp", { eventId, going: true, vegetarian: 2 })).code, "INPUT");
  assert.equal((await call("Ua", "rsvp", { eventId, going: true, adults: 1.5 })).code, "INPUT");
  assert.equal((await call("Ub", "rsvp", { eventId, going: true })).code, "UNBOUND");
  await call("Uc", "rsvp", { eventId, going: false });
  assert.deepEqual((await call("Uo", "eventDetail", { eventId })).totals, { members: 1, adults: 1, children: 2, vegetarian: 1, declined: 1, total: 4 });
  await call("Uo", "setEvent", { eventId, field: "reg_status", value: "closed" });
  assert.equal((await call("Ua", "rsvp", { eventId, going: false })).code, "CLOSED");
  assert.equal((await call("Uo", "deleteEvent", { eventId })).code, "INPUT");
  assert.ok((await call("Uo", "deleteEvent", { eventId: await event(2) })).ok);
  const counts = () => env.DB.prepare("SELECT (SELECT COUNT(*) FROM registrations WHERE event_id = ?1) + (SELECT COUNT(*) FROM attendance WHERE event_id = ?1) + (SELECT COUNT(*) FROM events WHERE event_id = ?1) n").bind(eventId).first("n");
  assert.ok(await counts() > 1);
  await env.DB.prepare("INSERT INTO attendance (event_id, member_id, checkin_at, source) VALUES (?, 'C', '2026-01-01T10:00:00', 'QR')").bind(eventId).run();
  assert.equal((await call("Ue", "deleteEvent", { eventId, withRecords: true })).code, "DENIED");
  assert.ok((await call("Uo", "deleteEvent", { eventId, withRecords: true })).ok);
  assert.equal(await counts(), 0);
  assert.equal((await call("Uo", "saveEvent", { title: "x", start_at: `${today()}T10:00`, link_url: "javascript:alert(1)" })).code, "INPUT");
});

test("簽到：限當天、不重複、可撤銷、補登限活動管理", async () => {
  const { call, event, env, at, today } = await setup();
  const eventId = await event(0);
  const token = await checkinToken(env, eventId);
  assert.equal((await call("Ua", "checkin", { token: `${eventId}.x` })).code, "QR");
  assert.equal((await call("Ua", "checkin", { token: await checkinToken(env, await event(1)) })).code, "CLOSED");
  const both = await Promise.all([call("Ua", "checkin", { token }), call("Ua", "checkin", { token })]);
  assert.deepEqual(both.map(row => row.already).sort(), [false, true]);
  const view = await call("Us", "display", { eventId });
  assert.equal(view.attended, 1);
  assert.ok(view.url.endsWith(token));
  assert.ok((await call("Us", "undoCheckin", { eventId, memberId: "A" })).ok);
  assert.equal((await call("Ua", "checkin", { token })).already, false);
  at(`${today(1)}T13:00`);
  assert.equal((await call("Us", "manualCheckin", { eventId, memberId: "B" })).code, "LOGIN"); // 登入 12 小時後失效
});

test("過去活動補登與報表", async () => {
  const { call, event } = await setup();
  const eventId = await event(-3);
  assert.equal((await call("Us", "manualCheckin", { eventId, memberId: "B" })).code, "DENIED");
  assert.ok((await call("Ue", "manualCheckin", { eventId, memberId: "B" })).ok);
  await call("Ue", "rsvpFor", { eventId, memberId: "A", going: true });
  const report = await call("Um", "report", {});
  assert.deepEqual(Object.fromEntries(report.members.map(row => [row.member_id, row.marks[0].state])), { A: 1, B: 2, C: 0 });
});

test("邀請與申請綁定", async () => {
  const { call } = await setup();
  const make = async () => codeOf((await call("Um", "inviteMember", { memberId: "B" })).url);
  const [old, code] = [await make(), await make()];
  assert.equal((await call("Ub", "inviteAccept", { code: old })).code, "INVITE");
  assert.equal((await call("Ua", "inviteAccept", { code })).code, "INPUT"); // 已綁其他會員，邀請碼仍可用
  assert.ok((await call("Ub", "inviteAccept", { code })).ok);
  assert.equal((await call("Ub", "home")).member.member_id, "B");
  await call("Uo", "unbind", { memberId: "B" });
  await call("Ub", "apply", { name: "B君", phone: "0912345678", lineName: "小B" });
  assert.equal((await call("Ub", "home")).pending, true);
  const [application] = (await call("Um", "adminData")).applications;
  assert.equal((await call("Um", "resolveApplication", { applicationId: application.application_id, memberId: "A" })).code, "INPUT");
  assert.ok((await call("Um", "resolveApplication", { applicationId: application.application_id, memberId: "B" })).ok);
});

test("名冊匯入：不刪人、不掉綁定；批次停用", async () => {
  const { call, rows } = await setup();
  const people = Array.from({ length: 200 }, (_, i) => ({ name: `人${i}`, phone: "912345678" }));
  assert.match((await call("Um", "importRoster", { rows: [{ name: "A君", phone: "0922222222", birthday: "11.1" }, ...people] })).message, /新增 200 位，更新 1 位/);
  assert.equal((await call("Um", "importRoster", { rows: [people[0], people[0]] })).code, "INPUT");
  const [a] = await rows("SELECT * FROM members WHERE member_id = 'A'");
  assert.deepEqual([a.phone, a.birthday, a.line_user_id, a.english], ["0922222222", "11/1", "Ua", "Ann"]);
  assert.match((await call("Um", "setActive", { memberIds: ["A", "B"], active: false })).message, /2 位/);
  assert.equal((await call("Ua", "home")).member, null);
});

test("會員首頁：人數、名單開關、壽星、上一場", async () => {
  const { call, event, env, today: day } = await setup();
  const month = Number(day().slice(5, 7));
  await env.DB.batch([["A", `${month}/2`, 1], ["B", `${month}/9`, 0], ["C", `${month}/1`, 1]].map(row => env.DB.prepare("UPDATE members SET birthday = ?2, greet = ?3 WHERE member_id = ?1").bind(...row)));
  const past = await event(-3);
  await call("Ue", "manualCheckin", { eventId: past, memberId: "B" });
  const eventId = await event(1);
  await call("Ue", "rsvpFor", { eventId, memberId: "B", going: true });
  await call("Ue", "rsvpFor", { eventId, memberId: "C", going: true });
  const read = async () => { const home = await call("Ua", "home"); return [home.upcoming[0].crowd, home.community]; };
  const [crowd, community] = await read();
  assert.deepEqual(crowd, { going: 2, total: 2, people: [] });
  assert.deepEqual(community.birthdays, [{ name: "C君", day: 1 }, { name: "Ann", day: 2 }]); // B 不公開生日
  assert.equal(community.last.attended, 1);
  assert.equal((await call("Ue", "saveSettings", { show_names: "on" })).code, "DENIED");
  await call("Uo", "saveSettings", { show_names: "on" });
  assert.deepEqual((await read())[0].people.map(row => [row.name, row.me]), [["B君", false], ["C君", false]]); // 只有會參加的人
  await call("Ue", "rsvpFor", { eventId, memberId: "B", going: false });
  assert.deepEqual((await read())[0], { going: 1, total: 1, people: [{ name: "C君", more: 0, me: false }] });
});

test("批次邀請：沿用有效連結、跳過已綁定與停用", async () => {
  const { call } = await setup();
  assert.equal((await call("Ue", "inviteBatch", { memberIds: ["B"] })).code, "DENIED");
  const first = await call("Um", "inviteBatch", { memberIds: ["A", "B", "C", "沒有這位"] });
  assert.deepEqual([first.fresh, first.invites.map(row => row.member_id)], [1, ["B"]]); // A、C 已綁定
  const again = await call("Um", "inviteBatch", { memberIds: ["B"] });
  assert.deepEqual([again.fresh, again.invites[0].url], [0, first.invites[0].url]);
  assert.ok((await call("Ub", "inviteAccept", { code: codeOf(first.invites[0].url) })).ok);
  assert.equal((await call("Um", "inviteBatch", { memberIds: ["B"] })).invites.length, 0);
  await call("Uo", "unbind", { memberId: "B" });
  await call("Um", "setActive", { memberIds: ["B"], active: false });
  assert.equal((await call("Um", "inviteBatch", { memberIds: ["B"] })).fresh, 0);
});

test("攜伴姓名：有攜伴才保留", async () => {
  const { call, event, rows } = await setup();
  const eventId = await event(1);
  await call("Ua", "rsvp", { eventId, going: true, adults: 1, guests: " 林小姐 " });
  assert.equal((await call("Uo", "eventDetail", { eventId })).replies[0].guests, "林小姐");
  await call("Ua", "rsvp", { eventId, going: true, guests: "林小姐" });
  assert.equal((await rows("SELECT guests FROM registrations"))[0].guests, "");
});

test("出席報表依年度切開；稱呼一律獅友", async () => {
  const { call, env, at, event } = await setup();
  const { termOf } = await import("../src/util.js");
  const { report } = await import("../src/admin.js");
  const term = termOf();
  assert.equal((await call("Ua", "home")).member.honor, "Ann 獅友");
  const eventId = await event(0);
  await call("Ue", "manualCheckin", { eventId, memberId: "A" });
  at(`${term + 1}-07-01T10:00`);
  const old = await report(env, { term });
  assert.deepEqual(old.members.map(row => [row.member_id, row.marks[0].state]), [["A", 2], ["B", 0], ["C", 0]]);
  assert.equal((await report(env, { term: term + 1 })).events.length, 0);
});

test("移除會員：沒紀錄的刪除，有紀錄的改列離會", async () => {
  const { call, event, rows } = await setup();
  const eventId = await event(1);
  await call("Ua", "rsvp", { eventId, going: true });
  const { url } = await call("Um", "inviteMember", { memberId: "B" });
  assert.match((await call("Um", "removeMember", { memberIds: ["A", "B"] })).message, /刪除 1 位；1 位有活動紀錄，改列離會/);
  assert.deepEqual(await rows("SELECT member_id, active FROM members ORDER BY member_id"), [{ member_id: "A", active: 0 }, { member_id: "C", active: 1 }]);
  assert.equal((await call("Ux", "invitePeek", { code: new URL(url).searchParams.get("i") })).code, "INVITE");
  assert.equal((await call("Um", "removeMember", { memberIds: ["沒有"] })).code, "INPUT");
  assert.match((await call("Um", "removeMember", { memberIds: ["A"] })).message, /資料會保留/);
  assert.equal((await call("Ua", "home")).member, null);
  // 重新匯入正確名冊：離會的恢復，綁定還在
  assert.match((await call("Um", "importRoster", { rows: [{ name: "A君" }, { name: "B君" }] })).message, /新增 1 位，更新 1 位（含恢復會員 1 位）/);
  assert.equal((await call("Ua", "home")).member.name, "A君");
});

test("登記項目：依人數填寫、統計、改人數與改選項都不出錯", async () => {
  const { call, event, rows } = await setup();
  const ask = (name, options, each) => ({ name, options, each });
  for (const bad of [[ask("", ["a", "b"])], [ask("餐點", ["牛"])], Array(9).fill(ask("x", []))]) assert.equal((await call("Uo", "saveEvent", { title: "x", start_at: "2099-01-01T18:00", questions: bad })).code, "INPUT");
  assert.equal((await rows("SELECT * FROM events")).length, 0); // 項目有誤時不會留下半套活動
  const eventId = await event(1, { questions: [ask("餐點", ["牛", "魚"], true), ask("備註", [], false)] });
  const mine = async () => (await call("Ua", "home")).upcoming[0];
  const [meal, memo] = (await mine()).questions.map(row => row.id);
  assert.equal((await call("Ua", "rsvp", { eventId, going: true, answers: { [meal]: ["羊"] } })).code, "INPUT");
  await call("Ua", "rsvp", { eventId, going: true, adults: 2, answers: { [meal]: ["牛", "魚"], [memo]: ["不吃辣", "多的"] } });
  assert.deepEqual((await mine()).reply.answers, { [meal]: ["牛", "魚", ""], [memo]: ["不吃辣"] });
  assert.deepEqual((await mine()).reply.missing, ["餐點"]);
  await call("Us", "rsvpFor", { eventId, memberId: "C", going: true, answers: { [meal]: ["牛"] } });
  const detail = await call("Ue", "eventDetail", { eventId });
  assert.deepEqual(detail.tally.map(row => [row.name, row.free, row.blank, row.groups.map(group => [group.value, group.count, group.names])]), [["餐點", false, 1, [["牛", 2, ["Ann", "C君"]], ["魚", 1, ["Ann"]]]], ["備註", true, 1, [["不吃辣", 1, ["Ann"]]]]]);
  await call("Ua", "rsvp", { eventId, going: true, adults: 1 }); // 在 LINE 改人數不帶答案
  assert.deepEqual((await mine()).reply.answers[meal], ["牛", "魚"]);
  const saved = (await call("Uo", "adminData")).events[0];
  await call("Uo", "saveEvent", { ...saved, eventId, questions: [{ id: meal, name: "主菜", options: ["牛", "雞"], each: false }] });
  assert.deepEqual((await mine()).reply.answers, { [meal]: ["牛"] });
  await call("Ua", "rsvp", { eventId, going: false });
  assert.deepEqual(await rows("SELECT member_id FROM answers"), [{ member_id: "C" }]);
});

test("活動改期時，自動算的回覆截止會跟著改；已過的截止時間會被擋下", async () => {
  const { call, env } = await setup();
  const base = { title: "測試", location: "餐廳" };
  const { eventId } = await call("Uo", "saveEvent", { ...base, start_at: "2020-01-05T18:00" });
  const read = () => env.DB.prepare("SELECT reg_deadline FROM events WHERE event_id = ?").bind(eventId).first("reg_deadline");
  assert.equal(await read(), "2020-01-05T16:30");
  await call("Uo", "saveEvent", { ...base, eventId, start_at: "2090-01-05T18:00", reg_deadline: "2020-01-05T16:30" });
  assert.equal(await read(), "2090-01-05T16:30");
  assert.match((await call("Uo", "saveEvent", { ...base, eventId, start_at: "2090-01-05T18:00", reg_deadline: "2020-01-05T12:00" })).error, /已經過了/);
  await call("Uo", "saveEvent", { ...base, eventId, start_at: "2090-01-06T18:00", reg_deadline: "2090-01-04T12:00" });
  assert.equal(await read(), "2090-01-04T12:00");
});
