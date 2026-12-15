import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  ChevronRight,
  ClipboardList,
  FileText,
  HandCoins,
  Plus,
  ReceiptText,
  RotateCcw,
  Search,
  Users,
  X,
} from "lucide-react";
import { fallback, zodValidator } from "@tanstack/zod-adapter";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PageHeader, StatCard, StatusBadge } from "@/components/app/ui-bits";
import { IconBadge, type IconTone } from "@/components/app/ModernIcons";
import { ensureAll, pageHead, RouteError, RouteNotFound } from "@/components/app/route-bits";
import { DocDialog } from "@/components/app/DocDialog";
import {
  clientsQuery,
  meQuery,
  paymentsQuery,
  profilesQuery,
  salesDocsQuery,
  settingsQuery,
  type SalesDoc,
} from "@/lib/db";
import { fmtBs, fmtDate, fmtUsd, localDay, round2, usdToBs } from "@/lib/format";
import { balance } from "@/lib/pricing";
import { getPermissions, getPermissionsForProfile } from "@/lib/roles";
import { cn } from "@/lib/utils";

const KINDS = ["cotizacion", "pedido", "factura"] as const;
type Kind = (typeof KINDS)[number];

const searchSchema = z.object({
  tab: fallback(z.enum(KINDS), "factura").default("factura"),
});

