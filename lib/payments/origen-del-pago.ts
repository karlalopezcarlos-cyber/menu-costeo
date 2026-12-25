/**
 * El valor que manda el selector de "Pagando con" cuando se escoge el saldo a favor del
 * proveedor en lugar de una cuenta.
 *
 * Vive aqui y no en las acciones porque un archivo `"use server"` solo puede exportar funciones,
 * y porque lo necesitan los dos lados: el selector del navegador para ofrecerlo y el servidor
 * para reconocerlo. No es un id de cuenta y jamas debe llegar a `cuentaParaPagar`.
 */
export const PAGAR_CON_ANTICIPO = "__anticipo";
