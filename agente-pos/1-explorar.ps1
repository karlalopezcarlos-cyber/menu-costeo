# =====================================================================
#  Fondo - Paso 1: mirar la base de Soft Restaurant
# =====================================================================
#
#  QUE HACE: se conecta a SQL Server, apunta que bases y que tablas hay,
#  y copia dos renglones de ejemplo de las tablas de ventas. Escribe todo
#  en un archivo de texto en el Escritorio.
#
#  QUE NO HACE: no manda nada por internet, no cambia nada en la base.
#  Solo consultas de lectura (SELECT). No puede afectar la operacion.
#
#  COMO SE USA: clic derecho sobre el archivo -> "Ejecutar con PowerShell".
#
# =====================================================================

$ErrorActionPreference = "Stop"
$salida = Join-Path ([Environment]::GetFolderPath("Desktop")) "fondo-exploracion.txt"
$lineas = New-Object System.Collections.ArrayList

function Apunta([string]$texto) {
  [void]$lineas.Add($texto)
  Write-Host $texto
}

Apunta "Fondo - exploracion de la base de Soft Restaurant"
Apunta "Fecha: $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
Apunta "Equipo: $env:COMPUTERNAME"
Apunta ("=" * 70)

# ---------------------------------------------------------------------
# 1. Buscar los SQL Server que viven en esta computadora
# ---------------------------------------------------------------------
Apunta ""
Apunta "--- Servidores SQL encontrados ---"

$instancias = @()
try {
  Get-Service -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -eq "MSSQLSERVER" -or $_.Name -like "MSSQL`$*" } |
    ForEach-Object {
      $nombre = if ($_.Name -eq "MSSQLSERVER") { "." } else { ".\" + $_.Name.Substring(6) }
      $instancias += $nombre
      Apunta "  $nombre   (servicio $($_.Name), esta $($_.Status))"
    }
} catch {
  Apunta "  No se pudieron leer los servicios: $($_.Exception.Message)"
}

if ($instancias.Count -eq 0) {
  Apunta "  Ninguno. La base puede estar en OTRA computadora de la red."
  Apunta "  En Soft Restaurant eso se ve en 'CONEXION CENTRAL' abajo en la pantalla."
  $instancias += "."
}

# ---------------------------------------------------------------------
# 2. Conectarse
# ---------------------------------------------------------------------
function Conecta([string]$servidor, [string]$baseDeDatos) {
  # Primero con el usuario de Windows, que es lo mas comun y no pide contrasena.
  $intentos = @("Server=$servidor;Database=$baseDeDatos;Integrated Security=True;Connect Timeout=8")
  if ($global:usuarioSql) {
    $intentos += "Server=$servidor;Database=$baseDeDatos;User Id=$($global:usuarioSql);Password=$($global:claveSql);Connect Timeout=8"
  }
  foreach ($cadena in $intentos) {
    try {
      $cn = New-Object System.Data.SqlClient.SqlConnection $cadena
      $cn.Open()
      return $cn
    } catch { }
  }
  return $null
}

function Consulta($conexion, [string]$sql) {
  $cmd = $conexion.CreateCommand()
  $cmd.CommandText = $sql
  $cmd.CommandTimeout = 30
  $tabla = New-Object System.Data.DataTable
  $lector = $cmd.ExecuteReader()
  $tabla.Load($lector)
  $lector.Close()
  return $tabla
}

function Dibuja($tabla, [int]$cuantas = 2) {
  if ($tabla.Rows.Count -eq 0) { Apunta "    (sin renglones)"; return }
  $columnas = $tabla.Columns | ForEach-Object { $_.ColumnName }
  Apunta ("    columnas: " + ($columnas -join ", "))
  $n = [Math]::Min($cuantas, $tabla.Rows.Count)
  for ($i = 0; $i -lt $n; $i++) {
    $fila = $tabla.Rows[$i]
    $pares = $columnas | ForEach-Object { "$_=$($fila[$_])" }
    Apunta ("    ejemplo: " + ($pares -join " | "))
  }
}

# Si el usuario de Windows no alcanza, se piden credenciales.
# Se usan solo para conectarse: NUNCA se escriben en el archivo de salida.
$global:usuarioSql = $null
$global:claveSql = $null

