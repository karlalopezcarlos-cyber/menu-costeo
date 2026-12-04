/**
 * Donde aterriza quien entro a un negocio en el que no tiene ninguna sucursal.
 *
 * Existe porque un `throw` aqui no sirve de nada: sin frontera de error, en produccion Next
 * esconde el mensaje y pinta un "Application error" pelon. Quien lo viera pensaria que el
 * sistema se rompio, cuando lo que pasa es algo normal y con solucion: esta conectado al
 * negocio pero nadie le ha dicho en que sucursal trabaja.
 *
 * Es tambien la salida del candado: antes, en lugar de llegar aqui, se caia en la sucursal del
 * negocio anterior y la pantalla mostraba los numeros de otro restaurante.
 */
export default function SinSucursalPage() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-6">
      <div className="max-w-md space-y-3 rounded-xl border border-neutral-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold text-neutral-900">
          No tienes ninguna sucursal en este negocio
        </h1>
        <p className="text-sm text-neutral-500">
          Tu usuario si tiene acceso a este restaurante, pero no se te ha asignado una sucursal,
          asi que no hay operacion que mostrarte.
        </p>
        <p className="text-sm text-neutral-500">
          Pidele al dueno de la cuenta que te asigne una en Configuracion &rarr; Usuarios, o
          cambia de negocio en el selector de arriba.
        </p>
      </div>
    </div>
  );
}
