import Link from "next/link";

/**
 * Las dos vistas de Inventario: los conteos que se levantan, y como se esta moviendo lo que hay.
 *
 * Son rutas de verdad y no una pestaña de cliente a proposito. Rotacion recorre todos los
 * movimientos del periodo y tarda un par de segundos; montarla junto a los conteos haria pagar
 * esa espera a quien nada mas entro a capturar un conteo.
 */
export default function InventoryTabs({ activa }: { activa: "conteos" | "rotacion" }) {
  const tabs = [
    { key: "conteos", label: "Conteos", href: "/inventory" },
    { key: "rotacion", label: "Rotacion y cobertura", href: "/inventory/rotacion" },
  ] as const;

  return (
    <nav className="flex gap-4 border-b border-neutral-200 text-sm">
      {tabs.map((tab) =>
        tab.key === activa ? (
          <span
            key={tab.key}
            className="border-b-2 border-neutral-900 pb-2 font-medium text-neutral-900"
          >
            {tab.label}
          </span>
        ) : (
          <Link
            key={tab.key}
            href={tab.href}
            className="pb-2 text-neutral-500 transition-colors hover:text-neutral-900"
          >
            {tab.label}
          </Link>
        ),
      )}
    </nav>
  );
}