$servidorBueno = $null
foreach ($inst in $instancias) {
  $cn = Conecta $inst "master"
  if ($cn) { $servidorBueno = $inst; $cn.Close(); break }
}

if (-not $servidorBueno) {
  Apunta ""
  Apunta "No se pudo entrar con el usuario de Windows. Hacen falta las credenciales de SQL."
  Write-Host ""
  Write-Host "Escribe el usuario de SQL Server (normalmente 'sa'):" -ForegroundColor Yellow
  $global:usuarioSql = Read-Host "Usuario"
  $segura = Read-Host "Contrasena" -AsSecureString
  $global:claveSql = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($segura))

  foreach ($inst in $instancias) {
    $cn = Conecta $inst "master"
    if ($cn) { $servidorBueno = $inst; $cn.Close(); break }
  }
}

if (-not $servidorBueno) {
  Apunta ""
  Apunta "NO SE PUDO CONECTAR a ningun SQL Server de esta computadora."
  Apunta "Puede ser que la base viva en otra maquina de la red."
  $lineas | Out-File -FilePath $salida -Encoding UTF8
  Write-Host ""
  Write-Host "Archivo escrito en: $salida" -ForegroundColor Cyan
  Read-Host "Enter para cerrar"
  exit
}

Apunta ""
Apunta "Conectado a: $servidorBueno"

# ---------------------------------------------------------------------
# 3. Que bases hay
# ---------------------------------------------------------------------
Apunta ""
Apunta "--- Bases de datos ---"
$cn = Conecta $servidorBueno "master"
$bases = Consulta $cn "SELECT name FROM sys.databases WHERE database_id > 4 ORDER BY name"
$candidatas = @()
foreach ($fila in $bases.Rows) {
  Apunta "  $($fila.name)"
  $candidatas += $fila.name
}
$cn.Close()

# ---------------------------------------------------------------------
# 4. Mirar adentro de cada base: tablas y columnas de las que importan
# ---------------------------------------------------------------------
$interesantes = @("cheque", "cheqdet", "venta", "detalle", "pago", "producto",
                  "turno", "mesa", "mesero", "folio", "comanda", "cuenta")

foreach ($base in $candidatas) {
  $cn = Conecta $servidorBueno $base
  if (-not $cn) { continue }

  Apunta ""
  Apunta ("=" * 70)
  Apunta "BASE: $base"
  Apunta ("=" * 70)

  try {
    $tablas = Consulta $cn @"
SELECT t.name AS tabla, SUM(p.rows) AS renglones
FROM sys.tables t
JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0,1)
GROUP BY t.name
ORDER BY SUM(p.rows) DESC
"@
    Apunta ""
    Apunta "--- Tablas con mas renglones (las 40 primeras) ---"
    $i = 0
    foreach ($fila in $tablas.Rows) {
      if ($i -ge 40) { break }
      Apunta ("  {0,-40} {1,12}" -f $fila.tabla, $fila.renglones)
      $i++
    }

    Apunta ""
    Apunta "--- Las tablas que parecen de ventas, con ejemplos ---"
    foreach ($fila in $tablas.Rows) {
      $nombre = [string]$fila.tabla
      $pega = $false
      foreach ($palabra in $interesantes) {
        if ($nombre.ToLower().Contains($palabra)) { $pega = $true; break }
      }
      if (-not $pega) { continue }

      Apunta ""
      Apunta "  TABLA: $nombre  ($($fila.renglones) renglones)"
      try {
        $muestra = Consulta $cn "SELECT TOP 2 * FROM [$nombre]"
        Dibuja $muestra 2
      } catch {
        Apunta "    (no se pudo leer: $($_.Exception.Message))"
      }
    }
  } catch {
    Apunta "  Error mirando esta base: $($_.Exception.Message)"
  }

  $cn.Close()
}

# ---------------------------------------------------------------------
Apunta ""
Apunta ("=" * 70)
Apunta "Listo."

$lineas | Out-File -FilePath $salida -Encoding UTF8
Write-Host ""
Write-Host "Archivo escrito en:" -ForegroundColor Cyan
Write-Host "  $salida" -ForegroundColor Cyan
Write-Host ""
Write-Host "Mandaselo a Karla. No lleva contrasenas adentro." -ForegroundColor Green
Read-Host "Enter para cerrar"
