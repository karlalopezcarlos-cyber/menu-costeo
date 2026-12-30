import { cookies } from "next/headers";
import { requireOrgSession, COOKIE_SUCURSAL_ACTIVA } from "@/lib/tenant";
import { signOut } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { PANEL_DEFS, hasPanelAccess, veTodasLasSucursales } from "@/lib/permissions";
import { avisosSinVer } from "@/lib/avisos/tablero";
import { pendientesSinHacer } from "@/lib/pendientes/lista";
import { mensajesSinLeer } from "@/lib/chat/conversaciones";
import { leerFijados } from "@/lib/menu/fijados";
import AppShell from "./AppShell";
import SucursalSwitcher from "./_components/SucursalSwitcher";
import OrganizacionSwitcher from "./_components/OrganizacionSwitcher";
import OjoDelDia from "./_components/OjoDelDia";
import MegafonoDeAvisos from "./_components/MegafonoDeAvisos";
import ConsolidarVentas from "./_components/ConsolidarVentas";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireOrgSession();

  // El selector de negocio solo se pinta para quien puede trabajar en mas de uno: los socios que
  // son duenos de unos restaurantes y empleados en los de los otros. Para todos los demas no
  // existe y la barra se ve igual que siempre.
  //
  // Se usa negociosDisponibles y no organizationIds, que es mas largo: estar conectada a un
  // negocio no basta, hace falta tener donde trabajar ahi. Ofrecerle a un encargado un
  // restaurante donde no tiene ninguna sucursal asignada es ensenarle una puerta que no abre.
  let organizacionSwitcher: React.ReactNode = null;
  if (user.negociosDisponibles.length > 1) {
    const organizaciones = await prisma.organization.findMany({
      where: { id: { in: user.negociosDisponibles } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    });
    organizacionSwitcher = (
      <OrganizacionSwitcher organizaciones={organizaciones} activeId={user.organizationId} />
    );
  }

  // Avisos va en el menu de TODOS y no sale de PANEL_DEFS: el tablero de la sucursal lo lee
  // cualquiera que entre a ella. Lo que lleva permiso es escribir en el, y eso se revisa
  // dentro de la pantalla. Un tablero que no todos pueden abrir no sirve de tablero.
  //
  // Bonificaciones tampoco tiene panel propio: cuelga del de Compras (ver SECCIONES_PRESTADAS) y
  // por eso se inserta a mano, pegada a Compras en el menu. Quien no puede ver Compras no la ve.
  const navItems = [
    { href: "/avisos", label: "Avisos" },
    ...PANEL_DEFS.filter((p) => hasPanelAccess(user.role, user.allowedPanels, p.key)).flatMap((p) =>
      p.key === "PURCHASES"
        ? [
            { href: p.href, label: p.label },
            { href: "/bonificaciones", label: "Bonificaciones" },
            { href: "/notas-de-credito", label: "Notas de credito" },
          ]
        : [{ href: p.href, label: p.label }],
    ),
  ];

  // El selector de sucursal aparece si hay mas de una opcion para elegir: para OWNER/SUPERADMIN
  // son todas las de la organizacion; para STAFF, solo las que tiene asignadas (user.sucursalIds).
  let sucursalSwitcher: React.ReactNode = null;
  const isOwnerLike = veTodasLasSucursales(user.role);
  const sucursales = await prisma.sucursal.findMany({
    // organizationId va en las DOS ramas: las sucursales asignadas a alguien pueden ser de
    // varios negocios desde que una persona puede pertenecer a varios, y ofrecerle en el menu
    // la sucursal de otro restaurante es ensenarle una puerta que no es suya.
    where: isOwnerLike
      ? { organizationId: user.organizationId, isActive: true }
      : { id: { in: user.sucursalIds }, organizationId: user.organizationId, isActive: true },
    orderBy: [{ isCentral: "desc" }, { name: "asc" }],
    select: { id: true, name: true },
  });
  // Cual es la sucursal activa, resuelta una sola vez: la de la galleta si todavia es suya, y
  // si no la primera de su lista. Mismo criterio que usa requireSucursalContext del lado del
  // servidor; aqui hace falta tambien para la campanita, que vuelve a contar cuando cambia.
  const cookieStore = await cookies();
  const enLaGalleta = cookieStore.get(COOKIE_SUCURSAL_ACTIVA)?.value;
  const sucursalActivaId = sucursales.some((s) => s.id === enLaGalleta)
    ? enLaGalleta!
    : (sucursales[0]?.id ?? "");
  if (sucursales.length > 1) {
    sucursalSwitcher = <SucursalSwitcher sucursales={sucursales} activeId={sucursalActivaId} />;
  }

  // El menu arranca en tira angosta de iconos; solo se queda abierto si quien entra lo fijo.
  const navPinned = cookieStore.get("navPinned")?.value === "1";

  // Una cuenta sobre dos columnas indexadas: se puede pedir aqui sin que se note, al reves que
  // el numero de la campanita de alertas, que tarda segundos y por eso llega desde el
  // navegador despues de pintar.
  const [avisosNuevos, pendientesPorHacer, mensajesNuevos, fijados] = await Promise.all([
    sucursalActivaId ? avisosSinVer(sucursalActivaId, user.id) : Promise.resolve(0),
    pendientesSinHacer(user.id),
    sucursalActivaId
      ? mensajesSinLeer({
          organizationId: user.organizationId,
          sucursalId: sucursalActivaId,
          userId: user.id,
        })
      : Promise.resolve(0),
    // Por llave primaria, al lado de las tres de arriba: no le suma nada perceptible a la
    // pantalla y evita meter la lista en la sesion, que solo se relee cada minuto y haria que
    // fijar un modulo tardara en verse.
    leerFijados(user.id),
  ]);

  const header = (
    <header className="sticky top-0 z-20 border-b border-neutral-200 bg-white/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-end gap-4 px-6">
        {/* Solo para quien puede ver Inventario: de ahi salen todas las alertas de hoy. */}
        {sucursalActivaId && <MegafonoDeAvisos sinVer={avisosNuevos} />}
        {hasPanelAccess(user.role, user.allowedPanels, "INVENTORY") && (
          <OjoDelDia />
        )}
        {organizacionSwitcher}
        {sucursalSwitcher}
        <div className="hidden h-5 w-px bg-neutral-200 sm:block" />
        <form
          className="flex items-center gap-3"
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/login" });
          }}
        >
          <span className="hidden text-sm text-neutral-500 sm:inline">{user.email}</span>
          <button
            type="submit"
            className="rounded-md border border-neutral-200 px-3 py-1.5 text-sm font-medium text-neutral-600 transition-colors hover:border-neutral-300 hover:bg-neutral-50 hover:text-neutral-900"
          >
            Salir
          </button>
        </form>
      </div>
    </header>
  );

  return (
    <AppShell
      items={navItems}
      pinnedInicial={navPinned}
      header={header}
      pendientes={pendientesPorHacer}
      mensajes={mensajesNuevos}
      hayChat={sucursalActivaId !== ""}
      fijados={fijados}
    >
      <ConsolidarVentas />
      {children}
    </AppShell>
  );
}
