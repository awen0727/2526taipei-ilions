/**
 * 群愛獅子會簽到系統 V3 後端
 *
 * 信任邊界：這個網址任何人都能呼叫，所以前端傳來的每個值都視為不可信。
 *   會員／管理員：LINE ID Token → 由 LINE 驗證 → 換成短效工作階段 (session)
 *   現場看板：    管理員產生一次性配對碼 → 換成可撤銷的裝置憑證，只能讀看板
 *   權限：        每次請求都重新查 Admins 表，停權立即生效
 */

const SCHEMA = Object.freeze({
  Members: ["member_id", "name", "chinese_name", "english_name", "status", "join_date", "leave_date", "line_user_id", "line_display_name", "created_at", "updated_at"],
  Terms: ["term_id", "name", "start_date", "end_date", "status"],
  MemberRoles: ["term_id", "member_id", "position", "sort_order"],
  Events: ["event_id", "term_id", "event_date", "name", "status", "created_at", "checkin_mode"],
  EventRegistrations: ["registration_id", "event_id", "member_id", "name_snapshot", "role_snapshot", "status", "registered_at", "canceled_at", "source"],
  Attendance: ["attendance_id", "event_id", "member_id", "name_snapshot", "role_snapshot", "checkin_at", "source", "guest_count", "note"],
  AttendanceRecords: ["recorded_at", "event_date", "event_name", "term_id", "member_id", "member_name", "role", "source", "checkin_at", "guest_count", "guest_names", "note", "attendance_id", "event_id"],
  Guests: ["guest_id", "event_id", "host_member_id", "name", "type", "note", "created_at"],
  BindingRequests: ["request_id", "line_user_id", "line_display_name", "claimed_name", "status", "created_at", "resolved_at", "resolved_by"],
  AuditLogs: ["log_id", "action", "actor", "target", "details", "created_at"],
  Admins: ["admin_id", "line_user_id", "name", "role", "status", "created_at", "created_by"],
  Devices: ["device_id", "name", "token_hash", "status", "expires_at", "created_at", "created_by"]
});

const SESSION_MINUTES = 240;
const TICKET_MINUTES = 10;
const QR_SLOT_SECONDS = 60;
const QR_SLOTS_ACCEPTED = 3; // 目前這一格加前兩格，留時間給第一次登入 LINE 的人
const MAX_GUESTS = 10;
const MAX_BODY = 60000;
const ROLE_LEVEL = Object.freeze({ staff: 1, admin: 2, owner: 3 });

/* ───────────── 入口 ───────────── */

function doGet() {
  return json_({ ok: true });
}

function doPost(e) {
  CTX = null;
  try {
    const body = String((e && e.postData && e.postData.contents) || "");
    if (body.length > MAX_BODY) fail_("INPUT", "資料量過大");
    let payload;
    try { payload = JSON.parse(body); } catch (error) { fail_("INPUT", "請求格式不正確"); }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) fail_("INPUT", "請求格式不正確");
    return json_(Object.assign({ ok: true }, route_(payload)));
  } catch (error) {
    if (error.apiCode) return json_({ ok: false, code: error.apiCode, error: error.message });
    // 內部錯誤只寫進執行紀錄，不把細節回給呼叫者
    const ref = Utilities.getUuid().slice(0, 8);
    console.error(`[${ref}] ${error.stack || error}`);
    return json_({ ok: false, code: "SERVER", error: `系統發生錯誤，請稍後再試（代碼 ${ref}）` });
  }
}

function route_(payload) {
  const action = String(payload.action || "");

  const open = { login: login_, pairDevice: pairDevice_ };
  if (has_(open, action)) return open[action](payload);

  if (action === "board") return board_(requireDevice_(payload.deviceToken));

  const member = {
    home: home_, requestBinding: requestBinding_, register: register_,
    cancelRegistration: cancelRegistration_, checkIn: checkIn_, redeemInvite: redeemInvite_
  };
  // [最低角色, 處理函式]
  const admin = {
    adminOverview: ["staff", adminOverview_],
    adminLive: ["staff", () => live_()],
    adminCheckIn: ["staff", adminCheckIn_],
    adminUndoCheckIn: ["staff", adminUndoCheckIn_],
    adminAddGuest: ["staff", adminAddGuest_],
    adminRemoveGuest: ["staff", adminRemoveGuest_],
    adminReport: ["admin", adminReport_],
    adminSyncRecords: ["admin", adminSyncRecords_],
    adminSaveMember: ["admin", adminSaveMember_],
    adminSetMemberStatus: ["admin", adminSetMemberStatus_],
    adminUnbindMember: ["admin", adminUnbindMember_],
    adminImportMembers: ["admin", adminImportMembers_],
    adminResolveBinding: ["admin", adminResolveBinding_],
    adminSaveEvent: ["admin", adminSaveEvent_],
    adminSetEventStatus: ["admin", adminSetEventStatus_],
    adminDeleteEvent: ["admin", adminDeleteEvent_],
    adminCreateTerm: ["admin", adminCreateTerm_],
    adminSaveRoles: ["admin", adminSaveRoles_],
    adminCreateDevice: ["admin", adminCreateDevice_],
    adminRevokeDevice: ["admin", adminRevokeDevice_],
    adminAuditLog: ["owner", adminAuditLog_],
    adminCreateInvite: ["owner", adminCreateInvite_],
    adminUpdateAdmin: ["owner", adminUpdateAdmin_]
  };
  if (!has_(member, action) && !has_(admin, action)) fail_("INPUT", "不支援的操作");

  const user = requireSession_(payload.session);
  throttle_(`user:${user.sub}`, 90, 60);
  if (has_(member, action)) return member[action](payload, user);
  const [role, handler] = admin[action];
  return handler(payload, requireAdmin_(user, role));
}

/* ───────────── 身分驗證 ───────────── */

function login_(payload) {
  const idToken = String(payload.idToken || "");
  const channelId = property_("LINE_CHANNEL_ID");
  // 先擋掉明顯無效的憑證，避免有人用垃圾請求耗盡每日外部連線額度
  const claims = peekJwt_(idToken);
  if (!claims || String(claims.aud) !== channelId || Number(claims.exp) * 1000 <= Date.now()) {
    fail_("AUTH", "LINE 登入已過期，請重新登入");
  }
  const response = UrlFetchApp.fetch("https://api.line.me/oauth2/v2.1/verify", {
    method: "post", payload: { id_token: idToken, client_id: channelId }, muteHttpExceptions: true
  });
  if (response.getResponseCode() !== 200) {
    console.warn(`LINE 驗證失敗 ${response.getResponseCode()} ${response.getContentText().slice(0, 200)}`);
    fail_("AUTH", "LINE 身分驗證失敗，請重新登入");
  }
  const verified = JSON.parse(response.getContentText());
  if (!verified.sub || String(verified.aud) !== channelId || verified.iss !== "https://access.line.me") {
    fail_("AUTH", "LINE 身分驗證失敗，請重新登入");
  }
  const name = String(verified.name || "").slice(0, 80);
  const expiresAt = Date.now() + SESSION_MINUTES * 60000;
  return { session: sign_("session", { sub: verified.sub, name, exp: expiresAt }), expiresAt, name };
}

