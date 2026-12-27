import { all, audit, auditStmt, birthday, byPosition, dateOnly, fail, first, fullName, groupOf, id, localTime, now, phone, run, shift, stmt, taipei, termEnd, termOf, text, today, GROUPS } from "./util.js";
import { PERMS, can, checkinToken, liffUrl } from "./auth.js";
import { eventView, memberView, party, partyText, recordAttendance, requireEvent, requireMemberRow, resolveApplication, saveReply, totals } from "./core.js";
import { quota, syncMenus } from "./line.js";

const SETTINGS = ["contact_name", "contact_phone", "welcome", "auto_remind", "birthday_private", "show_names"];

export async function adminData(env, _payload, admin) {
  const full = can(admin, "members");
  const [events, sums, counts, members] = await Promise.all([
    all(env, "SELECT * FROM events ORDER BY start_at"), totals(env),
    all(env, "SELECT event_id, COUNT(*) n FROM attendance GROUP BY event_id"),
    all(env, "SELECT * FROM people")
  ]);
  const attended = Object.fromEntries(counts.map(row => [row.event_id, row.n]));
  const data = {
    admin: { name: admin.name, owner: Boolean(admin.owner), perms: admin.owner ? Object.keys(PERMS) : admin.perms.split(",").filter(Boolean), expires_on: admin.expires_on, notify: admin.notify },
    appUrl: liffUrl(env), permNames: PERMS, groups: GROUPS, term: termOf(),
    events: events.map(event => ({ ...eventView(event), totals: sums[event.event_id], attended: attended[event.event_id] || 0 })),
    members: members.sort(byPosition).map(row => ({ ...memberView(row), active: Boolean(row.active), bound: Boolean(row.line_user_id), ...(full ? { phone: row.phone, birthday: row.birthday, greet: Boolean(row.greet), line_name: row.line_name } : {}) })),
    applications: full ? await all(env, "SELECT application_id, line_name, name, phone, created_at FROM applications WHERE status = 'pending' ORDER BY created_at") : [],
    lineGroups: can(admin, "events") ? await all(env, "SELECT group_id, name, status FROM line_groups ORDER BY name") : []
  };
  if (!admin.owner) return data;
  data.admins = (await all(env, "SELECT * FROM admins ORDER BY owner DESC, name")).map(row => ({
    admin_id: row.admin_id, name: row.name, owner: Boolean(row.owner), perms: row.perms.split(",").filter(Boolean), expires_on: row.expires_on, expired: !row.owner && row.expires_on < today()
  }));
  data.settings = Object.fromEntries((await all(env, "SELECT key, value FROM settings")).filter(row => SETTINGS.includes(row.key)).map(row => [row.key, row.value]));
  return data;
}

export async function eventDetail(env, payload) {
  const event = await requireEvent(env, payload.eventId);
  const [sum, replies, attendance] = await Promise.all([
    totals(env, event.event_id),
    all(env, "SELECT * FROM registrations WHERE event_id = ?", event.event_id),
    all(env, "SELECT * FROM attendance WHERE event_id = ?", event.event_id)
  ]);
  return {
    event: eventView(event), totals: sum,
    replies: replies.map(row => ({ ...party(row), member_id: row.member_id, by: row.recorded_by, at: row.updated_at })),
    attendance: attendance.map(row => ({ member_id: row.member_id, at: row.checkin_at, source: row.source, by: row.recorded_by }))
  };
}

export async function display(env, payload) {
  const event = await requireEvent(env, payload.eventId);
  const [sum, rows, latest, token] = await Promise.all([
    totals(env, event.event_id),
    all(env, `SELECT m.position, COALESCE(r.going, 0) going, a.member_id IS NOT NULL attended FROM people m
      LEFT JOIN registrations r ON r.member_id = m.member_id AND r.event_id = ?1 LEFT JOIN attendance a ON a.member_id = m.member_id AND a.event_id = ?1 WHERE m.active = 1 OR a.member_id IS NOT NULL`, event.event_id),
    all(env, "SELECT m.position, m.name, m.english, a.checkin_at at FROM attendance a JOIN people m USING (member_id) WHERE a.event_id = ? ORDER BY a.checkin_at DESC LIMIT 6", event.event_id),
    checkinToken(env, event.event_id)
  ]);
  const groups = GROUPS.map(name => { const own = rows.filter(row => groupOf(row.position) === name); return { name, going: own.filter(row => row.going).length, attended: own.filter(row => row.attended).length }; });
  return { event: eventView(event), url: liffUrl(env, `?c=${token}`), attended: rows.filter(row => row.attended).length, totals: sum, groups, latest };
}

