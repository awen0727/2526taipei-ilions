/** LINE 對話。一對一與群組都用「回覆」，不占訊息額度。 */
import { all, audit, byLabel, fail, first, fullName, honor, nick, now, run, setting, taipei, text, today } from "./util.js";
import { adminOf, can, liffUrl, memberOf } from "./auth.js";
import { exactMatch, memberReply, partyText, regOpen, replyOf, requireEvent, resolveApplication, totals, upcoming } from "./core.js";
import { birthdayCard, bubble, button, eventCard, heading, line, link, mapUrl, post, say, timeText, title } from "./flex.js";
import { missing, questionsOf, readAnswers, tally, tallyText } from "./form.js";
import { birthdayPeople, claim, notifyAdmins, release, replyLine } from "./line.js";

const NONE = "目前沒有近期活動。";
const COMMANDS = {
  活動: "活動", 報名: "活動", 簽到: "簽到", 行事曆: "行事曆", 我的報名: "我的報名", 查詢: "我的報名", 出席紀錄: "出席紀錄", 出席: "出席紀錄", 地點: "地點", 地址: "地點", 停車: "地點", 費用: "地點", 服裝: "地點",
  聯絡管理者: "聯絡管理者", 功能: "功能", 選單: "功能", 本月壽星: "本月壽星", 本月預告: "本月預告", 報名狀況: "報名狀況", 參加名單: "參加名單", 名單: "參加名單", 綁定群組: "綁定群組", 解除群組: "解除群組",
  今日簽到: "今日簽到", 訂餐人數: "訂餐人數", 未回覆: "未回覆", 待審核: "待審核", 管理: "功能"
};
const parse = value => {
  const match = String(value).trim().match(/^([@＠]?)\s*(\S+)(?:[\s　]+(.+))?$/s);
  return match && Object.hasOwn(COMMANDS, match[2]) ? { at: Boolean(match[1]), name: COMMANDS[match[2]], rest: match[3] || "" } : null;
};
const say1 = (label, command = label) => ({ type: "message", label, text: command });

export async function webhook(env, body) {
  for (const event of body.events || []) {
    try {
      const replies = await handle(env, event);
      if (replies && event.replyToken) await replyLine(env, event.replyToken, replies);
    } catch (error) {
      if (error.code && error.code !== "LINE" && event.replyToken && event.source?.type === "user") await replyLine(env, event.replyToken, say(error.message)).catch(() => {});
      else console.error(error.stack);
    }
  }
}

function handle(env, event) {
  const groupId = event.source?.groupId || event.source?.roomId;
  return groupId ? group(env, event, groupId) : single(env, event, event.source?.userId);
}

/* ---------- 一對一 ---------- */
async function single(env, event, userId) {
  if (!userId) return null;
  const [member, admin] = await Promise.all([memberOf(env, userId), adminOf(env, userId)]);
  const context = { env, member, admin, userId };
  if (event.type === "postback") return postback(context, String(event.postback.data).split("|"));
  if (event.type === "follow") return welcome(context);
  if (event.type !== "message") return null;
  const command = event.message.type === "text" ? parse(event.message.text) : null;
  if (!command || command.name === "功能") return help(context, Boolean(command));
  if (ADMIN[command.name] && admin) return ADMIN[command.name](context);
  if (["綁定群組", "解除群組"].includes(command.name)) return say(`請在 LINE 群組內輸入「＠${command.name}」。`);
  if (["本月壽星", "本月預告"].includes(command.name)) return say("壽星名單只能在群組查詢。");
  if (command.name === "聯絡管理者") return contact(env);
  if (!MEMBER[command.name]) return help(context, false);
  return member ? MEMBER[command.name](context) : needBind(env);
}

const needBind = env => bubble("請先確認身分", [title("請先確認會員身分"), line("只需要做一次。有收到邀請連結的會員，請直接點開連結。")], [button(link("確認身分", liffUrl(env)), true)]);

