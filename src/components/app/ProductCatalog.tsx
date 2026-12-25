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
import { CategoryPanel, useCollapsedPanel } from "./CategoryPanel";
import { IconBadge } from "./ModernIcons";
import type { Category, Product } from "@/lib/db";
import { fmtBs, fmtQty, fmtUsd, usdToBs } from "@/lib/format";
import { presentationPrice, unitPrice, type PriceKind, type Presentation } from "@/lib/pricing";
import { cn } from "@/lib/utils";

/**
 * Catálogo de productos para vender o revisar stock: panel de categorías plegable a la
 * izquierda, buscador, y vista en tarjetas con imagen grande o en lista.
 */
export function ProductPicker({
  products,
  categories,
  kind,
  available,
  onPick,
  compact = false,
  rate = 0,
  panelKey = "catalogo",
}: {
  products: Product[];
  categories: Category[];
  kind: PriceKind;
  /** Units still available for a product (stock - reserved - in cart). */
  available: (p: Product) => number;
  onPick: (p: Product, pres: Presentation | null) => void;
  compact?: boolean;
  rate?: number;
  /** Clave para recordar si el panel de categorías está plegado en esta pantalla. */
  panelKey?: string;
}) {
  const [cat, setCat] = useState("all");
  const [q, setQ] = useState("");
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [viewMode, setViewMode] = useState<"cards" | "list">("cards");
  const panel = useCollapsedPanel(`${panelKey}-categorias`);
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

  function resetFilters() {
    setQ("");
    setCat("all");
    setOnlyAvailable(false);
  }

  return (
    <section className="rounded-2xl border bg-card shadow-card">
      <div className="space-y-3 p-3 sm:p-4">
        <CategoryPanel
          layout="top"
          categories={categories}
          value={cat}
          onChange={setCat}
          counts={categoryCounts}
          collapsed={panel.collapsed}
          onToggle={panel.toggle}
        />

        <div className="min-w-0 space-y-3">
          {/* Barra de búsqueda y vista */}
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
                placeholder="Buscar o escanear (Enter agrega)…"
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
                aria-pressed={onlyAvailable}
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
                onClick={resetFilters}
                className="inline-flex items-center gap-1 font-semibold text-foreground hover:underline"
              >
                <RotateCcw className="h-3 w-3" /> Limpiar filtros
              </button>
            )}
          </div>

          {/* Contenido */}
          {list.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-14 text-center">
              <IconBadge icon={Package} tone="muted" size="lg" className="mb-3" />
              <p className="text-base font-semibold text-foreground">No se encontraron productos</p>
              <p className="mt-1 max-w-md text-sm text-muted-foreground">
                Prueba con otro término, desactiva "Solo disponibles" o selecciona "Todas" las
                categorías.
              </p>
              {hasFilters && (
                <Button variant="outline" size="sm" className="mt-4" onClick={resetFilters}>
                  <RotateCcw className="h-4 w-4" /> Limpiar filtros
                </Button>
              )}
            </div>
          ) : viewMode === "list" ? (
            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5">Producto</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Precio</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Disponible</th>
                    <th className="px-4 py-2.5 text-right whitespace-nowrap">Agregar</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((p) => {
                    const avail = available(p);
                    const out = avail <= 0;
                    const low = !out && avail <= Number(p.min_stock);
                    const isCombo = Boolean(p.meta?.combo && p.meta.combo.length > 0);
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
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-3">
                            {p.meta?.image ? (
                              <img
                                src={p.meta.image}
                                alt={p.name}
                                referrerPolicy="no-referrer"
                                className="h-11 w-11 shrink-0 rounded-xl border object-cover"
                              />
                            ) : (
                              <CategoryImage
                                category={catItem}
                                className="h-11 w-11 shrink-0 rounded-xl"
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
                            <span className="text-xs font-normal text-muted-foreground">
                              /{p.unit}
                            </span>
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
                        <td className="px-4 py-2.5 text-right">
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
                "grid gap-3",
                compact
                  ? "grid-cols-2 xl:grid-cols-3"
                  : "grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4",
              )}
            >
              {list.map((p) => {
                const avail = available(p);
                const out = avail <= 0;
                const low = !out && avail <= Number(p.min_stock);
                const isCombo = Boolean(p.meta?.combo && p.meta.combo.length > 0);
                const catItem = catById.get(p.category_id ?? "");
                const priceUsd = unitPrice(p, kind);

                return (
                  <article
                    key={p.id}
                    className={cn(
                      "group flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-background transition-all duration-150",
                      out
                        ? "opacity-60"
                        : "hover:-translate-y-0.5 hover:border-panel/40 hover:shadow-md",
                    )}
                  >
                    <button
                      type="button"
                      disabled={out}
                      onClick={() => onPick(p, null)}
                      aria-label={`Agregar 1 ${p.unit} de ${p.name}`}
                      className="flex flex-1 flex-col text-left disabled:cursor-not-allowed"
                    >
                      {/* Imagen grande */}
                      <div className="relative aspect-[4/3] w-full overflow-hidden bg-muted">
                        {p.meta?.image ? (
                          <img
                            src={p.meta.image}
                            alt={p.name}
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                        ) : (
                          <CategoryImage
                            category={catItem}
                            className="h-full w-full rounded-none"
                          />
                        )}
                        <span
                          className={cn(
                            "absolute left-2 top-2 rounded-lg px-2 py-1 text-[11px] font-bold tabular shadow-sm",
                            out
                              ? "bg-destructive text-destructive-foreground"
                              : low
                                ? "bg-warning-soft text-warning ring-1 ring-warning/30"
                                : "bg-card/95 text-foreground",
                          )}
                        >
                          {out ? "Agotado" : `${fmtQty(avail)} ${isCombo ? "combos" : p.unit}`}
                        </span>
                        {isCombo && (
                          <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-lg bg-info-soft px-2 py-1 text-[11px] font-bold text-info shadow-sm ring-1 ring-info/20">
                            <Sparkles className="h-3 w-3" /> Combo
                          </span>
                        )}
                      </div>

                      {/* Datos */}
                      <div className="flex flex-1 flex-col gap-1 p-3">
                        <p className="truncate text-[11px] font-medium text-muted-foreground">
                          {p.code}
                          {catItem ? ` · ${catItem.name}` : ""}
                        </p>
                        <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-foreground">
                          {p.name}
                        </h3>
                        <div className="mt-auto flex items-end justify-between gap-2 pt-2">
                          <div className="min-w-0">
                            <p className="font-display text-xl font-extrabold leading-none tracking-tight text-foreground tabular">
                              {fmtUsd(priceUsd)}
                              <span className="ml-1 font-sans text-[11px] font-semibold text-muted-foreground">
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
                              "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors",
                              out
                                ? "bg-muted text-muted-foreground"
                                : "bg-accent text-accent-foreground group-hover:bg-panel group-hover:text-accent",
                            )}
                          >
                            <Plus className="h-4.5 w-4.5" strokeWidth={2.5} />
                          </span>
                        </div>
                      </div>
                    </button>

                    {p.presentations.length > 0 && (
                      <div className="flex flex-col gap-1 border-t bg-muted/30 p-2">
                        {p.presentations.map((pr) => (
                          <button
                            key={pr.name}
                            type="button"
                            disabled={avail < pr.qty}
                            onClick={() => onPick(p, pr)}
                            className="inline-flex w-full items-center justify-between gap-2 rounded-lg border bg-card px-2.5 py-1.5 text-left text-xs font-semibold text-foreground transition-colors hover:border-panel/50 hover:bg-accent/15 disabled:cursor-not-allowed disabled:opacity-40"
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
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
