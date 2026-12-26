import type { AlmacenParaCapturar } from "@/lib/almacenes/captura";

/**
 * De que almacen es lo que se esta capturando.
 *
 * No pinta nada cuando la sucursal tiene menos de dos almacenes, y es a proposito: una lista de
 * un solo elemento no es una eleccion, es un campo mas que estorba en una pantalla que se usa
 * todos los dias. El almacen se estampa igual del lado del servidor (ver almacenAlGuardar), asi
 * que esconderlo no deja el dato en blanco.
 *
 * Sin hooks para que sirva igual dentro de un formulario de cliente y en uno de servidor.
 */
export default function SelectorDeAlmacen({
  almacenes,
  valor,
  onChange,
  name = "warehouseId",
  id,
  etiqueta = "Almacen",
  disabled,
  opcional = false,
  textoVacio = "Sin almacen",
  className = "",
}: {
  almacenes: AlmacenParaCapturar[];
  /** Controlado (formularios con estado propio) o sin valor (el navegador manda el del select). */
  valor?: string;
  onChange?: (warehouseId: string) => void;
  name?: string;
  id?: string;
  etiqueta?: string | null;
  disabled?: boolean;
  /** Permite dejarlo en blanco. Lo usa la receta del PLU: no tener almacen es una respuesta. */
  opcional?: boolean;
  textoVacio?: string;
  className?: string;
}) {
  if (almacenes.length < 2) return null;

  const porOmision = almacenes.find((a) => a.esElPorOmision) ?? almacenes[0];
  const campoId = id ?? name;
  const inicial = opcional ? (valor ?? "") : (valor ?? porOmision.id);

  return (
    <div className={`space-y-1 ${className}`}>
      {etiqueta !== null && (
        <label htmlFor={campoId} className="text-sm font-medium text-neutral-700">
          {etiqueta}
        </label>
      )}
      <select
        id={campoId}
        name={name}
        required={!opcional}
        disabled={disabled}
        {...(onChange
          ? { value: inicial, onChange: (e) => onChange(e.target.value) }
          : { defaultValue: inicial })}
        className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm disabled:bg-neutral-50"
      >
        {opcional && <option value="">{textoVacio}</option>}
        {almacenes.map((a) => (
          <option key={a.id} value={a.id}>
            {a.nombre}
          </option>
        ))}
      </select>
    </div>
  );
}