function requireSession_(token) {
  const session = verify_("session", token);
  if (!session) fail_("AUTH", "登入已過期，請重新登入");
  return session;
}

function requireAdmin_(user, minimumRole) {
  const admin = findAdmin_(user.sub);
  if (!admin || ROLE_LEVEL[admin.role] < ROLE_LEVEL[minimumRole]) fail_("FORBIDDEN", "您沒有執行此操作的權限");
  return admin;
}

function findAdmin_(sub) {
  return rows_("Admins").find(row => row.line_user_id === sub && row.status === "active" && has_(ROLE_LEVEL, row.role)) || null;
}

function requireDevice_(token) {
  const hash = hash_(String(token || ""));
  const device = rows_("Devices").find(row => row.token_hash === hash);
  if (!device || device.status !== "active" || !(Date.parse(device.expires_at) > Date.now())) {
    fail_("DEVICE", "此看板尚未配對或已失效，請由管理員重新配對");
  }
  return device;
}

function pairDevice_(payload) {
  return withLock_(() => {
    const grant = redeemGrant_("pair", payload.code);
    if (!grant) fail_("INPUT", "配對碼無效或已過期，請在管理台重新產生");
    const token = randomCode_();
    insert_("Devices", {
      device_id: id_("DV"), name: grant.name, token_hash: hash_(token), status: "active",
      expires_at: new Date(Date.now() + grant.days * 86400000).toISOString(), created_at: now_(), created_by: grant.by
    });
    audit_("pair_device", grant.by, grant.name, `${grant.days} 天`);
    return { deviceToken: token };
  });
}

function redeemInvite_(payload, user) {
  throttle_(`invite:${user.sub}`, 10, 600);
  return withLock_(() => {
    const grant = redeemGrant_("invite", payload.code);
    if (!grant) fail_("INPUT", "邀請碼無效或已過期");
    const existing = rows_("Admins").find(row => row.line_user_id === user.sub);
    if (existing) {
      // 避免擁有者誤用低權限邀請碼而把自己降級
      const keep = existing.status === "active" && ROLE_LEVEL[existing.role] >= ROLE_LEVEL[grant.role];
      update_("Admins", existing, { status: "active", role: keep ? existing.role : grant.role });
    } else {
      insert_("Admins", {
        admin_id: id_("AD"), line_user_id: user.sub, name: user.name, role: grant.role,
        status: "active", created_at: now_(), created_by: grant.by
      });
    }
    audit_("redeem_invite", user.name, grant.role, `邀請者 ${grant.by}`);
    return { message: "管理權限已啟用" };
  });
}

/* ───────────── 現場 QR ───────────── */

function qrCode_(eventId, slot) {
  return hmac_("qr", `${eventId}|${slot}`).slice(0, 22);
}

function qrCodeIsValid_(eventId, code) {
  const slot = Math.floor(Date.now() / 1000 / QR_SLOT_SECONDS);
  for (let i = 0; i < QR_SLOTS_ACCEPTED; i++) {
    if (secureEqual_(qrCode_(eventId, slot - i), String(code || ""))) return true;
  }
  return false;
}

function isOnsite_(event) {
  return event.checkin_mode !== "open"; // 未設定（V2 建立的活動）一律視為需要現場 QR
}

function board_() {
  const live = live_();
  const board = { event: null, attendees: [], guests: [], qr: null, serverTime: Date.now() };
  if (!live.event) return board;
  board.event = { name: live.event.name, event_date: live.event.event_date };
  // 看板投影在公開場合：只給姓名與職位，不含備註與內部代碼
  board.attendees = live.attendees.map(({ name, position, checkin_at }) => ({ name, position, checkin_at }));
  board.guests = live.guests.map(({ name, type, host_name, created_at }) => ({ name, type, host_name, created_at }));
  const slot = Math.floor(Date.now() / 1000 / QR_SLOT_SECONDS);
  // 多給下一格，網路短暫中斷時看板仍能換碼
  board.qr = [0, 1].map(offset => ({
    code: qrCode_(live.event.event_id, slot + offset),
    from: (slot + offset) * QR_SLOT_SECONDS * 1000,
    until: (slot + offset + 1) * QR_SLOT_SECONDS * 1000
  }));
  return board;
}

/* ───────────── 會員 ───────────── */

function home_(payload, user) {
  const admin = findAdmin_(user.sub);
  const member = boundMember_(user.sub);
  if (!member) {
    return {
      member: null, isAdmin: Boolean(admin),
      bindingPending: rows_("BindingRequests").some(row => row.line_user_id === user.sub && row.status === "pending")
    };
  }
  const event = openEvent_();
  const today = today_();
  const attendance = rows_("Attendance").filter(row => row.member_id === member.member_id);
  const term = termForDate_(today);
  const mine = {};
  rows_("EventRegistrations").forEach(row => {
    if (row.member_id === member.member_id && row.status === "registered") mine[row.event_id] = true;
  });
  const result = {
    isAdmin: Boolean(admin),
    member: { name: displayName_(member), position: position_(term && term.term_id, member.member_id) },
    event: null,
    upcoming: rows_("Events").filter(row => canRegister_(row, today)).sort(byDate_).map(row => ({
      event_id: row.event_id, name: row.name, event_date: row.event_date, registered: Boolean(mine[row.event_id])
    })),
    history: null
  };
  if (event) {
    const record = attendance.find(row => row.event_id === event.event_id);
    const allowed = !isOnsite_(event) || qrCodeIsValid_(event.event_id, payload.code);
    result.event = {
      name: event.name, event_date: event.event_date, onsite: isOnsite_(event),
      checkedInAt: record ? record.checkin_at : "",
      // 掃碼成功後換成綁定本人與本場活動的短效票，讓會員有時間填寫來賓
      ticket: !record && allowed
        ? sign_("ticket", { sub: user.sub, event: event.event_id, exp: Date.now() + TICKET_MINUTES * 60000 }) : ""
    };
  }
  if (term) {
    const held = heldEvents_(term.term_id).filter(row => eligible_(member, row));
    const attended = {};
    attendance.forEach(row => { attended[row.event_id] = true; });
    result.history = {
      term: term.name,
      events: held.reverse().map(row => ({ name: row.name, event_date: row.event_date, attended: Boolean(attended[row.event_id]) }))
    };
  }
  return result;
}

