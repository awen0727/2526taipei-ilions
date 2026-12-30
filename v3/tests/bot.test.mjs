import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mf, setup } from "./helper.mjs";
after(() => mf.dispose());
const md = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

test("Webhook 簽章錯誤一律拒絕", async () => {
  const { hook } = await setup();
  const bad = await hook([{ type: "follow", replyToken: "r", source: { type: "user", userId: "Ua" } }], "wrong");
  assert.equal(bad.result.ok, false);
  assert.equal(bad.sent.length, 0);
});

test("會員在聊天室完成報名，全程只用免費回覆", async () => {
  const { say, tap, event, call } = await setup();
  const eventId = await event(1, { fee: "每位 1000 元", parking: "地下室" });
  assert.match((await say("Ua", "活動")).text, new RegExp(`yes\\|${eventId}`));
  const steps = [await tap("Ua", `yes|${eventId}`), await tap("Ua", `edit|${eventId}`), await tap("Ua", `set|${eventId}|0|1`), await tap("Ua", `set|${eventId}|1|2`), await tap("Ua", `set|${eventId}|2|1`)];
  assert.match(steps[0].text, /已為您報名/);
  assert.match(steps[4].text, /共 4 位，其中 1 位吃素/);
  assert.ok(steps.every(step => step.sent.every(item => item.path === "message/reply")));
  assert.equal((await call("Uo", "eventDetail", { eventId })).totals.total, 4);
  assert.match((await say("Ua", "我的報名")).text, /共 4 位/);
  assert.match((await say("Ua", "停車")).text, /地下室.*|每位 1000 元/);
  assert.match((await tap("Ua", `no|${eventId}`)).text, /不克出席/);
  assert.match((await tap("Ub", `yes|${eventId}`)).text, /確認會員身分/);
  assert.match((await say("Ua", "你好嗎")).text, /看不懂/);
  assert.match((await tap("Ua", `set|${eventId}|0|1`)).text, /請先按/);
});

test("管理者指令依權限回覆", async () => {
  const { say, tap, event, call, rows } = await setup();
  const eventId = await event(0);
  await call("Ua", "rsvp", { eventId, going: true, adults: 2 });
  assert.match((await say("Ue", "訂餐人數")).text, /共 3 位/);
  assert.match((await say("Ue", "未回覆")).text, /尚未回覆 2 位.*B君/s);
  assert.match((await say("Us", "今日簽到")).text, /已簽到 0 位/);
  assert.doesNotMatch((await say("Ua", "未回覆")).text, /B君/);
  await call("Ub", "apply", { name: "B君", phone: "0912345678" });
  assert.match((await say("Ue", "待審核")).text, /需要會籍管理/);
  const { text } = await say("Um", "待審核");
  const data = text.match(/approve\|\w+\|B/)[0];
  assert.match((await tap("Ua", data)).text, /沒有這項權限/);
  assert.match((await tap("Um", data)).text, /已核准/);
  assert.equal((await rows("SELECT line_user_id FROM members WHERE member_id = 'B'"))[0].line_user_id, "Ub");
  assert.match((await tap("Us", `reg|${eventId}|closed`)).text, /沒有這項權限/);
  assert.match((await tap("Ue", `reg|${eventId}|closed`)).text, /報名已關閉/);
});

test("群組：啟用後才回應，祝福與提醒每天一次", async () => {
  const { say, hook, event, call, today, at, line } = await setup();
  await call("Um", "saveMember", { memberId: "B", name: "壽星", birthday: md(today()) });
  await call("Um", "saveMember", { memberId: "C", name: "低調", birthday: md(today()), greet: false });
  await event(1);
  assert.equal((await say("Ua", "＠活動", "G")).sent.length, 0);
  await say("Ua", "＠綁定群組 會員群", "G");
  assert.equal((await say("Ua", "＠本月壽星", "G")).sent.length, 0);
  await call("Uo", "setGroup", { groupId: "G", status: "enabled" });
  at(`${today()}T09:59`);
  assert.equal((await say("Ua", "早", "G")).sent.length, 0);
  at(`${today()}T10:00`);
  line.fail = true;
  await say("Ua", "早", "G");
  line.fail = false;
  const notice = await say("Ua", "早", "G");
  assert.match(notice.text, /壽星獅友.*各位獅友，明天見/s);
  assert.doesNotMatch(notice.text, /低調/);
  assert.equal((await say("Ua", "早", "G")).sent.length, 0);
  assert.match((await say("Ua", "＠報名狀況", "G")).text, /0 位會員報名.*還有 3 位未回覆/s);
  assert.match((await say("Ua", "＠本月壽星", "G")).text, /壽星/);
  assert.equal((await say("Ua", "活動幾點", "G")).sent.length, 0);
  assert.match((await hook([{ type: "memberJoined", replyToken: "r", source: { type: "group", groupId: "G" } }])).text, /歡迎新夥伴/);
  assert.match((await say("Ua", "＠解除群組", "G")).text, /只有管理者/);
  assert.match((await say("Ue", "＠解除群組", "G")).text, /已停用/);
});

