/* Форма записи на замер: выбор услуги, квартиры, дня и времени,
   проверка полей и передача заявки в WhatsApp или на вебхук. */
(() => {
  const form = document.querySelector("[data-booking]");
  if (!form) return;

  const card = form.closest(".s-book__card");
  const ok = card ? card.querySelector("[data-booking-ok]") : null;
  const daysBox = form.querySelector("[data-days]");
  const timesBox = form.querySelector("[data-times]");
  const estLabel = form.querySelector("[data-est-label]");
  const estValue = form.querySelector("[data-est-value]");
  const estimateBox = form.querySelector(".bk__estimate");
  const consent = form.querySelector("input[name=consent]");
  const submit = form.querySelector(".bk__submit");
  const okSummary = ok ? ok.querySelector("[data-summary]") : null;
  const okWa = ok ? ok.querySelector("[data-wa]") : null;
  const okNote = ok ? ok.querySelector("[data-ok-note]") : null;
  const editBtn = ok ? ok.querySelector("[data-edit]") : null;

  const TOTAL_SLOTS = [10, 12, 14, 16, 18];
  const WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
  const DAYS = 6;
  const today = new Date();
  let lastLead = null;

  const nbsp = (s) => String(s).replace(/ /g, "\u00a0");
  const fmt = (n) => nbsp(Math.round(n).toLocaleString("ru-RU")) + "\u00a0₽";
  const digits = (s) => String(s).replace(/\D/g, "");
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  let currentEstimate = "";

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

  /* --- цена-ориентир --- */
  const serviceKind = () => (form.querySelector("input[name=service]:checked") || {}).dataset?.kind || "none";
  const roomPrice = () => {
    const r = form.querySelector("input[name=rooms]:checked");
    return r && r.dataset.price ? Number(r.dataset.price) : 0;
  };

  function updateEstimate() {
    if (!estLabel || !estValue) return;
    const kind = serviceKind();
    const price = roomPrice();
    let label = "Ориентир по прайсу";
    let value = "назовём после замера";
    currentEstimate = "";
    if (kind === "design") {
      label = "Дизайн проект";
      value = "цена после замера";
    } else if (price && (kind === "remont" || kind === "both")) {
      label = kind === "both" ? "Ремонт и дизайн" : "Ремонт под ключ";
      value = "от " + fmt(price) + (kind === "both" ? " + дизайн" : "");
      currentEstimate = label + ": " + value;
    }
    estLabel.textContent = label;
    estValue.textContent = value;
    if (estimateBox) estimateBox.classList.toggle("is-empty", !currentEstimate);
  }

  /* --- дни и время --- */
  function isoDate(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function buildDays() {
    if (!daysBox) return;
    daysBox.innerHTML = "";
    const nowH = today.getHours() + today.getMinutes() / 60;
    const todayUsable = nowH + 1 < TOTAL_SLOTS[TOTAL_SLOTS.length - 1];
    let made = 0;
    for (let i = 0; made < DAYS && i < 21; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() + i);
      const wd = d.getDay();
      if (wd === 0 || wd === 6) continue;
      if (i === 0 && !todayUsable) continue;
      const label = i === 0 ? "Сегодня" : i === 1 ? "Завтра" : WD[wd] + ", " + d.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
      const full = i < 2 ? label + ", " + d.toLocaleDateString("ru-RU", { day: "numeric", month: "long" }) : label;
      const id = "bk-day-" + made;
      const lab = document.createElement("label");
      lab.innerHTML = '<input type="radio" name="day" id="' + id + '" value="' + isoDate(d) + '" data-label="' + full + '"' + (made === 0 ? " checked" : "") + '><span>' + label + "</span>";
      daysBox.appendChild(lab);
      made++;
    }
  }

  function drawTimes() {
    if (!timesBox || !daysBox) return;
    const chosen = daysBox.querySelector("input:checked");
    const isToday = chosen && chosen.value === isoDate(today);
    const nowH = today.getHours() + today.getMinutes() / 60;
    timesBox.innerHTML = "";
    let firstFree = true;
    TOTAL_SLOTS.forEach((h) => {
      const past = isToday && h <= nowH + 1;
      const id = "bk-time-" + h;
      const lab = document.createElement("label");
      lab.innerHTML = '<input type="radio" name="time" id="' + id + '" value="' + String(h).padStart(2, "0") + ':00"' + (past ? " disabled" : firstFree ? " checked" : "") + '><span>' + String(h).padStart(2, "0") + ":00</span>";
      timesBox.appendChild(lab);
      if (!past) firstFree = false;
    });
    if (firstFree) {
      const next = daysBox.querySelectorAll("input")[1];
      if (next) {
        next.checked = true;
        drawTimes();
      }
    }
  }

  /* --- ошибки --- */
  function setError(field, message) {
    const el = form.querySelector('[data-err="' + field + '"]');
    if (el) el.textContent = message || "";
    const input = form.querySelector('[name="' + field + '"]');
    if (input && input.type !== "checkbox") {
      if (message) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }
  }

  function clearErrors() {
    ["name", "phone", "consent"].forEach((f) => setError(f, ""));
  }

  /* --- заявка --- */
  function collect() {
    const service = form.querySelector("input[name=service]:checked");
    const rooms = form.querySelector("input[name=rooms]:checked");
    const area = Number(form.querySelector('[name="area"]').value) || 0;
    const day = daysBox ? daysBox.querySelector("input:checked") : null;
    const time = timesBox ? timesBox.querySelector("input:checked") : null;
    return {
      service: service ? service.value : "",
      serviceKind: service ? service.dataset.kind : "none",
      rooms: rooms ? rooms.value : "",
      area,
      day: day ? day.dataset.label : "",
      time: time ? time.value : "",
      name: form.querySelector('[name="name"]').value.trim(),
      phone: maskPhone(form.querySelector('[name="phone"]').value),
      comment: form.querySelector('[name="comment"]').value.trim(),
      estimate: currentEstimate
    };
  }

  function validate(lead) {
    clearErrors();
    let first = null;
    if (lead.name.length < 2) {
      setError("name", "Напишите имя");
      first = first || form.querySelector('[name="name"]');
    }
    if (digits(lead.phone).length !== 11) {
      setError("phone", "Нужен номер из 11 цифр, например +7 921 425 65 43");
      first = first || form.querySelector('[name="phone"]');
    }
    if (consent && !consent.checked) {
      setError("consent", "Без согласия не можем принять заявку");
      if (!first) first = consent;
    }
    if (first) {
      first.focus();
      first.scrollIntoView({ behavior: "smooth", block: "center" });
      return false;
    }
    return true;
  }

  function waText(lead) {
    const lines = [
      "Заявка на замер с сайта «Лебрен»",
      "Имя: " + lead.name,
      "Телефон: " + lead.phone
    ];
    if (lead.service) lines.push("Что нужно: " + lead.service);
    const flat = [lead.rooms, lead.area ? lead.area + " м²" : ""].filter(Boolean).join(", ");
    if (flat) lines.push("Квартира: " + flat);
    if (lead.day || lead.time) lines.push("Удобно: " + [lead.day, lead.time].filter(Boolean).join(", "));
    if (lead.comment) lines.push("Комментарий: " + lead.comment);
    if (lead.estimate) lines.push(lead.estimate);
    return lines.join("\n");
  }

  function waHref(lead) {
    const num = digits(document.body.dataset.wa || "78125092722");
    return "https://wa.me/" + num + "?text=" + encodeURIComponent(waText(lead));
  }

  function summaryRows(lead) {
    const flat = [lead.rooms, lead.area ? lead.area + " м²" : ""].filter(Boolean).join(", ");
    const rows = [
      ["Что нужно", lead.service],
      ["Квартира", flat],
      ["Удобно", [lead.day, lead.time].filter(Boolean).join(", ")],
      ["Имя", lead.name],
      ["Телефон", lead.phone],
      ["Ориентир", lead.estimate ? lead.estimate.replace(/^[^:]+: /, "") : ""],
      ["Комментарий", lead.comment]
    ];
    return rows.filter((r) => r[1]).map((r) => "<div><dt>" + esc(r[0]) + "</dt><dd>" + esc(r[1]) + "</dd></div>").join("");
  }

  function showOk(lead, note) {
    if (!ok) return;
    lastLead = lead;
    if (okSummary) okSummary.innerHTML = summaryRows(lead);
    if (okWa) okWa.href = waHref(lead);
    if (okNote) {
      okNote.textContent = note || "Если WhatsApp не открывается, позвоните: +7 812 509 27 22.";
    }
    form.hidden = true;
    ok.hidden = false;
    const h = ok.querySelector("h3");
    if (h) {
      h.setAttribute("tabindex", "-1");
      h.focus({ preventScroll: false });
    }
  }

  async function sendLead(lead) {
    const endpoint = form.dataset.endpoint || window.LEBREN_LEADS_URL || "";
    if (!endpoint) {
      showOk(lead);
      return;
    }
    submit.disabled = true;
    submit.textContent = "Отправляем...";
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.assign({ source: "lebren-booking", page: location.href, sentAt: new Date().toISOString() }, lead))
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      showOk(lead, "Заявка отправлена. Администратор подтвердит день и время по телефону.");
    } catch (err) {
      console.error(err);
      showOk(lead, "Автоотправка не сработала. Отправьте заявку в WhatsApp, так администратор увидит её сразу.");
    } finally {
      submit.disabled = false;
      submit.textContent = "Записаться на замер";
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const lead = collect();
    if (!validate(lead)) return;
    sendLead(lead);
  });

  form.addEventListener("input", (e) => {
    const t = e.target;
    if (t.name === "phone") {
      const pos = t.value.length;
      t.value = maskPhone(t.value);
      if (pos < 4) t.setSelectionRange(t.value.length, t.value.length);
    }
    if (t.name === "name") setError("name", "");
    if (t.name === "phone") setError("phone", "");
    if (t.name === "consent") setError("consent", "");
  });

  form.addEventListener("change", (e) => {
    if (e.target.name === "service" || e.target.name === "rooms") updateEstimate();
    if (e.target.name === "day") drawTimes();
    if (e.target.name === "consent") setError("consent", "");
  });

  if (editBtn) {
    editBtn.addEventListener("click", () => {
      ok.hidden = true;
      form.hidden = false;
      form.querySelector('[name="name"]').focus();
    });
  }

  buildDays();
  drawTimes();
  updateEstimate();
  if (consent) consent.checked = false;

  /* точка входа для ИИ консультанта: заполнить форму из диалога */
  window.lebrBooking = {
    prefill(data) {
      if (!data) return;
      if (data.service) {
        const map = { remont: "remont", design: "design", both: "both", none: "none" };
        const kind = map[data.service] || "remont";
        const radio = form.querySelector('input[name=service][data-kind="' + kind + '"]');
        if (radio) radio.checked = true;
      }
      if (data.rooms) {
        const radio = form.querySelector('input[name=rooms][data-rooms="' + data.rooms + '"]');
        if (radio) radio.checked = true;
      }
      if (data.area) form.querySelector('[name="area"]').value = data.area;
      updateEstimate();
    },
    focus() {
      const section = document.getElementById("booking");
      if (section) section.scrollIntoView({ behavior: "smooth", block: "start" });
      setTimeout(() => {
        const name = form.querySelector('[name="name"]');
        if (name) name.focus({ preventScroll: true });
      }, 600);
    },
    lastLead() {
      return lastLead;
    }
  };
})();
