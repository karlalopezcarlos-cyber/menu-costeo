"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import Sidebar, { type NavItem } from "./Sidebar";
import Asistente from "./_components/Asistente";
import AvisoDeMensaje, { sonarBlip } from "./_components/AvisoDeMensaje";
import PanelDePendientes from "./_components/PanelDePendientes";
import PanelDeChat from "./_components/PanelDeChat";
import { hayAlgoNuevo } from "./fondochat/actions";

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
  hayChat,
  fijados,
  children,
}: {
  items: NavItem[];
  pinnedInicial: boolean;
  header: React.ReactNode;
  /** Cuantos pendientes le faltan a quien entro, para el numerito del menu. */
  pendientes: number;
  /** Cuantos mensajes de FondoChat no ha leido. */
  mensajes: number;
  /**
   * Si esta persona tiene sucursal en este negocio, que es lo que hace falta para que haya
   * chat. Sin esto el reloj preguntaria tambien en /sin-sucursal, y ahi la accion termina en
   * un redirect a la misma pantalla: un rebote cada quince segundos, para siempre.
   */
  hayChat: boolean;
  /** Las secciones que esta persona fijo arriba del menu, en su orden. */
  fijados: string[];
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
  // Y el chat igual: el panel no carga nada hasta que se abre.
  const [chatAbierto, setChatAbierto] = useState(false);
  // Pero el NUMERITO si pregunta con el chat cerrado, cada quince segundos. Antes no, y por eso
  // un mensaje no llegaba nunca: el numero se calculaba una sola vez al pintar la pagina, asi
  // que quien se quedaba media hora en Ventas no se enteraba de nada hasta cambiar de pantalla.
  const [sinLeer, setSinLeer] = useState(mensajes);
  const [aviso, setAviso] = useState<{ autor: string; texto: string; conversacionId: string } | null>(
    null,
  );
  // En cual conversacion debe entrar el panel cuando se abre desde el aviso.
  const [abrirEn, setAbrirEn] = useState<string | null>(null);
  // De cual mensaje ya avisamos, para no volver a saltar con el mismo cada quince segundos. La
  // primera consulta solo lo apunta: lo que ya estaba sin leer al entrar no es una novedad.
  const yaAvisado = useRef<string | null>(null);

  // En una ref y no en la lista de dependencias: cambiar de pantalla no tiene por que reiniciar
  // el reloj ni volver a preguntar.
  const ruta = usePathname();
  const enLaPantallaDelChat = useRef(false);
  useEffect(() => {
    enLaPantallaDelChat.current = ruta?.startsWith("/fondochat") ?? false;
  }, [ruta]);

  const preguntar = useCallback(async () => {
    try {
      const r = await hayAlgoNuevo();
      if (!r.aviso) return;
      setSinLeer(r.aviso.sinLeer);
      const u = r.aviso.ultimo;
      if (!u) return;
      // Un aviso por mensaje y no uno cada quince segundos: apuntamos cual fue el ultimo del
      // que ya avisamos. La ref sobrevive al cambio de pantalla, porque el armazon no se
      // vuelve a montar al navegar; solo se olvida al recargar la pagina de verdad, y
      // entonces el aviso vuelve a salir, que es justo lo que se quiere al entrar.
      const clave = `${u.conversacionId}:${new Date(u.cuando).getTime()}`;
      if (yaAvisado.current === clave) return;
      yaAvisado.current = clave;
      // En la pantalla completa de FondoChat el mensaje ya se esta viendo llegar: un aviso
      // encima de la conversacion que estas leyendo solo estorba. El numerito si se actualiza.
      if (enLaPantallaDelChat.current) return;
      setAviso({ autor: u.autor, texto: u.texto, conversacionId: u.conversacionId });
      sonarBlip();
    } catch {
      // Un tropiezo de red no tiene por que sacar nada en pantalla: al siguiente vuelve.
    }
  }, []);

  // Mientras el chat esta abierto NO pregunta de aqui: el panel ya tiene su propio reloj y nos
  // dice el numero. Si preguntaran los dos, marcar una conversacion como leida bajaria el
  // numerito y la consulta que ya venia en camino lo volveria a subir.
  useEffect(() => {
    if (chatAbierto || !hayChat) return;
    // La primera al segundo, no en el acto: entrar con mensajes sin leer tiene que sacar el
    // aviso, porque el numerito solo es un puntito en un icono del menu encogido y se pasa
    // facil. Un segundo de espera para que la pantalla termine de pintar primero.
    const primera = setTimeout(() => void preguntar(), 1000);
    const reloj = setInterval(() => void preguntar(), 15000);
    return () => {
      clearTimeout(primera);
      clearInterval(reloj);
    };
  }, [chatAbierto, hayChat, preguntar]);

  // El numero tambien en el titulo de la pestania, que es como se ve desde otra pestania.
  // El observador esta porque cada navegacion de Next reescribe el titulo: sin el, el "(2)"
  // sobrevive justo hasta que cambias de pantalla.
  useEffect(() => {
    const etiqueta = document.querySelector("title");
    if (!etiqueta) return;
    const poner = () => {
      const base = document.title.replace(/^\(\d+\)\s*/, "");
      const quiero = sinLeer > 0 ? `(${sinLeer > 9 ? "9+" : sinLeer}) ${base}` : base;
      if (document.title !== quiero) document.title = quiero;
    };
    poner();
    const observador = new MutationObserver(poner);
    observador.observe(etiqueta, { childList: true });
    return () => observador.disconnect();
  }, [sinLeer]);

  function abrirElChat(conversacionId: string | null) {
    setAviso(null);
    setAbrirEn(conversacionId);
    setChatAbierto(true);
  }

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
        onAbrirChat={() => abrirElChat(null)}
        pendientes={pendientes}
        mensajes={sinLeer}
        fijados={fijados}
      />
      <Asistente abierto={asistenteAbierto} onCerrar={() => setAsistenteAbierto(false)} />
      <PanelDePendientes
        abierto={pendientesAbierto}
        onCerrar={() => setPendientesAbierto(false)}
      />
      <PanelDeChat
        abierto={chatAbierto}
        abrirEn={abrirEn}
        onCerrar={() => {
          setChatAbierto(false);
          setAbrirEn(null);
        }}
        onSinLeer={setSinLeer}
      />
      {aviso && !chatAbierto && (
        <AvisoDeMensaje
          autor={aviso.autor}
          texto={aviso.texto}
          onAbrir={() => abrirElChat(aviso.conversacionId)}
          onCerrar={() => setAviso(null)}
        />
      )}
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
