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
      organizationId: string | null;
      allowedPanels: Panel[];
      /// Permisos finos (lo que puede HACER dentro de una pantalla que ya ve).
      permissions: UserPermission[];
      /// Sucursales a las que este STAFF tiene acceso (puede cambiar entre ellas). Ignorado para
      /// OWNER/SUPERADMIN, que siempre ven todas las de su organizacion sin importar esta lista.
      sucursalIds: string[];
    };
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    userId: string;
    role: Role;
    organizationId: string | null;
    allowedPanels: Panel[];
    permissions: UserPermission[];
    sucursalIds: string[];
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

const CON_SUCURSALES = { sucursales: { select: { sucursalId: true } } } as const;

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
      include: CON_SUCURSALES,
    });
  }

  const exacto = await prisma.user.findUnique({
    where: { email: identificador },
    include: CON_SUCURSALES,
  });
  if (exacto) return exacto;

  return prisma.user.findFirst({
    where: { email: { equals: identificador, mode: "insensitive" } },
    include: CON_SUCURSALES,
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

        if (user.organizationId) {
          // Solo se mira isActive. Sin el select se traia la fila entera, logo en bytes incluido,
          // en cada intento de entrar.
          const org = await prisma.organization.findUnique({
            where: { id: user.organizationId },
            select: { isActive: true },
          });
          if (!org || !org.isActive) return null;
        }

        const passwordMatches = await bcrypt.compare(password, user.hashedPassword);
        if (!passwordMatches) return null;

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          organizationId: user.organizationId,
          allowedPanels: user.allowedPanels,
          permissions: user.permissions,
          sucursalIds: user.sucursales.map((s) => s.sucursalId),
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.userId = user.id as string;
        token.role = (user as { role: Role }).role;
        token.organizationId = (user as { organizationId: string | null }).organizationId;
        token.allowedPanels = (user as { allowedPanels: Panel[] }).allowedPanels;
        token.permissions = (user as { permissions: UserPermission[] }).permissions;
        token.sucursalIds = (user as { sucursalIds: string[] }).sucursalIds;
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
          organizationId: true,
          allowedPanels: true,
          permissions: true,
          sucursales: { select: { sucursalId: true } },
        },
      });
      token.refrescado = Date.now();

      // Si la cuenta se borro o se desactivo, se queda sin accesos de inmediato en vez de seguir
      // andando con el token viejo hasta que caduque.
      if (!vigente || !vigente.isActive) {
        token.allowedPanels = [];
        token.permissions = [];
        token.sucursalIds = [];
        return token;
      }

      token.role = vigente.role;
      token.organizationId = vigente.organizationId;
      token.allowedPanels = vigente.allowedPanels;
      token.permissions = vigente.permissions;
      token.sucursalIds = vigente.sucursales.map((s) => s.sucursalId);
      return token;
    },
    async session({ session, token }) {
      session.user.id = token.userId;
      session.user.role = token.role;
      session.user.organizationId = token.organizationId;
      session.user.allowedPanels = token.allowedPanels ?? [];
      session.user.permissions = token.permissions ?? [];
      session.user.sucursalIds = token.sucursalIds ?? [];
      return session;
    },
  },
});
