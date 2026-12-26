"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FondoBadge } from "@/components/brand/FondoLogo";
import { fijarEnElMenu } from "./actions";

export type NavItem = { href: string; label: string };

/**
 * Orden y agrupacion del menu lateral. Los modulos se acomodan por grupo segun su
 * seccion (primer segmento del href); los que no esten listados aqui caen en "Otros",
 * asi que agregar un panel nuevo nunca lo deja fuera del menu.
 */
const GROUPS: { title: string; sections: string[] }[] = [
  // Avisos va primero y dentro de Operacion: el tablero de la sucursal es de lo primero que
  // se mira al entrar. Sin estar en ningun grupo caia hasta el fondo, bajo "Otros", que es el
  // cajon de lo que nadie coloco.
  { title: "Operacion", sections: ["avisos", "dashboard", "products", "recipes", "costeador", "production", "portioning", "inventory", "existencias", "waste"] },
  { title: "Ventas", sections: ["sales", "otros-ingresos", "internal-sales", "orders", "store-orders"] },
  { title: "Compras", sections: ["purchases", "expenses", "requisitions", "payments"] },
  { title: "Dinero", sections: ["accounts", "flujo"] },
  { title: "Analisis", sections: ["planning", "menu-engineering", "audit", "kardex"] },
  { title: "Sistema", sections: ["settings"] },
];

function sectionOf(href: string): string {
  return href.split("/")[1] ?? "";
}

/**
 * Para comparar lo que se teclea contra el nombre del modulo sin que estorben los acentos ni
 * las mayusculas. Los nombres del menu estan escritos sin acento ("Produccion"), pero nadie
 * escribe asi al buscar, y "producción" tiene que encontrarlo igual.
 */
