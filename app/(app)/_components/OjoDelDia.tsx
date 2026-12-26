import Link from "next/link";

/**
 * El ojo de la barra de arriba: la entrada a "Lo de hoy".
 *
 * Antes era una campanita con un numero de "cuantas alertas no has visto", y eso la volvia una
 * notificacion: algo que existe para que lo apagues. Pero ver una alerta no la resuelve. El
 * dinero detenido sigue detenido despues de mirarlo, asi que apagar el numero era mentir.
 *
 * Ahora no lleva numero ni punto. Es una invitacion, no un aviso: estas cuando quieras y esta
 * lo que hay. De paso se fueron con la campanita un calculo de varios segundos que se disparaba
 * en cada cambio de sucursal solo para pintar ese numero, y la marca de "ya lo vi" que vivia en
 * el navegador y se perdia al cambiar de computadora.
 */
export default function OjoDelDia() {
  return (
    <Link
      href="/alertas"
      title="Lo de hoy"
      className="rounded-md p-2 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-5 w-5"
        aria-hidden="true"
      >
        <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
      <span className="sr-only">Lo de hoy</span>
    </Link>
  );
}
