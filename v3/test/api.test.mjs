import test from "node:test";
import assert from "node:assert/strict";
import { createBackend } from "../dev/gas-mock.mjs";

const day = offset => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date(Date.now() + offset * 86400000));
const year = Number(day(0).slice(0, 4)) - (Number(day(0).slice(5, 7)) < 7 ? 1 : 0);

function setup() {
  const api = createBackend();
  const owner = api.login("Uowner", "擁有者");
  assert.equal(api.call("redeemInvite", { session: owner, code: api.ownerInvite() }).ok, true);
  const admin = (action, data) => api.call(action, { session: owner, ...data });
  const ok = (action, data) => { const result = admin(action, data); assert.equal(result.ok, true, `${action}: ${result.error}\n${api.logs.at(-1)}`); return result; };
  ok("adminCreateTerm", { startYear: year });
  for (const name of ["王小明", "陳大文", "林美玲"]) ok("adminSaveMember", { chineseName: name });
  const member = name => ok("adminOverview").members.find(item => item.name === name);
  const bind = (sub, name) => {
    const session = api.login(sub, `${name}的LINE`);
    assert.equal(api.call("requestBinding", { session, claimedName: name }).ok, true);
    const request = ok("adminOverview").bindings.find(item => item.claimed_name === name);
    ok("adminResolveBinding", { requestId: request.request_id, memberId: request.suggested });
    return session;
  };
  const event = (name = "例會", mode = "onsite", date = day(0)) => {
    ok("adminSaveEvent", { name, eventDate: date, checkinMode: mode });
    return ok("adminOverview").events.find(item => item.name === name);
  };
  const invite = (role, sub) => {
    const session = api.login(sub, role);
    assert.equal(api.call("redeemInvite", { session, code: ok("adminCreateInvite", { role }).code }).ok, true);
    return session;
  };
  const board = () => {
    const { code } = ok("adminCreateDevice", { name: "看板", days: "1" });
    return api.call("pairDevice", { code }).deviceToken;
  };
  return { api, owner, admin, ok, member, bind, event, invite, board };
}

test("完整流程：配對看板、掃碼、簽到、看板更新", () => {
  const { api, ok, bind, event, board } = setup();
  const session = bind("U1", "王小明");
  ok("adminSetEventStatus", { eventId: event().event_id, status: "open" });
  const deviceToken = board();
  const code = api.call("board", { deviceToken }).qr[0].code;
  const { ticket } = api.call("home", { session, code }).event;
  assert.ok(ticket);
  assert.equal(api.call("checkIn", { session, ticket, guests: ["李來賓", ""], note: "素食" }).ok, true);
  const view = api.call("board", { deviceToken });
  assert.equal(view.attendees[0].name, "王小明");
  assert.equal(view.guests.length, 2);
  assert.equal(JSON.stringify(view).includes("素食"), false, "備註不可出現在看板");
  assert.equal(api.call("checkIn", { session, ticket }).already, true);
  assert.equal(api.sheets.Attendance.data.length, 2, "重送不可重複寫入");
});

test("不在現場、過期 QR、他人的票都不能簽到", () => {
  const { api, ok, bind, event, board } = setup();
  const one = bind("U1", "王小明");
  const two = bind("U2", "陳大文");
  ok("adminSetEventStatus", { eventId: event().event_id, status: "open" });
  assert.equal(api.call("home", { session: one }).event.ticket, "");
  assert.equal(api.call("home", { session: one, code: "guess" }).event.ticket, "");
  assert.equal(api.call("checkIn", { session: one }).code, "TICKET");
  assert.equal(api.call("checkIn", { session: one, ticket: one }).code, "TICKET", "工作階段不能當票用");
  const code = api.call("board", { deviceToken: board() }).qr[0].code;
  const { ticket } = api.call("home", { session: one, code }).event;
  assert.equal(api.call("checkIn", { session: two, ticket }).code, "TICKET");
  api.clock.offset = 5 * 60000;
  assert.equal(api.call("home", { session: two, code }).event.ticket, "");
  api.clock.offset = 11 * 60000;
  assert.equal(api.call("checkIn", { session: one, ticket }).code, "TICKET");
});

