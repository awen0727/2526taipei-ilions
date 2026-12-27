/** 抽獎大螢幕：名字滾動後停在後端抽出的結果。 */
(function () {
  "use strict";
  const { h, show, api, run, dialog, confirm, toast } = App;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  App.views.draw = async (eventId = "") => {
    let state = await api("drawState", { eventId });
    let prizeName = "";
    let batchSize = 0; // 0＝一次抽完
    let busy = false;
    const left = prize => prize.count - state.winners.filter(row => row.prize === prize.name && !row.absent).length;
    const plate = (row, extra) => h("div", { className: `name ${extra || ""}` }, h("strong", {}, row.name), row.position && h("small", {}, row.position));
    const refresh = async () => { state = await api("drawState", { eventId }); };

    function render(won) {
      const { prizes } = state.plan;
      const prize = prizes.find(item => item.name === prizeName) || prizes.find(item => left(item) > 0) || prizes[0];
      prizeName = prize.name;
      const rest = left(prize);
      const count = Math.min(batchSize || rest, rest, state.pool.length);
      const stage = h("div", { className: "drum", "aria-live": "polite" }, won ? won.map(row => plate(row, "won")) : h("p", {}, !state.pool.length ? "名單裡沒有可以抽的人，請按「獎項與名單」調整" : rest ? "準備抽獎" : "這個獎項已經抽完"));
      stage.classList.toggle("many", Boolean(won && won.length > 6));
      const start = h("button", { className: "go", disabled: !count, onclick: run(async () => {
        if (busy) return;
        busy = true;
        lock(true);
        const ask = api("draw", { eventId, prize: prize.name, count, batch: crypto.randomUUID() });
        ask.catch(() => {});
        try {
          stage.classList.toggle("many", count > 6);
          stage.setAttribute("aria-live", "off");
          const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
          const until = Date.now() + (still ? 0 : 2600);
          const pick = () => state.pool[Math.floor(Math.random() * state.pool.length)]; // 只是動畫，結果由後端決定
          while (Date.now() < until) { stage.replaceChildren(...Array.from({ length: count }, () => plate(pick()))); await pause(70); }
          const result = await ask;
          await refresh();
          busy = false;
          render(result.won);
        } catch (error) {
          busy = false;
          await refresh().catch(() => {});
          render();
          throw error;
        }
      }) }, count ? `抽出 ${count} 位` : rest ? "沒有人可抽" : "已抽完");
      const size = (value, name) => h("button", { "aria-pressed": String(batchSize === value), onclick: () => { batchSize = value; render(); } }, name);
      const results = prizes.map(item => [item.name, state.winners.filter(row => row.prize === item.name)])
        .concat([["其他獎項", state.winners.filter(row => !prizes.some(item => item.name === row.prize))]]).filter(([, rows]) => rows.length);
      const page = h("main", { className: "draw" },
        h("header", {}, App.logo(), h("div", { className: "grow" }, h("h1", {}, state.title), h("p", { className: "num" }, `${state.plan.source === "custom" ? "自訂名單" : state.sources[state.plan.source]} ${state.total} 位，還有 ${state.pool.length} 位可抽`)),
          h("button", { className: "compact", onclick: setup }, "獎項與名單"), h("button", { className: "compact", onclick: run(async () => { if (document.fullscreenElement) await document.exitFullscreen(); await App.go("admin"); }) }, "返回")),
        h("div", { className: "prizes" }, prizes.map(item => h("button", { "aria-pressed": String(item === prize), onclick: () => { prizeName = item.name; render(); } }, item.name, h("small", { className: "num" }, left(item) > 0 ? `剩 ${left(item)} 位` : "已抽完")))),
        h("h2", { className: "title" }, prize.name), stage,
        h("div", { className: "controls" }, start, rest > 1 && h("div", { className: "segment" }, size(0, "一次抽完"), size(1, "一次一位"))),
        results.length > 0 && h("section", { className: "winners" }, h("div", { className: "row between" }, h("h3", {}, "得獎名單"), h("div", { className: "row" },
          h("button", { className: "compact", onclick: () => App.copy(`${state.title} 得獎名單\n\n${results.map(([name, rows]) => `【${name}】\n${rows.filter(row => !row.absent).map(row => row.name).join("\n")}`).join("\n\n")}`) }, "複製名單"),
          h("button", { className: "compact", onclick: reset }, "清除重來"))),
        results.map(([name, rows]) => h("div", {}, h("b", {}, name), h("div", {}, rows.map(row => h("button", { className: row.absent ? "off" : "", disabled: row.absent, onclick: () => absent(row) }, row.name, row.absent && "（不在場）")))))));
      const lock = on => page.querySelectorAll("button").forEach(button => { button.disabled = on; });
      show(page);
    }

    async function absent(row) {
      if (!await confirm(`${row.name} 不在場？`, `會空出「${row.prize}」的名額，可以再抽一位。${row.name} 不會再被抽到。`, "標為不在場", true)) return;
      try { await api("drawAbsent", { eventId, id: row.id }); await refresh(); prizeName = row.prize; render(); } catch (error) { toast(error.message, true); }
    }
    async function reset() {
      if (!await confirm("清除全部抽獎結果？", "所有得獎紀錄都會刪除，每個人都能重新被抽到。適合正式開始前清掉測試結果。", "全部清除", true)) return;
      try { await api("drawReset", { eventId }); await refresh(); prizeName = ""; render(); toast("已清除，可以重新開始"); } catch (error) { toast(error.message, true); }
    }

    function setup() {
      const { plan, sources } = state;
      const custom = h("textarea", { rows: 7, value: plan.custom.join("\n"), placeholder: "王大明\n李小華" });
      const customBox = h("label", { hidden: plan.source !== "custom" }, "自訂名字（一行一位，重複的只算一次）", custom);
      const source = h("select", { onchange: () => { customBox.hidden = source.value !== "custom"; } }, Object.entries(sources).filter(([key]) => eventId || !["attended", "going"].includes(key)).map(([key, name]) => h("option", { value: key, selected: key === plan.source }, name)));
      const list = h("div", { className: "stack" });
      const add = (prize = { name: "", count: 1 }) => {
        const row = h("div", { className: "prize-row" }, h("input", { value: prize.name, placeholder: "獎項名稱", "aria-label": "獎項名稱", maxLength: 40 }), h("input", { type: "number", min: 1, max: 200, value: prize.count, "aria-label": "名額" }), h("button", { type: "button", className: "quiet compact", onclick: () => row.remove() }, "移除"));
        list.append(row);
      };
      plan.prizes.forEach(add);
      const close = dialog("獎項與名單", h("form", { className: "stack", onsubmit: run(async () => {
        const prizes = [...list.children].map(row => { const [name, count] = row.querySelectorAll("input"); return { name: name.value, count: count.value }; }).filter(prize => prize.name.trim());
        await api("drawSave", { eventId, source: source.value, custom: custom.value.split(/[\n,，、]/), prizes });
        await refresh();
        close();
        render();
        toast("已儲存");
      }) }, h("label", {}, "從哪份名單抽", source), customBox, h("h3", {}, "獎項與名額"), list, h("button", { type: "button", className: "plain", onclick: () => add() }, "新增獎項"), h("button", {}, "儲存")));
    }
    render();
  };
})();
