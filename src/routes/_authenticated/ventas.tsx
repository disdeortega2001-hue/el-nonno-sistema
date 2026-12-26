import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  ChevronRight,
  ClipboardList,
  FileText,
  HandCoins,
  Plus,
  Printer,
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
import { PageHeader, StatCard, StatusBadge, UnderlineTabs } from "@/components/app/ui-bits";
import { IconBadge, type IconTone } from "@/components/app/ModernIcons";
import { ensureAll, pageHead, RouteError, RouteNotFound } from "@/components/app/route-bits";
import { DocDialog, printDoc } from "@/components/app/DocDialog";
import { PorCobrarPanel } from "@/components/app/PorCobrarPanel";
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
import { balance, resolveDocRate } from "@/lib/pricing";
import { getPermissions, getPermissionsForProfile } from "@/lib/roles";
import { cn } from "@/lib/utils";

const TABS = ["cotizacion", "pedido", "factura", "por-cobrar"] as const;
type VentasTab = (typeof TABS)[number];
type Kind = "cotizacion" | "pedido" | "factura";

const searchSchema = z.object({
  tab: fallback(z.enum(TABS), "factura").default("factura"),
});

export const Route = createFileRoute("/_authenticated/ventas")({
  validateSearch: zodValidator(searchSchema),
  head: () => pageHead("Ventas", "Cotizaciones, pedidos, facturas y cuentas por cobrar."),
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
  VentasTab,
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
  "por-cobrar": {
    label: "Por cobrar",
    newLabel: "Nueva factura",
    emptyTitle: "Nadie te debe nada",
    emptyHint: "Cuando vendas a crédito, las facturas aparecerán aquí.",
    icon: HandCoins,
    tone: "warning",
  },
};

function Ventas() {
  const { tab: rawTab } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const { data: docs } = useSuspenseQuery(salesDocsQuery);
  const { data: clients } = useSuspenseQuery(clientsQuery);
  const { data: payments } = useSuspenseQuery(paymentsQuery);
  const { data: profiles } = useSuspenseQuery(profilesQuery);
  const { data: me } = useSuspenseQuery(meQuery);
  const rate = Number(settings.rate);
  const perms = me?.profileDef
    ? getPermissionsForProfile(me.profileDef)
    : getPermissions(me?.roleKind ?? "empleado");
  const tab: VentasTab =
    !perms.canReserveOrders && rawTab === "pedido"
      ? "cotizacion"
      : !perms.canCollectDebt && rawTab === "por-cobrar"
        ? "factura"
        : rawTab;
  const docTab: Kind = tab === "por-cobrar" ? "factura" : tab;
  const [status, setStatus] = useState<Record<Kind, string>>(DEFAULT_STATUS);
  const [sellerFilter, setSellerFilter] = useState<string>("all");
  const [datePreset, setDatePreset] = useState<"all" | "hoy" | "ayer" | "semana" | "rango">("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(30);
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const open = docs.find((d) => d.id === openId) ?? null;

  const clientById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const sellerNames = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of profiles) m.set(p.id, p.display_name || p.email || "Usuario");
    return m;
  }, [profiles]);

  function quickReprint(d: SalesDoc) {
    const docClient = d.client_id ? clientById.get(d.client_id) : undefined;
    const docPayments = payments.filter((p) => p.doc_id === d.id);
    const sellerName = d.created_by ? sellerNames.get(d.created_by) : undefined;
    printDoc(d, settings, {
      format: "ticket",
      client: docClient,
      payments: docPayments,
      sellerName,
    });
  }

  const counts = useMemo(() => {
    const c: Record<VentasTab, number> = {
      cotizacion: 0,
      pedido: 0,
      factura: 0,
      "por-cobrar": 0,
    };
    for (const d of docs) {
      if (d.kind === "cotizacion" && d.status === "abierta") c.cotizacion++;
      if (d.kind === "pedido" && d.status === "por_facturar") c.pedido++;
      if (d.kind === "factura" && d.status === "pendiente") {
        c.factura++;
        c["por-cobrar"]++;
      }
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

  const dateBounds = useMemo(() => {
    const today = localDay();
    if (datePreset === "hoy") return { from: today, to: today };
    if (datePreset === "ayer") {
      const y = new Date();
      y.setDate(y.getDate() - 1);
      const day = localDay(y);
      return { from: day, to: day };
    }
    if (datePreset === "semana") {
      const w = new Date();
      w.setDate(w.getDate() - 6);
      return { from: localDay(w), to: today };
    }
    if (datePreset === "rango") return { from: dateFrom, to: dateTo };
    return { from: "", to: "" };
  }, [datePreset, dateFrom, dateTo]);

  const baseTabDocs = useMemo(() => {
    const s = q.trim().toLowerCase();
    return docs.filter((d) => {
      if (d.kind !== docTab) return false;
      if (sellerFilter !== "all" && d.created_by !== sellerFilter) return false;
      if (dateBounds.from || dateBounds.to) {
        const day = localDay(d.created_at);
        if (dateBounds.from && day < dateBounds.from) return false;
        if (dateBounds.to && day > dateBounds.to) return false;
      }
      if (!s) return true;
      const seller = d.created_by ? (sellerNames.get(d.created_by) ?? "") : "";
      return (
        d.number.toLowerCase().includes(s) ||
        d.client_name.toLowerCase().includes(s) ||
        seller.toLowerCase().includes(s)
      );
    });
  }, [docs, docTab, sellerFilter, dateBounds, q, sellerNames]);

  const statusCounts = useMemo(() => {
    const m = new Map<string, number>();
    m.set("all", baseTabDocs.length);
    for (const d of baseTabDocs) {
      m.set(d.status, (m.get(d.status) ?? 0) + 1);
    }
    return m;
  }, [baseTabDocs]);

  const list = useMemo(() => {
    const st = status[docTab];
    return st === "all" ? baseTabDocs : baseTabDocs.filter((d) => d.status === st);
  }, [baseTabDocs, docTab, status]);

  const activeList = list.filter(
    (d) => d.status !== "anulada" && d.status !== "cancelada" && d.status !== "cancelado",
  );
  const sum = round2(activeList.reduce((a, d) => a + Number(d.total_usd), 0));
  const sumBs = round2(
    activeList.reduce((a, d) => a + usdToBs(Number(d.total_usd), resolveDocRate(d.rate, rate)), 0),
  );

  const visibleTabs: VentasTab[] = [
    "factura",
    ...(perms.canCollectDebt ? (["por-cobrar"] as const) : []),
    ...(perms.canReserveOrders ? (["pedido"] as const) : []),
    "cotizacion",
  ];
  const hasFilters =
    q.trim().length > 0 ||
    sellerFilter !== "all" ||
    datePreset !== "all" ||
    status[docTab] !== DEFAULT_STATUS[docTab];
  const meta = TAB_META[tab];
  const EmptyIcon = meta.icon;

  function resetFilters() {
    setQ("");
    setSellerFilter("all");
    setDatePreset("all");
    setDateFrom("");
    setDateTo("");
    setVisibleLimit(30);
    setStatus((prev) => ({ ...prev, [docTab]: DEFAULT_STATUS[docTab] }));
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
            : "Facturas, cuentas por cobrar, pedidos y cotizaciones en un solo módulo."
        }
        actions={
          <Button variant="accent" asChild>
            {tab === "factura" || tab === "por-cobrar" ? (
              <Link to="/mostrador">
                <Plus className="h-4 w-4" /> Nueva factura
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
        {/* Clean unified underline tabs */}
        <UnderlineTabs<VentasTab>
          value={tab}
          onChange={(next) => {
            setVisibleLimit(30);
            navigate({ search: { tab: next } });
          }}
          ariaLabel="Secciones de ventas"
          options={visibleTabs.map((k) => {
            const m = TAB_META[k];
            return {
              value: k,
              label: m.label,
              icon: m.icon,
              count: counts[k],
            };
          })}
        />

        {/* Search, Seller & Status Filter Bar */}
        <div className="space-y-3 border-b bg-card px-4 py-3.5 sm:px-5">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={
                  tab === "por-cobrar"
                    ? "Buscar cliente o número de factura pendiente…"
                    : "Buscar por número, cliente o vendedor…"
                }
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

            {tab !== "por-cobrar" && profiles.length > 0 && (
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

          {tab !== "por-cobrar" && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border bg-muted/60 p-1">
                    {FILTERS[docTab].map((f) => {
                      const active = status[docTab] === f.value;
                      const count = statusCounts.get(f.value) ?? 0;
                      return (
                        <button
                          key={f.value}
                          type="button"
                          onClick={() => {
                            setVisibleLimit(30);
                            setStatus((s) => ({ ...s, [docTab]: f.value }));
                          }}
                          className={cn(
                            "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-all duration-150",
                            active
                              ? "bg-panel text-panel-foreground shadow-sm"
                              : "text-muted-foreground hover:bg-card/70 hover:text-foreground",
                          )}
                        >
                          <span>{f.label}</span>
                          <span
                            className={cn(
                              "tabular text-[11px]",
                              active ? "text-accent" : "opacity-70",
                            )}
                          >
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <Select
                    value={datePreset}
                    onValueChange={(v) => {
                      setVisibleLimit(30);
                      setDatePreset(v as typeof datePreset);
                    }}
                  >
                    <SelectTrigger className="h-9 w-auto min-w-[130px] rounded-xl text-xs font-semibold">
                      <SelectValue placeholder="Fecha" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Todas las fechas</SelectItem>
                      <SelectItem value="hoy">Hoy</SelectItem>
                      <SelectItem value="ayer">Ayer</SelectItem>
                      <SelectItem value="semana">Últimos 7 días</SelectItem>
                      <SelectItem value="rango">Rango personalizado</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center gap-2 text-xs text-muted-foreground sm:text-sm">
                  <span className="tabular">
                    {list.length} {list.length === 1 ? "documento" : "documentos"}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-bold text-foreground tabular">{fmtUsd(sum)}</span>
                  {sumBs > 0 && sum > 0 && (
                    <>
                      <span aria-hidden="true" className="hidden sm:inline">
                        ·
                      </span>
                      <span className="hidden text-xs tabular sm:inline">{fmtBs(sumBs)}</span>
                    </>
                  )}
                </div>
              </div>

              {datePreset === "rango" && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/35 px-3 py-2 text-xs">
                  <span className="font-medium text-muted-foreground">Desde</span>
                  <Input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => {
                      setVisibleLimit(30);
                      setDateFrom(e.target.value);
                    }}
                    className="h-8 w-36 rounded-lg text-xs"
                  />
                  <span className="font-medium text-muted-foreground">Hasta</span>
                  <Input
                    type="date"
                    value={dateTo}
                    onChange={(e) => {
                      setVisibleLimit(30);
                      setDateTo(e.target.value);
                    }}
                    className="h-8 w-36 rounded-lg text-xs"
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Por cobrar view vs Document table */}
        {tab === "por-cobrar" ? (
          <PorCobrarPanel query={q} />
        ) : list.length === 0 ? (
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
                {docTab === "factura" ? (
                  <Link to="/mostrador">
                    <Plus className="h-4 w-4" /> Ir al Mostrador
                  </Link>
                ) : (
                  <Link to="/ventas/nuevo" search={{ tipo: docTab }}>
                    <Plus className="h-4 w-4" /> {meta.newLabel}
                  </Link>
                )}
              </Button>
            </div>
          </div>
        ) : (
          <>
            {/* Mobile stacked cards */}
            <div className="divide-y md:hidden">
              {list.slice(0, visibleLimit).map((d) => {
                const owed = balance(d);
                const overdue = d.status === "pendiente" && d.due_date && d.due_date < localDay();
                const docRate = resolveDocRate(d.rate, rate);
                return (
                  <div
                    key={d.id}
                    onClick={() => setOpenId(d.id)}
                    className="cursor-pointer space-y-2 p-4 transition-colors hover:bg-muted/35"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-foreground">{d.number}</span>
                          <StatusBadge status={d.status} />
                          {overdue && (
                            <span className="text-[11px] font-semibold text-destructive">
                              Vencida
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-sm font-medium text-foreground">
                          {d.client_name}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {fmtDate(d.created_at)} ·{" "}
                          {d.created_by ? (sellerNames.get(d.created_by) ?? "—") : "—"}
                        </p>
                      </div>
                      <div className="shrink-0 text-right tabular">
                        <p className="font-bold text-foreground">{fmtUsd(d.total_usd)}</p>
                        {docRate > 0 && (
                          <p className="text-[11px] text-muted-foreground">
                            {fmtBs(usdToBs(Number(d.total_usd), docRate))}
                          </p>
                        )}
                        {docTab === "factura" && d.status === "pendiente" && owed > 0 && (
                          <p className="text-[11px] font-bold text-destructive">
                            Debe {fmtUsd(owed)}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-0.5">
                      <span className="text-[11px] capitalize text-muted-foreground">
                        {d.payment_type}
                      </span>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={(e) => {
                            e.stopPropagation();
                            quickReprint(d);
                          }}
                        >
                          <Printer className="h-3.5 w-3.5" /> Reimprimir
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 sm:px-5">Documento</th>
                    <th className="px-4 py-2.5">Fecha</th>
                    <th className="px-4 py-2.5">Cliente</th>
                    <th className="px-4 py-2.5">Vendedor</th>
                    <th className="px-4 py-2.5">Estado</th>
                    <th className="px-4 py-2.5 text-right">Total</th>
                    {docTab === "factura" && <th className="px-4 py-2.5 text-right">Debe</th>}
                    <th className="w-20 px-3 py-2.5 text-right" aria-label="Acciones" />
                  </tr>
                </thead>
                <tbody>
                  {list.slice(0, visibleLimit).map((d) => (
                    <DocRow
                      key={d.id}
                      d={d}
                      rate={rate}
                      sellerName={d.created_by ? (sellerNames.get(d.created_by) ?? "—") : "—"}
                      showDebt={docTab === "factura"}
                      onOpen={() => setOpenId(d.id)}
                      onReprint={() => quickReprint(d)}
                    />
                  ))}
                </tbody>
              </table>
            </div>

            {list.length > visibleLimit && (
              <div className="flex justify-center border-t bg-muted/15 px-4 py-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setVisibleLimit((n) => n + 30)}
                >
                  Ver más ({list.length - visibleLimit} restantes)
                </Button>
              </div>
            )}
          </>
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
  onReprint,
}: {
  d: SalesDoc;
  rate: number;
  sellerName: string;
  showDebt: boolean;
  onOpen: () => void;
  onReprint: () => void;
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
        {resolveDocRate(d.rate, rate) > 0 && (
          <p className="text-[11px] text-muted-foreground">
            {fmtBs(usdToBs(Number(d.total_usd), resolveDocRate(d.rate, rate)))}
            {Number(d.rate) > 0 ? ` · Tasa ${Number(d.rate).toFixed(2)}` : ""}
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
        <div className="inline-flex items-center justify-end gap-1">
          <button
            type="button"
            title="Reimprimir ticket"
            aria-label={`Reimprimir ${d.number}`}
            onClick={(e) => {
              e.stopPropagation();
              onReprint();
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Printer className="h-4 w-4" />
          </button>
          <ChevronRight className="h-4 w-4 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
        </div>
      </td>
    </tr>
  );
}
