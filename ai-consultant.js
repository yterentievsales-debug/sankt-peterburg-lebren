/* ИИ консультант Лебрен: локальный движок на базе знаний сайта.
   Без внешних API: разбирает свободный текст, считает ориентир по прайсу,
   собирает заявку и передаёт её в WhatsApp. */
(() => {
  const dock = document.getElementById("ai");
  if (!dock) return;

  const panel = dock.querySelector(".chat__panel");
  const body = dock.querySelector("[data-chat-body]");
  const chipsBox = dock.querySelector("[data-chat-chips]");
  const form = dock.querySelector("[data-chat-form]");
  const input = dock.querySelector("[data-chat-input]");
  const sendBtn = dock.querySelector(".chat__send");
  const closeBtn = dock.querySelector("[data-chat-close]");
  const resetBtn = dock.querySelector("[data-chat-reset]");
  const agent = document.querySelector(".agent");

  const state = {
    open: false,
    started: false,
    busy: false,
    pending: null,
    typing: null,
    slots: { service: null, rooms: null, area: 0, phone: null }
  };

  const PHONE = "+7 812 509 27 22";
  const ADDRESS = "Малая Морская ул., 11, Санкт-Петербург";
  const ROOMS = {
    studio: { label: "Студия", many: "Студия", price: 950000, max: 45 },
    "1": { label: "1 комната", many: "Одна комната", price: 1100000, max: 58 },
    "2": { label: "2 комнаты", many: "Две комнаты", price: 1700000, max: 85 },
    "3": { label: "3 комнаты", many: "Три комнаты", price: 2400000, max: 115 }
  };
  const AREA_TIERS = [
    { area: 50, price: 1250000 },
    { area: 70, price: 1700000 },
    { area: 100, price: 2400000 }
  ];
  const SERVICES = {
    remont: "Ремонт под ключ",
    design: "Дизайн проект",
    both: "Ремонт и дизайн проект"
  };

  const digits = (s) => String(s).replace(/\D/g, "");
  const fmt = (n) => Math.round(n).toLocaleString("ru-RU").replace(/\s/g, "\u00a0") + "\u00a0₽";
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  function norm(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[\u00a0\u202f]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function maskPhone(value) {
    let d = digits(value);
    if (!d) return "";
    if (d[0] !== "7" && d[0] !== "8") d = "7" + d;
    if (d[0] === "8") d = "7" + d.slice(1);
    d = d.slice(0, 11);
    let out = "+7";
    if (d.length > 1) out += " (" + d.slice(1, 4);
    if (d.length >= 5) out += ") " + d.slice(4, 7);
    if (d.length >= 8) out += " " + d.slice(7, 9);
    if (d.length >= 10) out += " " + d.slice(9, 11);
    return out;
  }

  /* ---------- распознавание ---------- */
  function detectRooms(t) {
    if (/(студи|студию|студии|студ)/.test(t)) return "studio";
    if (/(двушк|двухкомнат|две комнат|2 комнат|2комнат|2к\b)/.test(t)) return "2";
    if (/(трешк|трехкомнат|три комнат|3 комнат|3комнат|3к\b)/.test(t)) return "3";
    if (/(однушк|однокомнат|одна комнат|1 комнат|1комнат|1к\b)/.test(t)) return "1";
    return null;
  }

  function parseArea(text) {
    const t = norm(text);
    const m = t.match(/(\d{1,3})(?:[.,]\d{1,2})?\s*(?:кв\.?\s*м|кв\.?м|м2|м²|квадрат[а-я]*|метр[а-я]*)/);
    const alt = m ? null : t.match(/площад[а-я]*\s*(\d{1,3})/);
    const n = m ? parseInt(m[1], 10) : alt ? parseInt(alt[1], 10) : 0;
    return n >= 12 && n <= 400 ? n : 0;
  }

  function detectService(t) {
    const design = /дизайн|проект|планировк|визуализац|чертеж|зон/.test(t);
    const remont = /ремонт|под ключ|отделк|обои|стяжк|плитк|санузел|косметическ|чистов/.test(t);
    if (design && remont) return "both";
    if (design) return "design";
    if (remont) return "remont";
    return null;
  }

  const KB = [
    { id: "price", k: ["сколько", "стоит", "стоимост", "цена", "цены", "прайс", "смет", "расчет", "почем", "бюджет", "ориентир"] },
    { id: "estimate", k: ["посчита", "рассчита", "калькул", "узнать цену"] },
    { id: "design", k: ["дизайн", "проект", "планировк", "визуализац", "чертеж", "зон"] },
    { id: "remont", k: ["ремонт", "под ключ", "отделк", "обои", "стяжк", "плитк", "санузел"] },
    { id: "timing", k: ["срок", "когда", "долго", "быстро", "начать", "начало", "успеете", "ждать"] },
    { id: "steps", k: ["этап", "как проходит", "как работаете", "порядок", "с чего начать"] },
    { id: "smeta", k: ["фиксир", "доплат", "подорож", "дороже", "сумма", "составля", "из чего"] },
    { id: "guarantee", k: ["гарант", "приемк", "претенз", "брак", "качеств", "договор"] },
    { id: "materials", k: ["материал", "закуп", "ламинат", "краск", "плитк", "обои"] },
    { id: "address", k: ["адрес", "где вы", "офис", "находит", "метро", "часы", "график", "выходн"] },
    { id: "contacts", k: ["телефон", "позвонить", "связаться", "контакт", "ватсап", "вотсап", "whatsapp", "почта"] },
    { id: "reviews", k: ["отзыв", "рейтинг", "яндекс", "карт"] },
    { id: "booking", k: ["замер", "записа", "запись", "встрет", "приехать", "консультац", "смотреть"] },
    { id: "payment", k: ["оплат", "предоплат", "аванс", "рассрочк", "этап"] },
    { id: "noise", k: ["тишин", "сосед", "шум"] },
    { id: "human", k: ["менеджер", "человек", "живой", "администратор", "оператор", "перезвон"] },
    { id: "identity", k: ["ты бот", "вы бот", "это бот", "чат бот", "чатбот", "робот", "нейросет", "ты кто", "вы кто", "искусственн"] },
    { id: "thanks", k: ["спасибо", "благодар", "супер", "отлично", "понял", "ясно", "хорошо"] },
    { id: "hello", k: ["здравств", "привет", "добрый"] },
    { id: "bye", k: ["пока", "до свидан"] }
  ];

  function bestIntent(t) {
    let best = null;
    let score = 0;
    KB.forEach((item) => {
      let s = 0;
      item.k.forEach((kw) => {
        if (t.indexOf(kw) !== -1) s += kw.length + 2;
      });
      if (s > score) {
        score = s;
        best = item.id;
      }
    });
    return score >= 4 ? best : null;
  }

  /* ---------- сообщения ---------- */
  function scrollChat() {
    if (!body) return;
    body.scrollTop = body.scrollHeight;
    requestAnimationFrame(() => {
      body.scrollTop = body.scrollHeight;
    });
  }

  function addUser(text) {
    const d = document.createElement("div");
    d.className = "msg msg--user";
    d.textContent = text;
    body.appendChild(d);
    scrollChat();
  }

  function addBot(html) {
    const d = document.createElement("div");
    d.className = "msg msg--bot";
    d.innerHTML = html;
    body.appendChild(d);
    scrollChat();
    return d;
  }

  function showTyping() {
    if (!state.typing) {
      state.typing = document.createElement("div");
      state.typing.className = "chat__typing";
      state.typing.innerHTML = "<span></span><span></span><span></span>";
    }
    state.typing.hidden = false;
    body.appendChild(state.typing);
    scrollChat();
  }

  function hideTyping() {
    if (state.typing) state.typing.hidden = true;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function botSay(html, delay) {
    showTyping();
    await sleep(delay != null ? delay : Math.min(1500, 380 + String(html).length * 2.1));
    hideTyping();
    return addBot(html);
  }

  function setChips(list) {
    if (!chipsBox) return;
    chipsBox.innerHTML = "";
    (list || []).forEach((pair) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chat__chip";
      b.textContent = pair[0];
      b.addEventListener("click", () => {
        if (state.busy) return;
        if (String(pair[1]).charAt(0) === "@") handleCommand(pair[1]);
        else send(pair[1]);
      });
      chipsBox.appendChild(b);
    });
  }

  /* ---------- заявка ---------- */
  function estimateText() {
    const s = state.slots;
    if (!s.rooms) return "";
    if (s.service === "design") return "";
    const r = ROOMS[s.rooms];
    return "от " + fmt(r.price) + (s.service === "both" ? " + дизайн" : "");
  }

  function leadLines() {
    const s = state.slots;
    const lines = ["Заявка с сайта «Лебрен»"];
    if (s.phone) lines.push("Телефон: " + s.phone);
    if (s.service) lines.push("Что нужно: " + SERVICES[s.service]);
    const flat = [s.rooms ? ROOMS[s.rooms].many : "", s.area ? s.area + " кв. м" : ""].filter(Boolean).join(", ");
    if (flat) lines.push("Квартира: " + flat);
    const est = estimateText();
    if (est) lines.push("Ориентир по прайсу: " + est);
    return lines.join("\n");
  }

  function waLink() {
    const num = digits(document.body.dataset.wa || "78125092722");
    return "https://wa.me/" + num + "?text=" + encodeURIComponent(leadLines());
  }

  function leadCard() {
    const s = state.slots;
    const rows = [];
    if (s.phone) rows.push(["Телефон", s.phone]);
    if (s.service) rows.push(["Что нужно", SERVICES[s.service]]);
    if (s.rooms) rows.push(["Квартира", ROOMS[s.rooms].many]);
    if (s.area) rows.push(["Площадь", s.area + " м²"]);
    const est = estimateText();
    if (est) rows.push(["Ориентир", est, "total"]);

    const card = document.createElement("div");
    card.className = "msg__card";
    card.innerHTML =
      '<div class="card-top"><b>Заявка на замер</b><span>Лебрен</span></div>' +
      "<dl>" +
      rows.map((r) => '<div class="row' + (r[2] ? " " + r[2] : "") + '"><span>' + r[0] + "</span><b>" + esc(r[1]) + "</b></div>").join("") +
      "</dl>" +
      '<a class="card-wa" href="' + waLink() + '" target="_blank" rel="noopener">Отправить в WhatsApp</a>' +
      '<div class="card-foot">Отправьте заявку в WhatsApp: администратор увидит запись и подтвердит день и время.</div>';
    body.appendChild(card);
    scrollChat();
  }

  async function startLead() {
    state.pending = "phone";
    const s = state.slots;
    const known = [];
    if (s.service) known.push(SERVICES[s.service].toLowerCase());
    if (s.rooms) known.push(ROOMS[s.rooms].label.toLowerCase());
    if (s.area) known.push(s.area + " кв. м");
    const pre = known.length ? "Записал: <b>" + known.join(", ") + "</b>.<br>" : "";
    await botSay(
      pre +
        "Оставьте номер телефона, и я соберу заявку на замер. Администратор перезвонит по будням с 9:00 до 18:00." +
        '<span class="hint">Например: +7 921 425 65 43.</span>'
    );
    setChips([
      ["Пока не готов", "@later"],
      ["Позвонить самому", "Как с вами связаться?"]
    ]);
  }

  async function completeLead() {
    state.pending = null;
    await botSay("Записал номер <b>" + esc(state.slots.phone) + "</b>. Заявка собрана.", 650);
    leadCard();
    await sleep(420);
    await botSay(
      "Дальше администратор перезвонит и подтвердит день и время. Если удобнее без звонка, отправьте заявку в WhatsApp, кнопка есть в карточке выше." +
        '<span class="hint">Я на связи круглосуточно: могу рассказать про смету, сроки или дизайн проект.</span>'
    );
    setChips([
      ["Смета и сроки", "Как составляете смету?"],
      ["Дизайн проект", "Расскажите про дизайн проект"],
      ["Записаться на замер", "@form"]
    ]);
  }

  /* ---------- ответы ---------- */
  async function answerPrice() {
    const s = state.slots;
    if (s.rooms || s.area || s.service) {
      await estimateReply();
      return;
    }
    await botSay(
      "<b>Ремонт под ключ по прайсу:</b>" +
        '<span class="ln">студия от ' + fmt(950000) + "</span>" +
        '<span class="ln">одна комната от ' + fmt(1100000) + "</span>" +
        '<span class="ln">две комнаты от ' + fmt(1700000) + "</span>" +
        '<span class="ln">три комнаты от ' + fmt(2400000) + "</span>" +
        '<span class="ln">по площади: 50 кв. м от ' + fmt(1250000) + ", 70 кв. м от " + fmt(1700000) + ", 100 кв. м от " + fmt(2400000) + "</span>" +
        '<span class="hint">Точную смету составляем после замера. Скажите, сколько комнат, и я назову ориентир для вашей квартиры.</span>'
    );
    setChips([
      ["Студия", "Студия, сколько стоит?"],
      ["1 комната", "Одна комната, сколько стоит?"],
      ["2 комнаты", "Две комнаты, сколько стоит?"],
      ["3 комнаты", "Три комнаты, сколько стоит?"]
    ]);
  }

  async function estimateReply() {
    const s = state.slots;
    if (!s.rooms && !s.area) {
      state.pending = "rooms";
      await botSay(
        "Стоимость зависит от квартиры и состава работ. <b>Сколько комнат?</b>" +
          '<span class="hint">Можно написать площадь: например, «62 квадрата».</span>'
      );
      setChips([
        ["Студия", "Студия"],
        ["1 комната", "1 комната"],
        ["2 комнаты", "2 комнаты"],
        ["3 комнаты", "3 комнаты"]
      ]);
      return;
    }

    if (s.service === "design" && !s.rooms && s.area) {
      await botSay(
        "Дизайн проект для <b>" + s.area + " кв. м</b> считаем после замера: цена зависит от состава, количества визуализаций и чертежей." +
          '<span class="hint">Могу записать на замер: посмотрим квартиру и обсудим, какой формат проекта нужен.</span>'
      );
      setChips([
        ["Записаться на замер", "@form"],
        ["Что входит в дизайн проект", "Что входит в дизайн проект?"],
        ["Сроки", "Сколько длится ремонт?"]
      ]);
      return;
    }

    if (s.rooms) {
      const r = ROOMS[s.rooms];
      const design = s.service === "design";
      const both = s.service === "both";
      let html = "";
      if (design) {
        html =
          "<b>Дизайн проект</b> для квартиры (" + r.label.toLowerCase() + ")" +
          '<span class="ln">планировка, зонирование и пакет чертежей для строителей</span>' +
          '<span class="ln">цену называем после замера: она зависит от площади и состава</span>' +
          '<span class="hint">Точную цену назовём после замера.</span>';
      } else {
        html =
          "<b>" + r.many + (both ? ", ремонт и дизайн" : ", ремонт под ключ") + "</b>" +
          '<span class="ln">ориентир: <b>от ' + fmt(r.price) + "</b>" + (both ? ", дизайн проект считаем отдельно" : "") + "</span>" +
          '<span class="ln">в сумму входят работы от черновых до чистовой отделки и уборка после ремонта</span>' +
          (s.area ? '<span class="ln">площадь: ' + s.area + " кв. м</span>" : "");
        if (s.area && s.area > r.max) {
          html += '<span class="hint">Площадь больше типовой для этой квартиры, поэтому после замера сумма может быть выше.</span>';
        }
        html += '<span class="hint">Точную смету составляем после замера и фиксируем до начала работ.</span>';
      }
      await botSay(html);
      setChips([
        ["Записаться на замер", "@form"],
        ["Что входит в ремонт", "Что входит в ремонт под ключ?"],
        ["Дизайн проект", "Расскажите про дизайн проект"]
      ]);
      return;
    }

    /* известна только площадь */
    const nearest = AREA_TIERS.slice().sort((a, b) => Math.abs(a.area - s.area) - Math.abs(b.area - s.area))[0];
    let html = "<b>Площадь " + s.area + " кв. м.</b> В прайсе три ориентира:";
    AREA_TIERS.forEach((tier) => {
      html += '<span class="ln">' + tier.area + " кв. м от " + fmt(tier.price) + "</span>";
    });
    html += '<span class="hint">';
    if (Math.abs(nearest.area - s.area) <= 3) {
      html += "Для " + s.area + " кв. м ближайший ориентир: от " + fmt(nearest.price) + ". ";
    }
    html += "Скажите количество комнат, и я уточню цену. Точную сумму назовём после замера.</span>";
    await botSay(html);
    setChips([
      ["Студия", "Студия " + s.area + " кв. м"],
      ["1 комната", "1 комната " + s.area + " кв. м"],
      ["2 комнаты", "2 комнаты " + s.area + " кв. м"],
      ["3 комнаты", "3 комнаты " + s.area + " кв. м"]
    ]);
  }

  async function answerDesign() {
    await botSay(
      "<b>Дизайн проект</b> нужен, чтобы строители работали по чертежам, а не по эскизам на словах. Делаем три формата: эскизный, стандартный и полный." +
        '<span class="ln">планировка и зонирование квартиры</span>' +
        '<span class="ln">визуализации, чтобы увидеть результат до работ</span>' +
        '<span class="ln">пакет чертежей для строителей</span>' +
        '<span class="hint">Цену называем после замера: она зависит от площади и состава проекта.</span>'
    );
    setChips([
      ["Записаться на замер", "@form"],
      ["Сколько стоит ремонт?", "Сколько стоит ремонт под ключ?"],
      ["Сроки", "Сколько длится ремонт?"]
    ]);
  }

  async function answerRemont() {
    await botSay(
      "<b>Ремонт под ключ</b>: работы от черновых до чистовой отделки." +
        '<span class="ln">смету составляем и объясняем, из чего складывается сумма</span>' +
        '<span class="ln">соблюдаем закон тишины и убираем квартиру после ремонта</span>' +
        '<span class="ln">можем вести работы вместе с дизайн проектом</span>' +
        '<span class="hint">Материалы обсуждаем отдельно: можем закупить сами или работать с вашими.</span>'
    );
    setChips([
      ["Сколько стоит?", "Сколько стоит ремонт под ключ?"],
      ["Записаться на замер", "@form"],
      ["Дизайн проект", "Расскажите про дизайн проект"]
    ]);
  }

  async function answerIntent(id) {
    switch (id) {
      case "price":
      case "estimate":
        await answerPrice();
        return;
      case "design":
        await answerDesign();
        return;
      case "remont":
        await answerRemont();
        return;
      case "timing":
        await botSay(
          "<b>Сроки.</b> Они зависят от площади, состояния квартиры и состава работ: точную дату обсуждаем после замера и записываем в договор." +
            '<span class="hint">Спешить с цифрой не хочу: назову её после того, как увидим квартиру.</span>'
        );
        setChips([
          ["Записаться на замер", "@form"],
          ["Как проходит работа", "Как проходит работа?"],
          ["Смета", "Как составляете смету?"]
        ]);
        return;
      case "steps":
        await botSay(
          "<b>Как проходит работа:</b>" +
            '<span class="ln">1. Написали или позвонили</span>' +
            '<span class="ln">2. Обсудили задачу</span>' +
            '<span class="ln">3. Согласовали работы и стоимость</span>' +
            '<span class="ln">4. Договорились о сроках</span>' +
            '<span class="hint">Дальше замер, смета и старт работ.</span>'
        );
        setChips([
          ["Записаться на замер", "@form"],
          ["Смета", "Как составляете смету?"],
          ["Сроки", "Сколько длится ремонт?"]
        ]);
        return;
      case "smeta":
        await botSay(
          "<b>Смета.</b> Составляем её после обсуждения задачи и замера, объясняем, из чего складывается сумма." +
            '<span class="ln">фиксируем стоимость до начала работ</span>' +
            '<span class="ln">доплат по ходу работ не появляется</span>' +
            '<span class="hint">Если понадобится, покажем, как сумма меняется при другом составе работ.</span>'
        );
        setChips([
          ["Записаться на замер", "@form"],
          ["Что входит в ремонт", "Что входит в ремонт под ключ?"],
          ["Сроки", "Сколько длится ремонт?"]
        ]);
        return;
      case "guarantee":
        await botSay(
          "<b>Гарантии и приёмка.</b> Условия прописываем в договоре до начала работ." +
            '<span class="ln">соблюдаем закон тишины</span>' +
            '<span class="ln">убираем квартиру после ремонта</span>' +
            '<span class="hint">Подробности по договору лучше уточнить у администратора: ' + PHONE + ".</span>"
        );
        setChips([
          ["Записаться на замер", "@form"],
          ["Позвать администратора", "@human"],
          ["Дизайн проект", "Расскажите про дизайн проект"]
        ]);
        return;
      case "materials":
        await botSay(
          "<b>Материалы</b> обсуждаем до закупки: можем закупить сами или работать с вашими." +
            '<span class="ln">список и смету согласуем заранее</span>' +
            '<span class="ln">поможем с выбором под бюджет</span>' +
            '<span class="hint">Точный порядок закупки зафиксируем в смете.</span>'
        );
        setChips([
          ["Записаться на замер", "@form"],
          ["Смета", "Как составляете смету?"],
          ["Сколько стоит?", "Сколько стоит ремонт под ключ?"]
        ]);
        return;
      case "address":
        await botSay(
          "<b>Офис:</b> " + ADDRESS + "." +
            '<span class="ln">по будням с 9:00 до 18:00</span>' +
            '<span class="ln">в субботу и воскресенье выходной</span>' +
            "<span>Телефон " + PHONE + ".</span>" +
            '<span class="hint">Замер проводим в квартире, по записи. Могу открыть форму записи.</span>'
        );
        setChips([
          ["Записаться на замер", "@form"],
          ["Позвонить", "Как с вами связаться?"]
        ]);
        return;
      case "contacts":
        await botSay(
          "<b>Связаться с нами:</b> " + PHONE + ", WhatsApp по этому же номеру." +
            '<span class="ln">администратор отвечает по будням с 9:00 до 18:00</span>' +
            '<span class="ln">я на связи круглосуточно</span>' +
            '<span class="hint">Могу записать на замер прямо здесь.</span>'
        );
        setChips([
          ["Записаться на замер", "@form"],
          ["Оставить телефон", "@lead"],
          ["Адрес офиса", "Где вы находитесь?"]
        ]);
        return;
      case "reviews":
        await botSay(
          "<b>4,3 из 5</b> на Яндекс.Картах по 48 отзывам." +
            '<span class="ln">хвалят фиксированную смету и соблюдение сроков</span>' +
            '<span class="ln">отмечают порядок на объекте и уборку после ремонта</span>' +
            '<span class="hint">Все отзывы без правок есть на странице, в разделе «Отзывы с Яндекс.Карт».</span>'
        );
        setChips([
          ["Записаться на замер", "@form"],
          ["Сколько стоит?", "Сколько стоит ремонт под ключ?"],
          ["Сроки", "Сколько длится ремонт?"]
        ]);
        return;
      case "booking":
        await botSay(
          "<b>Запишу на замер.</b> Посмотрим квартиру, обсудим задачу и назовём точную сумму." +
            '<span class="hint">Как удобнее: оставить телефон здесь или открыть форму с днём и временем?</span>'
        );
        setChips([
          ["Оставить телефон", "@lead"],
          ["Открыть форму", "@form"],
          ["Сначала про цену", "Сколько стоит ремонт под ключ?"]
        ]);
        return;
      case "payment":
        await botSay(
          "<b>Оплата.</b> Порядок оплаты и этапы обсуждаем до старта работ и фиксируем в договоре." +
            '<span class="hint">Подробности лучше уточнить у администратора: ' + PHONE + ".</span>"
        );
        setChips([
          ["Записаться на замер", "@form"],
          ["Позвать администратора", "@human"],
          ["Смета", "Как составляете смету?"]
        ]);
        return;
      case "noise":
        await botSay(
          "<b>Тишина и порядок.</b> Шумные работы планируем так, чтобы не нарушать закон тишины и не ссорить вас с соседями. После ремонта убираем квартиру."
        );
        setChips([
          ["Записаться на замер", "@form"],
          ["Что входит в ремонт", "Что входит в ремонт под ключ?"]
        ]);
        return;
      case "human":
        await botSay(
          "Передаю администратору: " + PHONE + ", WhatsApp по этому номеру." +
            '<span class="ln">по будням с 9:00 до 18:00 ответит человек</span>' +
            '<span class="ln">в остальное время я на связи</span>' +
            '<span class="hint">Если хотите, соберу заявку: администратор перезвонит первым.</span>'
        );
        setChips([
          ["Оставить телефон", "@lead"],
          ["Открыть форму", "@form"],
          ["Адрес офиса", "Где вы находитесь?"]
        ]);
        return;
      case "identity":
        await botSay(
          "Я ИИ консультант Лебрен. Работаю на базе знаний сайта: прайс, услуги, дизайн проект и порядок работ." +
            '<span class="hint">Если нужен человек, дам телефон администратора.</span>'
        );
        setChips([
          ["Позвать администратора", "@human"],
          ["Сколько стоит?", "Сколько стоит ремонт под ключ?"],
          ["Записаться на замер", "@form"]
        ]);
        return;
      case "hello":
        await botSay("Здравствуйте! Слушаю. Спросите про цену, сроки, дизайн проект или запись на замер.");
        setChips([
          ["Сколько стоит ремонт?", "Сколько стоит ремонт под ключ?"],
          ["Дизайн проект", "Расскажите про дизайн проект"],
          ["Записаться на замер", "@form"]
        ]);
        return;
      case "thanks":
        await botSay("Рад помочь. Если появятся вопросы, я на связи круглосуточно. Записать на замер?");
        setChips([
          ["Записаться на замер", "@form"],
          ["Сколько стоит?", "Сколько стоит ремонт под ключ?"]
        ]);
        return;
      case "bye":
        await botSay("До связи. Если понадобится, напишите: я на связи круглосуточно.");
        setChips([["Вернуться к вопросам", "Здравствуйте"]]);
        return;
      default:
        await fallback();
    }
  }

  async function fallback() {
    await botSay(
      "Пока не уверен, что понял вопрос. Я знаю прайс, услуги, дизайн проект, сроки и запись на замер." +
        '<span class="hint">Например: «сколько стоит двушка 62 квадрата» или «что входит в ремонт под ключ».</span>'
    );
    setChips([
      ["Сколько стоит ремонт?", "Сколько стоит ремонт под ключ?"],
      ["Что входит в ремонт", "Что входит в ремонт под ключ?"],
      ["Записаться на замер", "@form"]
    ]);
  }

  /* ---------- команды ---------- */
  async function openBookingForm() {
    state.pending = null;
    const data = { service: state.slots.service || "remont", rooms: state.slots.rooms, area: state.slots.area };
    await botSay("Открываю форму записи. День и время выберете сами, остальное уже подставлено.", 550);
    if (window.lebrBooking) window.lebrBooking.prefill(data);
    setTimeout(() => {
      closeChat();
      if (window.lebrBooking) window.lebrBooking.focus();
    }, 450);
  }

  async function handleCommand(cmd) {
    if (cmd === "@form") {
      await openBookingForm();
      return;
    }
    if (cmd === "@lead") {
      await startLead();
      return;
    }
    if (cmd === "@human") {
      await answerIntent("human");
      return;
    }
    if (cmd === "@later") {
      state.pending = null;
      await botSay(
        "Понял, не настаиваю. Телефон администратора " + PHONE + ", WhatsApp по этому же номеру." +
          '<span class="hint">Я остаюсь здесь: могу рассказать про смету, сроки и дизайн проект.</span>'
      );
      setChips([
        ["Смета", "Как составляете смету?"],
        ["Дизайн проект", "Расскажите про дизайн проект"],
        ["Сколько стоит?", "Сколько стоит ремонт под ключ?"]
      ]);
      return;
    }
    if (cmd === "@wa") {
      window.open(waLink(), "_blank", "noopener");
    }
  }

  /* ---------- маршрутизация ---------- */
  async function route(text) {
    const t = norm(text);

    if (state.pending === "phone") {
      const d = digits(text);
      if (d.length >= 10) {
        state.slots.phone = maskPhone(d);
        await completeLead();
        return;
      }
      await botSay("В номере не хватает цифр. Напишите, пожалуйста, в формате <b>+7 921 425 65 43</b>.");
      return;
    }

    if (digits(text).length >= 10 && String(text).replace(/[\d\s()+\-.]/g, "").length === 0) {
      state.slots.phone = maskPhone(digits(text));
      await completeLead();
      return;
    }

    if (state.pending === "area") {
      const a = parseArea(text) || (/^\d{2,3}$/.test(t.trim()) ? parseInt(t, 10) : 0);
      if (a) {
        state.slots.area = a;
        state.pending = null;
        await estimateReply();
        return;
      }
      if (/не знаю|уточн|позже|примерно/.test(t)) {
        state.pending = null;
        await botSay(
          "Не проблема: точную площадь замерим на месте, это входит в замер и смету." +
            '<span class="hint">Оставьте телефон, администратор согласует день и время.</span>'
        );
        await startLead();
        return;
      }
    }

    if (state.pending === "rooms") {
      const r = detectRooms(t);
      if (r) {
        state.slots.rooms = r;
        state.pending = null;
        await estimateReply();
        return;
      }
      const a = parseArea(text) || (/^\d{2,3}$/.test(t.trim()) ? parseInt(t, 10) : 0);
      if (a) {
        state.slots.area = a;
        state.pending = null;
        await estimateReply();
        return;
      }
    }

    const rooms = detectRooms(t);
    if (rooms) state.slots.rooms = rooms;
    const area = parseArea(text);
    if (area) state.slots.area = area;
    const service = detectService(t);
    if (service) {
      const explicit = /(хочу|нужен|нужна|нужно|интересует|планирую|рассматриваю|сделать|делать)/.test(t);
      if (!state.slots.service || explicit) state.slots.service = service;
    }

    let intent = bestIntent(t);
    if (/(длит|долго|сколько времени|за сколько дней|срок)/.test(t)) intent = "timing";
    if (/замер/.test(t) && !/(сколько комнат|площад)/.test(t)) intent = "booking";

    if (intent === "price" || intent === "estimate" || (!intent && area)) {
      await estimateReply();
      return;
    }
    const wantsEstimate = /(хочу|нужен|нужна|нужно|планирую|рассматриваю|сколько|стоит|посчита|ориентир)/.test(t);
    if (wantsEstimate && (state.slots.rooms || state.slots.area) && (intent === "remont" || intent === "design" || intent === "both")) {
      await estimateReply();
      return;
    }
    if (intent === "design" && (state.slots.rooms || state.slots.area)) {
      await answerPrice();
      return;
    }
    if (intent) {
      await answerIntent(intent);
      return;
    }

    if (rooms) {
      await estimateReply();
      return;
    }

    await fallback();
  }

  /* ---------- ввод ---------- */
  function autoGrow() {
    if (!input) return;
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 92) + "px";
  }

  async function send(text) {
    text = String(text || "").trim();
    if (!text || state.busy) return;
    state.busy = true;
    if (sendBtn) sendBtn.disabled = true;
    setChips([]);
    addUser(text);
    input.value = "";
    autoGrow();
    try {
      await route(text);
    } catch (err) {
      console.error(err);
    }
    state.busy = false;
    if (sendBtn) sendBtn.disabled = false;
  }

  /* ---------- приветствие ---------- */
  async function greet() {
    if (!body) return;
    body.innerHTML = "";
    const day = document.createElement("div");
    day.className = "chat__day";
    day.textContent = "Сегодня";
    body.appendChild(day);
    await botSay(
      "Здравствуйте! Я <b>Анна</b>, ИИ консультант Лебрен. Помогу с ремонтом и дизайном квартиры: посчитаю ориентир по прайсу, расскажу про этапы и запишу на замер.",
      600
    );
    await botSay(
      "С чего начнём?" +
        '<span class="ln">посчитаю стоимость по квартире</span>' +
        '<span class="ln">расскажу про дизайн проект и сроки</span>' +
        '<span class="ln">запишу на замер</span>',
      900
    );
    setChips([
      ["Сколько стоит 2 комнаты", "Сколько стоит двушка?"],
      ["Дизайн проект", "Расскажите про дизайн проект"],
      ["Записаться на замер", "@form"],
      ["Сроки", "Сколько длится ремонт?"]
    ]);
  }

  /* ---------- открыть / закрыть ---------- */
  function openChat(prefill) {
    dock.hidden = false;
    state.open = true;
    document.body.classList.add("chat-open");
    if (agent) agent.setAttribute("aria-expanded", "true");
    if (!state.started) {
      state.started = true;
      greet().then(() => {
        if (prefill) setTimeout(() => send(prefill), 500);
      });
    } else if (prefill) {
      setTimeout(() => send(prefill), 250);
    }
    if (window.matchMedia("(min-width: 700px)").matches) {
      setTimeout(() => input.focus({ preventScroll: true }), 320);
    }
  }

  function closeChat() {
    dock.hidden = true;
    state.open = false;
    document.body.classList.remove("chat-open");
    if (agent) {
      agent.setAttribute("aria-expanded", "false");
      agent.focus({ preventScroll: true });
    }
  }

  dock.querySelectorAll("[data-open-ai]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      openChat(btn.dataset.aiQ);
    });
  });

  document.querySelectorAll("[data-open-ai]").forEach((btn) => {
    if (dock.contains(btn)) return;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      openChat(btn.dataset.aiQ);
    });
  });

  if (closeBtn) closeBtn.addEventListener("click", closeChat);
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      state.pending = null;
      state.busy = false;
      state.slots = { service: null, rooms: null, area: 0, phone: null };
      hideTyping();
      greet();
    });
  }

  if (form) {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      send(input.value);
    });
  }
  if (input) {
    input.addEventListener("input", autoGrow);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        send(input.value);
      }
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.open) closeChat();
  });

  window.lebrChat = {
    open: openChat,
    close: closeChat,
    ask: (text) => {
      openChat();
      setTimeout(() => send(text), 700);
    }
  };

  /* прямая ссылка на чат: #chat или ?chat=1 */
  if (location.hash === "#chat" || new URLSearchParams(location.search).get("chat") === "1") {
    setTimeout(() => openChat(), 350);
  }
})();
