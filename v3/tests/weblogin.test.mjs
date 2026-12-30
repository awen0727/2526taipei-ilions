import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mf, setup } from "./helper.mjs";
after(() => mf.dispose());

test("LINE 內用 LIFF、其他瀏覽器用網頁登入；對外連結一律走 LIFF", async () => {
  const { env, worker } = await setup();
  const ask = async (target, body) => (await worker.fetch(new Request("https://x/api", { method: "POST", body: JSON.stringify(body) }), target, {})).json();
  const config = await (await worker.fetch(new Request("https://x/config.js"), env, {})).text();
  const ready = { ...env, LINE_LOGIN_CHANNEL_SECRET: "ls" };
  const { session } = await ask(ready, { action: "login", code: "good" });
  assert.equal((await ask(ready, { action: "adminData", session })).appUrl, "https://liff.line.me/liff");
  assert.ok((await ask(ready, { action: "login", idToken: "Uo" })).session);
  assert.equal((await ask(ready, { action: "login", code: "bad" })).code, "LOGIN");
  assert.match((await ask(ready, { action: "login", code: "bad" })).error, /再試一次/);
  assert.match((await ask({ ...env, LINE_LOGIN_CHANNEL_SECRET: "wrong" }, { action: "login", code: "good" })).error, /LINE_LOGIN_CHANNEL_SECRET 與登入頻道不符/);
  assert.equal((await ask(env, { action: "login", code: "good" })).code, "LOGIN"); // 沒設定密鑰就不能用網頁登入
  assert.match(config, /webLogin/);
  assert.doesNotMatch(config, /secret/i);
});
