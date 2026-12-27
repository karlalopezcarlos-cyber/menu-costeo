import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { esCorreo } from "@/lib/usuario-de-acceso";
import type { Panel, Role, UserPermission } from "@/generated/prisma/client";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      email: string;
      name?: string | null;
      role: Role;
      /// Negocios a los que esta persona entra, ya filtrados a los que estan activos. Cual de
      /// ellos esta en uso ahora NO se decide aqui: eso lo resuelve requireOrgSession leyendo la
      /// cookie y validandola contra esta lista.
      organizationIds: string[];
      allowedPanels: Panel[];
      /// Permisos finos (lo que puede HACER dentro de una pantalla que ya ve).
      permissions: UserPermission[];
      /// Sucursales a las que este STAFF tiene acceso (puede cambiar entre ellas). Ignorado para
      /// OWNER/SUPERADMIN, que siempre ven todas las de su organizacion sin importar esta lista.
      sucursalIds: string[];
      /// Almacenes marcados a esta persona. VACIO QUIERE DECIR TODOS, no ninguno: ver
      /// lib/almacenes/permiso.ts, que es el unico lugar donde se interpreta esta lista.
      warehouseIds: string[];
    };
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    userId: string;
    role: Role;
    organizationIds: string[];
    allowedPanels: Panel[];
    permissions: UserPermission[];
    sucursalIds: string[];
    warehouseIds: string[];
    /// Cuando se releyeron estos permisos de la base (ver el callback jwt).
    refrescado?: number;
  }
}

/**
 * Cada cuanto se vuelven a leer de la base los permisos de quien ya esta dentro.
 *
 * Sin esto, lo que manda es lo que se firmo el dia que esa persona entro, y el token dura
 * semanas: quitarle un panel no surtiria efecto hasta que cerrara sesion. Para un panel
 * cualquiera seria molesto; para el Panel de inicio, donde esta el Estado de Resultados, seria
 * que "ya no lo ve" en realidad significara "lo sigue viendo un mes".
 *
 * Un minuto es el trato: a lo mucho una consulta por minuto por persona, y a lo mucho un minuto
 * de retraso entre que le quitas un acceso y que de verdad lo pierde.
 */
const CADA_CUANTO_SE_RELEEN_PERMISOS = 60_000;

const CON_ACCESOS = {
  sucursales: { select: { sucursalId: true } },
  // Los almacenes marcados viajan en el token igual que las sucursales, y por la misma razon:
  // se consultan en cada pantalla que captura o filtra, y una consulta por pantalla para una
  // lista que casi siempre esta vacia no se paga sola.
  almacenes: { select: { warehouseId: true } },
  organizaciones: {
    select: { organizationId: true, organization: { select: { isActive: true } } },
    // Por antiguedad para que el orden no baile entre una sesion y otra: el primero de la lista
    // es el negocio por omision cuando no hay cookie, y conviene que siempre sea el mismo.
    orderBy: { createdAt: "asc" },
  },
} as const;

/**
 * Los negocios a los que esta persona puede entrar hoy.
 *
 * Se descartan los desactivados aqui y no mas adelante: si un negocio esta apagado no debe
 * aparecer en el selector ni poder elegirse con la cookie, y filtrarlo en un solo lugar evita
 * tener que acordarse de hacerlo en los otros.
 */
function negociosActivos(
  organizaciones: { organizationId: string; organization: { isActive: boolean } }[],
): string[] {
  return organizaciones.filter((o) => o.organization.isActive).map((o) => o.organizationId);
}

/**
 * Encuentra a quien esta entrando, por correo o por nombre de usuario.
 *
 * La arroba decide cual de los dos es: un usuario nunca la lleva (ver lib/usuario-de-acceso),
 * asi que no hay forma de que lo que alguien teclee apunte a dos cuentas distintas.
 *
 * Para el correo se busca primero exacto y solo despues ignorando mayusculas. Suena redundante
 * --hoy todos se guardan en minusculas-- pero si quedara alguno viejo con mayusculas, el
 * exacto lo sigue encontrando igual que antes y el segundo intento no le quita su cuenta a
 * nadie: lo unico que agrega es que ya no importe como traigas el teclado del telefono.
 */