function requestBinding_(payload, user) {
  const claimed = text_(payload.claimedName, 40, "會員姓名");
  return withLock_(() => {
    if (rows_("Members").some(row => row.line_user_id === user.sub)) fail_("CONFLICT", "此 LINE 帳號已綁定會員");
    if (rows_("BindingRequests").some(row => row.line_user_id === user.sub && row.status === "pending")) {
      fail_("CONFLICT", "申請已送出，請等待管理員核准");
    }
    const recent = rows_("BindingRequests").filter(row =>
      row.line_user_id === user.sub && Date.now() - Date.parse(row.created_at) < 86400000);
    if (recent.length >= 5) fail_("RATE", "今日申請次數過多，請直接聯絡秘書處");
    insert_("BindingRequests", {
      request_id: id_("BR"), line_user_id: user.sub, line_display_name: user.name, claimed_name: claimed,
      status: "pending", created_at: now_()
    });
    // LINE 顯示名稱可以任意更改，因此不做自動核准
    audit_("request_binding", user.name, claimed, "");
    return { message: "申請已送出，管理員核准後即可簽到" };
  });
}

function register_(payload, user) {
  return withLock_(() => {
    const member = requireMember_(user);
    const event = byId_("Events", "event_id", payload.eventId, "活動");
    if (!canRegister_(event, today_())) fail_("CONFLICT", "此活動已截止報名");
    const existing = rows_("EventRegistrations").find(row => row.event_id === event.event_id && row.member_id === member.member_id);
    if (existing && existing.status === "registered") return { message: "您已報名此活動" };
    const record = {
      name_snapshot: displayName_(member), role_snapshot: position_(event.term_id, member.member_id),
      status: "registered", registered_at: now_(), canceled_at: "", source: "LINE"
    };
    if (existing) update_("EventRegistrations", existing, record);
    else insert_("EventRegistrations", Object.assign({ registration_id: id_("RG"), event_id: event.event_id, member_id: member.member_id }, record));
    audit_("register", displayName_(member), event.name, "");
    return { message: `已報名「${event.name}」` };
  });
}

function cancelRegistration_(payload, user) {
  return withLock_(() => {
    const member = requireMember_(user);
    const event = byId_("Events", "event_id", payload.eventId, "活動");
    if (!canRegister_(event, today_())) fail_("CONFLICT", "此活動已截止異動，請聯絡秘書處");
    const existing = rows_("EventRegistrations").find(row =>
      row.event_id === event.event_id && row.member_id === member.member_id && row.status === "registered");
    if (!existing) return { message: "您尚未報名此活動" };
    update_("EventRegistrations", existing, { status: "canceled", canceled_at: now_() });
    audit_("cancel_registration", displayName_(member), event.name, "");
    return { message: `已取消報名「${event.name}」` };
  });
}

function checkIn_(payload, user) {
  const ticket = verify_("ticket", payload.ticket);
  if (!ticket || ticket.sub !== user.sub) fail_("TICKET", "簽到時效已過，請重新掃描現場 QR Code");
  return withLock_(() => {
    const member = requireMember_(user);
    const event = openEvent_();
    if (!event || event.event_id !== ticket.event) fail_("TICKET", "這場活動的簽到已關閉");
    return recordAttendance_(event, member, payload, "LINE", displayName_(member));
  });
}

/** 三種簽到來源共用同一段寫入邏輯。必須在 withLock_ 內呼叫。 */
function recordAttendance_(event, member, payload, source, actor) {
  const name = displayName_(member);
  const existing = rows_("Attendance").find(row => row.event_id === event.event_id && row.member_id === member.member_id);
  // 網路不穩重送時視為成功，不重複寫入
  if (existing) return { message: `${name} 已完成簽到`, already: true };

  if (payload.guests != null && !Array.isArray(payload.guests)) fail_("INPUT", "來賓資料格式不正確");
  const guests = (payload.guests || []).map(value => text_(value, 40));
  if (guests.length > MAX_GUESTS) fail_("INPUT", `來賓最多 ${MAX_GUESTS} 位`);
  guests.filter(Boolean).forEach(guest => {
    if (rows_("Members").some(row => row.status === "active" && nameMatches_(row, guest))) {
      fail_("INPUT", `「${guest}」是會員，請由本人簽到，不需列為來賓`);
    }
  });

  const attendanceId = id_("AT");
  insert_("Attendance", {
    attendance_id: attendanceId, event_id: event.event_id, member_id: member.member_id, name_snapshot: name,
    role_snapshot: position_(event.term_id, member.member_id), checkin_at: now_(), source,
    guest_count: guests.length, note: text_(payload.note, 200)
  });
  insertAll_("Guests", guests.filter(Boolean).map(guest => ({
    guest_id: id_("GU"), event_id: event.event_id, host_member_id: member.member_id, name: guest, type: "來賓", created_at: now_()
  })));
  audit_("check_in", actor, `${event.name} / ${name}`, `${source}，來賓 ${guests.length} 位`);
  return { message: `${name}，簽到成功` };
}

/* ───────────── 管理：現場 ───────────── */

function live_() {
  const event = openEvent_();
  if (!event) return { event: null, attendees: [], guests: [], absent: [] };
  const roles = roleMap_(event.term_id);
  const members = {};
  rows_("Members").forEach(row => { members[row.member_id] = row; });
  const attended = {};
  const attendees = rows_("Attendance").filter(row => row.event_id === event.event_id).map(row => {
    attended[row.member_id] = true;
    return {
      member_id: row.member_id, name: members[row.member_id] ? displayName_(members[row.member_id]) : row.name_snapshot,
      position: row.role_snapshot || "會員", sort_order: order_(roles[row.member_id]),
      checkin_at: row.checkin_at, source: row.source, guest_count: Number(row.guest_count) || 0, note: row.note
    };
  }).sort(byOrder_);
  const registered = {};
  rows_("EventRegistrations").forEach(row => {
    if (row.event_id === event.event_id && row.status === "registered") registered[row.member_id] = true;
  });
  return {
    event: publicEvent_(event),
    attendees,
    guests: guestsOf_(event.event_id, members),
    absent: Object.values(members).filter(row => row.status === "active" && !attended[row.member_id]).map(row => ({
      member_id: row.member_id, name: displayName_(row), position: (roles[row.member_id] || {}).position || "會員",
      sort_order: order_(roles[row.member_id]), registered: Boolean(registered[row.member_id])
    })).sort(byOrder_)
  };
}

