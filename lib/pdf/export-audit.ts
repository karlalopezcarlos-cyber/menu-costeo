import PDFDocument from "pdfkit";
import { formatMoney } from "@/lib/format";
import { varianceSharePct } from "@/lib/audit-filters";

export type AuditPdfRow = {
  categoryName: string | null;
  itemType: "product" | "subrecipe";
  name: string;
  unitLabel: string;
  theoreticalLabel: string;
  actualLabel: string;
  varianceLabel: string;
  previousVarianceLabel: string;
  varianceAmount: number | null;
  variancePct: number | null;
  comment: string | null;
};

export type AuditPdfData = {
  organizationName: string;
  initialDateLabel: string;
  finalDateLabel: string | null;
  filtersSummary: string[];
  totalShortageAmount: number;
  totalSurplusAmount: number;
  /** Venta neta del periodo: el denominador del porcentaje que llevan los dos tableros. */
  salesTotal: number;
  rows: AuditPdfRow[];
};

function money(n: number): string {
  const sign = n > 0 ? "+" : n < 0 ? "-" : "";
  return `${sign}${formatMoney(Math.abs(n))}`;
}

const COLUMNS = [
  { key: "category", label: "Categoria", frac: 0.1 },
  { key: "type", label: "Tipo", frac: 0.06 },
  { key: "name", label: "Nombre", frac: 0.16 },
  { key: "theoretical", label: "Teorico", frac: 0.1 },
  { key: "actual", label: "Real", frac: 0.09 },
  { key: "variance", label: "Variacion", frac: 0.1 },
  { key: "previousVariance", label: "Var. anterior", frac: 0.1 },
  { key: "varianceAmount", label: "Variacion $", frac: 0.09 },
  { key: "variancePct", label: "Variacion %", frac: 0.09 },
  { key: "comment", label: "Comentario", frac: 0.11 },
] as const;

const LOGO_SIZE = 100;

const RIGHT_ALIGNED_COLUMNS = [
  "theoretical",
  "actual",
  "variance",
  "previousVariance",
  "varianceAmount",
  "variancePct",
];

