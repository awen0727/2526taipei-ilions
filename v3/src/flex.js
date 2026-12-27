/** LINE 卡片與按鈕。 */
import { partyText, regOpen } from "./core.js";
import { honor } from "./util.js";
const BLUE = "#004999";
const INK = "#23151A";

export const timeText = at => `${Number(at.slice(5, 7))}/${Number(at.slice(8, 10))}（${"日一二三四五六"[new Date(`${at.slice(0, 10)}T00:00:00Z`).getUTCDay()]}）${at.slice(11, 16)}`;
export const mapUrl = event => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(event.address || event.location)}`;
export const post = (label, data, displayText = label) => ({ type: "postback", label, data, displayText });
export const link = (label, uri) => ({ type: "uri", label, uri });
export const say = (text, quick) => ({ type: "text", text, ...(quick?.length ? { quickReply: { items: quick.slice(0, 13).map(action => ({ type: "action", action })) } } : {}) });

export const line = (text, extra) => ({ type: "text", text, wrap: true, size: "md", color: "#445066", ...extra });
export const button = (action, main) => ({ type: "button", style: main ? "primary" : "secondary", height: "md", ...(main ? { color: BLUE } : {}), action });
export const bubble = (altText, body, buttons = [], header) => ({
  type: "flex", altText: altText.slice(0, 390),
  contents: {
    type: "bubble", ...(header ? { header } : {}), body: { type: "box", layout: "vertical", spacing: "sm", contents: body },
    ...(buttons.length ? { footer: { type: "box", layout: "vertical", spacing: "sm", contents: buttons } } : {})
  }
});
export const title = text => line(text, { size: "xl", weight: "bold", color: INK });
export const heading = text => line(text, { size: "sm", weight: "bold", color: BLUE });

/** 活動卡片。一對一可直接在聊天室報名；群組一律開啟報名頁。 */
export function eventCard(event, head, { url, reply, members, chat } = {}) {
  const open = regOpen(event);
  const body = [heading(head), title(event.title), line(timeText(event.start_at))];
  if (event.location) body.push(line(event.location));
  if (members) body.push(line(`目前 ${members} 位會員報名`));
  if (reply) body.push(line(reply.going ? `您已報名，${partyText(reply)}` : "您已回覆不克出席", { weight: "bold", color: reply.going ? "#004999" : "#566078" }));
  if (open) body.push(line(`回覆截止：${timeText(event.reg_deadline)}`, { size: "sm" }));
  let buttons = [button(link(open ? "我要報名" : "查看活動", url), true)];
  if (chat && open) {
    buttons = reply?.going
      ? [button(post("修改同行人數", `edit|${event.event_id}`), true), button(post("改為不克出席", `no|${event.event_id}`))]
      : [button(post("我會參加", `yes|${event.event_id}`), true), ...(reply ? [] : [button(post("這次不克出席", `no|${event.event_id}`))])];
  }
  if (chat) buttons.push(button(post("地點、費用、停車", `info|${event.event_id}`)));
  return bubble(`${head}：${event.title} ${timeText(event.start_at)}`, body, buttons);
}

/** 群組版多一個按鈕，按了會以自己的名義在群組送出祝賀。 */
export function birthdayCard(people, group) {
  const names = people.map(honor);
  const wish = { type: "message", label: "送上祝福", text: names.length > 5 ? "祝今天的壽星們生日快樂！🎂" : `祝${names.join("、")}生日快樂！🎂` };
  const center = (text, extra) => line(text, { align: "center", ...extra });
  return bubble(`${names.join("、")} 生日快樂`, [center("群愛獅子會全體獅友敬賀"), center("祝您身體健康、平安順心")], group ? [button(wish, true)] : [], {
    type: "box", layout: "vertical", backgroundColor: "#23151A", paddingAll: "24px",
    contents: [center("🎂", { size: "3xl" }), ...names.slice(0, 20).map(name => center(name, { size: "xl", weight: "bold", color: "#FFFFFF" })), center("生日快樂", { size: "xxl", weight: "bold", color: "#FFD500" })]
  });
}
