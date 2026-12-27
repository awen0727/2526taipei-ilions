/** 從第二版（Google 試算表）搬資料。可重複執行：已存在的資料不會被覆蓋。 */
import { all, auditStmt, fail, shift, stmt, termOf, text } from "./util.js";

/** Excel 會把日期存成序號（1899-12-30 起算的天數）。 */
const serial = value => (/^\d{4,6}(\.\d+)?$|^0?\.\d+$/.test(value) ? new Date(Date.UTC(1899, 11, 30) + Math.round(Number(value) * 86400) * 1000).toISOString() : "");
const day = value => { const match = (serial(value) || value).match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/); return match ? `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}` : ""; };
const clockText = value => { const match = (serial(value).slice(11, 16) || value).match(/(\d{1,2}):(\d{2})/); return match ? `${match[1].padStart(2, "0")}:${match[2]}` : "18:00"; };
/** 有時區的時間換成台灣時間；沒有時區的視為台灣時間。 */
function stamp(value) {
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(value) && !Number.isNaN(Date.parse(value))) return new Date(Date.parse(value) + 8 * 3600000).toISOString().slice(0, 19);
  const date = day(value);
  return date ? `${date}T${clockText(value)}:00` : "";
}

function convert(payload) {
  const sheet = name => (Array.isArray(payload[name]) ? payload[name].slice(0, 5000) : []).map(row => new Proxy(row, { get: (target, key) => String(target[key] ?? "").trim() }));
  // 第二版曾用「LINE 名稱相同」自動核准綁定，LINE 名稱任何人都能改，所以這種綁定不帶入
  const guessed = new Set(sheet("BindingRequests").filter(row => row.status === "approved" && row.resolved_by === "line_name_auto_match").map(row => row.line_user_id));
  const checked = new Set(sheet("BindingRequests").filter(row => row.status === "approved" && row.resolved_by === "admin").map(row => row.line_user_id));
  const used = new Set();
  const problems = [];
  let [kept, dropped] = [0, 0];
  const members = sheet("Members").filter(row => row.member_id && (row.chinese_name || row.name)).map(row => {
    const user = row.line_user_id;
    const keep = /^U\w+$/.test(user) && (checked.has(user) || !guessed.has(user)) && !used.has(user);
    if (user) { if (keep) { kept += 1; used.add(user); } else dropped += 1; }
    return { member_id: text(row.member_id, 60), name: text(row.chinese_name || row.name, 40), english: text(row.english_name, 40), active: row.status === "inactive" ? 0 : 1, line_user_id: keep ? user : null, line_name: keep ? text(row.line_display_name, 80) : "" };
  });
  const people = new Set(members.map(row => row.member_id));
  const terms = Object.fromEntries(sheet("Terms").filter(row => day(row.start_date)).map(row => [row.term_id, termOf(day(row.start_date))]));
  const roles = sheet("MemberRoles").filter(row => people.has(row.member_id) && terms[row.term_id] && row.position && row.position !== "會員").map(row => ({ term: terms[row.term_id], member_id: row.member_id, position: text(row.position, 50) }));
  const events = sheet("Events").filter(row => row.event_id).flatMap(row => {
    if (!day(row.event_date)) { problems.push(`活動「${row.name}」日期看不懂，未搬入`); return []; }
    const start = `${day(row.event_date)}T18:00`;
    return [{ event_id: row.event_id, title: text(row.name, 80) || "未命名活動", start_at: start, reg_deadline: shift(start, -90), created_at: stamp(row.created_at) }];
  });
  if (events.length) problems.push("舊系統沒有記錄活動時間，一律先設為 18:00，未來的活動請再修改");
  const activities = new Map(events.map(row => [row.event_id, row]));
  const known = row => people.has(row.member_id) && activities.has(row.event_id);
  const source = { LINE: "LINE", FACE: "人臉", ADMIN: "協助簽到" };
  const arrivals = sheet("Attendance").filter(known);
  const attendance = arrivals.map(row => ({ event_id: row.event_id, member_id: row.member_id, checkin_at: stamp(row.checkin_at) || `${activities.get(row.event_id).start_at}:00`, source: source[row.source] || text(row.source, 20) || "舊系統" }));
  // 舊系統的攜伴記在簽到，新系統記在報名；有攜伴的人併成一筆
  const guests = {};
  sheet("Guests").forEach(row => { if (row.name) (guests[`${row.event_id}|${row.host_member_id}`] ||= []).push(row.name); });
  const replies = new Map(sheet("EventRegistrations").filter(known).map(row => [`${row.event_id}|${row.member_id}`, { event_id: row.event_id, member_id: row.member_id, going: row.status === "registered" ? 1 : 0, adults: 0, guests: "", updated_at: stamp(row.registered_at) }]));
  arrivals.forEach(row => {
    const key = `${row.event_id}|${row.member_id}`;
    const names = guests[key] || [];
    const adults = Math.min(20, Math.max(Number.parseInt(row.guest_count, 10) || 0, names.length));
    if (adults) replies.set(key, { event_id: row.event_id, member_id: row.member_id, going: 1, adults, guests: names.join("、").slice(0, 200), updated_at: stamp(row.checkin_at) });
  });
  const orphans = sheet("Attendance").length - arrivals.length;
  if (orphans) problems.push(`${orphans} 筆出席找不到對應的會員或活動，未搬入`);
  if (dropped) problems.push(`${dropped} 位的 LINE 是靠名稱自動綁定的，未帶入，請改發邀請連結`);
  problems.push("舊系統沒有手機和生日，可之後用「匯入名冊」補上");
  if (!members.length) fail("INPUT", "找不到會員資料，請確認是第二版簽到系統的試算表");
  return { tables: { members, roles, events, registrations: [...replies.values()], attendance }, kept, problems };
}

const COLUMNS = {
  members: ["member_id", "name", "english", "active", "line_user_id", "line_name"], roles: ["term", "member_id", "position"], events: ["event_id", "title", "start_at", "reg_deadline", "created_at"],
  registrations: ["event_id", "member_id", "going", "adults", "guests", "updated_at"], attendance: ["event_id", "member_id", "checkin_at", "source"]
};

export async function importOld(env, payload, admin) {
  const { tables, kept, problems } = convert(payload);
  const summary = { ...Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.length])), kept, problems };
  if (!payload.confirm) return summary;
  const steps = Object.entries(COLUMNS).map(([table, columns]) => stmt(env, `INSERT INTO ${table} (${columns.join(", ")}) SELECT ${columns.map(column => `value ->> '${column}'`).join(", ")} FROM json_each(?) WHERE true ON CONFLICT DO NOTHING`, JSON.stringify(tables[table])));
  const results = await env.DB.batch([...steps, auditStmt(env, admin.name, "搬移舊系統資料", `會員 ${summary.members}、活動 ${summary.events}、出席 ${summary.attendance}`)]);
  const [total] = await all(env, "SELECT (SELECT COUNT(*) FROM members) members, (SELECT COUNT(*) FROM events) events, (SELECT COUNT(*) FROM attendance) attendance");
  return { ...summary, added: results.slice(0, steps.length).reduce((sum, result) => sum + result.meta.changes, 0), message: `搬移完成。目前共有會員 ${total.members} 位、活動 ${total.events} 場、出席 ${total.attendance} 筆` };
}