export async function buildAuditPdf(data: AuditPdfData, logo: Buffer | null = null): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: "letter", layout: "landscape" });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const left = doc.page.margins.left;
    const usableWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

    // El logo va a opacidad normal en la esquina superior izquierda de la portada (no es marca de
    // agua), en el espacio en blanco que ya existe arriba del titulo -- no mueve nada mas del layout.
    if (logo) {
      try {
        doc.image(logo, left, 40, { fit: [LOGO_SIZE, LOGO_SIZE], align: "center", valign: "center" });
      } catch {
        // pdfkit solo soporta JPEG/PNG; si el logo no es compatible se omite de la portada.
      }
    }

    // Portada
    doc
      .font("Helvetica-Bold")
      .fontSize(28)
      .text("Auditoria de Inventario", left, 220, { width: usableWidth, align: "center" });
    doc.moveDown(0.6);
    doc
      .font("Helvetica")
      .fontSize(14)
      .fillColor("#555555")
      .text(data.organizationName, { width: usableWidth, align: "center" });
    doc.moveDown(1.2);

    // "Periodo: 9/12 a 16/12" se leia como si el 9 estuviera dentro, y no lo esta: el conteo
    // es el corte y los movimientos empiezan al dia siguiente. Se dice igual que en pantalla.
    const periodText = `Movimientos desde el conteo del ${data.initialDateLabel} ${
      data.finalDateLabel ? `hasta el ${data.finalDateLabel}` : "(proyeccion a hoy)"
    }`;
    doc.fontSize(12).fillColor("#000000").text(periodText, { width: usableWidth, align: "center" });
    doc.moveDown(0.3);
    doc
      .fontSize(10)
      .fillColor("#888888")
      .text(
        `Generado: ${new Date().toLocaleString("es-MX", { timeZone: "UTC" })}`,
        { width: usableWidth, align: "center" },
      );

    if (data.filtersSummary.length > 0) {
      doc.moveDown(0.6);
      doc
        .fontSize(10)
        .fillColor("#888888")
        .text(`Filtros aplicados: ${data.filtersSummary.join(" | ")}`, { width: usableWidth, align: "center" });
    }

    doc.moveDown(2);
    const cardY = doc.y;
    const cardWidth = usableWidth / 2 - 10;
    const cardHeight = 70;

    const sharePct = (amount: number): string =>
      data.salesTotal ? `${varianceSharePct(amount, data.salesTotal)!.toFixed(2)}% de la venta` : "Sin venta en el periodo";

    doc.roundedRect(left, cardY, cardWidth, cardHeight, 6).strokeColor("#dddddd").stroke();
    doc.font("Helvetica").fontSize(10).fillColor("#555555").text("Monto total de faltantes", left + 14, cardY + 14);
    doc
      .font("Helvetica-Bold")
      .fontSize(20)
      .fillColor("#dc2626")
      .text(`-${formatMoney(data.totalShortageAmount)}`, left + 14, cardY + 32);
    doc
      .font("Helvetica-Bold")
      .fontSize(10)
      .fillColor("#555555")
      .text(sharePct(data.totalShortageAmount), left + 14, cardY + 56);

    const card2X = left + cardWidth + 20;
    doc.roundedRect(card2X, cardY, cardWidth, cardHeight, 6).strokeColor("#dddddd").stroke();
    doc.font("Helvetica").fontSize(10).fillColor("#555555").text("Monto total de sobrantes", card2X + 14, cardY + 14);
    doc
      .font("Helvetica-Bold")
      .fontSize(20)
      .fillColor("#059669")
      .text(`+${formatMoney(data.totalSurplusAmount)}`, card2X + 14, cardY + 32);
    doc
      .font("Helvetica-Bold")
      .fontSize(10)
      .fillColor("#555555")
      .text(sharePct(data.totalSurplusAmount), card2X + 14, cardY + 56);

    // El porcentaje de arriba sale de lo filtrado; la venta no se filtra. Sin esta linea el PDF
    // se lleva un porcentaje que nadie puede reconstruir despues.
    doc
      .font("Helvetica")
      .fontSize(9)
      .fillColor("#888888")
      .text(
        data.salesTotal > 0
          ? `Porcentaje sobre la venta del periodo: ${formatMoney(data.salesTotal)} sin IVA.`
          : "No hay ventas capturadas en este periodo.",
        left,
        cardY + cardHeight + 10,
        { width: usableWidth, align: "center" },
      );

    doc.fillColor("#000000");

    // Detalle
    doc.addPage();

    const colX: number[] = [];
    const colW: number[] = [];
    let cursor = left;
    for (const col of COLUMNS) {
      colX.push(cursor);
      const w = usableWidth * col.frac;
      colW.push(w);
      cursor += w;
    }
    const GAP = 4;
    const bottomLimit = doc.page.height - doc.page.margins.bottom;

    function drawHeader() {
      doc.font("Helvetica-Bold").fontSize(9).fillColor("#555555");
      const y = doc.y;
      // Algunos encabezados (ej. "Var. anterior") se envuelven a 2 lineas en su columna angosta;
      // hay que medir la altura de TODOS antes de avanzar doc.y, o la linea separadora y la
      // primera fila de datos quedan encimadas con la segunda linea del encabezado mas alto.
      let headerHeight = 0;
      COLUMNS.forEach((col, i) => {
        const align = RIGHT_ALIGNED_COLUMNS.includes(col.key) ? "right" : "left";
        headerHeight = Math.max(headerHeight, doc.heightOfString(col.label, { width: colW[i] - GAP, align }));
      });
      COLUMNS.forEach((col, i) => {
        const align = RIGHT_ALIGNED_COLUMNS.includes(col.key) ? "right" : "left";
        doc.text(col.label, colX[i], y, { width: colW[i] - GAP, align });
      });
      doc.fillColor("#000000");
      doc.y = y + headerHeight;
      doc.moveDown(0.3);
      doc
        .moveTo(left, doc.y)
        .lineTo(left + usableWidth, doc.y)
        .strokeColor("#dddddd")
        .stroke();
      doc.moveDown(0.3);
    }

    doc.font("Helvetica-Bold").fontSize(16).text("Detalle de variaciones", left, doc.y);
    doc.moveDown(0.6);
    drawHeader();

    doc.font("Helvetica").fontSize(8);
    if (data.rows.length === 0) {
      doc.fillColor("#888888").text("Ningun resultado coincide con la seleccion aplicada.", left, doc.y);
      doc.fillColor("#000000");
    } else {
      for (const row of data.rows) {
        const values: Record<(typeof COLUMNS)[number]["key"], string> = {
          category: row.categoryName ?? "-",
          type: row.itemType === "product" ? "Producto" : "Subreceta",
          name: row.name,
          theoretical: `${row.theoreticalLabel} ${row.unitLabel}`,
          actual: row.actualLabel,
          variance: row.varianceLabel,
          previousVariance: row.previousVarianceLabel,
          varianceAmount: row.varianceAmount !== null ? money(row.varianceAmount) : "-",
          variancePct: row.variancePct !== null ? `${row.variancePct > 0 ? "+" : ""}${row.variancePct.toFixed(1)}%` : "-",
          comment: row.comment ?? "",
        };

        const rowY = doc.y;
        let maxHeight = 0;
        COLUMNS.forEach((col, i) => {
          const align = RIGHT_ALIGNED_COLUMNS.includes(col.key) ? "right" : "left";
          const h = doc.heightOfString(values[col.key], { width: colW[i] - GAP, align });
          maxHeight = Math.max(maxHeight, h);
        });

        if (rowY + maxHeight > bottomLimit) {
          doc.addPage();
          doc.font("Helvetica-Bold").fontSize(16).text("Detalle de variaciones (continuacion)", left, doc.y);
          doc.moveDown(0.6);
          drawHeader();
          doc.font("Helvetica").fontSize(8);
        }

        const y = doc.y;
        COLUMNS.forEach((col, i) => {
          const align = RIGHT_ALIGNED_COLUMNS.includes(col.key) ? "right" : "left";
          doc.text(values[col.key], colX[i], y, { width: colW[i] - GAP, align });
        });
        doc.y = y + maxHeight + 6;
      }
    }

    doc.end();
  });
}
