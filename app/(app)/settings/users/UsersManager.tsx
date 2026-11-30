"use client";

import { Fragment, useRef, useState } from "react";
import UserForm, { type EditableUser } from "./UserForm";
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
  role: "OWNER" | "STAFF";
  isActive: boolean;
  allowedPanels: Panel[];
  permissions: UserPermission[];
  sucursalIds: string[];
  sucursalNames: string[];
};

const PANEL_LABELS = new Map(PANEL_DEFS.map((p) => [p.key, p.label]));

/** Columnas de la tabla, para el renglon que se abre abajo de una persona. */
const COLUMNAS = 8;

export default function UsersManager({
  users,
  sucursales,
}: {
  users: UserRow[];
  sucursales: { id: string; name: string }[];
}) {
  const [editing, setEditing] = useState<EditableUser | null>(null);
  const [cambiandoClave, setCambiandoClave] = useState<string | null>(null);
  const formulario = useRef<HTMLDivElement>(null);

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
      allowedPanels: u.allowedPanels,
      permissions: u.permissions,
      sucursalIds: u.sucursalIds,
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
          onCancelEdit={() => setEditing(null)}
        />
      </div>

      <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
            <tr>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Nombre</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Correo</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Usuario</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Rol</th>
              <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Sucursal</th>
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
                  <td className="px-4 py-3 text-neutral-500">{u.email}</td>
                  <td className="px-4 py-3 text-neutral-500">{u.username ?? "—"}</td>
                  <td className="px-4 py-3 text-neutral-500">{u.role === "OWNER" ? "Dueno" : "Staff"}</td>
                  <td className="px-4 py-3 text-neutral-500">
                    {u.role === "OWNER"
                      ? "Todas"
                      : u.sucursalNames.length > 0
                        ? u.sucursalNames.join(", ")
                        : "-"}
                  </td>
                  <td className="px-4 py-3 text-neutral-500">
                    {u.role === "OWNER"
                      ? "Todos"
                      : u.allowedPanels.length === 0
                        ? "Ninguno (solo Panel)"
                        : u.allowedPanels.map((p) => PANEL_LABELS.get(p) ?? p).join(", ")}
                  </td>
                  <td className="px-4 py-3">
                    <span className={u.isActive ? "text-green-700" : "text-neutral-400"}>
                      {u.isActive ? "Activo" : "Inactivo"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {u.role === "OWNER" ? (
                      <span className="text-xs text-neutral-300">Arriba, en Tu cuenta</span>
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
