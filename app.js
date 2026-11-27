/** app.js - interfaz web. Todo el calculo viene de core/; aqui solo hay pantalla, almacenamiento y descargas. */
(function () {
  const { reconcile, extract, invoice, docxBuild, pdfBuild } = Invoicer;
  const { fmtDay, fmtMoney, fmtNum } = invoice;
  const $ = (id) => document.getElementById(id);

  const MAX_FIX = 2;
  const STORE = { key: "invoicer.apiKey", pack: "invoicer.config", model: "invoicer.model", last: "invoicer.lastNumber" };
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  // Solo en pruebas locales (?mock): la "API" es el mismo servidor local.
  const apiBase = local && new URLSearchParams(location.search).has("mock") ? location.origin : undefined;

  let pack = null;   // { config, assets }
  let data = null;   // extraccion del modelo (editable)
  let raw = "";      // texto con el que se hizo la extraccion
  let rec = null, inv = null;
  let rateOrigin = "";

  // ---------- DOM ----------
  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }
  const setStatus = (id, text, failed = false) => { $(id).textContent = text; $(id).classList.toggle("failed", failed); };
  function notice(id, title, items) {
    $(id).replaceChildren(...(items.length ? [el("strong", { textContent: title }), el("ul", {}, ...items.map((t) => el("li", { textContent: t })))] : []));
  }

  // ---------- ajustes ----------
  function parsePack(text) {
    const p = JSON.parse(text);
    const a = p && p.assets;
    if (!p || !p.config || !p.config.properties || !a || !a.prompt || !a.exampleInput || !a.exampleOutput) {
      throw new Error("No es un config_web.json válido (se genera con: node make_web_config.js).");
    }
    return p;
  }
  function refreshSetup() {
    const hasKey = !!$("api-key").value.trim();
    $("config-status").textContent = pack
      ? `Configuración cargada: ${pack.config.company}, ${Object.keys(pack.config.properties).length} propiedades.`
      : "Sin configuración cargada.";
    const missing = [!hasKey && "la API key", !pack && "la configuración"].filter(Boolean);
    $("setup-status").textContent = missing.length ? `(falta ${missing.join(" y ")})` : "(listo)";
    $("extract").disabled = missing.length > 0;
  }
  function saveKey() {
    if ($("remember-key").checked && $("api-key").value.trim()) localStorage.setItem(STORE.key, $("api-key").value.trim());
    else localStorage.removeItem(STORE.key);
  }

  $("api-key").addEventListener("input", () => { saveKey(); refreshSetup(); });
  $("remember-key").addEventListener("change", saveKey);
  $("model").addEventListener("change", () => localStorage.setItem(STORE.model, $("model").value));
  $("config-file").addEventListener("change", async (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    try {
      pack = parsePack(await file.text());
      localStorage.setItem(STORE.pack, JSON.stringify(pack));
      data = null;
      $("review").hidden = true;
      refreshSetup();
    } catch (e) {
      $("config-status").textContent = "No se pudo cargar: " + e.message;
    }
    ev.target.value = "";
  });
  $("forget").addEventListener("click", () => {
    [STORE.key, STORE.pack, STORE.model].forEach((k) => localStorage.removeItem(k));
    $("api-key").value = "";
    pack = null; data = null;
    $("review").hidden = true;
    refreshSetup();
  });

  $("hours-file").addEventListener("change", async (ev) => {
    if (ev.target.files[0]) $("hours").value = await ev.target.files[0].text();
    ev.target.value = "";
  });

  // ---------- extraccion ----------
  function checkShape(d) {
    if (!d || !Array.isArray(d.days) || !d.days.length || d.days.some((x) => !x || !x.date || !Array.isArray(x.entries))) {
      throw new Error("El modelo no devolvió días con entradas. Revisa el texto y vuelve a intentar.");
    }
    return d;
  }

  $("extract").addEventListener("click", async () => {
    const text = $("hours").value;
    if (!text.trim()) return setStatus("status", "Falta el texto de horas.", true);
    $("extract").disabled = true;
    $("review").hidden = true;
    data = null;
    const cfg = pack.config;
    const opts = {
      key: $("api-key").value.trim(), assets: pack.assets, model: $("model").value, base: apiBase,
      headers: { "anthropic-dangerous-direct-browser-access": "true" }, onWarn: () => {},
    };
    let cost = 0;
    const ask = async (prompt) => {
      const res = await extract.callLLM(prompt, cfg, opts);
      cost += extract.costOf(res.usage, res.model) || 0;
      return checkShape(res.input);
    };
    try {
      setStatus("status", "Extrayendo entradas…");
      let d = await ask(text);
      let r = reconcile.reconcile(d, cfg, text);
      for (let attempt = 1; attempt <= MAX_FIX && r.errors.length; attempt++) {
        setStatus("status", `La validación falló; pidiendo una nueva extracción (${attempt}/${MAX_FIX})…`);
        d = await ask(extract.buildCorrectionPrompt(text, r.errors));
        r = reconcile.reconcile(d, cfg, text);
      }
      data = d; raw = text;
      showReview();
      setStatus("status", `Extracción lista. Costo aproximado: $${cost.toFixed(4)}.`);
    } catch (e) {
      setStatus("status", e.message, true);
    } finally {
      refreshSetup();
    }
  });

  // ---------- revision ----------
  function showReview() {
    const last = Number(localStorage.getItem(STORE.last));
    $("number").value = last ? String(last + 1) : "";
    $("number-note").textContent = last
      ? `Sugerido a partir del último descargado en este navegador (#${last}). Confirma que nadie más haya usado ese número.`
      : "Este navegador todavía no tiene un último número: escríbelo.";
    $("bill-to").value = data.bill_to || "";
    if (typeof data.rate === "number" && data.rate > 0) rateOrigin = "del texto de horas";
    else { data.rate = pack.config.default_rate; rateOrigin = "valor por defecto de la configuración, revisa si corresponde"; }
    $("rate").value = data.rate;
    $("force").checked = false;
    setStatus("download-status", "");
    $("review").hidden = false;
    renderDays();
    recompute();
    $("review").scrollIntoView({ behavior: "smooth" });
  }

  function renderDays() {
    const props = Object.entries(pack.config.properties).sort((a, b) => a[1].order - b[1].order);
    $("days").replaceChildren(...data.days.map((day) => {
      const declared = el("input", { type: "number", min: "0", step: "1", value: day.declared_hours ?? "" });
      declared.addEventListener("input", () => {
        if (declared.value === "") delete day.declared_hours;
        else day.declared_hours = Number(declared.value);
        recompute();
      });
      const rows = day.entries.map((entry) => {
        const desc = el("input", { type: "text", value: entry.description });
        desc.setAttribute("aria-label", "Descripción");
        desc.addEventListener("input", () => { entry.description = desc.value; recompute(); });
        const select = el("select", {}, ...props.map(([code, p]) => el("option", { value: code, textContent: p.name })));
        if (!pack.config.properties[entry.property]) select.prepend(el("option", { value: entry.property, textContent: "Sin asignar" }));
        select.value = entry.property;
        select.setAttribute("aria-label", "Propiedad");
        select.addEventListener("change", () => { entry.property = select.value; recompute(); });
        return el("tr", {}, el("td", { textContent: entry.hour }), el("td", {}, desc), el("td", {}, select), el("td", { className: "state" }));
      });
      let title;
      try { title = fmtDay(day.date); } catch { title = day.date; }
      return el("div", { className: "day" },
        el("div", { className: "day-head" },
          el("strong", { textContent: title }),
          el("label", {}, "Horas declaradas", declared),
          el("span", { className: "muted count" })),
        el("div", { className: "scroll" }, el("table", { className: "entries" },
          el("thead", {}, el("tr", {},
            el("th", { className: "c-hour", textContent: "Hora" }), el("th", { textContent: "Descripción" }),
            el("th", { className: "c-prop", textContent: "Propiedad" }), el("th", { className: "c-state", textContent: "Estado" }))),
          el("tbody", {}, ...rows))));
    }));
  }

  function recompute() {
    const cfg = pack.config;
    data.invoice_number = $("number").value.trim();
    data.bill_to = $("bill-to").value.trim();
    const rate = Number($("rate").value);
    data.rate = rate > 0 ? rate : cfg.default_rate;

    const dates = data.days.map((d) => d.date).sort();
    data.week_start = dates[0];
    data.week_end = dates[dates.length - 1];

    rec = reconcile.reconcile(data, cfg, raw);
    data.properties = rec.properties;
    data.dropped = rec.dropped;

    const errors = [...rec.errors];
    try {
      inv = invoice.computeInvoice(data, cfg);
      if (!errors.length) errors.push(...inv.errors);
      dates.forEach((d) => fmtDay(d));
    } catch (e) {
      inv = null;
      errors.push(e.message);
    }

    // estado de cada entrada: la descontada es siempre la ultima de su dia
    const droppedDays = new Set(rec.dropped.map((d) => d.date));
    [...$("days").children].forEach((node, i) => {
      const day = data.days[i];
      const dropped = droppedDays.has(day.date);
      const trs = node.querySelectorAll("tbody tr");
      trs.forEach((tr, j) => {
        const isDropped = dropped && j === trs.length - 1;
        tr.classList.toggle("dropped", isDropped);
        tr.querySelector(".state").textContent = isDropped ? "No se paga (cierre)" : "Se paga";
      });
      const n = day.entries.length;
      node.querySelector(".count").textContent = `${n} ${n === 1 ? "entrada" : "entradas"}, ${n - (dropped ? 1 : 0)} h a pagar`;
    });

    // lo que impide generar (no se puede forzar)
    const blocking = [];
    if (!/^[A-Za-z0-9_-]+$/.test(data.invoice_number)) blocking.push("Falta el número de invoice (solo letras, números, - y _).");
    if (!data.bill_to) blocking.push("Falta el nombre en Bill To.");
    if (!(rate > 0)) blocking.push("La tarifa debe ser un número mayor que 0.");
    if (!inv) blocking.push("Hay datos que impiden calcular el invoice.");

    const warnings = [...rec.warnings];
    if (!data.declared_totals) warnings.push("No hay totales declarados en el texto: no se pudo cuadrar contra el original.");

    $("rate-note").textContent = `Tarifa ${rateOrigin}.`;
    notice("errors", "Errores", [...blocking, ...errors]);
    notice("warnings", "Revisiones automáticas", warnings);
    notice("flags", "Notas del modelo (no verificadas)", data.flags || []);
    renderTotals();

    $("force-wrap").hidden = !errors.length;
    const blocked = blocking.length > 0 || (errors.length > 0 && !$("force").checked);
    $("download-docx").disabled = blocked;
    $("download-pdf").disabled = blocked;
  }

  function renderTotals() {
    const row = (cells, tag = "td", className = "") =>
      el("tr", { className }, ...cells.map((c, i) => el(tag, { textContent: c, className: i ? "num" : "" })));
    if (!inv) return $("totals").replaceChildren();
    $("totals").replaceChildren(
      row(["Propiedad", "Horas", "Monto"], "th"),
      ...inv.groups.map((g) => row([g.name, fmtNum(g.hours), fmtMoney(g.amountCents)])),
      row(["Total", fmtNum(inv.totalHours), fmtMoney(inv.totalCents, true)], "td", "total"));
  }

  ["number", "rate", "bill-to"].forEach((id) => $(id).addEventListener("input", () => {
    if (id === "rate") rateOrigin = "escrita a mano";
    recompute();
  }));
  $("force").addEventListener("change", recompute);

  // ---------- descargas ----------
  function save(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = el("a", { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  function rememberNumber() {
    if (/^\d+$/.test(data.invoice_number)) localStorage.setItem(STORE.last, data.invoice_number);
  }
  async function download(ext, makeBlob) {
    setStatus("download-status", "Generando…");
    try {
      const name = `Invoice_${data.invoice_number}.${ext}`;
      save(await makeBlob(), name);
      rememberNumber();
      setStatus("download-status", `Descargado: ${name}`);
    } catch (e) {
      setStatus("download-status", "No se pudo generar: " + e.message, true);
    }
  }
  $("download-docx").addEventListener("click", () =>
    download("docx", () => docx.Packer.toBlob(docxBuild.buildDocx(docx, inv, data, pack.config))));
  $("download-pdf").addEventListener("click", () =>
    download("pdf", () => pdfMake.createPdf(pdfBuild.pdfDefinition(inv, data, pack.config)).getBlob()));
  $("download-json").addEventListener("click", () =>
    save(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), `datos_${data.invoice_number || "sin_numero"}.json`));

  // ---------- inicio ----------
  $("api-key").value = localStorage.getItem(STORE.key) || "";
  $("model").value = localStorage.getItem(STORE.model) || extract.DEFAULT_MODEL;
  try {
    const saved = localStorage.getItem(STORE.pack);
    if (saved) pack = parsePack(saved);
  } catch {
    localStorage.removeItem(STORE.pack);
  }
  refreshSetup();
  $("setup").open = $("extract").disabled;
})();
