(function () {
  "use strict";
  const { h, show, toast, confirm, run, api, time } = App;
  const MARK = { bad: "M20 20l24 24M44 20L20 44" };

  /** 簽到成功是點亮徽章，失敗是紅色畫面；現場人員遠遠就能分辨。 */
  function resultScreen(good, title, lines, label) {
    const icon = document.createElement("div");
    icon.innerHTML = `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="${MARK.bad}" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round"/></svg>`;
    if (navigator.vibrate) navigator.vibrate(good ? [30, 50, 60] : 200);
    show(h("main", { className: good ? "result" : "result bad" }, good ? App.logo("medal") : icon.firstChild, h("h1", {}, title), ...lines.filter(Boolean), h("button", { onclick: () => App.go("home") }, label)));
  }

  App.views.checkin = async token => {
    show(h("p", { className: "loading" }, "簽到中…"));
    try {
      const result = await api("checkin", { token });
      resultScreen(true, result.already ? "您已簽到過" : "簽到完成", [
        h("p", { className: "who" }, result.name), h("p", { className: "num" }, `${result.title}　${time.clock(result.checkin_at)}`), h("p", { className: "order num" }, `第 ${result.order} 位到場的獅友`),
        result.party && result.party.going && result.party.total > 1 && h("p", { className: "who" }, `同行${partyText(result.party)}`)
      ], "查看我的活動");
    } catch (error) {
      if (error.code === "UNBOUND") {
        await App.go("home");
        toast("第一次使用請先完成身分綁定，再重新掃描 QR Code", true);
        return;
      }
      resultScreen(false, "尚未簽到", [h("p", { className: "who" }, error.message)], "回到首頁");
    }
  };

  App.views.invite = async code => {
    const invite = await api("invitePeek", { code });
    show(h("main", { className: "phone" }, h("header", { className: "hero slim" }, h("strong", {}, "群愛獅子會"), App.logo()), h("section", { className: "sec stack" },
      h("p", { className: "soft" }, invite.kind === "member" ? "這份邀請屬於" : "您受邀成為"),
      h("h1", {}, invite.label),
      h("p", {}, invite.kind === "member" ? "確認是您本人後，之後用這個 LINE 就能報名和簽到。" : "接受後，這個 LINE 就能進入管理頁。"),
      h("button", { className: "wide", onclick: run(async () => {
        const result = await api("inviteAccept", { code, lineName: App.lineName });
        await App.go(result.kind === "admin" ? "admin" : "home");
        toast(result.message);
      }) }, invite.kind === "member" ? "是我本人，完成綁定" : "接受邀請"),
      h("button", { className: "plain", onclick: () => App.go("home") }, "不是我"))));
  };

  const partyText = party => `共 ${party.total} 位${party.vegetarian ? `，其中 ${party.vegetarian} 位吃素` : ""}`;

  /** 人數加減器，會員端與管理端共用。 */
  App.partyForm = (start, questions = []) => {
    const value = { adults: 0, children: 0, vegetarian: 0, ...start };
    const guests = h("input", { maxLength: 200, value: value.guests || "", placeholder: "例如：林小姐、王小弟" });
    const guestRow = h("label", { style: "margin-top:14px" }, "同行者姓名（選填）", guests);
    const summary = h("p", { className: "answer" });
    const outputs = {};
    const answers = Object.fromEntries(questions.map(question => [question.id, [...(start && start.answers && start.answers[question.id] || [])]]));
    const extra = h("div", { className: "extra" });
    let drawn = 0;
    /** 登記項目：親友也要填的，依人數各列一格；已填的內容在增減人數時保留。 */
    const drawExtra = total => {
      if (drawn === total) return;
      drawn = total;
      extra.replaceChildren(...questions.map(question => {
        const list = answers[question.id];
        const count = question.each ? total : 1;
        const field = i => {
          const who = count === 1 ? "" : i ? `同行 ${i}` : "本人";
          const props = { "aria-label": [question.name, who].filter(Boolean).join(" "), onchange: event => { list[i] = event.target.value; } };
          const box = question.options.length ? h("select", props, h("option", { value: "" }, "請選擇"), question.options.map(option => h("option", { value: option, selected: option === list[i] }, option)))
            : h("input", { ...props, maxLength: 100, value: list[i] || "", placeholder: "沒有就留白" });
          return h("div", { className: "answerrow" }, who && h("span", {}, who), box);
        };
        return h("fieldset", {}, h("legend", {}, question.name), Array.from({ length: count }, (_, i) => field(i)));
      }));
    };
    const refresh = () => {
      if (navigator.vibrate && outputs.adults && outputs.adults.isConnected) navigator.vibrate(8);
      const total = 1 + value.adults + value.children;
      value.vegetarian = Math.min(value.vegetarian, total);
      guestRow.hidden = total === 1;
      drawExtra(total);
      Object.keys(outputs).forEach(key => { outputs[key].textContent = value[key]; });
      summary.textContent = partyText({ total, vegetarian: value.vegetarian });
    };
    const stepper = (key, label) => {
      outputs[key] = h("output", { "aria-label": `${label}人數` });
      const change = by => () => { value[key] = Math.max(0, Math.min(key === "vegetarian" ? 41 : 20, value[key] + by)); refresh(); };
      return h("div", { className: "stepper" }, label, h("div", {},
        h("button", { type: "button", className: "plain", "aria-label": `減少${label}`, onclick: change(-1) }, "−"), outputs[key],
        h("button", { type: "button", className: "plain", "aria-label": `增加${label}`, onclick: change(1) }, "+")));
    };
    const node = h("div", {}, h("div", { className: "stepper" }, "本人", h("span", {}, "1 位")),
      stepper("adults", "攜伴大人"), stepper("children", "小孩"), stepper("vegetarian", "其中吃素"), guestRow, extra, h("div", { style: "margin-top:16px" }, summary));
    refresh();
    const total = () => 1 + value.adults + value.children;
    const unfilled = () => questions.find(question => question.options.length && Array.from({ length: question.each ? total() : 1 }, (_, i) => answers[question.id][i]).some(answer => !question.options.includes(answer)));
    const clean = question => Array.from({ length: question.each ? total() : 1 }, (_, i) => { const answer = answers[question.id][i] || ""; return !question.options.length || question.options.includes(answer) ? answer : ""; });
    return { node, unfilled, read: () => ({ going: true, ...(questions.length ? { answers: Object.fromEntries(questions.map(question => [question.id, clean(question)])) } : {}), adults: value.adults, children: value.children, vegetarian: value.vegetarian, guests: guests.value }) };
  };

  /** 已填的登記項目，會員端與管理端共用。 */
  App.answerList = (questions, answers) => {
    const rows = questions.map(question => [question.name, (answers[question.id] || []).filter(Boolean).join("、")]).filter(([, value]) => value);
    return rows.length > 0 && h("dl", { className: "facts" }, rows.map(([name, value]) => [h("dt", {}, name), h("dd", {}, value)]));
  };

  const adminButton = home => home.admin && h("button", { className: "ghost compact", onclick: run(() => App.go("admin")) }, "管理後台");

  const longDay = at => `${Number(at.slice(5, 7))} 月 ${time.day(at)} 日（${time.week(at).slice(-1)}）${time.clock(at)}`;
  /** 報名截止時間；管理者提前關閉時不顯示日期，免得誤會還能報名。 */
  const deadline = event => (event.reg_open ? `報名截止：${longDay(event.reg_deadline)}` : event.reg_status === "closed" ? "報名已關閉" : `報名已於 ${longDay(event.reg_deadline)} 截止`);

  function hero(event, home) {
    const days = App.daysTo(event.start_at);
    return h("header", { className: event.status === "canceled" ? "hero off" : "hero" },
      h("div", { className: "row between" }, h("span", {}, `${home.member.honor}，您好`), adminButton(home)), App.logo(),
      h("h1", {}, event.title), h("p", { className: "when num" }, longDay(event.start_at)),
      event.location && h("p", { className: "where" }, event.location),
      event.status !== "canceled" && h("p", { className: "until num" }, deadline(event)),
      h("span", { className: "left num" }, event.status === "canceled" ? "活動已取消" : days > 0 ? `還有 ${days} 天` : "就是今天"));
  }

  function chooseParty(event, home) {
    const form = App.partyForm(event.reply && event.reply.going ? event.reply : null, event.questions);
    const box = document.querySelector(".rsvp");
    box.classList.remove("float");
    box.replaceChildren(h("h2", {}, "幾位一起來？"), form.node, h("div", { className: "row", style: "margin-top:14px" }, h("button", { className: "wide", onclick: run(async () => { const gap = form.unfilled(); if (gap) throw new Error(`請選擇「${gap.name}」`); await reply(event, form.read()); }) }, "確認報名"), h("button", { className: "quiet", onclick: () => drawHome(home, event.event_id) }, "先不要")));
    box.scrollIntoView({ block: "center" });
  }

  async function reply(event, answer) {
    const first = answer.going && !(event.reply && event.reply.going);
    const result = await api("rsvp", { eventId: event.event_id, ...answer });
    if (first && navigator.vibrate) navigator.vibrate([20, 40, 30]);
    await App.go("home", event.event_id, first);
    toast(result.message);
  }

  function mapLink(event) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(event.address || event.location)}`;
  }
  function calendarLink(event) {
    const stamp = hours => new Date(Date.parse(`${event.start_at}:00+08:00`) + hours * 3600000).toISOString().replace(/[-:]|\.\d+/g, "");
    return `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: "TEMPLATE", text: event.title, dates: `${stamp(0)}/${stamp(3)}`, location: [event.location, event.address].filter(Boolean).join(" ") })}`;
  }

  /** 報名區。未回覆時固定在畫面下方，不必捲動就能回答。 */
  function rsvpPanel(event, home) {
    const answer = event.reply;
    if (event.status === "canceled") return null;
    const decline = run(async () => {
      if (answer && answer.going && !await confirm("改成不克出席？", "原本登記的同行人數會一併取消。", "不克出席", true)) return;
      await reply(event, { going: false });
    });
    const open = event.reg_open && !event.attended_at;
    const join = h("button", { className: "wide", onclick: () => chooseParty(event, home) }, "我會參加");
    const until = h("p", { className: "small soft num" }, "報名已截止，要修改請聯絡管理者。");
    if (event.attended_at) return h("section", { className: "rsvp" }, pass(answer && answer.going ? answer.total : 1, "已簽到", `${time.clock(event.attended_at)} 到場`));
    if (answer && answer.going) {
      return h("section", { className: "rsvp" }, pass(answer.total, "期待與您見面", [answer.total > 1 ? `含同行 ${answer.total - 1} 位` : "您本人出席", answer.vegetarian && `${answer.vegetarian} 位吃素`].filter(Boolean).join("，")),
        answer.missing.length > 0 && open && h("div", { className: "answer no stack" }, h("strong", {}, `還沒選：${answer.missing.join("、")}`), h("div", {}, h("button", { className: "compact", onclick: () => chooseParty(event, home) }, "現在填寫"))),
        App.answerList(event.questions, answer.answers),
        event.checkin_open && h("p", {}, "到現場後，用 LINE 掃描 QR Code 簽到。"),
        open ? h("div", { className: "row" }, h("button", { className: "plain compact", onclick: () => chooseParty(event, home) }, event.questions.length ? "修改報名" : "修改人數"), h("button", { className: "quiet compact", onclick: decline }, "改為不克出席")) : until);
    }
    if (!open) return h("section", { className: "rsvp" }, answer && h("strong", {}, "您已回覆不克出席"), until);
    if (answer) return h("section", { className: "rsvp" }, h("p", {}, h("strong", {}, "已收到，這次不克出席。"), "改變心意隨時可以再回覆。"), join);
    return h("section", { className: "rsvp float" }, h("div", { className: "two" }, join, h("button", { className: "plain wide", onclick: decline }, "不克出席")));
  }
  const pass = (count, title, detail) => h("div", { className: "pass" }, h("div", { className: "seat num" }, h("span", {}, count, h("small", {}, "位"))), h("div", {}, h("strong", {}, title), h("p", { className: "soft num" }, detail)));

  function crowdPanel(event, home) {
    const { going, total, people } = event.crowd;
    if (!going || event.status === "canceled") return null;
    const mine = event.reply && event.reply.going;
    return h("section", { className: "sec" }, h("div", {}, h("h2", {}, "參加名單"), h("p", { className: "soft num" }, `${going} 位獅友${total > going ? `，連同親友共 ${total} 位` : ""}`)),
      people.length > 0 ? h("ul", { className: "peers" }, people.map(person => h("li", { className: person.me ? "me" : "" }, h("span", { className: "patch" }, person.name[0].toUpperCase()), person.name, person.more > 0 && h("small", { className: "num soft" }, ` +${person.more}`))))
        : h("p", { className: "soft" }, mine ? "您也在其中。" : "就等您了。"));
  }

  function infoPanel(event) {
    const details = [["地址", event.address], ["費用", event.fee], ["服裝", event.dress], ["停車", event.parking]].filter(([, value]) => value);
    const canceled = event.status === "canceled";
    const anchor = (href, name) => h("a", { className: "button plain", href, target: "_blank", rel: "noopener" }, name);
    return h("section", { className: "sec stack" }, h("h2", {}, "當天資訊"), event.note && h("p", { className: "note" }, event.note),
      details.length > 0 && h("dl", { className: "facts" }, details.map(([name, value]) => [h("dt", {}, name), h("dd", {}, value)])),
      !canceled && h("div", { className: "row" }, (event.location || event.address) && anchor(mapLink(event), "開啟導航"), anchor(calendarLink(event), "加入行事曆"), event.link_url && anchor(event.link_url, "照片與資料")));
  }

  function badgePanel(home, event, lit) {
    const recent = home.history.slice(0, 11).reverse();
    const attended = home.history.filter(item => item.attended_at).length;
    const going = event && (event.attended_at || event.reply && event.reply.going);
    const slots = [...recent.map(item => Boolean(item.attended_at)), ...(going ? [true] : [])];
    const now = event && event.attended_at ? 1 : 0;
    return h("section", { className: "sec" }, h("h2", {}, "我的出席繡章"), h("div", { className: "ring" }, App.badge(slots, attended + now, lit && going ? slots.length - 1 : -1),
      h("div", {}, h("p", {}, "每出席一場，就在布章上繡一針。"), h("p", {}, h("strong", { className: "num" }, home.history.length ? `${home.history.length} 場活動，出席 ${attended} 場` : "第一針等您來繡")), going && !now && h("p", { className: "small soft" }, "這一場的位置已為您保留。"))));
  }

  function drawHome(home, eventId, toRecord, lit) {
    const member = home.member;
    const event = home.upcoming.find(item => item.event_id === eventId) || home.upcoming.find(item => item.status === "active") || home.upcoming[0];
    const others = home.upcoming.filter(item => item !== event);
    const { birthdays, last, month } = home.community;
    const profile = () => {
      const phone = h("input", { type: "tel", inputMode: "numeric", value: home.phone, placeholder: "0912345678" });
      const greet = h("input", { type: "checkbox", checked: home.greet });
      const close = App.dialog("我的資料", h("p", {}, App.label(member)), h("form", { className: "stack", onsubmit: run(async () => {
        const result = await api("saveProfile", { phone: phone.value, greet: greet.checked });
        close();
        await App.go("home", event && event.event_id);
        toast(result.message);
      }) }, h("label", {}, "手機號碼", phone), h("label", { className: "check" }, greet, h("span", {}, "公開生日祝福", h("span", { className: "hint" }, "關閉後，不會出現在壽星名單，也不會收到祝福"))), h("button", {}, "儲存")));
    };
    const record = h("section", { className: "sec stack" }, h("h2", {}, "我的紀錄"),
      home.history.length ? h("ul", { className: "list" }, home.history.map(item => h("li", {}, h("div", {}, item.title, h("div", { className: "small soft num" }, time.full(item.start_at)), item.link_url && h("a", { className: "small", href: item.link_url, target: "_blank", rel: "noopener" }, "照片與資料")),
        h("span", { className: item.attended_at ? "tag blue" : "tag" }, item.attended_at ? "出席" : "未出席")))) : h("p", { className: "soft" }, "活動結束後，出席紀錄會顯示在這裡。"),
      h("div", {}, h("button", { className: "plain compact", onclick: profile }, "修改我的資料")));
    show(h("main", { className: "phone" },
      event ? [hero(event, home), rsvpPanel(event, home), crowdPanel(event, home)] : h("header", { className: "hero" }, h("div", { className: "row between" }, h("span", {}, `${member.honor}，您好`), adminButton(home)), App.logo(), h("h1", {}, "下一場活動籌備中"), h("p", { className: "where" }, "有新活動時，會在群組通知您。")),
      others.length > 0 && h("section", { className: "sec stack" }, h("h2", {}, "其他活動"), h("ul", { className: "list" }, others.map(item => h("li", {},
        h("button", { className: "item", onclick: () => { window.scrollTo(0, 0); drawHome(home, item.event_id); } }, h("strong", {}, item.title), h("div", { className: "small soft num" }, time.full(item.start_at)), item.status !== "canceled" && h("div", { className: "small soft num" }, deadline(item))),
        h("span", { className: item.reply && item.reply.going ? "tag blue" : "tag" }, item.status === "canceled" ? "已取消" : item.reply ? (item.reply.going ? "已報名" : "不克出席") : "未回覆"))))),
      event && infoPanel(event), badgePanel(home, event, lit),
      birthdays.length > 0 && h("section", { className: "sec" }, h("h2", {}, `${month} 月壽星`), h("ul", { className: "stars num" }, birthdays.map(person => h("li", {}, h("b", {}, `${month}/${person.day}`), person.name)))),
      last && h("section", { className: "sec last" }, h("h2", {}, `上一場：${last.title}`), h("p", {}, h("b", { className: "num" }, last.attended), " 位獅友到場"), last.link_url && h("a", { className: "button ghost", href: last.link_url, target: "_blank", rel: "noopener" }, "看活動照片")),
      record));
    if (toRecord) record.scrollIntoView();
    else if (lit) document.querySelector(".rsvp").scrollIntoView({ block: "center" });
  }

  function bindForm(home) {
    if (home.pending) {
      return h("section", { className: "stack" }, h("h1", {}, "申請審核中"), h("p", {}, "管理者確認後就能使用。若活動即將開始，請直接找現場人員簽到。"),
        h("button", { className: "plain", onclick: run(() => App.go("home")) }, "重新查看"));
    }
    const name = h("input", { required: true, maxLength: 30, autocomplete: "name" });
    const phone = h("input", { required: true, type: "tel", inputMode: "numeric", autocomplete: "tel", placeholder: "0912345678" });
    return h("section", {}, h("form", { className: "stack", onsubmit: run(async () => {
      await api("apply", { name: name.value, phone: phone.value, lineName: App.lineName });
      await App.go("home");
    }) },
    h("h1", {}, "第一次使用"), h("p", {}, "請填寫中文姓名和手機，管理者確認後就能報名。如果收到寫著您名字的個人邀請連結，點開它就能直接完成，不用填寫。"),
    h("label", {}, "中文姓名", name), h("label", {}, "手機號碼", phone, h("span", { className: "hint" }, "只供管理者確認身分。")),
    h("button", { className: "wide" }, "送出申請")));
  }

  App.views.record = () => App.views.home(null, false, true);
  App.views.home = async (eventId, lit, toRecord) => {
    const home = await api("home");
    if (home.member) return drawHome(home, eventId, toRecord, lit);
    show(h("main", { className: "phone" }, h("header", { className: "hero slim" }, h("div", { className: "row between" }, h("strong", {}, "群愛獅子會"), adminButton(home)), App.logo()), h("div", { className: "sec" }, home.admin && h("p", { className: "note soft" }, "您目前是管理者，還沒綁定會員身分。如果您也是會員，可到管理後台的「會員」頁點自己的名字，產生邀請連結。\n\n"), bindForm(home))));
  };
})();
