import { useEffect, useState } from "react";
import { Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { fmtQty, fmtUsd } from "@/lib/format";
import type { DocItem } from "@/lib/pricing";
import { cn } from "@/lib/utils";

function QtyInput({
  value,
  onCommit,
  dark,
}: {
  value: number;
  onCommit: (n: number) => void;
  dark: boolean;
}) {
  const [draft, setDraft] = useState(String(value).replace(".", ","));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(String(value).replace(".", ","));
  }, [value, focused]);

  return (
    <input
      inputMode="decimal"
      value={focused ? draft : String(value).replace(".", ",")}
      onFocus={() => {
        setFocused(true);
        setDraft(String(value).replace(".", ","));
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const n = Number(raw.replace(",", "."));
        if (Number.isFinite(n) && n > 0 && !raw.endsWith(",") && !raw.endsWith(".")) {
          onCommit(n);
        }
      }}
      onBlur={() => {
        setFocused(false);
        const n = Number(draft.replace(",", "."));
        if (Number.isFinite(n) && n > 0) onCommit(n);
        else setDraft(String(value).replace(".", ","));
      }}
      className={cn(
        "h-8 w-14 rounded-md border text-center text-xs font-bold tabular focus:outline-none focus:ring-1 focus:ring-accent sm:text-sm",
        dark
          ? "border-panel-foreground/20 bg-panel-foreground/5 text-panel-foreground"
          : "bg-background",
      )}
    />
  );
}

/** Lines of a ticket / order with spacious +/- steppers. `dark` matches the navy ticket panel. */
export function CartLines({
  lines,
  onCount,
  onRemove,
  dark = false,
  empty = "Toca un producto para agregarlo.",
}: {
  lines: DocItem[];
  onCount: (index: number, count: number) => void;
  onRemove: (index: number) => void;
  dark?: boolean;
  empty?: string;
}) {
  if (lines.length === 0) {
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center py-10 text-center",
          dark ? "text-panel-muted" : "text-muted-foreground",
        )}
      >
        <span
          className={cn(
            "mb-3 flex h-12 w-12 items-center justify-center rounded-2xl ring-1 ring-inset",
            dark
              ? "bg-panel-foreground/10 text-accent ring-panel-foreground/15"
              : "bg-muted text-muted-foreground ring-border",
          )}
        >
          <ShoppingBag className="h-6 w-6" strokeWidth={2} />
        </span>
        <p className="max-w-[200px] text-sm">{empty}</p>
      </div>
    );
  }
  return (
    <ul className={cn("divide-y", dark ? "divide-panel-foreground/10" : "")}>
      {lines.map((l, i) => {
        const step = l.presentation ? 1 : l.unit === "kg" ? 0.25 : 1;
        return (
          <li
            key={l.product_id + (l.presentation ?? "")}
            className="space-y-1.5 py-3 first:pt-2 last:pb-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-sm font-semibold leading-snug">{l.name}</p>
                <p
                  className={cn(
                    "mt-0.5 text-[11px] tabular",
                    dark ? "text-panel-muted" : "text-muted-foreground",
                  )}
                >
                  {l.presentation ? `${l.presentation} ×${fmtQty(l.pres_qty)} · ` : ""}
                  {fmtUsd(l.price)} / {l.presentation ? "emp." : l.unit}
                </p>
              </div>
              <p className="shrink-0 text-right text-sm font-bold tabular">
                {fmtUsd(l.line_total)}
              </p>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Menos"
                  onClick={() =>
                    l.count - step <= 0
                      ? onRemove(i)
                      : onCount(i, Math.round((l.count - step) * 1000) / 1000)
                  }
                  className={cn(
                    "flex h-8 w-8 items-center justify-center rounded-lg border transition-colors",
                    dark
                      ? "border-panel-foreground/15 bg-panel-foreground/10 hover:bg-panel-foreground/20"
                      : "bg-muted hover:bg-secondary",
                  )}
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <QtyInput value={l.count} onCommit={(n) => onCount(i, n)} dark={dark} />
                <button
                  type="button"
                  aria-label="Más"
                  onClick={() => onCount(i, Math.round((l.count + step) * 1000) / 1000)}
                  className={cn(
                    "flex h-8 w-8 items-center justify-center rounded-lg border transition-colors",
                    dark
                      ? "border-panel-foreground/15 bg-panel-foreground/10 hover:bg-panel-foreground/20"
                      : "bg-muted hover:bg-secondary",
                  )}
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              <button
                type="button"
                aria-label="Quitar"
                onClick={() => onRemove(i)}
                className={cn(
                  "rounded-lg p-1.5 transition-colors",
                  dark
                    ? "text-panel-muted hover:bg-panel-foreground/10 hover:text-panel-foreground"
                    : "text-muted-foreground hover:bg-destructive/10 hover:text-destructive",
                )}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