/** 具名來賓，加上只報人數、沒填姓名的來賓。看板與報表共用，兩邊數字才會一致。 */
function guestsOf_(eventId, members) {
  const named = {};
  const list = rows_("Guests").filter(row => row.event_id === eventId).map(row => {
    named[row.host_member_id] = (named[row.host_member_id] || 0) + 1;
    return {
      guest_id: row.guest_id, name: row.name || "未填姓名", type: row.type || "來賓",
      host_name: members[row.host_member_id] ? displayName_(members[row.host_member_id]) : "", created_at: row.created_at
    };
  });
  rows_("Attendance").filter(row => row.event_id === eventId).forEach(row => {
    for (let i = named[row.member_id] || 0; i < Number(row.guest_count || 0); i++) {
      list.push({
        guest_id: "", name: "未填姓名", type: "來賓",
        host_name: members[row.member_id] ? displayName_(members[row.member_id]) : row.name_snapshot, created_at: row.checkin_at
      });
    }
  });
  return list;
}

function adminOverview_(payload, admin) {
  const result = { me: { admin_id: admin.admin_id, name: admin.name, role: admin.role }, live: live_(), today: today_() };
  if (ROLE_LEVEL[admin.role] < ROLE_LEVEL.admin) return result;

  const registrations = {};
  rows_("EventRegistrations").forEach(row => {
    if (row.status === "registered") registrations[row.event_id] = (registrations[row.event_id] || 0) + 1;
  });
  const attendance = {};
  rows_("Attendance").forEach(row => { attendance[row.event_id] = (attendance[row.event_id] || 0) + 1; });
  const current = termForDate_(today_());
  Object.assign(result, {
    // 不把 line_user_id 傳到瀏覽器，管理台用不到
    members: rows_("Members").map(row => ({
      member_id: row.member_id, name: displayName_(row), chinese_name: row.chinese_name || row.name, english_name: row.english_name || "",
      status: row.status, join_date: row.join_date || "", bound: Boolean(row.line_user_id), line_name: row.line_user_id ? row.line_display_name || "" : ""
    })).sort((a, b) => a.name.localeCompare(b.name, "zh-Hant")),
    events: rows_("Events").map(row => Object.assign(publicEvent_(row), {
      registerable: canRegister_(row, today_()),
      registrations: registrations[row.event_id] || 0, attendance: attendance[row.event_id] || 0
    })).sort((a, b) => byDate_(b, a)),
    bindings: rows_("BindingRequests").filter(row => row.status === "pending").map(row => ({
      request_id: row.request_id, line_name: row.line_display_name, claimed_name: row.claimed_name, created_at: row.created_at,
      suggested: suggestMember_(row.claimed_name)
    })),
    terms: rows_("Terms").map(({ term_id, name, start_date, end_date }) => ({ term_id, name, start_date, end_date }))
      .sort((a, b) => String(b.start_date).localeCompare(String(a.start_date))),
    currentTermId: current ? current.term_id : "",
    roles: rows_("MemberRoles").map(({ term_id, member_id, position, sort_order }) => ({ term_id, member_id, position, sort_order })),
    devices: rows_("Devices").filter(row => row.status === "active" && Date.parse(row.expires_at) > Date.now())
      .map(({ device_id, name, expires_at, created_at, created_by }) => ({ device_id, name, expires_at, created_at, created_by }))
  });
  if (admin.role === "owner") {
    result.admins = rows_("Admins").map(({ admin_id, name, role, status, created_at }) => ({ admin_id, name, role, status, created_at }));
  }
  return result;
}

function adminCheckIn_(payload, admin) {
  return withLock_(() => {
    const member = byId_("Members", "member_id", payload.memberId, "會員");
    if (member.status !== "active") fail_("CONFLICT", "此會員已停用");
    return recordAttendance_(requireOpenEvent_(), member, payload, "ADMIN", admin.name);
  });
}

function adminUndoCheckIn_(payload, admin) {
  return withLock_(() => {
    const event = requireOpenEvent_();
    const record = rows_("Attendance").find(row => row.event_id === event.event_id && row.member_id === String(payload.memberId));
    if (!record) fail_("INPUT", "找不到這筆簽到紀錄");
    remove_("Guests", rows_("Guests").filter(row => row.event_id === event.event_id && row.host_member_id === record.member_id));
    remove_("Attendance", [record]);
    audit_("undo_check_in", admin.name, `${event.name} / ${record.name_snapshot}`, `原簽到 ${record.checkin_at}`);
    return { message: `已撤銷 ${record.name_snapshot} 的簽到` };
  });
}

function adminAddGuest_(payload, admin) {
  const name = text_(payload.name, 40, "來賓姓名");
  const type = payload.type === "貴賓" ? "貴賓" : "來賓";
  return withLock_(() => {
    const event = requireOpenEvent_();
    // 櫃台登記的來賓不掛在會員名下，避免和會員自報的攜伴人數重複計算
    insert_("Guests", { guest_id: id_("GU"), event_id: event.event_id, name, type, note: "櫃台登記", created_at: now_() });
    audit_("add_guest", admin.name, `${event.name} / ${name}`, type);
    return { message: `已登記${type} ${name}` };
  });
}

function adminRemoveGuest_(payload, admin) {
  return withLock_(() => {
    const event = requireOpenEvent_();
    const guest = byId_("Guests", "guest_id", payload.guestId, "來賓");
    if (guest.event_id !== event.event_id) fail_("INPUT", "只能移除目前活動的來賓");
    const host = rows_("Attendance").find(row => row.event_id === event.event_id && row.member_id === guest.host_member_id);
    if (host) update_("Attendance", host, { guest_count: Math.max(0, Number(host.guest_count || 0) - 1) });
    remove_("Guests", [guest]);
    audit_("remove_guest", admin.name, `${event.name} / ${guest.name}`, guest.type);
    return { message: `已移除來賓 ${guest.name}` };
  });
}

/* ───────────── 管理：會員 ───────────── */

function adminSaveMember_(payload, admin) {
  const chinese = text_(payload.chineseName, 40, "中文姓名");
  const english = text_(payload.englishName, 40);
  const joinDate = date_(payload.joinDate, "入會日期", true);
  return withLock_(() => {
    const changes = { name: joinName_(chinese, english), chinese_name: chinese, english_name: english, join_date: joinDate, updated_at: now_() };
    if (payload.memberId) {
      const member = byId_("Members", "member_id", payload.memberId, "會員");
      const before = displayName_(member);
      update_("Members", member, changes);
      audit_("update_member", admin.name, changes.name, `原 ${before}`);
      return { message: "會員資料已更新" };
    }
    if (rows_("Members").some(row => normalize_(displayName_(row)) === normalize_(changes.name))) {
      fail_("CONFLICT", "已有同名會員，請加上英文名區分，或重新啟用原會員");
    }
    insert_("Members", Object.assign({ member_id: nextMemberId_(), status: "active", created_at: now_() }, changes));
    audit_("create_member", admin.name, changes.name, "");
    return { message: `已新增 ${changes.name}` };
  });
}

