import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent } from "react";
import { ChevronDown, HandCoins, Landmark, MessageCircle, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState, PageHeader, Segmented, StatCard } from "@/components/app/ui-bits";
import { ensureAll, pageHead, RouteError, RouteNotFound } from "@/components/app/route-bits";
import { Avatar } from "@/components/app/ClientSelect";
import {
  api,
  meQuery,
  purchasesQuery,
  settingsQuery,
  suppliersQuery,
  useDbMutation,
  type Purchase,
  type Supplier,
} from "@/lib/db";
import {
  fmtBs,
  fmtDate,
  fmtDateTime,
  fmtNum,
  fmtUsd,
  localDay,
  parseAmount,
  round2,
  usdToBs,
  whatsappUrl,
} from "@/lib/format";
import { unpackPurchaseNote, type PurchasePaymentEntry } from "@/lib/meta";
import { methodLabel, PAYMENT_METHODS, type PaymentMethod } from "@/lib/pricing";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/por-pagar")({
  head: () => pageHead("Por pagar", "Cuentas por pagar a proveedores, vencimientos y abonos."),
  loader: ({ context }) =>
    ensureAll(context.queryClient, [settingsQuery, purchasesQuery, suppliersQuery, meQuery]),
  component: PorPagar,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

interface SupplierPayableGroup {
  key: string;
  supplier: Supplier | null;
  name: string;
  purchases: (Purchase & {
    dueDate?: string;
    pending: number;
    paymentsLog: PurchasePaymentEntry[];
  })[];
  owed: number;
  overdue: number;
  oldestDue: string | null;
}

