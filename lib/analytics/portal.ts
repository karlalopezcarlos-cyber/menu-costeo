/**
 * Como Fondo entra a Soft Restaurant Admin y le pide las ventas.
 *
 * NationalSoft vende aparte el modulo que empuja las ventas a un ERP. Analytics, en cambio, va
 * incluido, y ahi estan los mismos datos: el reporte "Popularidad por productos" da la clave, la
 * descripcion, las unidades vendidas y los importes con el IVA ya desglosado, por sucursal y por
 * rango de fechas. Eso es exactamente lo que Fondo necesita.
 *
 * No hay API publica: se entra por la misma puerta que un navegador y se lee la tabla que
 * devuelven. Dos consecuencias que hay que tener presentes y que el codigo trata en serio:
 *
 *  1. Si NationalSoft cambia el HTML, esto se rompe. Por eso se comprueban los encabezados
 *     ANTES de creerle a los numeros: vale mil veces mas fallar con un mensaje claro que leer
 *     la columna equivocada y meter cifras falsas al estado de resultados.
 *  2. Hay que pedirlo con mesura. Esto se llama cuando alguien le pica a Refrescar o cuando
 *     falta consolidar un dia cerrado, nunca en un ciclo.
 */

const PORTAL = "https://admin.softrestaurant.com";

/** El reporte "Popularidad por productos" dentro del catalogo de Analytics. */
const REPORTE_POPULARIDAD = 12;

/** Lo que trae cada renglon del reporte, ya en numeros. */
export interface FilaDeReporte {
  /** La clave del producto en Soft Restaurant, ej. "22004". La misma que sale en la comanda. */
  clave: string;
  descripcion: string;
  unidades: number;
  /** Lo vendido sin impuestos. */
  valorVenta: number;
  descuentos: number;
  subtotal: number;
  impuestos: number;
  /** Con impuestos. Este es el que cuadra contra el corte. */
  total: number;
}

export interface Sesion {
  cookies: Map<string, string>;
}

export class ErrorDePortal extends Error {}

// ---------------------------------------------------------------------------------------------
// Galletas: fetch no las guarda solo, y aqui hacen falta entre una peticion y la siguiente.
// ---------------------------------------------------------------------------------------------

function guardarCookies(sesion: Sesion, respuesta: Response): void {
  // getSetCookie existe en Node 20+; devuelve cada Set-Cookie por separado, que es justo lo que
  // hace falta: concatenadas en un solo string no se pueden partir sin equivocarse.
  const recibidas = respuesta.headers.getSetCookie?.() ?? [];
  for (const cruda of recibidas) {
    const [par] = cruda.split(";");
    const corte = par.indexOf("=");
    if (corte > 0) {
      sesion.cookies.set(par.slice(0, corte).trim(), par.slice(corte + 1).trim());
    }
  }
}

