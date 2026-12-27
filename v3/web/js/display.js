(function () {
  "use strict";
  const { h, show, api, time } = App;

  /** 現場投影或列印：QR Code 固定，人數每 10 秒更新。 */
  App.views.display = async eventId => {
    const count = h("div", { className: "count num" });
    const detail = h("p", { className: "num" });
    const bars = h("div", { className: "groups" });
    const latest = h("ol", {});
    let failures = 0;
    const update = data => {
      count.replaceChildren(String(data.attended), h("small", {}, ` / ${data.totals.members} 位報名`));
      detail.textContent = `連同親友預計 ${data.totals.total} 位`;
      bars.replaceChildren(...data.groups.filter(group => group.going || group.attended).map(group => h("div", {},
        h("span", {}, group.name), h("i", {}, h("b", { style: `width:${Math.min(100, group.attended / Math.max(group.going, group.attended) * 100)}%` })), h("span", { className: "num" }, `${group.attended}/${group.going}`))));
      latest.replaceChildren(...data.latest.slice(0, 3).map(person => h("li", {}, App.label(person), h("span", { className: "num" }, time.clock(person.at)))));
    };
    const first = await api("display", { eventId });
    update(first);
    const { event } = first;
    show(h("main", { className: "display" },
      h("section", { className: "code" }, h("div", { className: "printonly" }, h("h1", {}, event.title), h("p", { className: "num" }, time.full(event.start_at))),
        App.qr(first.url), h("strong", {}, "用 LINE 掃描簽到"), h("p", { className: "soft" }, "活動當天有效")),
      h("section", { className: "info" },
        h("div", { className: "head" }, App.logo(), h("div", {}, h("h1", {}, event.title), h("p", { className: "num" }, `${time.full(event.start_at)}　${event.location}`))),
        h("div", {}, h("p", {}, "已簽到會員"), count, detail), bars, latest,
        h("div", { className: "row", style: "margin-top:auto" }, h("button", { className: "compact", onclick: () => window.print() }, "列印 QR Code"),
          h("button", { className: "compact", onclick: () => App.go("adminEvent", eventId) }, "返回")))));
    App.timer = setInterval(async () => {
      if (document.hidden) return;
      try { update(await api("display", { eventId })); failures = 0; } catch (_error) {
        failures += 1;
        if (failures === 3) App.toast("連線中斷，人數暫時無法更新；QR Code 仍可使用", true);
      }
    }, 10000);
  };
})();
