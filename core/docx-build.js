/** docx-build.js - arma el documento Word. Recibe la libreria "docx" (require en Node, global en la web). */
(function (factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./invoice"));
  else globalThis.Invoicer.docxBuild = factory(globalThis.Invoicer.invoice);
})(function ({ fmtLong, fmtDay, fmtNum, fmtMoney, dayDate }) {
  function buildDocx(lib, inv, data, cfg) {
    const {
      Document, Paragraph, TextRun, Tab, Table, TableRow, TableCell,
      WidthType, AlignmentType, ShadingType, BorderStyle, TabStopType, VerticalAlign,
    } = lib;
    const { rateCents, groups, totalCents } = inv;

    const FONT = "Arial";
    const CONTENT_W = 10800; // Letter, margenes 0.5"
    const COLS = [6000, 1500, 1500, 1800];
    const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
    const noBorders = { top: none, bottom: none, left: none, right: none };
    const tableNoBorders = { ...noBorders, insideHorizontal: none, insideVertical: none };
    const run = (text, o = {}) => new TextRun({ text, font: FONT, size: 18, ...o });

    const header = [
      new Paragraph({
        tabStops: [{ type: TabStopType.RIGHT, position: CONTENT_W }],
        children: [
          run(cfg.company, { bold: true, size: 19, color: "333333" }),
          new TextRun({ children: [new Tab(), "INVOICE"], font: FONT, size: 55, color: "393939" }),
        ],
      }),
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: { after: 360 },
        children: [run(`#${data.invoice_number}`, { size: 28, color: "767676" })],
      }),
    ];

    const leftCell = new TableCell({
      width: { size: 4800, type: WidthType.DXA }, borders: noBorders,
      children: [
        new Paragraph({ spacing: { after: 80 }, children: [run(`Bill To: ${data.bill_to}`, { bold: true, size: 20, color: "767676" })] }),
        ...(data.days || []).map((d) => new Paragraph({ spacing: { before: 100 }, children: [run(fmtDay(dayDate(d)), { bold: true, size: 20 })] })),
      ],
    });
    const dateLine = (label, value) =>
      new Paragraph({
        tabStops: [{ type: TabStopType.LEFT, position: 2400 }],
        spacing: { after: 120 },
        children: [run(label, { color: "767676" }), new TextRun({ children: [new Tab(), value], font: FONT, size: 18 })],
      });
    const rightCell = new TableCell({
      width: { size: 6000, type: WidthType.DXA }, borders: noBorders,
      children: [
        dateLine("Date:", fmtLong(data.invoice_date || data.week_start)),
        dateLine("Due Date:", fmtLong(data.due_date || data.week_end)),
        new Paragraph({
          tabStops: [{ type: TabStopType.LEFT, position: 3200 }],
          shading: { type: ShadingType.CLEAR, fill: "F4F4F4", color: "auto" },
          spacing: { before: 120, after: 120, line: 480 },
          indent: { left: 200 },
          children: [
            run("Balance Due:", { bold: true, size: 22, color: "333333" }),
            new TextRun({ children: [new Tab(), fmtMoney(totalCents)], font: FONT, size: 22, bold: true, color: "333333" }),
          ],
        }),
      ],
    });
    const infoTable = new Table({
      width: { size: CONTENT_W, type: WidthType.DXA },
      columnWidths: [4800, 6000],
      borders: tableNoBorders,
      rows: [new TableRow({ children: [leftCell, rightCell] })],
    });

    const cellMargins = { top: 45, bottom: 45, left: 100, right: 100 };
    const cell = (text, w, o = {}) =>
      new TableCell({
        width: { size: w, type: WidthType.DXA }, borders: noBorders, margins: cellMargins,
        verticalAlign: VerticalAlign.CENTER,
        shading: o.fill ? { type: ShadingType.CLEAR, fill: o.fill, color: "auto" } : undefined,
        children: [new Paragraph({ alignment: o.align || AlignmentType.LEFT, children: [run(text, { bold: o.bold, color: o.color })] })],
      });
    const row = (vals, o = {}) =>
      new TableRow({
        cantSplit: true,
        children: vals.map((v, i) =>
          cell(v, COLS[i], { ...o, align: i === 0 ? AlignmentType.LEFT : i === 3 ? AlignmentType.RIGHT : AlignmentType.CENTER })),
      });

    const rows = [row(["Item", "Quantity", "Rate", "Amount"], { fill: "333333", color: "FFFFFF", bold: true })];
    for (const g of groups) {
      g.items.forEach((it) => rows.push(row([it.description, fmtNum(it.hours), fmtMoney(rateCents), ""])));
      rows.push(row([`Total ${g.name}`, fmtNum(g.hours), fmtMoney(rateCents), fmtMoney(g.amountCents)], { bold: true }));
    }
    rows.push(row(["Total:", "", "", fmtMoney(totalCents, true)], { bold: true, fill: "F4F4F4" }));
    const itemsTable = new Table({
      width: { size: CONTENT_W, type: WidthType.DXA },
      columnWidths: COLS,
      borders: tableNoBorders,
      rows,
    });

    return new Document({
      creator: cfg.company,
      title: `Invoice ${data.invoice_number}`,
      styles: { default: { document: { run: { font: FONT, size: 18 } } } },
      sections: [{
        properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 600, bottom: 600, left: 720, right: 720 } } },
        children: [...header, infoTable, new Paragraph({ spacing: { after: 240 }, children: [] }), itemsTable],
      }],
    });
  }

  return { buildDocx };
});
