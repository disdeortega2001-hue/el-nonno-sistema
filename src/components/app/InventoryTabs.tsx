import { useMemo, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowDownUp, CalendarClock, Plus, RotateCcw, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Segmented } from "@/components/app/ui-bits";
import { IconBadge } from "@/components/app/ModernIcons";
import { CategoryImage } from "@/components/app/CategoryImage";
import {
  api,
  movementsQuery,
  purchasesQuery,
  useDbMutation,
  type Category,
  type Product,
} from "@/lib/db";
import { fmtDate, fmtDateTime, fmtNum, fmtQty, localDay, parseAmount, round2 } from "@/lib/format";
import { isComboProduct, round3 } from "@/lib/pricing";
import { cn } from "@/lib/utils";

export type MoveFilter = "all" | "compra" | "venta" | "ajuste" | "merma" | "anulacion";

interface QuickDraft {
  stock?: string;
  min_stock?: string;
  cost?: string;
  price_detal?: string;
  price_mayor?: string;
}

const BAKERY_REASON_PRESETS = [
  "Horneo / Producción del día",
  "Conteo físico",
  "Merma / Pan del día",
  "Empaque roto / dañado",
  "Consumo interno",
];

export function QuickLoadPanel({
  products,
  categories,
  q,
  cat,
  statusFilter,
  hasFilters,
  onResetFilters,
  onNewProduct,
  showCosts,
}: {
  products: Product[];
  categories: Category[];
  q: string;
  cat: string;
  statusFilter: "active" | "inactive" | "all";
  hasFilters: boolean;
  onResetFilters: () => void;
  onNewProduct: () => void;
  showCosts: boolean;
}) {
  const [drafts, setDrafts] = useState<Record<string, QuickDraft>>({});
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const cargaProducts = useMemo(() => {
    const s = q.trim().toLowerCase();
    return products.filter((p) => {
      if (isComboProduct(p)) return false;
      if (statusFilter === "active" && !p.active) return false;
      if (statusFilter === "inactive" && p.active) return false;
      if (cat !== "all" && p.category_id !== cat) return false;
      if (!s) return true;
      return (
        p.name.toLowerCase().includes(s) ||
        p.code.toLowerCase().includes(s) ||
        (p.meta?.brand?.toLowerCase().includes(s) ?? false) ||
        (p.meta?.barcode?.toLowerCase().includes(s) ?? false)
      );
    });
  }, [products, q, cat, statusFilter]);

  const dirtyItems = useMemo(
    () =>
      Object.entries(drafts)
        .map(([id, draft]) => ({ product: products.find((p) => p.id === id), draft }))
        .filter(
          (x): x is { product: Product; draft: QuickDraft } =>
            Boolean(x.product) && Object.values(x.draft).some((v) => v !== undefined),
        ),
    [drafts, products],
  );

  const saveBatch = useDbMutation(async (items: { product: Product; draft: QuickDraft }[]) => {
    for (const { product, draft } of items) {
      if (draft.stock !== undefined) {
        const nextStock = Math.max(0, round3(parseAmount(draft.stock)));
        const delta = round3(nextStock - Number(product.stock));
        if (Math.abs(delta) > 0.0001) {
          await api.adjustStock({
            productId: product.id,
            qty: delta,
            kind: "ajuste",
            reason: "Carga manual / conteo físico",
          });
        }
      }
      const patch: Record<string, unknown> = { id: product.id };
      let hasPriceChange = false;
      if (draft.min_stock !== undefined) {
        patch["min_stock"] = Math.max(0, round3(parseAmount(draft.min_stock)));
        hasPriceChange = true;
      }
      if (showCosts && draft.cost !== undefined) {
        patch["cost"] = round2(parseAmount(draft.cost));
        hasPriceChange = true;
      }
      if (draft.price_detal !== undefined) {
        patch["price_detal"] = round2(parseAmount(draft.price_detal));
        hasPriceChange = true;
      }
      if (draft.price_mayor !== undefined) {
        patch["price_mayor"] = round2(parseAmount(draft.price_mayor));
        hasPriceChange = true;
      }
      if (hasPriceChange) {
        await api.upsert("products", patch);
      }
    }
  });

  function setDraftField(productId: string, field: keyof QuickDraft, value: string) {
    setDrafts((prev) => ({
      ...prev,
      [productId]: { ...(prev[productId] ?? {}), [field]: value },
    }));
  }

  async function applyBatchSave() {
    if (dirtyItems.length === 0) return;
    try {
      await saveBatch.mutateAsync(dirtyItems);
      setDrafts({});
      toast.success(
        `${dirtyItems.length} ${dirtyItems.length === 1 ? "producto actualizado" : "productos actualizados"}.`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/25 px-4 py-3 sm:px-5">
        <p className="text-xs text-muted-foreground sm:text-sm">
          Edita cantidades (horneo del día o conteo físico) y precios de varios productos a la vez.
        </p>
        <div className="flex items-center gap-2">
          {dirtyItems.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => setDrafts({})}>
              Descartar
            </Button>
          )}
          <Button
            variant="accent"
            size="sm"
            disabled={dirtyItems.length === 0 || saveBatch.isPending}
            onClick={applyBatchSave}
          >
            <Save className="h-4 w-4" />
            {saveBatch.isPending ? "Guardando…" : `Guardar cambios (${dirtyItems.length})`}
          </Button>
        </div>
      </div>

      {cargaProducts.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <IconBadge icon={Save} tone="amber" size="lg" className="mb-3" />
          <p className="text-base font-semibold text-foreground">No hay productos para editar</p>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Limpia los filtros o registra un nuevo producto para comenzar a cargar tu inventario.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {hasFilters && (
              <Button variant="outline" size="sm" onClick={onResetFilters}>
                <RotateCcw className="h-4 w-4" /> Limpiar filtros
              </Button>
            )}
            <Button variant="accent" size="sm" onClick={onNewProduct}>
              <Plus className="h-4 w-4" /> Registrar producto
            </Button>
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 sm:px-5">Producto</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Stock físico</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Mínimo</th>
                {showCosts && (
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">Costo ($)</th>
                )}
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Detal ($)</th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap sm:px-5">Mayor ($)</th>
              </tr>
            </thead>
            <tbody>
              {cargaProducts.map((p) => {
                const c = catById.get(p.category_id ?? "");
                const d = drafts[p.id] ?? {};
                const modified = Object.values(d).some((v) => v !== undefined);
                return (
                  <tr
                    key={p.id}
                    className={cn(
                      "border-t transition-colors",
                      modified ? "bg-accent/10" : "hover:bg-muted/35",
                    )}
                  >
                    <td className="min-w-[220px] px-4 py-2.5 sm:px-5">
                      <div className="flex items-center gap-3">
                        <CategoryImage category={c} className="h-9 w-9 shrink-0 rounded-xl" />
                        <div className="min-w-0">
                          <p className="font-semibold leading-snug text-foreground">{p.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {p.code} · {p.unit}
                            {p.meta?.brand ? ` · ${p.meta.brand}` : ""}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <Input
                        inputMode="decimal"
                        className="ml-auto h-9 w-24 text-right tabular sm:w-28"
                        value={d.stock ?? fmtQty(p.stock)}
                        onChange={(e) => setDraftField(p.id, "stock", e.target.value)}
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <Input
                        inputMode="decimal"
                        className="ml-auto h-9 w-24 text-right tabular"
                        value={d.min_stock ?? fmtQty(p.min_stock)}
                        onChange={(e) => setDraftField(p.id, "min_stock", e.target.value)}
                      />
                    </td>
                    {showCosts && (
                      <td className="px-3 py-2.5">
                        <Input
                          inputMode="decimal"
                          className="ml-auto h-9 w-24 text-right tabular sm:w-28"
                          value={d.cost ?? fmtNum(p.cost)}
                          onChange={(e) => setDraftField(p.id, "cost", e.target.value)}
                        />
                      </td>
                    )}
                    <td className="px-3 py-2.5">
                      <Input
                        inputMode="decimal"
                        className="ml-auto h-9 w-24 text-right tabular sm:w-28"
                        value={d.price_detal ?? fmtNum(p.price_detal)}
                        onChange={(e) => setDraftField(p.id, "price_detal", e.target.value)}
                      />
                    </td>
                    <td className="px-4 py-2.5 sm:px-5">
                      <Input
                        inputMode="decimal"
                        className="ml-auto h-9 w-24 text-right tabular sm:w-28"
                        value={d.price_mayor ?? fmtNum(p.price_mayor)}
                        onChange={(e) => setDraftField(p.id, "price_mayor", e.target.value)}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function MovementsPanel({
  products,
  q,
  moveFilter,
  onMoveFilterChange,
  hasFilters,
  onResetFilters,
}: {
  products: Product[];
  q: string;
  moveFilter: MoveFilter;
  onMoveFilterChange: (f: MoveFilter) => void;
  hasFilters: boolean;
  onResetFilters: () => void;
}) {
  const { data: movements = [] } = useQuery(movementsQuery);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const [visibleLimit, setVisibleLimit] = useState(30);

  const filteredMovements = useMemo(() => {
    const s = q.trim().toLowerCase();
    return movements.filter((m) => {
      if (moveFilter !== "all" && m.kind !== moveFilter) return false;
      if (!s) return true;
      const p = productById.get(m.product_id);
      return (
        (p?.name.toLowerCase().includes(s) ?? false) ||
        (p?.code.toLowerCase().includes(s) ?? false) ||
        (m.reason?.toLowerCase().includes(s) ?? false) ||
        (m.ref?.toLowerCase().includes(s) ?? false)
      );
    });
  }, [movements, moveFilter, q, productById]);

  const filterOptions: { value: MoveFilter; label: string }[] = [
    { value: "all", label: "Todos" },
    { value: "compra", label: "Compras" },
    { value: "venta", label: "Ventas" },
    { value: "ajuste", label: "Ajustes" },
    { value: "merma", label: "Mermas" },
    { value: "anulacion", label: "Anulaciones" },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/20 px-4 py-3 sm:px-5">
        <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border bg-muted/60 p-1">
          {filterOptions.map((opt) => {
            const active = moveFilter === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => onMoveFilterChange(opt.value)}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs font-semibold transition-all",
                  active
                    ? "bg-panel text-panel-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-card/70 hover:text-foreground",
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <span className="text-xs text-muted-foreground tabular">
          <b className="text-foreground">{filteredMovements.length}</b> movimientos
        </span>
      </div>

      {filteredMovements.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <IconBadge icon={ArrowDownUp} tone="info" size="lg" className="mb-3" />
          <p className="text-base font-semibold text-foreground">Sin movimientos registrados</p>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            {hasFilters
              ? "Ningún movimiento coincide con tu búsqueda o filtro actual."
              : "Las compras, ventas, producciones y mermas aparecerán aquí."}
          </p>
          {hasFilters && (
            <Button variant="outline" size="sm" className="mt-4" onClick={onResetFilters}>
              <RotateCcw className="h-4 w-4" /> Limpiar filtros
            </Button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 whitespace-nowrap sm:px-5">Fecha</th>
                <th className="px-4 py-2.5">Producto</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Tipo</th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap">Cantidad</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Ref.</th>
                <th className="px-4 py-2.5 sm:px-5">Motivo</th>
              </tr>
            </thead>
            <tbody>
              {filteredMovements.slice(0, visibleLimit).map((m) => {
                const p = productById.get(m.product_id);
                const pos = Number(m.qty) >= 0;
                return (
                  <tr key={m.id} className="border-t transition-colors hover:bg-muted/35">
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground tabular sm:px-5">
                      {fmtDateTime(m.created_at)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-foreground">
                      {p?.name ?? "Producto"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <Badge
                        variant={
                          m.kind === "merma" ? "danger" : m.kind === "compra" ? "success" : "info"
                        }
                        className="capitalize"
                      >
                        {m.kind}
                      </Badge>
                    </td>
                    <td
                      className={cn(
                        "whitespace-nowrap px-4 py-3 text-right font-bold tabular",
                        pos ? "text-success" : "text-destructive",
                      )}
                    >
                      {pos ? `+${fmtQty(m.qty)}` : fmtQty(m.qty)} {p?.unit ?? ""}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                      {m.ref || "—"}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground sm:px-5">{m.reason || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filteredMovements.length > visibleLimit && (
            <div className="flex justify-center border-t bg-muted/15 px-4 py-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setVisibleLimit((n) => n + 30)}
              >
                Ver más ({filteredMovements.length - visibleLimit} restantes)
              </Button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

export function ExpiryPanel({
  products,
  q,
  canReadPurchases,
  hasFilters,
  onResetFilters,
  onMerma,
}: {
  products: Product[];
  q: string;
  canReadPurchases: boolean;
  hasFilters: boolean;
  onResetFilters: () => void;
  onMerma: (p: Product) => void;
}) {
  const { data: purchases = [] } = useQuery({
    ...purchasesQuery,
    enabled: canReadPurchases,
  });
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const today = localDay();
  const in30 = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return localDay(d);
  }, []);

  const expiryLots = useMemo(() => {
    const lots: {
      purchaseId: string;
      number: string;
      supplier: string;
      productId: string;
      name: string;
      code: string;
      qtyUnits: number;
      expiry: string;
    }[] = [];
    for (const p of products) {
      if (!p.active || !p.meta?.expiryDate) continue;
      lots.push({
        purchaseId: `prod-${p.id}`,
        number: "Producto",
        supplier: "Ficha del producto",
        productId: p.id,
        name: p.name,
        code: p.code,
        qtyUnits: Number(p.stock),
        expiry: p.meta.expiryDate,
      });
    }
    for (const pu of purchases) {
      if (pu.status === "anulada") continue;
      for (const it of pu.items ?? []) {
        if (!it.expiry) continue;
        lots.push({
          purchaseId: pu.id,
          number: pu.number,
          supplier: pu.supplier_name,
          productId: it.product_id,
          name: it.name,
          code: it.code,
          qtyUnits: Number(it.packs) * Number(it.units_per_pack),
          expiry: it.expiry,
        });
      }
    }
    return lots.sort((a, b) => a.expiry.localeCompare(b.expiry));
  }, [products, purchases]);

  const filteredExpiryLots = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return expiryLots;
    return expiryLots.filter(
      (l) =>
        l.name.toLowerCase().includes(s) ||
        l.code.toLowerCase().includes(s) ||
        l.supplier.toLowerCase().includes(s) ||
        l.number.toLowerCase().includes(s),
    );
  }, [expiryLots, q]);

  if (filteredExpiryLots.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
        <IconBadge icon={CalendarClock} tone="warning" size="lg" className="mb-3" />
        <p className="text-base font-semibold text-foreground">
          Sin fechas de vencimiento registradas
        </p>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">
          {hasFilters
            ? "Ningún lote coincide con la búsqueda actual."
            : "Cuando registres productos o compras con fecha de vencimiento, aparecerán aquí ordenados por urgencia."}
        </p>
        {hasFilters && (
          <Button variant="outline" size="sm" className="mt-4" onClick={onResetFilters}>
            <RotateCcw className="h-4 w-4" /> Limpiar filtros
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
          <tr>
            <th className="px-4 py-2.5 whitespace-nowrap sm:px-5">Vence</th>
            <th className="px-4 py-2.5">Producto</th>
            <th className="px-4 py-2.5">Compra / Proveedor</th>
            <th className="px-4 py-2.5 text-right whitespace-nowrap">Cantidad lote</th>
            <th className="px-4 py-2.5 text-right whitespace-nowrap">Estado</th>
            <th className="px-4 py-2.5 text-right whitespace-nowrap sm:px-5">Acción</th>
          </tr>
        </thead>
        <tbody>
          {filteredExpiryLots.map((l, idx) => {
            const expired = l.expiry < today;
            const soon = !expired && l.expiry <= in30;
            const p = productById.get(l.productId);
            return (
              <tr
                key={`${l.purchaseId}-${l.productId}-${idx}`}
                className="border-t transition-colors hover:bg-muted/35"
              >
                <td className="whitespace-nowrap px-4 py-3 font-semibold tabular sm:px-5">
                  {fmtDate(l.expiry + "T12:00:00")}
                </td>
                <td className="px-4 py-3">
                  <p className="font-semibold text-foreground">{l.name}</p>
                  <p className="text-xs text-muted-foreground">{l.code}</p>
                </td>
                <td className="px-4 py-3 text-muted-foreground">
                  {l.number} · {l.supplier}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right tabular">
                  {fmtQty(l.qtyUnits)} {p?.unit ?? ""}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right">
                  {expired ? (
                    <Badge variant="danger">
                      <AlertTriangle className="mr-1 h-3 w-3" /> Vencido
                    </Badge>
                  ) : soon ? (
                    <Badge variant="warning">Por vencer</Badge>
                  ) : (
                    <Badge variant="success">Vigente</Badge>
                  )}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right sm:px-5">
                  {p && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive"
                      onClick={() => onMerma(p)}
                    >
                      Dar de baja
                    </Button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function StockAdjustDialog({
  product,
  initialKind = "ajuste",
  onClose,
}: {
  product: Product | null;
  initialKind?: "ajuste" | "merma";
  onClose: () => void;
}) {
  const [adjKind, setAdjKind] = useState<"ajuste" | "merma">(initialKind);
  const [adjDir, setAdjDir] = useState<"add" | "sub">(initialKind === "merma" ? "sub" : "add");
  const [adjQty, setAdjQty] = useState("");
  const [adjReason, setAdjReason] = useState("");

  const adjust = useDbMutation(api.adjustStock);

  // Sync kind when reopened for a different product/action
  const activeKey = product ? `${product.id}:${initialKind}` : "";
  const [lastKey, setLastKey] = useState("");
  if (activeKey && activeKey !== lastKey) {
    setLastKey(activeKey);
    setAdjKind(initialKind);
    setAdjDir(initialKind === "merma" ? "sub" : "add");
    setAdjQty("");
    setAdjReason("");
  }

  async function submitAdjust(e: FormEvent) {
    e.preventDefault();
    if (!product) return;
    const n = parseAmount(adjQty);
    if (n <= 0) {
      toast.error("Indica una cantidad mayor a cero.");
      return;
    }
    const delta = adjKind === "merma" || adjDir === "sub" ? -n : n;
    try {
      await adjust.mutateAsync({
        productId: product.id,
        qty: round3(delta),
        kind: adjKind,
        reason: adjReason.trim() || (adjKind === "merma" ? "Merma" : "Ajuste manual"),
      });
      toast.success(
        adjKind === "merma" ? "Merma registrada en inventario" : "Ajuste de inventario aplicado",
      );
      setLastKey("");
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <Dialog open={!!product} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="page-title text-3xl">
            {adjKind === "merma" ? "Registrar merma" : "Ajustar inventario"}
          </DialogTitle>
        </DialogHeader>
        {product && (
          <form onSubmit={submitAdjust} className="space-y-4">
            <div className="rounded-xl bg-muted/60 p-3 text-sm">
              <p className="font-semibold">{product.name}</p>
              <p className="text-xs text-muted-foreground">
                Stock actual:{" "}
                <b className="tabular">
                  {fmtQty(product.stock)} {product.unit}
                </b>
              </p>
            </div>

            <Segmented<"ajuste" | "merma">
              value={adjKind}
              onChange={(v) => {
                setAdjKind(v);
                if (v === "merma") setAdjDir("sub");
              }}
              options={[
                { value: "ajuste", label: "Ajuste / producción" },
                { value: "merma", label: "Merma / pérdida" },
              ]}
            />

            {adjKind === "ajuste" && (
              <Segmented<"add" | "sub">
                value={adjDir}
                onChange={setAdjDir}
                options={[
                  { value: "add", label: "Sumar (+)" },
                  { value: "sub", label: "Restar (-)" },
                ]}
              />
            )}

            <div className="space-y-1">
              <Label htmlFor="adjQty">Cantidad ({product.unit})</Label>
              <Input
                id="adjQty"
                required
                inputMode="decimal"
                placeholder="0"
                className="tabular"
                value={adjQty}
                onChange={(e) => setAdjQty(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="adjReason">Motivo</Label>
              <div className="flex flex-wrap gap-1.5">
                {BAKERY_REASON_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAdjReason(preset)}
                    className={cn(
                      "rounded-lg border px-2 py-0.5 text-[11px] font-medium transition-colors",
                      adjReason === preset
                        ? "border-panel bg-panel text-panel-foreground"
                        : "bg-background text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <Textarea
                id="adjReason"
                required
                rows={2}
                placeholder={
                  adjKind === "merma"
                    ? "Ej. Pan del día, empaque roto…"
                    : "Ej. Horneo del día, conteo físico…"
                }
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancelar
              </Button>
              <Button
                type="submit"
                variant={adjKind === "merma" ? "destructive" : "accent"}
                disabled={adjust.isPending}
              >
                {adjust.isPending
                  ? "Guardando…"
                  : adjKind === "merma"
                    ? "Registrar merma"
                    : "Aplicar ajuste"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
