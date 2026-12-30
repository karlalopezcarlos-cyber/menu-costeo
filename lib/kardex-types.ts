/**
 * Tipos y etiquetas del kardex, sin nada de base de datos.
 *
 * Viven aparte porque la tabla es un componente de cliente: si importara el modulo que consulta
 * la base, Prisma terminaria empaquetado para el navegador.
 */

export type KardexType =
  | "compra"
  | "bonificacion"
  | "devolucion"
  | "requisicion_entrada"
  | "transformacion_entrada"
  | "transformacion_salida"
  | "produccion_entrada"
  | "produccion_salida"
  | "venta"
  | "merma"
  | "servicio"
  | "personal"
  | "pruebas"
  | "requisicion_salida";

export const KARDEX_TYPE_LABELS: Record<KardexType, string> = {
  compra: "Compra",
  bonificacion: "Bonificacion",
  devolucion: "Devolucion al proveedor",
  requisicion_entrada: "Requisicion (entrada)",
  transformacion_entrada: "Transformacion (entrada)",
  transformacion_salida: "Transformacion (consumo)",
  produccion_entrada: "Produccion (entrada)",
  produccion_salida: "Produccion (consumo)",
  venta: "Venta",
  merma: "Merma",
  servicio: "Salida a servicio",
  personal: "Consumo de personal",
  pruebas: "Pruebas",
  requisicion_salida: "Requisicion (salida)",
};

/**
 * Lo que se mueve: un producto del catalogo o una subreceta.
 *
 * Las subrecetas tienen inventario propio -se producen, se traspasan, se cuentan y se merman-
 * asi que tienen que estar aqui. Antes el kardex era solo de productos y una salsa que se
 * mandaba a otra sucursal no dejaba rastro en ningun lado.
 */
export type ArticuloTipo = "producto" | "subreceta";

export type KardexRow = {
  id: string;
  /** Dia del movimiento (el capturado, no el de captura). */
  dateValue: number;
  dateLabel: string;
  /** Cuando se capturo, en la hora del negocio. Vacio en los movimientos sin sello de tiempo. */
  timeLabel: string;
  createdAtValue: number;
  /** Id del producto o de la subreceta, segun articuloTipo. */
  articuloId: string;
  articuloTipo: ArticuloTipo;
  articuloNombre: string;
  unitLabel: string;
  type: KardexType;
  typeLabel: string;
  /** Folio del documento que lo origino (COM-0079, POR-0036, REQ-0004...). */
  reference: string;
  /** El detalle de ese movimiento: proveedor, sucursal, platillo, comentario. */
  detail: string;
  qtyDelta: number;
  userName: string | null;
  href: string | null;
};

export type KardexFilters = {
  /** Un producto o una subreceta; el tipo se resuelve al consultar. */
  articuloId: string;
  search: string;
  folio: string;
  /** Nombre del usuario tal como se muestra; el filtro es exacto. */
  user: string;
  type: string;
  dateFrom: string;
  dateTo: string;
  /**
   * De que almacen, o "" para todos. A diferencia de los demas, este NO se filtra en memoria:
   * viaja a `loadKardexRows` y se aplica en la consulta, porque un movimiento de otro almacen no
   * debe ni traerse.
   */
  almacen: string;
};

export type KardexTotals = {
  entradas: number;
  salidas: number;
  porTipo: { type: KardexType; label: string; qty: number }[];
};

/** Un renglon del inventario al corte: cuanto deberia haber hoy de un producto, y cuanto vale. */
export type CorteRow = {
  articuloId: string;
  articuloTipo: ArticuloTipo;
  articuloNombre: string;
  unitLabel: string;
  /** Lo que decia el ultimo conteo fisico. 0 si el producto no venia en ese conteo. */
  base: number;
  /** Lo que entro y salio desde ese conteo hasta la fecha de corte. */
  movimientos: number;
  /** base + movimientos: lo que deberia haber. */
  saldo: number;
  unitCost: number;
  valor: number;
};

export type InventarioAlCorte = {
  rows: CorteRow[];
  /** De donde arranca el calculo, en texto, para que nadie lea el saldo sin saber de que cuelga. */
  basisLabel: string;
  /** Si no hay ningun conteo previo: el saldo se arrastro desde el primer movimiento. */
  sinConteo: boolean;
  totalValor: number;
};