test("前一場活動的票不能用在下一場", () => {
  const { api, ok, bind, event } = setup();
  const session = bind("U1", "王小明");
  const first = event("A", "open"), second = event("B", "open");
  ok("adminSetEventStatus", { eventId: first.event_id, status: "open" });
  const { ticket } = api.call("home", { session }).event;
  ok("adminSetEventStatus", { eventId: first.event_id, status: "closed" });
  ok("adminSetEventStatus", { eventId: second.event_id, status: "open" });
  assert.equal(api.call("checkIn", { session, ticket }).code, "TICKET");
});

test("偽造與竄改的登入憑證被拒絕", () => {
  const { api, owner } = setup();
  const valid = api.idToken("Uowner", "x");
  const before = api.line.calls;
  for (const idToken of ["", "junk", api.idToken("Uowner", "x", { aud: "999" }), api.idToken("Uowner", "x", { exp: 1 })]) {
    assert.equal(api.call("login", { idToken }).code, "AUTH");
  }
  assert.equal(api.line.calls, before, "明顯無效的憑證不應消耗外部連線額度");
  assert.equal(api.call("login", { idToken: valid.replace("valid", "forged") }).code, "AUTH");
  assert.equal(api.call("login", { idToken: api.idToken("Uowner", "x", { iss: "https://evil.example" }) }).code, "AUTH");
  const [, signature] = owner.split(".");
  const body = Buffer.from(JSON.stringify({ sub: "Uowner", name: "x", exp: Date.now() * 2 })).toString("base64url");
  assert.equal(api.call("adminOverview", { session: `${body}.${signature}` }).code, "AUTH");
  api.clock.offset = 5 * 3600000;
  assert.equal(api.call("adminOverview", { session: owner }).code, "AUTH");
});