test("推播：先顯示則數，額度不足會擋下", async () => {
  const { call, event, sent, line } = await setup();
  const eventId = await event(1);
  assert.deepEqual(await call("Ue", "pushPreview", { eventId, kind: "silent" }), { ok: true, count: 2, quota: { limit: 200, used: 0 } });
  await call("Ua", "rsvp", { eventId, going: true });
  await call("Ue", "pushEvent", { eventId, kind: "silent" });
  assert.deepEqual(sent.at(-1).body.to, ["Uc"]);
  line.used = 200;
  assert.match((await call("Ue", "pushEvent", { eventId, kind: "going" })).error, /額度不足/);
});

test("管理者通知：即時與每日彙整", async () => {
  const { call, event, cron, sent } = await setup();
  const eventId = await event(1);
  await call("Ue", "setNotify", { notify: "now" });
  await call("Us", "setNotify", { notify: "now" });
  const from = sent.length;
  await call("Ua", "rsvp", { eventId, going: true });
  assert.deepEqual(sent.slice(from).map(item => item.body.to), [["Ue"]]);
  assert.deepEqual((await cron("0 12 * * *")).map(item => item.body.to), ["Uo"]);
  assert.equal((await cron("0 12 * * *")).length, 0);
});

test("早上排程：私訊壽星、選單跟著任期", async () => {
  const { call, cron, today, env } = await setup();
  await call("Um", "saveMember", { memberId: "A", name: "A君", birthday: md(today()) });
  assert.match((await call("Uo", "installMenus")).message, /4 位/);
  const first = await cron("0 2 * * *");
  assert.deepEqual(first.map(item => item.body.to), ["Ua"]);
  await call("Uo", "removeAdmin", { adminId: "ADUe" });
  const second = await cron("0 2 * * *");
  assert.deepEqual(second.map(item => [item.method, item.path]), [["DELETE", "user/Ue/richmenu"]]);
  await call("Uo", "saveSettings", { birthday_private: "off" });
  await env.DB.prepare("DELETE FROM notices WHERE key LIKE '%birthday%'").run();
  assert.equal((await cron("0 2 * * *")).length, 0);
});

test("接上機器人：先試連，成功才切換", async () => {
  const { call, line, env } = await setup();
  assert.equal((await call("Ue", "connectBot")).code, "DENIED");
  const before = await call("Uo", "lineCheck");
  assert.deepEqual([before.token, before.secret, before.bot, before.known, before.mine], [true, true, "測試帳號", true, false]);
  line.stranger = true;
  assert.equal((await call("Uo", "lineCheck")).known, false);
  line.otherBot = true;
  assert.equal((await call("Uo", "lineCheck")).right, false);
  assert.match((await call("Uo", "connectBot")).error, /不是指定的官方帳號/);
  assert.equal(line.hook, undefined);
  line.otherBot = false;
  line.badSecret = true;
  assert.match((await call("Uo", "connectBot")).error, /Channel secret 不正確/);
  assert.equal(line.hook, undefined); // 失敗時不動原本的設定
  line.badSecret = false;
  assert.ok((await call("Uo", "connectBot")).ok);
  assert.equal(line.hook, "https://new/webhook");
  assert.equal((await call("Uo", "lineCheck")).mine, true);
  env.LINE_CHANNEL_ACCESS_TOKEN = "";
  assert.equal((await call("Uo", "lineCheck")).token, false);
});

