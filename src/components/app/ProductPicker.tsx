import { useMemo, useState, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import {
  Check,
  LayoutGrid,
  List,
  Package,
  Plus,
  RotateCcw,
  Rows3,
  Scale,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CategoryImage } from "./CategoryImage";
import { IconBadge } from "./ModernIcons";
import type { Category, Product } from "@/lib/db";
import { fmtBs, fmtNum, fmtQty, fmtUsd, parseAmount, round2, usdToBs } from "@/lib/format";
import {
  presentationPrice,
  round3,
  unitPrice,
  type PriceKind,
  type Presentation,
} from "@/lib/pricing";
import { cn } from "@/lib/utils";

type PosViewMode = "cards" | "compact" | "list";
const POS_VIEW_KEY = "el_nonno_pos_view_v1";
const QUICK_KG_PRESETS = [0.25, 0.5, 1, 2];

/**
 * Clean minimalist category filter strip with underline indicator.
 * Zero chunky icon boxes, zero pill count badges, optional hideEmpty for Mostrador.
 */
export function CategoryChips({
  categories,
  value,
  onChange,
  counts,
  hideEmpty = false,
  className,
}: {
  categories: Category[];
  value: string;
  onChange: (v: string) => void;
  counts?: Record<string, number>;
  /** Kept for caller compatibility; always renders clean minimalist underline tabs. */
  variant?: "tabs" | "underline";
  hideEmpty?: boolean;
  className?: string;
}) {
  const visibleCategories =
    hideEmpty && counts
      ? categories.filter((c) => (counts[c.id] ?? 0) > 0 || c.id === value)
      : categories;

  return (
    <div
      role="tablist"
      aria-label="Filtrar por categoría"
      className={cn(
        "no-scrollbar flex max-w-full items-center gap-5 overflow-x-auto overflow-y-hidden border-b border-border/70 px-4 sm:px-5",
        className,
      )}
    >
      <button
        type="button"
        role="tab"
        aria-selected={value === "all"}
        onClick={() => onChange("all")}
        className={cn(
          "relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 py-2.5 text-sm transition-colors",
          value === "all"
            ? "border-accent font-semibold text-foreground"
            : "border-transparent font-medium text-muted-foreground hover:text-foreground",
        )}
      >
        <span>Todas</span>
        {counts?.["all"] !== undefined && (
          <span className="text-xs font-normal text-muted-foreground tabular">{counts["all"]}</span>
        )}
      </button>

      {visibleCategories.map((c) => {
        const active = value === c.id;
        const count = counts?.[c.id];
        return (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(c.id)}
            className={cn(
              "relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 py-2.5 text-sm transition-colors",
              active
                ? "border-accent font-semibold text-foreground"
                : "border-transparent font-medium text-muted-foreground hover:text-foreground",
            )}
          >
            <span>{c.name}</span>
            {count !== undefined && count > 0 && (
              <span className="text-xs font-normal text-muted-foreground tabular">{count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Unified POS product showcase ("la vitrina").
 * Features minimalist underline category tabs, integrated filter bar, Cards/Compact/List view toggle,
 * in-cart quantity indicator, quick weight/dollar picker for kg products, and Enter/barcode instant-add.
 */
export function ProductPicker({
  products,
  categories,
  kind,
  available,
  inCartQty,
  onPick,
  searchInputRef,
  compact = false,
  rate = 0,
}: {
  products: Product[];
  categories: Category[];
  kind: PriceKind;
  /** Units still available for a product (stock - reserved - in cart). */
  available: (p: Product) => number;
  /** Base units currently in the ticket for this product (optional indicator). */
  inCartQty?: (p: Product) => number;
  onPick: (p: Product, pres: Presentation | null, qty?: number) => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  compact?: boolean;
  rate?: number;
}) {
  const [cat, setCat] = useState("all");
  const [q, setQ] = useState("");
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [viewMode, setViewMode] = useState<PosViewMode>(() => {
    try {
      const saved = window.localStorage.getItem(POS_VIEW_KEY);
      if (saved === "cards" || saved === "compact" || saved === "list") return saved;
    } catch {
      // ignore storage errors
    }
    return "cards";
  });
  const [weighing, setWeighing] = useState<Product | null>(null);
  const [kgInput, setKgInput] = useState("");
  const [usdInput, setUsdInput] = useState("");

  function changeViewMode(next: PosViewMode) {
    setViewMode(next);
    try {
      window.localStorage.setItem(POS_VIEW_KEY, next);
    } catch {
      // ignore storage errors
    }
  }

  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const { categoryCounts } = useMemo(() => {
    const counts: Record<string, number> = { all: 0 };
    for (const p of products) {
      if (!p.active) continue;
      if (onlyAvailable && available(p) <= 0) continue;
      counts["all"] = (counts["all"] ?? 0) + 1;
      if (p.category_id) counts[p.category_id] = (counts[p.category_id] ?? 0) + 1;
    }
    return { categoryCounts: counts };
  }, [products, onlyAvailable, available]);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return products.filter((p) => {
      if (!p.active) return false;
      if (onlyAvailable && available(p) <= 0) return false;
      if (cat !== "all" && p.category_id !== cat) return false;
      if (!s) return true;
      return (
        p.name.toLowerCase().includes(s) ||
        p.code.toLowerCase().includes(s) ||
        (p.meta?.brand?.toLowerCase().includes(s) ?? false) ||
        (p.meta?.barcode?.toLowerCase().includes(s) ?? false)
      );
    });
  }, [products, cat, q, onlyAvailable, available]);

  function handleSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      if (q) {
        e.preventDefault();
        setQ("");
      }
      return;
    }
    if (e.key !== "Enter") return;
    const s = q.trim().toLowerCase();
    if (!s) return;
    const exactMatch = products.find(
      (p) =>
        p.active && (p.code.toLowerCase() === s || (p.meta?.barcode?.toLowerCase() ?? "") === s),
    );
    const target = exactMatch ?? (list.length === 1 ? list[0] : undefined);
    if (!target) return;
    e.preventDefault();
    if (available(target) <= 0) {
      toast.error(`${target.name} no tiene existencia disponible.`);
      return;
    }
    onPick(target, null);
    setQ("");
    toast.success(`+1 ${target.name}`);
  }

  function openWeighPicker(p: Product) {
    setWeighing(p);
    setKgInput("0.5");
    const price = unitPrice(p, kind);
    setUsdInput(price > 0 ? fmtNum(round2(0.5 * price)) : "");
  }

  function handleKgChange(val: string) {
    setKgInput(val);
    if (!weighing) return;
    const kg = parseAmount(val);
    const price = unitPrice(weighing, kind);
    setUsdInput(kg > 0 && price > 0 ? fmtNum(round2(kg * price)) : "");
  }

  function handleUsdChange(val: string) {
    setUsdInput(val);
    if (!weighing) return;
    const usd = parseAmount(val);
    const price = unitPrice(weighing, kind);
    setKgInput(usd > 0 && price > 0 ? fmtNum(round3(usd / price), 3) : "");
  }

  function submitWeigh(e: FormEvent) {
    e.preventDefault();
    if (!weighing) return;
    const kg = round3(parseAmount(kgInput));
    if (kg <= 0) {
      toast.error("Indica un peso o monto mayor a cero.");
      return;
    }
    onPick(weighing, null, kg);
    setWeighing(null);
  }

  const hasFilters = q.trim().length > 0 || onlyAvailable || cat !== "all";
  const weighPrice = weighing ? unitPrice(weighing, kind) : 0;
  const weighAvail = weighing ? Math.max(0, available(weighing)) : 0;
  const weighQty = round3(parseAmount(kgInput));

  return (
    <section className="overflow-hidden rounded-2xl border bg-card shadow-card">
      {/* Row 1: Single crisp search & view bar */}
      <div className="flex flex-wrap items-center gap-2.5 px-4 pt-4 pb-3 sm:flex-nowrap sm:px-5">
        <div className="relative min-w-0 flex-1 basis-52">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            strokeWidth={2}
          />
          <Input
            ref={searchInputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder="Buscar o escanear código (F2)…"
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

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setOnlyAvailable((v) => !v)}
            className={cn(
              "inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-semibold transition-colors",
              onlyAvailable
                ? "border-panel bg-panel text-panel-foreground"
                : "bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            {onlyAvailable && <Check className="h-3.5 w-3.5 text-accent" />}
            Disponibles
          </button>

          <div
            className="inline-flex h-10 shrink-0 items-center gap-0.5 rounded-xl border bg-muted/50 p-1"
            role="group"
            aria-label="Cambiar vista"
          >
            <button
              type="button"
              onClick={() => changeViewMode("cards")}
              aria-label="Vista en tarjetas"
              title="Vista en tarjetas"
              className={cn(
                "inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors",
                viewMode === "cards"
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => changeViewMode("compact")}
              aria-label="Vista compacta"
              title="Vista compacta"
              className={cn(
                "inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors",
                viewMode === "compact"
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Rows3 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => changeViewMode("list")}
              aria-label="Vista en lista"
              title="Vista en lista"
              className={cn(
                "inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors",
                viewMode === "list"
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <List className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Row 2: Minimalist single-line category tabs (hides empty 0-product categories) */}
      <div className="flex items-center justify-between gap-3 border-b border-border/70">
        <CategoryChips
          categories={categories}
          value={cat}
          onChange={setCat}
          counts={categoryCounts}
          hideEmpty
          className="border-b-0"
        />
        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              setQ("");
              setCat("all");
              setOnlyAvailable(false);
            }}
            className="mr-4 inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold text-muted-foreground hover:text-foreground sm:mr-5"
          >
            <RotateCcw className="h-3 w-3" /> Limpiar
          </button>
        )}
      </div>

      {/* Product Showcase Grid / Compact / List or Integrated Empty State */}
      {list.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <IconBadge icon={Package} tone="muted" size="lg" className="mb-3" />
          <p className="text-base font-semibold text-foreground">No se encontraron productos</p>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Prueba con otro término, desactiva "Disponibles" o selecciona "Todas" las categorías.
          </p>
          {hasFilters && (
            <Button
              variant="outline"
              size="sm"
              className="mt-4"
              onClick={() => {
                setQ("");
                setCat("all");
                setOnlyAvailable(false);
              }}
            >
              <RotateCcw className="h-4 w-4" /> Limpiar filtros
            </Button>
          )}
        </div>
      ) : viewMode === "list" ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 sm:px-5">Producto</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Precio</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Disponible</th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap sm:px-5">Agregar</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => {
                const avail = available(p);
                const inTicket = inCartQty ? inCartQty(p) : 0;
                const out = avail <= 0;
                const low = !out && avail <= Number(p.min_stock);
                const combo = p.meta?.combo;
                const isCombo = Boolean(combo && combo.length > 0);
                const catItem = catById.get(p.category_id ?? "");
                const priceUsd = unitPrice(p, kind);

                return (
                  <tr
                    key={p.id}
                    className={cn(
                      "border-t transition-colors hover:bg-muted/35",
                      inTicket > 0 && "bg-accent/[0.06]",
                      out && "opacity-60",
                    )}
                  >
                    <td className="px-4 py-2.5 sm:px-5">
                      <div className="flex items-center gap-3">
                        {p.meta?.image ? (
                          <img
                            src={p.meta.image}
                            alt={p.name}
                            referrerPolicy="no-referrer"
                            className="h-10 w-10 shrink-0 rounded-xl border object-cover"
                          />
                        ) : (
                          <CategoryImage
                            category={catItem}
                            className="h-10 w-10 shrink-0 rounded-xl"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-semibold leading-snug text-foreground">{p.name}</p>
                            {inTicket > 0 && (
                              <span className="text-[11px] font-bold text-accent-foreground bg-accent/85 rounded-md px-1.5 py-0.5 tabular">
                                {fmtQty(inTicket)} en ticket
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {p.code}
                            {catItem ? ` · ${catItem.name}` : ""}
                            {isCombo ? " · Combo" : ""}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap tabular">
                      <p className="font-bold text-foreground">
                        {fmtUsd(priceUsd)}{" "}
                        <span className="text-xs font-normal text-muted-foreground">/{p.unit}</span>
                      </p>
                      {rate > 0 && (
                        <p className="text-[11px] text-muted-foreground">
                          {fmtBs(usdToBs(priceUsd, rate))}
                        </p>
                      )}
                    </td>
                    <td
                      className={cn(
                        "px-3 py-2.5 text-right whitespace-nowrap font-semibold tabular",
                        out ? "text-destructive" : low ? "text-warning" : "text-foreground",
                      )}
                    >
                      {out ? "Agotado" : `${fmtQty(avail)} ${isCombo ? "combos" : p.unit}`}
                    </td>
                    <td className="px-4 py-2.5 text-right sm:px-5">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {p.unit === "kg" && !out && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => openWeighPicker(p)}
                            className="h-8 px-2.5 text-xs whitespace-nowrap"
                            title="Elegir peso o monto en $"
                          >
                            <Scale className="h-3.5 w-3.5" /> Pesar
                          </Button>
                        )}
                        {p.presentations.map((pr) => (
                          <Button
                            key={pr.name}
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={avail < pr.qty}
                            onClick={() => onPick(p, pr)}
                            className="h-8 px-2.5 text-xs whitespace-nowrap"
                          >
                            {pr.name} ×{fmtQty(pr.qty)}
                          </Button>
                        ))}
                        <Button
                          type="button"
                          variant="accent"
                          size="sm"
                          disabled={out}
                          onClick={() => onPick(p, null)}
                          className="h-8 px-3 text-xs whitespace-nowrap"
                        >
                          <Plus className="h-3.5 w-3.5" /> 1 {p.unit}
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : viewMode === "compact" ? (
        <div
          className={cn(
            "grid gap-2.5 p-3 sm:p-4",
            compact ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3",
          )}
        >
          {list.map((p) => {
            const avail = available(p);
            const inTicket = inCartQty ? inCartQty(p) : 0;
            const out = avail <= 0;
            const low = !out && avail <= Number(p.min_stock);
            const combo = p.meta?.combo;
            const isCombo = Boolean(combo && combo.length > 0);
            const priceUsd = unitPrice(p, kind);

            return (
              <div
                key={p.id}
                className={cn(
                  "flex min-w-0 items-center gap-2.5 rounded-xl border bg-background px-3 py-2.5 transition-colors",
                  inTicket > 0 && "border-accent/80 bg-accent/[0.06]",
                  out ? "opacity-60" : "hover:border-panel/40 hover:bg-card",
                )}
              >
                <button
                  type="button"
                  disabled={out}
                  onClick={() => onPick(p, null)}
                  className="flex min-w-0 flex-1 items-center justify-between gap-2.5 text-left disabled:cursor-not-allowed"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold leading-tight text-foreground">
                      {p.name}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular text-muted-foreground">
                      <span
                        className={cn(
                          out
                            ? "font-semibold text-destructive"
                            : low
                              ? "font-semibold text-warning"
                              : "",
                        )}
                      >
                        {out ? "Agotado" : `${fmtQty(avail)} ${isCombo ? "cbo" : p.unit}`}
                      </span>
                      {inTicket > 0 && (
                        <span className="font-bold text-foreground">
                          {fmtQty(inTicket)} en ticket
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 text-right tabular">
                    <p className="text-sm font-extrabold leading-tight text-foreground">
                      {fmtUsd(priceUsd)}
                    </p>
                    {rate > 0 && (
                      <p className="text-[10px] leading-tight text-muted-foreground">
                        {fmtBs(usdToBs(priceUsd, rate))}
                      </p>
                    )}
                  </div>
                </button>
                {p.unit === "kg" && !out && (
                  <button
                    type="button"
                    onClick={() => openWeighPicker(p)}
                    aria-label={`Pesar ${p.name}`}
                    title="Elegir peso o monto ($)"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border bg-card text-muted-foreground transition-colors hover:border-panel/50 hover:text-foreground"
                  >
                    <Scale className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={out}
                  onClick={() => onPick(p, null)}
                  aria-label={`Agregar ${p.name}`}
                  className={cn(
                    "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors disabled:cursor-not-allowed",
                    out
                      ? "bg-muted text-muted-foreground"
                      : "bg-accent text-accent-foreground hover:bg-panel hover:text-accent",
                  )}
                >
                  <Plus className="h-4 w-4" strokeWidth={2.4} />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div
          className={cn(
            "grid gap-3.5 p-4 sm:p-5",
            compact
              ? "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3"
              : "grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3",
          )}
        >
          {list.map((p) => {
            const avail = available(p);
            const inTicket = inCartQty ? inCartQty(p) : 0;
            const out = avail <= 0;
            const low = !out && avail <= Number(p.min_stock);
            const combo = p.meta?.combo;
            const isCombo = Boolean(combo && combo.length > 0);
            const catItem = catById.get(p.category_id ?? "");
            const priceUsd = unitPrice(p, kind);

            return (
              <div
                key={p.id}
                className={cn(
                  "group flex min-w-0 flex-col justify-between rounded-xl border bg-background transition-all duration-150",
                  inTicket > 0 && "border-accent/80 bg-accent/[0.04]",
                  out ? "opacity-60" : "hover:border-panel/40 hover:bg-card hover:shadow-sm",
                )}
              >
                <button
                  type="button"
                  disabled={out}
                  onClick={() => onPick(p, null)}
                  className="flex flex-1 flex-col gap-3 p-3.5 text-left disabled:cursor-not-allowed"
                >
                  {/* Top row: crisp side thumbnail + clean unboxed metadata & full readable title */}
                  <div className="flex items-start gap-3">
                    {p.meta?.image ? (
                      <img
                        src={p.meta.image}
                        alt={p.name}
                        referrerPolicy="no-referrer"
                        className="h-14 w-14 shrink-0 rounded-xl border object-cover"
                      />
                    ) : (
                      <CategoryImage category={catItem} className="h-14 w-14 shrink-0 rounded-xl" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-[11px] font-medium text-muted-foreground">
                          {p.code}
                          {p.meta?.brand || catItem?.name
                            ? ` · ${p.meta?.brand ?? catItem?.name}`
                            : ""}
                        </p>
                        {inTicket > 0 && (
                          <span className="shrink-0 rounded-md bg-accent px-1.5 py-0.5 text-[10px] font-bold text-accent-foreground tabular">
                            {fmtQty(inTicket)} en ticket
                          </span>
                        )}
                      </div>
                      <h3 className="mt-0.5 line-clamp-2 font-sans text-sm font-semibold leading-snug text-foreground">
                        {p.name}
                      </h3>
                      <p
                        className={cn(
                          "mt-1 text-xs font-medium tabular",
                          out ? "text-destructive" : low ? "text-warning" : "text-muted-foreground",
                        )}
                      >
                        {out ? (
                          "Sin existencia"
                        ) : (
                          <>
                            Disp. {fmtQty(avail)} {isCombo ? "combos" : p.unit}
                            {low ? " · Stock bajo" : ""}
                          </>
                        )}
                        {isCombo && (
                          <span className="ml-1.5 inline-flex items-center gap-0.5 font-semibold text-info">
                            · <Sparkles className="h-3 w-3" /> Combo
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Bottom price & action row */}
                  <div className="mt-auto flex items-end justify-between gap-3 border-t border-border/60 pt-2.5">
                    <div className="min-w-0">
                      <p className="font-display text-2xl font-extrabold leading-none tracking-tight text-foreground tabular">
                        {fmtUsd(priceUsd)}
                        <span className="ml-1 font-sans text-xs font-semibold text-muted-foreground">
                          /{p.unit}
                        </span>
                      </p>
                      {rate > 0 && (
                        <p className="mt-1 text-xs font-medium text-muted-foreground tabular">
                          {fmtBs(usdToBs(priceUsd, rate))}
                        </p>
                      )}
                    </div>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-bold uppercase tracking-wide transition-colors",
                        out
                          ? "bg-muted text-muted-foreground"
                          : "bg-accent text-accent-foreground group-hover:bg-panel group-hover:text-accent",
                      )}
                    >
                      <Plus className="h-3.5 w-3.5" strokeWidth={2.4} />
                      Agregar
                    </span>
                  </div>
                </button>

                {(p.unit === "kg" || p.presentations.length > 0) && (
                  <div className="flex flex-wrap gap-1.5 border-t border-border/60 bg-muted/30 px-3.5 py-2.5">
                    {p.unit === "kg" && !out && (
                      <button
                        type="button"
                        onClick={() => openWeighPicker(p)}
                        className="inline-flex min-w-[120px] flex-1 items-center justify-center gap-1.5 rounded-lg border bg-card px-2.5 py-1.5 text-xs font-semibold text-foreground transition-colors hover:border-panel/50 hover:bg-accent/15"
                      >
                        <Scale className="h-3.5 w-3.5 text-muted-foreground" />
                        Pesar / por monto $
                      </button>
                    )}
                    {p.presentations.map((pr) => (
                      <button
                        key={pr.name}
                        type="button"
                        disabled={avail < pr.qty}
                        onClick={() => onPick(p, pr)}
                        className="inline-flex min-w-[140px] flex-1 items-center justify-between gap-2 rounded-lg border bg-card px-2.5 py-1.5 text-left text-xs font-semibold text-foreground transition-colors hover:border-panel/50 hover:bg-accent/15 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <span className="truncate">
                          + {pr.name} ×{fmtQty(pr.qty)}
                        </span>
                        <span className="shrink-0 font-bold tabular text-foreground">
                          {fmtUsd(presentationPrice(pr, kind))}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Quick weight / dollar-amount picker for kg products */}
      <Dialog open={!!weighing} onOpenChange={(v) => !v && setWeighing(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="page-title text-2xl">
              {weighing?.name ?? "Pesar producto"}
            </DialogTitle>
          </DialogHeader>
          {weighing && (
            <form onSubmit={submitWeigh} className="space-y-4">
              <div className="flex items-center justify-between rounded-xl bg-muted/50 px-3 py-2 text-xs">
                <span className="text-muted-foreground">
                  Precio ({kind === "mayor" ? "mayor" : "detal"}):{" "}
                  <b className="text-foreground tabular">{fmtUsd(weighPrice)}/kg</b>
                </span>
                <span className="text-muted-foreground tabular">
                  Disp. <b className="text-foreground">{fmtQty(weighAvail)} kg</b>
                </span>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {QUICK_KG_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={preset > weighAvail + 0.0005}
                    onClick={() => handleKgChange(String(preset))}
                    className={cn(
                      "rounded-xl border px-2 py-2 text-xs font-bold tabular transition-colors disabled:opacity-40",
                      Math.abs(weighQty - preset) < 0.001
                        ? "border-panel bg-panel text-panel-foreground"
                        : "bg-background text-foreground hover:bg-muted",
                    )}
                  >
                    {fmtQty(preset)} kg
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="weighKg">Cantidad (kg)</Label>
                  <Input
                    id="weighKg"
                    inputMode="decimal"
                    className="tabular font-semibold"
                    value={kgInput}
                    onChange={(e) => handleKgChange(e.target.value)}
                    placeholder="0,500"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="weighUsd">Por monto ($)</Label>
                  <Input
                    id="weighUsd"
                    inputMode="decimal"
                    className="tabular font-semibold"
                    value={usdInput}
                    onChange={(e) => handleUsdChange(e.target.value)}
                    placeholder="Ej. 5"
                  />
                </div>
              </div>

              {weighQty > 0 && rate > 0 && (
                <p className="text-center text-xs text-muted-foreground tabular">
                  Total estimado:{" "}
                  <b className="text-foreground">{fmtUsd(round2(weighQty * weighPrice))}</b> ·{" "}
                  {fmtBs(usdToBs(round2(weighQty * weighPrice), rate))}
                </p>
              )}

              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => setWeighing(null)}>
                  Cancelar
                </Button>
                <Button type="submit" variant="accent" disabled={weighQty <= 0}>
                  Agregar {weighQty > 0 ? `${fmtQty(weighQty)} kg` : ""}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
