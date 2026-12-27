// 把 web/ 包成 dist/files.js；wrangler 部署前自動執行
import crypto from "node:crypto";
import fs from "node:fs";
const root = new URL("../web/", import.meta.url);
const TYPES = { html: "text/html;charset=utf-8", css: "text/css;charset=utf-8", js: "text/javascript;charset=utf-8", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
const files = Object.fromEntries(fs.readdirSync(root, { recursive: true }).filter(name => name.includes(".") && TYPES[name.split(".").pop()] && name !== "config.js").map(name => {
  const [body, kind] = [fs.readFileSync(new URL(name, root)), name.split(".").pop()];
  return [`/${name}`, { type: TYPES[kind], tag: `"${crypto.createHash("sha256").update(body).digest("hex").slice(0, 16)}"`, base64: ["png", "jpg", "webp"].includes(kind), body: body.toString(["png", "jpg", "webp"].includes(kind) ? "base64" : "utf8") }];
}));
fs.mkdirSync(new URL("../dist/", import.meta.url), { recursive: true });
fs.writeFileSync(new URL("../dist/files.js", import.meta.url), `export default ${JSON.stringify(files)};`);
