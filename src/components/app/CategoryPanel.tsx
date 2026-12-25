import { useEffect, useState, type ReactNode } from "react";
import { LayoutGrid, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { CategoryImage } from "./CategoryImage";
import type { Category } from "@/lib/db";
import { cn } from "@/lib/utils";

const STORAGE_PREFIX = "el_nonno_ui_";

/**
 * Estado "panel plegado" que se recuerda en este navegador.
 * Se lee en un efecto (después de montar) para que el render del servidor y el del
 * cliente coincidan.
 */
export function useCollapsedPanel(storageKey: string, initial = false) {
  const key = STORAGE_PREFIX + storageKey;
  const [collapsed, setCollapsed] = useState(initial);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(key);
      if (saved !== null) setCollapsed(saved === "1");
    } catch {
      // Sin acceso a localStorage (modo privado, etc.): se usa el valor inicial.
    }
  }, [key]);

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    try {
      window.localStorage.setItem(key, next ? "1" : "0");
    } catch {
      // Ignorado: la preferencia solo dura mientras la página esté abierta.
    }
  }

  return { collapsed, toggle };
}

function CategoryItem({
  active,
  onClick,
  icon,
  label,
  count,
  layout,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
  count: number;
  layout: "side" | "top";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "group inline-flex items-center gap-2 text-left text-sm font-medium transition-colors",
        layout === "side" ? "rounded-xl px-2 py-1.5 lg:w-full" : "rounded-xl border px-2.5 py-1.5",
        active
          ? layout === "side"
            ? "bg-panel text-panel-foreground shadow-sm"
            : "border-panel bg-panel text-panel-foreground shadow-sm"
          : layout === "side"
            ? "text-foreground hover:bg-muted/70"
            : "border-transparent bg-card text-foreground hover:border-border hover:bg-muted/50",
      )}
    >
      <span className="shrink-0">{icon}</span>
      <span className={cn("truncate", layout === "side" && "min-w-0 flex-1")}>{label}</span>
      <span
        className={cn(
          "shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular",
          active
            ? "bg-accent text-accent-foreground"
            : count > 0
              ? "bg-muted text-foreground"
              : "bg-muted/60 text-muted-foreground",
        )}
      >
        {count}
      </span>
    </button>
  );
}

/**
 * Panel de categorías con conteos que se puede plegar.
 * - `side`: columna a la izquierda (pantallas anchas, p. ej. Inventario).
 * - `top`: fila horizontal de chips encima del catálogo (p. ej. Mostrador), para dar todo el
 *   ancho a los productos.
 */
export function CategoryPanel({
  categories,
  value,
  onChange,
  counts,
  collapsed,
  onToggle,
  layout = "side",
  title = "Categorías",
}: {
  categories: Category[];
  value: string;
  onChange: (value: string) => void;
  counts: Record<string, number>;
  collapsed: boolean;
  onToggle: () => void;
  layout?: "side" | "top";
  title?: string;
}) {
  const selectedLabel =
    value === "all" ? "Todas" : (categories.find((c) => c.id === value)?.name ?? "Todas");

  if (collapsed) {
    if (layout === "top") {
      return (
        <button
          type="button"
          onClick={onToggle}
          className="inline-flex items-center gap-2 self-start rounded-xl border bg-card px-3 py-2 text-xs font-semibold text-foreground shadow-xs transition-colors hover:bg-muted/60"
        >
          <PanelLeftOpen className="h-4 w-4 text-muted-foreground" />
          Mostrar categorías
          <span className="text-muted-foreground">· {selectedLabel}</span>
        </button>
      );
    }
    return (
      <div className="flex shrink-0 lg:w-11 lg:flex-col lg:items-center">
        <button
          type="button"
          onClick={onToggle}
          aria-label="Mostrar categorías"
          title="Mostrar categorías"
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border bg-card text-muted-foreground shadow-xs transition-colors hover:bg-muted hover:text-foreground"
        >
          <PanelLeftOpen className="h-4 w-4" />
        </button>
      </div>
    );
  }

  const header = (
    <div
      className={cn(
        "flex items-center justify-between",
        layout === "side" ? "mb-1.5 px-1.5" : "gap-2",
      )}
    >
      <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
        {title}
      </span>
      <button
        type="button"
        onClick={onToggle}
        aria-label="Ocultar categorías"
        title="Ocultar categorías"
        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <PanelLeftClose className="h-4 w-4" />
      </button>
    </div>
  );

  const items = (
    <nav
      aria-label="Filtrar por categoría"
      className={cn(
        layout === "side" ? "flex flex-wrap gap-1 lg:flex-col" : "flex flex-wrap gap-1.5",
      )}
    >
      <CategoryItem
        layout={layout}
        active={value === "all"}
        onClick={() => onChange("all")}
        icon={
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-muted text-foreground">
            <LayoutGrid className="h-3.5 w-3.5" strokeWidth={2.2} />
          </span>
        }
        label="Todas"
        count={counts["all"] ?? 0}
      />
      {categories.map((c) => (
        <CategoryItem
          key={c.id}
          layout={layout}
          active={value === c.id}
          onClick={() => onChange(c.id)}
          icon={
            <CategoryImage
              category={c}
              variant="tile"
              className={layout === "side" ? "h-7 w-7 rounded-lg" : "h-6 w-6 rounded-md"}
            />
          }
          label={c.name}
          count={counts[c.id] ?? 0}
        />
      ))}
    </nav>
  );

  if (layout === "top") {
    return (
      <div className="w-full rounded-xl border bg-muted/30 p-2.5">
        {header}
        <div className="mt-2">{items}</div>
      </div>
    );
  }

  return (
    <aside className="w-full min-w-0 shrink-0 rounded-2xl border bg-card p-2.5 shadow-xs lg:sticky lg:top-4 lg:w-56 lg:self-start xl:w-60">
      {header}
      {items}
    </aside>
  );
}
