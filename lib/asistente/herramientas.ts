import type Anthropic from "@anthropic-ai/sdk";
import { prisma } from "@/lib/prisma";
import { UNIT_LABELS, type UnitValue } from "@/lib/units";
import { formatPurchaseFolio } from "@/lib/purchases/folio";
import { pantallaDe, PANTALLAS } from "./pantallas";

/**
 * Lo que el asistente puede consultar.
 *
 * Todas son de lectura. El asistente guia, no captura: la decision es deliberada, porque una
 * IA escribiendo en la contabilidad de un negocio que esta trabajando deja movimientos reales
 * que alguien tiene que ir a borrar a mano. Cuando se le quiera dar la capacidad de capturar,
 * se agregan aqui herramientas de escritura y se les pide confirmacion en la pantalla; el
 * resto del armado no cambia.
 *
 * Todas reciben el negocio y la sucursal de la sesion y los usan como filtro obligatorio. No
 * hay forma de que el asistente lea datos de otra sucursal: el modelo nunca ve ni elige esos
 * identificadores, los pone el servidor.
 */

export type ContextoAsistente = {
  organizationId: string;
  sucursalId: string;
};

/** Lo que el servidor le manda al navegador ademas del texto. */
export type EventoAsistente =
  | { t: "texto"; v: string }
  | { t: "abrir"; ruta: string; nombre: string }
  | { t: "consultando"; que: string };

export const HERRAMIENTAS: Anthropic.Tool[] = [
  {
    name: "buscar_producto",
    description:
      "Busca insumos en el catalogo de este negocio por nombre o parte del nombre. Usala SIEMPRE " +
      "antes de decirle a alguien que capture algo con un producto, para saber si ya existe o si " +
      "primero lo tiene que dar de alta. Devuelve hasta 15 coincidencias.",
    input_schema: {
      type: "object",
      properties: {
        texto: {
          type: "string",
          description: "Parte del nombre del insumo, por ejemplo 'volt' o 'aceite'.",
        },
      },
      required: ["texto"],
    },
  },
  {
    name: "buscar_proveedor",
    description:
      "Busca proveedores de este negocio por nombre. Usala antes de decirle a alguien que elija un " +
      "proveedor, para saber si ya esta dado de alta.",
    input_schema: {
      type: "object",
      properties: {
        texto: {
          type: "string",
          description: "Parte del nombre del proveedor. Vacio para listar los primeros.",
        },
      },
      required: ["texto"],
    },
  },
  {
    name: "compras_recientes",
    description:
      "Las ultimas compras registradas en esta sucursal, agrupadas por folio. Usala para confirmarle " +
      "a alguien que lo que acaba de capturar si quedo guardado, y para decirle con que folio quedo. " +
      "Vienen ordenadas por cuando se capturaron, no por la fecha de la compra: la primera de la " +
      "lista es la ultima que alguien guardo, aunque su fecha sea mas vieja que la de otra.",
    input_schema: {
      type: "object",
      properties: {
        limite: { type: "integer", description: "Cuantas compras traer, de 1 a 10. Por omision 5." },
      },
      required: [],
    },
  },
  {
    name: "conteos_recientes",
    description:
      "Los ultimos conteos de inventario de esta sucursal, con su fecha y cuantos renglones traen. " +
      "Usala para saber si hay un conteo reciente o cuando fue el ultimo.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "abrir_pantalla",
    description:
      "Le muestra a la persona un boton para ir a una pantalla de Fondo. Usala cuando ya sepas a " +
      "donde tiene que ir. La ruta tiene que ser una de las del catalogo que viene en tus " +
      "instrucciones; cualquier otra se rechaza. No navega sola: la persona decide si le da clic.",
    input_schema: {
      type: "object",
      properties: {
        ruta: { type: "string", description: "La ruta exacta del catalogo, por ejemplo /purchases/new." },
      },
      required: ["ruta"],
    },
  },
];

type Resultado = { salida: string; evento?: EventoAsistente };

export async function ejecutarHerramienta(
  nombre: string,
  entrada: unknown,
  ctx: ContextoAsistente,
): Promise<Resultado> {
  const args = (entrada ?? {}) as Record<string, unknown>;

  switch (nombre) {
    case "buscar_producto":
      return { salida: await buscarProducto(String(args.texto ?? ""), ctx) };
    case "buscar_proveedor":
      return { salida: await buscarProveedor(String(args.texto ?? ""), ctx) };
    case "compras_recientes":
      return { salida: await comprasRecientes(Number(args.limite) || 5, ctx) };
    case "conteos_recientes":
      return { salida: await conteosRecientes(ctx) };
    case "abrir_pantalla":
      return abrirPantalla(String(args.ruta ?? ""));
    default:
      return { salida: "No existe una herramienta llamada " + nombre + "." };
  }
}

