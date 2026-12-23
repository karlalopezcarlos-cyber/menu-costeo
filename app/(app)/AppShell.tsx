"use client";

import { useState } from "react";
import Sidebar, { type NavItem } from "./Sidebar";
import Asistente from "./_components/Asistente";
import PanelDePendientes from "./_components/PanelDePendientes";
import PanelDeChat from "./_components/PanelDeChat";

/**
 * Armazon de la app: el menu lateral y el area de contenido.
 *
 * Vive aqui y no en layout.tsx porque el ancho del menu y el margen del contenido son el
 * mismo dato: si el menu esta en tira angosta, el contenido empieza en 4.5rem; si esta fijo
 * abierto, en 15rem. El valor inicial llega desde el servidor (galleta `navPinned`) para que
 * la pagina no aparezca con el menu en una medida y brinque a la otra al cargar el JavaScript.
 */
export default function AppShell({
  items,
  pinnedInicial,
  header,
  pendientes,
  mensajes,
  children,
}: {
  items: NavItem[];
  pinnedInicial: boolean;
  header: React.ReactNode;
  /** Cuantos pendientes le faltan a quien entro, para el numerito del menu. */
  pendientes: number;
  /** Cuantos mensajes de FondoChat no ha leido. */
  mensajes: number;
  children: React.ReactNode;
}) {
  const [pinned, setPinned] = useState(pinnedInicial);
  // El asistente vive aqui y no en el menu a proposito: cuando ofrece un boton para abrir una
  // pantalla, la navegacion no debe cerrarle la conversacion a quien estaba preguntando.
  const [asistenteAbierto, setAsistenteAbierto] = useState(false);
  // La libreta vive aqui por lo mismo que el asistente: si viviera en la pantalla, anotar algo
  // y cambiar de modulo cerraria lo que se estaba escribiendo. Y aqui no carga nada hasta que
  // se abre la primera vez.
  const [pendientesAbierto, setPendientesAbierto] = useState(false);
  // Y el chat igual. Cerrado no pregunta nada: el reloj que busca mensajes nuevos vive dentro
  // del panel y solo corre mientras esta abierto.
  const [chatAbierto, setChatAbierto] = useState(false);

  function cambiarPinned(valor: boolean) {
    setPinned(valor);
    document.cookie = `navPinned=${valor ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
  }

  return (
    <div className="min-h-screen bg-neutral-50">
      <Sidebar
        items={items}
        pinned={pinned}
        onPinnedChange={cambiarPinned}
        onAbrirAsistente={() => setAsistenteAbierto(true)}
        onAbrirPendientes={() => setPendientesAbierto(true)}
        onAbrirChat={() => setChatAbierto(true)}
        pendientes={pendientes}
        mensajes={mensajes}
      />
      <Asistente abierto={asistenteAbierto} onCerrar={() => setAsistenteAbierto(false)} />
      <PanelDePendientes
        abierto={pendientesAbierto}
        onCerrar={() => setPendientesAbierto(false)}
      />
      <PanelDeChat abierto={chatAbierto} onCerrar={() => setChatAbierto(false)} />
      <div
        className={`transition-[padding] duration-200 ease-out ${
          pinned ? "lg:pl-60" : "lg:pl-[4.5rem]"
        }`}
      >
        {header}
        <main className="mx-auto max-w-[1600px] px-6 py-8">{children}</main>
      </div>
    </div>
  );
}
