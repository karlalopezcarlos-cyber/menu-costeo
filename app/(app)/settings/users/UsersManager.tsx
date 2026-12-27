"use client";

import { Fragment, useRef, useState } from "react";
import UserForm, { type EditableUser, type RolAsignable } from "./UserForm";
import ContrasenaDeUsuarioForm from "./ContrasenaDeUsuarioForm";
import { toggleUserActive } from "./actions";
import { PANEL_DEFS } from "@/lib/permissions";
import type { Panel, UserPermission } from "@/generated/prisma/client";

export type UserRow = {
  id: string;
  email: string;
  username: string | null;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  role: "OWNER" | "MANAGER" | "STAFF";
  isActive: boolean;
  allowedPanels: Panel[];
  permissions: UserPermission[];
  sucursalIds: string[];
  sucursalNames: string[];
  /** Vacio quiere decir TODOS los almacenes de sus sucursales, no ninguno. */
  warehouseIds: string[];
  warehouseNames: string[];
};

const PANEL_LABELS = new Map(PANEL_DEFS.map((p) => [p.key, p.label]));

const TOTAL_PANELES = PANEL_DEFS.length;

/**
 * Los nombres de los paneles, para el tooltip.
 *
 * En la celda va el conteo y no la lista: con 22 paneles, escupirlos como texto estiraba la
 * columna hasta empujar los botones de la derecha fuera de la pantalla. El detalle que de verdad
 * se usa para decidir son las casillas del formulario de edicion, no este renglon.
 */
function nombresDePaneles(paneles: Panel[]): string {
  return paneles.map((p) => PANEL_LABELS.get(p) ?? p).join(", ");
}

const ROL_LABEL: Record<UserRow["role"], string> = {
  OWNER: "Dueno",
  MANAGER: "Encargado",
  STAFF: "Personal",
};

