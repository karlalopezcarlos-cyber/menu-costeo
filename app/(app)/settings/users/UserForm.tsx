"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { createUser, updateUser } from "./actions";
import { PANEL_DEFS, PERMISSION_DEFS } from "@/lib/permissions";
import type { Panel, UserPermission } from "@/generated/prisma/client";

export type RolAsignable = "STAFF" | "MANAGER";

export type EditableUser = {
  id: string;
  email: string;
  username: string | null;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  role: RolAsignable;
  allowedPanels: Panel[];
  permissions: UserPermission[];
  sucursalIds: string[];
  /** Vacio quiere decir TODOS los almacenes de sus sucursales, no ninguno. */
  warehouseIds: string[];
};

const initialState: { error?: string } = {};

// El Panel de inicio entra en la lista como cualquier otro: ahi vive el Estado de
// Resultados, asi que poder quitarlo es justo lo que hacia falta.
const TOGGLEABLE_PANELS = PANEL_DEFS;

export default function UserForm({
  editing,
  sucursales,
  almacenes,
  yoEstoyRestringida,
  puedeNombrarEncargados,
  onCancelEdit,
}: {
  editing: EditableUser | null;
  sucursales: { id: string; name: string }[];
  /// Los almacenes que quien administra puede repartir. Con menos de dos no hay nada que
  /// separar y el bloque entero desaparece, igual que el selector de la captura.
  almacenes: { id: string; name: string }[];
  /// Si quien administra solo ve algunos almacenes. Entonces dejarlo en blanco deja de valer:
  /// en blanco quiere decir "todos", y nadie reparte mas de lo que tiene.
  yoEstoyRestringida: boolean;
  /// Solo la duena nombra encargados. Para un encargado el selector ni aparece y el formulario
  /// manda STAFF fijo; el candado de verdad esta en la accion, esto solo evita ofrecerlo.
  puedeNombrarEncargados: boolean;
  onCancelEdit: () => void;
}) {
  const action = editing ? updateUser.bind(null, editing.id) : createUser;
  const [state, formAction, pending] = useActionState(action, initialState);
  const [allowedPanels, setAllowedPanels] = useState<Set<Panel>>(new Set(editing?.allowedPanels ?? []));
  const [permissions, setPermissions] = useState<Set<UserPermission>>(
    new Set(editing?.permissions ?? []),
  );
  const [selectedSucursales, setSelectedSucursales] = useState<Set<string>>(
    new Set(editing?.sucursalIds ?? []),
  );
  const [selectedAlmacenes, setSelectedAlmacenes] = useState<Set<string>>(
    new Set(editing?.warehouseIds ?? []),
  );
  const [rol, setRol] = useState<RolAsignable>(editing?.role ?? "STAFF");
  // Un encargado tiene todos los paneles por definicion: marcarselos uno por uno no significaria
  // nada, asi que esa parte del formulario desaparece en vez de quedarse ahi sin efecto.
  const esEncargado = rol === "MANAGER";
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending && !state?.error && editing) {
      onCancelEdit();
    }
    wasPending.current = pending;
  }, [pending, state, editing, onCancelEdit]);

  function togglePermission(permission: UserPermission) {
    setPermissions((prev) => {
      const next = new Set(prev);
      if (next.has(permission)) next.delete(permission);
      else next.add(permission);
      return next;
    });
  }

  function togglePanel(panel: Panel) {
    setAllowedPanels((prev) => {
      const next = new Set(prev);
      if (next.has(panel)) next.delete(panel);
      else next.add(panel);
      return next;
    });
  }

  function toggleAlmacen(warehouseId: string) {
    setSelectedAlmacenes((prev) => {
      const next = new Set(prev);
      if (next.has(warehouseId)) next.delete(warehouseId);
      else next.add(warehouseId);
      return next;
    });
  }

  function toggleSucursal(sucursalId: string) {
    setSelectedSucursales((prev) => {
      const next = new Set(prev);
      if (next.has(sucursalId)) next.delete(sucursalId);
      else next.add(sucursalId);
      return next;
    });
  }

  // Los usuarios creados antes solo tienen el nombre completo en un campo: se parte en dos para
  // prellenar, y quien edite lo acomoda si quedo chueco.
  const nombreDividido = (() => {
    const completo = (editing?.name ?? "").trim();
    if (!completo) return { firstName: "", lastName: "" };
    const partes = completo.split(/\s+/);
    if (partes.length === 1) return { firstName: partes[0], lastName: "" };
    return { firstName: partes[0], lastName: partes.slice(1).join(" ") };
  })();

  return (
    <form action={formAction} className="space-y-4 rounded-xl border border-neutral-200 bg-white shadow-sm p-4">
      <h2 className="text-sm font-semibold text-neutral-900">
        {editing ? `Editar usuario: ${editing.email}` : "Nuevo usuario"}
      </h2>
      <p className="-mt-2 text-xs text-neutral-500">
        El nombre y los apellidos son los que firman las bitacoras: con ellos se sabe quien
        capturo una venta o corrigio un conteo. No pongas apodos ni claves de acceso.
      </p>
      <p className="-mt-2 text-xs text-neutral-500">
        El <strong className="font-medium">usuario</strong> es para entrar sin teclear el correo,
        util en la tablet de la cocina. Puede entrar con cualquiera de los dos y la contrasena es
        la misma. Si lo dejas en blanco, entra solo con su correo.
      </p>
      {editing && (
        <p className="-mt-2 text-xs text-neutral-500">
          La contrasena no se edita aqui: cada renglon de la tabla tiene su boton{" "}
          <strong className="font-medium">Contrasena</strong>.
        </p>
      )}

      {/* El rol va siempre en el formulario, aunque no se pueda elegir: asi la accion recibe
          siempre el mismo campo y no tiene que adivinar que quiso decir un formulario sin el. */}
      {puedeNombrarEncargados ? (
        <div className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
          <p className="text-xs font-medium text-neutral-700">Que es esta persona</p>
          <label className="flex items-start gap-2 text-sm text-neutral-700">
            <input
              type="radio"
              name="role"
              value="STAFF"
              checked={rol === "STAFF"}
              onChange={() => setRol("STAFF")}
              className="mt-0.5 h-4 w-4 border-neutral-300"
            />
            <span>
              Personal
              <span className="block text-xs text-neutral-400">
                Ve solo los paneles que le marques, y solo de las sucursales que le asignes.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm text-neutral-700">
            <input
              type="radio"
              name="role"
              value="MANAGER"
              checked={rol === "MANAGER"}
              onChange={() => setRol("MANAGER")}
              className="mt-0.5 h-4 w-4 border-neutral-300"
            />
            <span>
              Encargado de sucursal
              <span className="block text-xs text-neutral-400">
                Entra a todos los paneles sin que le marques ninguno, pero solo con los datos de
                las sucursales que le asignes: las demas no las ve ni las puede elegir. Puede dar
                de alta personal de su propia sucursal. No toca datos fiscales, sucursales,
                tienda en linea, ni el nombre y el logo del negocio.
              </span>
            </span>
          </label>
        </div>
      ) : (
        <input type="hidden" name="role" value="STAFF" />
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="space-y-1">
          <label htmlFor="firstName" className="text-xs font-medium text-neutral-700">
            Nombre(s)
          </label>
          <input
            id="firstName"
            name="firstName"
            required
            placeholder="Gerardo"
            defaultValue={editing?.firstName ?? nombreDividido.firstName}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="lastName" className="text-xs font-medium text-neutral-700">
            Apellidos
          </label>
          <input
            id="lastName"
            name="lastName"
            required
            placeholder="Lopez Carlos"
            defaultValue={editing?.lastName ?? nombreDividido.lastName}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="email" className="text-xs font-medium text-neutral-700">
            Correo
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            defaultValue={editing?.email ?? ""}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="username" className="text-xs font-medium text-neutral-700">
            Usuario (opcional)
          </label>
          <input
            id="username"
            name="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="nombre.corto"
            defaultValue={editing?.username ?? ""}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
      </div>

      {!editing && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="password" className="text-xs font-medium text-neutral-700">
              Contrasena
            </label>
            <input
              id="password"
              name="password"
              type="password"
              required
              autoComplete="new-password"
              minLength={8}
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="passwordConfirm" className="text-xs font-medium text-neutral-700">
              Repitela
            </label>
            <input
              id="passwordConfirm"
              name="passwordConfirm"
              type="password"
              required
              autoComplete="new-password"
              minLength={8}
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
          <p className="col-span-2 self-end text-xs text-neutral-400">
            Minimo 8 caracteres. Se pide dos veces porque no la vas a teclear tu: si queda un
            dedazo, esa persona no puede entrar y no hay forma de leer la que quedo guardada.
          </p>
        </div>
      )}

      <div className="space-y-2">
        <p className="text-xs font-medium text-neutral-700">Sucursales a las que tiene acceso</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {sucursales.map((s) => (
            <label key={s.id} className="flex items-center gap-1.5 text-sm text-neutral-700">
              <input
                type="checkbox"
                name="sucursalIds"
                value={s.id}
                checked={selectedSucursales.has(s.id)}
                onChange={() => toggleSucursal(s.id)}
                className="h-4 w-4 rounded border-neutral-300"
              />
              {s.name}
            </label>
          ))}
        </div>
        <p className="text-xs text-neutral-400">
          Puede marcar mas de una; el usuario podra cambiar entre ellas con un selector.
        </p>
      </div>

      {almacenes.length >= 2 && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-neutral-700">Almacenes que puede ver</p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {almacenes.map((a) => (
              <label key={a.id} className="flex items-center gap-1.5 text-sm text-neutral-700">
                <input
                  type="checkbox"
                  name="warehouseIds"
                  value={a.id}
                  checked={selectedAlmacenes.has(a.id)}
                  onChange={() => toggleAlmacen(a.id)}
                  className="h-4 w-4 rounded border-neutral-300"
                />
                {a.name}
              </label>
            ))}
          </div>
          <p className="text-xs text-neutral-400">
            {yoEstoyRestringida ? (
              <>
                Marcale al menos uno. Tu solo ves algunos almacenes, y dejarlo en blanco le daria
                todos.
              </>
            ) : (
              <>
                <strong className="font-medium">Sin marcar ninguno ve todos</strong> los de sus
                sucursales, que es como funcionaba antes de que existieran los almacenes. Marcar
                es para limitar: a quien solo marques <i>Barra</i> captura y cuadra nada mas la
                barra, y la panaderia ni la ve.
              </>
            )}
          </p>
        </div>
      )}

      {esEncargado ? (
        <p className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-xs text-neutral-500">
          Un encargado entra a <strong className="font-medium text-neutral-700">todos</strong> los
          paneles, asi que no hay nada que marcarle aqui. Lo que lo limita son las sucursales de
          arriba: fuera de ellas no ve nada.
        </p>
      ) : (
        <>
      <div className="space-y-2">
        <p className="text-xs font-medium text-neutral-700">Paneles que puede ver</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {TOGGLEABLE_PANELS.map((panel) => (
            <label key={panel.key} className="flex items-center gap-1.5 text-sm text-neutral-700">
              <input
                type="checkbox"
                name="allowedPanels"
                value={panel.key}
                checked={allowedPanels.has(panel.key)}
                onChange={() => togglePanel(panel.key)}
                className="h-4 w-4 rounded border-neutral-300"
              />
              {panel.label}
            </label>
          ))}
        </div>
        <p className="text-xs text-neutral-400">
          Sin marcar ninguno, esa persona entra pero no ve nada. Ojo con{" "}
          <strong className="font-medium">Panel</strong>: ahi esta el Estado de Resultados, o sea
          las ventas y la utilidad del negocio. Si no lo marcas, entra directo a la primera
          pantalla que si tenga.
        </p>
      </div>

        </>
      )}

      {/* Fuera del bloque del encargado a proposito: un encargado hereda los paneles y los
          permisos normales, pero no los marcados `soloExplicito` (hoy, cerrar periodos). Esos
          hay que marcarselos, asi que la lista tiene que salirle tambien a el. */}
      <div className="space-y-2">
        <p className="text-xs font-medium text-neutral-700">Permisos adicionales</p>
        <div className="space-y-2">
          {PERMISSION_DEFS.filter((permission) => !esEncargado || permission.soloExplicito).map(
            (permission) => (
              <label
                key={permission.key}
                className="flex items-start gap-2 text-sm text-neutral-700"
              >
                <input
                  type="checkbox"
                  name="permissions"
                  value={permission.key}
                  checked={permissions.has(permission.key)}
                  onChange={() => togglePermission(permission.key)}
                  className="mt-0.5 h-4 w-4 rounded border-neutral-300"
                />
                <span>
                  {permission.label}
                  <span className="block text-xs text-neutral-400">{permission.hint}</span>
                </span>
              </label>
            ),
          )}
        </div>
        <p className="text-xs text-neutral-400">
          Sin marcar, el usuario no puede. Un panel decide si ve la pantalla; esto decide lo que
          puede hacer dentro de ella.
          {esEncargado
            ? " Un encargado hereda los demas permisos, pero este no: cerrar un periodo congela las cifras del negocio y se otorga a mano."
            : ""}
        </p>
      </div>

      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          {pending ? "Guardando..." : editing ? "Guardar cambios" : "Crear usuario"}
        </button>
        {editing && (
          <button type="button" onClick={onCancelEdit} className="text-sm text-neutral-500 hover:underline">
            Cancelar
          </button>
        )}
      </div>
    </form>
  );
}
