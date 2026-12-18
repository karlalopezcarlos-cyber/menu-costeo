"use client";

import {
  useCallback,
  useActionState,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import Link from "next/link";
import Decimal from "decimal.js";
import {
  applyYieldFactor,
  computeUnitCost,
  convertQty,
  UNITS,
  UNIT_LABELS,
  UNIT_META,
  type UnitValue,
} from "@/lib/units";
import { createPurchase } from "../actions";
import { deletePurchaseOrder } from "../../orders/[orderId]/actions";
import SearchableSelect from "../../_components/SearchableSelect";
import type { PresentationOption } from "../../_components/PresentationQuantityInput";
import { computeTaxes, sinImpuestos, sumTaxes } from "@/lib/taxes";
import { formatMoney } from "@/lib/format";
import { blockEnterSubmit } from "@/lib/ui/block-enter-submit";
import { TOLERANCIA_CUADRE } from "@/lib/compras/cuadre";
import { leerTotalDelPapel, type TotalDelPapel } from "./actions";

type ProductOption = {
  id: string;
  name: string;
  baseUnit: UnitValue;
  yieldPercentage: string;
  ivaRate: string;
  iepsRate: string;
  presentationUnitLabel: string | null;
  presentationUnitQty: string | null;
  presentations: PresentationOption[];
};
type SupplierOption = { id: string; name: string };
type LastPurchase = {
  label: string;
  qty: string;
  unit: UnitValue;
  totalPrice: string;
  unitCostBase: string | null;
};
export type PendingOrderOption = {
  id: string;
  folioLabel: string;
  supplierId: string | null;
  supplierName: string | null;
  items: { productId: string; presentationLabel: string; pending: number }[];
};

type Row = {
  key: string;
  productId: string;
  presentationLabel: string;
  presentationQty: string;
  presentationUnit: UnitValue;
  totalPrice: string;
  /** Solo UI: cantidad de piezas (ej. botellas) capturada para autollenar presentationQty. */
  pieceCount: string;
  /** Solo UI: id de la presentacion elegida del catalogo (ProductPresentation), o "" si es manual. */
  presentationChoiceId: string;
  /** Solo UI: cuantas piezas de la presentacion elegida. */
  presentationPieceCount: string;
  /**
   * Tasa de IVA tecleada para ESTA compra, o null para usar la del producto.
   *
   * Se guarda como "lo que el usuario cambio" y no como la tasa final para que cambiar de
   * producto vuelva a traer la del catalogo sola: si guardaramos el numero, el 16 de un
   * producto se quedaria pegado en el renglon al elegir otro que va en 0.
   */
  ivaRateOverride: string | null;
  /** Lo mismo para el IEPS. */
  iepsRateOverride: string | null;
};

const GRID_COLS =
  "grid-cols-[1.5rem_minmax(0,2.2fr)_7rem_5rem_5.5rem_6rem_minmax(0,1.8fr)_1.5rem]";

/** Si el texto es de un solo tramo tipo "1 COSTAL 25 KG" (no compuesto con " + "), separa el
 * numero de piezas del nombre de la presentacion para intentar matchearlo contra el catalogo. */
function parseSingleSegmentLabel(label: string): { count: number; name: string } | null {
  const trimmed = label.trim();
  if (!trimmed || trimmed.includes(" + ")) return null;
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s+(.+)$/);
  if (!match) return null;
  const count = Number(match[1]);
  if (!Number.isFinite(count) || count <= 0) return null;
  return { count, name: match[2] };
}

function emptyRow(key: string): Row {
  return {
    key,
    productId: "",
    presentationLabel: "",
    presentationQty: "",
    presentationUnit: "ML",
    totalPrice: "",
    pieceCount: "",
    presentationChoiceId: "",
    presentationPieceCount: "",
    ivaRateOverride: null,
    iepsRateOverride: null,
  };
}

const initialState: { error?: string } = {};

