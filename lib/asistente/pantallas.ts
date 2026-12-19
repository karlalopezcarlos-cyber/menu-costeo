/**
 * Las pantallas que el asistente puede nombrar y abrir.
 *
 * Es una lista escrita a mano y no un recorrido de las carpetas de rutas a proposito: el
 * asistente no necesita saber que existe /purchases/[folio], necesita saber para que sirve
 * cada lugar. Una ruta que no este aqui no se puede abrir, asi que el peor error posible
 * --mandar a alguien a una pantalla inventada-- no puede ocurrir.
 *
 * `cuando` es lo que de verdad hace el trabajo: con eso el modelo decide a donde mandar a
 * alguien que describe lo que quiere hacer con sus propias palabras.
 */
export type Pantalla = {
  ruta: string;
  nombre: string;
  cuando: string;
};

export const PANTALLAS: Pantalla[] = [
  // Operacion
  { ruta: "/dashboard", nombre: "Panel", cuando: "Ver el Estado de Resultados del periodo: ventas, costo de ventas, utilidad." },
  { ruta: "/products", nombre: "Productos", cuando: "Ver el catalogo de insumos que se compran y se cuentan." },
  { ruta: "/products/new", nombre: "Nuevo producto", cuando: "Dar de alta un insumo que todavia no existe en el catalogo." },
  { ruta: "/products/import", nombre: "Importar productos", cuando: "Dar de alta muchos productos de golpe desde un archivo." },
  { ruta: "/products/costs", nombre: "Costos de productos", cuando: "Revisar a cuanto quedo costando cada insumo." },
  { ruta: "/products/suppliers", nombre: "Productos por proveedor", cuando: "Ver que le compra cada proveedor." },
  { ruta: "/recipes", nombre: "Recetas", cuando: "Ver los platillos y subrecetas con su costo." },
  { ruta: "/recipes/new", nombre: "Nueva receta", cuando: "Crear un platillo o una subreceta." },
  { ruta: "/recipes/plu", nombre: "PLU de recetas", cuando: "Ligar cada receta con la clave que usa el punto de venta." },
  { ruta: "/costeador", nombre: "Costeador", cuando: "Probar cuanto costaria un platillo antes de darlo de alta." },
  { ruta: "/production", nombre: "Produccion", cuando: "Ver lo que se ha producido en cocina." },
  { ruta: "/production/new", nombre: "Registrar produccion", cuando: "Anotar que se produjo una subreceta y cuanto rindio." },
  { ruta: "/portioning", nombre: "Transformaciones", cuando: "Convertir un insumo en otros: de una pieza entera salen porciones." },
  { ruta: "/inventory", nombre: "Inventario", cuando: "Ver los conteos y empezar uno nuevo." },
  { ruta: "/inventory/rotacion", nombre: "Rotacion", cuando: "Ver que se mueve y que lleva tiempo parado." },
  { ruta: "/existencias", nombre: "Existencias", cuando: "Ver cuanto deberia haber hoy de cada insumo segun el sistema." },
  { ruta: "/waste", nombre: "Consumos y mermas", cuando: "Ver lo que se tiro, se dio de cortesia, se probo o se comio el personal." },
  { ruta: "/waste/new", nombre: "Nuevo registro de consumo o merma", cuando: "Anotar una merma, una cortesia, una prueba o consumo del personal." },

  // Ventas
  { ruta: "/sales", nombre: "Ventas", cuando: "Ver las ventas cargadas por dia." },
  { ruta: "/sales/new", nombre: "Captura de ventas", cuando: "Capturar ventas a mano, sin archivo." },
  { ruta: "/sales/import", nombre: "Importar ventas", cuando: "Subir el archivo de ventas del punto de venta." },
  { ruta: "/sales/tickets", nombre: "Tickets", cuando: "Revisar los tickets de una venta cargada." },
  { ruta: "/sales/aliases", nombre: "Equivalencias de ventas", cuando: "Cuando el punto de venta llama distinto a un platillo y hay que emparejarlo." },
  { ruta: "/otros-ingresos", nombre: "Otros ingresos", cuando: "Dinero que entra y no es venta de menu." },
  { ruta: "/otros-ingresos/new", nombre: "Registrar otro ingreso", cuando: "Anotar un ingreso que no es venta de menu." },
  { ruta: "/internal-sales", nombre: "Ventas internas", cuando: "Lo que una sucursal le vende a otra." },
  { ruta: "/orders", nombre: "Pedidos", cuando: "Ver los pedidos a proveedor levantados y pendientes." },
  { ruta: "/orders/new", nombre: "Nuevo pedido", cuando: "Levantar un pedido a proveedor." },
  { ruta: "/orders/stock", nombre: "Pedido por existencias", cuando: "Armar el pedido a partir de lo que falta." },
  { ruta: "/store-orders", nombre: "Pedidos en linea", cuando: "Pedidos que llegan de la tienda en linea." },

  // Compras
  { ruta: "/purchases", nombre: "Compras", cuando: "Ver las compras registradas." },
  { ruta: "/purchases/new", nombre: "Registrar compra", cuando: "Capturar una compra o factura de proveedor, a mano o subiendo el XML o la foto." },
  { ruta: "/purchases/import", nombre: "Importar compras", cuando: "Subir varias compras de golpe desde un archivo." },
  { ruta: "/purchases/asociaciones", nombre: "Asociaciones de compra", cuando: "Emparejar como nombra el proveedor un insumo con el producto de Fondo." },
  { ruta: "/expenses", nombre: "Gastos", cuando: "Ver renta, luz, sueldos y demas gastos que no son insumos." },
  { ruta: "/expenses/new", nombre: "Registrar gasto", cuando: "Capturar un gasto: renta, luz, nomina, servicios." },
  { ruta: "/requisitions", nombre: "Requisiciones", cuando: "Lo que una sucursal le pide a otra o al almacen." },
  { ruta: "/payments", nombre: "Pagos", cuando: "Ver cuanto se le debe a cada proveedor y registrar un pago." },

  // Dinero
  { ruta: "/accounts", nombre: "Cuentas", cuando: "Ver las cuentas de efectivo y banco con su saldo." },
  { ruta: "/flujo", nombre: "Flujo de efectivo", cuando: "Ver entradas y salidas de dinero en el tiempo." },

  // Analisis
  { ruta: "/planning", nombre: "Proyeccion", cuando: "Planear ventas y costos de los proximos periodos." },
  { ruta: "/menu-engineering", nombre: "Ingenieria de menu", cuando: "Ver que platillos dejan y cuales no." },
  { ruta: "/audit", nombre: "Auditoria", cuando: "Comparar lo contado contra lo que el sistema esperaba, insumo por insumo." },
  { ruta: "/kardex", nombre: "Kardex", cuando: "Ver todos los movimientos de un insumo: entradas, salidas, mermas." },

  // Sistema
  { ruta: "/settings/categories", nombre: "Categorias", cuando: "Ordenar los productos en categorias y grupos de costo." },
  { ruta: "/settings/suppliers", nombre: "Proveedores", cuando: "Dar de alta y editar proveedores." },
  { ruta: "/settings/expense-categories", nombre: "Categorias de gasto", cuando: "Ordenar los gastos." },
  { ruta: "/settings/cost-groups", nombre: "Grupos de costo", cuando: "Definir Alimentos, Bebidas, Suministros." },
  { ruta: "/settings/almacenes", nombre: "Almacenes", cuando: "Definir los almacenes de la sucursal." },
  { ruta: "/settings/users", nombre: "Usuarios", cuando: "Dar de alta gente y decidir que puede ver." },
  { ruta: "/settings/sucursales", nombre: "Sucursales", cuando: "Administrar las sucursales del negocio." },
  { ruta: "/settings/taxes", nombre: "Impuestos", cuando: "Definir las tasas de IVA e IEPS." },
  { ruta: "/settings/fiscal", nombre: "Datos fiscales", cuando: "RFC y datos de facturacion del negocio." },
];

const POR_RUTA = new Map(PANTALLAS.map((p) => [p.ruta, p]));

/** Null si la ruta no esta en el catalogo: el asistente no puede mandar a nadie a una pantalla inventada. */
export function pantallaDe(ruta: string): Pantalla | null {
  return POR_RUTA.get(ruta) ?? null;
}
