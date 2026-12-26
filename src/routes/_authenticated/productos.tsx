import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownUp,
  CalendarClock,
  Check,
  Download,
  FileSpreadsheet,
  Layers,
  Package,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Tags,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { fallback, zodValidator } from "@tanstack/zod-adapter";
import { z } from "zod";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { PageHeader, StatCard, UnderlineTabs } from "@/components/app/ui-bits";
import { IconBadge } from "@/components/app/ModernIcons";
import { ensureAll, pageHead, RouteError, RouteNotFound } from "@/components/app/route-bits";
import { CategoryChips } from "@/components/app/ProductPicker";
import { CategoryImage } from "@/components/app/CategoryImage";
import { ConfirmButton } from "@/components/app/ConfirmButton";
import { ProductFormDialog } from "@/components/app/ProductFormDialog";
import { ProductImportDialog } from "@/components/app/ProductImportDialog";
import {
  ExpiryPanel,
  MovementsPanel,
  QuickLoadPanel,
  StockAdjustDialog,
  type MoveFilter,
} from "@/components/app/InventoryTabs";
import { ListaPreciosPanel } from "@/components/app/ListaPreciosPanel";
import {
  api,
  categoriesQuery,
  meQuery,
  productsQuery,
  salesDocsQuery,
  settingsQuery,
  useDbMutation,
  type Product,
} from "@/lib/db";
import { fmtBs, fmtDate, fmtQty, fmtUsd, localDay, usdToBs } from "@/lib/format";
import {
  comboStockAvailable,
  isComboProduct,
  reservedByProduct,
  stockBreakdown,
} from "@/lib/pricing";
import { downloadCsv, escapeHtml, printHtml } from "@/lib/print";
import { getPermissions, getPermissionsForProfile } from "@/lib/roles";
import { cn } from "@/lib/utils";
import logo from "@/assets/nonno-logo.webp";

type ProductTab = "catalogo" | "lista-precios" | "carga" | "movimientos" | "vencimientos";

const productSearchSchema = z.object({
  tab: fallback(
    z.enum(["catalogo", "lista-precios", "carga", "movimientos", "vencimientos"]),
    "catalogo",
  ).default("catalogo"),
});

