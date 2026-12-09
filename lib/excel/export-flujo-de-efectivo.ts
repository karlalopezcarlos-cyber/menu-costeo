import ExcelJS from "exceljs";
import type { FlujoDeEfectivo, RenglonDeFlujo, SeccionDeFlujo } from "@/lib/flujo-de-efectivo";

const MONEY_FMT = '"$"#,##0.00';

/**
 * El flujo de efectivo en Excel, con el mismo orden que la pantalla.
 *
 * Con el mismo orden a proposito: el archivo se manda al contador y la pantalla se discute con
 * el socio, y si los dos renglones no caen en el mismo lugar acaban discutiendo dos reportes
 * en vez de uno.
 *
 * El desglose de proveedores, gastos y traspasos viene siempre abierto. En pantalla se puede
 * cerrar porque hay a donde dar clic; en un archivo que alguien va a imprimir, lo que no esta
 * escrito no existe.
 */
export async function buildFlujoDeEfectivoWorkbook(flujo: FlujoDeEfectivo): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Flujo de efectivo");

  const cuentas = flujo.cuentas;
  const conTotal = cuentas.length > 1;
  const ultimaColumna = 1 + cuentas.length + (conTotal ? 1 : 0);

  sheet.getColumn(1).width = 42;
  for (let col = 2; col <= ultimaColumna; col++) sheet.getColumn(col).width = 16;

  sheet.addRow([`${flujo.organizationName} - ${flujo.sucursalName}`]).font = { bold: true, size: 12 };
  sheet.addRow([`Estado de flujo de efectivo del ${flujo.desde} al ${flujo.hasta}`]);
  sheet.addRow([]);

  const encabezado = sheet.addRow([
    "Concepto",
    ...cuentas.map((c) => c.etiqueta),
    ...(conTotal ? ["Consolidado"] : []),
  ]);
  encabezado.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF262626" } };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
  });

  function montos(renglon: RenglonDeFlujo): (number | string)[] {
    const valores: number[] = cuentas.map((c) => renglon.porCuenta[c.id] ?? 0);
    return conTotal ? [...valores, renglon.total] : valores;
  }

  function fila(
    etiqueta: string,
    renglon: RenglonDeFlujo | null,
    opciones: { negrita?: boolean; sangria?: boolean; resaltado?: boolean } = {},
  ) {
    const excelRow = sheet.addRow([etiqueta, ...(renglon ? montos(renglon) : [])]);
    if (opciones.negrita) excelRow.font = { bold: true };
    if (opciones.sangria) excelRow.getCell(1).alignment = { indent: 2 };
    if (opciones.resaltado) {
      excelRow.eachCell((cell) => {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF3C7" } };
      });
    }
    for (let col = 2; col <= ultimaColumna; col++) excelRow.getCell(col).numFmt = MONEY_FMT;
    return excelRow;
  }

  function banda(texto: string) {
    const excelRow = sheet.addRow([texto]);
    excelRow.font = { bold: true };
    excelRow.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF5F5F5" } };
  }

  function seccion(s: SeccionDeFlujo) {
    fila(s.label, null, { negrita: true, sangria: true });
    for (const renglon of s.renglones) fila(renglon.label, renglon, { sangria: true });
    fila(s.total.label, s.total, { negrita: true, sangria: true });
  }

  fila(flujo.saldoInicial.label, flujo.saldoInicial, { negrita: true });
  sheet.addRow([]);

  banda("INGRESOS");
  fila(flujo.ventas.label, flujo.ventas);
  fila(flujo.otrosIngresos.label, flujo.otrosIngresos);
  seccion(flujo.traspasosRecibidos);
  if (flujo.ajustesDeEntrada) fila(flujo.ajustesDeEntrada.label, flujo.ajustesDeEntrada);
  fila(flujo.totalIngresos.label, flujo.totalIngresos, { negrita: true });
  sheet.addRow([]);

  banda("EGRESOS");
  seccion(flujo.proveedores);
  seccion(flujo.gastos);
  seccion(flujo.traspasosEnviados);
  if (flujo.ajustesDeSalida) fila(flujo.ajustesDeSalida.label, flujo.ajustesDeSalida);
  fila(flujo.totalEgresos.label, flujo.totalEgresos, { negrita: true });
  sheet.addRow([]);

  fila(flujo.saldoFinal.label, flujo.saldoFinal, { negrita: true, resaltado: true });
  sheet.addRow([]);

  banda("ANALISIS Y CONCILIACION");
  fila(flujo.flujoNeto.label, flujo.flujoNeto);

  // El arqueo y la diferencia no son renglones calculados, asi que se arman a mano. "Pendiente"
  // en vez de un hueco: un hueco se lee como un cero y un cero diria que la caja estaba vacia.
  const arqueoRow = sheet.addRow([
    "Arqueo de caja / saldo en banco (captura manual)",
    ...cuentas.map((c) => flujo.arqueo[c.id] ?? "Pendiente"),
    ...(conTotal ? [flujo.arqueoTotal ?? "Pendiente"] : []),
  ]);
  const diferenciaRow = sheet.addRow([
    "Diferencia por conciliar",
    ...cuentas.map((c) => flujo.diferencia[c.id] ?? "Pendiente"),
    ...(conTotal ? [flujo.diferenciaTotal ?? "Pendiente"] : []),
  ]);
  diferenciaRow.font = { bold: true };
  for (const row of [arqueoRow, diferenciaRow]) {
    for (let col = 2; col <= ultimaColumna; col++) {
      const cell = row.getCell(col);
      if (typeof cell.value === "number") cell.numFmt = MONEY_FMT;
      else cell.alignment = { horizontal: "right" };
    }
  }

  sheet.addRow([]);
  sheet.addRow([
    "La comision de la terminal no aparece como salida: el banco nunca la deposito, asi que lo que entra a la cuenta ya viene neto.",
  ]).font = { italic: true, size: 9, color: { argb: "FF737373" } };
  sheet.addRow([
    "Una compra a credito aparece el dia que se paga, no el dia que llego: por eso este reporte no cuadra renglon a renglon con el Estado de Resultados.",
  ]).font = { italic: true, size: 9, color: { argb: "FF737373" } };

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