function adminSetMemberStatus_(payload, admin) {
  const status = oneOf_(payload.status, ["active", "inactive"], "會員狀態");
  return withLock_(() => {
    const member = byId_("Members", "member_id", payload.memberId, "會員");
    update_("Members", member, { status, leave_date: status === "inactive" ? today_() : "", updated_at: now_() });
    audit_("set_member_status", admin.name, displayName_(member), status);
    return { message: status === "active" ? "會員已重新啟用" : "會員已停用" };
  });
}

function adminUnbindMember_(payload, admin) {
  return withLock_(() => {
    const member = byId_("Members", "member_id", payload.memberId, "會員");
    const before = member.line_display_name || "";
    update_("Members", member, { line_user_id: "", line_display_name: "", updated_at: now_() });
    audit_("unbind_line", admin.name, displayName_(member), before);
    return { message: "已解除 LINE 綁定" };
  });
}

function adminResolveBinding_(payload, admin) {
  return withLock_(() => {
    const request = byId_("BindingRequests", "request_id", payload.requestId, "綁定申請");
    if (request.status !== "pending") fail_("CONFLICT", "這筆申請已處理過");
    const resolved = { resolved_at: now_(), resolved_by: admin.name };
    if (!payload.memberId) {
      update_("BindingRequests", request, Object.assign({ status: "rejected" }, resolved));
      audit_("reject_binding", admin.name, request.claimed_name, request.line_display_name);
      return { message: "已退回申請" };
    }
    const member = byId_("Members", "member_id", payload.memberId, "會員");
    if (member.status !== "active") fail_("CONFLICT", "此會員已停用");
    // 不默默覆蓋既有綁定，避免冒名申請頂替本人
    if (member.line_user_id) fail_("CONFLICT", "此會員已綁定其他 LINE 帳號。若確定要更換，請先到會員頁解除原綁定");
    if (rows_("Members").some(row => row.line_user_id === request.line_user_id)) fail_("CONFLICT", "此 LINE 帳號已綁定其他會員");
    update_("Members", member, { line_user_id: request.line_user_id, line_display_name: request.line_display_name, updated_at: now_() });
    update_("BindingRequests", request, Object.assign({ status: "approved" }, resolved));
    audit_("approve_binding", admin.name, displayName_(member), request.line_display_name);
    return { message: `已核准 ${displayName_(member)}` };
  });
}

/** 每行：姓名,職位 或 姓名,英文名,職位（逗號或 Tab 分隔，可直接從試算表貼上） */
function adminImportMembers_(payload, admin) {
  const parsed = String(payload.text || "").split(/\r?\n/).map(line => line.split(/[\t,，]/).map(cell => cell.trim()))
    .filter(cells => cells[0] && !/^(中文)?(會員)?姓名$|^name$/i.test(cells[0]))
    .map(cells => ({
      chinese: text_(cells[0], 40, "姓名"),
      english: cells.length > 2 ? text_(cells[1], 40) : "",
      position: text_((cells.length > 2 ? cells[2] : cells[1]) || "會員", 50)
    }));
  if (!parsed.length) fail_("INPUT", "沒有找到可匯入的資料");
  if (parsed.length > 300) fail_("INPUT", "單次最多匯入 300 位");
  return withLock_(() => {
    const term = byId_("Terms", "term_id", payload.termId, "年度");
    const added = [];
    const firstNumber = Number(nextMemberId_().slice(1));
    const roles = parsed.map((item, index) => {
      const full = joinName_(item.chinese, item.english);
      const matches = rows_("Members").concat(added).filter(row => nameMatches_(row, full) || nameMatches_(row, item.chinese));
      if (matches.length > 1) fail_("CONFLICT", `「${item.chinese}」對應到多位會員，請加上英文名`);
      let memberId = matches.length ? matches[0].member_id : "";
      if (!memberId) {
        memberId = memberId_(firstNumber + added.length);
        added.push({
          member_id: memberId, name: full, chinese_name: item.chinese, english_name: item.english,
          status: "active", created_at: now_(), updated_at: now_()
        });
      }
      return { memberId, position: item.position, sortOrder: index + 1 };
    });
    insertAll_("Members", added);
    const created = added.length;
    saveRoles_(term.term_id, roles);
    audit_("import_members", admin.name, term.name, `新增 ${created}，共 ${parsed.length} 筆`);
    return { message: `匯入完成：新增 ${created} 位，沿用 ${parsed.length - created} 位既有會員` };
  });
}

/* ───────────── 管理：活動、年度、職位 ───────────── */

function adminSaveEvent_(payload, admin) {
  const name = text_(payload.name, 80, "活動名稱");
  const eventDate = date_(payload.eventDate, "活動日期");
  const mode = oneOf_(payload.checkinMode, ["onsite", "open"], "簽到方式");
  return withLock_(() => {
    const term = termForDate_(eventDate);
    if (!term) fail_("INPUT", "這個日期沒有對應的年度，請先建立年度");
    const changes = { name, event_date: eventDate, term_id: term.term_id, checkin_mode: mode };
    if (payload.eventId) {
      update_("Events", byId_("Events", "event_id", payload.eventId, "活動"), changes);
      audit_("update_event", admin.name, name, `${eventDate} ${mode}`);
      return { message: "活動已更新" };
    }
    if (rows_("Events").some(row => row.name === name && row.event_date === eventDate)) fail_("CONFLICT", "同一天已有同名活動");
    insert_("Events", Object.assign({ event_id: id_("EV"), status: "closed", created_at: now_() }, changes));
    audit_("create_event", admin.name, name, eventDate);
    return { message: `已建立「${name}」` };
  });
}

function adminSetEventStatus_(payload, admin) {
  const status = oneOf_(payload.status, ["open", "closed", "archived"], "活動狀態");
  return withLock_(() => {
    const event = byId_("Events", "event_id", payload.eventId, "活動");
    if (status === "open" && rows_("Events").some(row => row.status === "open" && row.event_id !== event.event_id)) {
      fail_("CONFLICT", "另一場活動正在簽到，請先關閉");
    }
    const wasOpen = event.status === "open";
    update_("Events", event, { status });
    audit_("set_event_status", admin.name, event.name, status);
    if (wasOpen && status !== "open") syncRecords_();
    return { message: { open: "已開放簽到", closed: "已關閉簽到", archived: "已封存" }[status] };
  });
}