async function welcome({ env, member, admin }) {
  const greeting = await setting(env, "welcome") || "歡迎加入群愛獅子會 iLions。";
  return member ? [say(`${honor(member)}您好\n${greeting}`), await help({ env, member, admin }, true)].flat() : [say(greeting), needBind(env)];
}

function help({ member, admin, env }, known) {
  if (!member && !admin) return needBind(env);
  const quick = [say1("活動報名", "活動"), say1("我的報名"), say1("行事曆"), say1("地點與費用", "地點"), say1("出席紀錄"), say1("聯絡管理者")];
  if (admin) quick.push(say1("訂餐人數"), say1("今日簽到"), say1("未回覆"), ...(can(admin, "members") ? [say1("待審核")] : []), link("管理後台", liffUrl(env, "?view=admin")));
  return say(known ? "請選擇要使用的功能：" : "不好意思，我看不懂這句話。\n請按下方按鈕選擇功能，或輸入「聯絡管理者」。", quick);
}

async function contact(env) {
  const [name, number] = await Promise.all([setting(env, "contact_name"), setting(env, "contact_phone")]);
  return number ? bubble("聯絡管理者", [heading("聯絡管理者"), title(name || "管理者"), line(number)], [button(link("撥打電話", `tel:${number.replace(/[^\d+]/g, "")}`), true)]) : say("請直接在群組詢問管理者。");
}

const MEMBER = {
  async 活動({ env, member }) {
    const events = await upcoming(env, 3);
    if (!events.length) return say(NONE);
    return Promise.all(events.map(async event => eventCard(event, "近期活動", { url: liffUrl(env), reply: await replyOf(env, event.event_id, member.member_id), chat: true })));
  },
  async 我的報名({ env, member }) {
    const rows = await Promise.all((await upcoming(env)).map(async event => ({ event, reply: await replyOf(env, event.event_id, member.member_id) })));
    if (!rows.length) return say(NONE);
    return say(rows.map(({ event, reply }) => `${timeText(event.start_at)}\n${event.title}\n→ ${!reply ? "尚未回覆" : reply.going ? `已報名，${partyText(reply)}` : "不克出席"}`).join("\n\n"), [say1("修改報名", "活動")]);
  },
  async 行事曆({ env }) {
    const events = await upcoming(env);
    return say(events.length ? `活動行事曆\n\n${events.map(event => `${timeText(event.start_at)}\n${event.title}${event.location ? `\n${event.location}` : ""}`).join("\n\n")}` : NONE);
  },
  async 地點({ env }) {
    const [event] = await upcoming(env, 1);
    return event ? info(event) : say(NONE);
  },
  參加名單: ({ env }) => goingList(env),
  async 出席紀錄({ env, member }) {
    const rows = await all(env, "SELECT e.title, e.start_at, a.checkin_at FROM events e LEFT JOIN attendance a ON a.event_id = e.event_id AND a.member_id = ? WHERE e.status = 'active' AND e.start_at < ? ORDER BY e.start_at DESC", member.member_id, today());
    if (!rows.length) return say("目前還沒有出席紀錄。");
    return say(`出席 ${rows.filter(row => row.checkin_at).length} 場，共 ${rows.length} 場\n\n${rows.slice(0, 10).map(row => `${row.checkin_at ? "✓" : "－"} ${timeText(row.start_at).slice(0, -5)} ${row.title}`).join("\n")}`);
  },
  async 簽到({ env, member }) {
    const event = (await upcoming(env, 3)).find(item => item.start_at.slice(0, 10) === today());
    if (!event) return say("今天沒有活動。活動當天請掃描現場的 QR Code 簽到。");
    const row = await first(env, "SELECT checkin_at FROM attendance WHERE event_id = ? AND member_id = ?", event.event_id, member.member_id);
    return say(row ? `您已在 ${row.checkin_at.slice(11, 16)} 完成簽到。` : `${event.title}\n到現場後，請用 LINE 掃描 QR Code 簽到。`);
  }
};

