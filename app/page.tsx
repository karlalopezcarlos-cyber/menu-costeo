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
  if (!session.user.organizationId) redirect("/login");

  const destino = panelDeInicio(session.user.role, session.user.allowedPanels ?? []);
  if (destino) redirect(destino);

  return (
    <main className="flex min-h-screen items-center justify-center bg-neutral-50 px-6">
      <div className="max-w-md space-y-3 rounded-xl border border-neutral-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold text-neutral-900">Tu usuario todavia no tiene accesos</h1>
        <p className="text-sm text-neutral-500">
          Ya entraste bien, pero no se te ha habilitado ninguna pantalla. Pidele al dueno de la
          cuenta que te marque los paneles que vas a usar en Configuracion &rarr; Usuarios.
        </p>
      </div>
    </main>
  );
}