async function buscarQuienEntra(identificador: string) {
  if (!identificador) return null;

  if (!esCorreo(identificador)) {
    return prisma.user.findUnique({
      where: { username: identificador.toLowerCase() },
      include: CON_ACCESOS,
    });
  }

  const exacto = await prisma.user.findUnique({
    where: { email: identificador },
    include: CON_ACCESOS,
  });
  if (exacto) return exacto;

  return prisma.user.findFirst({
    where: { email: { equals: identificador, mode: "insensitive" } },
    include: CON_ACCESOS,
  });
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers: [
    Credentials({
      credentials: {
        identifier: { label: "Correo o usuario", type: "text" },
        password: { label: "Contrasena", type: "password" },
      },
      async authorize(credentials) {
        const identifier = credentials?.identifier;
        const password = credentials?.password;
        if (typeof identifier !== "string" || typeof password !== "string") return null;

        const user = await buscarQuienEntra(identifier.trim());
        if (!user || !user.isActive) return null;

        // Quien pertenece a algun negocio pero a ninguno activo, no entra. Se pregunta por la
        // lista entera y no por uno solo porque ahora una persona puede estar en varios: basta
        // con que le quede uno prendido. El superadmin no pertenece a ninguno y pasa de largo.
        const organizationIds = negociosActivos(user.organizaciones);
        if (user.organizaciones.length > 0 && organizationIds.length === 0) return null;

        const passwordMatches = await bcrypt.compare(password, user.hashedPassword);
        if (!passwordMatches) return null;

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          organizationIds,
          allowedPanels: user.allowedPanels,
          permissions: user.permissions,
          sucursalIds: user.sucursales.map((s) => s.sucursalId),
          warehouseIds: user.almacenes.map((a) => a.warehouseId),
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.userId = user.id as string;
        token.role = (user as { role: Role }).role;
        token.organizationIds = (user as { organizationIds: string[] }).organizationIds;
        token.allowedPanels = (user as { allowedPanels: Panel[] }).allowedPanels;
        token.permissions = (user as { permissions: UserPermission[] }).permissions;
        token.sucursalIds = (user as { sucursalIds: string[] }).sucursalIds;
        token.warehouseIds = (user as { warehouseIds: string[] }).warehouseIds;
        token.refrescado = Date.now();
        return token;
      }

      // Ya estaba dentro: cada tanto se releen sus permisos, porque los del token son los del dia
      // que entro. Ver CADA_CUANTO_SE_RELEEN_PERMISOS.
      if (!token.userId) return token;
      if (Date.now() - (token.refrescado ?? 0) < CADA_CUANTO_SE_RELEEN_PERMISOS) return token;

      const vigente = await prisma.user.findUnique({
        where: { id: token.userId },
        select: {
          role: true,
          isActive: true,
          allowedPanels: true,
          permissions: true,
          ...CON_ACCESOS,
        },
      });
      token.refrescado = Date.now();

      // Si la cuenta se borro o se desactivo, se queda sin accesos de inmediato en vez de seguir
      // andando con el token viejo hasta que caduque. Los negocios se vacian igual que lo demas:
      // si quedaran puestos, requireOrgSession seguiria dandole uno por bueno.
      if (!vigente || !vigente.isActive) {
        token.organizationIds = [];
        token.allowedPanels = [];
        token.permissions = [];
        token.sucursalIds = [];
        // Este NO se vacia, y es la unica excepcion de la lista: vacio quiere decir TODOS los
        // almacenes. Dejarlo en cero aqui seria ampliarle el alcance a una cuenta apagada. Lo
        // que de verdad la deja fuera son los negocios vacios de arriba.
        return token;
      }

      token.role = vigente.role;
      token.organizationIds = negociosActivos(vigente.organizaciones);
      token.allowedPanels = vigente.allowedPanels;
      token.permissions = vigente.permissions;
      token.sucursalIds = vigente.sucursales.map((s) => s.sucursalId);
      token.warehouseIds = vigente.almacenes.map((a) => a.warehouseId);
      return token;
    },
    async session({ session, token }) {
      session.user.id = token.userId;
      session.user.role = token.role;
      session.user.organizationIds = token.organizationIds ?? [];
      session.user.allowedPanels = token.allowedPanels ?? [];
      session.user.permissions = token.permissions ?? [];
      session.user.sucursalIds = token.sucursalIds ?? [];
      session.user.warehouseIds = token.warehouseIds ?? [];
      return session;
    },
  },
});
