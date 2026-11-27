/**
 * extract.js - llamada a la API de Anthropic para extraer entradas por dia.
 * Compartido por la linea de comandos y la web. No lee archivos ni variables de entorno: todo llega por parametro.
 *   assets = { prompt, exampleInput, exampleOutput }  (plantilla del prompt y par de ejemplo)
 */
(function (factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else globalThis.Invoicer.extract = factory();
})(function () {
  // USD por millon de tokens: [entrada, salida]. Verificar en la pagina de precios; si falta el modelo, solo se muestran tokens.
  const PRICES = { "claude-sonnet-5-5": [2, 10], "claude-haiku-5-5": [0.1, 0.5] };
  const DEFAULT_MODEL = "claude-haiku-5-5";

  const inTokens = (u) => (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
  function costOf(usage, model) {
    const p = PRICES[model];
    if (!p || !usage) return null;
    return (inTokens(usage) * p[0] + (usage.output_tokens || 0) * p[1]) / 1e6;
  }
  function usageLine(usage, model) {
    if (!usage) return "";
    const c = costOf(usage, model);
    return `tokens: ${inTokens(usage)} entrada / ${usage.output_tokens || 0} salida${c == null ? "" : ` ~ $${c.toFixed(4)}`} (${model})`;
  }

  function buildTool(cfg) {
    const codes = [...Object.keys(cfg.properties), "UNASSIGNED"];
    return {
      name: "submit_invoice_data",
      description: "Entrega las entradas de horas extraidas, por dia, con su propiedad.",
      input_schema: {
        type: "object",
        properties: {
          bill_to: { type: "string", description: "Nombre de la persona a facturar" },
          rate: { type: "number", description: "Tarifa por hora. SOLO si el texto la indica explicitamente; si no, omitir" },
          days: {
            type: "array",
            items: {
              type: "object",
              properties: {
                date: { type: "string", description: "YYYY-MM-DD" },
                declared_hours: { type: "number", description: "Horas que el texto declara para ese dia" },
                entries: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      hour: { type: "string", description: "Hora como esta escrita" },
                      description: { type: "string" },
                      property: { type: "string", enum: codes },
                    },
                    required: ["hour", "description", "property"],
                  },
                },
              },
              required: ["date", "entries"],
            },
          },
          declared_totals: {
            type: "object",
            description: "Totales declarados en el texto original",
            properties: {
              total_hours: { type: "number" },
              by_property: { type: "object", additionalProperties: { type: "number" } },
            },
          },
          flags: { type: "array", items: { type: "string" }, description: "Ambiguedades reales a revisar" },
        },
        required: ["bill_to", "days"],
      },
    };
  }

  function buildSystemPrompt(cfg, assets) {
    const props = Object.entries(cfg.properties)
      .map(([code, p]) => `   - ${code}: ${p.aliases.map((a) => `"${a}"`).join(", ")}`).join("\n");
    const units = Object.entries(cfg.properties)
      .filter(([, p]) => p.units && p.units.length)
      .map(([code, p]) => `   - ${code}: ${p.units.join(", ")}`).join("\n");
    return assets.prompt
      .replace("{{PROPERTIES}}", () => props)
      .replace("{{UNITS}}", () => units)
      .replace("{{EXAMPLE_INPUT}}", () => assets.exampleInput.trim())
      .replace("{{EXAMPLE_OUTPUT}}", () => JSON.stringify(assets.exampleOutput));
  }

  function buildCorrectionPrompt(raw, errs) {
    return `${raw}

---
Un intento anterior de extraccion fallo la validacion en codigo:
${errs.map((e) => "- " + e).join("\n")}

Vuelve a extraer el texto completo con cuidado: una entrada por cada linea de trabajo (sin omitir ni agregar), sin lineas de almuerzo, con la propiedad correcta y las horas declaradas de cada dia. No sumes ni ajustes horas. Responde llamando a la herramienta submit_invoice_data.`;
  }

  // opts: { key, assets, base?, model?, effort?, headers?, onWarn? }. Devuelve { input, usage, model }. Lanza Error si falla.
  async function callLLM(userText, cfg, opts) {
    const base = opts.base || "https://api.anthropic.com";
    const model = opts.model || DEFAULT_MODEL;
    const tool = buildTool(cfg);
    const system = buildSystemPrompt(cfg, opts.assets);
    const total = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

    // Los modelos 5.5 no admiten tool_choice forzado: se usa "auto"; el prompt indica llamar a la herramienta.
    async function once(text) {
      const res = await fetch(`${base}/v1/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": opts.key, "anthropic-version": "2023-06-01", ...(opts.headers || {}) },
        body: JSON.stringify({
          model, max_tokens: 16000, system, tools: [tool], tool_choice: { type: "auto" },
          ...(opts.effort ? { output_config: { effort: opts.effort } } : {}),
          messages: [{ role: "user", content: text }],
        }),
      });
      if (!res.ok) throw new Error(`Error de la API (${res.status}): ${await res.text()}`);
      const json = await res.json();
      for (const k of Object.keys(total)) total[k] += (json.usage && json.usage[k]) || 0;
      if (json.stop_reason === "max_tokens") throw new Error("La respuesta se corto por limite de tokens; revisar el input o bajar --effort.");
      return (json.content || []).find((b) => b.type === "tool_use");
    }

    let block = await once(userText);
    if (!block) {
      (opts.onWarn || console.warn)("    el modelo no llamo a la herramienta; reintentando una vez...");
      block = await once(userText + "\n\nResponde llamando a la herramienta submit_invoice_data con los datos estructurados.");
    }
    if (!block) throw new Error("La respuesta del modelo no trajo datos estructurados.");
    return { input: block.input, usage: total, model };
  }

  return { PRICES, DEFAULT_MODEL, costOf, usageLine, buildTool, buildSystemPrompt, buildCorrectionPrompt, callLLM };
});