function adminDeleteEvent_(payload, admin) {
  return withLock_(() => {
    const event = byId_("Events", "event_id", payload.eventId, "活動");
    if (["Attendance", "Guests", "EventRegistrations"].some(name => rows_(name).some(row => row.event_id === event.event_id))) {
      fail_("CONFLICT", "這場活動已有紀錄，不能刪除，請改用封存");
    }
    remove_("Events", [event]);
    audit_("delete_event", admin.name, event.name, event.event_date);
    return { message: "活動已刪除" };
  });
}

function adminCreateTerm_(payload, admin) {
  const year = Number(payload.startYear);
  if (!Number.isInteger(year) || year < 2020 || year > 2100) fail_("INPUT", "起始年份不正確");
  const pad = value => String(value % 100).padStart(2, "0");
  const term = {
    term_id: `T${pad(year)}${pad(year + 1)}`, name: `${year}-${year + 1}年度`,
    start_date: `${year}-07-01`, end_date: `${year + 1}-06-30`, status: "active"
  };
  return withLock_(() => {
    if (rows_("Terms").some(row => row.term_id === term.term_id) || termForDate_(term.start_date) || termForDate_(term.end_date)) {
      fail_("CONFLICT", "這個年度已存在");
    }
    insert_("Terms", term);
    if (payload.copyFrom) {
      const source = byId_("Terms", "term_id", payload.copyFrom, "來源年度");
      saveRoles_(term.term_id, rows_("MemberRoles").filter(row => row.term_id === source.term_id)
        .map(row => ({ memberId: row.member_id, position: row.position || "會員", sortOrder: Number(row.sort_order) || 999 })));
    }
    audit_("create_term", admin.name, term.name, String(payload.copyFrom || ""));
    return { message: `已建立 ${term.name}`, termId: term.term_id };
  });
}

function adminSaveRoles_(payload, admin) {
  if (!Array.isArray(payload.roles) || !payload.roles.length || payload.roles.length > 300) fail_("INPUT", "職位資料不正確");
  return withLock_(() => {
    const term = byId_("Terms", "term_id", payload.termId, "年度");
    const ids = {};
    rows_("Members").forEach(row => { ids[row.member_id] = true; });
    const roles = payload.roles.map(item => {
      const memberId = String((item && item.memberId) || "");
      if (!has_(ids, memberId)) fail_("INPUT", "找不到指定的會員");
      const sortOrder = Number(item.sortOrder);
      if (!Number.isInteger(sortOrder) || sortOrder < 1 || sortOrder > 999) fail_("INPUT", "順序必須是 1 到 999");
      return { memberId, position: text_(item.position, 50, "職位"), sortOrder };
    });
    const changed = saveRoles_(term.term_id, roles);
    audit_("save_roles", admin.name, term.name, `${changed} 筆異動`);
    return { message: `已儲存，共 ${changed} 筆異動` };
  });
}

function saveRoles_(termId, roles) {
  const existing = roleMap_(termId);
  const added = [];
  let changed = 0;
  roles.forEach(item => {
    const role = existing[item.memberId];
    if (!role) added.push({ term_id: termId, member_id: item.memberId, position: item.position, sort_order: item.sortOrder });
    else if (role.position !== item.position || Number(role.sort_order) !== item.sortOrder) {
      update_("MemberRoles", role, { position: item.position, sort_order: item.sortOrder });
      changed++;
    }
  });
  insertAll_("MemberRoles", added);
  return changed + added.length;
}

/* ───────────── 管理：報表 ───────────── */

function adminReport_(payload) {
  const term = payload.termId ? byId_("Terms", "term_id", payload.termId, "年度") : termForDate_(today_()) || rows_("Terms")[0];
  if (!term) return { term: null, events: [], members: [] };
  const roles = roleMap_(term.term_id);
  const members = {};
  rows_("Members").forEach(row => { members[row.member_id] = row; });
  const held = heldEvents_(term.term_id);
  const heldIds = {};
  held.forEach(row => { heldIds[row.event_id] = true; });
  const byMember = {};
  rows_("Attendance").filter(row => has_(heldIds, row.event_id)).forEach(row => {
    (byMember[row.member_id] = byMember[row.member_id] || []).push(row);
  });
  return {
    term: { term_id: term.term_id, name: term.name },
    events: held.map(event => ({
      event_id: event.event_id, name: event.name, event_date: event.event_date,
      guests: guestsOf_(event.event_id, members).map(({ name, type, host_name }) => ({ name, type, host_name })),
      registered: rows_("EventRegistrations").filter(row => row.event_id === event.event_id && row.status === "registered").map(row => row.member_id)
    })),
    members: Object.values(members).filter(row => row.status === "active" || byMember[row.member_id]).map(row => {
      const records = byMember[row.member_id] || [];
      const attended = {};
      records.forEach(record => {
        attended[record.event_id] = { at: record.checkin_at, source: record.source, guests: Number(record.guest_count) || 0, note: record.note || "", position: record.role_snapshot };
      });
      return {
        member_id: row.member_id, name: displayName_(row), position: (roles[row.member_id] || {}).position || "會員",
        sort_order: order_(roles[row.member_id]), attended,
        // 入會前的活動不計入缺席；若實際有出席仍算一場
        eligible: held.filter(event => eligible_(row, event) || attended[event.event_id]).map(event => event.event_id)
      };
    }).sort(byOrder_)
  };
}

function adminSyncRecords_(payload, admin) {
  return withLock_(() => {
    const count = syncRecords_();
    audit_("sync_records", admin.name, "AttendanceRecords", `${count} 筆`);
    return { message: `已更新試算表的 AttendanceRecords，共 ${count} 筆` };
  });
}

/** 重建給人看的出席明細分頁。關閉活動時會自動執行。 */
function syncRecords_() {
  const events = {};
  rows_("Events").forEach(row => { events[row.event_id] = row; });
  const members = {};
  rows_("Members").forEach(row => { members[row.member_id] = row; });
  const guests = {};
  rows_("Guests").forEach(row => {
    const key = `${row.event_id}|${row.host_member_id}`;
    (guests[key] = guests[key] || []).push(row.name);
  });
  const records = rows_("Attendance").map(row => {
    const event = events[row.event_id] || {};
    return {
      recorded_at: now_(), event_date: event.event_date || "", event_name: event.name || "", term_id: event.term_id || "",
      member_id: row.member_id, member_name: members[row.member_id] ? displayName_(members[row.member_id]) : row.name_snapshot,
      role: row.role_snapshot, source: row.source, checkin_at: row.checkin_at, guest_count: Number(row.guest_count) || 0,
      guest_names: (guests[`${row.event_id}|${row.member_id}`] || []).join("、"), note: row.note,
      attendance_id: row.attendance_id, event_id: row.event_id
    };
  }).sort((a, b) => String(a.event_date).localeCompare(String(b.event_date)) || String(a.checkin_at).localeCompare(String(b.checkin_at)));
  const sheet = table_("AttendanceRecords").sheet;
  if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).clearContent();
  delete CTX.tables.AttendanceRecords;
  insertAll_("AttendanceRecords", records);
  return records.length;
}

