import { all, audit, fail, first, fullName, honor, id, nick, now, phone, run, setting, stmt, taipei, text, today } from "./util.js";
import { adminOf, memberOf, readCheckinToken, requireMember } from "./auth.js";
import { bindMember, checkinOpen, eventView, memberReply, memberView, party, partyText, recordAttendance, replyOf, requireEvent, requireMemberRow } from "./core.js";
import { allQuestions, missing, readAnswers } from "./form.js";
import { notifyAdmins } from "./line.js";

export async function home(env, _payload, userId) {
  const [member, admin] = await Promise.all([memberOf(env, userId), adminOf(env, userId)]);
  const base = { admin: admin && { name: admin.name }, member: member && { ...memberView(member), honor: honor(member) } };
  if (!member) return { ...base, pending: Boolean(await first(env, "SELECT 1 FROM applications WHERE line_user_id = ? AND status = 'pending'", userId)) };
  const rows = await all(env, `SELECT e.*, r.going, r.adults, r.children, r.vegetarian, r.guests, a.checkin_at FROM events e
    LEFT JOIN registrations r ON r.event_id = e.event_id AND r.member_id = ?1 LEFT JOIN attendance a ON a.event_id = e.event_id AND a.member_id = ?1 ORDER BY e.start_at`, member.member_id);
  const events = rows.map(({ going, adults, children, vegetarian, guests, checkin_at: at, ...event }) => ({ ...eventView(event), reply: going == null ? null : party({ going, adults, children, vegetarian, guests }), attended_at: at || "" }));
  const [forms, filled] = await Promise.all([allQuestions(env), all(env, "SELECT event_id, answers FROM answers WHERE member_id = ?", member.member_id)]);
  events.filter(event => !event.past).forEach(event => {
    event.questions = forms[event.event_id] || [];
    if (!event.reply?.going) return;
    event.reply.answers = readAnswers(event.questions, JSON.parse(filled.find(row => row.event_id === event.event_id)?.answers || "{}"), event.reply.total);
    event.reply.missing = missing(event.questions, event.reply.answers);
  });
  const month = String(Number(today().slice(5, 7)));
  const [crowd, birthdays, [last]] = await Promise.all([
    all(env, `SELECT r.event_id, r.adults + r.children more, m.member_id, m.name, m.english FROM registrations r JOIN members m USING (member_id) JOIN events e USING (event_id) WHERE r.going = 1 AND m.active = 1 AND e.start_at >= ? ORDER BY r.updated_at`, today()),
    all(env, "SELECT name, english, birthday FROM members WHERE active = 1 AND greet = 1 AND birthday LIKE ?", `${month}/%`),
    all(env, "SELECT e.title, e.start_at, e.link_url, COUNT(*) attended FROM events e JOIN attendance a USING (event_id) WHERE e.status = 'active' AND e.start_at < ? GROUP BY e.event_id ORDER BY e.start_at DESC LIMIT 1", today())
  ]);
  // 姓名只在總管理者開啟設定後才提供；預設只給人數
  const names = (await setting(env, "show_names")) === "on";
  events.filter(event => !event.past).forEach(event => {
    const going = crowd.filter(row => row.event_id === event.event_id);
    event.crowd = { going: going.length, total: going.reduce((sum, row) => sum + 1 + row.more, 0), people: names ? going.map(row => ({ name: nick(row, going), more: row.more, me: row.member_id === member.member_id })) : [] };
  });
  const community = { month: Number(month), birthdays: birthdays.map(row => ({ name: nick(row, birthdays), day: Number(row.birthday.split("/")[1]) })).sort((a, b) => a.day - b.day), last: last || null };
  return { ...base, community, phone: member.phone, greet: Boolean(member.greet), upcoming: events.filter(event => !event.past), history: events.filter(event => event.past && event.status === "active").reverse() };
}

export async function saveProfile(env, payload, userId) {
  const member = await requireMember(env, userId);
  const number = phone(payload.phone);
  if (number && !/^09\d{8}$/.test(number)) fail("INPUT", "請填寫 09 開頭的 10 碼手機號碼");
  await run(env, "UPDATE members SET phone = ?, greet = ?, updated_at = ? WHERE member_id = ?", number || member.phone, payload.greet === false ? 0 : 1, now(), member.member_id);
  return { message: "資料已更新" };
}

