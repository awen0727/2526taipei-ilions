// 產生 dist/demo.html：單檔示範版（正式網站不需建置，由 wrangler 直接部署 src/ 與 web/）
import fs from "node:fs";
import { buildSync } from "esbuild";
const read = file => fs.readFileSync(new URL(file, import.meta.url), "utf8");
const script = code => `<script>${code.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--")}</script>`;
const image = file => `data:image/${file.endsWith("webp") ? "webp" : "jpeg"};base64,${fs.readFileSync(new URL(file, import.meta.url)).toString("base64")}`;
const backend = buildSync({ entryPoints: [new URL("demo/backend.js", import.meta.url).pathname], bundle: true, format: "iife", globalName: "DemoBackend", write: false, charset: "utf8" }).outputFiles[0].text;
const extra = [read("node_modules/sql.js/dist/sql-asm.js"), backend, `window.DemoBackend=DemoBackend;window.DEMO_SCHEMA=${JSON.stringify(read("migrations/0001_init.sql"))};window.DEMO_MENUS=${JSON.stringify({ member: image("web/menu-member.jpg"), admin: image("web/menu-admin.jpg") })};`, read("demo/ui.js")].map(script).join("\n");
const html = read("web/index.html")
  .replace("<title>群愛獅子會</title>", '<title>群愛獅子會示範版</title>\n<meta name="claude:search" content="LINE 例會活動系統的可操作示範版。可切換總管理者、活動、會籍、現場與會員身分，試用報名、掃碼簽到、年度職位、出席報表與 LINE 機器人對話。資料全為虛構，重新整理就會還原。">')
  .replace(/<link rel="icon"[^>]*>\n?/, "").replace(/<script src="https:[^>]*><\/script>\n?/, "")
  .replace(/<script src="config.js"[^>]*><\/script>\n?/, "")
  .replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${read("web/app.css")}${read("demo/demo.css")}</style>`)
  .replace(/<script src="([^"]+)" defer><\/script>/g, (_, file) => (file === "js/main.js" ? `${extra}\n` : "") + script(read(`web/${file}`).replace(/"(logo|mark)\.webp"/g, (_, name) => `"${image(`web/${name}.webp`)}"`)));
fs.mkdirSync(new URL("dist", import.meta.url), { recursive: true });
fs.writeFileSync(new URL("dist/demo.html", import.meta.url), html);
console.log(`dist/demo.html ${Math.round(html.length / 1024)} KB`);