/* ───────────── 管理：裝置、管理員、稽核 ───────────── */

function adminCreateDevice_(payload, admin) {
  const name = text_(payload.name, 40, "裝置名稱");
  const days = Number(oneOf_(String(payload.days), ["1", "30", "180"], "有效期限"));
  const code = createGrant_("pair", { name, days, by: admin.name }, 10);
  audit_("create_pair_code", admin.name, name, `${days} 天`);
  return { code, message: "配對連結 10 分鐘內有效，限用一次" };
}

function adminRevokeDevice_(payload, admin) {
  return withLock_(() => {
    const device = byId_("Devices", "device_id", payload.deviceId, "裝置");
    update_("Devices", device, { status: "revoked" });
    audit_("revoke_device", admin.name, device.name, "");
    return { message: `已撤銷「${device.name}」` };
  });
}

function adminCreateInvite_(payload, admin) {
  const role = oneOf_(payload.role, Object.keys(ROLE_LEVEL), "角色");
  const code = createGrant_("invite", { role, by: admin.name }, 1440);
  audit_("create_invite", admin.name, role, "");
  return { code, message: "邀請碼 24 小時內有效，限用一次" };
}

function adminUpdateAdmin_(payload, admin) {
  const role = oneOf_(payload.role, Object.keys(ROLE_LEVEL), "角色");
  const status = oneOf_(payload.status, ["active", "revoked"], "狀態");
  return withLock_(() => {
    const target = byId_("Admins", "admin_id", payload.adminId, "管理員");
    const remaining = rows_("Admins").filter(row => row.status === "active" && row.role === "owner" && row.admin_id !== target.admin_id);
    if (!remaining.length && !(role === "owner" && status === "active")) fail_("CONFLICT", "至少要保留一位擁有者");
    update_("Admins", target, { role, status });
    audit_("update_admin", admin.name, target.name, `${role} ${status}`);
    return { message: "管理員權限已更新" };
  });
}

function adminAuditLog_() {
  return {
    logs: rows_("AuditLogs").slice(-200).reverse()
      .map(({ action, actor, target, details, created_at }) => ({ action, actor, target, details, created_at }))
  };
}

/* ───────────── 領域規則 ───────────── */

function openEvent_() { return rows_("Events").find(row => row.status === "open") || null; }

function requireOpenEvent_() { return openEvent_() || fail_("CONFLICT", "目前沒有開放簽到的活動"); }

function boundMember_(sub) {
  return rows_("Members").find(row => row.line_user_id && row.line_user_id === sub && row.status === "active") || null;
}

function requireMember_(user) { return boundMember_(user.sub) || fail_("FORBIDDEN", "您的 LINE 帳號尚未綁定有效會員"); }

/** 當天活動結束後就不再收報名 */
function canRegister_(event, today) {
  if (event.status === "archived" || String(event.event_date) < today) return false;
  return event.status === "open" || !rows_("Attendance").some(row => row.event_id === event.event_id);
}

/** 真正舉辦過的活動：日期已到，且有人簽到或正在簽到。未來活動與取消的活動不會被算成缺席。 */
function heldEvents_(termId) {
  const today = today_();
  const attended = {};
  rows_("Attendance").forEach(row => { attended[row.event_id] = true; });
  return rows_("Events").filter(row =>
    row.term_id === termId && (attended[row.event_id] || (row.status === "open" && row.event_date <= today))).sort(byDate_);
}

function eligible_(member, event) { return !member.join_date || member.join_date <= event.event_date; }

function termForDate_(date) {
  return rows_("Terms").find(row => row.start_date && row.end_date && date >= row.start_date && date <= row.end_date) || null;
}

function roleMap_(termId) {
  const map = {};
  rows_("MemberRoles").forEach(row => { if (row.term_id === termId && !map[row.member_id]) map[row.member_id] = row; });
  return map;
}

function position_(termId, memberId) { return (roleMap_(termId)[memberId] || {}).position || "會員"; }

function order_(role) { return role ? Number(role.sort_order) || 999 : 999; }

function byOrder_(a, b) { return a.sort_order - b.sort_order || a.name.localeCompare(b.name, "zh-Hant"); }

function byDate_(a, b) { return String(a.event_date).localeCompare(String(b.event_date)); }

function publicEvent_(row) {
  return {
    event_id: row.event_id, term_id: row.term_id, name: row.name, event_date: row.event_date, status: row.status,
    checkin_mode: isOnsite_(row) ? "onsite" : "open"
  };
}

function joinName_(chinese, english) { return [chinese, english].filter(Boolean).join(" "); }

function displayName_(member) { return joinName_(member.chinese_name, member.english_name) || member.name || ""; }

