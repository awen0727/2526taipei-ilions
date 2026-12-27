import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mf, setup } from "./helper.mjs";
after(() => mf.dispose());

const old = {
  Terms: [{ term_id: "T25", name: "2025-2026", start_date: "2025-07-01", end_date: "2026-06-30" }],
  Members: [
    { member_id: "P1", name: "一 One", chinese_name: "一", english_name: "One", status: "active", line_user_id: "Ux", line_display_name: "小一" },
    { member_id: "P2", name: "二", status: "active", line_user_id: "Uy" }, { member_id: "P3", name: "三", status: "inactive", line_user_id: "Uz" }
  ],
  MemberRoles: [{ term_id: "T25", member_id: "P1", position: "會長" }, { term_id: "T25", member_id: "P2", position: "會員" }, { term_id: "T25", member_id: "P9", position: "秘書" }],
  BindingRequests: [{ line_user_id: "Ux", status: "approved", resolved_by: "admin" }, { line_user_id: "Uy", status: "approved", resolved_by: "line_name_auto_match" }],
  Events: [{ event_id: "E1", term_id: "T25", event_date: "2025-07-18", name: "七月" }, { event_id: "E2", event_date: "46230", name: "序號" }, { event_id: "E3", event_date: "未定", name: "壞日期" }],
  EventRegistrations: [{ event_id: "E1", member_id: "P1", status: "registered", registered_at: "2025-07-01T00:00:00Z" }, { event_id: "E1", member_id: "P2", status: "canceled" }],
  Attendance: [{ event_id: "E1", member_id: "P1", checkin_at: "2025-07-18T10:00:00.000Z", source: "ADMIN", guest_count: "2" }, { event_id: "E1", member_id: "P3", checkin_at: "2025-07-18T10:05:00.000Z", source: "FACE", guest_count: "0" }, { event_id: "E9", member_id: "P1" }],
  Guests: [{ event_id: "E1", host_member_id: "P1", name: "甲" }, { event_id: "E1", host_member_id: "P1", name: "乙" }]
};

test("第二版資料搬移：先預覽、不帶入靠名稱自動核准的綁定、可重複執行", async () => {
  const { call, rows } = await setup();
  const preview = await call("Uo", "importOld", old);
  assert.deepEqual([preview.members, preview.roles, preview.events, preview.registrations, preview.attendance, preview.kept], [3, 1, 2, 2, 2, 2]);
  assert.equal((await rows("SELECT * FROM members WHERE member_id = 'P1'")).length, 0);
  assert.ok((await call("Uo", "importOld", { ...old, confirm: true })).ok);
  assert.equal((await call("Uo", "importOld", { ...old, confirm: true })).added, 0);
  assert.deepEqual((await rows("SELECT * FROM members WHERE member_id LIKE 'P%' ORDER BY member_id")).map(row => [row.name, row.english, row.active, row.line_user_id]), [["一", "One", 1, "Ux"], ["二", "", 1, null], ["三", "", 0, "Uz"]]);
  assert.deepEqual(await rows("SELECT term, position FROM roles WHERE member_id = 'P1'"), [{ term: 2025, position: "會長" }]);
  assert.deepEqual((await rows("SELECT start_at FROM events ORDER BY event_id")).map(row => row.start_at), ["2025-07-18T18:00", "2026-07-27T18:00"]);
  assert.deepEqual(await rows("SELECT checkin_at, source FROM attendance ORDER BY member_id"), [{ checkin_at: "2025-07-18T18:00:00", source: "協助簽到" }, { checkin_at: "2025-07-18T18:05:00", source: "人臉" }]);
  assert.deepEqual(await rows("SELECT going, adults, guests FROM registrations ORDER BY member_id"), [{ going: 1, adults: 2, guests: "甲、乙" }, { going: 0, adults: 0, guests: "" }]);
  assert.equal((await call("Uo", "importOld", { Members: [] })).code, "INPUT");
});