function sinAcentos(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** Iconos de trazo, 20x20. Inline para no sumar una dependencia solo por esto. */
const ICONS: Record<string, string> = {
  // El mismo megafono que lleva el encabezado, para que se reconozcan como lo mismo.
  avisos:
    "M3 11v2a1 1 0 0 0 1 1h2l4 4V6L6 10H4a1 1 0 0 0-1 1ZM14 8.5a4 4 0 0 1 0 7M17 5.5a8 8 0 0 1 0 13",
  dashboard: "M3 12h6v8H3zM10.5 4h3v16h-3zM15 9h6v11h-6z",
  products: "M4 7l8-4 8 4-8 4zM4 7v10l8 4 8-4V7M12 11v10",
  recipes: "M5 3h11l3 3v15H5zM9 8h7M9 12h7M9 16h4",
  costeador: "M9 3h6v4H9zM7 7h10l1 14H6zM10 12h4M12 10v4",
  production: "M3 20h18M5 20V9l5 3V9l5 3V6l4 2v12",
  portioning: "M6 4v16M10 4v7a3 3 0 006 0V4M13 14v6",
  inventory: "M3 8h18v12H3zM3 8l2-4h14l2 4M12 8v12",
  existencias: "M4 20V9m4 11V5m4 15v-7m4 7V8m4 12V11",
  waste: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  sales: "M4 18l5-6 4 3 6-8M14 7h6v6",
  "otros-ingresos": "M12 4v16M15 7.5A3 3 0 0012 6H10.5a2.5 2.5 0 000 5h3a2.5 2.5 0 010 5H12a3 3 0 01-3-1.5",
  "internal-sales": "M7 7h10M7 7l3-3M7 7l3 3M17 17H7m10 0l-3-3m3 3l-3 3M4 12h16",
  orders: "M6 4h12v16l-6-3-6 3zM9 9h6",
  "store-orders": "M4 9h16l-1 11H5zM8 9V6a4 4 0 018 0v3",
  purchases: "M3 5h3l2 11h11M8 20a1 1 0 100-2 1 1 0 000 2M18 20a1 1 0 100-2 1 1 0 000 2M9 9h11l-1 5H9",
  expenses: "M4 6h16v12H4zM4 10h16M8 15h4",
  requisitions: "M4 8h12l-3-3M20 16H8l3 3",
  payments: "M3 7h18v10H3zM3 11h18M7 15h3",
  accounts: "M3 10l9-5 9 5M5 10v9M9 10v9M15 10v9M19 10v9M3 19h18",
  flujo: "M3 7h11l-3-3M3 7l3 3M21 17H10l3-3m-3 3l3 3",
  planning: "M4 19V5m0 14h16M8 15l4-5 3 3 5-7",
  "menu-engineering": "M12 3l2.5 5.5L20 10l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-1.5z",
  audit: "M11 4a7 7 0 100 14 7 7 0 000-14zM20 21l-4-4",
  kardex: "M4 5h16v14H4zM4 10h16M9 5v14M13 14h4M13 17h4",
  settings:
    "M12 9a3 3 0 100 6 3 3 0 000-6zM19 12a7 7 0 00-.1-1.2l2-1.5-2-3.4-2.3 1a7 7 0 00-2-1.2L14.2 3H9.8l-.4 2.7a7 7 0 00-2 1.2l-2.3-1-2 3.4 2 1.5a7 7 0 000 2.4l-2 1.5 2 3.4 2.3-1a7 7 0 002 1.2l.4 2.7h4.4l.4-2.7a7 7 0 002-1.2l2.3 1 2-3.4-2-1.5c.07-.4.1-.8.1-1.2z",
};

/** El alfiler de fijar. Relleno cuando ya esta arriba, de puro trazo cuando no. */
function PinIcon({ lleno }: { lleno: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={lleno ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-[15px] w-[15px]"
    >
      <path d="M9.5 4h5v1.2l-1.4 1.4v4l2.4 2.4v1.4H8.5v-1.4l2.4-2.4v-4L9.5 5.2V4Z" />
      <path d="M12 14.4V20" fill="none" />
    </svg>
  );
}

function NavIcon({ section }: { section: string }) {
  const path = ICONS[section] ?? "M5 12h14";
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-[19px] w-[19px] shrink-0"
    >
      <path d={path} />
    </svg>
  );
}

/**
 * Menu lateral.
 *
 * Por defecto es una tira angosta de puros iconos (4.5rem). Se abre a 15rem al pasar el
 * mouse o al mover el foco con el teclado, y encima del contenido -no lo empuja-, para que
 * el texto de la pantalla no brinque cada vez que uno roza la orilla. El boton de la flecha
 * la deja fija abierta; esa decision se guarda en la galleta `navPinned`.
 *
 * El hueco del icono mide siempre lo mismo (w-12 dentro de un px-3), asi que el dibujo cae
 * en el mismo punto este abierta o cerrada: al abrirse solo aparece el texto, nada se mueve.
 */
export default function Sidebar({
  items,
  pinned,
  onPinnedChange,
  onAbrirAsistente,
  onAbrirPendientes,
  onAbrirChat,
  pendientes,
  mensajes,
  fijados,
}: {
  items: NavItem[];
  pinned: boolean;
  onPinnedChange: (valor: boolean) => void;
  /** Abre el panel del asistente, que vive en AppShell para no cerrarse al cambiar de pantalla. */
  onAbrirAsistente: () => void;
  /** Abre la libreta de pendientes, que vive en AppShell por la misma razon. */
  onAbrirPendientes: () => void;
  /** Abre FondoChat, que vive en AppShell por la misma razon. */
  onAbrirChat: () => void;
  /** Cuantos pendientes le faltan, para el numerito. Llega del servidor con la pantalla. */
  pendientes: number;
  /** Cuantos mensajes sin leer tiene. */
  mensajes: number;
  /** Las secciones que esta persona fijo arriba, en su orden. Llega de la base. */
  fijados: string[];
}) {
  const pathname = usePathname();
  const router = useRouter();
  const currentSection = pathname.split("/")[1] ?? "";
  const [asomada, setAsomada] = useState(false);
  const [busqueda, setBusqueda] = useState("");
  // Copia local para que el renglon brinque arriba en el acto y no despues de ir al servidor.
  // Se vuelve a igualar cuando lo que manda la base cambia --otra pestania, otra computadora--
  // comparando por contenido y no por identidad, que en un arreglo cambia en cada render.
  // El ajuste va aqui en el cuerpo y no en un efecto: asi React lo resuelve antes de pintar,
  // en vez de pintar lo viejo y volver a pintar.
  const [mios, setMios] = useState(fijados);
  const deLaBase = fijados.join("|");
  const [ultimaDeLaBase, setUltimaDeLaBase] = useState(deLaBase);
  if (ultimaDeLaBase !== deLaBase) {
    setUltimaDeLaBase(deLaBase);
    setMios(deLaBase ? deLaBase.split("|") : []);
  }
  const [guardando, empezar] = useTransition();
  const [tope, setTope] = useState<string | null>(null);

  function alternarFijado(section: string) {
    const fijar = !mios.includes(section);
    setMios(fijar ? [...mios, section] : mios.filter((x) => x !== section));
    setTope(null);
    empezar(async () => {
      const r = await fijarEnElMenu(section, fijar);
      // La base manda: si rebota por el tope, el renglon se regresa a su grupo solo.
      if (r.fijados) setMios(r.fijados);
      if (r.error) setTope(r.error);
      router.refresh();
    });
  }

  const abierta = pinned || asomada;

  /**
   * Al cerrarse se olvida lo que se estaba buscando: volver a asomarse y encontrar el menu
   * todavia filtrado por una palabra de hace rato se siente como si faltaran modulos.
   * Con el menu fijo no se borra, porque ahi no hay un momento de "cerrarse".
   */
  function cerrar() {
    setAsomada(false);
    if (!pinned) setBusqueda("");
  }

  // Lo fijado sube y SE SALE de su grupo. Verlo dos veces no es un atajo, es un estorbo: al
  // buscar con la vista uno ya no sabe cual de los dos renglones es el bueno.
  const estaFijado = (item: NavItem) => mios.includes(sectionOf(item.href));
  // En el orden en que se fijaron, no en el del menu: ese orden lo escogio la persona.
  const arriba = mios
    .map((section) => items.find((item) => sectionOf(item.href) === section))
    .filter((item): item is NavItem => Boolean(item));
  const resto = items.filter((item) => !estaFijado(item));

  const used = new Set<string>();
  const groups = GROUPS.map((group) => {
    const groupItems = group.sections
      .map((section) => resto.find((item) => sectionOf(item.href) === section))
      .filter((item): item is NavItem => Boolean(item));
    groupItems.forEach((item) => used.add(sectionOf(item.href)));
    return { title: group.title, items: groupItems };
  }).filter((group) => group.items.length > 0);

  const leftovers = resto.filter((item) => !used.has(sectionOf(item.href)));
  if (leftovers.length > 0) groups.push({ title: "Otros", items: leftovers });

  if (arriba.length > 0) groups.unshift({ title: "Fijados", items: arriba });

  // Se filtra sobre los grupos ya armados, no sobre la lista suelta, para que lo que quede
  // siga bajo su titulo: saber que "Kardex" vive en Analisis es la mitad de la respuesta.
  const consulta = sinAcentos(busqueda.trim());
  const gruposVisibles = consulta
    ? groups
        .map((group) => ({
          title: group.title,
          items: group.items.filter((item) => sinAcentos(item.label).includes(consulta)),
        }))
        .filter((group) => group.items.length > 0)
    : groups;
  // Enter se va al primero de la lista, que es lo que uno espera despues de teclear tres
  // letras y ver un solo resultado.
  const primerResultado = gruposVisibles[0]?.items[0] ?? null;

  return (
    <>
      {/* Menu lateral (pantallas medianas en adelante) */}
      <aside
        onMouseEnter={() => setAsomada(true)}
        onMouseLeave={(e) => {
          // Si el foco sigue adentro no se cierra: con el buscador, sacar el mouse mientras
          // se teclea cerraba el menu y se perdia la palabra a medias.
          if (e.currentTarget.contains(document.activeElement)) return;
          cerrar();
        }}
        onFocusCapture={() => setAsomada(true)}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) cerrar();
        }}
        className={`fixed inset-y-0 left-0 z-30 hidden flex-col overflow-hidden border-r border-neutral-800 bg-neutral-900 transition-[width] duration-200 ease-out lg:flex ${
          abierta ? "w-60" : "w-[4.5rem]"
        } ${asomada && !pinned ? "shadow-2xl shadow-black/40" : ""}`}
      >
        <div className="flex h-16 shrink-0 items-center border-b border-neutral-800 px-3">
          <Link href="/dashboard" className="flex min-w-0 items-center" title="Fondo">
            <span className="flex w-12 shrink-0 items-center justify-center">
              <FondoBadge size={30} tone="dark" />
            </span>
            <span
              className={`whitespace-nowrap text-[15px] font-semibold uppercase tracking-[0.22em] text-neutral-100 transition-opacity duration-150 ${
                abierta ? "opacity-100" : "opacity-0"
              }`}
            >
              Fondo
            </span>
          </Link>

          <button
            type="button"
            onClick={() => onPinnedChange(!pinned)}
            aria-label={pinned ? "Soltar el menu" : "Dejar el menu abierto"}
            title={pinned ? "Soltar el menu" : "Dejar el menu abierto"}
            className={`ml-auto mr-1 rounded-md p-1.5 text-neutral-500 transition-opacity duration-150 hover:bg-neutral-800 hover:text-neutral-200 ${
              abierta ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-4 w-4"
            >
              {pinned ? <path d="M15 6l-6 6 6 6" /> : <path d="M9 6l6 6-6 6" />}
            </svg>
          </button>
        </div>

        {/* El buscador. Cerrado, del cuadro solo se ve la lupa, puesta en el mismo hueco de
            w-12 que los iconos de abajo: la tira angosta sigue siendo una columna pareja de
            dibujos y nada se mueve de lugar al abrirse. */}
        <div className="shrink-0 px-3 pt-3">
          <div className="relative">
            <span
              className="pointer-events-none absolute inset-y-0 left-0 flex w-12 items-center justify-center text-neutral-500"
              aria-hidden
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-[19px] w-[19px]"
              >
                <path d="M11 4a7 7 0 100 14 7 7 0 000-14zM20 21l-4-4" />
              </svg>
            </span>
            <input
              type="text"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setBusqueda("");
                  return;
                }
                if (e.key === "Enter" && primerResultado) {
                  e.preventDefault();
                  router.push(primerResultado.href);
                  setBusqueda("");
                  e.currentTarget.blur();
                }
              }}
              placeholder="Buscar en el menu..."
              aria-label="Buscar en el menu"
              // Cerrado no se puede tabular hasta el: seria un cuadro invisible robandose el
              // foco antes de llegar al primer modulo.
              tabIndex={abierta ? 0 : -1}
              className={`h-9 w-full rounded-md border border-neutral-800 bg-neutral-800/60 pl-12 pr-3 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-neutral-600 focus:outline-none ${
                abierta ? "" : "pointer-events-none opacity-0"
              }`}
            />
          </div>
        </div>

        {/* El asistente. Debajo del buscador porque son las dos formas de llegar a algo sin
            saber donde esta: si sabes como se llama lo buscas, y si no sabes, preguntas.
            Cerrado queda solo el icono, en el mismo hueco de w-12 que todo lo demas. */}
        <div className="shrink-0 px-3 pt-2">
          <button
            type="button"
            onClick={onAbrirAsistente}
            title="Preguntarle al asistente"
            className="flex h-9 w-full items-center rounded-md text-left text-sm text-[#d8b24a] transition-colors hover:bg-neutral-800/60"
          >
            <span className="flex w-12 shrink-0 items-center justify-center" aria-hidden>
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-[19px] w-[19px]"
              >
                <path d="M21 12a8 8 0 11-3.2-6.4M9.5 9a2.5 2.5 0 114 2c-.9.7-1.5 1.2-1.5 2.3M12 17h.01" />
              </svg>
            </span>
            <span className={`truncate pr-3 ${abierta ? "" : "pointer-events-none opacity-0"}`}>
              Preguntarle al asistente
            </span>
          </button>

          {/* La libreta, justo debajo. Las tres de arriba son lo que se hace sin salir de
              donde estas: buscar, preguntar y anotar. Los modulos empiezan despues. */}
          <button
            type="button"
            onClick={onAbrirPendientes}
            title="Mis pendientes"
            className="mt-0.5 flex h-9 w-full items-center rounded-md text-left text-sm text-neutral-300 transition-colors hover:bg-neutral-800/60"
          >
            <span className="relative flex w-12 shrink-0 items-center justify-center" aria-hidden>
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-[19px] w-[19px]"
              >
                <path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2" />
                <path d="M9 5a2 2 0 012-2h2a2 2 0 012 2v0a1 1 0 01-1 1h-4a1 1 0 01-1-1z" />
                <path d="M9 13l1.8 1.8L14.5 11" />
              </svg>
              {pendientes > 0 && (
                <span className="absolute right-1.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#d8b24a] px-1 text-[10px] font-semibold leading-none text-neutral-900">
                  {pendientes > 9 ? "9+" : pendientes}
                </span>
              )}
            </span>
            <span className={`truncate pr-3 ${abierta ? "" : "pointer-events-none opacity-0"}`}>
              Mis pendientes
            </span>
          </button>

          <button
            type="button"
            onClick={onAbrirChat}
            title="FondoChat"
            className="mt-0.5 flex h-9 w-full items-center rounded-md text-left text-sm text-neutral-300 transition-colors hover:bg-neutral-800/60"
          >
            <span className="relative flex w-12 shrink-0 items-center justify-center" aria-hidden>
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-[19px] w-[19px]"
              >
                <path d="M21 11.5a8.4 8.4 0 01-9 8.3 9 9 0 01-3.3-.6L3 21l1.8-5.1A8.3 8.3 0 013.1 11 8.4 8.4 0 0112 3a8.4 8.4 0 019 8.5z" />
              </svg>
              {mensajes > 0 && (
                <span className="absolute right-1.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#d8b24a] px-1 text-[10px] font-semibold leading-none text-neutral-900">
                  {mensajes > 9 ? "9+" : mensajes}
                </span>
              )}
            </span>
            <span className={`truncate pr-3 ${abierta ? "" : "pointer-events-none opacity-0"}`}>
              FondoChat
            </span>
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-4">
          {abierta && tope && (
            <p className="mb-3 rounded-md bg-neutral-800 px-2.5 py-2 text-xs text-neutral-300">
              {tope}
            </p>
          )}
          {abierta && consulta && gruposVisibles.length === 0 && (
            <p className="px-2.5 py-2 text-sm text-neutral-500">
              Nada en el menu se llama asi.
            </p>
          )}
          {gruposVisibles.map((group) => (
            <div key={group.title} className="mb-4 last:mb-0">
              {abierta ? (
                <p className="h-[22px] px-2.5 pb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-neutral-500">
                  {group.title}
                </p>
              ) : (
                <div className="mx-4 mb-2 mt-[10px] h-px bg-neutral-800" aria-hidden />
              )}
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const seccion = sectionOf(item.href);
                  const isActive = currentSection === seccion;
                  const fijado = mios.includes(seccion);
                  return (
                    <li key={item.href} className="group relative">
                      <Link
                        href={item.href}
                        title={item.label}
                        aria-current={isActive ? "page" : undefined}
                        className={
                          isActive
                            ? "relative flex items-center rounded-md bg-neutral-800 py-2 text-sm font-medium text-white"
                            : "relative flex items-center rounded-md py-2 text-sm text-neutral-400 transition-colors hover:bg-neutral-800/60 hover:text-neutral-100"
                        }
                      >
                        {isActive && (
                          <span className="absolute inset-y-1.5 -left-3 w-0.5 rounded-r bg-brand-400" />
                        )}
                        <span
                          className={`flex w-12 shrink-0 items-center justify-center ${
                            isActive ? "text-brand-300" : "text-neutral-500"
                          }`}
                        >
                          <NavIcon section={seccion} />
                        </span>
                        <span
                          className={`truncate pr-9 transition-opacity duration-150 ${
                            abierta ? "opacity-100" : "opacity-0"
                          }`}
                        >
                          {item.label}
                        </span>
                      </Link>
                      {/* El alfiler solo con el menu abierto: en la tira de iconos no cabe, y
                          puesto encima del dibujo se tocaria sin querer al navegar. */}
                      {abierta && (
                        <button
                          type="button"
                          onClick={() => alternarFijado(seccion)}
                          disabled={guardando}
                          title={fijado ? `Quitar ${item.label} de arriba` : `Fijar ${item.label} arriba`}
                          aria-label={
                            fijado ? `Quitar ${item.label} de arriba` : `Fijar ${item.label} arriba`
                          }
                          aria-pressed={fijado}
                          className={`absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 transition-opacity hover:bg-neutral-700 hover:text-neutral-100 ${
                            fijado
                              ? "text-brand-300 opacity-100"
                              : "text-neutral-500 opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
                          }`}
                        >
                          <PinIcon lleno={fijado} />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </aside>

      {/* Navegacion compacta (moviles y tablets): misma lista, en tira horizontal */}
      <nav className="border-b border-neutral-200 bg-neutral-900 lg:hidden">
        <div className="flex items-center gap-1 overflow-x-auto px-4 py-2">
          {/* Lo fijado tambien adelante aqui, que es donde mas se nota: en una tira que se
              arrastra, estar al principio es la diferencia entre un toque y buscar. */}
          {[...arriba, ...resto].map((item) => {
            const isActive = currentSection === sectionOf(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={
                  isActive
                    ? "whitespace-nowrap rounded-md bg-neutral-800 px-3 py-1.5 text-sm font-medium text-white"
                    : "whitespace-nowrap rounded-md px-3 py-1.5 text-sm text-neutral-400 hover:text-neutral-100"
                }
              >
                {item.label}
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
