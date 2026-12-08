/**
 * La rueda que gira mientras algo esta en curso.
 *
 * Vive aparte porque el mismo dibujo se usa en el boton de enviar y en los selectores de
 * negocio y sucursal, y porque lo que resuelve es siempre lo mismo: entre que das clic y que
 * la pantalla cambia hay un hueco en el que no pasa nada visible, y un hueco asi se lee como
 * que el sistema se trabo. Quien lo cree vuelve a darle, y volver a darle casi nunca es gratis.
 */
export default function Girando({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
    </svg>
  );
}