export default function UsersManager({
  users,
  sucursales,
  almacenes,
  yoEstoyRestringida,
  puedeNombrarEncargados,
  miId,
}: {
  users: UserRow[];
  sucursales: { id: string; name: string }[];
  /// Los almacenes repartibles. Con menos de dos, la columna y las casillas no aparecen: en un
  /// negocio que no separa almacenes serian una pregunta sin respuesta posible.
  almacenes: { id: string; name: string }[];
  /// Si quien esta mirando solo ve algunos almacenes (ver UserForm).
  yoEstoyRestringida: boolean;
  /// Cierto solo para la duena. Un encargado administra personal pero no nombra a otro encargado.
  puedeNombrarEncargados: boolean;
  /// Quien esta viendo la tabla, para no ofrecerle botones sobre su propio renglon.
  miId: string;
}) {
  const hayAlmacenes = almacenes.length >= 2;
  /** Columnas de la tabla, para el renglon que se abre abajo de una persona. */
  const COLUMNAS = hayAlmacenes ? 9 : 8;
  const [editing, setEditing] = useState<EditableUser | null>(null);
  const [cambiandoClave, setCambiandoClave] = useState<string | null>(null);
  const formulario = useRef<HTMLDivElement>(null);

  /**
   * Si se le ofrecen los botones de ese renglon.
   *
   * El candado de verdad vive en las acciones del servidor; esto solo evita ensenar un boton que
   * va a responder que no. A la duena no la administra nadie desde aqui, y un encargado solo
   * alcanza al personal: ni a otro encargado ni a si mismo, porque darse sucursales a uno mismo
   * seria ampliarse el alcance.
   */
  function puedeAdministrar(u: UserRow): boolean {
    if (u.role === "OWNER") return false;
    if (puedeNombrarEncargados) return true;
    return u.role === "STAFF" && u.id !== miId;
  }

  /**
   * El formulario de edicion esta arriba de la tabla, y con varias personas dadas de alta el
   * boton "Editar" queda fuera de la pantalla: sin el scroll, al picarlo parece que no paso nada.
   */
  function editar(u: UserRow) {
    setCambiandoClave(null);
    setEditing({
      id: u.id,
      email: u.email,
      username: u.username,
      name: u.name,
      firstName: u.firstName,
      lastName: u.lastName,
      role: (u.role === "MANAGER" ? "MANAGER" : "STAFF") as RolAsignable,
      allowedPanels: u.allowedPanels,
      permissions: u.permissions,
      sucursalIds: u.sucursalIds,
      warehouseIds: u.warehouseIds,
    });
    formulario.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="space-y-6">
      <div ref={formulario} className="scroll-mt-4">
        <UserForm
          key={editing?.id ?? "new"}
          editing={editing}
          sucursales={sucursales}
          almacenes={almacenes}
          yoEstoyRestringida={yoEstoyRestringida}
          puedeNombrarEncargados={puedeNombrarEncargados}
          onCancelEdit={() => setEditing(null)}
        />
      </div>

      {/* overflow-x-auto y no overflow-hidden: con hidden, lo que no cabia se recortaba y no
          habia forma de llegar a ello. Ahi se perdian los botones de la derecha. */}
      <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full min-w-[56rem] text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
            <tr>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Nombre</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Correo</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Usuario</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Rol</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Sucursal</th>
              {hayAlmacenes && (
                <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">
                  Almacenes
                </th>
              )}
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Paneles</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Estado</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]"></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <Fragment key={u.id}>
                <tr className="border-t border-neutral-100 transition-colors hover:bg-neutral-50">
                  <td className="px-4 py-3">{u.name ?? "-"}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-neutral-500">{u.email}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-neutral-500">{u.username ?? "—"}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-neutral-500">{ROL_LABEL[u.role]}</td>
                  <td className="px-4 py-3 text-neutral-500">
                    {u.role === "OWNER"
                      ? "Todas"
                      : u.sucursalNames.length > 0
                        ? u.sucursalNames.join(", ")
                        : "-"}
                  </td>
                  {hayAlmacenes && (
                    <td className="px-4 py-3 text-neutral-500">
                      {u.role === "OWNER" || u.warehouseNames.length === 0
                        ? "Todos"
                        : u.warehouseNames.join(", ")}
                    </td>
                  )}
                  <td className="whitespace-nowrap px-4 py-3 text-neutral-500">
                    {u.role !== "STAFF" ? (
                      "Todos"
                    ) : u.allowedPanels.length === 0 ? (
                      <span className="text-amber-700">Ninguno: no ve nada</span>
                    ) : (
                      <span title={nombresDePaneles(u.allowedPanels)} className="cursor-help">
                        {u.allowedPanels.length === TOTAL_PANELES
                          ? "Todos"
                          : `${u.allowedPanels.length} de ${TOTAL_PANELES}`}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className={u.isActive ? "text-green-700" : "text-neutral-400"}>
                      {u.isActive ? "Activo" : "Inactivo"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {u.id === miId ? (
                      <span className="text-xs text-neutral-300">Arriba, en Tu cuenta</span>
                    ) : !puedeAdministrar(u) ? (
                      <span className="text-xs text-neutral-300">Solo el dueno</span>
                    ) : (
                      <div className="flex items-center justify-end gap-3">
                        <button
                          type="button"
                          onClick={() => editar(u)}
                          className="text-neutral-400 hover:text-neutral-900"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => setCambiandoClave((abierto) => (abierto === u.id ? null : u.id))}
                          className={
                            cambiandoClave === u.id
                              ? "text-neutral-900"
                              : "text-neutral-400 hover:text-neutral-900"
                          }
                        >
                          Contrasena
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleUserActive(u.id, !u.isActive)}
                          className="text-neutral-400 hover:text-red-600"
                        >
                          {u.isActive ? "Desactivar" : "Activar"}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>

                {/*
                  El formulario de contrasena se abre en su propio renglon, pegado a la persona a
                  la que se le va a cambiar: el error que de verdad pasa no es teclearla mal, es
                  cambiarsela a quien no era, y asi el nombre esta a la vista al teclear.
                */}
                {cambiandoClave === u.id && (
                  <tr className="border-t border-neutral-100 bg-neutral-50/60">
                    <td colSpan={COLUMNAS} className="px-4 py-3">
                      <ContrasenaDeUsuarioForm
                        userId={u.id}
                        nombre={u.name ?? u.email}
                        onListo={() => setCambiandoClave(null)}
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
