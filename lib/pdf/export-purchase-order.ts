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

    // Hasta aqui crece el logo sin apretujarse contra el domicilio de en medio ni obligarlo a
    // partirse en dos renglones.
    const LOGO_W = 132;
    const cajaFolioW = 150;
    const cajaFolioX = right - cajaFolioW;
    const centroX = left + LOGO_W + 16;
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

    // El logo se dibuja al final del encabezado, no al principio, porque hasta aqui se sabe que
    // tan alto quedo el bloque de en medio. Con esa altura se centra verticalmente contra el
    // texto en vez de quedar colgando de la orilla de arriba, que es lo que lo hacia verse
    // chiquito y suelto.
    if (data.logo) {
      // El +8 usa el respiro que de todos modos queda antes del bloque de abajo (ver el doc.y
      // de mas adelante): sin el, un encabezado corto -una sucursal sin telefono, por ejemplo-
      // encogia el logo a 64 puntos por una razon que nada tiene que ver con el logo.
      const alto = Math.max(finCentro - yInicio, 68) + 8;
      try {
        doc.image(data.logo, left, yInicio, {
          fit: [LOGO_W, alto],
          align: "center",
          valign: "center",
        });
      } catch {
        // Un logo que pdfkit no puede leer no vale tumbar la orden.
      }
    }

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
    // Las tres primeras columnas llevan numeros cortos ("25.00", "KG", "5008") y las de dinero
    // no pasan de "$12,345.67": lo que les sobraba se le da a la descripcion, que es la unica
    // que de verdad necesita ancho. Con 204 puntos la mitad de los nombres se partian en dos
    // renglones y el pedido ocupaba el doble de hojas.
    const col = {
      cantidad: left,
      unidad: left + 52,
      codigo: left + 92,
      descripcion: left + 140,
      precio: right - 156,
      subtotal: right - 78,
    };
    const descW = (hayPrecios ? col.precio : right) - col.descripcion - 6;
    const MONEDA_W = 74;

    /** La barra de titulos de la tabla. Se repite en cada hoja: una columna de numeros sin
        encabezado no se puede leer, y en la segunda hoja es justo donde haria falta. */
    function encabezadoDeTabla(y: number) {
      doc.rect(left, y, ancho, 15).fill(BARRA);
      doc.fillColor(ORO).font("Helvetica-Bold").fontSize(8.5);
      doc.text("Cantidad", col.cantidad, y + 4, { width: 44, align: "right" });
      doc.text("Unidad", col.unidad + 3, y + 4, { width: 40 });
      doc.text("Codigo", col.codigo + 3, y + 4, { width: 45 });
      doc.text("Descripcion", col.descripcion + 3, y + 4, { width: descW });
      if (hayPrecios) {
        doc.text("P. Unitario", col.precio, y + 4, { width: MONEDA_W, align: "right" });
        doc.text("Sub-Total", col.subtotal, y + 4, { width: MONEDA_W, align: "right" });
      }
      doc.fillColor("#000000");
      doc.y = y + 20;
    }

    encabezadoDeTabla(doc.y + 2);

    let total = 0;
    doc.font("Helvetica").fontSize(9);
    for (const item of data.items) {
      // Se corta la hoja cuando ya no cabe UN renglon, no cuando ya no cabe el cierre. Antes se
      // reservaban 150 puntos en cada vuelta y cada hoja se cerraba con cinco centimetros en
      // blanco, de modo que un pedido de veinte productos se iba a dos hojas sin necesidad.
      if (doc.y > doc.page.height - doc.page.margins.bottom - 34) {
        doc.addPage();
        encabezadoDeTabla(doc.page.margins.top);
      }
      const y = doc.y;
      const importe = item.unitPrice === null ? null : item.quantity * item.unitPrice;
      if (importe !== null) total += importe;

      doc.font("Helvetica").fontSize(9);
      doc.text(item.quantity.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), col.cantidad, y, {
        width: 44,
        align: "right",
      });
      doc.text(item.unitLabel, col.unidad + 3, y, { width: 40 });
      doc.text(item.supplierCode ?? "", col.codigo + 3, y, { width: 45 });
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
          width: MONEDA_W,
          align: "right",
        });
        doc.text(importe === null ? "" : `$${money(importe)}`, col.subtotal, y, {
          width: MONEDA_W,
          align: "right",
        });
      }

      doc.y = yDebajo + 3;
    }

    // El cierre -total, importe con letra, a quien se entrega y las notas- no se parte: es lo
    // que alguien busca primero al recibir la orden.
    //
    // Se mide en vez de reservar un numero fijo. Un numero fijo falla por los dos lados: si se
    // queda corto, una nota larga se desborda y pdfkit abre hoja igual, que es lo que se queria
    // evitar; si sobra, cada hoja cierra con un hueco y caben menos renglones de los que caben.
    doc.font("Helvetica").fontSize(9.5);
    const altoDeLaLetra = doc.heightOfString(importeConLetra(total), { width: ancho });
    doc.fontSize(9);
    const altoDeLasNotas = data.notes ? doc.heightOfString(data.notes, { width: ancho }) : 0;
    const altoCierre =
      8 + // la raya y su respiro
      (hayPrecios ? 16 : 0) + // Total
      altoDeLaLetra +
      11 + // respiro
      (data.deliverToName ? 13 : 0) +
      13 + // Sucursal
      data.deliveryAddressLines.length * 11 +
      (data.deliveryWindow ? 14 : 0) +
      11 + // respiro
      13 + // "Notas y Comentarios:"
      altoDeLasNotas +
      6; // margen

    if (doc.y > doc.page.height - doc.page.margins.bottom - altoCierre) {
      doc.addPage();
      doc.y = doc.page.margins.top;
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
    //
    // La Y se calcula desde el margen de abajo, no desde la orilla de la hoja. Escribir aunque
    // sea un milimetro por debajo del margen hace que pdfkit abra una hoja nueva, y la orden
    // salia de dos paginas con la segunda en blanco.
    doc
      .font("Helvetica")
      .fontSize(6.5)
      .fillColor("#999999")
      .text("DOCUMENTO GENERADO EN FONDO", left, doc.page.height - doc.page.margins.bottom - 9, {
        width: ancho,
        align: "center",
        lineBreak: false,
      });
    doc.fillColor("#000000");

    doc.end();
  });
}