/** 誰會參加。是否列出姓名，依後台「顯示參加名單」的設定。 */
async function goingList(env) {
  const [event] = await upcoming(env, 1);
  if (!event) return say(NONE);
  const rows = await all(env, "SELECT m.name, m.english, r.adults + r.children more FROM registrations r JOIN members m USING (member_id) WHERE r.event_id = ? AND r.going = 1 AND m.active = 1 ORDER BY r.updated_at", event.event_id);
  const head = `${event.title}\n${timeText(event.start_at)}\n${rows.length} 位獅友參加，連同親友共 ${rows.reduce((sum, row) => sum + 1 + row.more, 0)} 位`;
  if (!rows.length || (await setting(env, "show_names")) !== "on") return say(head);
  return say(text(`${head}\n\n${rows.map((row, i) => `${i + 1}. ${nick(row, rows)}${row.more ? ` +${row.more}` : ""}`).join("\n")}`, 5000));
}

function info(event) {
  const rows = [["地點", [event.location, event.address].filter(Boolean).join("\n")], ["費用", event.fee], ["服裝", event.dress], ["停車", event.parking], ["備註", event.note]].filter(([, value]) => value);
  const buttons = [];
  if (event.address || event.location) buttons.push(button(link("開啟地圖導航", mapUrl(event)), true));
  if (event.link_url) buttons.push(button(link("活動照片與資料", event.link_url)));
  return bubble(`${event.title} 活動資訊`, [title(event.title), line(timeText(event.start_at)), ...(rows.length ? rows.flatMap(([label, value]) => [heading(label), line(value)]) : [line("詳細資訊尚未公布。")])], buttons);
}

const STEPS = [["adults", "攜伴大人有幾位？"], ["children", "小孩有幾位？"], ["vegetarian", "全部有幾位吃素？"]];
function ask(event, step, reply) {
  const [field, question] = STEPS[step];
  const max = field === "vegetarian" ? Math.min(12, reply.total) : 12;
  return say(question, Array.from({ length: max + 1 }, (_, n) => post(`${n} 位`, `set|${event.event_id}|${step}|${n}`)));
}

async function postback(context, [action, eventId, a, b]) {
  const { env, member } = context;
  if (["approve", "reg"].includes(action)) return adminPostback(context, action, eventId, a);
  if (!["yes", "no", "edit", "set", "info"].includes(action)) return null;
  if (!member) return needBind(env);
  const event = await requireEvent(env, eventId);
  if (action === "info") return info(event);
  if (!regOpen(event)) return say("報名已截止，如需異動請聯絡管理者。", [say1("聯絡管理者")]);
  const before = await replyOf(env, eventId, member.member_id);
  const current = before?.going ? before : { adults: 0, children: 0, vegetarian: 0, total: 1 };
  const notice = value => notifyAdmins(env, "events", `${event.title}\n${fullName(member)}：${value.going ? `報名，${partyText(value)}` : "不克出席"}`);
  if (action === "no") {
    const value = await memberReply(env, event, member, { going: false });
    if (!before || before.going) await notice(value);
    return say(`${event.title}\n已回覆不克出席，謝謝您告知。`, regOpen(event) ? [post("改為參加", `yes|${eventId}`)] : []);
  }
  if (action === "yes") {
    // 先完成本人的報名，後續問題沒答完也不會漏掉
    const value = before?.going ? before : await memberReply(env, event, member, { going: true });
    if (!before?.going) await notice(value);
    return say(`${event.title}\n已為您報名，${partyText(value)}。\n\n有親友同行，或有人吃素嗎？`, [post("只有我，葷食", `set|${eventId}|only|0`), post("有同行或吃素", `edit|${eventId}`)]);
  }
  if (action === "edit") return ask(event, 0, current);
  if (a === "only") return done(env, member, event, await memberReply(env, event, member, { going: true }));
  const step = Number(a);
  if (!STEPS[step] || !before?.going) fail("INPUT", "請先按「我會參加」");
  const next = { ...current, going: true, [STEPS[step][0]]: Number(b) };
  next.vegetarian = Math.min(next.vegetarian, 1 + next.adults + next.children);
  const value = await memberReply(env, event, member, next);
  if (step < 2) return ask(event, step + 1, value);
  await notice(value);
  return done(env, member, event, value);
}

