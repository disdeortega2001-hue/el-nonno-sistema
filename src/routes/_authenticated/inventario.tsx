import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowDownUp,
  Boxes,
  CalendarClock,
  Check,
  Download,
  Layers,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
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
import { PageHeader, Segmented, StatCard } from "@/components/app/ui-bits";
import { IconBadge, type IconTone } from "@/components/app/ModernIcons";
import { ensureAll, pageHead, RouteError, RouteNotFound } from "@/components/app/route-bits";
import { CategoryPanel, useCollapsedPanel } from "@/components/app/CategoryPanel";
import { CategoryImage } from "@/components/app/CategoryImage";
import { ConfirmButton } from "@/components/app/ConfirmButton";
import { ProductFormDialog } from "@/components/app/ProductFormDialog";
import { CatalogoProductos } from "@/components/app/CatalogoProductos";
import {
  api,
  categoriesQuery,
  movementsQuery,
  productsQuery,
  purchasesQuery,
  salesDocsQuery,
  settingsQuery,
  useDbMutation,
  type Product,
} from "@/lib/db";
import {
  fmtDate,
  fmtDateTime,
  fmtNum,
  fmtQty,
  fmtUsd,
  localDay,
  parseAmount,
  round2,
} from "@/lib/format";
import {
  comboStockAvailable,
  isComboProduct,
  reservedByProduct,
  round3,
  stockBreakdown,
} from "@/lib/pricing";
import { downloadCsv, escapeHtml, printHtml } from "@/lib/print";
import { cn } from "@/lib/utils";
import logo from "@/assets/nonno-logo.webp";

