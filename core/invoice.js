/**
 * invoice.js - valida y calcula horas/montos/totales de forma determinista. Compartido por la linea de comandos y la web.
 * Los numeros NUNCA vienen del LLM: solo horas y descripciones. Aca se calcula todo.
 */
(function (factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./units"));
  else globalThis.Invoicer.invoice = factory(globalThis.Invoicer.units);
})(function (units) {
  const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const WEEKDAYS = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const parseDate = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
    if (!m) throw new Error(`Fecha invalida (se espera YYYY-MM-DD): ${s}`);
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  };
  const pad2 = (n) => String(n).padStart(2, "0");
  const fmtLong = (s) => { const d = parseDate(s); return `${MONTHS[d.getUTCMonth()]} ${pad2(d.getUTCDate())}, ${d.getUTCFullYear()}`; };
  const fmtDay = (s) => { const d = parseDate(s); return `${WEEKDAYS[d.getUTCDay()]} ${pad2(d.getUTCMonth() + 1)}/${pad2(d.getUTCDate())}`; };
  const round2 = (n) => Math.round(n * 100) / 100;
  const fmtNum = (n) => (Number.isInteger(n) ? String(n) : String(round2(n)));
  const fmtMoney = (cents, decimals = false) => {
    const v = cents / 100;
    return "$" + (Number.isInteger(v) && !decimals ? String(v) : v.toFixed(2));
  };
  const dayDate = (d) => (typeof d === "string" ? d : d.date);

  // Devuelve { rate, rateCents, groups, totalHours, totalCents, errors, warnings }
  function computeInvoice(data, cfg) {
    const errors = [];
    const warnings = (data.flags || []).map((f) => "Nota del modelo (no verificada): " + f);
    const rate = data.rate ?? cfg.default_rate;
    const rateCents = Math.round(rate * 100);

    const byCode = new Map();
    for (const p of data.properties || []) {
      const meta = cfg.properties[p.code];
      if (!meta) { errors.push(`Propiedad desconocida: "${p.code}" (no esta en config.json)`); continue; }
      if (!byCode.has(p.code)) byCode.set(p.code, []);
      for (const it of p.items || []) {
        if (!it.description || typeof it.hours !== "number" || !(it.hours > 0)) {
          errors.push(`Item invalido en ${p.code}: ${JSON.stringify(it)}`);
          continue;
        }
        byCode.get(p.code).push({ description: it.description.trim(), hours: it.hours });
      }
    }
    if ((data.unassigned || []).length) {
      errors.push(`Hay lineas sin asignar a una propiedad: ${JSON.stringify(data.unassigned)}`);
    }

    const groups = [...byCode.entries()]
      .filter(([, items]) => items.length)
      .sort((a, b) => cfg.properties[a[0]].order - cfg.properties[b[0]].order)
      .map(([code, items]) => {
        const hours = round2(items.reduce((s, i) => s + i.hours, 0));
        return { code, name: cfg.properties[code].name, items, hours, amountCents: Math.round(hours * rateCents) };
      });
    const totalHours = round2(groups.reduce((s, g) => s + g.hours, 0));
    const totalCents = groups.reduce((s, g) => s + g.amountCents, 0);

    // cuadre contra los totales declarados en el texto original
    const dt = data.declared_totals;
    if (dt) {
      if (dt.total_hours != null && round2(dt.total_hours) !== totalHours)
        errors.push(`Total de horas: declarado ${dt.total_hours} vs calculado ${totalHours}`);
      for (const [code, h] of Object.entries(dt.by_property || {})) {
        const g = groups.find((x) => x.code === code);
        const got = g ? g.hours : 0;
        if (round2(h) !== got) errors.push(`${code}: declarado ${h} h vs calculado ${got} h`);
      }
    } else {
      warnings.push("No hay totales declarados en el input: no se pudo cuadrar contra el texto original.");
    }

    // control cruzado: la unidad de cada item debe pertenecer a su propiedad.
    // Solo para datos sin entradas por dia; con entradas, reconcile.js ya lo hace linea por linea.
    const hasEntries = (data.days || []).some((d) => d && typeof d === "object" && d.entries);
    const idx = units.buildUnitIndex(cfg);
    if (idx.owner.size && !hasEntries) {
      for (const [code, items] of byCode.entries()) {
        for (const it of items) {
          for (const tok of units.tokens(it.description)) {
            const owner = units.ownerOf(tok, idx);
            if (!owner) warnings.push(`Unidad "${tok}" no reconocida en "${it.description}" (${code}).`);
            else if (owner !== code) warnings.push(`Revisar propiedad: "${it.description}" esta en ${code} pero la unidad ${tok} pertenece a ${owner}.`);
          }
        }
      }
    }

    return { rate, rateCents, groups, totalHours, totalCents, errors, warnings };
  }

  return { computeInvoice, fmtLong, fmtDay, fmtNum, fmtMoney, dayDate };
});
