import { problemaDeDeposito, TOLERANCIA_DEPOSITO } from "@/lib/cuentas/reglas";

/**
 * La regla del deposito: lo repartido mas la comision tiene que dar la venta del dia.
 *
 * Se prueba aparte de la base porque es la unica parte que decide si una venta se puede cerrar
 * o no, y porque es la misma funcion que corre en la pantalla y en el servidor: si aqui pasa,
 * los dos dicen lo mismo.
 */

type Caso = {
  titulo: string;
  renglones: { accountId: string; monto: string }[];
  comision: string;
  venta: number;
  esperado: "OK" | "falla";
};

const casos: Caso[] = [
  {
    titulo: "todo a una cuenta",
    renglones: [{ accountId: "banorte", monto: "20000" }],
    comision: "0",
    venta: 20000,
    esperado: "OK",
  },
  {
    titulo: "partido entre dos cuentas",
    renglones: [
      { accountId: "banorte", monto: "12000" },
      { accountId: "efectivo", monto: "8000" },
    ],
    comision: "0",
    venta: 20000,
    esperado: "OK",
  },
  {
    titulo: "con comision: el banco deposito menos",
    renglones: [
      { accountId: "banorte", monto: "11800" },
      { accountId: "efectivo", monto: "8000" },
    ],
    comision: "200",
    venta: 20000,
    esperado: "OK",
  },
  {
    titulo: "un centavo de redondeo",
    renglones: [{ accountId: "banorte", monto: "20000.03" }],
    comision: "0",
    venta: 20000,
    esperado: "OK",
  },
  {
    titulo: "falta repartir",
    renglones: [{ accountId: "banorte", monto: "12000" }],
    comision: "0",
    venta: 20000,
    esperado: "falla",
  },
  {
    titulo: "se mando de mas",
    renglones: [{ accountId: "banorte", monto: "25000" }],
    comision: "0",
    venta: 20000,
    esperado: "falla",
  },
  {
    titulo: "la comision no alcanza a cubrir el hueco",
    renglones: [{ accountId: "banorte", monto: "18000" }],
    comision: "500",
    venta: 20000,
    esperado: "falla",
  },
  {
    titulo: "la misma cuenta dos veces",
    renglones: [
      { accountId: "banorte", monto: "10000" },
      { accountId: "banorte", monto: "10000" },
    ],
    comision: "0",
    venta: 20000,
    esperado: "falla",
  },
  {
    titulo: "sin cuentas",
    renglones: [],
    comision: "0",
    venta: 20000,
    esperado: "falla",
  },
  {
    titulo: "un dia sin venta no se deposita",
    renglones: [{ accountId: "banorte", monto: "100" }],
    comision: "0",
    venta: 0,
    esperado: "falla",
  },
  {
    titulo: "comision negativa",
    renglones: [{ accountId: "banorte", monto: "20100" }],
    comision: "-100",
    venta: 20000,
    esperado: "falla",
  },
];

console.log(`Tolerancia: ${TOLERANCIA_DEPOSITO} pesos\n`);

let fallas = 0;
for (const caso of casos) {
  const problema = problemaDeDeposito(caso.renglones, caso.comision, caso.venta);
  const resultado = problema === null ? "OK" : "falla";
  const bien = resultado === caso.esperado;
  if (!bien) fallas += 1;
  console.log(`${bien ? "  ok " : "  MAL"} ${caso.titulo}: ${problema ?? "cuadra"}`);
}

console.log(fallas === 0 ? "\nTodo bien." : `\n${fallas} caso(s) dieron algo distinto a lo esperado.`);
process.exit(fallas === 0 ? 0 : 1);
