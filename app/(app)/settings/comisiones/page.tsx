import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import { puedeVerCuentas } from "@/lib/cuentas/acceso";
import { cargarCuentasConSaldo } from "@/lib/cuentas/cuentas";
import SettingsNav from "../SettingsNav";
import IvaRateInput from "../IvaRateInput";
import TipoDeGastoSelect from "./TipoDeGastoSelect";
import { setComisionDeTerminal, setTipoDeGastoDeComision } from "./actions";

export default async function ComisionesPage() {
  const user = await requireSucursalContext();
  // Esta pantalla decide cuanto dinero entra a una cuenta cada dia, asi que pide el panel de
  // Cuentas aunque viva en Configuracion.
  if (!puedeVerCuentas(user)) redirect("/settings/cost-groups");

  const [cuentas, tiposDeGasto] = await Promise.all([
    cargarCuentasConSaldo(user.organizationId, user.sucursalId),
    prisma.expenseCategory.findMany({
      where: { organizationId: user.organizationId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true },
    }),
  ]);

  const opciones = tiposDeGasto.map((t) => ({ id: t.id, nombre: t.name }));

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Configuracion</h1>
        <SettingsNav active="/settings/comisiones" role={user.role} cuentas />
        <p className="mt-3 text-sm text-neutral-500">
          Lo que se queda la terminal de cada cobro con tarjeta. Con esto capturado, al mandar la
          venta del dia a las cuentas tecleas lo que <span className="font-medium text-neutral-700">se cobró</span>{" "}
          —el numero que dice el corte de la terminal— y Fondo saca la comision solo, se la resta
          a lo que entra a esa cuenta y la registra como gasto de ese dia.
        </p>
        <p className="mt-2 text-sm text-neutral-500">
          Va por cuenta y no una sola para el negocio porque es un dato de cada terminal: dos
          bancos cobran distinto, y una comision global se le aplicaria tambien al efectivo.
          Dejala en 0 en todo lo que no sea una terminal.
        </p>
      </div>

      {cuentas.length === 0 ? (
        <p className="rounded-xl border border-neutral-200 bg-white p-5 text-sm text-neutral-500">
          Esta sucursal todavia no tiene cuentas. Dalas de alta en{" "}
          <Link href="/accounts" className="text-brand-600 hover:underline">
            Cuentas
          </Link>{" "}
          y aqui aparecen solas.
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-neutral-500">
              <tr>
                <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">
                  Cuenta
                </th>
                <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em]">
                  Comision
                </th>
                <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.08em]">
                  Tipo de gasto
                </th>
              </tr>
            </thead>
            <tbody>
              {cuentas.map((cuenta) => (
                <tr key={cuenta.id} className="border-t border-neutral-100">
                  <td className="px-4 py-3">
                    <p className="font-medium text-neutral-900">{cuenta.nombre}</p>
                    <p className="text-xs text-neutral-500">
                      {cuenta.tipo === "EFECTIVO" ? "Efectivo" : "Banco"}
                      {cuenta.banco ? ` · ${cuenta.banco}` : ""}
                      {cuenta.ultimos4 ? ` · ****${cuenta.ultimos4}` : ""}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <IvaRateInput
                      id={cuenta.id}
                      initialValue={String(cuenta.comisionPct)}
                      action={setComisionDeTerminal}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <TipoDeGastoSelect
                      id={cuenta.id}
                      initialValue={cuenta.comisionCategoriaId}
                      tiposDeGasto={opciones}
                      falta={cuenta.comisionPct > 0 && !cuenta.comisionCategoriaId}
                      action={setTipoDeGastoDeComision}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="space-y-2 rounded-xl border border-neutral-200 bg-white p-5 shadow-sm">
        <p className="text-sm font-medium text-neutral-900">Como queda el dia</p>
        <p className="text-sm text-neutral-600">
          Con 2.4% en la terminal: si el dia se vendieron $15,637.01 y $14,501.00 fueron con
          tarjeta, tecleas esos $14,501.00. Fondo calcula $348.02 de comision, abona $14,152.98 a
          la cuenta de la terminal y registra los $348.02 como gasto del tipo que elijas arriba.
          El resto del dia, $1,136.01, se reparte como siempre.
        </p>
        <p className="text-xs text-neutral-500">
          El porcentaje se congela en el momento de depositar: cambiarlo hoy no toca ni un
          deposito de ayer. Si el banco te cambia la tasa, lo que ya se mando se queda como
          estaba.
        </p>
      </div>
    </div>
  );
}