export default function PurchaseForm({
  products,
  suppliers,
  lastPurchaseByProduct,
  pendingOrders,
  initialPedidoId,
  suggestedFolio,
  capturaConIvaInicial,
}: {
  products: ProductOption[];
  suppliers: SupplierOption[];
  lastPurchaseByProduct: Record<string, LastPurchase>;
  pendingOrders: PendingOrderOption[];
  initialPedidoId?: string;
  /** Folio interno que le tocaria a esta compra (COM-0043); se usa como sugerencia. */
  suggestedFolio: string;
  /** La preferencia de captura guardada en cookie; el servidor la lee y la manda ya resuelta. */
  capturaConIvaInicial: boolean;
}) {
  const [state, formAction, pending] = useActionState(createPurchase, initialState);
  const nextKeyRef = useRef(1);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const pendingOrderById = useMemo(() => new Map(pendingOrders.map((o) => [o.id, o])), [pendingOrders]);

  // Convierte los renglones pendientes de un pedido abierto en filas precargadas de esta compra:
  // si el pedido pidio una sola presentacion configurada (ej. "1 COSTAL 25 KG"), la reconoce y
  // precarga esa misma presentacion con las piezas pendientes; si no, cae a cantidad libre en la
  // unidad base. Tambien sugiere el precio a partir de la ultima compra registrada de ese producto.
  function rowsFromOrder(order: PendingOrderOption): Row[] {
    return order.items.map((item) => {
      const base = { ...emptyRow(`row-${nextKeyRef.current++}`), productId: item.productId };
      const product = productById.get(item.productId);
      if (!product) return base;

      const candidates = [
        ...(product.presentationUnitQty && product.presentationUnitLabel
          ? [
              {
                id: "legacy",
                label: product.presentationUnitLabel,
                quantity: product.presentationUnitQty,
                unit: product.baseUnit,
              },
            ]
          : []),
        ...product.presentations.map((p) => ({ id: p.id, label: p.label, quantity: p.quantity, unit: p.unit })),
      ];

      const parsed = parseSingleSegmentLabel(item.presentationLabel);
      const matched = parsed ? candidates.find((c) => c.label === parsed.name) : undefined;

      let fill: Partial<Row>;
      try {
        if (!matched) throw new Error("no match");
        const pieceCount = convertQty(item.pending, product.baseUnit, matched.unit).dividedBy(matched.quantity);
        const pieceCountStr = pieceCount.toDecimalPlaces(4).toString();
        fill =
          matched.id === "legacy"
            ? {
                pieceCount: pieceCountStr,
                presentationQty: String(item.pending),
                presentationUnit: product.baseUnit,
                presentationLabel: `${pieceCountStr} ${product.presentationUnitLabel}${pieceCount.equals(1) ? "" : "s"}`,
              }
            : {
                presentationChoiceId: matched.id,
                presentationPieceCount: pieceCountStr,
                presentationQty: String(item.pending),
                presentationUnit: matched.unit,
                presentationLabel: `${pieceCountStr} x ${matched.label}`,
              };
      } catch {
        fill = {
          presentationQty: String(item.pending),
          presentationUnit: product.baseUnit,
          presentationLabel: `${item.pending.toLocaleString("es-MX", { maximumFractionDigits: 2 })} ${UNIT_LABELS[product.baseUnit]}`,
        };
      }

      // El precio sugerido sale de la ultima compra, que se guardo como subtotal; si se esta
      // capturando en bruto hay que volver a ponerle el impuesto para que el renglon diga lo
      // mismo que va a decir el papel.
      const lastPurchase = lastPurchaseByProduct[item.productId];
      const subtotalSugerido = lastPurchase?.unitCostBase
        ? Number(lastPurchase.unitCostBase) * item.pending
        : null;
      const producto = productById.get(item.productId);
      const totalPrice =
        subtotalSugerido === null
          ? ""
          : capturaConIva
            ? new Decimal(
                computeTaxes(subtotalSugerido, {
                  ivaRate: Number(producto?.ivaRate ?? 0) || 0,
                  iepsRate: Number(producto?.iepsRate ?? 0) || 0,
                }).total,
              )
                .toDecimalPlaces(2)
                .toString()
            : subtotalSugerido.toFixed(2);

      return { ...base, ...fill, totalPrice };
    });
  }

  const initialOrder = initialPedidoId ? pendingOrderById.get(initialPedidoId) : undefined;

  /**
   * Como viene escrito el monto que se teclea en cada renglon.
   *
   * Las notas de proveedor casi siempre traen el total con IVA --el papel dice $255.00-- y
   * hasta ahora habia que dividir entre 1.16 antes de capturar. Con esto prendido se teclea
   * lo que dice el papel y Fondo saca el subtotal. Lo que se guarda no cambia: la compra
   * sigue almacenando el subtotal, que es lo que es costo.
   *
   * La eleccion se recuerda en una cookie que lee el servidor, no en localStorage: asi el
   * primer pintado ya sale en el modo correcto. Leerla despues de montar habria dejado un
   * parpadeo y, peor, habria reinterpretado los renglones que vienen de un pedido pendiente.
   *
   * Se declara antes que los renglones porque rowsFromOrder la consulta.
   */
  const [capturaConIva, setCapturaConIva] = useState(capturaConIvaInicial);

  const [rows, setRows] = useState<Row[]>(() =>
    initialOrder && initialOrder.items.length > 0 ? rowsFromOrder(initialOrder) : [emptyRow("row-0")],
  );
  const [supplierId, setSupplierId] = useState(() => initialOrder?.supplierId ?? "");
  const [selectedPedidoId, setSelectedPedidoId] = useState(initialOrder ? initialOrder.id : "");

  function handlePendingOrderChange(orderId: string) {
    setSelectedPedidoId(orderId);
    if (!orderId) return;
    const order = pendingOrderById.get(orderId);
    if (!order) return;
    if (order.supplierId) setSupplierId(order.supplierId);
    setRows(order.items.length > 0 ? rowsFromOrder(order) : [emptyRow(`row-${nextKeyRef.current++}`)]);
  }

  function updateRow(key: string, patch: Partial<Row>) {
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function handleProductChange(key: string, productId: string) {
    const product = productById.get(productId);
    // Si el producto ya tiene una presentacion fija (ej. Botella = 750 ML), la presentacion se
    // autocompleta con la cantidad de piezas: no se usa la sugerencia de la ultima compra, que
    // podria traer texto libre de antes de configurar la presentacion (ej. "1 BOTELLA").
    const suggestion = product?.presentationUnitQty ? undefined : lastPurchaseByProduct[productId];
    updateRow(key, {
      productId,
      presentationLabel: suggestion?.label ?? "",
      presentationQty: suggestion?.qty ?? "",
      presentationUnit: suggestion?.unit ?? product?.baseUnit ?? "ML",
      totalPrice: suggestion?.totalPrice ? aModoActual(suggestion.totalPrice, productId) : "",
      pieceCount: "",
      presentationChoiceId: "",
      presentationPieceCount: "",
      // Las tasas vuelven a las del producto nuevo: lo tecleado era para el producto anterior.
      ivaRateOverride: null,
      iepsRateOverride: null,
    });
  }

  function handlePieceCountChange(key: string, value: string, product: ProductOption) {
    const unitQty = Number(product.presentationUnitQty ?? 0);
    const count = Number(value);
    const computedQty = value && !Number.isNaN(count) ? (count * unitQty).toString() : "";
    updateRow(key, {
      pieceCount: value,
      presentationQty: computedQty,
      presentationUnit: product.baseUnit,
      presentationLabel: value
        ? `${value} ${product.presentationUnitLabel}${count === 1 ? "" : "s"}`
        : "",
    });
  }

  function handlePresentationChoiceChange(key: string, presentationId: string, product: ProductOption) {
    if (!presentationId) {
      updateRow(key, { presentationChoiceId: "", presentationPieceCount: "", presentationQty: "" });
      return;
    }
    const presentation = product.presentations.find((p) => p.id === presentationId);
    if (!presentation) return;
    updateRow(key, {
      presentationChoiceId: presentationId,
      presentationPieceCount: "",
      presentationQty: "",
      presentationUnit: presentation.unit,
      presentationLabel: presentation.label,
    });
  }

  function handlePresentationCountChange(key: string, value: string, product: ProductOption) {
    const row = rows.find((r) => r.key === key);
    const presentation = product.presentations.find((p) => p.id === row?.presentationChoiceId);
    if (!presentation) return;
    const count = Number(value);
    const computedQty =
      value && !Number.isNaN(count) ? (count * Number(presentation.quantity)).toString() : "";
    updateRow(key, {
      presentationPieceCount: value,
      presentationQty: computedQty,
      presentationUnit: presentation.unit,
      presentationLabel: value ? `${value} x ${presentation.label}` : presentation.label,
    });
  }

  function addRow() {
    setRows((prev) => [...prev, emptyRow(`row-${nextKeyRef.current++}`)]);
  }

  function removeRow(key: string) {
    setRows((prev) => (prev.length > 1 ? prev.filter((row) => row.key !== key) : prev));
  }

  function rowPreview(row: Row) {
    const product = productById.get(row.productId);
    if (!product) return null;
    if (UNIT_META[row.presentationUnit].type !== UNIT_META[product.baseUnit].type) return null;
    try {
      const qty = new Decimal(row.presentationQty || 0);
      const price = new Decimal(subtotalDe(row) || 0);
      if (qty.lte(0) || price.lte(0)) return null;
      const grossCost = computeUnitCost(price, qty, row.presentationUnit, product.baseUnit);
      return applyYieldFactor(grossCost, product.yieldPercentage);
    } catch {
      return null;
    }
  }

  /** La tasa que de verdad se va a usar: la tecleada en el renglon, o la del producto. */
  const ratesFor = useCallback(
    (row: Row) => {
      const product = productById.get(row.productId);
      return {
        ivaRate: row.ivaRateOverride ?? product?.ivaRate ?? "0",
        iepsRate: row.iepsRateOverride ?? product?.iepsRate ?? "0",
      };
    },
    [productById],
  );

  /** Las tasas de un renglon como numeros, para las dos conversiones. */
  const tasasDe = useCallback(
    (row: Row) => {
      const rates = ratesFor(row);
      return { ivaRate: Number(rates.ivaRate) || 0, iepsRate: Number(rates.iepsRate) || 0 };
    },
    [ratesFor],
  );

  /**
   * Al prender o apagar el modo, lo ya tecleado se convierte para que el renglon siga
   * diciendo la misma compra. Sin esto, prender el interruptor con $219.83 escrito lo
   * reinterpretaria como bruto y el costo caeria 16% sin que nadie lo haya pedido.
   */
  const convertirFilas = useCallback(
    (aBruto: boolean) => {
      setRows((prev) =>
        prev.map((row) => {
          const n = Number(row.totalPrice);
          if (!row.totalPrice.trim() || !Number.isFinite(n) || n <= 0) return row;
          const rates = tasasDe(row);
          const convertido = aBruto
            ? new Decimal(computeTaxes(n, rates).total)
            : sinImpuestos(n, rates);
          return { ...row, totalPrice: convertido.toDecimalPlaces(2).toString() };
        }),
      );
    },
    [tasasDe],
  );

  function cambiarModo(aBruto: boolean) {
    setCapturaConIva(aBruto);
    convertirFilas(aBruto);
    document.cookie = `comprasConIva=${aBruto ? "1" : "0"}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
  }

  /** Un subtotal sugerido (de la ultima compra o de un pedido), escrito como lo espera el campo. */
  const aModoActual = useCallback(
    (subtotal: string, productId: string): string => {
      if (!capturaConIva || !subtotal.trim()) return subtotal;
      const n = Number(subtotal);
      if (!Number.isFinite(n) || n <= 0) return subtotal;
      const product = productById.get(productId);
      return new Decimal(
        computeTaxes(n, {
          ivaRate: Number(product?.ivaRate ?? 0) || 0,
          iepsRate: Number(product?.iepsRate ?? 0) || 0,
        }).total,
      )
        .toDecimalPlaces(2)
        .toString();
    },
    [capturaConIva, productById],
  );

  /**
   * El subtotal del renglon: lo que se guarda y lo que es costo.
   *
   * Con la captura en bruto prendida, lo tecleado trae impuestos y hay que quitarselos; sin
   * ella, lo tecleado ya es el subtotal y se usa tal cual.
   *
   * No se redondea a dos decimales a proposito. 255 entre 1.16 da 219.8275862, y redondear a
   * 219.83 hace que el total vuelva a dar 255.0028: tres milesimas de mas por renglon que en
   * una factura de treinta renglones se acumulan y pueden pasar la tolerancia del cuadre, que
   * es de cinco centavos. Asi el total calculado da exacto el del papel. De todos modos la
   * columna de la base guarda dos decimales y redondea al insertar, y la pantalla tambien
   * redondea al mostrar, asi que nadie ve el numero largo.
   */
  function subtotalDe(row: Row): string {
    if (!capturaConIva) return row.totalPrice;
    const bruto = Number(row.totalPrice);
    if (!row.totalPrice.trim() || !Number.isFinite(bruto) || bruto <= 0) return row.totalPrice;
    return sinImpuestos(bruto, tasasDe(row)).toString();
  }

  // El papel adjunto. No arma renglones (para eso esta Subir XML o foto): se lee nada mas su
  // total para avisar cuando lo capturado no da lo mismo, y se archiva con la compra.
  const [papel, setPapel] = useState<TotalDelPapel | null>(null);
  // El total del papel es editable aunque lo haya leido la app: una foto borrosa se puede leer
  // mal, y un numero mal leido bloquearia una captura que si estaba bien. Quien tiene el papel
  // enfrente es quien manda.
  const [totalPapel, setTotalPapel] = useState("");
  const [tipoDocumento, setTipoDocumento] = useState("");
  const [nombreDocumento, setNombreDocumento] = useState("");
  const [leyendoPapel, startLectura] = useTransition();

  function elegirDocumento(archivo: File | null) {
    setPapel(null);
    setTotalPapel("");
    if (!archivo) {
      setTipoDocumento("");
      setNombreDocumento("");
      return;
    }
    const esXml = archivo.type.includes("xml") || archivo.name.toLowerCase().endsWith(".xml");
    setTipoDocumento(esXml ? "XML" : "FOTO");
    setNombreDocumento(archivo.name);
    const datos = new FormData();
    datos.set("file", archivo);
    startLectura(async () => {
      const leido = await leerTotalDelPapel(datos);
      setPapel(leido);
      setTotalPapel(leido.total ?? "");
    });
  }

  // El impuesto se calcula renglon por renglon: una compra normal mezcla cosas en 0% y cosas
  // en 16%, y una tasa sola sobre el total seria inventada.
  const totales = useMemo(
    () =>
      sumTaxes(
        rows.map((row) => {
          const rates = ratesFor(row);
          return {
            subtotal: Number(subtotalDe(row)) || 0,
            rates: { ivaRate: Number(rates.ivaRate), iepsRate: Number(rates.iepsRate) },
          };
        }),
      ),
    // subtotalDe se crea en cada render, asi que no puede ir en la lista; lo que de verdad
    // cambia su resultado --el modo de captura y las tasas-- si esta aqui.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, ratesFor, capturaConIva],
  );

  const hasYieldAdjustedRow = rows.some((row) => {
    const product = productById.get(row.productId);
    return !!product && Number(product.yieldPercentage) !== 100;
  });

  const rowsPayload = useMemo(
    () =>
      JSON.stringify(
        rows.map((row) => ({
          productId: row.productId,
          presentationLabel: row.presentationLabel,
          presentationQty: row.presentationQty,
          presentationUnit: row.presentationUnit,
          // Al servidor siempre va el subtotal: lo que cambia es como se teclea, no lo que
          // se guarda.
          totalPrice: subtotalDe(row),
          // Se mandan siempre las dos, tecleadas o no: el servidor guarda lo que se vio en
          // pantalla y no vuelve a consultar el catalogo, que para entonces pudo cambiar.
          ...ratesFor(row),
        })),
      ),
    // subtotalDe se crea en cada render, asi que no puede ir en la lista; lo que de verdad
    // cambia su resultado --el modo de captura y las tasas-- si esta aqui.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, ratesFor, capturaConIva],
  );

  // El total del papel, cuando se adjunto uno. Es contra esto que se compara lo capturado.
  const totalDelPapel = totalPapel.trim() && Number(totalPapel) > 0 ? Number(totalPapel) : null;
  const retenciones = papel?.retenciones ? Number(papel.retenciones) : 0;
  const diferencia = totalDelPapel === null ? null : totales.total - retenciones - totalDelPapel;
  const descuadrado = diferencia !== null && Math.abs(diferencia) > TOLERANCIA_CUADRE;

  return (
    <form action={formAction} onKeyDown={blockEnterSubmit} className="space-y-4">
      <input type="hidden" name="rows" value={rowsPayload} />
      <input type="hidden" name="purchaseOrderId" value={selectedPedidoId} />
      <input type="hidden" name="capturaManual" value="1" />
      <input type="hidden" name="documentoTipo" value={tipoDocumento} />
      <input type="hidden" name="documentoTotal" value={totalPapel} />
      <input type="hidden" name="documentoRetenciones" value={papel?.retenciones ?? ""} />

      {pendingOrders.length > 0 && (
        <div className="space-y-1 rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="pendingOrder" className="text-sm font-medium text-neutral-700">
              Recibir pedido pendiente (opcional)
            </label>
            {selectedPedidoId && (
              <button
                type="button"
                onClick={() => {
                  if (confirm("¿Eliminar este pedido? Esta accion no se puede deshacer.")) {
                    deletePurchaseOrder(selectedPedidoId);
                  }
                }}
                className="text-xs text-red-600 hover:underline"
              >
                Eliminar pedido
              </button>
            )}
          </div>
          <select
            id="pendingOrder"
            value={selectedPedidoId}
            onChange={(e) => handlePendingOrderChange(e.target.value)}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          >
            <option value="">Sin pedido (compra libre)</option>
            {pendingOrders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.folioLabel} - {o.supplierName ?? "Sin proveedor"} ({o.items.length} producto
                {o.items.length === 1 ? "" : "s"} pendiente{o.items.length === 1 ? "" : "s"})
              </option>
            ))}
          </select>
          {selectedPedidoId && (
            <p className="text-xs text-neutral-500">
              Se precargaron los productos pendientes de ese pedido con la cantidad que falta; ajusta
              presentacion, cantidad real y precio de cada uno. Al guardar, el pedido se actualiza con
              lo recibido.
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-3 gap-3 rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
        <div className="space-y-1">
          <label htmlFor="purchaseDate" className="text-sm font-medium text-neutral-700">
            Fecha de compra
          </label>
          <input
            id="purchaseDate"
            name="purchaseDate"
            type="date"
            required
            defaultValue={new Date().toISOString().slice(0, 10)}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="supplierId" className="text-sm font-medium text-neutral-700">
            Proveedor (opcional)
          </label>
          <select
            id="supplierId"
            name="supplierId"
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          >
            <option value="">Sin proveedor</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="invoiceFolio" className="text-sm font-medium text-neutral-700">
            Folio de factura (opcional)
          </label>
          <input
            id="invoiceFolio"
            name="invoiceFolio"
            type="text"
            maxLength={60}
            placeholder={suggestedFolio}
            className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm"
          />
          <p className="text-xs text-neutral-500">
            El folio de la nota o factura del proveedor, para encontrar la compra desde el papel.
            Si lo dejas vacio se guarda {suggestedFolio}.
          </p>
        </div>
      </div>

      <div className="rounded-xl border border-neutral-200 bg-white shadow-sm p-5">
        {/* Como viene escrito el monto del papel. Arriba de los renglones y no escondido en
            una configuracion: cambia lo que significa cada numero que se teclea abajo. */}
        <label className="mb-4 flex w-fit items-center gap-2 rounded-md bg-neutral-50 px-3 py-2 text-sm text-neutral-700">
          <input
            type="checkbox"
            checked={capturaConIva}
            onChange={(e) => cambiarModo(e.target.checked)}
            className="h-4 w-4 rounded border-neutral-300"
          />
          <span>
            Los montos que tecleo <span className="font-medium">traen IVA incluido</span>
          </span>
          <span className="text-xs text-neutral-500">
            {capturaConIva
              ? "Teclea lo que dice el papel; Fondo le quita el impuesto."
              : "Teclea el subtotal, sin impuesto, como viene desglosado en la factura."}
          </span>
        </label>

        <div className="space-y-2">
          <div className={`grid ${GRID_COLS} gap-2 px-1 text-xs font-medium text-neutral-500`}>
            <span></span>
            <span>Producto</span>
            <span>Cantidad</span>
            <span>Unidad</span>
            <span>Impuesto</span>
            <span>{capturaConIva ? "Total con IVA" : "Total sin IVA"}</span>
            <span>Costo resultante</span>
            <span></span>
          </div>

          {rows.map((row, index) => {
            const product = productById.get(row.productId);
            const preview = rowPreview(row);
            const incompatible =
              !!product && UNIT_META[row.presentationUnit].type !== UNIT_META[product.baseUnit].type;
            const yieldAdjusted = !!product && Number(product.yieldPercentage) !== 100;

            let costCell: ReactNode;
            if (!product) {
              costCell = <span className="text-neutral-300">-</span>;
            } else if (incompatible) {
              costCell = (
                <span
                  className="text-red-600"
                  title={`La unidad de la presentacion no es compatible con la unidad base del producto (${UNIT_LABELS[product.baseUnit]}).`}
                >
                  Unidad incompatible
                </span>
              );
            } else if (preview) {
              costCell = (
                <span className="text-neutral-700">
                  {formatMoney(preview.toNumber(), 4)} / {UNIT_LABELS[product.baseUnit]}
                  {yieldAdjusted && (
                    <span className="text-amber-600"> (rinde {Number(product.yieldPercentage)}%)</span>
                  )}
                </span>
              );
            } else {
              costCell = <span className="text-neutral-300">-</span>;
            }

            return (
              <div key={row.key} className={`grid ${GRID_COLS} items-start gap-2 rounded-md px-1 py-1`}>
                <span className="text-xs text-neutral-400">{index + 1}</span>

                <SearchableSelect
                  name={`productId-${row.key}`}
                  options={products.map((p) => ({ id: p.id, label: `${p.name} (${UNIT_LABELS[p.baseUnit]})` }))}
                  value={row.productId}
                  onChange={(id) => handleProductChange(row.key, id)}
                  placeholder="Buscar producto..."
                />

                <div className="space-y-1">
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={row.presentationQty}
                    onChange={(e) =>
                      updateRow(row.key, {
                        presentationQty: e.target.value,
                        presentationLabel: e.target.value
                          ? `${e.target.value} ${UNIT_LABELS[row.presentationUnit]}`
                          : "",
                        pieceCount: "",
                        presentationChoiceId: "",
                        presentationPieceCount: "",
                      })
                    }
                    placeholder="900"
                    className="w-full rounded-md border border-neutral-200 px-2 py-2 text-sm"
                  />
                  {product?.presentationUnitQty && (
                    <div className="flex items-center gap-1 text-xs text-neutral-500">
                      <span>o</span>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={row.pieceCount}
                        onChange={(e) => handlePieceCountChange(row.key, e.target.value, product)}
                        placeholder="1"
                        className="w-14 rounded border border-neutral-200 px-1 py-0.5 text-xs"
                      />
                      <span>{product.presentationUnitLabel}(s)</span>
                    </div>
                  )}
                  {!!product?.presentations.length && (
                    <div className="flex items-center gap-1 text-xs text-neutral-500">
                      <span>o</span>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={row.presentationPieceCount}
                        onChange={(e) => handlePresentationCountChange(row.key, e.target.value, product)}
                        placeholder="1"
                        disabled={!row.presentationChoiceId}
                        className="w-12 rounded border border-neutral-200 px-1 py-0.5 text-xs disabled:bg-neutral-50"
                      />
                      <select
                        value={row.presentationChoiceId}
                        onChange={(e) => handlePresentationChoiceChange(row.key, e.target.value, product)}
                        className="rounded border border-neutral-200 px-1 py-0.5 text-xs"
                      >
                        <option value="">Presentacion...</option>
                        {product.presentations.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <select
                  value={row.presentationUnit}
                  onChange={(e) => updateRow(row.key, { presentationUnit: e.target.value as UnitValue })}
                  className="w-full rounded-md border border-neutral-200 px-2 py-2 text-sm"
                >
                  {UNITS.map((unit) => (
                    <option
                      key={unit}
                      value={unit}
                      disabled={!!product && UNIT_META[unit].type !== UNIT_META[product.baseUnit].type}
                    >
                      {UNIT_LABELS[unit]}
                    </option>
                  ))}
                </select>

                {/* La tasa se puede corregir aqui mismo: viene del producto, pero una factura
                    puede traer otra cosa y no hay por que irse a editar el catalogo. */}
                <div className="space-y-1">
                  <label className="flex items-center gap-1">
                    <input
                      type="number"
                      step="any"
                      min="0"
                      max="100"
                      value={ratesFor(row).ivaRate}
                      onChange={(e) => updateRow(row.key, { ivaRateOverride: e.target.value })}
                      className="w-full rounded-md border border-neutral-200 px-1.5 py-2 text-right text-sm tabular-nums"
                      title="IVA de este renglon, en por ciento"
                    />
                    <span className="text-xs text-neutral-400">%</span>
                  </label>
                  {/* Se muestra si el producto lo causa o si ya se toco el campo: medirlo con
                      el valor actual hacia que el renglon desapareciera al borrar el numero. */}
                  {(row.iepsRateOverride !== null ||
                    Number(productById.get(row.productId)?.iepsRate ?? 0) > 0) && (
                    <label className="flex items-center gap-1" title="IEPS de este renglon, en por ciento">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        max="100"
                        value={ratesFor(row).iepsRate}
                        onChange={(e) => updateRow(row.key, { iepsRateOverride: e.target.value })}
                        className="w-full rounded-md border border-neutral-200 px-1.5 py-1 text-right text-xs tabular-nums text-neutral-600"
                      />
                      <span className="text-[10px] text-neutral-400">IEPS</span>
                    </label>
                  )}
                </div>

                <div className="relative">
                  <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-sm text-neutral-400">
                    $
                  </span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={row.totalPrice}
                    onChange={(e) => updateRow(row.key, { totalPrice: e.target.value })}
                    placeholder={capturaConIva ? "34.80" : "30"}
                    className="w-full rounded-md border border-neutral-200 py-2 pl-5 pr-2 text-sm font-medium"
                  />
                </div>

                <div className="text-sm leading-tight">{costCell}</div>

                {rows.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => removeRow(row.key)}
                    className="text-neutral-400 hover:text-red-600"
                    title="Quitar producto"
                  >
                    ✕
                  </button>
                ) : (
                  <span />
                )}
              </div>
            );
          })}
        </div>

        {hasYieldAdjustedRow && (
          <p className="mt-3 text-xs text-amber-600">
            El aviso &quot;rinde X%&quot; indica que ese producto tiene merma configurada: el costo
            resultante ya esta dividido entre ese rendimiento y no solo entre el precio pagado.
          </p>
        )}

        <div className="mt-3 flex flex-wrap justify-end gap-x-5 gap-y-1 border-t border-neutral-100 pt-3 text-sm text-neutral-700">
          {/* El subtotal es lo que se costea; el total con impuestos es contra lo que se cuadra
              el papel del proveedor. Los dos se ven solo cuando hay impuesto de por medio. */}
          <p>
            Subtotal: <strong className="text-base">{formatMoney(totales.subtotal)}</strong>
          </p>
          {totales.ieps !== 0 && <p className="text-neutral-500">IEPS: {formatMoney(totales.ieps)}</p>}
          {totales.iva !== 0 && <p className="text-neutral-500">IVA: {formatMoney(totales.iva)}</p>}
          {totales.total !== totales.subtotal && (
            <p>
              Total con impuestos:{" "}
              <strong className="text-base">{formatMoney(totales.total)}</strong>
            </p>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={addRow}
        className="rounded-md border border-neutral-200 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 shadow-xs transition-colors hover:border-neutral-300 hover:bg-neutral-50"
      >
        + Agregar otro producto
      </button>

      <div
        className={`space-y-3 rounded-xl border bg-white p-5 shadow-sm ${
          descuadrado ? "border-amber-300" : "border-neutral-200"
        }`}
      >
        <div className="space-y-1">
          <label htmlFor="documento" className="text-sm font-medium text-neutral-700">
            Foto de la nota o XML de la factura (opcional)
          </label>
          <input
            id="documento"
            name="documento"
            type="file"
            accept="image/jpeg,image/png,image/webp,.xml,text/xml,application/xml"
            onChange={(e) => elegirDocumento(e.target.files?.[0] ?? null)}
            className="block w-full text-sm text-neutral-600 file:mr-3 file:rounded-md file:border file:border-neutral-200 file:bg-neutral-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-neutral-700"
          />
          <p className="text-xs text-neutral-500">
            Se guarda con la compra para poder volver a verlo, y se compara su total contra lo
            que capturaste. Para que la app llene los renglones sola, usa{" "}
            <Link href="/purchases/import" className="font-medium text-brand-600 hover:underline">
              Subir XML o foto
            </Link>
            .
          </p>
        </div>

        {leyendoPapel && (
          <p className="text-sm text-neutral-500">Leyendo {nombreDocumento}...</p>
        )}

        {papel?.error && !leyendoPapel && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
            {papel.error} El papel se guarda igual con la compra.
          </p>
        )}

        {tipoDocumento && !leyendoPapel && (
          <div className="space-y-1">
            <label htmlFor="totalPapel" className="text-sm font-medium text-neutral-700">
              Total que dice el papel
            </label>
            <input
              id="totalPapel"
              type="number"
              step="0.01"
              min="0"
              inputMode="decimal"
              value={totalPapel}
              onChange={(e) => setTotalPapel(e.target.value)}
              placeholder="0.00"
              className="w-40 rounded-md border border-neutral-200 px-3 py-2 text-sm tabular-nums shadow-xs focus:border-neutral-400 focus:outline-none"
            />
            <p className="text-xs text-neutral-500">
              {papel?.total
                ? "Lo leyo la app del papel. Corrigelo si no es lo que dice."
                : "Escribe el total del papel para que la app compare tu captura contra el."}
            </p>
          </div>
        )}

        {totalDelPapel !== null && !leyendoPapel && (
          <div
            className={`rounded-lg border p-3 text-sm ${
              descuadrado ? "border-amber-300 bg-amber-50 text-amber-900" : "border-emerald-200 bg-emerald-50 text-emerald-900"
            }`}
          >
            <p>
              El papel dice <strong>{formatMoney(totalDelPapel)}</strong> y tu captura da{" "}
              <strong>{formatMoney(totales.total - retenciones)}</strong>.
            </p>
            <p className="mt-0.5 font-medium">
              {descuadrado
                ? `Hay una diferencia de ${formatMoney(Math.abs(diferencia ?? 0))}: revisa los renglones, no se puede guardar asi.`
                : "Cuadra con el papel."}
            </p>
          </div>
        )}
      </div>

      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}

      <div className="flex items-center gap-3 pt-2">
        <button
          type="submit"
          disabled={pending || leyendoPapel || descuadrado}
          className="rounded-md bg-neutral-900 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50"
        >
          {pending ? "Guardando..." : rows.length > 1 ? `Guardar ${rows.length} compras` : "Guardar compra"}
        </button>
        <Link href="/purchases" className="text-sm text-neutral-500 hover:underline">
          Cancelar
        </Link>
      </div>
    </form>
  );
}
