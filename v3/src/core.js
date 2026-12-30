/** 報名、簽到、統計的共用規則；網頁和 LINE Bot 都走這裡。 */
import { all, fail, first, now, run, taipei, text, today } from "./util.js";
import { saveAnswers } from "./form.js";

export const regOpen = event => event.status === "active" && event.reg_status === "open" && taipei() < event.reg_deadline;
export const checkinOpen = event => event.status === "active" && event.checkin_status === "open" && event.start_at.slice(0, 10) === today();

export function eventView(event) {
  const day = event.start_at.slice(0, 10);
  const { created_at: _created, ...view } = event;
  return { ...view, reg_open: regOpen(event), checkin_open: checkinOpen(event), today: day === today(), past: day < today() };
}

export const memberView = row => ({ member_id: row.member_id, name: row.name, english: row.english });

export function party(row) {
  return { going: Boolean(row.going), adults: row.adults, children: row.children, vegetarian: row.vegetarian, guests: row.guests || "", total: row.going ? 1 + row.adults + row.children : 0 };
}
export const partyText = value => `共 ${value.total} 位${value.vegetarian ? `，其中 ${value.vegetarian} 位吃素` : ""}`;

export const requireEvent = async (env, eventId) => (await first(env, "SELECT * FROM events WHERE event_id = ?", text(eventId, 60, "活動"))) || fail("INPUT", "找不到活動");
export const requireMemberRow = async (env, memberId) => (await first(env, "SELECT * FROM members WHERE member_id = ?", text(memberId, 60, "會員"))) || fail("INPUT", "找不到會員");
export const upcoming = (env, limit = 10) => all(env, "SELECT * FROM events WHERE status = 'active' AND start_at >= ? ORDER BY start_at LIMIT ?", today(), limit);
export const replyOf = async (env, eventId, memberId) => { const row = await first(env, "SELECT * FROM registrations WHERE event_id = ? AND member_id = ?", eventId, memberId); return row && party(row); };

const EMPTY = { members: 0, adults: 0, children: 0, vegetarian: 0, total: 0, declined: 0 };
/** 訂餐人數；已停用的會員不列入。 */
export async function totals(env, eventId) {
  const rows = await all(env, `SELECT r.event_id, SUM(r.going) members, SUM(r.adults) adults, SUM(r.children) children, SUM(r.vegetarian) vegetarian, SUM(1 - r.going) declined
    FROM registrations r JOIN members m USING (member_id) WHERE m.active = 1 AND (?1 = '' OR r.event_id = ?1) GROUP BY r.event_id`, eventId || "");
  const map = Object.fromEntries(rows.map(({ event_id: key, ...sum }) => [key, { ...sum, total: sum.members + sum.adults + sum.children }]));
  return eventId ? map[eventId] || EMPTY : new Proxy(map, { get: (target, key) => target[key] || EMPTY });
}

export async function saveReply(env, event, member, input, recordedBy) {
  const count = (value, label, max) => {
    const number = Number(value || 0);
    if (!Number.isInteger(number) || number < 0 || number > max) fail("INPUT", `${label}人數不正確`);
    return number;
  };
  const going = input.going === true;
  const adults = going ? count(input.adults, "攜伴", 20) : 0;
  const children = going ? count(input.children, "小孩", 20) : 0;
  const vegetarian = going ? count(input.vegetarian, "素食", 1 + adults + children) : 0;
  const guests = adults + children ? text(input.guests, 200, "") : "";
  await run(env, `INSERT INTO registrations (event_id, member_id, going, adults, children, vegetarian, guests, recorded_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (event_id, member_id) DO UPDATE SET going = excluded.going, adults = excluded.adults, children = excluded.children, vegetarian = excluded.vegetarian, guests = excluded.guests, recorded_by = excluded.recorded_by, updated_at = excluded.updated_at`,
  event.event_id, member.member_id, going ? 1 : 0, adults, children, vegetarian, guests, recordedBy, now());
  const value = party({ going, adults, children, vegetarian, guests });
  await saveAnswers(env, event.event_id, member.member_id, value.total, input.answers);
  return value;
}

export async function memberReply(env, event, member, input) {
  if (!regOpen(event)) fail("CLOSED", "報名已截止，如需異動請聯絡管理者");
  return saveReply(env, event, member, input, "本人");
}

export async function recordAttendance(env, event, member, source, recordedBy, at = now()) {
  const added = await run(env, "INSERT INTO attendance (event_id, member_id, checkin_at, source, recorded_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", event.event_id, member.member_id, at, source, recordedBy);
  const row = await first(env, "SELECT checkin_at FROM attendance WHERE event_id = ? AND member_id = ?", event.event_id, member.member_id);
  return { already: !added, checkin_at: row.checkin_at };
}

export async function bindMember(env, member, userId, lineName) {
  if (!member.active) fail("INPUT", "這位會員目前未列為參加");
  const other = await first(env, "SELECT * FROM members WHERE line_user_id = ?", userId);
  if (other && other.member_id !== member.member_id) {
    if (other.active) fail("INPUT", "這個 LINE 已綁定其他會員");
    await run(env, "UPDATE members SET line_user_id = NULL, line_name = '' WHERE member_id = ?", other.member_id);
  }
  const changed = await run(env, "UPDATE members SET line_user_id = ?1, line_name = ?2, updated_at = ?3 WHERE member_id = ?4 AND (line_user_id IS NULL OR line_user_id = ?1)", userId, lineName, now(), member.member_id);
  if (!changed) fail("INPUT", "這位會員已綁定其他 LINE，請先解除");
}

export async function resolveApplication(env, admin, applicationId, memberId) {
  const application = await first(env, "SELECT * FROM applications WHERE application_id = ? AND status = 'pending'", text(applicationId, 60, "申請"));
  if (!application) fail("INPUT", "這筆申請已處理");
  if (memberId) await bindMember(env, await requireMemberRow(env, memberId), application.line_user_id, application.line_name);
  // 名冊沒有手機時，補上申請時填的號碼
  if (memberId) await run(env, "UPDATE members SET phone = ? WHERE member_id = ? AND phone = ''", application.phone, memberId);
  await run(env, "UPDATE applications SET status = ?, resolved_by = ? WHERE application_id = ?", memberId ? "approved" : "rejected", admin.name, applicationId);
  return application;
}

/** 可直接核准的對象：姓名、手機兩項都與名冊相符。 */
export const exactMatch = (env, application) => first(env, "SELECT * FROM members WHERE active = 1 AND line_user_id IS NULL AND name = ? AND phone = ? AND phone <> ''", application.name, application.phone);