/** 餐點、尺寸等項目在聊天室不好填，報名完成後請會員到網頁補上。 */
async function done(env, member, event, value) {
  const questions = await questionsOf(env, event.event_id);
  const row = questions.length && await first(env, "SELECT answers FROM answers WHERE event_id = ? AND member_id = ?", event.event_id, member.member_id);
  const todo = questions.length ? missing(questions, readAnswers(questions, JSON.parse(row?.answers || "{}"), value.total)) : [];
  return card(event, value, todo, liffUrl(env));
}
const card = (event, value, todo, url) => bubble(`報名完成，${partyText(value)}`, [heading("報名完成"), title(event.title), line(timeText(event.start_at)), line(partyText(value), { weight: "bold", color: "#004999" }), line(`本人 1 位、攜伴大人 ${value.adults} 位、小孩 ${value.children} 位`, { size: "sm" }), ...(todo.length ? [line(`還要請您選：${todo.join("、")}`, { weight: "bold", color: "#C8233F" })] : [])],
  [...(todo.length ? [button(link("填寫登記項目", url), true)] : []), button(post("修改同行人數", `edit|${event.event_id}`)), button(post("地點、費用、停車", `info|${event.event_id}`))]);

/* ---------- 管理者一對一 ---------- */
const ADMIN = {
  async 訂餐人數({ env, admin }) {
    const [event] = await upcoming(env, 1);
    if (!event) return say(NONE);
    const sum = await totals(env, event.event_id);
    const silent = (await silentOf(env, event)).length;
    const stats = await tally(env, event.event_id, await questionsOf(env, event.event_id));
    const buttons = can(admin, "events") ? [button(post(event.reg_status === "open" ? "關閉報名" : "開放報名", `reg|${event.event_id}|${event.reg_status === "open" ? "closed" : "open"}`)), button(say1("看未回覆名單", "未回覆"))] : [button(say1("看未回覆名單", "未回覆"))];
    return bubble(`${event.title} 共 ${sum.total} 位`, [heading("訂餐人數"), title(event.title), line(timeText(event.start_at)), line(`共 ${sum.total} 位`, { size: "xxl", weight: "bold", color: "#004999" }),
      line(`會員 ${sum.members}、攜伴大人 ${sum.adults}、小孩 ${sum.children}`), line(`素食 ${sum.vegetarian} 位`), ...stats.filter(row => !row.free).map(row => line(tallyText(row))), line(`不克出席 ${sum.declined} 位，尚未回覆 ${silent} 位`)], buttons);
  },
  async 今日簽到({ env }) {
    const event = (await upcoming(env, 3)).find(item => item.start_at.slice(0, 10) === today());
    if (!event) return say("今天沒有活動。");
    const rows = await all(env, "SELECT m.name, m.english, a.checkin_at FROM attendance a JOIN members m USING (member_id) WHERE a.event_id = ? ORDER BY a.checkin_at DESC", event.event_id);
    return say(`${event.title}\n已簽到 ${rows.length} 位，報名 ${(await totals(env, event.event_id)).members} 位會員${rows.length ? `\n\n最近簽到\n${rows.slice(0, 10).map(row => `${row.checkin_at.slice(11, 16)} ${fullName(row)}`).join("\n")}` : ""}`, [say1("重新整理", "今日簽到")]);
  },
  async 未回覆({ env }) {
    const [event] = await upcoming(env, 1);
    if (!event) return say(NONE);
    const rows = await silentOf(env, event);
    return say(text(`${event.title}\n尚未回覆 ${rows.length} 位${rows.length ? `\n\n${rows.slice(0, 200).map(row => fullName(row)).join("\n")}` : ""}`, 5000));
  },
  async 待審核({ env, admin }) {
    if (!can(admin, "members")) return say("待審核需要會籍管理權限。");
    const rows = await all(env, "SELECT * FROM applications WHERE status = 'pending' ORDER BY created_at LIMIT 5");
    if (!rows.length) return say("目前沒有待審核的申請。");
    return Promise.all(rows.map(async row => {
      const match = await exactMatch(env, row);
      return bubble(`待審核：${row.name}`, [heading("待審核"), title(row.name), line(`LINE 名稱：${row.line_name || "未提供"}`), line(`手機：${row.phone}`), line(match ? "姓名、手機都與名冊相符。核准前請確認是本人。" : "與名冊不完全相符，請到後台核對。", { size: "sm" })],
        [match ? button(post("核准", `approve|${row.application_id}|${match.member_id}`), true) : button(link("到後台處理", liffUrl(env, "?view=admin")), true)]);
    }));
  }
};
const silentOf = async (env, event) => (await all(env, `SELECT m.name, m.english FROM members m WHERE m.active = 1
  AND NOT EXISTS (SELECT 1 FROM registrations r WHERE r.member_id = m.member_id AND r.event_id = ?1)`, event.event_id)).sort(byLabel);

