import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { panelDeInicio } from "@/lib/permissions";

/**
 * A donde cae quien acaba de entrar.
 *
 * Ya no es siempre /dashboard: desde que el Panel se puede quitar, a quien no lo tiene habria que
 * rebotarlo, y el Panel lo rebotaria de vuelta. Se le manda al primer panel que si tiene.
 *
 * Y si no tiene ninguno, esta es la unica pantalla que se lo puede decir: cualquier otra lo
 * rebotaria. Por eso aqui no se redirige, se explica.
 */
export default async function Home() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (session.user.role === "SUPERADMIN") redirect("/admin/organizations");
  // Sin ningun negocio tampoco se rebota a /login. Entrar funciona; lo que falta es que alguien
  // la conecte. Mandarla de vuelta al acceso se veria como que su contrasena no sirve.
  if (session.user.organizationIds.length === 0) {
    return (
      <Aviso titulo="Tu cuenta todavia no esta conectada a ningun negocio">
        Ya entraste bien, pero tu usuario no esta dado de alta en ningun restaurante, asi que no
        hay informacion que mostrarte. Pideselo a quien administra el sistema.
      </Aviso>
    );
  }

  const destino = panelDeInicio(session.user.role, session.user.allowedPanels ?? []);
  if (destino) redirect(destino);

  return (
    <Aviso titulo="Tu usuario todavia no tiene accesos">
      Ya entraste bien, pero no se te ha habilitado ninguna pantalla. Pidele al dueno de la cuenta
      que te marque los paneles que vas a usar en Configuracion &rarr; Usuarios.
    </Aviso>
  );
}

function Aviso({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-neutral-50 px-6">
      <div className="max-w-md space-y-3 rounded-xl border border-neutral-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold text-neutral-900">{titulo}</h1>
        <p className="text-sm text-neutral-500">{children}</p>
      </div>
    </main>
  );
}