async function target(env, payload) {
  const [event, member] = await Promise.all([requireEvent(env, payload.eventId), requireMemberRow(env, payload.memberId)]);
  if (event.status !== "active") fail("INPUT", "活動已取消");
  if (!member.active) fail("INPUT", "這位會員目前未列為參加");
  return { event, member };
}

export async function rsvpFor(env, payload, admin) {
  const { event, member } = await target(env, payload);
  const value = await saveReply(env, event, member, payload, admin.name);
  const message = `${fullName(member)}：${value.going ? `報名完成，${partyText(value)}` : "已登記不克出席"}`;
  await audit(env, admin.name, "代為登記", `${event.title} ${message}`);
  return { message };
}

export async function manualCheckin(env, payload, admin) {
  const { event, member } = await target(env, payload);
  const day = event.start_at.slice(0, 10);
  if (today() < day) fail("INPUT", "活動當天才能簽到");
  const backfill = today() > day;
  if (backfill && !can(admin, "events")) fail("DENIED", "事後補登需要活動管理權限");
  const at = backfill ? `${payload.at ? localTime(payload.at, "簽到時間") : event.start_at}:00` : now();
  if (at.slice(0, 10) !== day) fail("INPUT", "補登時間需為活動當天");
  const result = await recordAttendance(env, event, member, backfill ? "補登" : "協助簽到", admin.name, at);
  if (!result.already) await audit(env, admin.name, backfill ? "補登出席" : "協助簽到", `${event.title} ${fullName(member)}`);
  return { message: result.already ? `${fullName(member)} 已簽到過` : `${fullName(member)} 簽到完成` };
}

export async function undoCheckin(env, payload, admin) {
  const [event, member] = await Promise.all([requireEvent(env, payload.eventId), requireMemberRow(env, payload.memberId)]);
  if (event.start_at.slice(0, 10) < today() && !can(admin, "events")) fail("DENIED", "過去活動的紀錄需要活動管理權限");
  if (!await run(env, "DELETE FROM attendance WHERE event_id = ? AND member_id = ?", event.event_id, member.member_id)) fail("INPUT", "找不到簽到紀錄");
  await audit(env, admin.name, "撤銷簽到", `${event.title} ${fullName(member)}`);
  return { message: "已撤銷簽到" };
}

export async function saveEvent(env, payload, admin) {
  const startAt = localTime(payload.start_at, "活動時間");
  const link = text(payload.link_url, 500);
  if (link && !/^https:\/\/\S+$/.test(link)) fail("INPUT", "連結需以 https:// 開頭");
  const values = {
    title: text(payload.title, 60, "活動名稱"), start_at: startAt, location: text(payload.location, 60), address: text(payload.address, 100), note: text(payload.note, 500),
    fee: text(payload.fee, 200), dress: text(payload.dress, 200), parking: text(payload.parking, 200), link_url: link,
    reg_deadline: payload.reg_deadline ? localTime(payload.reg_deadline, "回覆截止時間") : shift(startAt, -90)
  };
  if (values.reg_deadline > startAt) fail("INPUT", "回覆截止時間不能晚於活動時間");
  const keys = Object.keys(values);
  const eventId = payload.eventId || id("EV");
  if (payload.eventId) {
    await requireEvent(env, eventId);
    await run(env, `UPDATE events SET ${keys.map(key => `${key} = ?`).join(", ")} WHERE event_id = ?`, ...Object.values(values), eventId);
  } else await run(env, `INSERT INTO events (${keys.join(", ")}, event_id, created_at) VALUES (${keys.map(() => "?").join(", ")}, ?, ?)`, ...Object.values(values), eventId, now());
  await audit(env, admin.name, payload.eventId ? "修改活動" : "建立活動", values.title);
  return { eventId, message: payload.eventId ? "活動已更新" : "活動已建立" };
}

