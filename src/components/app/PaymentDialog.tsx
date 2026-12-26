import { useEffect, useMemo, useState } from "react";
import {
  Banknote,
  Check,
  CreditCard,
  Landmark,
  Percent,
  Receipt,
  Smartphone,
  Wallet,
  X,
} from "lucide-react";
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
import { fmtBs, fmtNum, fmtUsd, parseAmount, round2, usdToBs } from "@/lib/format";
import {
  computeSaleTotals,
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

const MODIFIER_CARDS: {
  id: ActiveSaleModifier;
  title: string;
  subtitle: string;
  icon: typeof Receipt;
}[] = [
  { id: "none", title: "Sin recargo", subtitle: "Precio base", icon: Check },
  { id: "iva", title: "IVA +16%", subtitle: "Solo si aplica", icon: Receipt },
  { id: "igtf", title: "IGTF +3%", subtitle: "Divisas opcional", icon: Banknote },
  { id: "discount", title: "Descuento", subtitle: "% o monto $", icon: Percent },
];

/**
 * Cobrar: fast payment dialog with optional mutually exclusive modifier cards
 * (Sin recargo / IVA +16% / IGTF +3% / Descuento). Taxes are NEVER applied automatically.
 */
export function PaymentDialog({
  open,
  onOpenChange,
  totalUsd,
  subtotalUsd,
  saleModifiers,
  showModifiers = false,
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
  /** Displays optional modifier cards (Sin recargo, IVA 16%, IGTF 3%, Descuento). */
  showModifiers?: boolean;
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

  const [modifier, setModifier] = useState<ActiveSaleModifier>("none");
  const [discMode, setDiscMode] = useState<"pct" | "usd">("pct");
  const [discInput, setDiscInput] = useState("");

  useEffect(() => {
    if (!open) return;
    setRaw({ divisas: "", bolivares: "", pago_movil: "", transferencia: "", punto: "" });
    setRefs({ divisas: "", bolivares: "", pago_movil: "", transferencia: "", punto: "" });
    setAutoMethod(null);
    setCredit(false);

    const m = saleModifiers ?? {};
    const dPct = Math.max(0, Number(m.discountPct ?? 0));
    const dUsd = Math.max(0, Number(m.discountUsd ?? 0));
    if (dPct > 0) {
      setModifier("discount");
      setDiscMode("pct");
      setDiscInput(fmtNum(dPct));
    } else if (dUsd > 0) {
      setModifier("discount");
      setDiscMode("usd");
      setDiscInput(fmtNum(dUsd));
    } else if (m.applyIva) {
      setModifier("iva");
      setDiscInput("");
    } else if (m.applyIgtf) {
      setModifier("igtf");
      setDiscInput("");
    } else {
      setModifier("none");
      setDiscInput("");
    }
  }, [open, saleModifiers]);

  const tender: TenderInput = useMemo(() => {
    const t = emptyTender();
    for (const m of PAYMENT_METHODS) t[m.key] = parseAmount(raw[m.key]);
    return t;
  }, [raw]);

  const baseSubtotal = subtotalUsd ?? totalUsd;

  const breakdown: SaleTotalsBreakdown = useMemo(() => {
    if (!showModifiers) {
      return {
        subtotal: baseSubtotal,
        discountUsd: 0,
        taxableBase: baseSubtotal,
        ivaUsd: 0,
        igtfUsd: 0,
        total: totalUsd,
      };
    }
    if (modifier === "discount") {
      const val = parseAmount(discInput);
      return computeSaleTotals(
        baseSubtotal,
        discMode === "pct" ? { discountPct: val } : { discountUsd: val },
      );
    }
    if (modifier === "iva") {
      return computeSaleTotals(baseSubtotal, { applyIva: true });
    }
    if (modifier === "igtf") {
      return computeSaleTotals(baseSubtotal, {
        applyIgtf: true,
        divisasBaseUsd: tender.divisas > 0 ? Math.min(baseSubtotal, tender.divisas) : baseSubtotal,
      });
    }
    return computeSaleTotals(baseSubtotal, {});
  }, [showModifiers, baseSubtotal, totalUsd, modifier, discMode, discInput, tender.divisas]);

  const effectiveTotalUsd = breakdown.total;
  const activeModifier: ActiveSaleModifier = showModifiers
    ? modifier === "discount" && breakdown.discountUsd <= 0
      ? "none"
      : modifier
    : "none";

  const sum = summarizeTender(tender, effectiveTotalUsd, rate);
  const partialOk = credit || creditOnly;
  const canConfirm = partialOk ? sum.paidUsd > 0 || credit : sum.missingUsd <= 0.009;

  function syncAutoMethodTotal(nextTotalUsd: number, method: PaymentMethod | null) {
    if (!method) return;
    const def = PAYMENT_METHODS.find((m) => m.key === method);
    if (!def) return;
    const targetAmount =
      def.currency === "usd" ? round2(nextTotalUsd) : usdToBs(nextTotalUsd, rate);
    setRaw({
      divisas: "",
      bolivares: "",
      pago_movil: "",
      transferencia: "",
      punto: "",
      [method]: targetAmount > 0 ? fmtNum(targetAmount) : "",
    });
  }

  function selectModifierCard(nextMod: ActiveSaleModifier) {
    setModifier(nextMod);
    if (!autoMethod) return;
    let nextBreak: SaleTotalsBreakdown;
    if (nextMod === "discount") {
      const val = parseAmount(discInput);
      nextBreak = computeSaleTotals(
        baseSubtotal,
        discMode === "pct" ? { discountPct: val } : { discountUsd: val },
      );
    } else if (nextMod === "iva") {
      nextBreak = computeSaleTotals(baseSubtotal, { applyIva: true });
    } else if (nextMod === "igtf") {
      nextBreak = computeSaleTotals(baseSubtotal, {
        applyIgtf: true,
        divisasBaseUsd: baseSubtotal,
      });
    } else {
      nextBreak = computeSaleTotals(baseSubtotal, {});
    }
    syncAutoMethodTotal(nextBreak.total, autoMethod);
  }

  function handleDiscountChange(nextMode: "pct" | "usd", nextRawVal: string) {
    setDiscMode(nextMode);
    setDiscInput(nextRawVal);
    if (!autoMethod) return;
    const val = parseAmount(nextRawVal);
    const nextBreak = computeSaleTotals(
      baseSubtotal,
      nextMode === "pct" ? { discountPct: val } : { discountUsd: val },
    );
    syncAutoMethodTotal(nextBreak.total, autoMethod);
  }

  function fillRest(key: PaymentMethod, currency: "usd" | "bs") {
    const others: TenderInput = { ...tender, [key]: 0 };
    const restUsd = summarizeTender(others, effectiveTotalUsd, rate).missingUsd;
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
    const targetAmount =
      currency === "usd" ? round2(effectiveTotalUsd) : usdToBs(effectiveTotalUsd, rate);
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
        ...(showModifiers
          ? {
              appliedTotals: breakdown,
              appliedModifier: activeModifier,
            }
          : {}),
      });
      onOpenChange(false);
    } catch {
      // Caller already showed the error; keep dialog open to retry.
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="modal-scroll max-h-[94vh] max-w-2xl gap-3.5 overflow-y-auto p-4 sm:p-5">
        <DialogHeader className="space-y-0.5">
          <DialogTitle className="page-title text-2xl sm:text-3xl">{title}</DialogTitle>
          {description && <DialogDescription className="text-xs">{description}</DialogDescription>}
        </DialogHeader>

        {/* Compact total banner */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-gradient-panel px-4 py-3 text-panel-foreground shadow-sm">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="eyebrow text-panel-muted">Total a cobrar</p>
              {showModifiers && activeModifier === "iva" && (
                <span className="rounded bg-accent/25 px-1.5 py-0.5 text-[10px] font-bold text-accent">
                  IVA +16%
                </span>
              )}
              {showModifiers && activeModifier === "igtf" && (
                <span className="rounded bg-accent/25 px-1.5 py-0.5 text-[10px] font-bold text-accent">
                  IGTF +3%
                </span>
              )}
              {showModifiers && activeModifier === "discount" && (
                <span className="rounded bg-accent/25 px-1.5 py-0.5 text-[10px] font-bold text-accent">
                  Descuento
                </span>
              )}
            </div>
            <p className="mt-0.5 font-display text-3xl font-extrabold leading-none text-accent tabular sm:text-4xl">
              {fmtUsd(effectiveTotalUsd)}
            </p>
            {showModifiers && activeModifier !== "none" && (
              <p className="mt-1 text-[11px] text-panel-muted tabular">
                Sub {fmtUsd(breakdown.subtotal)}
                {activeModifier === "discount" && ` · Desc -${fmtUsd(breakdown.discountUsd)}`}
                {activeModifier === "iva" && ` · IVA +${fmtUsd(breakdown.ivaUsd)}`}
                {activeModifier === "igtf" && ` · IGTF +${fmtUsd(breakdown.igtfUsd)}`}
              </p>
            )}
          </div>
          <div className="text-right">
            <p className="eyebrow text-panel-muted">En bolívares</p>
            <p className="mt-0.5 text-lg font-bold leading-none text-panel-foreground tabular sm:text-xl">
              {fmtBs(usdToBs(effectiveTotalUsd, rate))}
            </p>
          </div>
        </div>

        {/* Optional mutually exclusive modifier cards ("tarjetitas") */}
        {showModifiers && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="eyebrow text-muted-foreground">Impuesto o descuento (opcional)</p>
              <p className="text-[11px] text-muted-foreground">Solo se aplica si lo eliges</p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {MODIFIER_CARDS.map((card) => {
                const Icon = card.icon;
                const selected = modifier === card.id;
                return (
                  <button
                    key={card.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => selectModifierCard(card.id)}
                    className={cn(
                      "flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-all",
                      selected
                        ? "border-accent bg-accent/15 text-foreground ring-1 ring-accent"
                        : "bg-card text-muted-foreground hover:border-foreground/30 hover:bg-muted/40 hover:text-foreground",
                    )}
                  >
                    <Icon
                      className={cn(
                        "h-4 w-4 shrink-0",
                        selected ? "text-foreground" : "text-muted-foreground",
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold leading-tight text-foreground">
                        {card.title}
                      </p>
                      <p className="truncate text-[10px] leading-tight text-muted-foreground">
                        {card.subtitle}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {modifier === "discount" && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-muted/40 p-2">
                <div className="inline-flex rounded-lg border bg-background p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => handleDiscountChange("pct", discInput)}
                    className={cn(
                      "rounded-md px-2.5 py-1 font-semibold transition-colors",
                      discMode === "pct"
                        ? "bg-panel text-panel-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    % Porcentaje
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDiscountChange("usd", discInput)}
                    className={cn(
                      "rounded-md px-2.5 py-1 font-semibold transition-colors",
                      discMode === "usd"
                        ? "bg-panel text-panel-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    $ Dólares
                  </button>
                </div>
                <Input
                  inputMode="decimal"
                  placeholder={discMode === "pct" ? "Ej. 10" : "Ej. 2,50"}
                  className="h-8 min-w-[100px] flex-1 bg-background text-right tabular"
                  value={discInput}
                  onChange={(e) => handleDiscountChange(discMode, e.target.value)}
                />
                {breakdown.discountUsd > 0 && (
                  <span className="shrink-0 text-xs font-bold text-success tabular">
                    -{fmtUsd(breakdown.discountUsd)}
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* Payment methods in clean 2-column grid so all fit without scrolling */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="eyebrow text-muted-foreground">Forma de pago</p>
            <p className="text-[11px] text-muted-foreground">
              Toca el nombre o "Resto" para llenar exacto
            </p>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {PAYMENT_METHODS.map((m, idx) => {
              const Icon = ICONS[m.key];
              const typed = tender[m.key];
              const needsRef =
                m.key === "pago_movil" || m.key === "transferencia" || m.key === "punto";
              const isLastOdd =
                PAYMENT_METHODS.length % 2 === 1 && idx === PAYMENT_METHODS.length - 1;
              return (
                <div
                  key={m.key}
                  className={cn(
                    "space-y-1.5 rounded-xl border p-2.5 transition-colors",
                    typed > 0 ? "border-accent bg-accent/10" : "bg-card",
                    isLastOdd && "sm:col-span-2",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => selectMethod(m.key, m.currency)}
                      aria-label={`Elegir ${m.label}`}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg text-left transition-colors hover:opacity-80"
                    >
                      <IconBadge
                        icon={Icon}
                        tone={m.currency === "usd" ? "success" : "navy"}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold leading-tight text-foreground">
                          {m.label}
                        </p>
                        <p className="text-[10px] leading-tight text-muted-foreground">
                          en {m.currency === "usd" ? "$" : "Bs"}
                        </p>
                      </div>
                    </button>
                    {m.currency === "bs" && typed > 0 && (
                      <span className="shrink-0 text-[10px] font-semibold text-muted-foreground tabular">
                        ≈ {fmtUsd(round2(typed / (rate || 1)))}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => fillRest(m.key, m.currency)}
                      className="shrink-0 rounded-md bg-muted px-2 py-1 text-[11px] font-semibold text-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                    >
                      Resto
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <Input
                      inputMode="decimal"
                      placeholder="0,00"
                      className="h-9 min-w-0 flex-1 bg-background text-right text-sm font-bold tabular"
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
                        className="h-9 w-8 shrink-0 text-muted-foreground"
                        aria-label={`Limpiar ${m.label}`}
                        onClick={() => {
                          if (autoMethod === m.key) setAutoMethod(null);
                          setRaw((r) => ({ ...r, [m.key]: "" }));
                        }}
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>

                  {typed > 0 && (needsRef || refs[m.key]) && (
                    <Input
                      id={`ref-${m.key}`}
                      placeholder={
                        m.key === "punto" ? "Ref. / Lote (opcional)" : "Nro. referencia (opcional)"
                      }
                      className="h-7 bg-background text-[11px]"
                      value={refs[m.key]}
                      onChange={(e) => setRefs((prev) => ({ ...prev, [m.key]: e.target.value }))}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Compact summary strip */}
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-muted px-2 py-2">
            <p className="eyebrow text-[10px] text-muted-foreground">Pagado</p>
            <p className="text-sm font-bold tabular sm:text-base">{fmtUsd(sum.paidUsd)}</p>
          </div>
          <div
            className={cn(
              "rounded-xl px-2 py-2",
              sum.missingUsd > 0 ? "bg-warning-soft" : "bg-muted",
            )}
          >
            <p className="eyebrow text-[10px] text-muted-foreground">Falta</p>
            <p
              className={cn(
                "text-sm font-bold tabular sm:text-base",
                sum.missingUsd > 0 && "text-warning",
              )}
            >
              {fmtUsd(sum.missingUsd)}
            </p>
          </div>
          <div
            className={cn(
              "rounded-xl px-2 py-2",
              sum.changeUsd > 0 ? "bg-success-soft" : "bg-muted",
            )}
          >
            <p className="eyebrow text-[10px] text-muted-foreground">Vuelto</p>
            <p
              className={cn(
                "text-sm font-bold tabular sm:text-base",
                sum.changeUsd > 0 && "text-success",
              )}
            >
              {fmtUsd(sum.changeUsd)}
            </p>
            {sum.changeUsd > 0 && (
              <p className="text-[10px] font-medium text-muted-foreground tabular">
                {fmtBs(usdToBs(sum.changeUsd, rate))}
              </p>
            )}
          </div>
        </div>

        {allowCredit && !creditOnly && (
          <div className="flex items-center justify-between rounded-xl border px-3 py-2">
            <div>
              <Label htmlFor="credit" className="text-xs font-semibold">
                Dejar a crédito
              </Label>
              <p className="text-[11px] text-muted-foreground">
                Lo que falte queda en Por cobrar a nombre del cliente.
              </p>
            </div>
            <Switch id="credit" checked={credit} onCheckedChange={setCredit} />
          </div>
        )}

        <DialogFooter className="gap-2 pt-0.5 sm:gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button
            variant="success"
            size="lg"
            className="min-w-[180px]"
            disabled={!canConfirm || busy}
            onClick={confirm}
          >
            {busy ? "Guardando…" : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