async function adminPostback({ env, admin }, action, target, value) {
  if (action === "approve") {
    if (!can(admin, "members")) return say("您沒有這項權限。");
    const application = await resolveApplication(env, admin, target, value);
    await audit(env, admin.name, "核准綁定", `${application.name}（LINE）`);
    return say(`已核准 ${application.name}。`, [say1("繼續審核", "待審核")]);
  }
  if (!can(admin, "events") || !["open", "closed"].includes(value)) return say("您沒有這項權限。");
  const event = await requireEvent(env, target);
  await run(env, "UPDATE events SET reg_status = ? WHERE event_id = ?", value, target);
  await audit(env, admin.name, value === "open" ? "開放報名" : "關閉報名", `${event.title}（LINE）`);
  return say(`${event.title}\n報名已${value === "open" ? "開放" : "關閉"}。`);
}

/* ---------- 群組 ---------- */
async function group(env, event, groupId) {
  if (event.type === "leave") { await run(env, "DELETE FROM line_groups WHERE group_id = ?", groupId); return null; }
  if (event.type === "join") return say("各位獅友好，我是群愛獅子會小幫手。\n請管理者輸入「＠綁定群組 群組名稱」，再到後台啟用。");
  const row = await first(env, "SELECT * FROM line_groups WHERE group_id = ?", groupId);
  const enabled = row?.status === "enabled";
  if (event.type === "memberJoined") return enabled ? say(`歡迎新夥伴加入！\n${await setting(env, "welcome") || "請先點連結確認會員身分，就能報名活動。"}\n${liffUrl(env)}`) : null;
  if (event.type !== "message") return null;
  const command = event.message.type === "text" ? parse(event.message.text) : null;
  if (command?.at) {
    if (command.name === "綁定群組") {
      const name = text(command.rest, 40) || row?.name || "未命名群組";
      await run(env, "INSERT INTO line_groups (group_id, name, updated_at) VALUES (?, ?, ?) ON CONFLICT (group_id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at", groupId, name, now());
      return say(enabled ? "群組名稱已更新。" : "群組已登記，請管理者到後台「設定」啟用。");
    }
    if (enabled) {
      if (command.name === "解除群組") {
        if (!can(await adminOf(env, event.source.userId || ""), "events")) return say("只有管理者可以解除群組。");
        await run(env, "UPDATE line_groups SET status = 'disabled', updated_at = ? WHERE group_id = ?", now(), groupId);
        return say("已停用本群組的小幫手功能。");
      }
      const reply = GROUP[command.name] && await GROUP[command.name](env);
      if (reply) return reply;
    }
  }
  return enabled ? groupNotice(env, event, groupId) : null;
}