const SWITCH = { reg_status: ["open", "closed"], checkin_status: ["open", "closed"], status: ["active", "canceled"] };
export async function setEvent(env, payload, admin) {
  const { field, value } = payload;
  if (!Object.hasOwn(SWITCH, field) || !SWITCH[field].includes(value)) fail("INPUT", "設定值不正確");
  const event = await requireEvent(env, payload.eventId);
  await run(env, `UPDATE events SET ${field} = ? WHERE event_id = ?`, value, event.event_id);
  const label = { reg_status: { open: "開放報名", closed: "關閉報名" }, checkin_status: { open: "開放簽到", closed: "關閉簽到" }, status: { active: "恢復活動", canceled: "取消活動" } }[field][value];
  await audit(env, admin.name, label, event.title);
  return { message: `已${label}` };
}

export async function deleteEvent(env, payload, admin) {
  const event = await requireEvent(env, payload.eventId);
  const removed = await run(env, "DELETE FROM events WHERE event_id = ?1 AND NOT EXISTS (SELECT 1 FROM registrations WHERE event_id = ?1) AND NOT EXISTS (SELECT 1 FROM attendance WHERE event_id = ?1)", event.event_id);
  if (!removed) fail("INPUT", "已有報名或簽到紀錄，只能取消活動");
  await audit(env, admin.name, "刪除活動", event.title);
  return { message: "活動已刪除" };
}

export async function saveMember(env, payload, admin) {
  const values = {
    name: text(payload.name, 30, "姓名"), english: text(payload.english, 30),
    phone: phone(payload.phone), birthday: payload.birthday ? birthday(payload.birthday) || fail("INPUT", "生日格式不正確，例如 7/27") : "", greet: payload.greet === false ? 0 : 1, active: payload.active === false ? 0 : 1, updated_at: now()
  };
  const position = text(payload.position, 20) || "會員";
  const memberId = payload.memberId || id("P");
  const keys = Object.keys(values);
  if (payload.memberId) {
    await requireMemberRow(env, payload.memberId);
    await run(env, `UPDATE members SET ${keys.map(key => `${key} = ?`).join(", ")} WHERE member_id = ?`, ...Object.values(values), payload.memberId);
  } else await run(env, `INSERT INTO members (${keys.join(", ")}, member_id) VALUES (${keys.map(() => "?").join(", ")}, ?)`, ...Object.values(values), memberId);
  await env.DB.batch(roleStmts(env, termOf(), [{ member_id: memberId, position }]));
  await audit(env, admin.name, payload.memberId ? "修改會員" : "新增會員", fullName(values));
  return { message: "會員資料已儲存" };
}

export async function setActive(env, payload, admin) {
  const ids = Array.isArray(payload.memberIds) ? payload.memberIds.slice(0, 1000).map(String) : [];
  if (!ids.length) fail("INPUT", "請先勾選會員");
  const value = payload.active ? 1 : 0;
  const count = await run(env, "UPDATE members SET active = ?1, updated_at = ?2 WHERE active <> ?1 AND member_id IN (SELECT value FROM json_each(?3))", value, now(), JSON.stringify(ids));
  await audit(env, admin.name, value ? "批次改為參加" : "批次改為未參加", `${count} 位`);
  return { message: `已更新 ${count} 位` };
}

export async function unbind(env, payload, admin) {
  const member = await requireMemberRow(env, payload.memberId);
  await run(env, "UPDATE members SET line_user_id = NULL, line_name = '', updated_at = ? WHERE member_id = ?", now(), member.member_id);
  await audit(env, admin.name, "解除綁定", `${fullName(member)}`);
  return { message: "已解除 LINE 綁定" };
}

const inviteCode = () => (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "").slice(0, 48);

/** 邀請連結只能用一次；同一位會員重新產生時，舊連結立即失效。 */
export async function inviteMember(env, payload, admin) {
  const member = await requireMemberRow(env, payload.memberId);
  if (member.line_user_id) fail("INPUT", "這位會員已綁定 LINE");
  const code = inviteCode();
  await env.DB.batch([
    stmt(env, "UPDATE invites SET status = 'replaced' WHERE member_id = ? AND status = 'active'", member.member_id),
    stmt(env, "INSERT INTO invites (code, kind, member_id, label, valid_until, created_by) VALUES (?, 'member', ?, ?, ?, ?)", code, member.member_id, fullName(member), taipei(14 * 1440), admin.name),
    auditStmt(env, admin.name, "產生會員邀請", `${fullName(member)}`)
  ]);
  return { url: liffUrl(env, `?i=${code}`) };
}

