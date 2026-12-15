import { useMemo, useState, type KeyboardEvent } from "react";
import {
  Check,
  LayoutGrid,
  List,
  Package,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CategoryImage } from "./CategoryImage";
import { IconBadge } from "./ModernIcons";
import type { Category, Product } from "@/lib/db";
import { fmtBs, fmtQty, fmtUsd, usdToBs } from "@/lib/format";
import { presentationPrice, unitPrice, type PriceKind, type Presentation } from "@/lib/pricing";
import { cn } from "@/lib/utils";

/**
 * Portal-style category folder tabs matching Ventas (`ventas.tsx`).
 * Clean top-attached tab strip with integrated icon + count, zero chunky pill clutter.
 */
export function CategoryChips({
  categories,
  value,
  onChange,
  counts,
  variant = "tabs",
}: {
  categories: Category[];
  value: string;
  onChange: (v: string) => void;
  counts?: Record<string, number>;
  variant?: "tabs" | "underline";
}) {
  if (variant === "underline") {
    return (
      <div className="flex max-w-full items-center gap-1 overflow-x-auto border-b border-border/70 pb-0">
        <button
          type="button"
          onClick={() => onChange("all")}
          className={cn(
            "relative inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-xs font-semibold transition-colors sm:text-sm",
            value === "all"
              ? "border-accent text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
          <span>Todas</span>
          {counts?.["all"] !== undefined && (
            <span
              className={cn(
                "text-[11px] font-bold tabular",
                value === "all" ? "text-foreground" : "opacity-70",
              )}
            >
              {counts["all"]}
            </span>
          )}
        </button>
        {categories.map((c) => {
          const active = value === c.id;
          const count = counts?.[c.id];
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onChange(c.id)}
              className={cn(
                "relative inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-xs font-semibold transition-colors sm:text-sm",
                active
                  ? "border-accent text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <CategoryImage category={c} variant="chip" className="h-4 w-4 shrink-0" />
              <span>{c.name}</span>
              {count !== undefined && (
                <span
                  className={cn(
                    "text-[11px] font-bold tabular",
                    active ? "text-foreground" : "opacity-70",
                  )}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex items-end gap-1.5 overflow-x-auto border-b bg-muted/35 px-3 pt-2.5 sm:px-5">
      <button
        type="button"
        onClick={() => onChange("all")}
        className={cn(
          "group relative -mb-px inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-t-xl border px-3.5 py-2.5 text-xs font-semibold transition-all duration-150 sm:px-4 sm:text-sm",
          value === "all"
            ? "border-border border-b-card bg-card text-foreground shadow-[0_-1px_0_0_rgba(0,0,0,0.02)]"
            : "border-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground",
        )}
      >
        <span
          className={cn(
            "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg transition-colors",
            value === "all"
              ? "bg-panel text-accent"
              : "bg-muted text-muted-foreground group-hover:text-foreground",
          )}
        >
          <LayoutGrid className="h-3.5 w-3.5" strokeWidth={2.2} />
        </span>
        <span>Todas</span>
        {counts?.["all"] !== undefined && (
          <span
            className={cn(
              "rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular",
              value === "all" ? "bg-accent text-accent-foreground" : "bg-muted text-foreground",
            )}
          >
            {counts["all"]}
          </span>
        )}
      </button>

      {categories.map((c) => {
        const active = value === c.id;
        const count = counts?.[c.id];
        return (
          <button
            key={c.id}
            type="button"
            onClick={() => onChange(c.id)}
            className={cn(
              "group relative -mb-px inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-t-xl border px-3.5 py-2.5 text-xs font-semibold transition-all duration-150 sm:px-4 sm:text-sm",
              active
                ? "border-border border-b-card bg-card text-foreground shadow-[0_-1px_0_0_rgba(0,0,0,0.02)]"
                : "border-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground",
            )}
          >
            <CategoryImage category={c} variant="tile" className="h-6 w-6 shrink-0 rounded-lg" />
            <span>{c.name}</span>
            {count !== undefined && (
              <span
                className={cn(
                  "rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular",
                  active ? "bg-accent text-accent-foreground" : "bg-muted text-foreground",
                )}
              >
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Unified Ventas-style POS product showcase ("la vitrina").
 * Features folder-style category tabs, integrated filter bar, Grid/List view toggle,
 * Enter/barcode instant-add, and crisp horizontal cards that fit every number cleanly.
 */
export function ProductPicker({
  products,
  categories,
  kind,
  available,
  onPick,
  compact = false,
  rate = 0,
}: {
  products: Product[];
  categories: Category[];
  kind: PriceKind;
  /** Units still available for a product (stock - reserved - in cart). */
  available: (p: Product) => number;
  onPick: (p: Product, pres: Presentation | null) => void;
  compact?: boolean;
  rate?: number;
}) {
  const [cat, setCat] = useState("all");
  const [q, setQ] = useState("");
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [viewMode, setViewMode] = useState<"cards" | "list">("cards");
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const { activeCount, categoryCounts } = useMemo(() => {
    const counts: Record<string, number> = { all: 0 };
    for (const p of products) {
      if (!p.active) continue;
      if (onlyAvailable && available(p) <= 0) continue;
      counts["all"] = (counts["all"] ?? 0) + 1;
      if (p.category_id) counts[p.category_id] = (counts[p.category_id] ?? 0) + 1;
    }
    return { activeCount: counts["all"] ?? 0, categoryCounts: counts };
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

  const hasFilters = q.trim().length > 0 || onlyAvailable || cat !== "all";

  return (
    <section className="overflow-hidden rounded-2xl border bg-card shadow-card">
      {/* Category Folder Tabs Strip (matching Ventas) */}
      <CategoryChips
        categories={categories}
        value={cat}
        onChange={setCat}
        counts={categoryCounts}
      />

      {/* Integrated Filter & View Bar */}
      <div className="space-y-3 border-b bg-card px-4 py-3.5 sm:px-5">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              strokeWidth={2.2}
            />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Buscar o escanear código / barra (Enter agrega)…"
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

          <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
            <button
              type="button"
              onClick={() => setOnlyAvailable((v) => !v)}
              className={cn(
                "inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-semibold transition-colors",
                onlyAvailable
                  ? "border-panel bg-panel text-panel-foreground shadow-xs"
                  : "bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              {onlyAvailable && <Check className="h-3.5 w-3.5 text-accent" />}
              Solo disponibles
            </button>

            <div className="inline-flex items-center gap-0.5 rounded-xl border bg-muted/60 p-1">
              <button
                type="button"
                onClick={() => setViewMode("cards")}
                aria-label="Vista en tarjetas"
                title="Vista en tarjetas"
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors",
                  viewMode === "cards"
                    ? "bg-panel text-panel-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Tarjetas</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                aria-label="Vista en lista"
                title="Vista en lista"
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors",
                  viewMode === "list"
                    ? "bg-panel text-panel-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <List className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Lista</span>
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="tabular">
            Mostrando <b className="text-foreground">{list.length}</b> de {activeCount} productos
            activos · Tarifa{" "}
            <b className="text-foreground">{kind === "mayor" ? "Al mayor" : "Al detal"}</b>
          </span>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setQ("");
                setCat("all");
                setOnlyAvailable(false);
              }}
              className="inline-flex items-center gap-1 font-semibold text-foreground hover:underline"
            >
              <RotateCcw className="h-3 w-3" /> Limpiar filtros
            </button>
          )}
        </div>
      </div>

      {/* Product Showcase Grid / Table or Integrated Empty State */}
      {list.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <IconBadge icon={Package} tone="muted" size="lg" className="mb-3" />
          <p className="text-base font-semibold text-foreground">No se encontraron productos</p>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Prueba con otro término, desactiva "Solo disponibles" o selecciona "Todas" las
            categorías.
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
                          <p className="font-semibold leading-snug text-foreground">{p.name}</p>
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
                      <p className="text-[11px] font-medium text-muted-foreground">
                        {p.code}
                        {p.meta?.brand || catItem?.name
                          ? ` · ${p.meta?.brand ?? catItem?.name}`
                          : ""}
                      </p>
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

                {p.presentations.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 border-t border-border/60 bg-muted/30 px-3.5 py-2.5">
                    {p.presentations.map((pr) => (
                      <button
                        key={pr.name}
                        type="button"
                        disabled={avail < pr.qty}
                        onClick={() => onPick(p, pr)}
                        className="inline-flex flex-1 min-w-[140px] items-center justify-between gap-2 rounded-lg border bg-card px-2.5 py-1.5 text-left text-xs font-semibold text-foreground transition-colors hover:border-panel/50 hover:bg-accent/15 disabled:cursor-not-allowed disabled:opacity-40"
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
    </section>
  );
}
