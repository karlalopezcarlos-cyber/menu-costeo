import type { ArticuloTipo } from "@/lib/kardex-types";

/**
 * Tipos y formulas de Rotacion y cobertura, sin nada de base de datos.
 *
 * Viven aparte porque la tabla es un componente de cliente: si importara el modulo que consulta
 * la base, Prisma terminaria empaquetado para el navegador. Es el mismo corte que hizo el
 * kardex, y por la misma razon.
 */

export type EstadoRotacion =
  | "correcto"
  | "sobrestock"
  | "riesgo_faltante"
  | "sin_movimiento"
  | "sin_datos";

export const ETIQUETAS_DE_ESTADO: Record<EstadoRotacion, string> = {
  correcto: "Correcto",
  sobrestock: "Sobrestock",
  riesgo_faltante: "Riesgo de faltante",
  sin_movimiento: "Sin movimiento",
  sin_datos: "Sin datos suficientes",
};

/** De donde salieron los dias objetivo de un renglon, para que nadie los lea sin saberlo. */
export type OrigenDeDias = "producto" | "categoria" | "negocio";

export type RenglonDeRotacion = {
  articuloId: string;
  articuloTipo: ArticuloTipo;
  articuloNombre: string;
  categoryId: string | null;
  categoryName: string | null;
  unitLabel: string;

  existenciaActual: number;
  /** Se marca aparte: un almacen no puede deber producto, y el numero no se puede ocultar. */
  existenciaNegativa: boolean;
  unitCost: number;
  valorExistencia: number;

  /** Lo que salio para operar en el periodo, en positivo. */
  consumoPeriodo: number;
  /** Fuera del consumo, para que no infle la rotacion. */
  mermaPeriodo: number;
  /** Informativos: no son consumo ni entran en ningun calculo. */
  comprasPeriodo: number;
  traspasosEntrada: number;
  traspasosSalida: number;

  consumoDiario: number;
  inventarioPromedio: number;
  /** El promedio no cuelga de un conteo fisico: se arrastro desde el primer movimiento. */
  promedioEstimado: boolean;

  /** Null cuando no se puede dividir; nunca un cero que parezca un dato. */
  rotacion: number | null;
  diasInventario: number | null;
  coberturaActual: number | null;

  diasObjetivo: number;
  diasReposicion: number;
  diasSeguridad: number;
  origenDias: OrigenDeDias;

  existenciaIdeal: number;
  sobrestock: number;
  dineroDetenido: number;

  /** Lo que ya se pidio y no ha llegado. */
  enTransito: number;
  compraSugerida: number;

  estado: EstadoRotacion;
};

export type ResumenDeRotacion = {
  articulos: number;
  valorExistencia: number;
  dineroDetenido: number;
  /** Promedio de los dias de inventario, pesado por el valor de cada existencia. */
  diasInventarioPromedio: number | null;
  sobrestock: number;
  riesgoFaltante: number;
  sinMovimiento: number;
};

export type RotacionYCobertura = {
  renglones: RenglonDeRotacion[];
  resumen: ResumenDeRotacion;
  dias: number;
  /** De que conteo cuelga la existencia actual. */
  basisLabel: string;
  sinConteo: boolean;
  defaults: { diasObjetivo: number; diasReposicion: number; diasSeguridad: number };
};

/** Quita el polvo de los flotantes antes de que se vea como "-0.0000001" en una cantidad. */
export function redondear(n: number, decimales = 4): number {
  const f = 10 ** decimales;
  return Math.round((n + Number.EPSILON) * f) / f;
}

/** Dias que abarca el periodo, contando los dos extremos. */
export function diasDelPeriodo(desde: string, hasta: string): number {
  const a = Date.parse(`${desde}T00:00:00.000Z`);
  const b = Date.parse(`${hasta}T00:00:00.000Z`);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return 0;
  return Math.round((b - a) / 86_400_000) + 1;
}

/** Lo que hace falta saber de un articulo para medirlo. Sin base de datos de por medio. */
export type DatosDelArticulo = {
  existenciaActual: number;
  unitCost: number;
  consumoPeriodo: number;
  inventarioPromedio: number;
  dias: number;
  diasObjetivo: number;
  diasReposicion: number;
  diasSeguridad: number;
  enTransito: number;
  /** Si hubo cualquier movimiento, aunque no haya sido consumo. */
  huboMovimiento: boolean;
};

export type MedidasDelArticulo = {
  consumoDiario: number;
  rotacion: number | null;
  diasInventario: number | null;
  coberturaActual: number | null;
  existenciaIdeal: number;
  sobrestock: number;
  dineroDetenido: number;
  compraSugerida: number;
  estado: EstadoRotacion;
};

