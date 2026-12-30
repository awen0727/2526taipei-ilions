/** 活動的登記項目（餐點、尺寸、小活動…）：管理者設定題目，會員報名時填寫。 */
import { all, fail, first, id, run, nick, text } from "./util.js";

/** 這兩張表由程式自動建立，更新網站時不必到後台執行 SQL。 */
export const FORM_TABLES = [
  "CREATE TABLE IF NOT EXISTS forms (event_id TEXT PRIMARY KEY, questions TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS answers (event_id TEXT NOT NULL, member_id TEXT NOT NULL, answers TEXT NOT NULL, PRIMARY KEY (event_id, member_id))"
];
let ready = null;
export const prepare = env => (ready ||= env.DB.batch(FORM_TABLES.map(sql => env.DB.prepare(sql))).catch(error => { ready = null; throw error; }));

export const questionsOf = async (env, eventId) => JSON.parse((await first(env, "SELECT questions FROM forms WHERE event_id = ?", eventId))?.questions || "[]");
export const allQuestions = async env => Object.fromEntries((await all(env, "SELECT * FROM forms")).map(row => [row.event_id, JSON.parse(row.questions)]));

/** 題目：options 空白代表自由填寫；each 代表同行親友也要各填一份。 */
export function cleanQuestions(input) {
  if (!Array.isArray(input) || input.length > 8) fail("INPUT", "登記項目最多 8 項");
  const questions = input.map(row => {
    const options = [...new Set((Array.isArray(row?.options) ? row.options : []).map(value => text(value, 30)).filter(Boolean))];
    if (options.length === 1 || options.length > 20) fail("INPUT", `「${text(row.name, 30)}」的選項要有 2 到 20 個，或全部留白`);
    return { id: /^Q\w{1,20}$/.test(row?.id) ? row.id : id("Q"), name: text(row?.name, 30, "登記項目名稱"), options, each: row.each === true };
  });
  if (new Set(questions.map(row => row.id)).size !== questions.length) fail("INPUT", "登記項目重複，請重新整理後再試");
  return questions;
}
export const saveQuestions = (env, eventId, questions) => run(env, "INSERT INTO forms (event_id, questions) VALUES (?, ?) ON CONFLICT (event_id) DO UPDATE SET questions = excluded.questions", eventId, JSON.stringify(questions));

const size = (question, total) => (question.each ? total : 1);
/** 依目前人數取出每個人的答案；沒填的是空字串。 */
export const readAnswers = (questions, stored, total) => Object.fromEntries(questions.map(question => [question.id, Array.from({ length: size(question, total) }, (_, i) => String(stored?.[question.id]?.[i] ?? ""))]));
/** 還沒選的項目名稱；自由填寫的可以留白。 */
export const missing = (questions, answers) => questions.filter(question => question.options.length && answers[question.id].some(value => !value)).map(question => question.name);

/** input 為 undefined（例如在 LINE 改人數）時沿用原本的答案，只依新人數裁切。 */
export async function saveAnswers(env, eventId, memberId, total, input) {
  const questions = await questionsOf(env, eventId);
  if (!questions.length) return;
  if (!total) { await run(env, "DELETE FROM answers WHERE event_id = ? AND member_id = ?", eventId, memberId); return; }
  const old = JSON.parse((await first(env, "SELECT answers FROM answers WHERE event_id = ? AND member_id = ?", eventId, memberId))?.answers || "{}");
  const answers = readAnswers(questions, input || old, total);
  if (input) questions.forEach(question => { answers[question.id] = answers[question.id].map(value => (question.options.length && value && !question.options.includes(value) ? fail("INPUT", `「${question.name}」的選項已更新，請重新選擇`) : text(value, 100))); });
  await run(env, "INSERT INTO answers (event_id, member_id, answers) VALUES (?, ?, ?) ON CONFLICT (event_id, member_id) DO UPDATE SET answers = excluded.answers", eventId, memberId, JSON.stringify(answers));
}

/** 各項目的統計；已停用的會員不列入，與訂餐人數一致。 */
export async function tally(env, eventId, questions) {
  if (!questions.length) return [];
  const rows = await all(env, `SELECT m.name, m.english, 1 + r.adults + r.children total, a.answers FROM registrations r JOIN members m USING (member_id)
    LEFT JOIN answers a ON a.event_id = r.event_id AND a.member_id = r.member_id WHERE r.event_id = ? AND r.going = 1 AND m.active = 1 ORDER BY r.updated_at`, eventId);
  const people = rows.map(row => ({ name: nick(row, rows), answers: readAnswers(questions, JSON.parse(row.answers || "{}"), row.total) }));
  return questions.map(question => {
    const groups = new Map(question.options.map(option => [option, { value: option, count: 0, names: [] }]));
    let blank = 0;
    const waiting = [];
    people.forEach(({ name, answers }) => {
      const mine = {};
      answers[question.id].forEach(value => { mine[value] = (mine[value] || 0) + 1; });
      Object.entries(mine).forEach(([value, count]) => {
        const label = count > 1 ? `${name} ×${count}` : name;
        if (!value) { blank += count; waiting.push(label); return; }
        if (!groups.has(value)) groups.set(value, { value, count: 0, names: [] });
        const group = groups.get(value);
        group.count += count;
        group.names.push(label);
      });
    });
    return { id: question.id, name: question.name, free: !question.options.length, groups: [...groups.values()], blank, waiting };
  });
}
export const tallyText = row => `${row.name}：${row.groups.filter(group => group.count).map(group => `${group.value} ${group.count}`).join("、") || "還沒有人填"}${row.blank && !row.free ? `（${row.blank} 位未填）` : ""}`;
