// Utilidades de unidades: extraccion de unidades desde una descripcion y su propiedad dueña.
// Compartido por la linea de comandos (require) y la web (<script>).
(function (factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else (globalThis.Invoicer = globalThis.Invoicer || {}).units = factory();
})(function () {
  const UNIT_RE = /\b(\d{4}-\d{3}|\d-\d{3}|[A-C]\d|\d{3,4}[AB]?|\d{1,2})\b/gi;

  function buildUnitIndex(cfg) {
    const owner = new Map();      // unidad -> codigo de propiedad
    const shorthand = new Map();  // forma abreviada "<ultimo digito del edificio>-<unidad>" -> codigo
    for (const [code, meta] of Object.entries(cfg.properties)) {
      for (const u of meta.units || []) {
        const U = u.toUpperCase();
        owner.set(U, code);
        const m = /^\d{2}(\d{2})-(\d{3})$/.exec(U);
        if (m) shorthand.set(`${m[1].slice(-1)}-${m[2]}`, code);
      }
    }
    return { owner, shorthand };
  }
  const tokens = (desc) => (String(desc).match(UNIT_RE) || []).map((t) => t.toUpperCase());
  const ownerOf = (tok, idx) => idx.owner.get(tok) || idx.shorthand.get(tok);

  return { UNIT_RE, buildUnitIndex, tokens, ownerOf };
});
