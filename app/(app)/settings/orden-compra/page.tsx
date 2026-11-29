import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireSucursalContext } from "@/lib/tenant";
import SettingsNav from "../SettingsNav";
import DatosDeOrdenForm, { type DatosDeOrden } from "./DatosDeOrdenForm";

export default async function OrdenCompraSettingsPage() {
  const user = await requireSucursalContext();

  const sucursal = await prisma.sucursal.findUnique({
    where: { id: user.sucursalId },
    select: {
      name: true,
      razonSocial: true,
      rfc: true,
      businessAddress: true,
      orderPhone: true,
      fiscalAddress: true,
      deliveryAddress: true,
      defaultDeliverToName: true,
      defaultDeliveryWindow: true,
      defaultShippingMethod: true,
    },
  });
  if (!sucursal) return null;

  const valores: DatosDeOrden = {
    orderPhone: sucursal.orderPhone ?? "",
    deliveryAddress: sucursal.deliveryAddress ?? "",
    defaultDeliverToName: sucursal.defaultDeliverToName ?? "",
    defaultDeliveryWindow: sucursal.defaultDeliveryWindow ?? "",
    defaultShippingMethod: sucursal.defaultShippingMethod ?? "",
  };

  const faltan = [
    !sucursal.razonSocial && "la razon social",
    !sucursal.rfc && "el RFC",
    !sucursal.fiscalAddress && "el domicilio fiscal (el bloque FACTURAR A)",
    !sucursal.businessAddress && "el domicilio del negocio",
  ].filter((x): x is string => typeof x === "string");

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Configuracion</h1>
        <SettingsNav active="/settings/orden-compra" />
        <p className="mt-3 text-sm text-neutral-500">
          Lo que se imprime en la orden de compra de <strong>{sucursal.name}</strong>. Cada sucursal
          tiene los suyos: esto no cambia los de las demas.
        </p>
      </div>

      {faltan.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">La orden va a salir incompleta.</p>
          <p className="mt-1 text-amber-800">
            Falta {faltan.join(", ")}. La razon social, el RFC y el domicilio fiscal se capturan
            en{" "}
            <Link href="/settings/fiscal" className="underline">
              Datos fiscales
            </Link>
            , y el domicilio del negocio en{" "}
            <Link href="/settings/store" className="underline">
              Tienda en linea
            </Link>
            .
          </p>
        </div>
      )}

      {user.role !== "OWNER" ? (
        <p className="text-sm text-neutral-500">
          Solo el dueno de la cuenta puede cambiar estos datos.
        </p>
      ) : (
        <DatosDeOrdenForm sucursalName={sucursal.name} valores={valores} />
      )}
    </div>
  );
}
