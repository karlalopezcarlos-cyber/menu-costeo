"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import Decimal from "decimal.js";
import { prisma } from "@/lib/prisma";
import { requireCuentas } from "@/lib/cuentas/acceso";
import { anotarEnCuenta } from "@/lib/cuentas/bitacora";
import { cuentasVisibles, etiquetaDeCuenta, saldoDeCuentaAlDia } from "@/lib/cuentas/cuentas";
import { fechaDeDia } from "@/lib/cuentas/deposito";
import { formatMoney } from "@/lib/format";
import type { AccountKind, MovementDirection } from "@/generated/prisma/client";

export type CuentaState = { error?: string; ok?: string };

const TIPOS: AccountKind[] = ["EFECTIVO", "BANCO"];

function montoDe(formData: FormData, campo: string): Decimal {
  const crudo = String(formData.get(campo) ?? "").trim();
  if (!crudo) return new Decimal(0);
  try {
    const n = new Decimal(crudo);
    return n.isFinite() ? n : new Decimal(0);
  } catch {
    return new Decimal(0);
  }
}

// ---------------------------------------------------------------------------------------
// Alta y baja de cuentas
// ---------------------------------------------------------------------------------------

export async function crearCuenta(
  _prev: CuentaState | undefined,
  formData: FormData,
): Promise<CuentaState> {
  try {
    const user = await requireCuentas();

    const name = String(formData.get("name") ?? "").trim();
    const kind = String(formData.get("kind") ?? "") as AccountKind;
    const bank = String(formData.get("bank") ?? "").trim() || null;
    const last4Crudo = String(formData.get("last4") ?? "").replace(/\D/g, "");
    const alcance = String(formData.get("alcance") ?? "sucursal");
    const openingDateRaw = String(formData.get("openingDate") ?? "").trim();
    const openingBalance = montoDe(formData, "openingBalance");

    if (!name) return { error: "Ponle nombre a la cuenta." };
    if (!TIPOS.includes(kind)) return { error: "Elige si es efectivo o banco." };
    if (!openingDateRaw) return { error: "Captura desde que dia cuenta esta cuenta." };
    if (openingBalance.isNegative()) {
      return { error: "El saldo inicial no puede ser negativo. Si la cuenta esta sobregirada, dejala en cero y captura el sobregiro como un egreso." };
    }
    // Solo los ultimos cuatro digitos: con eso se reconoce la cuenta y no hay por que tener el
    // numero completo guardado aqui.
    if (last4Crudo && last4Crudo.length !== 4) {
      return { error: "Son los ultimos 4 digitos nada mas." };
    }

    // Una cuenta de la empresa la ven todas las sucursales; una de sucursal, nada mas la suya.
    const sucursalId = alcance === "empresa" ? null : user.sucursalId;

    const repetida = await prisma.account.findFirst({
      where: { organizationId: user.organizationId, sucursalId, name },
      select: { id: true },
    });
    if (repetida) return { error: `Ya existe una cuenta que se llama "${name}".` };

    const cuenta = await prisma.account.create({
      data: {
        organizationId: user.organizationId,
        sucursalId,
        name,
        kind,
        bank,
        last4: last4Crudo || null,
        openingBalance,
        openingDate: fechaDeDia(openingDateRaw),
        createdByUserId: user.id,
      },
      select: { id: true, name: true },
    });

    await anotarEnCuenta(prisma, {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      accountId: cuenta.id,
      type: "CUENTA_CREADA",
      message: `Creo la cuenta "${name}" (${kind === "EFECTIVO" ? "efectivo" : "banco"}, ${
        sucursalId ? "de esta sucursal" : "de la empresa"
      }) con saldo inicial de ${formatMoney(openingBalance.toNumber())}.`,
      createdByUserId: user.id,
    });

    revalidatePath("/accounts");
    return { ok: `Cuenta "${name}" creada.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo crear la cuenta." };
  }
}

export async function editarCuenta(
  _prev: CuentaState | undefined,
  formData: FormData,
): Promise<CuentaState> {
  try {
    const user = await requireCuentas();

    const id = String(formData.get("accountId") ?? "");
    const name = String(formData.get("name") ?? "").trim();
    const bank = String(formData.get("bank") ?? "").trim() || null;
    const last4Crudo = String(formData.get("last4") ?? "").replace(/\D/g, "");
    if (!name) return { error: "Ponle nombre a la cuenta." };
    if (last4Crudo && last4Crudo.length !== 4) return { error: "Son los ultimos 4 digitos nada mas." };

    const cuenta = await prisma.account.findFirst({
      where: { id, ...cuentasVisibles(user.organizationId, user.sucursalId) },
      select: { id: true, name: true, bank: true, last4: true, sucursalId: true },
    });
    if (!cuenta) return { error: "Esa cuenta no existe o no es de esta sucursal." };

    const repetida = await prisma.account.findFirst({
      where: { organizationId: user.organizationId, sucursalId: cuenta.sucursalId, name, id: { not: id } },
      select: { id: true },
    });
    if (repetida) return { error: `Ya existe otra cuenta que se llama "${name}".` };

    const cambios: string[] = [];
    if (cuenta.name !== name) cambios.push(`nombre: "${cuenta.name}" a "${name}"`);
    if ((cuenta.bank ?? "") !== (bank ?? "")) cambios.push(`banco: "${cuenta.bank ?? "sin banco"}" a "${bank ?? "sin banco"}"`);
    if ((cuenta.last4 ?? "") !== last4Crudo) cambios.push(`terminacion: "${cuenta.last4 ?? "sin terminacion"}" a "${last4Crudo || "sin terminacion"}"`);

    // El saldo inicial no se edita a proposito: moverlo cambiaria el saldo de hoy sin que
    // ningun movimiento lo explique. Si estaba mal, se corrige con un ajuste, que si deja
    // huella de quien y cuando.
    if (cambios.length === 0) return { ok: "No habia nada que cambiar." };

    await prisma.account.update({ where: { id }, data: { name, bank, last4: last4Crudo || null } });
    await anotarEnCuenta(prisma, {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      accountId: id,
      type: "CUENTA_EDITADA",
      message: `Edito la cuenta: ${cambios.join("; ")}.`,
      createdByUserId: user.id,
    });

    revalidatePath("/accounts");
    revalidatePath(`/accounts/${id}`);
    return { ok: "Cuenta actualizada." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo editar la cuenta." };
  }
}

/**
 * Archiva o reactiva una cuenta.
 *
 * Archivar no es borrar: la cuenta deja de aparecer para capturar, pero su historial y su
 * saldo siguen ahi. Una cuenta con movimientos no se puede borrar nunca, porque borrarla
 * dejaria huerfano todo el dinero que paso por ella.
 */
export async function archivarCuenta(formData: FormData): Promise<void> {
  const user = await requireCuentas();
  const id = String(formData.get("accountId") ?? "");
  const activar = String(formData.get("activar") ?? "") === "1";

  const cuenta = await prisma.account.findFirst({
    where: { id, ...cuentasVisibles(user.organizationId, user.sucursalId) },
    select: { id: true, name: true },
  });
  if (!cuenta) throw new Error("Esa cuenta no existe o no es de esta sucursal.");

  await prisma.account.update({ where: { id }, data: { isActive: activar } });
  await anotarEnCuenta(prisma, {
    organizationId: user.organizationId,
    sucursalId: user.sucursalId,
    accountId: id,
    type: "CUENTA_ARCHIVADA",
    message: activar ? "Reactivo la cuenta." : "Archivo la cuenta: ya no se puede mover dinero en ella.",
    createdByUserId: user.id,
  });

  revalidatePath("/accounts");
}

// ---------------------------------------------------------------------------------------
// Movimientos
// ---------------------------------------------------------------------------------------

/**
 * Cuentas NO respeta el cierre de periodo, a proposito, igual que los pagos a proveedores.
 *
 * Un movimiento de banco se fecha el dia en que el dinero se movio, no el dia en que alguien
 * lo captura, y se captura tarde porque asi llega el estado de cuenta. Con el candado puesto,
 * un periodo cerrado nunca se podia terminar de conciliar.
 *
 * Se puede porque nada de esta pantalla entra al Estado de Resultados ni al kardex: aqui no se
 * crean gastos, solo movimientos, traspasos y arqueos, que son saldos de cuenta. El resultado
 * del periodo cerrado no se mueve.
 *
 * Los depositos de la venta SI respetan el cierre, y la diferencia es a proposito: un deposito
 * registra ademas la comision de la terminal como gasto, y un gasto si pesa en la utilidad.
 */
/**
 * Un ingreso o un egreso capturado a mano en una cuenta.
 *
 * Es la valvula de escape para lo que no tiene documento en la app: un prestamo del dueno, un
 * ajuste de arqueo, un cobro suelto. Queda marcado como AJUSTE justo para que se distinga de
 * los movimientos que si vienen de una venta, un gasto o un pago.
 */
export async function registrarMovimiento(
  _prev: CuentaState | undefined,
  formData: FormData,
): Promise<CuentaState> {
  try {
    const user = await requireCuentas();

    const accountId = String(formData.get("accountId") ?? "");
    const direction = String(formData.get("direction") ?? "") as MovementDirection;
    const dateRaw = String(formData.get("date") ?? "").trim();
    const concept = String(formData.get("concept") ?? "").trim();
    const note = String(formData.get("note") ?? "").trim() || null;
    const amount = montoDe(formData, "amount");

    if (direction !== "INGRESO" && direction !== "EGRESO") return { error: "Elige si entra o sale dinero." };
    if (!dateRaw) return { error: "Captura la fecha del movimiento." };
    if (!concept) return { error: "Escribe de que se trata: un movimiento sin concepto no se puede aclarar despues." };
    if (amount.lte(0)) return { error: "El monto tiene que ser mayor a cero." };

    const cuenta = await prisma.account.findFirst({
      where: { id: accountId, isActive: true, ...cuentasVisibles(user.organizationId, user.sucursalId) },
      select: { id: true, name: true, last4: true },
    });
    if (!cuenta) return { error: "Esa cuenta no existe, esta archivada o no es de esta sucursal." };

    await prisma.$transaction(async (tx) => {
      await tx.accountMovement.create({
        data: {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          accountId,
          date: fechaDeDia(dateRaw),
          direction,
          amount,
          origin: "AJUSTE",
          concept,
          note,
          createdByUserId: user.id,
        },
      });
      await anotarEnCuenta(tx, {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        accountId,
        type: "MOVIMIENTO_CREADO",
        message: `${direction === "INGRESO" ? "Entrada" : "Salida"} de ${formatMoney(amount.toNumber())} en ${etiquetaDeCuenta({ nombre: cuenta.name, ultimos4: cuenta.last4 })}: ${concept}.`,
        createdByUserId: user.id,
      });
    });

    revalidatePath("/accounts");
    revalidatePath(`/accounts/${accountId}`);
    return { ok: `${direction === "INGRESO" ? "Ingreso" : "Egreso"} de ${formatMoney(amount.toNumber())} registrado.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo registrar el movimiento." };
  }
}

/**
 * Un traspaso entre dos cuentas propias.
 *
 * Son dos movimientos, no uno: sale de una cuenta y entra a la otra, y los dos comparten un
 * mismo `transferGroupId` para que se borren juntos. Un traspaso guardado como un solo
 * renglon dejaria una de las dos cuentas con un saldo que no cuadra.
 */
export async function registrarTraspaso(
  _prev: CuentaState | undefined,
  formData: FormData,
): Promise<CuentaState> {
  try {
    const user = await requireCuentas();

    const origenId = String(formData.get("origenId") ?? "");
    const destinoId = String(formData.get("destinoId") ?? "");
    const dateRaw = String(formData.get("date") ?? "").trim();
    const note = String(formData.get("note") ?? "").trim() || null;
    const amount = montoDe(formData, "amount");

    if (!origenId || !destinoId) return { error: "Elige de que cuenta sale y a cual entra." };
    if (origenId === destinoId) return { error: "El origen y el destino son la misma cuenta." };
    if (!dateRaw) return { error: "Captura la fecha del traspaso." };
    if (amount.lte(0)) return { error: "El monto tiene que ser mayor a cero." };

    const cuentas = await prisma.account.findMany({
      where: { id: { in: [origenId, destinoId] }, isActive: true, ...cuentasVisibles(user.organizationId, user.sucursalId) },
      select: { id: true, name: true, last4: true },
    });
    const origen = cuentas.find((c) => c.id === origenId);
    const destino = cuentas.find((c) => c.id === destinoId);
    if (!origen || !destino) return { error: "Alguna de las dos cuentas no existe, esta archivada o no es de esta sucursal." };

    const nombreOrigen = etiquetaDeCuenta({ nombre: origen.name, ultimos4: origen.last4 });
    const nombreDestino = etiquetaDeCuenta({ nombre: destino.name, ultimos4: destino.last4 });
    const transferGroupId = randomUUID();
    const base = {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      date: fechaDeDia(dateRaw),
      amount,
      origin: "TRASPASO" as const,
      note,
      transferGroupId,
      createdByUserId: user.id,
    };

    await prisma.$transaction(async (tx) => {
      await tx.accountMovement.createMany({
        data: [
          { ...base, accountId: origenId, direction: "EGRESO", concept: `Traspaso a ${nombreDestino}` },
          { ...base, accountId: destinoId, direction: "INGRESO", concept: `Traspaso desde ${nombreOrigen}` },
        ],
      });
      const mensaje = `Traspaso de ${formatMoney(amount.toNumber())} de ${nombreOrigen} a ${nombreDestino}.`;
      const anotacion = {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        type: "TRASPASO" as const,
        message: mensaje,
        createdByUserId: user.id,
      };
      await anotarEnCuenta(tx, { ...anotacion, accountId: origenId });
      await anotarEnCuenta(tx, { ...anotacion, accountId: destinoId });
    });

    revalidatePath("/accounts");
    revalidatePath(`/accounts/${origenId}`);
    revalidatePath(`/accounts/${destinoId}`);
    return { ok: `Traspaso de ${formatMoney(amount.toNumber())} registrado.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo registrar el traspaso." };
  }
}

/**
 * Quita un movimiento.
 *
 * Que se puede quitar desde aqui depende de de donde vino. Un ajuste y un traspaso nacieron
 * aqui y aqui se deshacen. Un gasto o un pago a proveedor nacieron en otra pantalla: lo que
 * se quita es la cuenta con que se pagaron, no el gasto, que sigue existiendo. Y la venta de
 * un dia no se toca movimiento por movimiento: el deposito es uno solo y se quita completo
 * desde Ventas por dia, porque quitarle una pata lo dejaria sin cuadrar contra la venta.
 */
export async function borrarMovimiento(id: string): Promise<void> {
  const user = await requireCuentas();

  const movimiento = await prisma.accountMovement.findFirst({
    where: { id, organizationId: user.organizationId },
    select: {
      id: true,
      accountId: true,
      amount: true,
      direction: true,
      origin: true,
      concept: true,
      date: true,
      reconciledAt: true,
      transferGroupId: true,
      expenseId: true,
      supplierPaymentId: true,
      account: { select: { name: true, last4: true, sucursalId: true } },
    },
  });
  if (!movimiento) throw new Error("Ese movimiento ya no existe.");


  if (movimiento.account.sucursalId && movimiento.account.sucursalId !== user.sucursalId) {
    throw new Error("Ese movimiento es de otra sucursal.");
  }
  if (movimiento.origin === "VENTA") {
    throw new Error("Esto es parte del deposito de la venta de un dia. Quita el deposito completo desde Ventas por dia.");
  }
  if (movimiento.reconciledAt) {
    throw new Error("Ese movimiento ya esta conciliado. Quitale la conciliacion primero: si no, el saldo conciliado dejaria de cuadrar contra el estado de cuenta.");
  }

  const nombre = etiquetaDeCuenta({ nombre: movimiento.account.name, ultimos4: movimiento.account.last4 });
  const monto = formatMoney(Number(movimiento.amount));

  await prisma.$transaction(async (tx) => {
    if (movimiento.transferGroupId) {
      // Las dos patas del traspaso se van juntas: dejar una sola descuadraria las dos cuentas.
      const patas = await tx.accountMovement.findMany({
        where: { transferGroupId: movimiento.transferGroupId },
        select: { id: true, accountId: true, reconciledAt: true },
      });
      if (patas.some((p) => p.reconciledAt)) {
        throw new Error("La otra mitad de este traspaso ya esta conciliada. Quitale la conciliacion primero.");
      }
      await tx.accountMovement.deleteMany({ where: { transferGroupId: movimiento.transferGroupId } });
      for (const pata of patas) {
        await anotarEnCuenta(tx, {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          accountId: pata.accountId,
          type: "MOVIMIENTO_BORRADO",
          message: `Quito el traspaso de ${monto}: ${movimiento.concept}.`,
          createdByUserId: user.id,
        });
      }
      return;
    }

    await tx.accountMovement.delete({ where: { id } });
    const queFue = movimiento.expenseId
      ? `Quito la cuenta con que se habia pagado un gasto de ${monto} (${movimiento.concept}). El gasto sigue capturado, ahora sin cuenta.`
      : movimiento.supplierPaymentId
        ? `Quito la cuenta con que se habia hecho un pago de ${monto} (${movimiento.concept}). El pago al proveedor sigue capturado, ahora sin cuenta.`
        : `Quito ${movimiento.direction === "INGRESO" ? "la entrada" : "la salida"} de ${monto} en ${nombre}: ${movimiento.concept}.`;
    await anotarEnCuenta(tx, {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      accountId: movimiento.accountId,
      type: "MOVIMIENTO_BORRADO",
      message: queFue,
      createdByUserId: user.id,
    });
  });

  revalidatePath("/accounts");
  revalidatePath(`/accounts/${movimiento.accountId}`);
}

/**
 * Marca o desmarca movimientos contra el estado de cuenta.
 *
 * Conciliar es decir "esto tambien lo dice el banco". Lo que queda sin marcar es justo lo que
 * hay que investigar: un cheque que no ha pasado, un cargo que nadie capturo, un deposito que
 * no llego. Se anota una sola linea por tanda y no una por movimiento, para que la bitacora
 * siga siendo legible.
 */
export async function conciliarMovimientos(
  accountId: string,
  ids: string[],
  conciliar: boolean,
): Promise<void> {
  const user = await requireCuentas();
  if (ids.length === 0) return;

  const cuenta = await prisma.account.findFirst({
    where: { id: accountId, ...cuentasVisibles(user.organizationId, user.sucursalId) },
    select: { id: true, name: true },
  });
  if (!cuenta) throw new Error("Esa cuenta no existe o no es de esta sucursal.");

  const resultado = await prisma.accountMovement.updateMany({
    where: {
      id: { in: ids },
      accountId,
      organizationId: user.organizationId,
      reconciledAt: conciliar ? null : { not: null },
    },
    data: conciliar
      ? { reconciledAt: new Date(), reconciledByUserId: user.id }
      : { reconciledAt: null, reconciledByUserId: null },
  });

  if (resultado.count > 0) {
    await anotarEnCuenta(prisma, {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      accountId,
      type: "CONCILIACION",
      message: `${conciliar ? "Concilio" : "Quito la conciliacion de"} ${resultado.count} ${resultado.count === 1 ? "movimiento" : "movimientos"}.`,
      createdByUserId: user.id,
    });
  }

  revalidatePath(`/accounts/${accountId}`);
}

/**
 * Poner el saldo que de verdad hay, y que el sistema guarde la diferencia.
 *
 * El saldo inicial de una cuenta no se edita nunca -moverlo cambiaria el saldo de hoy sin que
 * ningun movimiento lo explique-, asi que corregir un saldo siempre fue capturar un ajuste a
 * mano. Esto no cambia esa regla: la respeta y nada mas quita la resta. Dices cuanto hay, el
 * sistema calcula cuanto falta o sobra, y lo guarda como el mismo ajuste de siempre.
 *
 * Por que se mide contra el dia capturado y no contra hoy: un arqueo es de un dia. Si contaste
 * el lunes y lo capturas el miercoles, la diferencia es contra el saldo del lunes; medirla
 * contra el de hoy le echaria encima los movimientos del martes.
 *
 * El motivo es obligatorio. Un ajuste sin motivo es exactamente lo que esta funcion no debe
 * ser: una forma de cuadrar el dinero en la pantalla sin que quede dicho por que no cuadraba.
 */
export async function ponerSaldoReal(
  _prev: CuentaState | undefined,
  formData: FormData,
): Promise<CuentaState> {
  try {
    const user = await requireCuentas();

    const accountId = String(formData.get("accountId") ?? "");
    const dateRaw = String(formData.get("date") ?? "").trim();
    const motivo = String(formData.get("motivo") ?? "").trim();
    const saldoReal = montoDe(formData, "saldoReal");

    if (!dateRaw) return { error: "Captura a que dia corresponde el saldo." };
    if (!motivo) {
      return { error: "Escribe por que no cuadraba. Un ajuste sin motivo no se puede aclarar despues." };
    }

    const cuenta = await prisma.account.findFirst({
      where: { id: accountId, isActive: true, ...cuentasVisibles(user.organizationId, user.sucursalId) },
      select: { id: true, name: true, last4: true },
    });
    if (!cuenta) return { error: "Esa cuenta no existe, esta archivada o no es de esta sucursal." };

    const fecha = fechaDeDia(dateRaw);
    const saldoSistema = await saldoDeCuentaAlDia(accountId, fecha);
    const diferencia = saldoReal.minus(saldoSistema);

    if (diferencia.isZero()) {
      return { ok: `No habia nada que ajustar: el sistema ya decia ${formatMoney(saldoSistema)}.` };
    }

    const direction: MovementDirection = diferencia.isPositive() ? "INGRESO" : "EGRESO";
    const monto = diferencia.abs();
    const etiqueta = etiquetaDeCuenta({ nombre: cuenta.name, ultimos4: cuenta.last4 });

    await prisma.$transaction(async (tx) => {
      await tx.accountMovement.create({
        data: {
          organizationId: user.organizationId,
          sucursalId: user.sucursalId,
          accountId,
          date: fecha,
          direction,
          amount: monto,
          origin: "AJUSTE",
          // El concepto dice de donde salio el numero, no solo el motivo: quien lo lea en la
          // lista de movimientos dentro de seis meses no va a tener la pantalla enfrente.
          concept: `Ajuste de saldo a ${formatMoney(saldoReal.toNumber())}: ${motivo}`,
          createdByUserId: user.id,
        },
      });
      await anotarEnCuenta(tx, {
        organizationId: user.organizationId,
        sucursalId: user.sucursalId,
        accountId,
        type: "SALDO_AJUSTADO",
        message:
          `Puso el saldo de ${etiqueta} en ${formatMoney(saldoReal.toNumber())}: ` +
          `el sistema decia ${formatMoney(saldoSistema)}, ` +
          `${direction === "INGRESO" ? "sobraban" : "faltaban"} ${formatMoney(monto.toNumber())}. ` +
          `Motivo: ${motivo}`,
        createdByUserId: user.id,
      });
    });

    revalidatePath("/accounts");
    revalidatePath(`/accounts/${accountId}`);
    revalidatePath("/flujo");
    return {
      ok:
        `Saldo puesto en ${formatMoney(saldoReal.toNumber())}. ` +
        `Se guardo un ajuste de ${formatMoney(monto.toNumber())} ${direction === "INGRESO" ? "a favor" : "en contra"}.`,
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo ajustar el saldo." };
  }
}

/**
 * Borrar una cuenta de raiz, para cuando se dio de alta por error.
 *
 * Archivar sigue siendo lo normal: una cuenta por la que paso dinero no se borra nunca, porque
 * borrarla dejaria huerfano todo ese dinero. Esto es para la otra cosa, la que no tiene
 * remedio con archivar: la cuenta que no debio existir, que ahi se queda estorbando en la
 * lista y confundiendo a quien captura.
 *
 * Dos candados:
 *
 *  1. Sin movimientos. Es el que de verdad importa: borrar una cuenta con dinero dejaria
 *     huerfano todo lo que paso por ella.
 *  2. Sin arqueos. Un arqueo sin movimientos es raro pero es alguien que ya conto dinero ahi
 *     y lo anoto; borrarlo seria tirar un dato que alguien escribio a mano.
 *
 * Hubo un tercero -no dejar borrar cuentas a las que ya les habian borrado movimientos- que
 * existia nada mas porque la bitacora se iba con la cuenta, y entonces borrar era una forma de
 * desaparecer el rastro. Ya no se va: la columna es opcional y la llave foranea la suelta. El
 * candado sobraba y en la practica dejaba cuentas vacias imposibles de quitar, que es
 * exactamente lo que esta funcion venia a resolver.
 */
export async function borrarCuenta(formData: FormData): Promise<void> {
  const user = await requireCuentas();
  const id = String(formData.get("accountId") ?? "");

  const cuenta = await prisma.account.findFirst({
    where: { id, ...cuentasVisibles(user.organizationId, user.sucursalId) },
    select: {
      id: true,
      name: true,
      last4: true,
      _count: { select: { movements: true, arqueos: true } },
    },
  });
  if (!cuenta) throw new Error("Esa cuenta no existe o no es de esta sucursal.");

  const etiqueta = etiquetaDeCuenta({ nombre: cuenta.name, ultimos4: cuenta.last4 });

  if (cuenta._count.movements > 0) {
    throw new Error(
      `${etiqueta} tiene ${cuenta._count.movements} movimiento(s): no se puede borrar, archivala. ` +
        "Borrarla dejaria huerfano el dinero que paso por ella.",
    );
  }
  if (cuenta._count.arqueos > 0) {
    throw new Error(
      `${etiqueta} tiene arqueos capturados: no se puede borrar, archivala. Alguien ya conto dinero ahi.`,
    );
  }

  await prisma.$transaction(async (tx) => {
    // Se anota ANTES de borrar porque el renglon apunta a la cuenta: al reves, la llave
    // foranea no tendria a quien apuntar y el INSERT fallaria. El SET NULL lo suelta cuando
    // la cuenta desaparece y el renglon se queda, sin cuenta, con el nombre en el mensaje.
    // Los dos van en la misma transaccion, asi que o quedan los dos o no queda ninguno.
    await anotarEnCuenta(tx, {
      organizationId: user.organizationId,
      sucursalId: user.sucursalId,
      accountId: id,
      type: "CUENTA_BORRADA",
      message: `Borro de raiz la cuenta ${etiqueta}, que no tenia movimientos.`,
      createdByUserId: user.id,
    });
    await tx.account.delete({ where: { id } });
  });

  revalidatePath("/accounts");
  redirect("/accounts");
}