const GROUP = {
  async 活動(env) {
    const [events, sums] = [await upcoming(env, 3), await totals(env)];
    return events.length ? events.map(event => eventCard(event, "近期活動", { url: liffUrl(env), members: sums[event.event_id].members })) : say(NONE);
  },
  行事曆: env => MEMBER.行事曆({ env }),
  地點: env => MEMBER.地點({ env }),
  聯絡管理者: env => contact(env),
  簽到: () => say("活動當天到現場後，請用 LINE 掃描 QR Code 簽到。"),
  async 報名狀況(env) {
    const [event] = await upcoming(env, 1);
    if (!event) return say(NONE);
    const [sum, silent] = await Promise.all([totals(env, event.event_id), silentOf(env, event)]);
    return say(`${event.title}\n${sum.members} 位會員報名，連同親友共 ${sum.total} 位\n還有 ${silent.length} 位未回覆\n\n還沒回覆的獅友請點：\n${liffUrl(env)}`);
  },
  參加名單: env => goingList(env),
  async 本月預告(env) { return await monthCard(env) || say("本月沒有活動，也沒有壽星資料。"); },
  async 本月壽星(env) {
    const month = Number(today().slice(5, 7));
    const rows = await monthStars(env);
    return say(rows.length ? `${month} 月壽星\n${rows.map(row => `${row.birthday}　${fullName(row)}`).join("\n")}\n\n祝生日快樂！` : `${month} 月沒有壽星資料。`);
  },
  功能: () => say("群組可用功能\n＠活動：近期活動與報名\n＠行事曆：所有近期活動\n＠地點：地點、費用、停車\n＠報名狀況：報名與未回覆人數\n＠參加名單：下一場有誰參加\n＠本月壽星：本月壽星名單\n＠本月預告：本月活動與壽星\n＠聯絡管理者：管理者電話")
};

async function monthStars(env) {
  const rows = await all(env, "SELECT name, english, birthday FROM members WHERE active = 1 AND greet = 1 AND birthday LIKE ?", `${Number(today().slice(5, 7))}/%`);
  return rows.sort((a, b) => Number(a.birthday.split("/")[1]) - Number(b.birthday.split("/")[1]));
}

/** 本月活動與壽星；兩者都沒有就不送。 */
async function monthCard(env) {
  const month = today().slice(0, 7);
  const [stars, events] = [await monthStars(env), (await upcoming(env)).filter(event => event.start_at.startsWith(month))];
  if (!stars.length && !events.length) return null;
  const name = `${Number(month.slice(5))} 月預告`;
  const body = [title(name), heading("本月活動"), ...(events.length ? events.flatMap(event => [line(event.title, { weight: "bold", color: "#23151A" }), line([timeText(event.start_at), event.location].filter(Boolean).join("\n"))]) : [line("尚未排定，確定後會再通知。")])];
  if (stars.length) body.push(heading("本月壽星"), line(stars.map(row => `${row.birthday}　${fullName(row)}`).join("\n")));
  return bubble(`群愛獅子會 ${name}`, body, events.length ? [button(link("查看活動", liffUrl(env)), true)] : []);
}

/** 當天群組第一次有人說話時，用免費回覆送出祝福與提醒。只把訊息當作時機，不儲存內容。 */
async function groupNotice(env, event, groupId) {
  if (!event.replyToken || taipei().slice(11) < "10:00") return null;
  const [people, events] = await Promise.all([birthdayPeople(env, today()), upcoming(env)]);
  const items = people.length ? [{ key: "birthday", message: birthdayCard(people, true) }] : [];
  for (const [day, head] of [[today(), "各位獅友，今天的活動別忘了"], [today(1), "各位獅友，明天見"]]) {
    events.filter(item => item.start_at.slice(0, 10) === day && (day !== today() || taipei() < item.start_at)).forEach(item => items.push({ key: `${head[0]}${item.event_id}`, message: eventCard(item, head, { url: liffUrl(env) }) }));
  }
  // 每月 1 日送預告；當天沒人說話就順延，最多到 3 日
  const month = Number(today().slice(8)) <= 3 && await monthCard(env);
  if (month) items.unshift({ key: "month", message: month });
  const keyOf = item => `${item.key === "month" ? today().slice(0, 7) : today()}|${groupId}|${item.key}`;
  const ready = [];
  for (const item of items.slice(0, 5)) if (await claim(env, keyOf(item))) ready.push(item);
  if (!ready.length) return null;
  try {
    await replyLine(env, event.replyToken, ready.map(item => item.message));
  } catch (error) {
    for (const item of ready) await release(env, keyOf(item));
    throw error;
  }
  return null;
}
