import { importeConLetra } from "@/lib/numero-a-letras";

/**
 * El importe con letra es lo que evita que a un numero firmado le agreguen un cero, asi que
 * los casos que importan son los que se escriben distinto de como se dicen: el cien pelado,
 * el veintiuno pegado, el millon en singular y el redondeo del centavo.
 */

const casos: [number, string][] = [
  [0, "(CERO PESOS 00/100 M.N.)"],
  [1, "(UN PESO 00/100 M.N.)"],
  [1.5, "(UN PESO 50/100 M.N.)"],
  [15, "(QUINCE PESOS 00/100 M.N.)"],
  [21, "(VEINTIUN PESOS 00/100 M.N.)"],
  [100, "(CIEN PESOS 00/100 M.N.)"],
  [101, "(CIENTO UN PESOS 00/100 M.N.)"],
  [135.4, "(CIENTO TREINTA Y CINCO PESOS 40/100 M.N.)"],
  [500, "(QUINIENTOS PESOS 00/100 M.N.)"],
  [1000, "(MIL PESOS 00/100 M.N.)"],
  [1234.56, "(MIL DOSCIENTOS TREINTA Y CUATRO PESOS 56/100 M.N.)"],
  [21000, "(VEINTIUN MIL PESOS 00/100 M.N.)"],
  [31500.75, "(TREINTA Y UN MIL QUINIENTOS PESOS 75/100 M.N.)"],
  [1000000, "(UN MILLON PESOS 00/100 M.N.)"],
  [2500000, "(DOS MILLONES QUINIENTOS MIL PESOS 00/100 M.N.)"],
  // El redondeo sube el peso entero, no deja 100 centavos.
  [1234.995, "(MIL DOSCIENTOS TREINTA Y CINCO PESOS 00/100 M.N.)"],
  [736570.7, "(SETECIENTOS TREINTA Y SEIS MIL QUINIENTOS SETENTA PESOS 70/100 M.N.)"],
];

let fallas = 0;
for (const [monto, esperado] of casos) {
  const resultado = importeConLetra(monto);
  const bien = resultado === esperado;
  if (!bien) fallas += 1;
  console.log(`${bien ? "  ok " : "  MAL"} ${monto} -> ${resultado}`);
  if (!bien) console.log(`       esperaba ${esperado}`);
}

console.log(fallas === 0 ? "\nTodo bien." : `\n${fallas} caso(s) mal.`);
process.exit(fallas === 0 ? 0 : 1);
