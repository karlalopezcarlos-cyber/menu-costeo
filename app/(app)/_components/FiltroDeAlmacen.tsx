import type { AlmacenParaCapturar } from "@/lib/almacenes/captura";

/**
 * De que almacen se estan mirando las existencias.
 *
 * Hermano de SelectorDeAlmacen pero para LEER, no para capturar, y por eso es otro componente y
 * no una bandera del mismo: aqui "Todos" es la respuesta por omision y es una respuesta valida
 * -la suma de los almacenes es el inventario de la sucursal-, mientras que al capturar dejarlo
 * en blanco no significa nada.
 *
 * Tampoco se pinta cuando la sucursal tiene menos de dos: un filtro que solo puede filtrar a lo
 * mismo que ya se ve es un control que estorba.
 */
export default function FiltroDeAlmacen({
  almacenes,
  valor,
  name = "almacen",
  etiqueta = "Almacen",
}: {
  almacenes: AlmacenParaCapturar[];
  /** El almacen pedido en la URL, o "" para todos. */
  valor: string;
  name?: string;
  etiqueta?: string;
}) {
  if (almacenes.length < 2) return null;

  return (
    <label className="flex flex-col gap-1 text-xs font-medium uppercase tracking-wide text-neutral-500">
      {etiqueta}
      <select
        name={name}
        defaultValue={valor}
        className="rounded-md border border-neutral-200 px-3 py-2 text-sm font-normal normal-case tracking-normal text-neutral-900"
      >
        <option value="">Todos</option>
        {almacenes.map((a) => (
          <option key={a.id} value={a.id}>
            {a.nombre}
            {a.esElPorOmision ? " (por omision)" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}
