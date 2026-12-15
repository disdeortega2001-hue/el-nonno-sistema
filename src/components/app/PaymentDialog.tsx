import { useEffect, useMemo, useState } from "react";
import { Banknote, CreditCard, Landmark, Smartphone, Wallet, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { bsToUsd, fmtBs, fmtNum, fmtUsd, parseAmount, round2, usdToBs } from "@/lib/format";
import {
  computeFullMethodTarget,
  computeSaleTotals,
  computeTotalsForPayment,
  PAYMENT_METHODS,
  type ActiveSaleModifier,
  type PaymentMethod,
  type SaleModifiers,
  type SaleTotalsBreakdown,
} from "@/lib/pricing";
import { emptyTender, summarizeTender, type TenderInput } from "@/lib/payments";
import type { PaymentInput } from "@/lib/db";
import { IconBadge } from "./ModernIcons";
import { cn } from "@/lib/utils";

const ICONS: Record<PaymentMethod, typeof Wallet> = {
  divisas: Banknote,
  bolivares: Wallet,
  pago_movil: Smartphone,
  transferencia: Landmark,
  punto: CreditCard,
};

export interface PaymentResult {
  payments: PaymentInput[];
  paymentType: "contado" | "credito";
  appliedTotals?: SaleTotalsBreakdown;
  appliedModifier?: ActiveSaleModifier;
}

/**
 * Cobrar: split a total across Divisas / Bolívares / Pago móvil / Punto.
 * With `allowCredit`, the cashier can leave part (or all) owed.
 * With `autoTaxByMethod`, choosing a Bs method automatically applies 16% IVA,
 * while Divisas automatically applies 3% IGTF (mutually exclusive, and skipped if Discount is active).
 */
export function PaymentDialog({
  open,
  onOpenChange,
  totalUsd,
  subtotalUsd,
  saleModifiers,
  autoTaxByMethod = false,
  rate,
  title = "Cobrar",
  description,
  allowCredit = false,
  creditOnly = false,
  confirmLabel = "Cobrar",
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  totalUsd: number;
  subtotalUsd?: number;
  saleModifiers?: Pick<SaleModifiers, "discountPct" | "discountUsd" | "applyIva" | "applyIgtf">;
  autoTaxByMethod?: boolean;
  rate: number;
  title?: string;
  description?: string;
  allowCredit?: boolean;
  /** For "abonos": partial payments are fine, no credit switch shown. */
  creditOnly?: boolean;
  confirmLabel?: string;
  onConfirm: (r: PaymentResult) => Promise<void>;
}) {
  const [raw, setRaw] = useState<Record<PaymentMethod, string>>({
    divisas: "",
    bolivares: "",
    pago_movil: "",
    transferencia: "",
    punto: "",
  });
  const [refs, setRefs] = useState<Record<PaymentMethod, string>>({
    divisas: "",
    bolivares: "",
    pago_movil: "",
    transferencia: "",
    punto: "",
  });
  const [autoMethod, setAutoMethod] = useState<PaymentMethod | null>(null);
  const [credit, setCredit] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setRaw({ divisas: "", bolivares: "", pago_movil: "", transferencia: "", punto: "" });
      setRefs({ divisas: "", bolivares: "", pago_movil: "", transferencia: "", punto: "" });
      setAutoMethod(null);
      setCredit(false);
    }
  }, [open]);

  const tender: TenderInput = useMemo(() => {
    const t = emptyTender();
    for (const m of PAYMENT_METHODS) t[m.key] = parseAmount(raw[m.key]);
    return t;
  }, [raw]);

  const baseSubtotal = subtotalUsd ?? totalUsd;
  const resolved = useMemo(() => {
    if (!autoTaxByMethod) {
      return {
        breakdown: {
          subtotal: baseSubtotal,
          discountUsd: 0,
          taxableBase: baseSubtotal,
          ivaUsd: 0,
          igtfUsd: 0,
          total: totalUsd,
        } as SaleTotalsBreakdown,
        activeModifier: "none" as ActiveSaleModifier,
      };
    }
    return computeTotalsForPayment(baseSubtotal, saleModifiers ?? {}, tender, true);
  }, [autoTaxByMethod, baseSubtotal, totalUsd, saleModifiers, tender]);

  const effectiveTotalUsd = resolved.breakdown.total;
  const sum = summarizeTender(tender, effectiveTotalUsd, rate);
  const partialOk = credit || creditOnly;
  const canConfirm = partialOk ? sum.paidUsd > 0 || credit : sum.missingUsd <= 0.009;

  function fillRest(key: PaymentMethod, currency: "usd" | "bs") {
    const others: TenderInput = { ...tender, [key]: 0 };
    let restUsd = 0;

    if (autoTaxByMethod && resolved.activeModifier !== "discount") {
      if (key === "divisas") {
        const othersBsUsd = round2(
          bsToUsd(others.bolivares, rate) +
            bsToUsd(others.pago_movil, rate) +
            bsToUsd(others.transferencia, rate) +
            bsToUsd(others.punto, rate),
        );
        if (othersBsUsd <= 0) {
          restUsd = computeSaleTotals(baseSubtotal, { applyIgtf: true }).total;
        } else {
          const remainingPrincipal = Math.max(0, round2(baseSubtotal - othersBsUsd));
          const uncappedDivisas = round2(remainingPrincipal / 0.97);
          restUsd =
            uncappedDivisas >= baseSubtotal
              ? round2(
                  Math.max(
                    0,
                    computeSaleTotals(baseSubtotal, { applyIgtf: true }).total - othersBsUsd,
                  ),
                )
              : uncappedDivisas;
        }
      } else if (others.divisas > 0) {
        const targetWithDivisas = computeTotalsForPayment(
          baseSubtotal,
          saleModifiers ?? {},
          others,
          true,
        ).breakdown.total;
        restUsd = summarizeTender(others, targetWithDivisas, rate).missingUsd;
      } else {
        const targetWithIva = computeSaleTotals(baseSubtotal, { applyIva: true }).total;
        restUsd = summarizeTender(others, targetWithIva, rate).missingUsd;
      }
    } else {
      restUsd = summarizeTender(others, effectiveTotalUsd, rate).missingUsd;
    }

    if (restUsd <= 0) return;
    setAutoMethod(null);
    setRaw((r) => ({
      ...r,
      [key]: currency === "usd" ? fmtNum(restUsd) : fmtNum(usdToBs(restUsd, rate)),
    }));
  }

  function selectMethod(key: PaymentMethod, currency: "usd" | "bs") {
    const hasManualOther = PAYMENT_METHODS.some((m) => m.key !== autoMethod && tender[m.key] > 0);
    if (hasManualOther) {
      fillRest(key, currency);
      return;
    }
    const targetAmount = autoTaxByMethod
      ? computeFullMethodTarget(baseSubtotal, saleModifiers ?? {}, key, rate, true).inputAmount
      : currency === "usd"
        ? round2(effectiveTotalUsd)
        : usdToBs(effectiveTotalUsd, rate);
    if (targetAmount <= 0) return;
    setRaw({
      divisas: "",
      bolivares: "",
      pago_movil: "",
      transferencia: "",
      punto: "",
      [key]: fmtNum(targetAmount),
    });
    setAutoMethod(key);
  }

  async function confirm() {
    setBusy(true);
    try {
      await onConfirm({
        payments: sum.payments.map((p) => {
          const reference = refs[p.method]?.trim();
          return reference ? { ...p, reference } : { ...p };
        }),
        paymentType: credit || (creditOnly && sum.missingUsd > 0) ? "credito" : "contado",
        ...(autoTaxByMethod
          ? {
              appliedTotals: resolved.breakdown,
              appliedModifier: resolved.activeModifier,
            }
          : {}),
      });
      onOpenChange(false);
    } catch {
      // The caller already showed the error; keep the dialog open to retry.
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="page-title text-3xl">{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        <div className="rounded-xl bg-gradient-panel p-4 text-panel-foreground">
          <div className="flex items-start justify-between gap-2">
            <p className="eyebrow text-panel-muted">Total a cobrar</p>
            {autoTaxByMethod && resolved.activeModifier === "iva" && (
              <span className="rounded bg-accent/20 px-2 py-0.5 text-[11px] font-bold text-accent">
                IVA 16% aplicado
              </span>
            )}
            {autoTaxByMethod && resolved.activeModifier === "igtf" && (
              <span className="rounded bg-accent/20 px-2 py-0.5 text-[11px] font-bold text-accent">
                IGTF 3% aplicado
              </span>
            )}
            {autoTaxByMethod && resolved.activeModifier === "discount" && (
              <span className="rounded bg-accent/20 px-2 py-0.5 text-[11px] font-bold text-accent">
                Descuento activo (sin IVA/IGTF)
              </span>
            )}
          </div>
          <p className="font-display text-4xl font-extrabold text-accent tabular">
            {fmtUsd(effectiveTotalUsd)}
          </p>
          <p className="text-sm text-panel-muted tabular">
            {fmtBs(usdToBs(effectiveTotalUsd, rate))}
          </p>
          {autoTaxByMethod && (
            <p className="mt-1.5 text-xs text-panel-muted tabular">
              {resolved.activeModifier === "discount" && (
                <>
                  Subtotal {fmtUsd(resolved.breakdown.subtotal)} · Descuento -
                  {fmtUsd(resolved.breakdown.discountUsd)}
                </>
              )}
              {resolved.activeModifier === "iva" && (
                <>
                  Subtotal {fmtUsd(resolved.breakdown.subtotal)} · IVA (16%) +
                  {fmtUsd(resolved.breakdown.ivaUsd)}
                </>
              )}
              {resolved.activeModifier === "igtf" && (
                <>
                  Subtotal {fmtUsd(resolved.breakdown.subtotal)} · IGTF (3%) +
                  {fmtUsd(resolved.breakdown.igtfUsd)}
                </>
              )}
              {resolved.activeModifier === "none" && (
                <>
                  Toca una forma de pago para llenar el monto · Bolívares/Pago
                  móvil/Transferencia/Punto aplica IVA 16% · Divisas aplica IGTF 3%
                </>
              )}
            </p>
          )}
        </div>

        <div className="space-y-2">
          {PAYMENT_METHODS.map((m) => {
            const Icon = ICONS[m.key];
            const typed = tender[m.key];
            const needsRef =
              m.key === "pago_movil" || m.key === "transferencia" || m.key === "punto";
            const badgeText =
              autoTaxByMethod && resolved.activeModifier !== "discount"
                ? m.currency === "usd"
                  ? "+3% IGTF"
                  : "+16% IVA"
                : null;
            return (
              <div
                key={m.key}
                className={cn(
                  "space-y-2 rounded-lg border p-2.5 transition-colors",
                  typed > 0 && "border-accent bg-accent/5",
                )}
              >
                <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap sm:gap-3">
                  <button
                    type="button"
                    onClick={() => selectMethod(m.key, m.currency)}
                    aria-label={`Elegir ${m.label}`}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg p-1 text-left transition-colors hover:bg-muted/60 sm:w-48 sm:flex-none"
                  >
                    <IconBadge icon={Icon} tone={m.currency === "usd" ? "success" : "navy"} />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">{m.label}</p>
                      <p className="text-[11px] text-muted-foreground">
                        en {m.currency === "usd" ? "$" : "Bs"}
                        {badgeText && (
                          <span className="ml-1 font-semibold text-foreground/80">
                            · {badgeText}
                          </span>
                        )}
                      </p>
                    </div>
                  </button>
                  <div className="flex w-full items-center gap-1.5 sm:w-auto sm:flex-1">
                    <Input
                      inputMode="decimal"
                      placeholder="0,00"
                      className="min-w-0 flex-1 text-right tabular"
                      value={raw[m.key]}
                      onChange={(e) => {
                        setAutoMethod(null);
                        setRaw((r) => ({ ...r, [m.key]: e.target.value }));
                      }}
                    />
                    {raw[m.key] && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 shrink-0 text-muted-foreground"
                        aria-label={`Limpiar ${m.label}`}
                        onClick={() => {
                          if (autoMethod === m.key) setAutoMethod(null);
                          setRaw((r) => ({ ...r, [m.key]: "" }));
                        }}
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="soft"
                      size="sm"
                      className="shrink-0"
                      onClick={() => fillRest(m.key, m.currency)}
                    >
                      Lo que falta
                    </Button>
                    {m.currency === "bs" && typed > 0 && (
                      <span className="hidden w-16 shrink-0 text-right text-xs text-muted-foreground sm:inline">
                        ≈ {fmtUsd(round2(typed / (rate || 1)))}
                      </span>
                    )}
                  </div>
                </div>
                {typed > 0 && (needsRef || refs[m.key]) && (
                  <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap sm:pl-8">
                    <Label
                      htmlFor={`ref-${m.key}`}
                      className="shrink-0 text-xs text-muted-foreground"
                    >
                      {m.key === "punto" ? "Ref. / Lote:" : "Nro. referencia:"}
                    </Label>
                    <Input
                      id={`ref-${m.key}`}
                      placeholder={
                        m.key === "punto"
                          ? "Últimos dígitos o lote (opcional)"
                          : "Últimos 4–6 dígitos (opcional)"
                      }
                      className="h-8 min-w-0 flex-1 text-xs"
                      value={refs[m.key]}
                      onChange={(e) => setRefs((prev) => ({ ...prev, [m.key]: e.target.value }))}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-muted p-2">
            <p className="eyebrow text-muted-foreground">Pagado</p>
            <p className="font-bold tabular">{fmtUsd(sum.paidUsd)}</p>
          </div>
          <div
            className={cn("rounded-lg p-2", sum.missingUsd > 0 ? "bg-warning-soft" : "bg-muted")}
          >
            <p className="eyebrow text-muted-foreground">Falta</p>
            <p className={cn("font-bold tabular", sum.missingUsd > 0 && "text-warning")}>
              {fmtUsd(sum.missingUsd)}
            </p>
          </div>
          <div className={cn("rounded-lg p-2", sum.changeUsd > 0 ? "bg-success-soft" : "bg-muted")}>
            <p className="eyebrow text-muted-foreground">Vuelto</p>
            <p className={cn("font-bold tabular", sum.changeUsd > 0 && "text-success")}>
              {fmtUsd(sum.changeUsd)}
            </p>
            {sum.changeUsd > 0 && (
              <p className="text-[11px] text-muted-foreground">
                {fmtBs(usdToBs(sum.changeUsd, rate))}
              </p>
            )}
          </div>
        </div>

        {allowCredit && !creditOnly && (
          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <Label htmlFor="credit" className="font-semibold">
                Dejar a crédito
              </Label>
              <p className="text-xs text-muted-foreground">
                Lo que falte queda en Por cobrar a nombre del cliente.
              </p>
            </div>
            <Switch id="credit" checked={credit} onCheckedChange={setCredit} />
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button variant="success" size="lg" disabled={!canConfirm || busy} onClick={confirm}>
            {busy ? "Guardando…" : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
