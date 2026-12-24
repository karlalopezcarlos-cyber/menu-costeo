# Agente de punto de venta

Lee las ventas de Soft Restaurant directo de su base de datos y las manda a Fondo,
sin el modulo ERP de NationalSoft (que se vende aparte).

Manda **el mismo JSON** que manda ese modulo. Si algun dia se compra la licencia,
se apaga este agente y se prende el modulo: Fondo no se entera del cambio.

## Por que existe

Soft Restaurant 11 trae un modulo "Integracion con plataformas ERP" que hace justo
esto, pero al activarlo sale:

> Para utilizar el modulo de Integracion con plataformas ERP, es necesario adquirir
> por separado la licencia correspondiente.

Las ventas son del restaurante y ya estan en su computadora. Esto las lee de ahi.

## Los pasos

### Paso 1 — `1-explorar.ps1`  (ya se puede correr)

Mira que hay en la base: que bases de datos, que tablas, y dos renglones de ejemplo
de las que parecen de ventas. Escribe `fondo-exploracion.txt` en el Escritorio.

- **No manda nada por internet.**
- **No cambia nada en la base.** Solo SELECT.
- Si el usuario de Windows no alcanza, pide usuario y contrasena de SQL. **No los
  escribe en el archivo de salida.**

Se corre con clic derecho sobre el archivo -> *Ejecutar con PowerShell*.

Si Windows se niega ("la ejecucion de scripts esta deshabilitada"), se abre
PowerShell como administrador y se corre:

    Set-ExecutionPolicy -Scope CurrentUser RemoteSigned

### Paso 2 — el agente  (falta escribirlo)

Se escribe con lo que salga del paso 1. Va a:

- leer las cuentas cerradas desde la ultima vez,
- armar el JSON de `Ventas-ERP`,
- mandarlo a `https://www.fondomx.com/api/pos/ventas` con la llave de esa sucursal,
- apuntar hasta donde llego, para no mandar dos veces lo mismo.

### Paso 3 — dejarlo corriendo

Programador de tareas de Windows, cada 5 minutos.

## Reglas que no se rompen

1. **Solo lectura.** Es la base de un restaurante en operacion. Un error de escritura
   para la venta.
2. **Las credenciales se quedan en esa computadora**, en un archivo de configuracion
   al lado del agente. No viajan a Fondo ni a ningun lado.
3. **No mandar dos veces la misma cuenta.** El agente apunta hasta donde llego, y
   Fondo tambien descarta repetidos. Las dos cosas, porque una sola falla.
