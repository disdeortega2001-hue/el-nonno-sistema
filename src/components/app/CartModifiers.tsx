import { useState } from "react";
import { ChevronDown, Percent } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { fmtUsd, parseAmount } from "@/lib/format";
import type { SaleTotalsBreakdown } from "@/lib/pricing";
import { cn } from "@/lib/utils";

export function CartModifiers({
  totals,
  discountEnabled,
  discountPct,
  discountUsd,
  applyIva,
  applyIgtf,
  onDiscountEnabled,
  onDiscountPct,
  onDiscountUsd,
  onApplyIva,
  onApplyIgtf,
  dark = false,
}: {
  totals: SaleTotalsBreakdown;
  discountEnabled: boolean;
  discountPct: number;
  discountUsd: number;
  applyIva: boolean;
  applyIgtf: boolean;
  onDiscountEnabled: (v: boolean) => void;
  onDiscountPct: (v: number) => void;
  onDiscountUsd: (v: number) => void;
  onApplyIva: (v: boolean) => void;
  onApplyIgtf: (v: boolean) => void;
  dark?: boolean;
}) {
  const hasDiscount = discountEnabled || discountPct > 0 || discountUsd > 0;
  const activeTag = hasDiscount ? "Descuento" : applyIva ? "IVA 16%" : applyIgtf ? "IGTF 3%" : null;
  const [open, setOpen] = useState(Boolean(activeTag));
  const [mode, setMode] = useState<"pct" | "usd">(
    discountUsd > 0 && discountPct === 0 ? "usd" : "pct",
  );

  return (
    <div
      className={cn(
        "rounded-lg border px-2.5 py-2 text-xs",
        dark ? "border-panel-foreground/15 bg-panel-foreground/5" : "bg-muted/30",
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex w-full items-center justify-between font-semibold",
          dark
            ? "text-panel-muted hover:text-panel-foreground"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <span className="inline-flex items-center gap-1.5">
          <Percent className="h-3.5 w-3.5" />
          Descuento / IVA / IGTF
          {activeTag && (
            <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-bold text-accent-foreground">
              {activeTag}
            </span>
          )}
        </span>
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="mt-2 space-y-2 border-t border-current/10 pt-2">
          <div className="flex items-center justify-between">
            <Label
              htmlFor="mod-discount-switch"
              className={cn("text-xs font-medium", dark && "text-panel-foreground")}
            >
              Descuento
            </Label>
            <div className="flex items-center gap-2">
              {totals.discountUsd > 0 && (
                <span className="tabular font-semibold text-accent">
                  -{fmtUsd(totals.discountUsd)}
                </span>
              )}
              <Switch
                id="mod-discount-switch"
                checked={hasDiscount}
                onCheckedChange={(checked) => {
                  onDiscountEnabled(checked);
                }}
              />
            </div>
          </div>

          {hasDiscount && (
            <div className="flex items-center gap-1.5 pl-1">
              <div
                className={cn(
                  "inline-flex rounded-md border p-0.5 text-[11px]",
                  dark ? "border-panel-foreground/20" : "",
                )}
              >
                <button
                  type="button"
                  onClick={() => {
                    setMode("pct");
                    onDiscountUsd(0);
                  }}
                  className={cn(
                    "rounded px-1.5 py-0.5 font-semibold",
                    mode === "pct" ? "bg-accent text-accent-foreground" : "opacity-75",
                  )}
                >
                  % Desc.
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("usd");
                    onDiscountPct(0);
                  }}
                  className={cn(
                    "rounded px-1.5 py-0.5 font-semibold",
                    mode === "usd" ? "bg-accent text-accent-foreground" : "opacity-75",
                  )}
                >
                  $ Desc.
                </button>
              </div>
              <Input
                inputMode="decimal"
                placeholder={mode === "pct" ? "0 %" : "0,00 $"}
                value={
                  mode === "pct"
                    ? discountPct > 0
                      ? String(discountPct)
                      : ""
                    : discountUsd > 0
                      ? String(discountUsd)
                      : ""
                }
                onChange={(e) => {
                  const n = parseAmount(e.target.value);
                  if (mode === "pct") onDiscountPct(n);
                  else onDiscountUsd(n);
                }}
                className={cn(
                  "h-7 flex-1 text-right text-xs tabular",
                  dark &&
                    "border-panel-foreground/20 bg-panel-foreground/10 text-panel-foreground placeholder:text-panel-muted",
                )}
              />
            </div>
          )}

          <div className="flex items-center justify-between">
            <Label
              htmlFor="mod-iva-switch"
              className={cn("text-xs font-medium", dark && "text-panel-foreground")}
            >
              IVA (16%)
            </Label>
            <div className="flex items-center gap-2">
              {totals.ivaUsd > 0 && (
                <span className="tabular opacity-80">+{fmtUsd(totals.ivaUsd)}</span>
              )}
              <Switch id="mod-iva-switch" checked={applyIva} onCheckedChange={onApplyIva} />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <Label
              htmlFor="mod-igtf-switch"
              className={cn("text-xs font-medium", dark && "text-panel-foreground")}
            >
              IGTF (3% divisas)
            </Label>
            <div className="flex items-center gap-2">
              {totals.igtfUsd > 0 && (
                <span className="tabular opacity-80">+{fmtUsd(totals.igtfUsd)}</span>
              )}
              <Switch id="mod-igtf-switch" checked={applyIgtf} onCheckedChange={onApplyIgtf} />
            </div>
          </div>

          <p
            className={cn(
              "text-[10px] leading-snug",
              dark ? "text-panel-muted" : "text-muted-foreground",
            )}
          >
            Solo aplica uno a la vez (no se combinan). Al cobrar, Bs aplica IVA 16% y Divisas aplica
            IGTF 3% automáticamente salvo descuento activo.
          </p>
        </div>
      )}
    </div>
  );
}
