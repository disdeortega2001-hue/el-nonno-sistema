import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  Boxes,
  ClipboardList,
  Clock,
  FileText,
  HandCoins,
  Landmark,
  Plus,
  TrendingUp,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/app/ui-bits";
import { IconBadge, type IconTone } from "@/components/app/ModernIcons";
import { ensureAll, pageHead, RouteError, RouteNotFound } from "@/components/app/route-bits";
import { meQuery, productsQuery, purchasesQuery, salesDocsQuery, settingsQuery } from "@/lib/db";
import {
  fmtBs,
  fmtLongDate,
  fmtQty,
  fmtRate,
  fmtUsd,
  localDay,
  round2,
  usdToBs,
} from "@/lib/format";
import { balance, isComboProduct, reservedByProduct } from "@/lib/pricing";
import { canAccessRoute, canAccessRouteWithProfile } from "@/lib/roles";
import { cn } from "@/lib/utils";
import logo from "@/assets/nonno-logo.webp";

export const Route = createFileRoute("/_authenticated/inicio")({
  head: () =>
    pageHead(
      "Inicio",
      "Resumen del día: ventas, cobros pendientes, pedidos y productos por reponer.",
    ),
  loader: ({ context }) =>
    ensureAll(context.queryClient, [
      settingsQuery,
      salesDocsQuery,
      productsQuery,
      purchasesQuery,
      meQuery,
    ]),
  component: Inicio,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Buenos días" : h < 19 ? "Buenas tardes" : "Buenas noches";
}

function Inicio() {
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const { data: docs } = useSuspenseQuery(salesDocsQuery);
  const { data: products } = useSuspenseQuery(productsQuery);
  const { data: purchases } = useSuspenseQuery(purchasesQuery);
  const { data: me } = useSuspenseQuery(meQuery);
  const rate = Number(settings.rate);
  const today = localDay();
  const month = today.slice(0, 7);

  const s = useMemo(() => {
    const facturas = docs.filter((d) => d.kind === "factura" && d.status !== "anulada");
    const hoy = facturas.filter((d) => localDay(d.created_at) === today);
    const mes = facturas.filter((d) => localDay(d.created_at).startsWith(month));
    const pend = facturas.filter((d) => d.status === "pendiente");
    const debtors = new Set(pend.map((d) => d.client_id));
    const pedidos = docs.filter((d) => d.kind === "pedido" && d.status === "por_facturar");
    const cotHoy = docs.filter((d) => d.kind === "cotizacion" && d.status === "abierta").length;
    const in7 = new Date();
    in7.setDate(in7.getDate() + 7);
    const soon = pend.filter((d) => d.due_date && d.due_date <= localDay(in7));
    const overdue = soon.filter((d) => d.due_date! < today);
    const reserved = reservedByProduct(docs, products);
    const low = products
      .filter(
        (p) =>
          p.active &&
          !isComboProduct(p) &&
          Number(p.stock) - (reserved.get(p.id) ?? 0) <= Number(p.min_stock),
      )
      .sort(
        (a, b) =>
          Number(a.stock) / (Number(a.min_stock) || 1) -
          Number(b.stock) / (Number(b.min_stock) || 1),
      );
    const pendingPayPurchases = purchases.filter(
      (p) => p.status !== "anulada" && round2(Number(p.total_usd) - Number(p.paid_usd)) > 0.009,
    );
    const porPagar = round2(
      pendingPayPurchases.reduce(
        (a, p) => a + Math.max(0, Number(p.total_usd) - Number(p.paid_usd)),
        0,
      ),
    );
    return {
      hoyUsd: hoy.reduce((a, d) => a + Number(d.total_usd), 0),
      hoyN: hoy.length,
      mesUsd: mes.reduce((a, d) => a + Number(d.total_usd), 0),
      porCobrar: pend.reduce((a, d) => a + balance(d), 0),
      porPagar,
      pendingSuppliersCount: new Set(
        pendingPayPurchases.map((p) => p.supplier_id || p.supplier_name),
      ).size,
      debtors: debtors.size,
      pedidos: pedidos.length,
      cotizaciones: cotHoy,
      soon: soon.length,
      overdue: overdue.length,
      soonUsd: soon.reduce((a, d) => a + balance(d), 0),
      inventoryCost: products
        .filter((p) => !isComboProduct(p))
        .reduce((a, p) => a + Number(p.stock) * Number(p.cost), 0),
      low,
      reserved,
    };
  }, [docs, products, purchases, today, month]);

  const name = (me?.profile?.display_name || me?.email || "").split(/[\s@]/)[0];

  const rateCard = (
    <div className="shrink-0 rounded-xl bg-accent px-3 py-2 text-center text-accent-foreground shadow-md sm:px-4 sm:py-3">
      <p className="eyebrow">{settings.rate_source === "bcv" ? "Tasa BCV" : "Tasa manual"}</p>
      <p className="font-display text-2xl font-extrabold leading-tight tabular sm:text-3xl">
        {fmtRate(rate).replace("Bs ", "")}
      </p>
      <p className="text-[10px] sm:text-[11px]">Bs por $</p>
    </div>
  );

  return (
    <div className="space-y-5 sm:space-y-6">
      <section className="relative overflow-hidden rounded-2xl bg-gradient-panel p-4 text-panel-foreground shadow-card sm:p-8">
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3 sm:gap-5">
              <img
                src={logo}
                alt="El Nonno"
                className="h-12 w-12 shrink-0 rounded-full ring-2 ring-accent/50 sm:h-20 sm:w-20 sm:ring-4"
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-panel-foreground">
                  Hola, {name} · {greeting()}
                </p>
                <p className="truncate text-xs text-panel-muted sm:text-sm">
                  {fmtLongDate(new Date())}
                </p>
              </div>
            </div>
            {(
              me?.profileDef
                ? canAccessRouteWithProfile(me.profileDef, "/configuracion")
                : canAccessRoute(me?.roleKind ?? "empleado", "/configuracion")
            ) ? (
              <Link to="/configuracion" className="shrink-0 transition-opacity hover:opacity-90">
                {rateCard}
              </Link>
            ) : (
              rateCard
            )}
          </div>

          <div>
            <h1 className="font-display text-3xl font-extrabold uppercase leading-[0.98] sm:text-5xl lg:text-6xl">
              Hoy van <span className="text-accent tabular">{fmtUsd(s.hoyUsd)}</span> en ventas
            </h1>
            <p className="mt-1.5 text-sm text-panel-muted tabular">
              {fmtBs(usdToBs(s.hoyUsd, rate))} · {s.hoyN}{" "}
              {s.hoyN === 1 ? "factura emitida" : "facturas emitidas"}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <Button variant="accent" className="col-span-2 h-11 sm:col-span-1 sm:h-10" asChild>
              <Link to="/mostrador">
                <Plus className="h-4 w-4" /> Nueva factura
              </Link>
            </Button>
            <Button
              variant="outline"
              className="h-10 border-panel-foreground/30 bg-transparent text-panel-foreground hover:bg-panel-foreground/10"
              asChild
            >
              <Link to="/ventas/nuevo" search={{ tipo: "pedido" }}>
                <ClipboardList className="h-4 w-4" /> Nuevo pedido
              </Link>
            </Button>
            <Button
              variant="outline"
              className="h-10 border-panel-foreground/30 bg-transparent text-panel-foreground hover:bg-panel-foreground/10"
              asChild
            >
              <Link to="/ventas/nuevo" search={{ tipo: "cotizacion" }}>
                <FileText className="h-4 w-4" /> Cotizar
              </Link>
            </Button>
          </div>
        </div>
      </section>

      <div className="grid gap-5 sm:gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel title="La pizarra">
          <ul className="divide-y">
            <li>
              <Link to="/reportes">
                <Row
                  icon={TrendingUp}
                  iconTone="amber"
                  label="Ventas del mes"
                  hint="Facturas emitidas desde el día 1"
                  value={fmtUsd(s.mesUsd)}
                  sub={fmtBs(usdToBs(s.mesUsd, rate))}
                />
              </Link>
            </li>
            <li>
              <Link to="/ventas" search={{ tab: "por-cobrar" }}>
                <Row
                  icon={HandCoins}
                  iconTone={s.porCobrar > 0 ? "danger" : "success"}
                  label="Por cobrar"
                  hint={
                    s.debtors === 0
                      ? "Nadie debe nada"
                      : `${s.debtors} ${s.debtors === 1 ? "cliente debe" : "clientes deben"}`
                  }
                  value={fmtUsd(s.porCobrar)}
                  tone={s.porCobrar > 0 ? "danger" : undefined}
                />
              </Link>
            </li>
            <li>
              <Link to="/compras" search={{ tab: "por-pagar" }}>
                <Row
                  icon={Landmark}
                  iconTone={s.porPagar > 0 ? "danger" : "success"}
                  label="Por pagar"
                  hint={
                    s.pendingSuppliersCount === 0
                      ? "Al día con proveedores"
                      : `${s.pendingSuppliersCount} ${s.pendingSuppliersCount === 1 ? "proveedor pendiente" : "proveedores pendientes"}`
                  }
                  value={fmtUsd(s.porPagar)}
                  tone={s.porPagar > 0 ? "danger" : undefined}
                />
              </Link>
            </li>
            <li>
              <Link to="/ventas" search={{ tab: "pedido" }}>
                <Row
                  icon={ClipboardList}
                  iconTone="info"
                  label="Pedidos por facturar"
                  hint={`${s.cotizaciones} cotizaciones abiertas`}
                  value={String(s.pedidos)}
                />
              </Link>
            </li>
            <li>
              <Link to="/ventas" search={{ tab: "por-cobrar" }}>
                <Row
                  icon={Clock}
                  iconTone={s.overdue > 0 ? "danger" : "warning"}
                  label="Vence pronto"
                  hint={`${s.overdue} ya vencidas · ${s.soon - s.overdue} esta semana`}
                  value={String(s.soon)}
                  tone={s.overdue > 0 ? "danger" : undefined}
                />
              </Link>
            </li>
            <li>
              <Link to="/productos">
                <Row
                  icon={Boxes}
                  iconTone="navy"
                  label="Inventario a costo"
                  hint="Mercancía en el almacén, a precio de compra"
                  value={fmtUsd(s.inventoryCost)}
                />
              </Link>
            </li>
          </ul>
        </Panel>

        <Panel
          title="Hay que reponer"
          actions={
            <Link to="/compras/nueva" className="text-sm font-semibold text-info hover:underline">
              Registrar compra
            </Link>
          }
        >
          {s.low.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Todo está por encima del mínimo.
            </p>
          ) : (
            <ul className="space-y-3">
              {s.low.slice(0, 8).map((p) => {
                const avail = Number(p.stock) - (s.reserved.get(p.id) ?? 0);
                const pct = Math.min(100, (avail / (Number(p.min_stock) || 1)) * 100);
                return (
                  <li key={p.id}>
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="min-w-0 truncate font-semibold">{p.name}</span>
                      <span className="shrink-0 tabular text-muted-foreground">
                        <b className="text-destructive">
                          {fmtQty(avail)} {p.unit}
                        </b>{" "}
                        · mín. {fmtQty(p.min_stock)}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-destructive"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

function Row({
  icon,
  iconTone = "muted",
  label,
  hint,
  value,
  sub,
  tone,
}: {
  icon?: typeof TrendingUp;
  iconTone?: IconTone;
  label: string;
  hint: string;
  value: string;
  sub?: string | undefined;
  tone?: "danger" | undefined;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-3 transition-opacity hover:opacity-80">
      <div className="flex min-w-0 items-center gap-3">
        {icon && <IconBadge icon={icon} tone={iconTone} size="md" />}
        <div className="min-w-0">
          <p className="font-semibold">{label}</p>
          <p className="truncate text-xs text-muted-foreground">{hint}</p>
        </div>
      </div>
      <div className="shrink-0 text-right">
        <p
          className={cn(
            "font-display text-2xl font-extrabold tabular",
            tone === "danger" && "text-destructive",
          )}
        >
          {value}
        </p>
        {sub && <p className="text-[11px] text-muted-foreground tabular">{sub}</p>}
      </div>
    </div>
  );
}
