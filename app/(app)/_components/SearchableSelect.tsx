"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export type ComboOption = {
  id: string;
  label: string;
  /** Linea chica debajo del nombre: la categoria, el proveedor, lo que ayude a distinguir. */
  hint?: string;
};

export default function SearchableSelect({
  id,
  name,
  options,
  value,
  onChange,
  placeholder = "Buscar...",
}: {
  /**
   * Para que un <label htmlFor> siga apuntando a algo cuando este componente reemplaza a un
   * <select>. Cae en el campo que se ve y se teclea, no en el oculto que viaja: el oculto no
   * recibe foco y hacer clic en la etiqueta no haria nada.
   */
  id?: string;
  name: string;
  options: ComboOption[];
  value: string;
  onChange: (id: string) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  /** Cual esta resaltado para el teclado. Se reinicia con cada letra que se teclea. */
  const [resaltado, setResaltado] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const listaRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.id === value);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    // Se busca tambien en la pista: teclear el proveedor o la categoria tiene que servir.
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || (o.hint ?? "").toLowerCase().includes(q),
    );
  }, [options, query]);

  // Que el resaltado no se quede fuera de la lista cuando la busqueda la acorta.
  const indice = Math.min(resaltado, Math.max(filtered.length - 1, 0));

  function elegir(id: string) {
    onChange(id);
    setQuery("");
    setOpen(false);
    setResaltado(0);
  }

  /**
   * El teclado. Sin esto habia que soltar el raton para elegir: se tecleaban tres letras, se
   * veia la opcion en pantalla, y Enter no hacia nada porque el formulario bloquea Enter para
   * no enviarse a medias. Teclear y confirmar sin levantar las manos es lo normal en una
   * captura larga, que es justo lo que se hace en estas pantallas.
   */
  function enTecla(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      const paso = e.key === "ArrowDown" ? 1 : -1;
      const siguiente = (indice + paso + filtered.length) % Math.max(filtered.length, 1);
      setResaltado(siguiente);
      listaRef.current?.children[siguiente]?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (e.key === "Enter") {
      // Siempre se frena: con la lista abierta porque se esta eligiendo, y cerrada porque el
      // Enter de este campo no es el que debe mandar el formulario.
      e.preventDefault();
      const elegida = filtered[indice];
      if (open && elegida) elegir(elegida.id);
      return;
    }
    if (e.key === "Escape") {
      setOpen(false);
      setQuery("");
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <input type="hidden" name={name} value={value} />
      <input
        id={id}
        type="text"
        value={open ? query : (selected?.label ?? "")}
        onChange={(e) => {
          setQuery(e.target.value);
          setResaltado(0);
          setOpen(true);
        }}
        onFocus={() => {
          setQuery("");
          setResaltado(0);
          setOpen(true);
        }}
        onKeyDown={enTecla}
        placeholder={placeholder}
        autoComplete="off"
        // El campo vive en una columna angosta, asi que un nombre largo se corta aunque la
        // lista ya no lo corte. El title lo deja leer completo con pasar el raton encima.
        title={selected?.label}
        className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
      />
      {open && (
        /* La lista NO hereda el ancho del campo: crece hasta donde la obligue el nombre mas
           largo, con un tope para no taparle media pantalla a nadie. Antes era w-full y en las
           columnas angostas -mermas, requisiciones- los productos salian como "ACEITE DE
           CANOL...", que es justo donde se distinguen entre si. */
        <div
          ref={listaRef}
          className="absolute z-30 mt-1 max-h-60 w-max min-w-full max-w-[min(34rem,calc(100vw-2rem))] overflow-auto rounded-md border border-neutral-200 bg-white shadow-lg"
        >
          {filtered.length === 0 ? (
            <p className="px-3 py-2 text-sm text-neutral-400">Sin resultados</p>
          ) : (
            filtered.map((o, i) => (
              <button
                key={o.id}
                type="button"
                onClick={() => elegir(o.id)}
                onMouseEnter={() => setResaltado(i)}
                title={o.label}
                className={`block w-full whitespace-normal break-words px-3 py-2 text-left text-sm leading-snug ${
                  i === indice ? "bg-neutral-100" : ""
                } ${o.id === value ? "font-medium" : ""}`}
              >
                {o.label}
                {o.hint && <span className="block text-xs text-neutral-400">{o.hint}</span>}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
