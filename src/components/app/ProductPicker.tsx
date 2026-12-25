import { LayoutGrid } from "lucide-react";
import { CategoryImage } from "./CategoryImage";
import type { Category } from "@/lib/db";
import { cn } from "@/lib/utils";

export { ProductPicker } from "./ProductCatalog";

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
