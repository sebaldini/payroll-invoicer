/**
 * reconcile.js - logica determinista (sin LLM), compartida por la linea de comandos y la web:
 *  - cruza las entradas devueltas por el modelo contra el texto original (conteo por dia)
 *  - aplica la regla de cierre: si un dia tiene exactamente 1 entrada mas que las horas declaradas,
 *    la ULTIMA entrada del dia es la marca de cierre y no se paga (regla confirmada por el usuario)
 *  - valida horas por dia, propiedades y totales declarados
 *  - agrupa por propiedad / categoria / unidad y suma horas (1 entrada = 1 hora)
 */
(function (factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./units"));
  else globalThis.Invoicer.reconcile = factory(globalThis.Invoicer.units);
})(function (units) {
  const { buildUnitIndex, tokens, ownerOf } = units;

  const r2 = (n) => Math.round(n * 100) / 100;
  const norm = (s) => String(s).toLowerCase().replace(/\s+/g, " ").replace(/\s*-\s*/g, "-").trim();
  const categoryOf = (desc) => {
    const m = /^\s*GL-\s*([^-]+?)\s*-/i.exec(desc);
    if (m) return m[1].trim().toLowerCase();
    const w = /^\s*GL-\s*(\w+)/i.exec(desc); // sin segundo guion: primera palabra
    return w ? w[1].toLowerCase() : "";
  };

  // Cuenta entradas por dia en el texto crudo (solo si reconoce encabezados tipo "Monday 11/02/26").
  function parseRawDays(raw) {
    const counts = new Map(); // "MM-DD" -> n
    let cur = null;
    for (const line of String(raw).split(/\r?\n/)) {
      const h = /^\s*(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)[a-z]*\.?\s+(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?/i.exec(line);
      if (h) { cur = `${h[1].padStart(2, "0")}-${h[2].padStart(2, "0")}`; counts.set(cur, 0); continue; }
      if (!cur) continue;
      const e = /^\s*(\d{1,2})\s+(.+?)\s*$/.exec(line);
      if (e && !/^lunch\b/i.test(e[2])) counts.set(cur, counts.get(cur) + 1);
    }
    return counts;
  }

  function reconcile(data, cfg, raw) {
    const errors = [], warnings = [], dropped = [];
    const idx = buildUnitIndex(cfg);
    const dropRule = cfg.drop_closing_entry !== false;
    const rawCounts = raw ? parseRawDays(raw) : null;
    const paid = [];

    for (const day of data.days || []) {
      const entries = day.entries || [];
      const label = day.date;

      if (rawCounts) {
        const c = rawCounts.get(String(day.date).slice(5));
        if (c > 0 && c !== entries.length) errors.push(`Dia ${label}: el texto tiene ${c} entradas y el modelo devolvio ${entries.length} (omitio o agrego lineas)`);
      }
      entries.forEach((e, i) => {
        if (!cfg.properties[e.property]) errors.push(`Dia ${label}, entrada ${i + 1} ("${e.description}"): propiedad sin asignar o desconocida ("${e.property}")`);
      });

      let keep = entries;
      const d = day.declared_hours;
      if (d == null) {
        warnings.push(`Dia ${label}: sin horas declaradas; se cuentan las ${entries.length} entradas.`);
      } else {
        const diff = r2(entries.length - d);
        if (diff === 1 && dropRule && entries.length) {
          const last = entries[entries.length - 1];
          dropped.push({ date: label, hour: last.hour, property: last.property, description: last.description });
          keep = entries.slice(0, -1);
        } else if (diff !== 0) {
          errors.push(`Dia ${label}: ${entries.length} entradas vs ${d} h declaradas (se esperaba diferencia 0 o 1)`);
        }
      }
      for (const e of keep) paid.push({ date: label, ...e });
    }

    // control cruzado de unidades (a nivel de cada entrada)
    const seen = new Set();
    for (const e of paid) {
      if (!cfg.properties[e.property]) continue;
      for (const tok of tokens(e.description)) {
        const owner = ownerOf(tok, idx);
        let msg = null;
        if (!owner) msg = `Unidad "${tok}" no reconocida en "${e.description}" (${e.property}).`;
        else if (owner !== e.property) msg = `Revisar propiedad: "${e.description}" esta en ${e.property} pero la unidad ${tok} pertenece a ${owner}.`;
        if (msg && !seen.has(msg)) { seen.add(msg); warnings.push(msg); }
      }
    }

    // agrupar: propiedad + categoria + unidad (la ultima mencionada); sin unidad, por descripcion
    const groups = new Map();
    for (const e of paid) {
      if (!cfg.properties[e.property]) continue;
      const toks = tokens(e.description);
      const key = [e.property, categoryOf(e.description), toks.length ? toks[toks.length - 1] : norm(e.description)].join("|");
      const g = groups.get(key);
      if (g) g.hours += 1;
      else groups.set(key, { code: e.property, description: String(e.description).replace(/\s+/g, " ").trim(), hours: 1 });
    }
    const byCode = new Map();
    for (const g of groups.values()) {
      if (!byCode.has(g.code)) byCode.set(g.code, []);
      byCode.get(g.code).push({ description: g.description, hours: g.hours });
    }
    const properties = [...byCode.entries()].map(([code, items]) => ({ code, items }));

    const sums = {};
    for (const p of properties) sums[p.code] = r2(p.items.reduce((s, i) => s + i.hours, 0));
    const total = r2(Object.values(sums).reduce((a, b) => a + b, 0));
    const dt = data.declared_totals;
    if (dt) {
      if (dt.total_hours != null && r2(dt.total_hours) !== total) errors.push(`Total de horas: declarado ${dt.total_hours}, calculado ${total}`);
      for (const [code, h] of Object.entries(dt.by_property || {})) {
        if (r2(h) !== r2(sums[code] || 0)) errors.push(`${code}: declarado ${h} h, calculado ${r2(sums[code] || 0)} h`);
      }
    }
    return { properties, dropped, errors, warnings, sums, total };
  }

  return { reconcile, parseRawDays, r2, norm };
});
