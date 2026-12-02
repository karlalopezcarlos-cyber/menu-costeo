"use client";

import { Fragment, useState } from "react";
import OrgUserForm from "./OrgUserForm";
import { toggleOrgUserActive, desconectarPersonaDeNegocio } from "./actions";
import { PANEL_DEFS } from "@/lib/permissions";
import type { Panel } from "@/generated/prisma/client";

export type OrgUserRow = {
  id: string;
  email: string;
  name: string | null;
  role: "OWNER" | "MANAGER" | "STAFF";
  isActive: boolean;
  allowedPanels: Panel[];
  sucursalIds: string[];
  sucursalNames: string[];
  /// Todos los negocios a los que entra esta persona, este incluido. Con mas de uno es alguien
  /// que se comparte entre socios, y entonces si tiene sentido ofrecer desconectarlo de aqui.
  negocioNames: string[];
};

const PANEL_LABELS = new Map(PANEL_DEFS.map((p) => [p.key, p.label]));

export default function OrgUsersManager({
  organizationId,
  users,
  sucursales,
}: {
  organizationId: string;
  users: OrgUserRow[];
  sucursales: { id: string; name: string }[];
}) {
  const [editingId, setEditingId] = useState<string | null>(null);

  // overflow-x-auto y no overflow-hidden: con hidden, lo que no cabia se recortaba sin dejar
  // forma de llegar a ello, y ahi se perdian los botones de la derecha.
  return (
    <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white shadow-sm">
      <table className="w-full min-w-[56rem] text-sm">
        <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
          <tr>
            <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Nombre</th>
            <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Correo</th>
            <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Rol</th>
            <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Sucursal</th>
            <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Paneles</th>
            <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">Negocios</th>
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
                <td className="px-4 py-3 text-neutral-500">{u.role === "OWNER" ? "Dueno" : u.role === "MANAGER" ? "Encargado" : "Staff"}</td>
                <td className="px-4 py-3 text-neutral-500">
                  {u.role === "OWNER" ? "Todas" : u.sucursalNames.length > 0 ? u.sucursalNames.join(", ") : "-"}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-neutral-500">
                  {u.role !== "STAFF" ? (
                    "Todos"
                  ) : u.allowedPanels.length === 0 ? (
                    <span className="text-amber-700">Ninguno: no ve nada</span>
                  ) : (
                    <span
                      title={u.allowedPanels.map((p) => PANEL_LABELS.get(p) ?? p).join(", ")}
                      className="cursor-help"
                    >
                      {u.allowedPanels.length === PANEL_DEFS.length
                        ? "Todos"
                        : `${u.allowedPanels.length} de ${PANEL_DEFS.length}`}
                    </span>
                  )}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-neutral-500">
                  {u.negocioNames.length === 1 ? (
                    "Solo este"
                  ) : (
                    <span title={u.negocioNames.join(", ")} className="cursor-help font-medium">
                      {u.negocioNames.length} negocios
                    </span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <span className={u.isActive ? "text-green-700" : "text-neutral-400"}>
                    {u.isActive ? "Activo" : "Inactivo"}
                  </span>
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="flex items-center justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => setEditingId(editingId === u.id ? null : u.id)}
                      className="text-neutral-400 hover:text-neutral-900"
                    >
                      {editingId === u.id ? "Cerrar" : "Editar"}
                    </button>
                    {u.negocioNames.length > 1 && (
                      <button
                        type="button"
                        onClick={() => desconectarPersonaDeNegocio(organizationId, u.id)}
                        className="text-neutral-400 hover:text-red-600"
                      >
                        Desconectar
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleOrgUserActive(organizationId, u.id, !u.isActive)}
                      className="text-neutral-400 hover:text-red-600"
                    >
                      {u.isActive ? "Desactivar" : "Activar"}
                    </button>
                  </div>
                </td>
              </tr>
              {editingId === u.id && (
                <tr className="border-t border-neutral-100 transition-colors hover:bg-neutral-50">
                  <td colSpan={8} className="px-4 py-3">
                    <OrgUserForm
                      organizationId={organizationId}
                      user={u}
                      sucursales={sucursales}
                      onDone={() => setEditingId(null)}
                    />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
