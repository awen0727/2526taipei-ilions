// 本機示範：npm run dev，再開啟終端機顯示的網址。
// 後端是正式的 Code.gs，LINE 登入與試算表是模擬的，不會碰到真實資料。
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { extname, join, normalize, sep } from "node:path";
import { createBackend } from "./gas-mock.mjs";

const root = fileURLToPath(new URL("../public", import.meta.url));
const port = Number(process.env.PORT || 8080);
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png" };

const api = createBackend();
const owner = api.login("Uowner", "示範擁有者");
api.call("redeemInvite", { session: owner, code: api.ownerInvite() });
const admin = (action, data) => {
  const result = api.call(action, { session: owner, ...data });
  if (!result.ok) throw new Error(`${action}: ${result.error}`);
  return result;
};
const day = offset => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date(Date.now() + offset * 86400000));
const [y, m] = day(0).split("-").map(Number);
const { termId } = admin("adminCreateTerm", { startYear: m < 7 ? y - 1 : y });
admin("adminImportMembers", { termId, text: ["王小明,Ming,會長", "陳大文,David,第一副會長", "林美玲,May,秘書", "張志豪,Howard,財務", "李佳穎,Joy,總管", "黃建國,Ken,理事",
  "吳淑芬,Fanny,理事", "劉俊傑,Jay,連絡", "蔡宜君,Ivy,會員", "楊文彬,Ben,會員", "許雅婷,Tina,會員", "鄭家豪,Leo,會員"].join("\n") });
const members = admin("adminOverview").members;
const eventId = name => admin("adminOverview").events.find(event => event.name === name).event_id;
[["第一次例會", 0], ["第二次例會", 3]].forEach(([name, skip]) => {
  admin("adminSaveEvent", { name, eventDate: day(0), checkinMode: "onsite" });
  admin("adminSetEventStatus", { eventId: eventId(name), status: "open" });
  members.filter((_, index) => (index + skip) % 4).forEach(member => admin("adminCheckIn", { memberId: member.member_id }));
  admin("adminSetEventStatus", { eventId: eventId(name), status: "closed" });
});
admin("adminSaveEvent", { name: "社區服務日", eventDate: day(9), checkinMode: "onsite" });
admin("adminSaveEvent", { name: "歲末聯誼例會", eventDate: day(0), checkinMode: "onsite" });
admin("adminSetEventStatus", { eventId: eventId("歲末聯誼例會"), status: "open" });
members.slice(0, 5).forEach((member, index) => admin("adminCheckIn", { memberId: member.member_id, guests: index === 1 ? ["周子瑜", ""] : [] }));
admin("adminAddGuest", { name: "趙總監", type: "貴賓" });
const demo = api.login("Udemo", "Ivy");
api.call("requestBinding", { session: demo, claimedName: "蔡宜君" });
const waiting = admin("adminOverview").bindings[0];
if (!members.slice(0, 5).some(member => member.member_id === waiting.suggested)) admin("adminResolveBinding", { requestId: waiting.request_id, memberId: waiting.suggested });
api.call("requestBinding", { session: api.login("Upending", "阿豪"), claimedName: "鄭家豪" });

// 用 ?as=Uowner&name=... 切換登入身分
const liffStub = `const q=new URLSearchParams(location.search);const sub=q.get("as")||sessionStorage.as||(location.pathname.includes("admin")?"Uowner":"Udemo");
sessionStorage.as=sub;const claims={iss:"https://access.line.me",sub,name:q.get("name")||sub,aud:"1234567890",exp:Math.floor(Date.now()/1000)+3600};
window.liff={init:async()=>{},isLoggedIn:()=>true,login(){location.reload()},logout(){},getDecodedIDToken:()=>claims,
getIDToken:()=>"e30."+btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(claims)))).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/,"")+".valid"};`;

createServer(async (request, response) => {
  const path = new URL(request.url, "http://localhost").pathname;
  const send = (type, body) => { response.writeHead(200, { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-store" }); response.end(body); };
  try {
    if (path === "/exec") {
      let body = "";
      for await (const chunk of request) body += chunk;
      return send("application/json", JSON.stringify(api.raw(body)));
    }
    if (path === "/config.js") return send("text/javascript", 'export default { apiUrl: "/exec", liffId: "demo-liff" };');
    if (path === "/dev/liff.js") return send("text/javascript", liffStub);
    const file = normalize(join(root, path === "/" ? "index.html" : decodeURIComponent(path)));
    if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error("outside root");
    let content = await readFile(file);
    if (extname(file) === ".html") content = content.toString().replace("https://static.line-scdn.net/liff/edge/2/sdk.js", "/dev/liff.js");
    send(types[extname(file)] || "application/octet-stream", content);
  } catch {
    response.writeHead(404);
    response.end("Not found");
  }
}).listen(port, "127.0.0.1", () => {
  const { code } = admin("adminCreateDevice", { name: "示範看板", days: "1" });
  console.log(`會員　http://localhost:${port}/\n管理台 http://localhost:${port}/admin.html?as=Uowner\n看板　http://localhost:${port}/board.html#pair=${code}`);
});
