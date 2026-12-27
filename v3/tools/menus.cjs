// 產生 LINE 圖文選單圖片（2500×1686），改了 src/line.js 的 MENUS 或 MENU_CELLS 後重跑：node tools/menus.cjs
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const ICON = {
  活動報名: "M8 14h48v42H8zM8 26h48M20 8v12M44 8v12M22 41l7 7 14-14", 我的報名: "M14 8h36v48H14zM22 22h20M22 32h20M22 42h12", 活動行事曆: "M8 14h48v42H8zM8 26h48M20 8v12M44 8v12M18 36h6M29 36h6M40 36h6M18 46h6M29 46h6",
  地點導航: "M32 57C20 42 14 34 14 25a18 18 0 0 1 36 0c0 9-6 17-18 32zM32 18a7 7 0 1 0 .1 0z", 出席紀錄: "M32 6l8 16 18 3-13 12 3 18-16-8-16 8 3-18L6 25l18-3z", 聯絡管理者: "M14 10h12l5 13-8 5c3 7 7 11 14 14l5-8 13 5v12c-24 5-46-17-41-41z",
  訂餐人數: "M14 8v18c0 9 12 9 12 0V8M20 8v48M46 56V8c-9 4-11 14-10 26h10", 今日簽到: "M8 8h18v18H8zM38 8h18v18H38zM8 38h18v18H8zM38 38h8v8h-8zM56 38v6M50 52h6v4M38 56h4", 未回覆名單: "M32 8a24 24 0 1 0 .1 0zM32 18v15l10 6", 待審核: "M26 28a10 10 0 1 0-.1 0zM8 54c0-24 36-24 36 0zM46 30l5 5 9-11"
};
const SUB = { member: ["點這裡回覆參加", "查看或修改人數"], admin: ["點這裡回覆參加", "查看或修改人數"] };
const logo = `data:image/webp;base64,${fs.readFileSync(path.join(__dirname, "../web/logo.webp")).toString("base64")}`;
const icon = (d, color) => `<svg viewBox="0 0 64 64"><path d="${d}" fill="none" stroke="${color}" stroke-width="4.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
/** 仿布章的白色十字繡邊。 */
const cross = [0, 12, 24].flatMap(x => [0, 12, 24].map(y => (x === 12 && y === 12 ? "" : `<path d="M${x + 3} ${y + 3}l6 6m0-6l-6 6"/>`))).join("");
const stitch = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" fill="none" stroke="white" stroke-width="2.4" stroke-linecap="round">${cross}</svg>`)}`;
(async () => {
  const { MENUS, MENU_CELLS } = await import(path.join(__dirname, "../src/line.js"));
  const browser = await chromium.launch(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY } } : {});
  for (const [key, menu] of Object.entries(MENUS)) {
    const page = await (await browser.newContext({ ignoreHTTPSErrors: Boolean(process.env.HTTPS_PROXY), viewport: { width: 2500, height: 1686 } })).newPage();
    const cells = menu.items.map(([label], i) => {
      const [x, y, width, height] = MENU_CELLS[i];
      const box = `style="left:${x}px;top:${y}px;width:${width}px;height:${height}px"`;
      if (i === 0) return `<div class="cell hero" ${box}><img src="${logo}"><section><h1>${label}</h1><p>${SUB[key][0]}</p></section></div>`;
      if (i === 1) return `<div class="cell second" ${box}>${icon(ICON[label], "#fff")}<h2>${label}</h2><p>${SUB[key][1]}</p></div>`;
      return `<div class="cell" ${box}>${icon(ICON[label], "#c8233f")}<h3>${label}</h3></div>`;
    }).join("");
    await page.setContent(`<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@900&display=block"><style>
      *{box-sizing:border-box;margin:0}body{width:2500px;height:1686px;position:relative;overflow:hidden;background:#fff;color:#23151a;font-family:"Noto Sans TC",sans-serif;font-weight:900}
      .cell{position:absolute;display:flex;flex-direction:column;align-items:center;justify-content:center;border-right:4px solid #ecdfe2}
      .hero{flex-direction:row;gap:70px;border:0;background:#c8233f;color:#fff}.hero::before{content:"";position:absolute;inset:26px;border:42px solid transparent;border-image:url("${stitch}") 12 / 42px round}
      .hero img{width:520px;border-radius:14px}h1{font-size:176px;line-height:1.1}.hero p{display:inline-block;margin-top:40px;padding:14px 40px;font-size:72px;border-radius:10px;color:#23151a;background:#ffd500}
      .second{background:#004999;color:#fff;border:0}.second svg{width:270px}.second h2{font-size:138px;line-height:1.2;margin-top:34px}.second p{font-size:72px}
      svg{width:260px}h3{font-size:112px;margin-top:40px;white-space:nowrap}</style>${cells}`, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    console.log(menu.name, "標題字型載入：", await page.evaluate(() => document.fonts.check('900 100px "Noto Sans TC"', "活動報名")));
    await page.screenshot({ path: path.join(__dirname, "../web", menu.image), type: "jpeg", quality: 88 });
  }
  await browser.close();
})();