function normalize_(value) { return String(value || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase(); }

function nameMatches_(member, name) {
  const target = normalize_(name);
  return Boolean(target) && [member.name, member.chinese_name, displayName_(member)].some(value => normalize_(value) === target);
}

function suggestMember_(name) {
  const matches = rows_("Members").filter(row => row.status === "active" && !row.line_user_id && nameMatches_(row, name));
  return matches.length === 1 ? matches[0].member_id : "";
}

function nextMemberId_() {
  const max = rows_("Members").reduce((value, row) => Math.max(value, Number(String(row.member_id).replace(/\D/g, "")) || 0), 0);
  return memberId_(max + 1);
}

function memberId_(number) { return `M${String(number).padStart(4, "0")}`; }

/* ───────────── 資料存取：同一次請求內每張表只讀一次 ───────────── */

let CTX = null;

function table_(name) {
  if (!CTX) CTX = { spreadsheet: SpreadsheetApp.openById(property_("SPREADSHEET_ID")), tables: {} };
  if (!CTX.tables[name]) {
    const sheet = CTX.spreadsheet.getSheetByName(name);
    if (!sheet) throw new Error(`缺少資料表 ${name}，請執行 setup()`);
    const values = sheet.getDataRange().getValues();
    const headers = values[0].map(String);
    const rows = [];
    values.slice(1).forEach((cells, index) => {
      if (!cells.some(cell => cell !== "")) return;
      const row = {};
      headers.forEach((header, column) => { row[header] = fromCell_(header, cells[column]); });
      Object.defineProperty(row, "_row", { value: index + 2 }); // 不可列舉，不會誤傳到前端
      rows.push(row);
    });
    CTX.tables[name] = { sheet, headers, rows };
  }
  return CTX.tables[name];
}

function rows_(name) { return table_(name).rows; }

function byId_(name, key, value, label) {
  const id = String(value || "");
  return (id && rows_(name).find(row => String(row[key]) === id)) || fail_("INPUT", `找不到指定的${label}`);
}

function insert_(name, record) { insertAll_(name, [record]); }

function insertAll_(name, records) {
  if (!records.length) return;
  const { sheet, headers } = table_(name);
  const values = records.map(record => headers.map(header => toCell_(record[header])));
  const start = sheet.getLastRow() + 1;
  const shortage = start + values.length - 1 - sheet.getMaxRows();
  if (shortage > 0) sheet.insertRowsAfter(sheet.getMaxRows(), shortage);
  sheet.getRange(start, 1, values.length, headers.length).setValues(values);
  delete CTX.tables[name];
}

function update_(name, row, changes) {
  const { sheet, headers } = table_(name);
  Object.keys(changes).forEach(key => {
    const column = headers.indexOf(key);
    if (column < 0) throw new Error(`${name} 缺少欄位 ${key}，請執行 setup()`);
    if (row[key] === changes[key]) return;
    sheet.getRange(row._row, column + 1).setValue(toCell_(changes[key]));
    row[key] = changes[key];
  });
}

function remove_(name, targets) {
  const { sheet } = table_(name);
  targets.map(row => row._row).sort((a, b) => b - a).forEach(index => sheet.deleteRow(index));
  delete CTX.tables[name];
}

/** 文字一律以純文字寫入：公式不會被執行，像「1/2」的內容也不會被改成日期。 */
function toCell_(value) {
  if (value == null || value === "") return "";
  return typeof value === "string" ? `'${value}` : value;
}

function fromCell_(header, value) {
  if (Object.prototype.toString.call(value) === "[object Date]") {
    return /_date$/.test(header) ? Utilities.formatDate(value, "Asia/Taipei", "yyyy-MM-dd") : value.toISOString();
  }
  if (typeof value === "string" && /_date$/.test(header) && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    return Utilities.formatDate(new Date(value), "Asia/Taipei", "yyyy-MM-dd");
  }
  return typeof value === "number" && !/^(sort_order|guest_count)$/.test(header) ? String(value) : value;
}

function withLock_(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) fail_("RATE", "目前較多人同時操作，請再按一次");
  try {
    if (CTX) CTX.tables = {}; // 等鎖期間資料可能已變動，重新讀取
    const result = work();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function audit_(action, actor, target, details) {
  insert_("AuditLogs", {
    log_id: id_("LG"), action, actor: String(actor).slice(0, 80), target: String(target).slice(0, 200),
    details: String(details || "").slice(0, 300), created_at: now_()
  });
}

/* ───────────── 密碼學與一次性授權 ───────────── */

function hmac_(purpose, message) {
  // purpose 分隔用途，QR 碼、工作階段、簽到票無法互相冒用
  const bytes = Utilities.computeHmacSha256Signature(`${purpose}|${message}`, property_("SIGNING_SECRET"), Utilities.Charset.UTF_8);
  return base64Url_(bytes);
}

function sign_(purpose, data) {
  const body = base64Url_(Utilities.newBlob(JSON.stringify(data)).getBytes());
  return `${body}.${hmac_(purpose, body)}`;
}

function verify_(purpose, token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 2 || !secureEqual_(hmac_(purpose, parts[0]), parts[1])) return null;
  const data = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString("UTF-8"));
  return data.exp > Date.now() ? data : null;
}

function peekJwt_(token) {
  if (token.length > 4000 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null;
  try {
    return JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(token.split(".")[1])).getDataAsString("UTF-8"));
  } catch (error) { return null; }
}

function randomCode_() { return hash_([1, 2, 3].map(() => Utilities.getUuid()).join("")); }

function hash_(value) {
  return base64Url_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8));
}

function base64Url_(bytes) { return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, ""); }

function secureEqual_(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

/** 一次性授權碼只存雜湊值，順手清掉過期的。 */
function createGrant_(kind, data, minutes) {
  const properties = PropertiesService.getScriptProperties();
  const all = properties.getProperties();
  Object.keys(all).filter(key => key.startsWith("GRANT_") && !(JSON.parse(all[key]).exp > Date.now()))
    .forEach(key => properties.deleteProperty(key));
  const code = randomCode_();
  properties.setProperty(`GRANT_${kind}_${hash_(code)}`, JSON.stringify(Object.assign({ exp: Date.now() + minutes * 60000 }, data)));
  return code;
}

function redeemGrant_(kind, code) {
  const key = `GRANT_${kind}_${hash_(String(code || "").trim())}`;
  const properties = PropertiesService.getScriptProperties();
  const value = properties.getProperty(key);
  if (!value) return null;
  properties.deleteProperty(key);
  const grant = JSON.parse(value);
  return grant.exp > Date.now() ? grant : null;
}

function throttle_(key, limit, seconds) {
  const cache = CacheService.getScriptCache();
  const bucket = `rate:${hash_(key).slice(0, 20)}:${Math.floor(Date.now() / 1000 / seconds)}`;
  const count = Number(cache.get(bucket) || 0) + 1;
  if (count > limit) fail_("RATE", "操作過於頻繁，請稍後再試");
  cache.put(bucket, String(count), seconds);
}

/* ───────────── 驗證與工具 ───────────── */

function fail_(code, message) {
  const error = new Error(message);
  error.apiCode = code;
  throw error;
}

function text_(value, maxLength, label) {
  if (value != null && typeof value !== "string") fail_("INPUT", `${label || "文字"}格式不正確`);
  // 移除控制字元、零寬字元與會讓文字反向顯示的字元（可用來偽造姓名）
  const text = String(value || "").normalize("NFC").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").trim();
  if (label && !text) fail_("INPUT", `請填寫${label}`);
  if (text.length > maxLength) fail_("INPUT", `${label || "文字"}不可超過 ${maxLength} 字`);
  return text;
}

function date_(value, label, optional) {
  const text = String(value || "");
  if (!text && optional) return "";
  const parsed = new Date(`${text}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) {
    fail_("INPUT", `${label}不正確`);
  }
  return text;
}

function oneOf_(value, allowed, label) {
  return allowed.includes(value) ? value : fail_("INPUT", `${label}不正確`);
}

function property_(name) {
  const value = PropertiesService.getScriptProperties().getProperty(name);
  if (!value) throw new Error(`尚未設定指令碼屬性 ${name}`);
  return value;
}

function has_(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }

function id_(prefix) { return `${prefix}-${Utilities.getUuid()}`; }

function now_() { return new Date().toISOString(); }

function today_() { return Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd"); }

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
