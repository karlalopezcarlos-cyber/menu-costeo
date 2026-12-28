"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { descartarArchivo } from "./actions";
import { formatMoney } from "@/lib/format";

export default function DescartarArchivo({
  batchId,
  fileName,
  nombres,
  importe,
}: {
  batchId: string;
  fileName: string;
  nombres: number;
  importe: number;
}) {
  const router = useRouter();
  const [trabajando, startTrabajo] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function descartar() {
    const aviso =
      `Descartar "${fileName}"?\n\n` +
      `De este archivo no entro ni una venta: se va completo, con sus ${nombres} nombres ` +
      `pendientes y los ${formatMoney(importe)} que traia.\n\n` +
      `No se puede deshacer, pero el archivo se puede volver a subir.`;
    if (!window.confirm(aviso)) return;

    setError(null);
    startTrabajo(async () => {
      const resultado = await descartarArchivo(batchId);
      if (resultado?.error) setError(resultado.error);
      else router.refresh();
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={descartar}
        disabled={trabajando}
        className="rounded-md px-3 py-2 text-sm font-medium text-neutral-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
      >
        {trabajando ? "Descartando..." : "No va: descartar archivo"}
      </button>
      {error && (
        <p className="mt-2 w-full rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
    </>
  );
}
