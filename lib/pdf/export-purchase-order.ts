import PDFDocument from "pdfkit";
import { importeConLetra } from "@/lib/numero-a-letras";

/**
 * La orden de compra formal que se le manda al proveedor.
 *
 * No es la lista del pedido: es un documento con el que se reclama. Por eso lleva a quien se
 * le pide y con que datos factura, para cuando se pide la entrega, como se paga, a que precio
 * se acordo y el importe con letra. Lo que no esta escrito aqui no se puede sostener despues,
 * y "quedamos en otra cosa por telefono" no cuadra ninguna factura.
 *
 * Todo lo que llegue vacio simplemente no se imprime: una orden sin precios sigue siendo una
 * orden valida, y dejar la etiqueta sin dato solo hace ver incompleto el papel.
 */

export type PurchaseOrderPdfItem = {
  /** Cantidad en unidad base, que es como se guarda el renglon. */
  quantity: number;
  unitLabel: string;
  supplierCode: string | null;
  productName: string;
  /** Como se pide ("2 Costal 25 KG"). Se imprime debajo del nombre cuando dice algo mas. */
  presentationLabel: string | null;
  unitPrice: number | null;
  comment: string | null;
};

export type PurchaseOrderPdfData = {
  folioLabel: string;
  dateLabel: string;
  /** Logo de la empresa, ya en PNG. */
  logo: Buffer | null;

  /** Quien pide. */
  companyName: string;
  companyAddressLines: string[];
  companyRfc: string | null;
  companyPhone: string | null;

  /** A quien se le pide. */
  supplierCode: string | null;
  supplierName: string;
  supplierAddress: string | null;
  supplierPhone: string | null;
  supplierRfc: string | null;

  shippingMethod: string | null;
  paymentTerms: string | null;
  currency: string;
  expectedDateLabel: string | null;

  /** Con que datos se factura. */
  billToName: string | null;
  billToAddressLines: string[];
  billToRfc: string | null;

  /** A donde y a quien llega. */
  deliverToName: string | null;
  deliveryPlace: string;
  deliveryAddressLines: string[];
  deliveryWindow: string | null;

  items: PurchaseOrderPdfItem[];
  notes: string | null;
};

/*
 * Los colores de Fondo, no los del formato del que se copio la estructura.
 *
 * El oro #d4af37 sobre blanco da 2.1:1 y es ilegible; sobre el grafito da 9.3:1 y se ve como
 * metal. Por eso las barras van en grafito con el texto en oro, igual que toda la identidad, y
 * no en oro con texto blanco. El borde es el arena de la app, no un gris frio.
 */
const BARRA = "#1c1b19";
const ORO = "#d4af37";
const BORDE = "#d3cdc3";

