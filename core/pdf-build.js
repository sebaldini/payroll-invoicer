/** pdf-build.js - definicion del PDF para pdfmake. Mismo contenido y diseno que el Word (fuente Roboto en vez de Arial). */
(function (factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./invoice"));
  else globalThis.Invoicer.pdfBuild = factory(globalThis.Invoicer.invoice);
})(function ({ fmtLong, fmtDay, fmtNum, fmtMoney, dayDate }) {
  function pdfDefinition(inv, data, cfg) {
    const { rateCents, groups, totalCents } = inv;
    const gray = "#767676", dark = "#333333";

    const cells = (vals, o = {}) => vals.map((text, i) => ({
      text, bold: o.bold, color: o.color, fillColor: o.fill,
      alignment: i === 0 ? "left" : i === 3 ? "right" : "center",
    }));
    const body = [cells(["Item", "Quantity", "Rate", "Amount"], { fill: dark, color: "#FFFFFF", bold: true })];
    for (const g of groups) {
      g.items.forEach((it) => body.push(cells([it.description, fmtNum(it.hours), fmtMoney(rateCents), ""])));
      body.push(cells([`Total ${g.name}`, fmtNum(g.hours), fmtMoney(rateCents), fmtMoney(g.amountCents)], { bold: true }));
    }
    body.push(cells(["Total:", "", "", fmtMoney(totalCents, true)], { bold: true, fill: "#F4F4F4" }));

    const dateLine = (label, value) => ({ columns: [{ width: 120, text: label, color: gray }, { width: "*", text: value }], margin: [0, 0, 0, 6] });

    return {
      pageSize: "LETTER",
      pageMargins: [36, 30, 36, 30],
      info: { title: `Invoice ${data.invoice_number}`, author: cfg.company },
      defaultStyle: { fontSize: 9 },
      content: [
        { columns: [
          { width: "*", text: cfg.company, bold: true, fontSize: 9.5, color: dark, margin: [0, 18, 0, 0] },
          { width: "auto", text: "INVOICE", fontSize: 27.5, color: "#393939" },
        ] },
        { text: `#${data.invoice_number}`, alignment: "right", fontSize: 14, color: gray, margin: [0, 0, 0, 18] },
        { columns: [
          { width: 240, stack: [
            { text: `Bill To: ${data.bill_to}`, bold: true, fontSize: 10, color: gray, margin: [0, 0, 0, 4] },
            ...(data.days || []).map((d) => ({ text: fmtDay(dayDate(d)), bold: true, fontSize: 10, margin: [0, 5, 0, 0] })),
          ] },
          { width: 300, stack: [
            dateLine("Date:", fmtLong(data.invoice_date || data.week_start)),
            dateLine("Due Date:", fmtLong(data.due_date || data.week_end)),
            { margin: [0, 6, 0, 0], layout: "noBorders", table: { widths: [150, "*"], body: [[
              { text: "Balance Due:", bold: true, fontSize: 11, color: dark, fillColor: "#F4F4F4", margin: [8, 6, 0, 6] },
              { text: fmtMoney(totalCents), bold: true, fontSize: 11, color: dark, fillColor: "#F4F4F4", margin: [0, 6, 0, 6] },
            ]] } },
          ] },
        ], margin: [0, 0, 0, 18] },
        {
          table: { headerRows: 1, dontBreakRows: true, widths: ["*", 65, 65, 80], body },
          layout: {
            hLineWidth: () => 0, vLineWidth: () => 0,
            paddingLeft: () => 5, paddingRight: () => 5, paddingTop: () => 2.5, paddingBottom: () => 2.5,
          },
        },
      ],
    };
  }

  return { pdfDefinition };
});