export const Route = createFileRoute("/_authenticated/ventas")({
  validateSearch: zodValidator(searchSchema),
  head: () => pageHead("Ventas", "Cotizaciones, pedidos y facturas."),
  loader: ({ context }) =>
    ensureAll(context.queryClient, [
      settingsQuery,
      salesDocsQuery,
      clientsQuery,
      paymentsQuery,
      profilesQuery,
      meQuery,
    ]),
  component: Ventas,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

const FILTERS: Record<Kind, { value: string; label: string }[]> = {
  cotizacion: [
    { value: "abierta", label: "Abiertas" },
    { value: "convertida", label: "Convertidas" },
    { value: "cancelada", label: "Canceladas" },
    { value: "all", label: "Todas" },
  ],
  pedido: [
    { value: "por_facturar", label: "Por facturar" },
    { value: "facturado", label: "Facturados" },
    { value: "cancelado", label: "Cancelados" },
    { value: "all", label: "Todos" },
  ],
  factura: [
    { value: "all", label: "Todas" },
    { value: "pagada", label: "Pagadas" },
    { value: "pendiente", label: "Por cobrar" },
    { value: "anulada", label: "Anuladas" },
  ],
};

const DEFAULT_STATUS: Record<Kind, string> = {
  cotizacion: "abierta",
  pedido: "por_facturar",
  factura: "all",
};

const TAB_META: Record<
  Kind,
  {
    label: string;
    newLabel: string;
    emptyTitle: string;
    emptyHint: string;
    icon: typeof ReceiptText;
    tone: IconTone;
  }
> = {
  cotizacion: {
    label: "Cotizaciones",
    newLabel: "Nueva cotización",
    emptyTitle: "No hay cotizaciones aquí",
    emptyHint: "Crea una cotización para enviarla al cliente antes de facturar.",
    icon: FileText,
    tone: "info",
  },
  pedido: {
    label: "Pedidos",
    newLabel: "Nuevo pedido",
    emptyTitle: "No hay pedidos aquí",
    emptyHint: "Aparta mercancía para un cliente y factúrala cuando se despache.",
    icon: ClipboardList,
    tone: "amber",
  },
  factura: {
    label: "Facturas",
    newLabel: "Nueva factura",
    emptyTitle: "No hay facturas aquí",
    emptyHint: "Las ventas cobradas o a crédito desde el Mostrador aparecerán aquí.",
    icon: ReceiptText,
    tone: "navy",
  },
};

function Ventas() {
  const { tab: rawTab } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const { data: docs } = useSuspenseQuery(salesDocsQuery);
  const { data: profiles } = useSuspenseQuery(profilesQuery);
  const { data: me } = useSuspenseQuery(meQuery);
  const rate = Number(settings.rate);
  const perms = me?.profileDef
    ? getPermissionsForProfile(me.profileDef)
    : getPermissions(me?.roleKind ?? "empleado");
  const tab: Kind = !perms.canReserveOrders && rawTab === "pedido" ? "cotizacion" : rawTab;
  const [status, setStatus] = useState<Record<Kind, string>>(DEFAULT_STATUS);
  const [sellerFilter, setSellerFilter] = useState<string>("all");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const open = docs.find((d) => d.id === openId) ?? null;

  const sellerNames = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of profiles) m.set(p.id, p.display_name || p.email || "Usuario");
    return m;
  }, [profiles]);

  const counts = useMemo(() => {
    const c: Record<Kind, number> = { cotizacion: 0, pedido: 0, factura: 0 };
    for (const d of docs) {
      if (d.kind === "cotizacion" && d.status === "abierta") c.cotizacion++;
      if (d.kind === "pedido" && d.status === "por_facturar") c.pedido++;
      if (d.kind === "factura" && d.status === "pendiente") c.factura++;
    }
    return c;
  }, [docs]);

  const kpis = useMemo(() => {
    const today = localDay();
    const activeInvoices = docs.filter((d) => d.kind === "factura" && d.status !== "anulada");
    const todayInvoices = activeInvoices.filter((d) => localDay(d.created_at) === today);
    const pendingInvoices = activeInvoices.filter((d) => d.status === "pendiente");
    return {
      todayUsd: round2(todayInvoices.reduce((s, d) => s + Number(d.total_usd), 0)),
      todayCount: todayInvoices.length,
      pendingUsd: round2(pendingInvoices.reduce((s, d) => s + balance(d), 0)),
      pendingCount: pendingInvoices.length,
      openQuotes: counts.cotizacion,
      openOrders: counts.pedido,
    };
  }, [docs, counts]);

  const baseTabDocs = useMemo(() => {
    const s = q.trim().toLowerCase();
    return docs.filter((d) => {
      const seller = d.created_by ? (sellerNames.get(d.created_by) ?? "") : "";
      return (
        d.kind === tab &&
        (sellerFilter === "all" || d.created_by === sellerFilter) &&
        (!s ||
          d.number.toLowerCase().includes(s) ||
          d.client_name.toLowerCase().includes(s) ||
          seller.toLowerCase().includes(s))
      );
    });
  }, [docs, tab, sellerFilter, q, sellerNames]);

  const statusCounts = useMemo(() => {
    const m = new Map<string, number>();
    m.set("all", baseTabDocs.length);
    for (const d of baseTabDocs) {
      m.set(d.status, (m.get(d.status) ?? 0) + 1);
    }
    return m;
  }, [baseTabDocs]);

  const list = useMemo(() => {
    const st = status[tab];
    return st === "all" ? baseTabDocs : baseTabDocs.filter((d) => d.status === st);
  }, [baseTabDocs, tab, status]);

  const sum = round2(
    list
      .filter((d) => d.status !== "anulada" && d.status !== "cancelada" && d.status !== "cancelado")
      .reduce((a, d) => a + Number(d.total_usd), 0),
  );

  const visibleKinds: Kind[] = perms.canReserveOrders
    ? ["cotizacion", "pedido", "factura"]
    : ["cotizacion", "factura"];
  const hasFilters =
    q.trim().length > 0 || sellerFilter !== "all" || status[tab] !== DEFAULT_STATUS[tab];
  const meta = TAB_META[tab];
  const EmptyIcon = meta.icon;

  function resetFilters() {
    setQ("");
    setSellerFilter("all");
    setStatus((prev) => ({ ...prev, [tab]: DEFAULT_STATUS[tab] }));
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        icon={ReceiptText}
        iconTone="amber"
        title="Ventas"
        subtitle={
          perms.isVendedor
            ? "Consulta y crea cotizaciones o facturas. Toca un documento para imprimirlo, editarlo o facturarlo."
            : "Cotiza, aparta pedidos y factura. Toca un documento para editarlo, imprimirlo o gestionar devoluciones."
        }
        actions={
          <Button variant="accent" asChild>
            {tab === "factura" ? (
              <Link to="/mostrador">
                <Plus className="h-4 w-4" /> {meta.newLabel}
              </Link>
            ) : (
              <Link to="/ventas/nuevo" search={{ tipo: tab }}>
                <Plus className="h-4 w-4" /> {meta.newLabel}
              </Link>
            )}
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          tone="panel"
          icon={<ReceiptText className="h-4 w-4" />}
          label="Facturado hoy"
          value={fmtUsd(kpis.todayUsd)}
          hint={`${kpis.todayCount} ${kpis.todayCount === 1 ? "factura" : "facturas"} · ${fmtBs(usdToBs(kpis.todayUsd, rate))}`}
        />
        <StatCard
          tone={kpis.pendingUsd > 0 ? "warning" : "default"}
          icon={<HandCoins className="h-4 w-4" />}
          label="Facturas por cobrar"
          value={fmtUsd(kpis.pendingUsd)}
          hint={
            kpis.pendingCount === 0
              ? "Todas las facturas al día"
              : `${kpis.pendingCount} ${kpis.pendingCount === 1 ? "factura pendiente" : "facturas pendientes"}`
          }
        />
        <StatCard
          icon={<ClipboardList className="h-4 w-4" />}
          label={perms.canReserveOrders ? "Pedidos y cotizaciones" : "Cotizaciones abiertas"}
          value={String(
            perms.canReserveOrders ? kpis.openOrders + kpis.openQuotes : kpis.openQuotes,
          )}
          hint={
            perms.canReserveOrders
              ? `${kpis.openOrders} por facturar · ${kpis.openQuotes} cotizaciones abiertas`
              : "Listas para convertir en factura"
          }
        />
      </div>

      <section className="overflow-hidden rounded-2xl border bg-card shadow-card">
        {/* Portal Channel Tabs */}
        <div className="flex items-end gap-1.5 overflow-x-auto border-b bg-muted/35 px-3 pt-2.5 sm:px-5">
          {visibleKinds.map((k) => {
            const m = TAB_META[k];
            const TabIcon = m.icon;
            const active = tab === k;
            const badgeCount = counts[k];
            return (
              <button
                key={k}
                type="button"
                onClick={() => navigate({ search: { tab: k } })}
                className={cn(
                  "group relative -mb-px inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-t-xl border px-3.5 py-2.5 text-sm font-semibold transition-all duration-150 sm:px-4",
                  active
                    ? "border-border border-b-card bg-card text-foreground shadow-[0_-1px_0_0_rgba(0,0,0,0.02)]"
                    : "border-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg transition-colors",
                    active
                      ? "bg-panel text-accent"
                      : "bg-muted text-muted-foreground group-hover:text-foreground",
                  )}
                >
                  <TabIcon className="h-3.5 w-3.5" strokeWidth={2.2} />
                </span>
                <span>{m.label}</span>
                {badgeCount > 0 && (
                  <span
                    className={cn(
                      "rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular",
                      active ? "bg-accent text-accent-foreground" : "bg-muted text-foreground",
                    )}
                  >
                    {badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Search, Seller & Status Filter Bar */}
        <div className="space-y-3 border-b bg-card px-4 py-3.5 sm:px-5">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Buscar por número, cliente o vendedor…"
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

            {profiles.length > 0 && (
              <Select value={sellerFilter} onValueChange={setSellerFilter}>
                <SelectTrigger className="h-10 w-full rounded-xl sm:w-56">
                  <div className="flex min-w-0 items-center gap-2">
                    <Users className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <SelectValue placeholder="Todos los vendedores" />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos los vendedores</SelectItem>
                  {profiles.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.display_name || p.email}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border bg-muted/60 p-1">
              {FILTERS[tab].map((f) => {
                const active = status[tab] === f.value;
                const count = statusCounts.get(f.value) ?? 0;
                return (
                  <button
                    key={f.value}
                    type="button"
                    onClick={() => setStatus((s) => ({ ...s, [tab]: f.value }))}
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-all duration-150",
                      active
                        ? "bg-panel text-panel-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-card/70 hover:text-foreground",
                    )}
                  >
                    <span>{f.label}</span>
                    <span
                      className={cn("tabular text-[11px]", active ? "text-accent" : "opacity-70")}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 text-xs text-muted-foreground sm:text-sm">
              <span className="tabular">
                {list.length} {list.length === 1 ? "documento" : "documentos"}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-bold text-foreground tabular">{fmtUsd(sum)}</span>
              {rate > 0 && sum > 0 && (
                <>
                  <span aria-hidden="true" className="hidden sm:inline">
                    ·
                  </span>
                  <span className="hidden text-xs tabular sm:inline">
                    {fmtBs(usdToBs(sum, rate))}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Document Grid or Integrated Empty State */}
        {list.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <IconBadge icon={EmptyIcon} tone={meta.tone} size="lg" className="mb-3" />
            <p className="text-base font-semibold text-foreground">
              {hasFilters ? "Ningún documento coincide con los filtros" : meta.emptyTitle}
            </p>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              {hasFilters
                ? "Prueba limpiar la búsqueda o cambiar el estado seleccionado."
                : meta.emptyHint}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {hasFilters && (
                <Button variant="outline" size="sm" onClick={resetFilters}>
                  <RotateCcw className="h-4 w-4" /> Limpiar filtros
                </Button>
              )}
              <Button variant="accent" size="sm" asChild>
                {tab === "factura" ? (
                  <Link to="/mostrador">
                    <Plus className="h-4 w-4" /> Ir al Mostrador
                  </Link>
                ) : (
                  <Link to="/ventas/nuevo" search={{ tipo: tab }}>
                    <Plus className="h-4 w-4" /> {meta.newLabel}
                  </Link>
                )}
              </Button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 sm:px-5">Documento</th>
                  <th className="px-4 py-2.5">Fecha</th>
                  <th className="px-4 py-2.5">Cliente</th>
                  <th className="px-4 py-2.5">Vendedor</th>
                  <th className="px-4 py-2.5">Estado</th>
                  <th className="px-4 py-2.5 text-right">Total</th>
                  {tab === "factura" && <th className="px-4 py-2.5 text-right">Debe</th>}
                  <th className="w-10 px-3 py-2.5" aria-label="Abrir" />
                </tr>
              </thead>
              <tbody>
                {list.map((d) => (
                  <DocRow
                    key={d.id}
                    d={d}
                    rate={rate}
                    sellerName={d.created_by ? (sellerNames.get(d.created_by) ?? "—") : "—"}
                    showDebt={tab === "factura"}
                    onOpen={() => setOpenId(d.id)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <DocDialog doc={open} onOpenChange={(v) => !v && setOpenId(null)} />
    </div>
  );
}

function rowToneForDoc(d: SalesDoc): IconTone {
  if (d.status === "pagada" || d.status === "convertida" || d.status === "facturado")
    return "success";
  if (d.status === "pendiente" || d.status === "por_facturar") return "warning";
  if (d.status === "abierta") return "info";
  return "muted";
}

function DocRow({
  d,
  rate,
  sellerName,
  showDebt,
  onOpen,
}: {
  d: SalesDoc;
  rate: number;
  sellerName: string;
  showDebt: boolean;
  onOpen: () => void;
}) {
  const owed = balance(d);
  const overdue = d.status === "pendiente" && d.due_date && d.due_date < localDay();
  const Icon =
    d.kind === "cotizacion" ? FileText : d.kind === "pedido" ? ClipboardList : ReceiptText;
  return (
    <tr
      onClick={onOpen}
      className="group cursor-pointer border-t transition-colors hover:bg-muted/40"
    >
      <td className="px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2.5">
          <IconBadge icon={Icon} tone={overdue ? "danger" : rowToneForDoc(d)} size="sm" />
          <div className="min-w-0">
            <p className="font-semibold text-foreground">{d.number}</p>
            <p className="text-[11px] capitalize text-muted-foreground">{d.payment_type}</p>
          </div>
        </div>
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{fmtDate(d.created_at)}</td>
      <td className="px-4 py-3 font-medium text-foreground">{d.client_name}</td>
      <td className="px-4 py-3 text-muted-foreground">{sellerName}</td>
      <td className="px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={d.status} />
          {overdue && <span className="text-xs font-semibold text-destructive">Vencida</span>}
        </div>
      </td>
      <td className="px-4 py-3 text-right tabular">
        <p className="font-semibold text-foreground">{fmtUsd(d.total_usd)}</p>
        {rate > 0 && (
          <p className="text-[11px] text-muted-foreground">
            {fmtBs(usdToBs(Number(d.total_usd), rate))}
          </p>
        )}
      </td>
      {showDebt && (
        <td
          className={cn(
            "px-4 py-3 text-right tabular",
            owed > 0 && d.status === "pendiente"
              ? "font-bold text-destructive"
              : "text-muted-foreground",
          )}
        >
          {d.status === "pendiente" ? fmtUsd(owed) : "—"}
        </td>
      )}
      <td className="px-3 py-3 text-right">
        <ChevronRight className="ml-auto h-4 w-4 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
      </td>
    </tr>
  );
}