test("每個管理操作都擋下一般會員，並依角色分級", () => {
  const { api, ok, bind, invite } = setup();
  const source = api.sandbox.route_.toString();
  const actions = [...source.matchAll(/(admin\w+): \["(\w+)"/g)].map(match => [match[1], match[2]]);
  assert.ok(actions.length > 20);
  const level = { staff: 1, admin: 2, owner: 3 };
  const sessions = [[0, bind("U1", "王小明")], [1, invite("staff", "Us")], [2, invite("admin", "Ua")]];
  for (const [action, required] of actions) {
    assert.equal(api.call(action, {}).code, "AUTH", action);
    for (const [rank, session] of sessions) {
      if (rank < level[required]) assert.equal(api.call(action, { session }).code, "FORBIDDEN", `${action} / ${rank}`);
    }
  }
  const staffView = api.call("adminOverview", { session: sessions[1][1] });
  assert.equal(staffView.members, undefined);
  assert.equal(staffView.bindings, undefined);
  assert.equal(JSON.stringify(ok("adminOverview")).includes("U1"), false, "LINE userId 不可送到瀏覽器");
});

test("撤銷管理員與看板立即生效，且不能移除最後一位擁有者", () => {
  const { api, ok, admin, invite, board } = setup();
  const session = invite("admin", "Ua");
  const admins = ok("adminOverview").admins;
  ok("adminUpdateAdmin", { adminId: admins.find(item => item.role === "admin").admin_id, role: "admin", status: "revoked" });
  assert.equal(api.call("adminOverview", { session }).code, "FORBIDDEN");
  const me = admins.find(item => item.role === "owner").admin_id;
  assert.equal(admin("adminUpdateAdmin", { adminId: me, role: "staff", status: "active" }).code, "CONFLICT");
  const deviceToken = board();
  assert.equal(api.call("adminOverview", { session: deviceToken }).code, "AUTH");
  ok("adminRevokeDevice", { deviceId: ok("adminOverview").devices[0].device_id });
  assert.equal(api.call("board", { deviceToken }).code, "DEVICE");
  assert.equal(JSON.stringify(api.sheets.Devices.data).includes(deviceToken), false, "試算表只能存憑證雜湊");
});

test("邀請碼與配對碼限用一次、會過期、不能混用", () => {
  const { api, ok } = setup();
  const { code } = ok("adminCreateInvite", { role: "staff" });
  assert.equal(api.call("pairDevice", { code }).ok, false);
  assert.equal(api.call("redeemInvite", { session: api.login("Ux", "x"), code }).ok, true);
  assert.equal(api.call("redeemInvite", { session: api.login("Uy", "y"), code }).ok, false);
  const pair = ok("adminCreateDevice", { name: "看板", days: "1" }).code;
  api.clock.offset = 11 * 60000;
  assert.equal(api.call("pairDevice", { code: pair }).ok, false);
});

test("改 LINE 名稱冒充會員不會自動綁定，也不能頂替既有綁定", () => {
  const { api, ok, admin, bind, member } = setup();
  bind("U1", "王小明");
  const fake = api.login("Ufake", "王小明的LINE");
  api.call("requestBinding", { session: fake, claimedName: "王小明" });
  assert.equal(api.call("home", { session: fake }).member, null);
  const request = ok("adminOverview").bindings[0];
  assert.equal(request.suggested, "");
  assert.equal(admin("adminResolveBinding", { requestId: request.request_id, memberId: member("王小明").member_id }).code, "CONFLICT");
  ok("adminResolveBinding", { requestId: request.request_id });
  assert.equal(ok("adminOverview").bindings.length, 0);
});

test("惡意輸入：公式、反向字元、超長、原型鏈、內部錯誤", () => {
  const { api, ok, member } = setup();
  const event = ok("adminSaveEvent", { name: "=IMPORTXML(1)", eventDate: day(0), checkinMode: "open" }) && ok("adminOverview").events[0];
  assert.equal(event.name, "=IMPORTXML(1)");
  ok("adminSetEventStatus", { eventId: event.event_id, status: "open" });
  ok("adminCheckIn", { memberId: member("王小明").member_id, guests: ["+1\u202e+1", "1/2"], note: "=1+1" });
  assert.deepEqual(ok("adminLive").guests.map(guest => guest.name), ["+1+1", "1/2"]);
  assert.equal(JSON.stringify(api.sheets).includes("#FORMULA_EXECUTED"), false);
  const session = api.login("U9", "x");
  assert.equal(api.call("requestBinding", { session, claimedName: "x".repeat(41) }).code, "INPUT");
  assert.equal(api.call("requestBinding", { session, claimedName: { a: 1 } }).code, "INPUT");
  for (const action of ["constructor", "__proto__", "toString", ""]) assert.equal(api.call(action, { session }).code, "INPUT");
  for (const body of ["", "null", "[]", "{", "x".repeat(60001)]) assert.equal(api.raw(body).code, "INPUT");
  delete api.sheets.Members;
  const broken = api.call("home", { session });
  assert.equal(broken.code, "SERVER");
  assert.equal(broken.error.includes("Members"), false, "內部細節不可外洩");
});

test("會員不能把其他會員列為來賓", () => {
  const { admin, ok, event, member } = setup();
  ok("adminSetEventStatus", { eventId: event().event_id, status: "open" });
  assert.equal(admin("adminCheckIn", { memberId: member("王小明").member_id, guests: ["陳大文"] }).code, "INPUT");
});

test("撤銷簽到會一併移除其來賓，櫃台來賓不受影響", () => {
  const { ok, event, member } = setup();
  ok("adminSetEventStatus", { eventId: event().event_id, status: "open" });
  const memberId = member("王小明").member_id;
  ok("adminCheckIn", { memberId, guests: ["甲", "乙"] });
  ok("adminAddGuest", { name: "總監", type: "貴賓" });
  ok("adminRemoveGuest", { guestId: ok("adminLive").guests.find(guest => guest.name === "甲").guest_id });
  assert.equal(ok("adminLive").guests.length, 2);
  ok("adminUndoCheckIn", { memberId });
  assert.deepEqual(ok("adminLive").guests.map(guest => guest.name), ["總監"]);
  assert.equal(ok("adminLive").absent.length, 3);
});

test("報名：當天仍可報名（含 V2 存成日期格式的活動），過期不行", () => {
  const { api, ok, bind, event } = setup();
  const session = bind("U1", "王小明");
  const today = event("今天");
  const past = event("昨天", "onsite", day(-1));
  const sheet = api.sheets.Events;
  sheet.data[1][2] = new Date(`${day(0)}T00:00:00+08:00`);
  assert.equal(api.call("home", { session }).upcoming[0].event_date, day(0));
  assert.equal(api.call("register", { session, eventId: today.event_id }).ok, true);
  assert.equal(api.call("home", { session }).upcoming[0].registered, true);
  assert.equal(api.call("cancelRegistration", { session, eventId: today.event_id }).ok, true);
  assert.equal(api.call("register", { session, eventId: past.event_id }).code, "CONFLICT");
  ok("adminSetEventStatus", { eventId: today.event_id, status: "open" });
  ok("adminCheckIn", { memberId: "M0002" });
  ok("adminSetEventStatus", { eventId: today.event_id, status: "closed" });
  assert.equal(api.call("home", { session }).upcoming.length, 0, "已結束的活動不再收報名");
});

test("出席率不計入未來活動、取消的活動與入會前的活動", () => {
  const { ok, event, member } = setup();
  const held = event("已舉辦");
  event("未來", "onsite", day(3));
  event("取消", "onsite", day(-1));
  ok("adminSaveMember", { chineseName: "新會員", joinDate: day(1) });
  ok("adminSetEventStatus", { eventId: held.event_id, status: "open" });
  ok("adminCheckIn", { memberId: member("王小明").member_id });
  ok("adminSetEventStatus", { eventId: held.event_id, status: "closed" });
  const report = ok("adminReport");
  assert.deepEqual(report.events.map(item => item.name), ["已舉辦"]);
  assert.equal(report.members.find(item => item.name === "陳大文").eligible.length, 1);
  assert.equal(report.members.find(item => item.name === "新會員").eligible.length, 0);
});

test("匯入、職位、年度複製與出席明細同步", () => {
  const { api, ok, event, member } = setup();
  const termId = ok("adminOverview").currentTermId;
  ok("adminImportMembers", { termId, text: "姓名,職位\n王小明,會長\n張三,Sam,秘書\n李四" });
  assert.equal(member("張三 Sam").member_id, "M0004");
  assert.equal(member("李四").member_id, "M0005");
  const next = ok("adminCreateTerm", { startYear: year + 1, copyFrom: termId }).termId;
  assert.equal(ok("adminOverview").roles.filter(role => role.term_id === next).length, 3);
  assert.match(ok("adminSaveRoles", { termId, roles: [{ memberId: "M0001", position: "前會長", sortOrder: 1 }] }).message, /1 筆/);
  const { event_id: eventId } = event();
  ok("adminSetEventStatus", { eventId, status: "open" });
  ok("adminCheckIn", { memberId: "M0001", guests: ["甲"] });
  ok("adminSetEventStatus", { eventId, status: "closed" });
  ok("adminSyncRecords");
  assert.equal(api.sheets.AttendanceRecords.data.length, 2);
  assert.ok(ok("adminAuditLog").logs.length > 5);
});

test("過量請求會被限制", () => {
  const { api } = setup();
  const session = api.login("Uflood", "x");
  const codes = Array.from({ length: 200 }, () => api.call("home", { session }).code);
  assert.ok(codes.includes("RATE"));
});