async function buscarProducto(texto: string, ctx: ContextoAsistente): Promise<string> {
  const consulta = texto.trim();
  if (consulta.length < 2) return "Dame al menos dos letras para buscar.";

  const productos = await prisma.product.findMany({
    where: {
      organizationId: ctx.organizationId,
      archivedAt: null,
      name: { contains: consulta, mode: "insensitive" },
    },
    select: { name: true, baseUnit: true, category: { select: { name: true, isExpense: true } } },
    orderBy: { name: "asc" },
    take: 15,
  });

  if (productos.length === 0) {
    return (
      'No hay ningun insumo cuyo nombre contenga "' +
      consulta +
      '". Hay que darlo de alta antes de poder usarlo.'
    );
  }

  return productos
    .map((p) => {
      const unidad = UNIT_LABELS[p.baseUnit as UnitValue] ?? p.baseUnit;
      const categoria = p.category ? p.category.name : "sin categoria";
      const esGasto = p.category?.isExpense ? " (es de gasto, no de inventario)" : "";
      return "- " + p.name + " | se mide en " + unidad + " | " + categoria + esGasto;
    })
    .join("\n");
}

async function buscarProveedor(texto: string, ctx: ContextoAsistente): Promise<string> {
  const consulta = texto.trim();
  const proveedores = await prisma.supplier.findMany({
    where: {
      organizationId: ctx.organizationId,
      ...(consulta ? { name: { contains: consulta, mode: "insensitive" as const } } : {}),
    },
    select: { name: true, creditDays: true },
    orderBy: { name: "asc" },
    take: 15,
  });

  if (proveedores.length === 0) {
    return consulta
      ? 'No hay ningun proveedor cuyo nombre contenga "' +
          consulta +
          '". Se da de alta en Configuracion, Proveedores.'
      : "Este negocio todavia no tiene proveedores dados de alta.";
  }

  return proveedores
    .map((p) => "- " + p.name + (p.creditDays ? " | " + p.creditDays + " dias de credito" : ""))
    .join("\n");
}

async function comprasRecientes(limite: number, ctx: ContextoAsistente): Promise<string> {
  const cuantas = Math.min(Math.max(limite, 1), 10);

  // Una compra son varios renglones con el mismo folio, asi que primero se buscan los folios
  // mas nuevos y luego sus renglones: traer "las ultimas 5 filas" devolveria 5 renglones de
  // una sola compra y pareceria que no hay mas.
  const folios = await prisma.purchase.groupBy({
    by: ["folio"],
    where: { sucursalId: ctx.sucursalId },
    _max: { createdAt: true },
    orderBy: { _max: { createdAt: "desc" } },
    take: cuantas,
  });

  if (folios.length === 0) return "Esta sucursal no tiene ninguna compra registrada todavia.";

  const renglones = await prisma.purchase.findMany({
    where: { sucursalId: ctx.sucursalId, folio: { in: folios.map((f) => f.folio) } },
    select: {
      folio: true,
      purchaseDate: true,
      totalPrice: true,
      product: { select: { name: true } },
      supplier: { select: { name: true } },
    },
  });

  const porFolio = new Map<number, typeof renglones>();
  for (const r of renglones) {
    porFolio.set(r.folio, [...(porFolio.get(r.folio) ?? []), r]);
  }

  return folios
    .map((f) => {
      const rs = porFolio.get(f.folio) ?? [];
      const total = rs.reduce((s, r) => s + Number(r.totalPrice), 0);
      const fecha = rs[0] ? rs[0].purchaseDate.toLocaleDateString("es-MX") : "sin fecha";
      const proveedor = rs[0]?.supplier?.name ?? "sin proveedor";
      const productos = rs.map((r) => r.product.name).join(", ");
      return (
        "- " +
        formatPurchaseFolio(f.folio) +
        " | " +
        fecha +
        " | " +
        proveedor +
        " | " +
        rs.length +
        " renglon(es) | subtotal $" +
        total.toFixed(2) +
        " | " +
        productos
      );
    })
    .join("\n");
}

async function conteosRecientes(ctx: ContextoAsistente): Promise<string> {
  const conteos = await prisma.inventoryCount.findMany({
    where: { sucursalId: ctx.sucursalId },
    select: { date: true, _count: { select: { items: true } } },
    orderBy: { date: "desc" },
    take: 5,
  });

  if (conteos.length === 0) return "Esta sucursal no tiene ningun conteo de inventario todavia.";

  return conteos
    .map((c) => "- " + c.date.toLocaleDateString("es-MX") + " | " + c._count.items + " renglones contados")
    .join("\n");
}

function abrirPantalla(ruta: string): Resultado {
  const pantalla = pantallaDe(ruta.trim());
  if (!pantalla) {
    return {
      salida:
        '"' +
        ruta +
        '" no esta en el catalogo de pantallas, asi que no se le mostro nada a la persona. ' +
        "Las rutas validas son exactamente estas: " +
        PANTALLAS.map((p) => p.ruta).join(", "),
    };
  }
  return {
    salida: 'Listo: se le mostro un boton para abrir "' + pantalla.nombre + '".',
    evento: { t: "abrir", ruta: pantalla.ruta, nombre: pantalla.nombre },
  };
}