/** 一次產生多位會員的邀請。還有效的舊邀請沿用同一條連結，已經傳出去的不會失效。 */
export async function inviteBatch(env, payload, admin) {
  const ids = Array.isArray(payload.memberIds) ? payload.memberIds.filter(value => typeof value === "string").slice(0, 500) : [];
  if (!ids.length) fail("INPUT", "請先選擇會員");
  const members = await all(env, "SELECT member_id, name, english FROM members WHERE active = 1 AND line_user_id IS NULL AND member_id IN (SELECT value FROM json_each(?))", JSON.stringify(ids));
  const valid = () => all(env, "SELECT i.member_id, i.code, i.valid_until FROM invites i JOIN json_each(?1) j ON j.value = i.member_id WHERE i.kind = 'member' AND i.status = 'active' AND i.valid_until >= ?2", JSON.stringify(members.map(member => member.member_id)), taipei(1440));
  const kept = new Set((await valid()).map(row => row.member_id));
  const fresh = members.filter(member => !kept.has(member.member_id)).map(member => ({ code: inviteCode(), id: member.member_id, label: fullName(member) }));
  if (fresh.length) {
    const rows = JSON.stringify(fresh);
    await env.DB.batch([
      stmt(env, "UPDATE invites SET status = 'replaced' WHERE status = 'active' AND member_id IN (SELECT value ->> 'id' FROM json_each(?))", rows),
      stmt(env, "INSERT INTO invites (code, kind, member_id, label, valid_until, created_by) SELECT value ->> 'code', 'member', value ->> 'id', value ->> 'label', ?2, ?3 FROM json_each(?1)", rows, taipei(14 * 1440), admin.name),
      auditStmt(env, admin.name, "批次產生會員邀請", `${fresh.length} 位`)
    ]);
  }
  return { invites: (await valid()).map(row => ({ member_id: row.member_id, url: liffUrl(env, `?i=${row.code}`), until: row.valid_until })), fresh: fresh.length };
}

function adminValues(payload) {
  const perms = Object.keys(PERMS).filter(perm => Array.isArray(payload.perms) && payload.perms.includes(perm));
  if (!perms.length) fail("INPUT", "請至少勾選一項權限");
  const expires = dateOnly(payload.expires_on, "任期到期日");
  if (expires < today()) fail("INPUT", "任期到期日不能早於今天");
  return { perms: perms.join(","), expires };
}
const permText = perms => perms.split(",").map(perm => PERMS[perm]).join("、");

export async function inviteAdmin(env, payload, admin) {
  const values = adminValues(payload);
  const old = payload.replaces ? await first(env, "SELECT * FROM admins WHERE admin_id = ? AND owner = 0", payload.replaces) : null;
  if (payload.replaces && !old) fail("INPUT", "找不到要交接的管理者");
  const code = inviteCode();
  await run(env, "INSERT INTO invites (code, kind, perms, expires_on, replaces, label, valid_until, created_by) VALUES (?, 'admin', ?, ?, ?, ?, ?, ?)",
    code, values.perms, values.expires, old?.admin_id || "", permText(values.perms), taipei(3 * 1440), admin.name);
  await audit(env, admin.name, old ? "產生管理者交接邀請" : "產生管理者邀請", `${old ? `接替 ${old.name}，` : ""}${permText(values.perms)}，任期至 ${values.expires}`);
  return { url: liffUrl(env, `?i=${code}`) };
}

export async function saveAdmin(env, payload, admin) {
  const row = await first(env, "SELECT * FROM admins WHERE admin_id = ? AND owner = 0", text(payload.adminId, 60, "管理者"));
  if (!row) fail("INPUT", "找不到管理者");
  const values = adminValues(payload);
  await run(env, "UPDATE admins SET name = ?, perms = ?, expires_on = ? WHERE admin_id = ?", text(payload.name, 30, "姓名"), values.perms, values.expires, row.admin_id);
  await audit(env, admin.name, "變更管理權限", `${row.name}：${permText(values.perms)}，任期至 ${values.expires}`);
  return { message: "權限已更新" };
}

export async function removeAdmin(env, payload, admin) {
  const row = await first(env, "SELECT * FROM admins WHERE admin_id = ? AND owner = 0", text(payload.adminId, 60, "管理者"));
  if (!row) fail("INPUT", "找不到管理者");
  await run(env, "DELETE FROM admins WHERE admin_id = ?", row.admin_id);
  await audit(env, admin.name, "移除管理者", row.name);
  return { message: `已移除 ${row.name}` };
}