function money(n: number): string {
  return n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export async function buildPurchaseOrderPdf(data: PurchaseOrderPdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 36, size: "letter" });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const left = doc.page.margins.left;
    const right = doc.page.width - doc.page.margins.right;
    const ancho = right - left;

    /** Una celda de encabezado: barra de grafito con el texto en oro. */
    function celdaBarra(x: number, y: number, w: number, h: number, texto: string, tamano = 9) {
      doc.rect(x, y, w, h).fill(BARRA);
      doc
        .fillColor(ORO)
        .font("Helvetica-Bold")
        .fontSize(tamano)
        .text(texto, x + 4, y + (h - tamano) / 2 - 1, { width: w - 8, align: "center" });
      doc.fillColor("#000000");
    }

    function celdaBlanca(x: number, y: number, w: number, h: number, texto: string, negrita = false, tamano = 9) {
      doc.rect(x, y, w, h).strokeColor(BORDE).lineWidth(0.8).stroke();
      doc
        .fillColor("#000000")
        .font(negrita ? "Helvetica-Bold" : "Helvetica")
        .fontSize(tamano)
        .text(texto, x + 4, y + (h - tamano) / 2 - 1, { width: w - 8, align: "center" });
    }

    // ---------------------------------------------------------------------------------
    // Encabezado: logo, quien pide, y el folio con su fecha
    // ---------------------------------------------------------------------------------
    const yInicio = doc.y;
    if (data.logo) {
      try {
        doc.image(data.logo, left, yInicio, { fit: [110, 48] });
      } catch {
        // Un logo que pdfkit no puede leer no vale tumbar la orden.
      }
    }

    const cajaFolioW = 170;
    const cajaFolioX = right - cajaFolioW;
    const centroX = left + 120;
    const centroW = cajaFolioX - centroX - 10;

    doc.font("Helvetica-Bold").fontSize(15).text("ORDEN DE COMPRA", centroX, yInicio, {
      width: centroW,
      align: "center",
    });
    doc.font("Helvetica-Bold").fontSize(13).text(data.companyName, centroX, doc.y + 1, {
      width: centroW,
      align: "center",
    });
    doc.font("Helvetica").fontSize(8.5);
    for (const linea of data.companyAddressLines) {
      doc.text(linea, centroX, doc.y, { width: centroW, align: "center" });
    }
    if (data.companyPhone) {
      doc.text(`TEL: ${data.companyPhone}`, centroX, doc.y, { width: centroW, align: "center" });
    }
    if (data.companyRfc) {
      doc.text(`R.F.C. ${data.companyRfc}`, centroX, doc.y, { width: centroW, align: "center" });
    }
    const finCentro = doc.y;

    celdaBarra(cajaFolioX, yInicio, cajaFolioW, 16, "ORDEN COMPRA");
    celdaBlanca(cajaFolioX, yInicio + 16, cajaFolioW, 18, data.folioLabel, true, 11);
    celdaBarra(cajaFolioX, yInicio + 34, cajaFolioW, 16, "FECHA");
    celdaBlanca(cajaFolioX, yInicio + 50, cajaFolioW, 18, data.dateLabel, true, 10);

    doc.y = Math.max(finCentro, yInicio + 68) + 10;

    // ---------------------------------------------------------------------------------
    // Proveedor y condiciones
    // ---------------------------------------------------------------------------------
    const yBloque = doc.y;
    const izqW = ancho * 0.58;
    const derX = left + izqW + 6;
    const derW = right - derX;

    celdaBarra(left, yBloque, izqW, 16, `DATOS DEL PROVEEDOR:  ${data.supplierCode ?? ""}`.trimEnd());
    const datosProveedor: [string, string | null][] = [
      ["NOMBRE:", data.supplierName],
      ["DIRECCION:", data.supplierAddress],
      ["TELEFONO:", data.supplierPhone],
      ["R.F.C.", data.supplierRfc],
    ];
    let yProv = yBloque + 16;
    doc.fontSize(9);
    for (const [etiqueta, valor] of datosProveedor) {
      if (!valor) continue;
      doc.rect(left, yProv, izqW, 16).strokeColor(BORDE).lineWidth(0.8).stroke();
      doc.font("Helvetica-Bold").text(etiqueta, left + 5, yProv + 4, { width: 70 });
      doc.font("Helvetica").text(valor, left + 80, yProv + 4, { width: izqW - 85, lineBreak: false });
      yProv += 16;
    }

    celdaBarra(derX, yBloque, derW, 16, "FORMA DE ENTREGA");
    celdaBlanca(derX, yBloque + 16, derW, 16, data.shippingMethod ?? "—");
    celdaBarra(derX, yBloque + 32, derW, 16, "FORMA DE PAGO");
    celdaBlanca(derX, yBloque + 48, derW, 16, data.paymentTerms ?? "—");
    const mitad = derW / 2;
    celdaBarra(derX, yBloque + 64, mitad, 14, "Moneda", 8);
    celdaBarra(derX + mitad, yBloque + 64, derW - mitad, 14, "Fecha entrega", 8);
    celdaBlanca(derX, yBloque + 78, mitad, 16, data.currency, false, 8.5);
    celdaBlanca(derX + mitad, yBloque + 78, derW - mitad, 16, data.expectedDateLabel ?? "—", false, 8.5);

    doc.y = Math.max(yProv, yBloque + 94) + 8;

    // ---------------------------------------------------------------------------------
    // Facturar a
    // ---------------------------------------------------------------------------------
    if (data.billToName || data.billToAddressLines.length > 0 || data.billToRfc) {
      const yFactura = doc.y;
      celdaBarra(left, yFactura, izqW, 16, "FACTURAR A");
      doc.y = yFactura + 20;
      doc.font("Helvetica-Bold").fontSize(9.5);
      if (data.billToName) doc.text(data.billToName.toUpperCase(), left + 2, doc.y, { width: ancho });
      doc.font("Helvetica").fontSize(9);
      for (const linea of data.billToAddressLines) {
        doc.text(linea, left + 2, doc.y, { width: ancho });
      }
      if (data.billToRfc) doc.text(data.billToRfc, left + 2, doc.y, { width: ancho });
      doc.moveDown(0.5);
    }

    // ---------------------------------------------------------------------------------
    // Los renglones
    // ---------------------------------------------------------------------------------
    const hayPrecios = data.items.some((i) => i.unitPrice !== null);
    const col = {
      cantidad: left,
      unidad: left + 55,
      codigo: left + 105,
      descripcion: left + 160,
      precio: right - 170,
      subtotal: right - 85,
    };
    const descW = (hayPrecios ? col.precio : right) - col.descripcion - 6;

    const yTabla = doc.y + 2;
    doc.rect(left, yTabla, ancho, 15).fill(BARRA);
    doc.fillColor(ORO).font("Helvetica-Bold").fontSize(8.5);
    doc.text("Cantidad", col.cantidad + 3, yTabla + 4, { width: 50 });
    doc.text("Unidad", col.unidad + 3, yTabla + 4, { width: 48 });
    doc.text("Codigo", col.codigo + 3, yTabla + 4, { width: 50 });
    doc.text("Descripcion", col.descripcion + 3, yTabla + 4, { width: descW });
    if (hayPrecios) {
      doc.text("P. Unitario", col.precio, yTabla + 4, { width: 80, align: "right" });
      doc.text("Sub-Total", col.subtotal, yTabla + 4, { width: 80, align: "right" });
    }
    doc.fillColor("#000000");
    doc.y = yTabla + 20;

    let total = 0;
    doc.font("Helvetica").fontSize(9);
    for (const item of data.items) {
      // Un salto de pagina en medio de un renglon parte el importe de su descripcion, que es
      // justo el par que alguien va a querer comparar contra la factura.
      if (doc.y > doc.page.height - 150) {
        doc.addPage();
        doc.y = doc.page.margins.top;
      }
      const y = doc.y;
      const importe = item.unitPrice === null ? null : item.quantity * item.unitPrice;
      if (importe !== null) total += importe;

      doc.font("Helvetica").fontSize(9);
      doc.text(item.quantity.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), col.cantidad + 3, y, {
        width: 48,
        align: "right",
      });
      doc.text(item.unitLabel, col.unidad + 3, y, { width: 48 });
      doc.text(item.supplierCode ?? "", col.codigo + 3, y, { width: 50 });
      doc.text(item.productName, col.descripcion + 3, y, { width: descW });
      let yDebajo = doc.y;

      // La presentacion solo se imprime cuando dice algo que la cantidad sola no dice: "2
      // Costal 25 KG" ayuda a surtir; repetir "50 KG" abajo de 50 KG es ruido.
      const extra = [item.presentationLabel, item.comment].filter(Boolean).join(" · ");
      if (extra) {
        doc.font("Helvetica-Oblique").fontSize(7.5).fillColor("#666666");
        doc.text(extra, col.descripcion + 3, yDebajo, { width: descW });
        yDebajo = doc.y;
        doc.fillColor("#000000");
      }

      if (hayPrecios) {
        doc.font("Helvetica").fontSize(9);
        doc.text(item.unitPrice === null ? "" : `$${money(item.unitPrice)}`, col.precio, y, {
          width: 80,
          align: "right",
        });
        doc.text(importe === null ? "" : `$${money(importe)}`, col.subtotal, y, { width: 80, align: "right" });
      }

      doc.y = yDebajo + 4;
    }

    doc.moveTo(left, doc.y).lineTo(right, doc.y).strokeColor("#cccccc").lineWidth(0.8).stroke();
    doc.moveDown(0.5);

    if (hayPrecios) {
      doc.font("Helvetica-Bold").fontSize(10);
      doc.text(`Total  $${money(total)}`, col.precio - 60, doc.y, { width: 225, align: "right" });
      doc.moveDown(0.3);
    }
    doc.font("Helvetica").fontSize(9.5).text(importeConLetra(total), left, doc.y, { width: ancho });
    doc.moveDown(1);

    // ---------------------------------------------------------------------------------
    // A quien y a donde se entrega
    // ---------------------------------------------------------------------------------
    doc.font("Helvetica-Bold").fontSize(10);
    if (data.deliverToName) {
      doc.text(`Entregar a:   ${data.deliverToName}`, left, doc.y, { width: ancho });
    }
    // La sucursal va con su etiqueta y en negritas: un chofer que trae pedidos de tres
    // sucursales necesita leer a cual va este sin deducirlo del domicilio.
    doc.text(`Sucursal:   ${data.deliveryPlace}`, left, doc.y, { width: ancho });
    doc.font("Helvetica").fontSize(9);
    for (const linea of data.deliveryAddressLines) {
      doc.text(linea, left, doc.y, { width: ancho });
    }
    if (data.deliveryWindow) {
      doc.font("Helvetica-Bold").fontSize(8.5).text(data.deliveryWindow.toUpperCase(), left, doc.y + 2, {
        width: ancho,
      });
    }

    doc.moveDown(1);
    doc.font("Helvetica-Bold").fontSize(9.5).text("Notas y Comentarios:", left, doc.y, { width: ancho });
    if (data.notes) {
      doc.font("Helvetica").fontSize(9).text(data.notes, left, doc.y + 2, { width: ancho });
    }

    // Al pie y no en el encabezado: el encabezado es de quien pide, y esta linea es de la app.
    doc
      .font("Helvetica")
      .fontSize(6.5)
      .fillColor("#999999")
      .text("DOCUMENTO GENERADO EN FONDO", left, doc.page.height - 38, { width: ancho, align: "center" });
    doc.fillColor("#000000");

    doc.end();
  });
}