function encabezadoDeCookies(sesion: Sesion): string {
  return [...sesion.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
}

// ---------------------------------------------------------------------------------------------
// Entrar
// ---------------------------------------------------------------------------------------------

/**
 * Entra al portal y devuelve la sesion.
 *
 * Son dos viajes porque el portal usa un token contra falsificacion: viene en el HTML de la
 * pantalla de acceso y hay que devolverlo junto con la contrasena.
 */
export async function entrar(correo: string, clave: string): Promise<Sesion> {
  const sesion: Sesion = { cookies: new Map() };

  const pantalla = await fetch(`${PORTAL}/Cuenta/Login`, {
    headers: { "User-Agent": AGENTE },
    redirect: "manual",
  });
  if (!pantalla.ok) {
    throw new ErrorDePortal(`No se pudo abrir la pantalla de acceso (${pantalla.status}).`);
  }
  guardarCookies(sesion, pantalla);

  const html = await pantalla.text();
  const token = html.match(
    /name="__RequestVerificationToken"[^>]*value="([^"]+)"/,
  )?.[1];
  if (!token) {
    throw new ErrorDePortal(
      "La pantalla de acceso de Soft Restaurant cambio y ya no se encuentra el token. Hay que revisar la conexion.",
    );
  }

  const cuerpo = new URLSearchParams({
    __RequestVerificationToken: token,
    Correo: correo,
    Contrasena: clave,
    // El formulario lo manda palomeado; sin esto la sesion puede durar menos de lo que tarda
    // bajar varios dias de varias sucursales.
    Recordar: "true",
  });

  const entrada = await fetch(`${PORTAL}/Cuenta/Login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest",
      Cookie: encabezadoDeCookies(sesion),
      "User-Agent": AGENTE,
    },
    body: cuerpo.toString(),
    redirect: "manual",
  });
  guardarCookies(sesion, entrada);

  if (entrada.status >= 500) {
    throw new ErrorDePortal(`Soft Restaurant no contesto bien al entrar (${entrada.status}).`);
  }

  // No se adivina si entramos mirando los nombres de las galletas: la de sesion es HttpOnly y
  // se llama distinto segun la version de ASP.NET (.ASPXAUTH, .AspNet.ApplicationCookie...).
  // Cualquier lista que pongamos aqui envejece y falla diciendo "contrasena incorrecta" cuando
  // la contrasena estaba bien. Se comprueba por el comportamiento: se pide una pantalla que
  // exige sesion y se ve si la entrega.
  const prueba = await fetch(`${PORTAL}/Dashboard`, {
    headers: { Cookie: encabezadoDeCookies(sesion), "User-Agent": AGENTE },
    redirect: "manual",
  });
  guardarCookies(sesion, prueba);

  if (prueba.status !== 200) {
    throw new ErrorDePortal("Correo o contrasena incorrectos en Soft Restaurant Admin.");
  }

  return sesion;
}

const AGENTE = "Fondo/1.0 (integracion de ventas)";

// ---------------------------------------------------------------------------------------------
// Pedir el reporte
// ---------------------------------------------------------------------------------------------

/** Analytics espera las fechas como DD/MM/YYYY. */
export function comoLasPideElPortal(fecha: Date): string {
  const dd = String(fecha.getUTCDate()).padStart(2, "0");
  const mm = String(fecha.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${fecha.getUTCFullYear()}`;
}