function PorPagar() {
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const { data: purchases } = useSuspenseQuery(purchasesQuery);
  const { data: suppliers } = useSuspenseQuery(suppliersQuery);
  const { data: me } = useSuspenseQuery(meQuery);
  const rate = Number(settings.rate);
  const today = localDay();

  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "overdue">("all");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [payingTarget, setPayingTarget] = useState<{
    group: SupplierPayableGroup;
    singlePurchase?: Purchase & { pending: number };
  } | null>(null);
  const [historyPurchase, setHistoryPurchase] = useState<
    (Purchase & { dueDate?: string; pending: number; paymentsLog: PurchasePaymentEntry[] }) | null
  >(null);

  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<PaymentMethod>("divisas");
  const [payRef, setPayRef] = useState("");
  const [payNote, setPayNote] = useState("");
  const [deductCash, setDeductCash] = useState(false);

  const payMutation = useDbMutation(
    async (v: {
      targets: { purchase: Purchase; amount: number }[];
      method: PaymentMethod;
      reference: string;
      note: string;
      deductFromCash: boolean;
    }) => {
      const userName = me?.profile?.display_name || me?.email || undefined;
      for (const t of v.targets) {
        await api.addPurchasePayment({
          purchase: t.purchase,
          amountUsd: t.amount,
          amountBs: round2(t.amount * (rate || 1)),
          method: v.method,
          ...(v.reference.trim() ? { reference: v.reference.trim() } : {}),
          ...(v.note.trim() ? { note: v.note.trim() } : {}),
          ...(userName ? { by: userName } : {}),
          deductFromCash: v.deductFromCash,
          rate,
        });
      }
    },
  );

  const groups = useMemo(() => {
    const map = new Map<string, SupplierPayableGroup>();
    const pendingList = purchases
      .filter(
        (p) => p.status !== "anulada" && round2(Number(p.total_usd) - Number(p.paid_usd)) > 0.009,
      )
      .map((p) => {
        const unpacked = unpackPurchaseNote(p.note);
        const pending = round2(Math.max(0, Number(p.total_usd) - Number(p.paid_usd)));
        return {
          ...p,
          pending,
          ...(unpacked.meta.dueDate ? { dueDate: unpacked.meta.dueDate } : {}),
          paymentsLog: unpacked.meta.payments ?? [],
        };
      })
      .sort((a, b) => (a.dueDate ?? a.invoice_date).localeCompare(b.dueDate ?? b.invoice_date));

    for (const p of pendingList) {
      const key = p.supplier_id || p.supplier_name;
      const sup = suppliers.find((s) => s.id === p.supplier_id) ?? null;
      const g =
        map.get(key) ??
        ({
          key,
          supplier: sup,
          name: p.supplier_name,
          purchases: [],
          owed: 0,
          overdue: 0,
          oldestDue: null,
        } as SupplierPayableGroup);
      g.purchases.push(p);
      g.owed = round2(g.owed + p.pending);
      if (p.dueDate && p.dueDate < today) {
        g.overdue = round2(g.overdue + p.pending);
      }
      if (!g.oldestDue && p.dueDate) {
        g.oldestDue = p.dueDate;
      }
      map.set(key, g);
    }

    const s = q.trim().toLowerCase();
    return [...map.values()]
      .filter(
        (g) =>
          (filter === "all" || g.overdue > 0) &&
          (!s ||
            g.name.toLowerCase().includes(s) ||
            g.purchases.some(
              (p) => p.number.toLowerCase().includes(s) || p.invoice_no.toLowerCase().includes(s),
            )),
      )
      .sort((a, b) => b.overdue - a.overdue || b.owed - a.owed);
  }, [purchases, suppliers, today, q, filter]);

  const totalOwed = round2(groups.reduce((s, g) => s + g.owed, 0));
  const totalOverdue = round2(groups.reduce((s, g) => s + g.overdue, 0));
  const pendingCount = groups.reduce((s, g) => s + g.purchases.length, 0);

  function openPayDialog(
    group: SupplierPayableGroup,
    singlePurchase?: Purchase & { pending: number },
  ) {
    const initialAmount = singlePurchase ? singlePurchase.pending : group.owed;
    setPayingTarget({ group, ...(singlePurchase ? { singlePurchase } : {}) });
    setPayAmount(fmtNum(initialAmount));
    setPayMethod("divisas");
    setPayRef("");
    setPayNote("");
    setDeductCash(false);
  }

  async function submitPayment(e: FormEvent) {
    e.preventDefault();
    if (!payingTarget) return;
    const maxAllowed = payingTarget.singlePurchase
      ? payingTarget.singlePurchase.pending
      : payingTarget.group.owed;
    const amt = round2(parseAmount(payAmount));
    if (amt <= 0 || amt > maxAllowed + 0.01) {
      toast.error(`Ingresa un monto válido (máximo ${fmtUsd(maxAllowed)}).`);
      return;
    }

    const targets: { purchase: Purchase; amount: number }[] = [];
    if (payingTarget.singlePurchase) {
      targets.push({
        purchase: payingTarget.singlePurchase,
        amount: Math.min(amt, payingTarget.singlePurchase.pending),
      });
    } else {
      let left = amt;
      for (const p of payingTarget.group.purchases) {
        if (left <= 0.009) break;
        const take = round2(Math.min(p.pending, left));
        if (take > 0) {
          targets.push({ purchase: p, amount: take });
          left = round2(left - take);
        }
      }
    }

    try {
      await payMutation.mutateAsync({
        targets,
        method: payMethod,
        reference: payRef,
        note: payNote,
        deductFromCash: deductCash,
      });
      toast.success(
        amt >= maxAllowed - 0.01 ? "Cuenta pagada en su totalidad" : "Abono a proveedor registrado",
      );
      setPayingTarget(null);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  function supplierWhatsappText(g: SupplierPayableGroup) {
    const lines = [
      `Hola ${g.name}, le escribe *${settings.company_name}*.`,
      `Detalle de facturas pendientes por pagar (*${fmtUsd(g.owed)}*):`,
      ...g.purchases.map(
        (p) =>
          `• ${p.number}${p.invoice_no ? ` (Fac. ${p.invoice_no})` : ""}: ${fmtUsd(p.pending)}${p.dueDate ? ` · vence ${fmtDate(p.dueDate + "T12:00:00")}` : ""}`,
      ),
    ];
    return whatsappUrl(g.supplier?.phone ?? "", lines.join("\n"));
  }

  const maxPayable = payingTarget
    ? payingTarget.singlePurchase
      ? payingTarget.singlePurchase.pending
      : payingTarget.group.owed
    : 0;

  return (
    <div className="space-y-5">
      <PageHeader
        icon={Landmark}
        iconTone="warning"
        title="Por pagar"
        subtitle="Deudas pendientes con proveedores, vencimientos y control de abonos."
        actions={
          <Button variant="accent" asChild>
            <Link to="/compras/nueva">
              <Plus className="h-4 w-4" /> Registrar compra
            </Link>
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          tone="panel"
          label="Debes a proveedores"
          value={fmtUsd(totalOwed)}
          hint={fmtBs(usdToBs(totalOwed, rate))}
        />
        <StatCard
          tone={totalOverdue > 0 ? "danger" : "default"}
          label="Ya vencido"
          value={fmtUsd(totalOverdue)}
          hint={totalOverdue > 0 ? "Conviene programar pago hoy" : "Sin facturas vencidas"}
        />
        <StatCard
          label="Proveedores por pagar"
          value={String(groups.length)}
          hint={`${pendingCount} compras con saldo pendiente`}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-0 w-full sm:min-w-52 sm:flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar proveedor, número o factura…"
            className="pl-9"
          />
        </div>
        <Segmented<"all" | "overdue">
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "Todas" },
            { value: "overdue", label: "Vencidas" },
          ]}
        />
      </div>

      {groups.length === 0 ? (
        <EmptyState icon={<Landmark className="h-8 w-8" />} title="No tienes cuentas por pagar">
          Cuando registres compras a crédito o con abono parcial aparecerán aquí para llevar el
          control de pagos.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {groups.map((g) => {
            const expanded = openKey === g.key;
            return (
              <li key={g.key} className="overflow-hidden rounded-xl border bg-card shadow-card">
                <div className="flex flex-wrap items-center gap-3 p-4">
                  <button
                    type="button"
                    onClick={() => setOpenKey(expanded ? null : g.key)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <Avatar name={g.name} />
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{g.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {g.purchases.length} {g.purchases.length === 1 ? "compra" : "compras"}
                        {g.oldestDue && ` · vence ${fmtDate(g.oldestDue + "T12:00:00")}`}
                      </p>
                    </div>
                    <ChevronDown
                      className={cn(
                        "ml-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform",
                        expanded && "rotate-180",
                      )}
                    />
                  </button>
                  <div className="text-right">
                    <p className="font-display text-2xl font-extrabold tabular">{fmtUsd(g.owed)}</p>
                    {g.overdue > 0 && (
                      <p className="text-xs font-semibold text-destructive tabular">
                        Vencido {fmtUsd(g.overdue)}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {g.supplier?.phone && (
                      <Button variant="outline" size="sm" asChild>
                        <a href={supplierWhatsappText(g)} target="_blank" rel="noreferrer">
                          <MessageCircle className="h-4 w-4" /> Consultar
                        </a>
                      </Button>
                    )}
                    <Button variant="success" size="sm" onClick={() => openPayDialog(g)}>
                      <HandCoins className="h-4 w-4" /> Registrar pago
                    </Button>
                  </div>
                </div>

                {expanded && (
                  <div className="overflow-x-auto border-t">
                    <table className="w-full text-sm">
                      <tbody>
                        {g.purchases.map((p) => {
                          const late = Boolean(p.dueDate && p.dueDate < today);
                          return (
                            <tr key={p.id} className="border-t first:border-t-0 hover:bg-muted/40">
                              <td className="px-4 py-2 font-semibold whitespace-nowrap">
                                {p.number}
                                {p.invoice_no && (
                                  <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                                    Fac. {p.invoice_no}
                                  </span>
                                )}
                              </td>
                              <td className="px-4 py-2 text-muted-foreground whitespace-nowrap">
                                {fmtDate(p.invoice_date + "T12:00:00")}
                              </td>
                              <td
                                className={cn(
                                  "px-4 py-2 whitespace-nowrap",
                                  late ? "font-semibold text-destructive" : "text-muted-foreground",
                                )}
                              >
                                {p.dueDate
                                  ? `${late ? "Venció" : "Vence"} ${fmtDate(p.dueDate + "T12:00:00")}`
                                  : "Sin vencimiento"}
                              </td>
                              <td className="px-4 py-2 text-right text-muted-foreground tabular whitespace-nowrap">
                                de {fmtUsd(p.total_usd)}
                              </td>
                              <td className="px-4 py-2 text-right font-bold tabular whitespace-nowrap">
                                {fmtUsd(p.pending)}
                              </td>
                              <td className="px-4 py-2 text-right whitespace-nowrap">
                                <div className="inline-flex gap-1.5">
                                  {p.paymentsLog.length > 0 && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => setHistoryPurchase(p)}
                                    >
                                      Abonos ({p.paymentsLog.length})
                                    </Button>
                                  )}
                                  <Button
                                    variant="soft"
                                    size="sm"
                                    onClick={() => openPayDialog(g, p)}
                                  >
                                    Abonar
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <Dialog open={!!payingTarget} onOpenChange={(v) => !v && setPayingTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="page-title text-2xl">Pago a proveedor</DialogTitle>
          </DialogHeader>
          {payingTarget && (
            <form onSubmit={submitPayment} className="space-y-4">
              <div className="rounded-lg border bg-muted/30 p-3 text-sm">
                <p className="font-semibold">{payingTarget.group.name}</p>
                <p className="text-xs text-muted-foreground">
                  {payingTarget.singlePurchase
                    ? `${payingTarget.singlePurchase.number} · Saldo pendiente ${fmtUsd(payingTarget.singlePurchase.pending)}`
                    : `${payingTarget.group.purchases.length} factura(s) · se abonará a las más antiguas primero`}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="ppAmt">Monto ($)</Label>
                  <Input
                    id="ppAmt"
                    required
                    inputMode="decimal"
                    className="tabular"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                  />
                  <p className="text-[11px] text-muted-foreground tabular">
                    Máx. {fmtUsd(maxPayable)}
                  </p>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ppRef">Referencia (opcional)</Label>
                  <Input
                    id="ppRef"
                    placeholder="Transferencia / recibo"
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label>Forma de pago</Label>
                <div className="grid grid-cols-2 gap-2">
                  {PAYMENT_METHODS.map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => setPayMethod(m.key)}
                      className={cn(
                        "rounded-lg border px-3 py-2 text-left text-xs font-semibold transition-colors",
                        payMethod === m.key
                          ? "border-accent bg-accent/15 text-foreground"
                          : "bg-card text-muted-foreground hover:bg-muted",
                      )}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor="ppNote">Observación (opcional)</Label>
                <Input
                  id="ppNote"
                  placeholder="Ej. Pago parcial, transferencia Banesco…"
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                />
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-lg border bg-muted/30 px-3 py-2 text-xs">
                <div>
                  <p className="font-semibold">Descontar de la caja de hoy</p>
                  <p className="text-muted-foreground">
                    Registra este pago como egreso en Caja del día.
                  </p>
                </div>
                <Switch checked={deductCash} onCheckedChange={setDeductCash} />
              </label>

              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => setPayingTarget(null)}>
                  Cancelar
                </Button>
                <Button type="submit" variant="success" disabled={payMutation.isPending}>
                  {payMutation.isPending ? "Guardando…" : "Guardar pago"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!historyPurchase} onOpenChange={(v) => !v && setHistoryPurchase(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="page-title text-2xl">
              Abonos · {historyPurchase?.number}
            </DialogTitle>
          </DialogHeader>
          {historyPurchase && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{historyPurchase.supplier_name}</span>
                <Badge variant="warning">Debe {fmtUsd(historyPurchase.pending)}</Badge>
              </div>
              <ul className="divide-y rounded-lg border text-sm">
                {historyPurchase.paymentsLog.map((pm, idx) => (
                  <li key={idx} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div>
                      <p className="font-semibold">
                        {methodLabel(pm.method ?? "divisas")}
                        {pm.reference ? ` · Ref. ${pm.reference}` : ""}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {fmtDateTime(pm.at)}
                        {pm.by ? ` · ${pm.by}` : ""}
                        {pm.note ? ` · ${pm.note}` : ""}
                      </p>
                    </div>
                    <span className="font-bold tabular">{fmtUsd(pm.amount_usd)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