test("LINE 的空白驗證請求要回應成功，錯誤簽章要拒絕", async () => {
  const { hook } = await setup();
  assert.equal((await hook([])).result.ok, true);
  assert.equal((await hook([], "wrong")).result.ok, false);
});

test("群組：每月預告一次、順延到 3 日；壽星卡片可一鍵祝福", async () => {
  const { call, say, at } = await setup();
  at("2027-02-01T09:59");
  await say("Ua", "＠綁定群組 會員群組", "G");
  await call("Uo", "setGroup", { groupId: "G", status: "enabled" });
  await call("Uo", "saveEvent", { title: "二月餐會", start_at: "2027-02-20T18:00", reg_deadline: "2027-02-18T18:00", location: "餐廳" });
  await call("Uo", "saveEvent", { title: "三月餐會", start_at: "2027-03-20T18:00", reg_deadline: "2027-03-18T18:00", location: "餐廳" });
  await call("Uo", "saveMember", { memberId: "B", name: "壽星", birthday: "2/2" });
  assert.equal((await say("Ua", "早", "G")).sent.length, 0); // 10 點前不打擾
  at("2027-02-02T10:00"); // 1 日沒人說話，2 日補送
  const { sent, text } = await say("Ua", "早安", "G");
  assert.equal(sent.length, 1);
  assert.match(text, /2 月預告.*二月餐會.*2\/2.*壽星.*送上祝福/s);
  assert.doesNotMatch(text, /三月餐會/);
  assert.match(text, /"type":"message","label":"送上祝福","text":"祝壽星獅友生日快樂！🎂"/);
  assert.equal((await say("Uc", "祝壽星獅友生日快樂！🎂", "G")).sent.length, 0); // 祝福本身不會觸發回覆
  at("2027-02-03T10:00");
  assert.equal((await say("Ua", "早安", "G")).sent.length, 0);
  assert.match((await say("Ua", "＠本月預告", "G")).text, /二月餐會/);
  assert.doesNotMatch((await say("Ua", "本月預告")).text, /2\/2/); // 一對一不提供壽星名單
  at("2027-04-04T10:00");
  assert.equal((await say("Ua", "早安", "G")).sent.length, 0); // 過了 3 日不補送
});

test("群組：活動當天的提醒文字", async () => {
  const { call, say, at, event, today } = await setup();
  await event(0);
  await say("Ua", "＠綁定群組 會員群組", "G");
  await call("Uo", "setGroup", { groupId: "G", status: "enabled" });
  at(`${today()}T10:00`);
  assert.match((await say("Ua", "早安", "G")).text, /各位獅友，今天的活動別忘了/);
  assert.doesNotMatch((await say("Ua", "早安", "G")).text, /各位獅友/);
});

test("有登記項目時，報名完成會提醒到網頁填寫；訂餐人數附統計", async () => {
  const { call, tap, say, event } = await setup();
  const eventId = await event(1, { questions: [{ name: "餐點", options: ["牛", "魚"], each: true }, { name: "備註", options: [] }] });
  await tap("Ua", `yes|${eventId}`);
  assert.match((await tap("Ua", `set|${eventId}|only|0`)).text, /還要請您選：餐點.*填寫登記項目/s);
  const [question] = (await call("Ua", "home")).upcoming[0].questions;
  await call("Ua", "rsvp", { eventId, going: true, answers: { [question.id]: ["魚"] } });
  assert.doesNotMatch((await tap("Ua", `set|${eventId}|only|0`)).text, /還要請您選/);
  assert.match((await say("Ue", "訂餐人數")).text, /餐點：魚 1/);
});

test("參加名單：以英文名為主，依設定決定是否列出姓名", async () => {
  const { call, event, say } = await setup();
  const eventId = await event();
  await call("Ue", "rsvpFor", { eventId, memberId: "A", going: true, adults: 2 });
  await call("Ue", "rsvpFor", { eventId, memberId: "C", going: true });
  const before = (await say("Uc", "參加名單")).text;
  assert.match(before, /2 位獅友參加，連同親友共 4 位/);
  assert.doesNotMatch(before, /Ann/);
  await call("Uo", "saveSettings", { show_names: "on" });
  assert.match((await say("Uc", "參加名單")).text, /1\. Ann \+2.*2\. C君/s);
});
