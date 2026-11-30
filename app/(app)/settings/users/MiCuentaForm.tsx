"use client";

import { useActionState } from "react";
import { actualizarMiCuenta, cambiarMiContrasena } from "./actions";

const inicial: { error?: string; ok?: boolean } = {};

/**
 * La cuenta de la duena: sus datos y su contrasena.
 *
 * La tabla de abajo no deja editar al dueno a proposito —ahi se reparten paneles y permisos, y
 * el dueno los tiene todos—, asi que todo lo que si es suyo y si cambia (su apellido, su correo,
 * su usuario, su contrasena) se captura aqui, en formularios que no tocan a nadie mas.
 *
 * Son dos formularios y no uno porque cambiar la contrasena exige teclear la actual, y cambiar
 * el correo no: meterlos juntos obligaria a teclear la contrasena para corregir un apellido.
 */
export default function MiCuentaForm({
  email,
  username,
  firstName,
  lastName,
}: {
  email: string;
  username: string | null;
  firstName: string;
  lastName: string;
}) {
  const [datos, guardarDatos, guardandoDatos] = useActionState(actualizarMiCuenta, inicial);
  const [clave, guardarClave, guardandoClave] = useActionState(cambiarMiContrasena, inicial);

  return (
    <div className="space-y-4 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <div>
        <h2 className="text-sm font-semibold text-neutral-900">Tu cuenta</h2>
        <p className="mt-1 text-xs text-neutral-500">
          Tus propios datos. No apareces en la tabla de abajo porque ahi se reparten paneles y
          permisos, y tu los tienes todos.
        </p>
      </div>

      <form action={guardarDatos} className="space-y-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="miNombre" className="text-xs font-medium text-neutral-700">
              Nombre(s)
            </label>
            <input
              id="miNombre"
              name="firstName"
              required
              defaultValue={firstName}
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="misApellidos" className="text-xs font-medium text-neutral-700">
              Apellidos
            </label>
            <input
              id="misApellidos"
              name="lastName"
              required
              defaultValue={lastName}
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="miCorreo" className="text-xs font-medium text-neutral-700">
              Correo
            </label>
            <input
              id="miCorreo"
              name="email"
              type="email"
              required
              autoComplete="email"
              defaultValue={email}
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="miUsuario" className="text-xs font-medium text-neutral-700">
              Usuario (opcional)
            </label>
            <input
              id="miUsuario"
              name="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="username"
              placeholder="nombre.corto"
              defaultValue={username ?? ""}
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={guardandoDatos}
            className="rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50 disabled:opacity-50"
          >
            {guardandoDatos ? "Guardando..." : "Guardar mis datos"}
          </button>
          {datos.error && <p className="text-sm text-red-600">{datos.error}</p>}
          {datos.ok && !guardandoDatos && (
            <p className="text-sm text-emerald-700">Guardado.</p>
          )}
        </div>

        <p className="text-xs text-neutral-400">
          Con el usuario entras sin teclear el correo completo, con la misma contrasena. Letras
          sin acento, numeros, punto, guion y guion bajo. Sin arroba: eso es un correo. Dejalo en
          blanco para entrar solo con tu correo.
        </p>
      </form>

      <form action={guardarClave} className="space-y-3 border-t border-neutral-100 pt-4">
        <p className="text-xs font-semibold text-neutral-900">Cambiar tu contrasena</p>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="miClaveActual" className="text-xs font-medium text-neutral-700">
              Contrasena actual
            </label>
            <input
              id="miClaveActual"
              name="currentPassword"
              type="password"
              required
              autoComplete="current-password"
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="miClaveNueva" className="text-xs font-medium text-neutral-700">
              Nueva
            </label>
            <input
              id="miClaveNueva"
              name="password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="miClaveRepetida" className="text-xs font-medium text-neutral-700">
              Repitela
            </label>
            <input
              id="miClaveRepetida"
              name="passwordConfirm"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={guardandoClave}
            className="rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50 disabled:opacity-50"
          >
            {guardandoClave ? "Cambiando..." : "Cambiar contrasena"}
          </button>
          {clave.error && <p className="text-sm text-red-600">{clave.error}</p>}
          {clave.ok && !guardandoClave && (
            <p className="text-sm text-emerald-700">
              Cambiada. Tu sesion sigue abierta; la nueva se usa la proxima vez que entres.
            </p>
          )}
        </div>

        <p className="text-xs text-neutral-400">
          Minimo 8 caracteres. Se pide la actual porque esta es la llave de toda la cuenta: una
          sesion olvidada abierta en una tablet no deberia alcanzar para quedarse con ella.
        </p>
      </form>
    </div>
  );
}
