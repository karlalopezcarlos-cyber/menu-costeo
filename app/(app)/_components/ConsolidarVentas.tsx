"use client";

import { useEffect, useRef } from "react";
import { consolidarVentasDeAnalytics } from "../actions";

/**
 * Dispara la puesta al dia de las ventas al entrar a Fondo.
 *
 * No pinta nada y no estorba: sale disparado y a nadie le importa cuanto tarde. Corre una vez
 * por pestania y por dia --no por pantalla-- porque navegar dentro de la app no es volver a
 * entrar, y porque el portal del que se baja es de alguien mas.
 */
export default function ConsolidarVentas() {
  const yaLoIntente = useRef(false);

  useEffect(() => {
    if (yaLoIntente.current) return;
    yaLoIntente.current = true;

    const hoy = new Date().toLocaleDateString("en-CA");
    const marca = "fondo.ventas.consolidadas";
    try {
      if (sessionStorage.getItem(marca) === hoy) return;
      sessionStorage.setItem(marca, hoy);
    } catch {
      // Navegador sin sessionStorage: que corra, es preferible a no correr nunca.
    }
    void consolidarVentasDeAnalytics();
  }, []);

  return null;
}