/**
 * Las formulas, solas y sin base de datos, para que se puedan probar contra un ejemplo a mano.
 *
 * Todo lo que no se puede dividir devuelve null y no cero. Un producto sin consumo no rota
 * lentamente: no se sabe cuanto rota, y un cero lo mandaria al tope de la lista de sobrestock
 * por una division que nunca se hizo.
 */
export function medirArticulo(d: DatosDelArticulo): MedidasDelArticulo {
  const consumoDiario = d.dias > 0 ? d.consumoPeriodo / d.dias : 0;
  const rotacion = d.inventarioPromedio > 0 ? d.consumoPeriodo / d.inventarioPromedio : null;
  // Un promedio NEGATIVO no da "menos dias de inventario": no da nada. Significa que la
  // existencia teorica estuvo en rojo durante el periodo, o sea que faltan movimientos por
  // registrar o un conteo quedo mal. Imprimir -158 dias haria pasar ese aviso por un dato.
  // En cero si se puede: no tienes nada guardado, y eso son cero dias.
  const diasInventario =
    consumoDiario > 0 && d.inventarioPromedio >= 0 ? d.inventarioPromedio / consumoDiario : null;
  const coberturaActual = consumoDiario > 0 ? d.existenciaActual / consumoDiario : null;

  const existenciaIdeal = consumoDiario * d.diasObjetivo;
  // Se redondea ANTES de multiplicarlo por el costo. El sobrestock que se muestra es este, y
  // en un kilo de atun de $900 los cuatro decimales que se esconden valen centavos: quien
  // saque la calculadora sobre lo que ve en pantalla tiene que llegar al mismo peso.
  const sobrestock = redondear(Math.max(0, d.existenciaActual - existenciaIdeal));
  const stockDeSeguridad = consumoDiario * d.diasSeguridad;
  const compraSugerida = Math.max(
    0,
    existenciaIdeal + stockDeSeguridad - d.existenciaActual - d.enTransito,
  );

  let estado: EstadoRotacion;
  if (d.consumoPeriodo <= 0) {
    // Sin consumo no hay cobertura que calcular. Se separan los dos casos porque no son el
    // mismo problema: uno es inventario parado y el otro es que faltan registrar las salidas.
    estado = d.huboMovimiento ? "sin_datos" : "sin_movimiento";
  } else if (coberturaActual !== null && coberturaActual < d.diasReposicion) {
    // El faltante gana sobre el sobrestock: quedarse sin producto cierra la cocina hoy, tener
    // de mas cuesta dinero despues.
    estado = "riesgo_faltante";
  } else if (coberturaActual !== null && coberturaActual > d.diasObjetivo) {
    estado = "sobrestock";
  } else {
    estado = "correcto";
  }

  return {
    consumoDiario: redondear(consumoDiario),
    rotacion: rotacion === null ? null : redondear(rotacion, 2),
    diasInventario: diasInventario === null ? null : redondear(diasInventario, 1),
    coberturaActual: coberturaActual === null ? null : redondear(coberturaActual, 1),
    existenciaIdeal: redondear(existenciaIdeal),
    sobrestock,
    dineroDetenido: redondear(sobrestock * d.unitCost, 2),
    compraSugerida: redondear(compraSugerida),
    estado,
  };
}

export function resumirRotacion(renglones: RenglonDeRotacion[]): ResumenDeRotacion {
  let valorExistencia = 0;
  let dineroDetenido = 0;
  let sobrestock = 0;
  let riesgoFaltante = 0;
  let sinMovimiento = 0;
  // Los dias de inventario se promedian pesados por valor: un articulo de $4 parado un ano no
  // puede mover el promedio igual que el atun.
  let pesoTotal = 0;
  let diasPorPeso = 0;

  for (const r of renglones) {
    valorExistencia += r.valorExistencia;
    dineroDetenido += r.dineroDetenido;
    if (r.estado === "sobrestock") sobrestock++;
    if (r.estado === "riesgo_faltante") riesgoFaltante++;
    if (r.estado === "sin_movimiento") sinMovimiento++;
    if (r.diasInventario !== null && r.valorExistencia > 0) {
      pesoTotal += r.valorExistencia;
      diasPorPeso += r.diasInventario * r.valorExistencia;
    }
  }

  return {
    articulos: renglones.length,
    valorExistencia: redondear(valorExistencia, 2),
    dineroDetenido: redondear(dineroDetenido, 2),
    diasInventarioPromedio: pesoTotal > 0 ? redondear(diasPorPeso / pesoTotal, 1) : null,
    sobrestock,
    riesgoFaltante,
    sinMovimiento,
  };
}