export const Route = createFileRoute("/_authenticated/productos")({
  validateSearch: zodValidator(productSearchSchema),
  head: () =>
    pageHead(
      "Productos",
      "Catálogo unificado, lista de precios, existencias, movimientos y vencimientos.",
    ),
  loader: ({ context }) =>
    ensureAll(context.queryClient, [
      settingsQuery,
      productsQuery,
      categoriesQuery,
      salesDocsQuery,
      meQuery,
    ]),
  component: Productos,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

function Productos() {
  const { tab: searchTab } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const { data: products } = useSuspenseQuery(productsQuery);
  const { data: categories } = useSuspenseQuery(categoriesQuery);
  const { data: docs } = useSuspenseQuery(salesDocsQuery);
  const { data: me } = useSuspenseQuery(meQuery);
  const perms = me?.profileDef
    ? getPermissionsForProfile(me.profileDef)
    : getPermissions(me?.roleKind ?? "empleado");
  const rate = Number(settings.rate);

  const canSeeOpsTabs = perms.canModifyCatalog || perms.canViewCosts;
  const availableTabs: { id: ProductTab; label: string; icon: typeof Package }[] = useMemo(() => {
    const base: { id: ProductTab; label: string; icon: typeof Package }[] = [
      { id: "catalogo", label: "Catálogo y existencias", icon: Package },
      { id: "lista-precios", label: "Lista de precios", icon: Tags },
    ];
    if (perms.canModifyCatalog) {
      base.push({ id: "carga", label: "Carga rápida", icon: Save });
    }
    if (canSeeOpsTabs) {
      base.push({ id: "movimientos", label: "Movimientos", icon: ArrowDownUp });
      base.push({ id: "vencimientos", label: "Vencimientos", icon: CalendarClock });
    }
    return base;
  }, [perms.canModifyCatalog, canSeeOpsTabs]);

  const resolvedTab: ProductTab =
    searchTab === "lista-precios"
      ? "lista-precios"
      : searchTab === "carga" && perms.canModifyCatalog
        ? "carga"
        : searchTab === "movimientos" && canSeeOpsTabs
          ? "movimientos"
          : searchTab === "vencimientos" && canSeeOpsTabs
            ? "vencimientos"
            : "catalogo";

  const effectiveTab: ProductTab = availableTabs.some((t) => t.id === resolvedTab)
    ? resolvedTab
    : "catalogo";
  const setTab = (next: ProductTab) => navigate({ search: { tab: next } });
  const [moveFilter, setMoveFilter] = useState<MoveFilter>("all");
  const [adjusting, setAdjusting] = useState<{ product: Product; kind: "ajuste" | "merma" } | null>(
    null,
  );

  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"active" | "inactive" | "all">("active");
  const [onlyLow, setOnlyLow] = useState(false);
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const deleteProduct = useDbMutation((id: string) => api.remove("products", id));

  const inventoryCost = useMemo(
    () =>
      products
        .filter((p) => p.active && !isComboProduct(p))
        .reduce((s, p) => s + Math.max(0, Number(p.stock)) * Number(p.cost), 0),
    [products],
  );

  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const reserved = useMemo(() => reservedByProduct(docs, products), [docs, products]);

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

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return products.filter((p) => {
      if (statusFilter === "active" && !p.active) return false;
      if (statusFilter === "inactive" && p.active) return false;
      if (cat !== "all" && p.category_id !== cat) return false;
      if (onlyLow) {
        const avail = comboStockAvailable(p, products, reserved);
        if (isComboProduct(p) || avail > Number(p.min_stock)) return false;
      }
      if (!s) return true;
      return (
        p.name.toLowerCase().includes(s) ||
        p.code.toLowerCase().includes(s) ||
        (p.meta?.brand?.toLowerCase().includes(s) ?? false) ||
        (p.meta?.barcode?.toLowerCase().includes(s) ?? false)
      );
    });
  }, [products, q, cat, statusFilter, onlyLow, reserved]);

  const lowCount = products.filter(
    (p) =>
      p.active &&
      !isComboProduct(p) &&
      Number(p.stock) - (reserved.get(p.id) ?? 0) <= Number(p.min_stock),
  ).length;

  const hasFilters =
    q.trim().length > 0 ||
    cat !== "all" ||
    statusFilter !== "active" ||
    onlyLow ||
    (effectiveTab === "movimientos" && moveFilter !== "all");

  function resetFilters() {
    setQ("");
    setCat("all");
    setStatusFilter("active");
    setOnlyLow(false);
    setMoveFilter("all");
  }

  const today = localDay();
  const in30 = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return localDay(d);
  }, []);

  function exportCsv() {
    const header = perms.canViewCosts
      ? [
          "Código",
          "Nombre",
          "Marca",
          "Código barras",
          "Ubicación",
          "Vencimiento",
          "Categoría",
          "Unidad",
          "Costo $",
          "Detal $",
          "Mayor $",
          "Stock",
          "Mínimo",
          "Activo",
        ]
      : [
          "Código",
          "Nombre",
          "Marca",
          "Código barras",
          "Ubicación",
          "Vencimiento",
          "Categoría",
          "Unidad",
          "Detal $",
          "Mayor $",
          "Disponible",
          "Activo",
        ];

    downloadCsv(`productos-el-nonno-${localDay()}.csv`, [
      header,
      ...list.map((p) => {
        const base = [
          p.code,
          p.name,
          p.meta?.brand ?? "",
          p.meta?.barcode ?? "",
          p.meta?.location ?? "",
          p.meta?.expiryDate ?? "",
          catById.get(p.category_id ?? "")?.name ?? "",
          p.unit,
        ];
        if (perms.canViewCosts) {
          return [
            ...base,
            Number(p.cost),
            Number(p.price_detal),
            Number(p.price_mayor),
            Number(p.stock),
            Number(p.min_stock),
            p.active ? "Sí" : "No",
          ];
        }
        return [
          ...base,
          Number(p.price_detal),
          Number(p.price_mayor),
          comboStockAvailable(p, products, reserved),
          p.active ? "Sí" : "No",
        ];
      }),
    ]);
  }

  function printCatalog() {
    const rows = list
      .map((p) => {
        const c = catById.get(p.category_id ?? "");
        const avail = comboStockAvailable(p, products, reserved);
        return `<tr>
          <td><b>${escapeHtml(p.code)}</b></td>
          <td><b>${escapeHtml(p.name)}</b>${p.meta?.brand ? `<div class="muted">${escapeHtml(p.meta.brand)}</div>` : ""}</td>
          <td>${escapeHtml(c?.name ?? "—")}</td>
          ${perms.canViewCosts ? `<td class="r">${fmtUsd(p.cost)}</td>` : ""}
          <td class="r"><b>${fmtUsd(p.price_detal)}</b><div class="muted">${fmtBs(usdToBs(Number(p.price_detal), rate))}</div></td>
          <td class="r"><b>${fmtUsd(p.price_mayor)}</b><div class="muted">${fmtBs(usdToBs(Number(p.price_mayor), rate))}</div></td>
          <td class="r">${fmtQty(avail)} ${escapeHtml(p.unit)}</td>
        </tr>`;
      })
      .join("");

    printHtml(
      `Catálogo de productos — ${settings.company_name}`,
      `
      <div class="head">
        <img src="${logo}" alt="" />
        <div>
          <h1>${escapeHtml(settings.company_name)}</h1>
          <div class="muted">Catálogo de productos (${list.length}) · ${new Date().toLocaleDateString("es-VE")}</div>
        </div>
      </div>
      <table>
        <thead>
          <tr>
            <th>Código</th>
            <th>Producto</th>
            <th>Categoría</th>
            ${perms.canViewCosts ? `<th class="r">Costo</th>` : ""}
            <th class="r">Detal</th>
            <th class="r">Mayor</th>
            <th class="r">Disp.</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      `,
    );
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        icon={Package}
        iconTone="navy"
        title={perms.isVendedor ? "Productos y existencias" : "Productos e inventario"}
        subtitle={
          perms.isVendedor
            ? "Consulta de precios y existencia disponible en panadería y almacén."
            : "Catálogo, existencias, ajustes, carga rápida, movimientos y vencimientos en un solo lugar."
        }
        actions={
          <>
            <Button variant="outline" onClick={printCatalog}>
              <Printer className="h-4 w-4" /> Imprimir
            </Button>
            <Button variant="outline" onClick={exportCsv}>
              <Download className="h-4 w-4" /> Exportar Excel
            </Button>
            {perms.canModifyCatalog && (
              <>
                <Button variant="outline" onClick={() => setImportOpen(true)}>
                  <FileSpreadsheet className="h-4 w-4" /> Importar Excel
                </Button>
                <Button variant="accent" onClick={() => setEditing("new")}>
                  <Plus className="h-4 w-4" /> Nuevo producto
                </Button>
              </>
            )}
          </>
        }
      />

      <div
        className={cn(
          "grid gap-3",
          perms.canViewCosts ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3",
        )}
      >
        {perms.canViewCosts && (
          <StatCard
            tone="panel"
            label="Inventario a costo"
            value={fmtUsd(inventoryCost)}
            hint="Mercancía activa en almacén"
            icon={<Wallet className="h-4 w-4" />}
          />
        )}
        <StatCard
          tone={perms.canViewCosts ? "default" : "panel"}
          label="Productos activos"
          value={String(statusCounts.active)}
          hint={`de ${products.length} totales`}
          icon={<Package className="h-4 w-4" />}
        />
        <StatCard
          label="Categorías"
          value={String(categories.length)}
          hint="Departamentos de panadería y tienda"
          icon={<Layers className="h-4 w-4" />}
        />
        <StatCard
          tone={lowCount > 0 ? "danger" : "default"}
          label="Por reponer"
          value={String(lowCount)}
          hint="Stock igual o debajo del mínimo"
          icon={<AlertTriangle className="h-4 w-4" />}
        />
      </div>

      {/* Unified Catalog & Inventory Portal */}
      <section className="overflow-hidden rounded-2xl border bg-card shadow-card">
        {availableTabs.length > 1 && (
          <UnderlineTabs<ProductTab>
            value={effectiveTab}
            onChange={setTab}
            ariaLabel="Secciones de productos e inventario"
            options={availableTabs.map((t) => ({
              value: t.id,
              label: t.label,
              icon: t.icon,
            }))}
          />
        )}

        {(effectiveTab === "catalogo" ||
          effectiveTab === "lista-precios" ||
          effectiveTab === "carga") && (
          <CategoryChips
            categories={categories}
            value={cat}
            onChange={setCat}
            counts={categoryCounts}
            variant="tabs"
          />
        )}

        <div className="space-y-3 border-b bg-card px-4 py-3.5 sm:px-5">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={
                  effectiveTab === "movimientos"
                    ? "Buscar por producto, motivo o referencia…"
                    : effectiveTab === "vencimientos"
                      ? "Buscar por producto, código o proveedor…"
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

            {effectiveTab === "catalogo" && (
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
                Por reponer ({lowCount})
              </button>
            )}
          </div>

          {(effectiveTab === "catalogo" || effectiveTab === "carga") && (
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
                        className={cn("tabular text-[11px]", active ? "text-accent" : "opacity-70")}
                      >
                        {f.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground sm:text-sm">
                <span className="tabular">
                  <b className="text-foreground">{list.length}</b>{" "}
                  {list.length === 1 ? "producto" : "productos"}
                  {cat !== "all" && ` · ${catById.get(cat)?.name ?? ""}`}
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
        </div>

        {effectiveTab === "catalogo" &&
          (list.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
              <IconBadge icon={Package} tone="navy" size="lg" className="mb-3" />
              <p className="text-base font-semibold text-foreground">
                {hasFilters
                  ? "Ningún producto coincide con los filtros"
                  : "No hay productos registrados"}
              </p>
              <p className="mt-1 max-w-md text-sm text-muted-foreground">
                {hasFilters
                  ? "Prueba limpiar la búsqueda, cambiar el estado o seleccionar otra categoría."
                  : "Crea tu primer producto para empezar a vender y controlar existencias."}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {hasFilters && (
                  <Button variant="outline" size="sm" onClick={resetFilters}>
                    <RotateCcw className="h-4 w-4" /> Limpiar filtros
                  </Button>
                )}
                {perms.canModifyCatalog && (
                  <Button variant="accent" size="sm" onClick={() => setEditing("new")}>
                    <Plus className="h-4 w-4" /> Nuevo producto
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Mobile stacked cards */}
              <div className="divide-y md:hidden">
                {list.map((p) => {
                  const c = catById.get(p.category_id ?? "");
                  const isCombo = isComboProduct(p);
                  const avail = comboStockAvailable(p, products, reserved);
                  const low = !isCombo && avail <= Number(p.min_stock);
                  const expiry = p.meta?.expiryDate ?? "";
                  const isExpired = Boolean(expiry && expiry < today);
                  const isSoonExpiry = Boolean(expiry && !isExpired && expiry <= in30);
                  return (
                    <div key={p.id} className="space-y-2.5 p-4">
                      <div className="flex items-start gap-3">
                        {p.meta?.image ? (
                          <img
                            src={p.meta.image}
                            alt={p.name}
                            referrerPolicy="no-referrer"
                            className="h-12 w-12 shrink-0 rounded-xl border object-cover"
                          />
                        ) : (
                          <CategoryImage category={c} className="h-12 w-12 shrink-0 rounded-xl" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold leading-snug text-foreground">
                              {p.name}
                            </span>
                            {isCombo && <Badge variant="info">Combo</Badge>}
                            {!p.active && <Badge variant="muted">Inactivo</Badge>}
                            {isExpired && <Badge variant="danger">Vencido</Badge>}
                            {isSoonExpiry && <Badge variant="warning">Por vencer</Badge>}
                          </div>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {p.code}
                            {c?.name ? ` · ${c.name}` : ""}
                            {p.meta?.brand ? ` · ${p.meta.brand}` : ""}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 rounded-xl bg-muted/40 px-3 py-2 text-xs tabular">
                        <div>
                          <p className="text-[11px] text-muted-foreground">Detal</p>
                          <p className="font-bold text-foreground">{fmtUsd(p.price_detal)}</p>
                          {rate > 0 && (
                            <p className="text-[10px] text-muted-foreground">
                              {fmtBs(usdToBs(Number(p.price_detal), rate))}
                            </p>
                          )}
                        </div>
                        <div>
                          <p className="text-[11px] text-muted-foreground">Mayor</p>
                          <p className="font-bold text-foreground">{fmtUsd(p.price_mayor)}</p>
                          {perms.canViewCosts && (
                            <p className="text-[10px] text-muted-foreground">
                              Costo {fmtUsd(p.cost)}
                            </p>
                          )}
                        </div>
                        <div className="text-right">
                          <p className="text-[11px] text-muted-foreground">Stock</p>
                          <p
                            className={cn(
                              "font-bold",
                              low || (isCombo && avail <= 0)
                                ? "text-destructive"
                                : "text-foreground",
                            )}
                          >
                            {isCombo ? `${fmtQty(avail)} cbo` : `${fmtQty(p.stock)} ${p.unit}`}
                          </p>
                        </div>
                      </div>

                      {perms.canModifyCatalog && (
                        <div className="flex items-center justify-end gap-1.5">
                          {!isCombo && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 px-2.5 text-xs"
                              onClick={() => setAdjusting({ product: p, kind: "ajuste" })}
                            >
                              <ArrowDownUp className="h-3.5 w-3.5" /> Ajustar
                            </Button>
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 px-2.5 text-xs"
                            onClick={() => setEditing(p)}
                          >
                            <Pencil className="h-3.5 w-3.5" /> Editar
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 sm:px-5">Producto</th>
                      <th className="px-4 py-2.5 whitespace-nowrap">Categoría</th>
                      {perms.canViewCosts && (
                        <th className="px-4 py-2.5 text-right whitespace-nowrap">Costo</th>
                      )}
                      <th className="px-4 py-2.5 text-right whitespace-nowrap">Detal</th>
                      <th className="px-4 py-2.5 text-right whitespace-nowrap">Mayor</th>
                      <th className="px-4 py-2.5 text-right whitespace-nowrap">Existencia</th>
                      {perms.canModifyCatalog && (
                        <th className="px-4 py-2.5 text-right whitespace-nowrap sm:px-5">
                          Acciones
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((p) => {
                      const c = catById.get(p.category_id ?? "");
                      const isCombo = isComboProduct(p);
                      const avail = comboStockAvailable(p, products, reserved);
                      const low = !isCombo && avail <= Number(p.min_stock);
                      const expiry = p.meta?.expiryDate ?? "";
                      const isExpired = Boolean(expiry && expiry < today);
                      const isSoonExpiry = Boolean(expiry && !isExpired && expiry <= in30);
                      return (
                        <tr key={p.id} className="border-t transition-colors hover:bg-muted/35">
                          <td className="min-w-[240px] px-4 py-3 sm:px-5">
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
                                  {isCombo && <Badge variant="info">Combo</Badge>}
                                  {!p.active && <Badge variant="muted">Inactivo</Badge>}
                                  {isExpired && <Badge variant="danger">Vencido</Badge>}
                                  {isSoonExpiry && <Badge variant="warning">Por vencer</Badge>}
                                </div>
                                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                                  {p.code} · {p.unit}
                                  {p.meta?.brand && ` · ${p.meta.brand}`}
                                  {p.meta?.location && ` · ${p.meta.location}`}
                                  {expiry && ` · Vence ${fmtDate(expiry + "T12:00:00")}`}
                                  {isCombo &&
                                    ` · Incluye: ${p.meta!.combo!.map((x) => `${fmtQty(x.qty)}x ${x.name}`).join(" + ")}`}
                                  {!isCombo &&
                                    p.presentations.length > 0 &&
                                    ` · ${p.presentations.map((pr) => `${pr.name} ×${fmtQty(pr.qty)}`).join(", ")}`}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                            {c?.name ?? "—"}
                          </td>
                          {perms.canViewCosts && (
                            <td className="whitespace-nowrap px-4 py-3 text-right tabular text-muted-foreground">
                              {fmtUsd(p.cost)}
                            </td>
                          )}
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular">
                            <p className="font-semibold text-foreground">{fmtUsd(p.price_detal)}</p>
                            {rate > 0 && (
                              <p className="text-[11px] text-muted-foreground">
                                {fmtBs(usdToBs(Number(p.price_detal), rate))}
                              </p>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular">
                            <p className="font-semibold text-foreground">{fmtUsd(p.price_mayor)}</p>
                            {rate > 0 && (
                              <p className="text-[11px] text-muted-foreground">
                                {fmtBs(usdToBs(Number(p.price_mayor), rate))}
                              </p>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right tabular">
                            {isCombo ? (
                              <p
                                className={
                                  avail <= 0
                                    ? "font-bold text-destructive"
                                    : "font-semibold text-foreground"
                                }
                              >
                                {fmtQty(avail)} combos
                              </p>
                            ) : (
                              <>
                                <p
                                  className={
                                    low
                                      ? "font-bold text-destructive"
                                      : "font-semibold text-foreground"
                                  }
                                >
                                  {stockBreakdown(Number(p.stock), p.unit, p.presentations)}
                                </p>
                                {(reserved.get(p.id) ?? 0) > 0 && (
                                  <p className="text-[11px] text-warning">
                                    {fmtQty(reserved.get(p.id))} apartado
                                  </p>
                                )}
                              </>
                            )}
                          </td>
                          {perms.canModifyCatalog && (
                            <td className="whitespace-nowrap px-4 py-3 text-right sm:px-5">
                              <div className="inline-flex items-center gap-1">
                                {perms.canModifyCatalog && !isCombo && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="h-8 px-2.5 text-xs"
                                    onClick={() => setAdjusting({ product: p, kind: "ajuste" })}
                                  >
                                    <ArrowDownUp className="h-3.5 w-3.5" /> Ajustar
                                  </Button>
                                )}
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => setEditing(p)}
                                  aria-label="Editar"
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
                                        "No se puede eliminar porque tiene historial. Desactívalo en su lugar.",
                                      );
                                      throw err;
                                    }
                                  }}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </ConfirmButton>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ))}

        {effectiveTab === "lista-precios" && <ListaPreciosPanel cat={cat} query={q} />}

        {effectiveTab === "carga" && perms.canModifyCatalog && (
          <QuickLoadPanel
            products={products}
            categories={categories}
            q={q}
            cat={cat}
            statusFilter={statusFilter}
            hasFilters={hasFilters}
            onResetFilters={resetFilters}
            onNewProduct={() => setEditing("new")}
            showCosts={perms.canViewCosts}
          />
        )}

        {effectiveTab === "movimientos" && canSeeOpsTabs && (
          <MovementsPanel
            products={products}
            q={q}
            moveFilter={moveFilter}
            onMoveFilterChange={setMoveFilter}
            hasFilters={hasFilters}
            onResetFilters={resetFilters}
          />
        )}

        {effectiveTab === "vencimientos" && canSeeOpsTabs && (
          <ExpiryPanel
            products={products}
            q={q}
            canReadPurchases={!perms.isVendedor}
            hasFilters={hasFilters}
            onResetFilters={resetFilters}
            onMerma={(p) => setAdjusting({ product: p, kind: "merma" })}
          />
        )}
      </section>

      {perms.canModifyCatalog && (
        <>
          <ProductFormDialog
            editing={editing}
            onClose={() => setEditing(null)}
            categories={categories}
            rate={rate}
          />
          <ProductImportDialog
            open={importOpen}
            onOpenChange={setImportOpen}
            products={products}
            categories={categories}
          />
          <StockAdjustDialog
            product={adjusting?.product ?? null}
            initialKind={adjusting?.kind ?? "ajuste"}
            onClose={() => setAdjusting(null)}
          />
        </>
      )}
    </div>
  );
}