export async function setNotify(env, payload, admin) {
  if (!["now", "daily", "off"].includes(payload.notify)) fail("INPUT", "設定值不正確");
  await run(env, "UPDATE admins SET notify = ? WHERE admin_id = ?", payload.notify, admin.admin_id);
  return { message: "通知設定已更新" };
}

export async function resolve(env, payload, admin) {
  const application = await resolveApplication(env, admin, payload.applicationId, payload.memberId);
  await audit(env, admin.name, payload.memberId ? "核准綁定" : "拒絕綁定", application.name);
  return { message: payload.memberId ? "已核准綁定" : "已拒絕申請" };
}

/** 單一獅子會年度的出席；職位以該年度為準。marks：2 已出席、1 報名未到、0 未出席。 */
export async function report(env, payload) {
  const term = payload.term ? Number(payload.term) : termOf();
  if (!Number.isInteger(term) || term < 2000 || term > 2100) fail("INPUT", "年度不正確");
  const [events, terms, members, arrivals, going] = await Promise.all([
    all(env, "SELECT event_id, title, start_at FROM events WHERE status = 'active' AND start_at < ?1 AND substr(start_at, 1, 10) BETWEEN ?2 AND ?3 ORDER BY start_at", today(), `${term}-07-01`, termEnd(term)),
    all(env, "SELECT DISTINCT substr(start_at, 1, 7) month FROM events WHERE status = 'active' AND start_at < ?", today()),
    all(env, "SELECT m.*, COALESCE(r.position, '會員') position FROM members m LEFT JOIN roles r ON r.member_id = m.member_id AND r.term = ?", term),
    all(env, "SELECT event_id, member_id, checkin_at, source FROM attendance"), all(env, "SELECT event_id, member_id FROM registrations WHERE going = 1")
  ]);
  const key = (event, member) => `${event.event_id}|${member.member_id}`;
  const seen = new Map(arrivals.map(row => [key(row, row), row]));
  const booked = new Set(going.map(row => key(row, row)));
  const mark = found => { const hit = seen.get(found); return hit ? { state: 2, at: hit.checkin_at, source: hit.source } : { state: booked.has(found) ? 1 : 0 }; };
  // 已離會但當年度有出席的人仍要列出，歷年數字才不會變動
  const people = members.filter(row => row.active || events.some(event => seen.has(key(event, row)))).sort(byPosition);
  return { term, terms: [...new Set([termOf(), ...terms.map(row => termOf(`${row.month}-01`))])].sort((a, b) => b - a), events, members: people.map(row => ({ ...memberView(row), marks: events.map(event => mark(key(event, row))) })) };
}

/* ---------- 年度職位 ---------- */
/** 沒有職務的會員不留紀錄。整批用一次查詢寫入，不受免費方案查詢次數限制。 */
const roleStmts = (env, term, rows) => [
  stmt(env, "DELETE FROM roles WHERE term = ?1 AND member_id IN (SELECT value ->> 'member_id' FROM json_each(?2))", term, JSON.stringify(rows)),
  stmt(env, "INSERT INTO roles (term, member_id, position) SELECT ?1, value ->> 'member_id', value ->> 'position' FROM json_each(?2) WHERE value ->> 'position' <> '會員'", term, JSON.stringify(rows))
];
const termInput = value => { const term = Number(value); return [termOf() - 1, termOf(), termOf() + 1].includes(term) ? term : fail("INPUT", "只能編排上年度、本年度和下年度"); };

export async function termRoles(env, payload) {
  const term = termInput(payload.term);
  const load = async year => Object.fromEntries((await all(env, "SELECT member_id, position FROM roles WHERE term = ?", year)).map(row => [row.member_id, row.position]));
  const roles = await load(term);
  const blank = !Object.keys(roles).length;
  return { term, blank, roles: blank ? await load(term - 1) : roles }; // 還沒編排過就先帶入前一年度
}

export async function saveRoles(env, payload, admin) {
  const term = termInput(payload.term);
  const known = new Set((await all(env, "SELECT member_id FROM members")).map(row => row.member_id));
  const rows = (Array.isArray(payload.roles) ? payload.roles : []).slice(0, 1000).map(row => ({ member_id: String(row.memberId), position: text(row.position, 20) || "會員" }));
  if (!rows.length || rows.some(row => !known.has(row.member_id))) fail("INPUT", "找不到會員，請重新整理後再試");
  await env.DB.batch([...roleStmts(env, term, rows), auditStmt(env, admin.name, "編排年度職位", `${term}-${term + 1} 年度，${rows.filter(row => row.position !== "會員").length} 位有職務`)]);
  return { message: `${term}-${term + 1} 年度職位已儲存` };
}

