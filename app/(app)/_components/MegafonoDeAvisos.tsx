import Link from "next/link";

/**
 * El megafono del encabezado: cuantos avisos del tablero no ha visto esta persona.
 *
 * A diferencia de la campanita de alertas, este numero SI se calcula en el servidor junto con
 * la pantalla: son dos columnas indexadas y una cuenta, no los segundos que cuesta medir la
 * cobertura de cada articulo. Por eso no hay fetch, ni endpoint, ni estado.
 *
 * Y a diferencia de la campanita, este cuenta lo que no se ha VISTO de verdad, guardado en la
 * base: un aviso de la sucursal no puede darse por leido porque alguien abrio el tablero en
 * otra computadora.
 */
export default function MegafonoDeAvisos({ sinVer }: { sinVer: number }) {
  const titulo =
    sinVer === 0
      ? "Avisos de la sucursal"
      : `${sinVer} ${sinVer === 1 ? "aviso sin leer" : "avisos sin leer"}`;

  return (
    <Link
      href="/avisos"
      title={titulo}
      className="relative rounded-md p-2 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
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
        <path d="M3 11v2a1 1 0 0 0 1 1h2l4 4V6L6 10H4a1 1 0 0 0-1 1Z" />
        <path d="M14 8.5a4 4 0 0 1 0 7" />
        <path d="M17 5.5a8 8 0 0 1 0 13" />
      </svg>
      <span className="sr-only">{titulo}</span>
      {sinVer > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-600 px-1 text-[10px] font-semibold leading-none text-white">
          {sinVer > 9 ? "9+" : sinVer}
        </span>
      )}
    </Link>
  );
}