async function readInvite(env, code) {
  const clean = text(code, 80, "邀請碼");
  if (env.OWNER_CODE && clean === env.OWNER_CODE) {
    if (await first(env, "SELECT 1 FROM admins WHERE owner = 1")) fail("INVITE", "總管理者已設定完成");
    return { code: clean, kind: "owner", label: "總管理者" };
  }
  const invite = await first(env, "SELECT * FROM invites WHERE code = ? AND status = 'active' AND valid_until >= ?", clean, taipei());
  return invite || fail("INVITE", "邀請連結已使用或已失效，請向管理者索取新連結");
}

export async function invitePeek(env, payload) {
  const invite = await readInvite(env, payload.code);
  return { kind: invite.kind === "member" ? "member" : "admin", label: invite.label, until: invite.expires_on || "" };
}

export async function inviteAccept(env, payload, userId) {
  const lineName = text(payload.lineName, 80) || "管理者";
  const invite = await readInvite(env, payload.code);
  if (invite.kind === "owner") {
    await run(env, "INSERT INTO admins (admin_id, line_user_id, name, owner, notify, created_at) VALUES (?, ?, ?, 1, 'daily', ?)", id("AD"), userId, lineName, now());
    await audit(env, lineName, "設定總管理者");
    return { message: "設定完成", kind: "admin" };
  }
  if (invite.kind === "admin" && (await adminOf(env, userId))?.owner) fail("INPUT", "您已經是總管理者");
  // 先占用邀請碼，兩人同時點開也只有一位成功
  if (!await run(env, "UPDATE invites SET status = 'used' WHERE code = ? AND status = 'active'", invite.code)) fail("INVITE", "邀請連結已使用");
  try {
    if (invite.kind === "member") {
      await bindMember(env, await requireMemberRow(env, invite.member_id), userId, lineName);
      await run(env, "UPDATE applications SET status = 'approved', resolved_by = '邀請連結' WHERE line_user_id = ? AND status = 'pending'", userId);
    } else {
      const steps = [stmt(env, `INSERT INTO admins (admin_id, line_user_id, name, perms, expires_on, created_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (line_user_id) DO UPDATE SET perms = excluded.perms, expires_on = excluded.expires_on`, id("AD"), userId, lineName, invite.perms, invite.expires_on, now())];
      if (invite.replaces) steps.push(stmt(env, "DELETE FROM admins WHERE admin_id = ? AND owner = 0 AND line_user_id <> ?", invite.replaces, userId));
      await env.DB.batch(steps);
    }
  } catch (error) {
    await run(env, "UPDATE invites SET status = 'active' WHERE code = ?", invite.code);
    throw error;
  }
  await audit(env, lineName, "接受邀請", invite.label);
  return { message: "綁定完成", kind: invite.kind };
}

export async function apply(env, payload, userId) {
  const [name, lineName, number] = [text(payload.name, 30, "姓名"), text(payload.lineName, 80), phone(payload.phone)];
  if (!/^09\d{8}$/.test(number)) fail("INPUT", "請填寫 09 開頭的 10 碼手機號碼");
  if (await memberOf(env, userId)) fail("INPUT", "您已完成綁定");
  await run(env, `INSERT INTO applications (line_user_id, application_id, line_name, name, phone, created_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (line_user_id) DO UPDATE SET application_id = excluded.application_id, line_name = excluded.line_name, name = excluded.name, phone = excluded.phone, status = 'pending', created_at = excluded.created_at, resolved_by = ''`,
  userId, id("AP"), lineName, name, number, now());
  await notifyAdmins(env, "members", `待審核：${name} 申請綁定`);
  return { message: "申請已送出" };
}

export async function rsvp(env, payload, userId) {
  const [member, event] = await Promise.all([requireMember(env, userId), requireEvent(env, payload.eventId)]);
  const value = await memberReply(env, event, member, payload);
  await notifyAdmins(env, "events", `${event.title}\n${fullName(member)}：${value.going ? `報名，${partyText(value)}` : "不克出席"}`);
  return { message: value.going ? `報名完成，共 ${value.total} 位` : "已回覆不克出席" };
}

export async function checkin(env, payload, userId) {
  const event = await requireEvent(env, await readCheckinToken(env, payload.token));
  const member = await requireMember(env, userId);
  if (!checkinOpen(event)) fail("CLOSED", event.start_at.slice(0, 10) !== today() ? "活動當天才能簽到" : "這場活動目前沒有開放簽到");
  const result = await recordAttendance(env, event, member, "QR", "");
  const { n: order } = await first(env, "SELECT COUNT(*) n FROM attendance WHERE event_id = ? AND checkin_at <= ?", event.event_id, result.checkin_at);
  return { ...result, order, party: await replyOf(env, event.event_id, member.member_id), title: event.title, name: fullName(member) };
}

