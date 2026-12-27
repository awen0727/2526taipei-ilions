/** 會徽，以及仿會旗十字繡邊的「出席繡章」。 */
(function () {
  "use strict";
  /** 紅底畫面用去背的獅徽與 1；其他底色用整塊布章。 */
  const MARK = "mark.webp";
  const LOGO = "logo.webp";
  App.logo = name => App.h("img", { className: `logo ${name || ""}`, src: name ? LOGO : MARK, alt: "群愛獅子會 iLions 會徽" });

  /** 布章一圈剛好 12 針，從左上角順時針。 */
  const SPOTS = [[0, 0], [1, 0], [2, 0], [3, 0], [3, 1], [3, 2], [3, 3], [2, 3], [1, 3], [0, 3], [0, 2], [0, 1]];
  const stitch = ([column, row], on, fresh) => {
    const [x, y] = [14 + column * 46, 14 + row * 46];
    return `<g class="${fresh ? "fresh" : ""}" stroke="${on ? "#ffd500" : "#fff"}" stroke-width="${on ? 9 : 2.5}" stroke-linecap="round" opacity="${on ? 1 : .5}"><path d="M${x + 5} ${y + 5}l24 24"/><path d="M${x + 29} ${y + 5}l-24 24"/></g>`;
  };
  /** slots：依時間排列的出席與否（最多 12 針）；fresh：剛繡上、要播放動畫的位置。內容全為數字與固定字串。 */
  App.badge = (slots, count, fresh) => {
    const box = document.createElement("div");
    box.innerHTML = `<svg viewBox="0 0 200 200" role="img" aria-label="出席 ${Number(count)} 場"><rect width="200" height="200" rx="10" fill="#cb2747"/>
      ${SPOTS.map((spot, i) => stitch(spot, slots[i], i === fresh)).join("")}<text x="100" y="112" text-anchor="middle" fill="#fff" font-size="50" font-weight="900">${Number(count)}</text><text x="100" y="134" text-anchor="middle" fill="#fff" font-size="16" font-weight="700">場出席</text></svg>`;
    return box.firstElementChild;
  };
})();
