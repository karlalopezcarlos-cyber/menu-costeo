import PantallaDeChat from "./PantallaDeChat";

/**
 * FondoChat de cuerpo entero.
 *
 * El panel del menu sirve para contestar sin soltar lo que estabas haciendo; esta pantalla es
 * para cuando te sientas a ponerte al dia. Son la misma conversacion y la misma base: lo unico
 * que cambia es cuanto espacio ocupa.
 *
 * No lleva permiso de panel, igual que el tablero de avisos: un chat que no todos pueden abrir
 * no sirve de chat. Lo que si esta cerrado es con quien se puede hablar, y eso no se decide
 * aqui sino en lib/chat/conversaciones.ts: gente de la misma sucursal y nadie mas.
 */

export const dynamic = "force-dynamic";

export default function FondoChatPage() {
  return (
    <div className="mx-auto w-full max-w-5xl">
      <h1 className="text-2xl font-semibold text-neutral-900">FondoChat</h1>
      <p className="mt-1 text-sm text-neutral-500">
        Con la gente de esta sucursal. Los mensajes se borran solos a los 90 dias.
      </p>
      <div className="mt-4">
        <PantallaDeChat />
      </div>
    </div>
  );
}
