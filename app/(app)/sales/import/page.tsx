import Link from "next/link";
import BotonDeEnvio from "../../_components/BotonDeEnvio";
import { createImportBatch } from "./actions";

export default function ImportSalesPage() {
  return (
    <div className="max-w-md space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Importar ventas desde Excel</h1>
      <p className="text-sm text-neutral-500">
        Sube el reporte de ventas (por ejemplo, exportado de Soft Restaurant) con columnas de
        fecha, platillo, cantidad vendida y precio.{" "}
        <a href="/api/export/sales-template" className="underline">
          Descarga la plantilla
        </a>{" "}
        si prefieres capturar desde cero.
      </p>

      <form
        action={createImportBatch}
        className="space-y-4 rounded-xl border border-neutral-200 bg-white shadow-sm p-5"
      >
        <div className="space-y-1">
          <label htmlFor="file" className="text-sm font-medium text-neutral-700">
            Archivo .xlsx
          </label>
          <input
            id="file"
            name="file"
            type="file"
            accept=".xlsx"
            required
            className="w-full text-sm"
          />
        </div>

        <div className="flex items-center gap-3 pt-2">
          <BotonDeEnvio trabajando="Leyendo el archivo..." aviso="No cierres la pantalla.">
            Subir y continuar
          </BotonDeEnvio>
          <Link href="/sales" className="text-sm text-neutral-500 hover:underline">
            Cancelar
          </Link>
        </div>
      </form>
    </div>
  );
}