export const Route = createFileRoute("/_authenticated/inventario")({
  head: () =>
    pageHead(
      "Inventario",
      "Gestión CRUD de productos, carga manual rápida, ajustes, mermas y vencimientos.",
    ),
  loader: ({ context }) =>
    ensureAll(context.queryClient, [
      settingsQuery,
      productsQuery,
      categoriesQuery,
      movementsQuery,
      purchasesQuery,
      salesDocsQuery,
    ]),
  component: Inventario,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

type Tab = "existencias" | "carga" | "movimientos" | "vencimientos" | "catalogo";
type MoveFilter = "all" | "compra" | "venta" | "ajuste" | "merma" | "anulacion";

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

const INV_TABS: {
  id: Tab;
  label: string;
  icon: typeof Boxes;
  tone: IconTone;
}[] = [
  { id: "existencias", label: "Existencias", icon: Boxes, tone: "navy" },
  { id: "carga", label: "Carga rápida", icon: Save, tone: "amber" },
  { id: "movimientos", label: "Movimientos", icon: ArrowDownUp, tone: "info" },
  { id: "vencimientos", label: "Vencimientos", icon: CalendarClock, tone: "warning" },
  { id: "catalogo", label: "Catálogo", icon: Layers, tone: "success" },
];

function Inventario() {
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const { data: products } = useSuspenseQuery(productsQuery);
  const { data: categories } = useSuspenseQuery(categoriesQuery);
  const { data: movements } = useSuspenseQuery(movementsQuery);
  const { data: purchases } = useSuspenseQuery(purchasesQuery);
  const { data: docs } = useSuspenseQuery(salesDocsQuery);
  const rate = Number(settings.rate);

  const [tab, setTab] = useState<Tab>("existencias");
  const [cat, setCat] = useState("all");
  const panel = useCollapsedPanel("inventario-categorias");
  const [existView, setExistView] = useState<"tarjetas" | "tabla">("tarjetas");
  const [q, setQ] = useState("");
  const [onlyLow, setOnlyLow] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"active" | "inactive" | "all">("active");
  const [moveFilter, setMoveFilter] = useState<MoveFilter>("all");

  const [editingProduct, setEditingProduct] = useState<Product | "new" | null>(null);
  const [adjusting, setAdjusting] = useState<Product | null>(null);
  const [adjKind, setAdjKind] = useState<"ajuste" | "merma">("ajuste");
  const [adjDir, setAdjDir] = useState<"add" | "sub">("add");
  const [adjQty, setAdjQty] = useState("");
  const [adjReason, setAdjReason] = useState("");

  const [drafts, setDrafts] = useState<Record<string, QuickDraft>>({});

  const adjust = useDbMutation(api.adjustStock);
  const deleteProduct = useDbMutation((id: string) => api.remove("products", id));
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
      if (draft.cost !== undefined) {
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

  const reserved = useMemo(() => reservedByProduct(docs, products), [docs, products]);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const activeProducts = useMemo(
    () => products.filter((p) => p.active && !isComboProduct(p)),
    [products],
  );
  const totalCost = round2(
    activeProducts.reduce((s, p) => s + Number(p.stock) * Number(p.cost), 0),
  );
  const totalRetail = round2(
    activeProducts.reduce((s, p) => s + Number(p.stock) * Number(p.price_detal), 0),
  );
  const lowCount = activeProducts.filter(
    (p) => Number(p.stock) - (reserved.get(p.id) ?? 0) <= Number(p.min_stock),
  ).length;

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

  const soonExpiringCount = expiryLots.filter((l) => l.expiry <= in30).length;

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: 0 };
    for (const p of products) {
      if (statusFilter === "active" && !p.active) continue;
      if (statusFilter === "inactive" && p.active) continue;
      counts["all"] = (counts["all"] ?? 0) + 1;
      if (p.category_id) counts[p.category_id] = (counts[p.category_id] ?? 0) + 1;
    }
    return counts;
  }, [products, statusFilter]);

  const statusCounts = useMemo(() => {
    let active = 0;
    let inactive = 0;
    for (const p of products) {
      if (p.active) active++;
      else inactive++;
    }
    return { active, inactive, all: products.length };
  }, [products]);

  const moveCounts = useMemo(() => {
    const m: Record<MoveFilter, number> = {
      all: movements.length,
      compra: 0,
      venta: 0,
      ajuste: 0,
      merma: 0,
      anulacion: 0,
    };
    for (const mv of movements) {
      if (mv.kind in m) m[mv.kind as MoveFilter]++;
    }
    return m;
  }, [movements]);

  const filteredProducts = useMemo(() => {
    const s = q.trim().toLowerCase();
    return products.filter((p) => {
      const combo = isComboProduct(p);
      const avail = combo
        ? comboStockAvailable(p, products, reserved)
        : Number(p.stock) - (reserved.get(p.id) ?? 0);
      return (
        (statusFilter === "all" || (statusFilter === "active" ? p.active : !p.active)) &&
        (cat === "all" || p.category_id === cat) &&
        (!onlyLow || (!combo && avail <= Number(p.min_stock))) &&
        (!s ||
          p.name.toLowerCase().includes(s) ||
          p.code.toLowerCase().includes(s) ||
          (p.meta?.brand?.toLowerCase().includes(s) ?? false) ||
          (p.meta?.barcode?.toLowerCase().includes(s) ?? false))
      );
    });
  }, [products, statusFilter, cat, onlyLow, q, reserved]);

  const filteredCostSum = round2(
    filteredProducts.reduce(
      (s, p) => s + (isComboProduct(p) ? 0 : Number(p.stock) * Number(p.cost)),
      0,
    ),
  );

  const filteredMovements = useMemo(() => {
    const s = q.trim().toLowerCase();
    return movements.filter((m) => {
      if (moveFilter !== "all" && m.kind !== moveFilter) return false;
      const p = productById.get(m.product_id);
      return (
        !s ||
        (p && (p.name.toLowerCase().includes(s) || p.code.toLowerCase().includes(s))) ||
        m.reason.toLowerCase().includes(s) ||
        m.ref.toLowerCase().includes(s)
      );
    });
  }, [movements, moveFilter, productById, q]);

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

  const dirtyItems = useMemo(() => {
    const list: { product: Product; draft: QuickDraft }[] = [];
    for (const [id, draft] of Object.entries(drafts)) {
      const product = productById.get(id);
      if (!product) continue;
      if (Object.values(draft).some((v) => v !== undefined)) {
        list.push({ product, draft });
      }
    }
    return list;
  }, [drafts, productById]);

  const hasFilters =
    q.trim().length > 0 ||
    ((tab === "existencias" || tab === "carga") &&
      (cat !== "all" || onlyLow || statusFilter !== "active")) ||
    (tab === "movimientos" && moveFilter !== "all");

  function resetFilters() {
    setQ("");
    setCat("all");
    setOnlyLow(false);
    setStatusFilter("active");
    setMoveFilter("all");
  }

  function setDraftField(productId: string, field: keyof QuickDraft, value: string) {
    setDrafts((prev) => ({
      ...prev,
      [productId]: { ...prev[productId], [field]: value },
    }));
  }

  async function applyBatchSave() {
    if (dirtyItems.length === 0) return;
    try {
      await saveBatch.mutateAsync(dirtyItems);
      setDrafts({});
      toast.success(
        `Inventario actualizado (${dirtyItems.length} ${dirtyItems.length === 1 ? "producto" : "productos"})`,
      );
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  function openAdjust(p: Product, kind: "ajuste" | "merma" = "ajuste") {
    setAdjusting(p);
    setAdjKind(kind);
    setAdjDir(kind === "merma" ? "sub" : "add");
    setAdjQty("");
    setAdjReason("");
  }

  async function submitAdjust(e: FormEvent) {
    e.preventDefault();
    if (!adjusting) return;
    const raw = Math.abs(parseAmount(adjQty));
    if (raw <= 0) {
      toast.error("Ingresa una cantidad mayor a cero.");
      return;
    }
    if (!adjReason.trim()) {
      toast.error("Indica el motivo del movimiento.");
      return;
    }
    const signedQty = adjKind === "merma" || adjDir === "sub" ? -raw : raw;
    try {
      await adjust.mutateAsync({
        productId: adjusting.id,
        qty: signedQty,
        kind: adjKind,
        reason: adjReason.trim(),
      });
      toast.success(adjKind === "merma" ? "Merma registrada" : "Stock ajustado");
      setAdjusting(null);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  function exportCsv() {
    if (tab === "movimientos") {
      downloadCsv(`movimientos-inventario-${today}.csv`, [
        ["Fecha", "Código", "Producto", "Tipo", "Cantidad", "Unidad", "Ref.", "Motivo"],
        ...filteredMovements.map((m) => {
          const p = productById.get(m.product_id);
          return [
            m.created_at,
            p?.code ?? "",
            p?.name ?? "Producto",
            m.kind,
            Number(m.qty),
            p?.unit ?? "",
            m.ref,
            m.reason,
          ];
        }),
      ]);
      return;
    }

    if (tab === "vencimientos") {
      downloadCsv(`vencimientos-el-nonno-${today}.csv`, [
        ["Vence", "Código", "Producto", "Compra", "Proveedor", "Cantidad", "Estado"],
        ...filteredExpiryLots.map((l) => [
          l.expiry,
          l.code,
          l.name,
          l.number,
          l.supplier,
          l.qtyUnits,
          l.expiry < today ? "Vencido" : l.expiry <= in30 ? "Por vencer" : "Vigente",
        ]),
      ]);
      return;
    }

    downloadCsv(`inventario-${today}.csv`, [
      [
        "Código",
        "Producto",
        "Marca",
        "Ubicación",
        "Categoría",
        "Unidad",
        "Físico",
        "Apartado",
        "Disponible",
        "Mínimo",
        "Costo $",
        "Detal $",
        "Mayor $",
        "Valor costo $",
        "Estado",
      ],
      ...filteredProducts.map((p) => {
        const combo = isComboProduct(p);
        const res = combo ? 0 : (reserved.get(p.id) ?? 0);
        const avail = combo ? comboStockAvailable(p, products, reserved) : Number(p.stock) - res;
        return [
          p.code,
          p.name,
          p.meta?.brand ?? "",
          p.meta?.location ?? "",
          catById.get(p.category_id ?? "")?.name ?? "",
          p.unit,
          combo ? avail : Number(p.stock),
          res,
          avail,
          Number(p.min_stock),
          Number(p.cost),
          Number(p.price_detal),
          Number(p.price_mayor),
          combo ? 0 : round2(Number(p.stock) * Number(p.cost)),
          p.active ? "Activo" : "Inactivo",
        ];
      }),
    ]);
  }

  function printCurrentReport() {
    if (tab === "movimientos") {
      const rows = filteredMovements
        .map((m) => {
          const p = productById.get(m.product_id);
          const pos = Number(m.qty) >= 0;
          return `<tr>
            <td>${escapeHtml(fmtDateTime(m.created_at))}</td>
            <td><b>${escapeHtml(p?.name ?? "Producto")}</b></td>
            <td style="text-transform:capitalize">${escapeHtml(m.kind)}</td>
            <td class="r"><b>${pos ? `+${fmtQty(m.qty)}` : fmtQty(m.qty)} ${escapeHtml(p?.unit ?? "")}</b></td>
            <td>${escapeHtml(m.ref || "—")}</td>
            <td>${escapeHtml(m.reason || "—")}</td>
          </tr>`;
        })
        .join("");

      printHtml(
        `Movimientos de inventario — ${settings.company_name}`,
        `<div class="head"><img src="${logo}" alt="" /><div><h1>${escapeHtml(settings.company_name)}</h1><div class="muted">Movimientos de inventario (${filteredMovements.length}) · ${new Date().toLocaleDateString("es-VE")}</div></div></div>
        <table><thead><tr><th>Fecha</th><th>Producto</th><th>Tipo</th><th class="r">Cantidad</th><th>Ref.</th><th>Motivo</th></tr></thead><tbody>${rows}</tbody></table>`,
      );
      return;
    }

    if (tab === "vencimientos") {
      const rows = filteredExpiryLots
        .map((l) => {
          const estado = l.expiry < today ? "Vencido" : l.expiry <= in30 ? "Por vencer" : "Vigente";
          return `<tr>
            <td><b>${escapeHtml(fmtDate(l.expiry + "T12:00:00"))}</b></td>
            <td><b>${escapeHtml(l.name)}</b> <span class="muted">(${escapeHtml(l.code)})</span></td>
            <td>${escapeHtml(l.number)} · ${escapeHtml(l.supplier)}</td>
            <td class="r">${fmtQty(l.qtyUnits)}</td>
            <td class="r"><b>${estado}</b></td>
          </tr>`;
        })
        .join("");

      printHtml(
        `Control de vencimientos — ${settings.company_name}`,
        `<div class="head"><img src="${logo}" alt="" /><div><h1>${escapeHtml(settings.company_name)}</h1><div class="muted">Control de lotes por vencer (${filteredExpiryLots.length}) · ${new Date().toLocaleDateString("es-VE")}</div></div></div>
        <table><thead><tr><th>Vence</th><th>Producto</th><th>Compra / Proveedor</th><th class="r">Cantidad</th><th class="r">Estado</th></tr></thead><tbody>${rows}</tbody></table>`,
      );
      return;
    }

    const rows = filteredProducts
      .map((p) => {
        const combo = isComboProduct(p);
        const res = combo ? 0 : (reserved.get(p.id) ?? 0);
        const avail = combo ? comboStockAvailable(p, products, reserved) : Number(p.stock) - res;
        return `<tr>
          <td><b>${escapeHtml(p.code)}</b></td>
          <td><b>${escapeHtml(p.name)}</b></td>
          <td class="r">${fmtUsd(p.cost)}</td>
          <td class="r">${fmtUsd(p.price_detal)}</td>
          <td class="r">${combo ? "Armado" : fmtQty(p.stock)}</td>
          <td class="r"><b>${fmtQty(avail)} ${escapeHtml(p.unit)}</b></td>
          <td class="r">${combo ? "—" : fmtUsd(Number(p.stock) * Number(p.cost))}</td>
        </tr>`;
      })
      .join("");

    const totalCostFiltered = round2(
      filteredProducts.reduce(
        (s, p) => s + (isComboProduct(p) ? 0 : Number(p.stock) * Number(p.cost)),
        0,
      ),
    );

    printHtml(
      `Reporte de inventario — ${settings.company_name}`,
      `<div class="head"><img src="${logo}" alt="" /><div><h1>${escapeHtml(settings.company_name)}</h1><div class="muted">Existencias de inventario (${filteredProducts.length} productos) · ${new Date().toLocaleDateString("es-VE")}</div></div></div>
      <table>
        <thead><tr><th>Código</th><th>Producto</th><th class="r">Costo</th><th class="r">Detal</th><th class="r">Físico</th><th class="r">Disponible</th><th class="r">Valor costo</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><th colspan="6">Valor total a costo</th><th class="r tot">${fmtUsd(totalCostFiltered)}</th></tr></tfoot>
      </table>`,
    );
  }

  const cargaProducts = useMemo(
    () => filteredProducts.filter((p) => !isComboProduct(p)),
    [filteredProducts],
  );

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        icon={Boxes}
        iconTone="navy"
        title="Inventario"
        subtitle="Carga manual rápida, producción/horneo, conteo físico, mermas y vencimientos."
        actions={
          <>
            <Button variant="outline" onClick={printCurrentReport}>
              <Printer className="h-4 w-4" /> Imprimir
            </Button>
            <Button variant="outline" onClick={exportCsv}>
              <Download className="h-4 w-4" /> Exportar CSV
            </Button>
            <Button variant="accent" onClick={() => setEditingProduct("new")}>
              <Plus className="h-4 w-4" /> Registrar producto
            </Button>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          tone="panel"
          label="Inventario a costo"
          value={fmtUsd(totalCost)}
          hint={`${activeProducts.length} productos activos`}
          icon={<Boxes className="h-4 w-4" />}
        />
        <StatCard
          label="Valor venta detal"
          value={fmtUsd(totalRetail)}
          hint="Potencial al detal"
          icon={<Wallet className="h-4 w-4" />}
        />
        <StatCard
          tone={lowCount > 0 ? "danger" : "default"}
          label="Bajo mínimo"
          value={String(lowCount)}
          hint="Productos por reponer"
          icon={<AlertTriangle className="h-4 w-4" />}
        />
        <StatCard
          tone={soonExpiringCount > 0 ? "warning" : "default"}
          label="Vencen en 30 días"
          value={String(soonExpiringCount)}
          hint="Lotes con fecha próxima"
          icon={<CalendarClock className="h-4 w-4" />}
        />
      </div>

      {/* Unified Ventas-style Inventory Portal */}
      <section className="overflow-hidden rounded-2xl border bg-card shadow-card">
        {/* Top Folder Tabs */}
        <div className="flex items-end gap-1.5 overflow-x-auto border-b bg-muted/35 px-3 pt-2.5 sm:px-5">
          {INV_TABS.map((t) => {
            const TabIcon = t.icon;
            const active = tab === t.id;
            const badge =
              t.id === "existencias"
                ? products.length
                : t.id === "carga"
                  ? dirtyItems.length > 0
                    ? dirtyItems.length
                    : undefined
                  : t.id === "movimientos"
                    ? movements.length
                    : soonExpiringCount > 0
                      ? soonExpiringCount
                      : expiryLots.length;
            const highlightBadge =
              (t.id === "carga" && dirtyItems.length > 0) ||
              (t.id === "vencimientos" && soonExpiringCount > 0);
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  "group relative -mb-px inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-t-xl border px-3.5 py-2.5 text-sm font-semibold transition-all duration-150 sm:px-4",
                  active
                    ? "border-border border-b-card bg-card text-foreground shadow-[0_-1px_0_0_rgba(0,0,0,0.02)]"
                    : "border-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg transition-colors",
                    active
                      ? "bg-panel text-accent"
                      : "bg-muted text-muted-foreground group-hover:text-foreground",
                  )}
                >
                  <TabIcon className="h-3.5 w-3.5" strokeWidth={2.2} />
                </span>
                <span>{t.label}</span>
                {badge !== undefined && badge > 0 && (
                  <span
                    className={cn(
                      "rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular",
                      active || highlightBadge
                        ? "bg-accent text-accent-foreground"
                        : "bg-muted text-foreground",
                    )}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Integrated Filter & Underline Category Bar */}
        <div
          className={cn(
            "space-y-3 border-b bg-card px-4 pt-3.5 sm:px-5",
            tab === "existencias" || tab === "carga" ? "pb-0" : "pb-3.5",
          )}
        >
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={
                  tab === "movimientos"
                    ? "Buscar por producto, motivo o referencia…"
                    : tab === "vencimientos"
                      ? "Buscar por producto, código, compra o proveedor…"
                      : "Buscar por nombre, código, marca o código de barras…"
                }
                className="h-10 rounded-xl pl-9 pr-9"
              />
              {q && (
                <button
                  type="button"
                  onClick={() => setQ("")}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {(tab === "existencias" || tab === "carga") && (
              <button
                type="button"
                onClick={() => setOnlyLow((v) => !v)}
                className={cn(
                  "inline-flex h-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 text-xs font-semibold transition-colors",
                  onlyLow
                    ? "border-destructive bg-danger-soft text-destructive"
                    : "bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                {onlyLow && <Check className="h-3.5 w-3.5" />}
                Solo bajo mínimo ({lowCount})
              </button>
            )}
          </div>

          {(tab === "existencias" || tab === "carga") && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border bg-muted/60 p-1">
                  {(
                    [
                      { value: "active", label: "Activos", count: statusCounts.active },
                      { value: "inactive", label: "Inactivos", count: statusCounts.inactive },
                      { value: "all", label: "Todos", count: statusCounts.all },
                    ] as const
                  ).map((f) => {
                    const active = statusFilter === f.value;
                    return (
                      <button
                        key={f.value}
                        type="button"
                        onClick={() => setStatusFilter(f.value)}
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-all duration-150",
                          active
                            ? "bg-panel text-panel-foreground shadow-sm"
                            : "text-muted-foreground hover:bg-card/70 hover:text-foreground",
                        )}
                      >
                        <span>{f.label}</span>
                        <span
                          className={cn(
                            "tabular text-[11px]",
                            active ? "text-accent" : "opacity-70",
                          )}
                        >
                          {f.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground sm:text-sm">
                  <span className="tabular">
                    <b className="text-foreground">
                      {tab === "carga" ? cargaProducts.length : filteredProducts.length}
                    </b>{" "}
                    {(tab === "carga" ? cargaProducts.length : filteredProducts.length) === 1
                      ? "producto"
                      : "productos"}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-bold text-foreground tabular">
                    {fmtUsd(filteredCostSum)}
                  </span>
                  <span className="hidden text-xs sm:inline">a costo</span>
                  {hasFilters && (
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="inline-flex items-center gap-1 font-semibold text-foreground hover:underline"
                    >
                      <RotateCcw className="h-3 w-3" /> Limpiar
                    </button>
                  )}
                </div>
              </div>
            </>
          )}

          {tab === "catalogo" && <CatalogoProductos embedded />}
          {tab === "movimientos" && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border bg-muted/60 p-1">
                {(
                  [
                    { value: "all", label: "Todos" },
                    { value: "compra", label: "Compras" },
                    { value: "venta", label: "Ventas" },
                    { value: "ajuste", label: "Ajustes / Horneo" },
                    { value: "merma", label: "Mermas" },
                    { value: "anulacion", label: "Anulaciones" },
                  ] as const
                ).map((f) => {
                  const active = moveFilter === f.value;
                  return (
                    <button
                      key={f.value}
                      type="button"
                      onClick={() => setMoveFilter(f.value)}
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-all duration-150",
                        active
                          ? "bg-panel text-panel-foreground shadow-sm"
                          : "text-muted-foreground hover:bg-card/70 hover:text-foreground",
                      )}
                    >
                      <span>{f.label}</span>
                      <span
                        className={cn("tabular text-[11px]", active ? "text-accent" : "opacity-70")}
                      >
                        {moveCounts[f.value]}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 text-xs text-muted-foreground sm:text-sm">
                <span className="tabular">
                  <b className="text-foreground">{filteredMovements.length}</b>{" "}
                  {filteredMovements.length === 1 ? "movimiento" : "movimientos"}
                </span>
                {hasFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex items-center gap-1 font-semibold text-foreground hover:underline"
                  >
                    <RotateCcw className="h-3 w-3" /> Limpiar
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === "vencimientos" && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground sm:text-sm">
              <span className="tabular">
                <b className="text-foreground">{filteredExpiryLots.length}</b>{" "}
                {filteredExpiryLots.length === 1 ? "lote registrado" : "lotes registrados"} ·{" "}
                <b className={soonExpiringCount > 0 ? "text-warning" : "text-foreground"}>
                  {soonExpiringCount}
                </b>{" "}
                próximos a vencer
              </span>
              {hasFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 font-semibold text-foreground hover:underline"
                >
                  <RotateCcw className="h-3 w-3" /> Limpiar
                </button>
              )}
            </div>
          )}
        </div>

        {(tab === "existencias" || tab === "carga") && (
          <div className="lg:flex lg:items-start">
            <div className="shrink-0 p-3 sm:p-4">
              <CategoryPanel
                categories={categories}
                value={cat}
                onChange={setCat}
                counts={categoryCounts}
                collapsed={panel.collapsed}
                onToggle={panel.toggle}
              />
            </div>
            <div className="min-w-0 flex-1">
              {/* Tab 1: Existencias */}
              {tab === "existencias" &&
                (filteredProducts.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                    <IconBadge icon={Boxes} tone="navy" size="lg" className="mb-3" />
                    <p className="text-base font-semibold text-foreground">
                      No hay productos que coincidan
                    </p>
                    <p className="mt-1 max-w-md text-sm text-muted-foreground">
                      Prueba otro filtro, limpia la búsqueda o registra un nuevo producto en el
                      catálogo.
                    </p>
                    <div className="mt-5 flex flex-wrap justify-center gap-2">
                      {hasFilters && (
                        <Button variant="outline" size="sm" onClick={resetFilters}>
                          <RotateCcw className="h-4 w-4" /> Limpiar filtros
                        </Button>
                      )}
                      <Button variant="accent" size="sm" onClick={() => setEditingProduct("new")}>
                        <Plus className="h-4 w-4" /> Registrar producto
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-end border-b px-3 py-2 sm:px-4">
                      <div className="inline-flex items-center gap-0.5 rounded-xl border bg-muted/60 p-1">
                        <button
                          type="button"
                          onClick={() => setExistView("tarjetas")}
                          aria-pressed={existView === "tarjetas"}
                          title="Vista en tarjetas"
                          className={cn(
                            "inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors",
                            existView === "tarjetas"
                              ? "bg-panel text-panel-foreground shadow-xs"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          <LayoutGrid className="h-3.5 w-3.5" />
                          <span>Tarjetas</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setExistView("tabla")}
                          aria-pressed={existView === "tabla"}
                          title="Vista en tabla"
                          className={cn(
                            "inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors",
                            existView === "tabla"
                              ? "bg-panel text-panel-foreground shadow-xs"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          <List className="h-3.5 w-3.5" />
                          <span>Tabla</span>
                        </button>
                      </div>
                    </div>

                    {existView === "tarjetas" ? (
                      <div className="grid gap-3 p-3 sm:grid-cols-2 sm:p-4 2xl:grid-cols-3">
                        {filteredProducts.map((p) => {
                          const c = catById.get(p.category_id ?? "");
                          const combo = isComboProduct(p);
                          const res = combo ? 0 : (reserved.get(p.id) ?? 0);
                          const avail = combo
                            ? comboStockAvailable(p, products, reserved)
                            : Number(p.stock) - res;
                          const low = !combo && avail <= Number(p.min_stock);
                          const availTone = combo
                            ? avail <= 0
                              ? "text-destructive"
                              : "text-info"
                            : low
                              ? "text-destructive"
                              : "text-success";
                          return (
                            <article
                              key={p.id}
                              className={cn(
                                "flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-background transition-shadow hover:shadow-md",
                                !p.active && "opacity-70",
                              )}
                            >
                              <div className="flex gap-3 p-3.5">
                                {p.meta?.image ? (
                                  <img
                                    src={p.meta.image}
                                    alt={p.name}
                                    referrerPolicy="no-referrer"
                                    loading="lazy"
                                    className="h-20 w-20 shrink-0 rounded-xl border object-cover"
                                  />
                                ) : (
                                  <CategoryImage
                                    category={c}
                                    className="h-20 w-20 shrink-0 rounded-xl"
                                  />
                                )}
                                <div className="min-w-0 flex-1">
                                  <p className="font-semibold leading-snug text-foreground">
                                    {p.name}
                                  </p>
                                  <div className="mt-1 flex flex-wrap gap-1">
                                    {combo && <Badge variant="info">Combo</Badge>}
                                    {!p.active && <Badge variant="muted">Inactivo</Badge>}
                                    {low && <Badge variant="danger">Bajo mínimo</Badge>}
                                  </div>
                                  <p className="mt-1 truncate text-xs text-muted-foreground">
                                    {p.code} · {c?.name ?? "Sin categoría"}
                                    {p.meta?.brand ? ` · ${p.meta.brand}` : ""}
                                  </p>
                                  {p.meta?.location && (
                                    <p className="truncate text-xs text-muted-foreground">
                                      Ubicación: {p.meta.location}
                                    </p>
                                  )}
                                </div>
                              </div>

                              <div className="grid grid-cols-3 divide-x border-y bg-muted/25 text-center">
                                <div className="px-2 py-2.5">
                                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                    Disponible
                                  </p>
                                  <p
                                    className={cn(
                                      "mt-0.5 font-display text-lg font-extrabold leading-none tabular",
                                      availTone,
                                    )}
                                  >
                                    {fmtQty(avail)}
                                    <span className="ml-1 font-sans text-[11px] font-semibold">
                                      {combo ? "combos" : p.unit}
                                    </span>
                                  </p>
                                </div>
                                <div className="px-2 py-2.5">
                                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                    Físico
                                  </p>
                                  <p className="mt-0.5 text-sm font-semibold tabular text-foreground">
                                    {combo
                                      ? "Armado"
                                      : stockBreakdown(Number(p.stock), p.unit, p.presentations)}
                                  </p>
                                  {res > 0 && (
                                    <p className="text-[11px] text-muted-foreground tabular">
                                      Apartado {fmtQty(res)}
                                    </p>
                                  )}
                                </div>
                                <div className="px-2 py-2.5">
                                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                    Mínimo
                                  </p>
                                  <p className="mt-0.5 text-sm font-semibold tabular text-foreground">
                                    {combo ? "—" : fmtQty(p.min_stock)}
                                  </p>
                                </div>
                              </div>

                              <div className="mt-auto flex items-center justify-between gap-2 px-3.5 py-2.5">
                                <div className="min-w-0 text-xs tabular">
                                  <p className="text-muted-foreground">Costo {fmtUsd(p.cost)}</p>
                                  <p className="font-semibold text-foreground">
                                    Detal {fmtUsd(p.price_detal)}
                                  </p>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  {!combo && (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      onClick={() => openAdjust(p, "ajuste")}
                                      title="Ajustar stock o merma"
                                    >
                                      <ArrowDownUp className="h-3.5 w-3.5" /> Ajustar
                                    </Button>
                                  )}
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={() => setEditingProduct(p)}
                                    aria-label="Editar producto"
                                    title="Editar producto"
                                  >
                                    <Pencil className="h-4 w-4" />
                                  </Button>
                                  <ConfirmButton
                                    variant="ghost"
                                    size="icon"
                                    className="text-destructive"
                                    title={`¿Eliminar ${p.name}?`}
                                    description="Si el producto ya tiene ventas o compras registradas, desactívalo en lugar de eliminarlo."
                                    confirmLabel="Eliminar"
                                    onConfirm={async () => {
                                      try {
                                        await deleteProduct.mutateAsync(p.id);
                                        toast.success("Producto eliminado");
                                      } catch (err) {
                                        toast.error(
                                          "No se puede eliminar porque tiene historial. Edítalo y desactívalo en su lugar.",
                                        );
                                        throw err;
                                      }
                                    }}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </ConfirmButton>
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                            <tr>
                              <th className="px-4 py-2.5 sm:px-5">Producto</th>
                              <th className="px-4 py-2.5 text-right whitespace-nowrap">
                                Costo / Detal
                              </th>
                              <th className="px-4 py-2.5 text-right whitespace-nowrap">Físico</th>
                              <th className="px-4 py-2.5 text-right whitespace-nowrap">Apartado</th>
                              <th className="px-4 py-2.5 text-right whitespace-nowrap">
                                Disponible
                              </th>
                              <th className="px-4 py-2.5 text-right whitespace-nowrap">Mín.</th>
                              <th className="px-4 py-2.5 text-right whitespace-nowrap">
                                Valor costo
                              </th>
                              <th className="px-4 py-2.5 text-right whitespace-nowrap sm:px-5">
                                Acciones
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredProducts.map((p) => {
                              const c = catById.get(p.category_id ?? "");
                              const combo = isComboProduct(p);
                              const res = combo ? 0 : (reserved.get(p.id) ?? 0);
                              const avail = combo
                                ? comboStockAvailable(p, products, reserved)
                                : Number(p.stock) - res;
                              const low = !combo && avail <= Number(p.min_stock);
                              return (
                                <tr
                                  key={p.id}
                                  className="border-t transition-colors hover:bg-muted/35"
                                >
                                  <td className="min-w-[230px] px-4 py-3 sm:px-5">
                                    <div className="flex items-start gap-3">
                                      {p.meta?.image ? (
                                        <img
                                          src={p.meta.image}
                                          alt={p.name}
                                          referrerPolicy="no-referrer"
                                          className="h-10 w-10 shrink-0 rounded-xl border object-cover"
                                        />
                                      ) : (
                                        <CategoryImage
                                          category={c}
                                          className="h-10 w-10 shrink-0 rounded-xl"
                                        />
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <span className="font-semibold leading-snug text-foreground">
                                            {p.name}
                                          </span>
                                          {combo && <Badge variant="info">Combo</Badge>}
                                          {!p.active && <Badge variant="muted">Inactivo</Badge>}
                                        </div>
                                        <p className="mt-0.5 text-xs text-muted-foreground">
                                          {p.code} · {c?.name ?? "Sin categoría"}
                                          {p.meta?.brand ? ` · ${p.meta.brand}` : ""}
                                          {p.meta?.location ? ` · ${p.meta.location}` : ""}
                                        </p>
                                      </div>
                                    </div>
                                  </td>
                                  <td className="whitespace-nowrap px-4 py-3 text-right tabular">
                                    <p className="text-xs text-muted-foreground">
                                      {fmtUsd(p.cost)}
                                    </p>
                                    <p className="font-semibold text-foreground">
                                      {fmtUsd(p.price_detal)}
                                    </p>
                                  </td>
                                  <td className="whitespace-nowrap px-4 py-3 text-right tabular">
                                    {combo ? (
                                      <span className="text-xs text-muted-foreground">Armado</span>
                                    ) : (
                                      stockBreakdown(Number(p.stock), p.unit, p.presentations)
                                    )}
                                  </td>
                                  <td className="whitespace-nowrap px-4 py-3 text-right tabular text-muted-foreground">
                                    {res > 0 ? `${fmtQty(res)} ${p.unit}` : "—"}
                                  </td>
                                  <td
                                    className={cn(
                                      "whitespace-nowrap px-4 py-3 text-right font-bold tabular",
                                      combo
                                        ? avail <= 0
                                          ? "text-destructive"
                                          : "text-info"
                                        : low
                                          ? "text-destructive"
                                          : "text-success",
                                    )}
                                  >
                                    {fmtQty(avail)} {combo ? "combos" : p.unit}
                                  </td>
                                  <td className="whitespace-nowrap px-4 py-3 text-right tabular text-muted-foreground">
                                    {combo ? "—" : fmtQty(p.min_stock)}
                                  </td>
                                  <td className="whitespace-nowrap px-4 py-3 text-right tabular font-medium">
                                    {combo ? "—" : fmtUsd(Number(p.stock) * Number(p.cost))}
                                  </td>
                                  <td className="whitespace-nowrap px-4 py-3 text-right sm:px-5">
                                    <div className="inline-flex items-center gap-1">
                                      {!combo && (
                                        <Button
                                          variant="outline"
                                          size="sm"
                                          onClick={() => openAdjust(p, "ajuste")}
                                          title="Ajustar stock o merma"
                                        >
                                          <ArrowDownUp className="h-3.5 w-3.5" /> Ajustar
                                        </Button>
                                      )}
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => setEditingProduct(p)}
                                        aria-label="Editar producto"
                                        title="Editar producto"
                                      >
                                        <Pencil className="h-4 w-4" />
                                      </Button>
                                      <ConfirmButton
                                        variant="ghost"
                                        size="icon"
                                        className="text-destructive"
                                        title={`¿Eliminar ${p.name}?`}
                                        description="Si el producto ya tiene ventas o compras registradas, desactívalo en lugar de eliminarlo."
                                        confirmLabel="Eliminar"
                                        onConfirm={async () => {
                                          try {
                                            await deleteProduct.mutateAsync(p.id);
                                            toast.success("Producto eliminado");
                                          } catch (err) {
                                            toast.error(
                                              "No se puede eliminar porque tiene historial. Edítalo y desactívalo en su lugar.",
                                            );
                                            throw err;
                                          }
                                        }}
                                      >
                                        <Trash2 className="h-4 w-4" />
                                      </ConfirmButton>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                ))}

              {/* Tab 2: Carga rápida */}
              {tab === "carga" && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/25 px-4 py-3 sm:px-5">
                    <p className="text-xs text-muted-foreground sm:text-sm">
                      Edita cantidades (horneo del día o conteo físico) y precios de varios
                      productos a la vez.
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
                        {saveBatch.isPending
                          ? "Guardando…"
                          : `Guardar cambios (${dirtyItems.length})`}
                      </Button>
                    </div>
                  </div>

                  {cargaProducts.length === 0 ? (
                    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                      <IconBadge icon={Save} tone="amber" size="lg" className="mb-3" />
                      <p className="text-base font-semibold text-foreground">
                        No hay productos para editar
                      </p>
                      <p className="mt-1 max-w-md text-sm text-muted-foreground">
                        Limpia los filtros o registra un nuevo producto para comenzar a cargar tu
                        inventario.
                      </p>
                      <div className="mt-5 flex flex-wrap justify-center gap-2">
                        {hasFilters && (
                          <Button variant="outline" size="sm" onClick={resetFilters}>
                            <RotateCcw className="h-4 w-4" /> Limpiar filtros
                          </Button>
                        )}
                        <Button variant="accent" size="sm" onClick={() => setEditingProduct("new")}>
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
                            <th className="px-3 py-2.5 text-right whitespace-nowrap">
                              Stock físico
                            </th>
                            <th className="px-3 py-2.5 text-right whitespace-nowrap">Mínimo</th>
                            <th className="px-3 py-2.5 text-right whitespace-nowrap">Costo ($)</th>
                            <th className="px-3 py-2.5 text-right whitespace-nowrap">Detal ($)</th>
                            <th className="px-4 py-2.5 text-right whitespace-nowrap sm:px-5">
                              Mayor ($)
                            </th>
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
                                    <CategoryImage
                                      category={c}
                                      className="h-9 w-9 shrink-0 rounded-xl"
                                    />
                                    <div className="min-w-0">
                                      <p className="font-semibold leading-snug text-foreground">
                                        {p.name}
                                      </p>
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
                                    onChange={(e) =>
                                      setDraftField(p.id, "min_stock", e.target.value)
                                    }
                                  />
                                </td>
                                <td className="px-3 py-2.5">
                                  <Input
                                    inputMode="decimal"
                                    className="ml-auto h-9 w-24 text-right tabular sm:w-28"
                                    value={d.cost ?? fmtNum(p.cost)}
                                    onChange={(e) => setDraftField(p.id, "cost", e.target.value)}
                                  />
                                </td>
                                <td className="px-3 py-2.5">
                                  <Input
                                    inputMode="decimal"
                                    className="ml-auto h-9 w-24 text-right tabular sm:w-28"
                                    value={d.price_detal ?? fmtNum(p.price_detal)}
                                    onChange={(e) =>
                                      setDraftField(p.id, "price_detal", e.target.value)
                                    }
                                  />
                                </td>
                                <td className="px-4 py-2.5 sm:px-5">
                                  <Input
                                    inputMode="decimal"
                                    className="ml-auto h-9 w-24 text-right tabular sm:w-28"
                                    value={d.price_mayor ?? fmtNum(p.price_mayor)}
                                    onChange={(e) =>
                                      setDraftField(p.id, "price_mayor", e.target.value)
                                    }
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
              )}
            </div>
          </div>
        )}

        {/* Tab 3: Movimientos */}
        {tab === "movimientos" &&
          (filteredMovements.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
              <IconBadge icon={ArrowDownUp} tone="info" size="lg" className="mb-3" />
              <p className="text-base font-semibold text-foreground">Sin movimientos registrados</p>
              <p className="mt-1 max-w-md text-sm text-muted-foreground">
                {hasFilters
                  ? "Ningún movimiento coincide con tu búsqueda o filtro actual."
                  : "Las compras, ventas, producciones y mermas aparecerán aquí."}
              </p>
              {hasFilters && (
                <Button variant="outline" size="sm" className="mt-4" onClick={resetFilters}>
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
                  {filteredMovements.map((m) => {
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
                              m.kind === "merma"
                                ? "danger"
                                : m.kind === "compra"
                                  ? "success"
                                  : "info"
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
                        <td className="px-4 py-3 text-muted-foreground sm:px-5">
                          {m.reason || "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ))}

        {/* Tab 4: Vencimientos */}
        {tab === "vencimientos" &&
          (filteredExpiryLots.length === 0 ? (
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
                <Button variant="outline" size="sm" className="mt-4" onClick={resetFilters}>
                  <RotateCcw className="h-4 w-4" /> Limpiar filtros
                </Button>
              )}
            </div>
          ) : (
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
                              onClick={() => openAdjust(p, "merma")}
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
          ))}
      </section>

      <ProductFormDialog
        editing={editingProduct}
        onClose={() => setEditingProduct(null)}
        categories={categories}
        rate={rate}
      />

      <Dialog open={!!adjusting} onOpenChange={(v) => !v && setAdjusting(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="page-title text-3xl">
              {adjKind === "merma" ? "Registrar merma" : "Ajustar inventario"}
            </DialogTitle>
          </DialogHeader>
          {adjusting && (
            <form onSubmit={submitAdjust} className="space-y-4">
              <div className="rounded-xl bg-muted/60 p-3 text-sm">
                <p className="font-semibold">{adjusting.name}</p>
                <p className="text-xs text-muted-foreground">
                  Stock actual:{" "}
                  <b className="tabular">
                    {fmtQty(adjusting.stock)} {adjusting.unit}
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
                <Label htmlFor="adjQty">Cantidad ({adjusting.unit})</Label>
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
                <Button type="button" variant="ghost" onClick={() => setAdjusting(null)}>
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
    </div>
  );
}