const nameKey = value => String(value || "").replace(/\s+/g, "").toLowerCase();
/** 名冊匯入：依姓名更新或新增，不會刪除任何人；職位寫入本年度。 */
export async function importRoster(env, payload, admin) {
  const source = Array.isArray(payload.rows) ? payload.rows : [];
  if (!source.length || source.length > 500) fail("INPUT", "請提供 1 到 500 筆名冊");
  const current = new Map();
  for (const row of await all(env, "SELECT * FROM people")) current.set(nameKey(row.name), current.has(nameKey(row.name)) ? "twice" : row);
  const [rows, roles, seen] = [[], [], new Set()];
  let [added, updated] = [0, 0];
  for (const row of source) {
    const person = { name: text(row.name, 30, "姓名"), english: text(row.english, 30), phone: phone(row.phone), birthday: birthday(row.birthday) };
    const position = text(row.position, 20);
    const key = nameKey(person.name);
    if (seen.has(key)) fail("INPUT", `名冊裡有兩位「${person.name}」，請分開處理`);
    seen.add(key);
    const old = current.get(key);
    if (old === "twice") fail("INPUT", `系統裡有兩位「${person.name}」，請到會員頁個別修改`);
    const changes = Object.fromEntries(Object.entries(person).filter(([field, value]) => value && field !== "name" && value !== old?.[field]));
    const moved = position && position !== (old?.position || "會員");
    if (old && !Object.keys(changes).length && !moved) continue;
    const memberId = old?.member_id || id("P");
    rows.push({ ...person, ...old, ...changes, member_id: memberId });
    if (moved) roles.push({ member_id: memberId, position });
    if (old) updated += 1; else added += 1;
  }
  const fields = ["name", "english", "phone", "birthday"];
  await env.DB.batch([stmt(env, `INSERT INTO members (member_id, ${fields.join(", ")}, updated_at) SELECT value ->> 'member_id', ${fields.map(field => `value ->> '${field}'`).join(", ")}, ?2 FROM json_each(?1) WHERE true
    ON CONFLICT (member_id) DO UPDATE SET ${fields.map(field => `${field} = excluded.${field}`).join(", ")}, updated_at = excluded.updated_at`, JSON.stringify(rows), now()), ...roleStmts(env, termOf(), roles), auditStmt(env, admin.name, "匯入名冊", `新增 ${added}、更新 ${updated}`)]);
  return { message: `名冊匯入完成：新增 ${added} 位，更新 ${updated} 位` };
}

export async function setGroup(env, payload, admin) {
  const group = (await first(env, "SELECT * FROM line_groups WHERE group_id = ?", text(payload.groupId, 80, "群組"))) || fail("INPUT", "找不到群組");
  if (payload.status === "deleted") await run(env, "DELETE FROM line_groups WHERE group_id = ?", group.group_id);
  else if (["enabled", "disabled"].includes(payload.status)) await run(env, "UPDATE line_groups SET status = ?, updated_at = ? WHERE group_id = ?", payload.status, now(), group.group_id);
  else fail("INPUT", "設定值不正確");
  const label = { enabled: "啟用群組", disabled: "停用群組", deleted: "移除群組" }[payload.status];
  await audit(env, admin.name, label, group.name);
  return { message: `已${label}` };
}

export async function saveSettings(env, payload, admin) {
  const values = SETTINGS.filter(key => key in payload).map(key => [key, text(payload[key], key === "welcome" ? 300 : 40)]);
  if (!values.length) fail("INPUT", "沒有要儲存的設定");
  await env.DB.batch([...values.map(([key, value]) => stmt(env, "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", key, value)), auditStmt(env, admin.name, "變更設定")]);
  return { message: "設定已儲存" };
}

export const auditLog = async env => ({ rows: await all(env, "SELECT at, actor, action, detail FROM audit ORDER BY id DESC LIMIT 300") });
export const lineStatus = async env => ({ quota: await quota(env) });
export async function installMenus(env, _payload, admin) {
  const linked = await syncMenus(env);
  await audit(env, admin.name, "更新 LINE 選單");
  return { message: `LINE 選單已更新，管理者選單套用 ${linked} 位` };
}
