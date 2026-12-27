import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mf, setup } from "./helper.mjs";
after(() => mf.dispose());

test("抽獎：不重複、不超過名額、重送不多抽、不在場可補抽", async () => {
  const { call, event, rows } = await setup();
  const custom = Array.from({ length: 10 }, (_, i) => `名字${i}`);
  const save = (data = {}) => call("Uo", "drawSave", { source: "custom", custom: [...custom, "名字1"], prizes: [{ name: "頭獎", count: 1 }, { name: "普獎", count: 8 }], ...data });
  assert.ok((await save()).ok);
  assert.equal((await call("Uo", "drawState")).total, 10);
  const draw = (prize, count, batch) => call("Uo", "draw", { prize, count, batch });
  const one = await draw("普獎", 7, "a");
  assert.equal(new Set(one.won.map(row => row.entry)).size, 7);
  assert.deepEqual((await draw("普獎", 7, "a")).won, one.won);
  assert.equal((await draw("普獎", 2, "b")).code, "INPUT");
  // 同時按下時不會超過名額
  await Promise.all([draw("普獎", 1, "c"), draw("普獎", 1, "d"), draw("普獎", 1, "e")]);
  assert.equal((await rows("SELECT * FROM draws WHERE prize = '普獎'")).length, 8);
  const [first] = (await call("Uo", "drawState")).winners;
  await call("Uo", "drawAbsent", { id: first.id });
  assert.ok((await draw("普獎", 1, "f")).ok);
  assert.ok((await draw("頭獎", 1, "g")).ok);
  const state = await call("Uo", "drawState");
  assert.equal(new Set(state.winners.map(row => row.entry)).size, 10);
  assert.equal(state.pool.length, 0);
  await call("Uo", "drawReset");
  assert.equal((await call("Uo", "drawState")).pool.length, 10);
  for (const bad of [{ custom: [] }, { source: "attended" }, { prizes: [] }, { prizes: [{ name: "頭獎", count: 0 }] }, { prizes: [{ name: "頭獎", count: 1 }, { name: "頭獎", count: 1 }] }]) assert.equal((await save(bad)).code, "INPUT", JSON.stringify(bad));

  // 活動抽獎只抽已簽到的人，與其他場次互不影響
  const eventId = await event(0);
  await call("Uo", "manualCheckin", { eventId, memberId: "A" });
  assert.deepEqual((await call("Us", "drawState", { eventId })).pool.map(row => row.entry), ["A"]);
  assert.equal((await call("Us", "draw", { eventId, prize: "頭獎", count: 1, batch: "z" })).won[0].entry, "A");
  assert.equal((await call("Uo", "drawState")).pool.length, 10);
});

test("抽獎：每個人機會相同", async () => {
  const { call } = await setup();
  await call("Uo", "drawSave", { source: "custom", custom: ["甲", "乙", "丙", "丁"], prizes: [{ name: "頭獎", count: 1 }] });
  const hits = {};
  for (let i = 0; i < 400; i += 1) {
    const [row] = (await call("Uo", "draw", { prize: "頭獎", count: 1, batch: `b${i}` })).won;
    hits[row.name] = (hits[row.name] || 0) + 1;
    await call("Uo", "drawReset");
  }
  for (const name of ["甲", "乙", "丙", "丁"]) assert.ok(hits[name] > 55 && hits[name] < 150, JSON.stringify(hits));
});
