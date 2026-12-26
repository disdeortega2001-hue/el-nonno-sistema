import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ChevronDown, HandCoins, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/app/ui-bits";
import { Avatar } from "@/components/app/ClientSelect";
import { DocDialog } from "@/components/app/DocDialog";
import { PaymentDialog } from "@/components/app/PaymentDialog";
import {
  api,
  clientsQuery,
  salesDocsQuery,
  settingsQuery,
  useDbMutation,
  type Client,
  type SalesDoc,
} from "@/lib/db";
import { fmtBs, fmtDate, fmtUsd, localDay, round2, usdToBs, whatsappUrl } from "@/lib/format";
import { balance } from "@/lib/pricing";
import { distributePayments } from "@/lib/payments";
import { cn } from "@/lib/utils";

interface Group {
  key: string;
  client: Client | null;
  name: string;
  invoices: SalesDoc[];
  owed: number;
  overdue: number;
  oldestDue: string | null;
}

export function PorCobrarPanel({ query = "" }: { query?: string }) {
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const { data: docs } = useSuspenseQuery(salesDocsQuery);
  const { data: clients } = useSuspenseQuery(clientsQuery);
  const rate = Number(settings.rate);
  const today = localDay();
  const [open, setOpen] = useState<string | null>(null);
  const [docId, setDocId] = useState<string | null>(null);
  const [paying, setPaying] = useState<Group | null>(null);
  const [onlyOverdue, setOnlyOverdue] = useState(false);

  const pay = useDbMutation(async (list: ReturnType<typeof distributePayments>) => {
    for (const p of list) {
      await api.addPayment({
        docId: p.docId,
        method: p.method,
        amountUsd: p.amount_usd,
        amountBs: p.amount_bs,
        rate,
        ...(p.reference ? { reference: p.reference } : {}),
      });
    }
  });

  const allGroups = useMemo(() => {
    const m = new Map<string, Group>();
    const pending = docs
      .filter((d) => d.kind === "factura" && d.status === "pendiente")
      .sort((a, b) => (a.due_date ?? a.created_at).localeCompare(b.due_date ?? b.created_at));
    for (const d of pending) {
      const key = d.client_id ?? "contado";
      const g =
        m.get(key) ??
        ({
          key,
          client: clients.find((c) => c.id === d.client_id) ?? null,
          name: d.client_name,
          invoices: [],
          owed: 0,
          overdue: 0,
          oldestDue: null,
        } as Group);
      g.invoices.push(d);
      g.owed = round2(g.owed + balance(d));
      if (d.due_date && d.due_date < today) g.overdue = round2(g.overdue + balance(d));
      if (!g.oldestDue && d.due_date) g.oldestDue = d.due_date;
      m.set(key, g);
    }
    return [...m.values()].sort((a, b) => b.overdue - a.overdue || b.owed - a.owed);
  }, [docs, clients, today]);

  const groups = useMemo(() => {
    const s = query.trim().toLowerCase();
    return allGroups.filter(
      (g) =>
        (!onlyOverdue || g.overdue > 0) &&
        (!s ||
          g.name.toLowerCase().includes(s) ||
          g.invoices.some((inv) => inv.number.toLowerCase().includes(s))),
    );
  }, [allGroups, onlyOverdue, query]);

  const overdueTotal = round2(allGroups.reduce((s, g) => s + g.overdue, 0));
  const overdueClientsCount = allGroups.filter((g) => g.overdue > 0).length;
  const doc = docs.find((d) => d.id === docId) ?? null;

  function reminder(g: Group) {
    const lines = [
      `Hola ${g.name.split(" ")[0]}, le saluda ${settings.company_name}.`,
      `Le recordamos que tiene un saldo pendiente de *${fmtUsd(g.owed)}* (${fmtBs(usdToBs(g.owed, rate))} a la tasa BCV de hoy):`,
      ...g.invoices.map(
        (d) =>
          `• ${d.number} del ${fmtDate(d.created_at)}: ${fmtUsd(balance(d))}${d.due_date ? ` (vence ${fmtDate(d.due_date)})` : ""}`,
      ),
      "",
      "¡Muchas gracias!",
    ];
    return whatsappUrl(g.client?.phone ?? "", lines.join("\n"));
  }

  return (
    <div className="space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-xl border bg-muted/60 p-1">
          <button
            type="button"
            onClick={() => setOnlyOverdue(false)}
            className={cn(
              "inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
              !onlyOverdue
                ? "bg-panel text-panel-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Todos{" "}
            <span className={cn("tabular", !onlyOverdue && "text-accent")}>{allGroups.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setOnlyOverdue(true)}
            className={cn(
              "inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
              onlyOverdue
                ? "bg-panel text-panel-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Vencidas{" "}
            <span className={cn("tabular", onlyOverdue && "text-accent")}>
              {overdueClientsCount}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground sm:text-sm">
          <span>
            {groups.length} {groups.length === 1 ? "cliente" : "clientes"}
          </span>
          {overdueTotal > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-destructive tabular">
                Vencido {fmtUsd(overdueTotal)}
              </span>
            </>
          )}
        </div>
      </div>

      {groups.length === 0 ? (
        <EmptyState
          icon={<HandCoins className="h-7 w-7" />}
          title={onlyOverdue ? "Sin clientes con deuda vencida" : "Nadie te debe nada"}
          className="border-0 bg-muted/25 py-10"
        >
          {onlyOverdue
            ? "Todas las facturas pendientes están dentro de su fecha."
            : "Cuando vendas a crédito, las facturas aparecerán aquí agrupadas por cliente."}
        </EmptyState>
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl border bg-background">
          {groups.map((g) => {
            const expanded = open === g.key;
            return (
              <li key={g.key}>
                <div className="flex flex-wrap items-center gap-3 p-4 transition-colors hover:bg-muted/25">
                  <button
                    type="button"
                    onClick={() => setOpen(expanded ? null : g.key)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <Avatar name={g.name} />
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-foreground">{g.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {g.invoices.length} {g.invoices.length === 1 ? "factura" : "facturas"}
                        {g.oldestDue && ` · la más vieja vence ${fmtDate(g.oldestDue)}`}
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
                    <p className="font-display text-2xl font-extrabold leading-none tabular text-foreground">
                      {fmtUsd(g.owed)}
                    </p>
                    {rate > 0 && (
                      <p className="mt-0.5 text-[11px] font-medium text-muted-foreground tabular">
                        {fmtBs(usdToBs(g.owed, rate))}
                      </p>
                    )}
                    {g.overdue > 0 && (
                      <p className="mt-1 text-xs font-semibold text-destructive tabular">
                        Vencido {fmtUsd(g.overdue)}
                      </p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" asChild>
                      <a href={reminder(g)} target="_blank" rel="noreferrer">
                        <MessageCircle className="h-4 w-4" /> Recordar
                      </a>
                    </Button>
                    <Button variant="success" size="sm" onClick={() => setPaying(g)}>
                      Registrar pago
                    </Button>
                  </div>
                </div>
                {expanded && (
                  <div className="overflow-x-auto border-t bg-muted/20">
                    <table className="w-full text-sm">
                      <tbody>
                        {g.invoices.map((d) => {
                          const late = d.due_date && d.due_date < today;
                          return (
                            <tr
                              key={d.id}
                              onClick={() => setDocId(d.id)}
                              className="cursor-pointer border-t first:border-t-0 hover:bg-muted/50"
                            >
                              <td className="px-4 py-2.5 font-semibold whitespace-nowrap">
                                {d.number}
                              </td>
                              <td className="px-4 py-2.5 text-muted-foreground whitespace-nowrap">
                                {fmtDate(d.created_at)}
                              </td>
                              <td
                                className={cn(
                                  "px-4 py-2.5 whitespace-nowrap",
                                  late ? "font-semibold text-destructive" : "text-muted-foreground",
                                )}
                              >
                                {d.due_date
                                  ? `${late ? "Venció" : "Vence"} ${fmtDate(d.due_date)}`
                                  : "—"}
                              </td>
                              <td className="px-4 py-2.5 text-right text-muted-foreground tabular whitespace-nowrap">
                                de {fmtUsd(d.total_usd)}
                              </td>
                              <td className="px-4 py-2.5 text-right font-bold tabular whitespace-nowrap">
                                {fmtUsd(balance(d))}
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

      <DocDialog doc={doc} onOpenChange={(v) => !v && setDocId(null)} />
      <PaymentDialog
        open={!!paying}
        onOpenChange={(v) => !v && setPaying(null)}
        totalUsd={paying?.owed ?? 0}
        rate={rate}
        title="Registrar pago"
        description={paying ? `${paying.name} · se abona a las facturas más viejas primero` : ""}
        creditOnly
        confirmLabel="Guardar pago"
        onConfirm={async (r) => {
          if (!paying) return;
          try {
            const list = distributePayments(
              paying.invoices.map((d) => ({ id: d.id, balance: balance(d) })),
              r.payments,
            );
            await pay.mutateAsync(list);
            toast.success("Pago registrado");
            setPaying(null);
          } catch (e) {
            toast.error((e as Error).message);
            throw e;
          }
        }}
      />
    </div>
  );
}