export async function bajarPopularidad(
  sesion: Sesion,
  idEmpresa: string,
  desde: Date,
  hasta: Date,
): Promise<FilaDeReporte[]> {
  const cuerpo = new URLSearchParams({
    IDReporte: String(REPORTE_POPULARIDAD),
    IncluirTurnosCorteZ: "False",
    FechaInicial: comoLasPideElPortal(desde),
    FechaFinal: comoLasPideElPortal(hasta),
    // El portal trae 10 por omision: eso es un "top", no el dia. Con esto viene todo.
    NumElementosTop: "5000",
    EmpresasSeleccionadas: idEmpresa,
    ConsiderarFechaCierre: "false",
  });

  const respuesta = await fetch(`${PORTAL}/analytics/reportes/Consultar/${REPORTE_POPULARIDAD}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest",
      Cookie: encabezadoDeCookies(sesion),
      "User-Agent": AGENTE,
    },
    body: cuerpo.toString(),
    redirect: "manual",
  });

  if (respuesta.status === 302) {
    // Nos saco: la sesion vencio a media operacion.
    throw new ErrorDePortal("Se cerro la sesion en Soft Restaurant. Hay que volver a entrar.");
  }
  if (!respuesta.ok) {
    throw new ErrorDePortal(`Soft Restaurant no entrego el reporte (${respuesta.status}).`);
  }

  return leerTablaDeProductos(await respuesta.text(), idEmpresa);
}

// ---------------------------------------------------------------------------------------------
// Leer la tabla
// ---------------------------------------------------------------------------------------------

/** Los encabezados que esperamos, en orden. Si no coinciden, no se le cree a los numeros. */
const ENCABEZADOS = [
  "clave",
  "descripcion",
  "unidades vendidas",
  "valor venta",
  "descuentos",
  "subtotal",
  "impuestos",
  "total",
  "porcentaje ventas",
];

function sinEtiquetas(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

/** Quita acentos y mayusculas, para comparar encabezados sin pelearse con la tipografia. */
function plano(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** "$1,743.97" -> 1743.97 ; "7.00" -> 7 ; "" -> 0 */
function aNumero(texto: string): number {
  const limpio = texto.replace(/[$\s,%]/g, "").replace(/,/g, "");
  if (limpio === "" || limpio === "-") return 0;
  const n = Number(limpio);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Saca los renglones de la tabla de una empresa.
 *
 * Se exporta aparte de la red para poder probarla con un HTML guardado, sin tocar el portal.
 */
export function leerTablaDeProductos(html: string, idEmpresa: string): FilaDeReporte[] {
  const tabla = html.match(
    new RegExp(`<table[^>]*id="reporte_datatable_${idEmpresa}"[\\s\\S]*?</table>`, "i"),
  )?.[0];
  if (!tabla) {
    throw new ErrorDePortal(
      `El reporte no trajo la tabla de la empresa ${idEmpresa}. Puede que esa sucursal no tenga el servicio activo.`,
    );
  }

  // Primero los encabezados: si cambiaron, se para aqui. Se leen del <thead> y no de toda la
  // tabla, porque el <tfoot> tambien usa <th> y sus celdas se colarian en la comparacion.
  const cabeza = tabla.match(/<thead[\s\S]*?<\/thead>/i)?.[0] ?? "";
  const encabezados = [...(cabeza.match(/<th[\s\S]*?<\/th>/gi) ?? [])].map((t) =>
    plano(sinEtiquetas(t)),
  );
  const iguales =
    encabezados.length === ENCABEZADOS.length && ENCABEZADOS.every((e, i) => encabezados[i] === e);
  if (!iguales) {
    throw new ErrorDePortal(
      "Las columnas del reporte de Soft Restaurant cambiaron. No se leyo nada a proposito, " +
        `para no meter numeros equivocados. Se esperaba [${ENCABEZADOS.join(", ")}] y llego ` +
        `[${encabezados.join(", ")}].`,
    );
  }

  const cuerpo = tabla.match(/<tbody[\s\S]*?<\/tbody>/i)?.[0] ?? "";
  const renglones = cuerpo.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];

  const filas: FilaDeReporte[] = [];
  for (const renglon of renglones) {
    const celdas = (renglon.match(/<td[\s\S]*?<\/td>/gi) ?? []).map((c) => sinEtiquetas(c));
    if (celdas.length < 8) continue;

    const clave = celdas[0];
    // El ultimo renglon es el total del reporte y viene sin clave. No es un producto.
    if (!clave) continue;

    filas.push({
      clave,
      descripcion: celdas[1],
      unidades: aNumero(celdas[2]),
      valorVenta: aNumero(celdas[3]),
      descuentos: aNumero(celdas[4]),
      subtotal: aNumero(celdas[5]),
      impuestos: aNumero(celdas[6]),
      total: aNumero(celdas[7]),
    });
  }

  // El reporte trae su propia suma en el pie. Cotejarla contra la nuestra sale gratis y atrapa
  // justo el error que mas dano haria: que un renglon con un formato que no supimos leer se
  // quedara fuera y Fondo cargara el dia incompleto sin que nadie lo note.
  const pie = tabla.match(/<tfoot[\s\S]*?<\/tfoot>/i)?.[0];
  if (pie) {
    const celdas = (pie.match(/<th[\s\S]*?<\/th>/gi) ?? []).map((c) => sinEtiquetas(c));
    const totalDelPie = aNumero(celdas[7] ?? "");
    const nuestro = filas.reduce((suma, f) => suma + f.total, 0);
    // Un centavo de margen por los redondeos de cada renglon.
    if (Math.abs(totalDelPie - nuestro) > 0.01) {
      throw new ErrorDePortal(
        `Los renglones leidos suman ${nuestro.toFixed(2)} pero el reporte dice ` +
          `${totalDelPie.toFixed(2)}. Falto leer algo, asi que no se carga nada.`,
      );
    }
  }

  return filas;
}

/** Las empresas que esa cuenta puede ver, con el numero que Analytics les da. */
export async function listarEmpresas(
  sesion: Sesion,
): Promise<{ idEmpresa: string; nombre: string }[]> {
  const respuesta = await fetch(`${PORTAL}/analytics/reportes/Consultar/${REPORTE_POPULARIDAD}`, {
    headers: { Cookie: encabezadoDeCookies(sesion), "User-Agent": AGENTE },
    redirect: "manual",
  });
  if (!respuesta.ok) {
    throw new ErrorDePortal(`No se pudo leer la lista de empresas (${respuesta.status}).`);
  }
  const html = await respuesta.text();

  const empresas: { idEmpresa: string; nombre: string }[] = [];
  const patron = /ListadoEmpresas\[(\d+)\]\.(Text|Value)"[^>]*value="([^"]*)"/g;
  const porIndice = new Map<string, { nombre?: string; id?: string }>();
  for (const [, indice, cual, valor] of html.matchAll(patron)) {
    const actual = porIndice.get(indice) ?? {};
    if (cual === "Text") actual.nombre = valor;
    else actual.id = valor;
    porIndice.set(indice, actual);
  }
  for (const { nombre, id } of porIndice.values()) {
    if (nombre && id) empresas.push({ idEmpresa: id, nombre });
  }
  return empresas;
}
