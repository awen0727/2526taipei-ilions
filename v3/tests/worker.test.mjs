import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
execFileSync("node", ["tools/pack.mjs"]);
const { default: worker } = await import("../src/worker.js");

test("網址：/ 與 /admin 都開啟網頁，程式碼不外流", async () => {
  const get = path => worker.fetch(new Request(`https://x${path}`), {}, {});
  const home = await (await get("/")).text();
  assert.equal(await (await get("/admin")).text(), home);
  for (const path of ["/admin/x", "/src/index.js", "/wrangler.jsonc"]) assert.equal((await get(path)).status, 404, path);
  const double = await get("//admin?a=1");
  assert.deepEqual([double.status, double.headers.get("Location")], [302, "/admin?a=1"]);
  assert.equal((await get("//evil.example/x")).headers.get("Location"), "/evil.example/x"); // 不會跳到別的網站
});
