/** 抽獎：由後端以密碼學亂數抽出，同一場每人最多中一次。scope 為活動代碼；空白＝不屬於任何活動。 */
import { all, audit, auditStmt, byPosition, fail, first, fullName, now, stmt, text } from "./util.js";
import { requireEvent } from "./core.js";

const SOURCES = { all: "全部會員", attended: "已簽到", going: "已報名參加", custom: "自訂名單" };
const DEFAULT = { source: "all", prizes: [{ name: "頭獎", count: 1 }, { name: "貳獎", count: 2 }, { name: "參獎", count: 3 }], custom: [] };

/** 0 到 max-1 的公平亂數；捨棄會造成偏差的尾數。 */
function random(max) {
  const limit = Math.floor(2 ** 32 / max) * max;
  const box = new Uint32Array(1);
  do crypto.getRandomValues(box); while (box[0] >= limit);
  return box[0] % max;
}

const scopeOf = async (env, payload) => (payload.eventId ? requireEvent(env, payload.eventId) : { event_id: "", title: "現場抽獎" });
const planOf = async (env, scope) => {
  const row = await first(env, "SELECT value FROM settings WHERE key = ?", `draw|${scope}`);
  return row ? JSON.parse(row.value) : { ...DEFAULT, source: scope ? "attended" : "all" };
};

async function poolOf(env, scope, plan) {
  if (plan.source === "custom") return plan.custom.map(name => ({ entry: `x:${name}`, position: "", name }));
  const columns = "SELECT m.member_id entry, m.position, m.name, m.english FROM people m";
  const rows = await (plan.source === "all" ? all(env, `${columns} WHERE m.active = 1`) : plan.source === "attended" ? all(env, `${columns} JOIN attendance a USING (member_id) WHERE a.event_id = ?`, scope)
    : all(env, `${columns} JOIN registrations r USING (member_id) WHERE r.event_id = ? AND r.going = 1 AND m.active = 1`, scope));
  return rows.sort(byPosition).map(row => ({ entry: row.entry, position: row.position, name: fullName(row) }));
}

export async function drawState(env, payload) {
  const event = await scopeOf(env, payload);
  const scope = event.event_id;
  const plan = await planOf(env, scope);
  const [pool, winners] = await Promise.all([poolOf(env, scope, plan), all(env, "SELECT id, entry, position, name, prize, absent, batch FROM draws WHERE scope = ? ORDER BY id", scope)]);
  const taken = new Set(winners.map(row => row.entry));
  return { title: event.title, plan, sources: SOURCES, total: pool.length, pool: pool.filter(row => !taken.has(row.entry)), winners: winners.map(row => ({ ...row, absent: Boolean(row.absent) })) };
}

export async function drawSave(env, payload, admin) {
  const event = await scopeOf(env, payload);
  const source = String(payload.source);
  if (!Object.hasOwn(SOURCES, source) || (!event.event_id && ["attended", "going"].includes(source))) fail("INPUT", "請選擇抽獎名單");
  const custom = [...new Set((Array.isArray(payload.custom) ? payload.custom : []).map(name => text(name, 40)).filter(Boolean))];
  if (custom.length > 2000) fail("INPUT", "自訂名單最多 2000 位");
  if (source === "custom" && !custom.length) fail("INPUT", "請填寫自訂名單");
  const prizes = (Array.isArray(payload.prizes) ? payload.prizes : []).map(prize => ({ name: text(prize.name, 40, "獎項名稱"), count: Number(prize.count) }));
  if (!prizes.length || prizes.length > 40) fail("INPUT", "獎項請填 1 到 40 項");
  if (prizes.some(prize => !Number.isInteger(prize.count) || prize.count < 1 || prize.count > 200)) fail("INPUT", "每個獎項的名額請填 1 到 200");
  if (new Set(prizes.map(prize => prize.name)).size !== prizes.length) fail("INPUT", "獎項名稱不能重複");
  await env.DB.batch([
    stmt(env, "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2", `draw|${event.event_id}`, JSON.stringify({ source, prizes, custom })),
    auditStmt(env, admin.name, "設定抽獎", `${event.title}：${SOURCES[source]}`)
  ]);
  return {};
}

export async function draw(env, payload, admin) {
  const event = await scopeOf(env, payload);
  const scope = event.event_id;
  const batch = text(payload.batch, 60, "抽獎代碼");
  const before = await all(env, "SELECT entry, position, name FROM draws WHERE scope = ? AND batch = ? ORDER BY id", scope, batch);
  if (before.length) return { won: before }; // 斷線重送時回傳同一次結果，不會多抽
  const { plan, pool, winners } = await drawState(env, payload);
  const prize = plan.prizes.find(item => item.name === payload.prize);
  if (!prize) fail("INPUT", "找不到這個獎項");
  const left = prize.count - winners.filter(row => row.prize === prize.name && !row.absent).length;
  const count = Number(payload.count);
  if (!Number.isInteger(count) || count < 1) fail("INPUT", "請填寫要抽幾位");
  if (count > left) fail("INPUT", left > 0 ? `${prize.name}只剩 ${left} 個名額` : `${prize.name}已經抽完`);
  if (count > pool.length) fail("INPUT", pool.length ? `名單只剩 ${pool.length} 位可以抽` : "名單裡沒有可以抽的人");
  const won = Array.from({ length: count }, () => pool.splice(random(pool.length), 1)[0]);
  try {
    await env.DB.batch([
      // 同時有兩人按下時，名額以資料庫為準
      ...won.map(row => stmt(env, "INSERT INTO draws (scope, entry, position, name, prize, batch, at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE (SELECT COUNT(*) FROM draws WHERE scope = ?1 AND prize = ?5 AND absent = 0) < ?8", scope, row.entry, row.position, row.name, prize.name, batch, now(), prize.count)),
      auditStmt(env, admin.name, "抽獎", `${event.title} ${prize.name}：${won.map(row => row.name).join("、")}`.slice(0, 500))
    ]);
  } catch (_error) { fail("BUSY", "有人同時在抽獎，請再按一次"); }
  const saved = await all(env, "SELECT entry, position, name FROM draws WHERE scope = ? AND batch = ? ORDER BY id", scope, batch);
  if (!saved.length) fail("INPUT", `${prize.name}已經抽完`);
  return { won: saved };
}

/** 不在場：保留紀錄、空出名額，本人不會再被抽到。 */
export async function drawAbsent(env, payload, admin) {
  const event = await scopeOf(env, payload);
  const row = await first(env, "UPDATE draws SET absent = 1 WHERE id = ? AND scope = ? RETURNING name, prize", Number(payload.id), event.event_id);
  if (!row) fail("INPUT", "找不到這筆得獎紀錄");
  await audit(env, admin.name, "得獎者不在場", `${event.title} ${row.prize}：${row.name}`);
  return {};
}

export async function drawReset(env, payload, admin) {
  const event = await scopeOf(env, payload);
  await env.DB.batch([stmt(env, "DELETE FROM draws WHERE scope = ?", event.event_id), auditStmt(env, admin.name, "清除抽獎結果", event.title)]);
  return {};
}
