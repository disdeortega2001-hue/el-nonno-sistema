import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  ClipboardList,
  FileText,
  PackagePlus,
  Plus,
  Printer,
  ReceiptText,
  ShoppingCart,
  Store,
  Trash2,
  Truck,
  UserPlus,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Segmented } from "@/components/app/ui-bits";
import { IconBadge } from "@/components/app/ModernIcons";
import { ensureAll, pageHead, RouteError, RouteNotFound } from "@/components/app/route-bits";
import { ProductPicker } from "@/components/app/ProductPicker";
import { CartLines } from "@/components/app/CartLines";
import { ClientSelect } from "@/components/app/ClientSelect";
import { ClientFormDialog } from "@/components/app/ClientFormDialog";
import { ProductFormDialog } from "@/components/app/ProductFormDialog";
import { SupplierFormDialog } from "@/components/app/SupplierFormDialog";
import { PaymentDialog, type PaymentResult } from "@/components/app/PaymentDialog";
import { DocDialog } from "@/components/app/DocDialog";
import { CartModifiers } from "@/components/app/CartModifiers";
import { useSaleCart } from "@/components/app/useSaleCart";
import {
  api,
  categoriesQuery,
  clientsQuery,
  meQuery,
  productsQuery,
  salesDocsQuery,
  settingsQuery,
  useDbMutation,
} from "@/lib/db";
import { fmtBs, fmtQty, fmtRate, fmtUsd, round2, usdToBs } from "@/lib/format";
import { escapeHtml, printTicketHtml } from "@/lib/print";
import type { PriceKind } from "@/lib/pricing";
import { getPermissions, getPermissionsForProfile } from "@/lib/roles";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/mostrador")({
  head: () => pageHead("Mostrador", "Venta rápida: vitrina de productos, ticket y cobro."),
  loader: ({ context }) =>
    ensureAll(context.queryClient, [
      settingsQuery,
      productsQuery,
      categoriesQuery,
      clientsQuery,
      salesDocsQuery,
      meQuery,
    ]),
  component: Mostrador,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

function Mostrador() {
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const { data: products } = useSuspenseQuery(productsQuery);
  const { data: categories } = useSuspenseQuery(categoriesQuery);
  const { data: clients } = useSuspenseQuery(clientsQuery);
  const { data: docs } = useSuspenseQuery(salesDocsQuery);
  const { data: me } = useSuspenseQuery(meQuery);
  const perms = me?.profileDef
    ? getPermissionsForProfile(me.profileDef)
    : getPermissions(me?.roleKind ?? "empleado");
  const rate = Number(settings.rate);
  const cart = useSaleCart("mostrador", { products, clients, docs });
  const [paying, setPaying] = useState(false);
  const [showNote, setShowNote] = useState(false);
  const [doneId, setDoneId] = useState<string | null>(null);
  const [ticketOpen, setTicketOpen] = useState(false);
  const [newClientOpen, setNewClientOpen] = useState(false);
  const [newProductOpen, setNewProductOpen] = useState(false);
  const [newSupplierOpen, setNewSupplierOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const create = useDbMutation(api.createSaleDoc);
  const doneDoc = docs.find((d) => d.id === doneId) ?? null;

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "F2") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === "F8") {
        if (!paying && !doneId && cart.lines.length > 0 && !create.isPending) {
          e.preventDefault();
          setPaying(true);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [paying, doneId, cart.lines.length, create.isPending]);
  const count = cart.lines.reduce(
    (s, l) => s + (l.presentation || l.unit !== "kg" ? l.count : 1),
    0,
  );
  const activeProductsCount = products.filter((p) => p.active).length;

  async function save(kind: "cotizacion" | "pedido") {
    if (kind === "pedido" && !cart.clientId) {
      toast.error("Para apartar un pedido elige el cliente.");
      return;
    }
    const { items, note } = cart.buildPayload();
    try {
      const id = await create.mutateAsync({
        kind,
        clientId: cart.clientId,
        items,
        paymentType: "contado",
        note,
        rate,
      });
      toast.success(
        kind === "pedido"
          ? "Pedido guardado. La mercancía quedó apartada."
          : "Cotización guardada.",
      );
      cart.reset();
      setTicketOpen(false);
      setDoneId(id);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function charge(r: PaymentResult) {
    const finalTotal = r.appliedTotals?.total ?? cart.total;
    const paid = round2(r.payments.reduce((s, p) => s + p.amount_usd, 0));
    const owed = round2(finalTotal - paid);
    if (r.paymentType === "credito" && owed > cart.creditLeft + 0.009) {
      const msg =
        cart.creditLeft <= 0
          ? `${cart.client?.name} no tiene crédito disponible.`
          : `${cart.client?.name} solo tiene ${fmtUsd(cart.creditLeft)} de crédito disponible.`;
      toast.error(msg);
      throw new Error(msg);
    }
    const { items, note } = cart.buildPayload(r.appliedTotals);
    try {
      const id = await create.mutateAsync({
        kind: "factura",
        clientId: cart.clientId,
        items,
        paymentType: r.paymentType,
        payments: r.payments,
        note,
        rate,
      });
      toast.success(
        owed > 0 ? `Factura emitida. Quedan ${fmtUsd(owed)} por cobrar.` : "¡Venta cobrada!",
      );
      cart.reset();
      setTicketOpen(false);
      setDoneId(id);
    } catch (e) {
      toast.error((e as Error).message);
      throw e;
    }
  }

  const ticket = (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-sidebar-border/60 bg-gradient-panel text-panel-foreground shadow-pop">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-panel-foreground/10 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent/20 text-accent ring-1 ring-inset ring-accent/30">
            <ReceiptText className="h-4 w-4" strokeWidth={2.2} />
          </span>
          <div className="flex min-w-0 items-baseline gap-1.5">
            <h2 className="font-display text-2xl font-extrabold uppercase tracking-wide">Ticket</h2>
            {count > 0 && (
              <span className="truncate text-xs font-semibold text-panel-muted tabular">
                · {count} {count === 1 ? "ítem" : "ítems"}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {cart.lines.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => {
                  const { items } = cart.buildPayload();
                  const rows = items
                    .map(
                      (i) =>
                        `<tr><td>${escapeHtml(i.name)}${i.presentation ? ` (${escapeHtml(i.presentation)})` : ""}<div class="muted">${fmtQty(i.count)} × ${fmtUsd(i.price)}</div></td><td class="r b">${fmtUsd(i.line_total)}</td></tr>`,
                    )
                    .join("");
                  printTicketHtml(
                    "Presupuesto rápido — El Nonno",
                    `
                    <div class="c">
                      <p class="title">${escapeHtml(settings.company_name)}</p>
                      ${settings.phone ? `<div class="muted">${escapeHtml(settings.phone)}</div>` : ""}
                      <div class="doc">PRESUPUESTO RÁPIDO</div>
                      <div class="muted">${new Date().toLocaleString("es-VE")}</div>
                    </div>
                    <div class="hr"></div>
                    <div><b>Cliente:</b> ${escapeHtml(cart.client?.name ?? "Cliente de contado")}</div>
                    <div><b>Tarifa:</b> ${cart.kind === "mayor" ? "Al mayor" : "Al detal"}</div>
                    <div class="hr"></div>
                    <table>
                      <thead><tr><th>Detalle</th><th class="r">Total</th></tr></thead>
                      <tbody>${rows}</tbody>
                    </table>
                    <div class="hr"></div>
                    <table>
                      <tr><td class="tot">TOTAL</td><td class="r tot">${fmtUsd(cart.total)}</td></tr>
                      ${rate > 0 ? `<tr><td class="muted">En bolívares</td><td class="r b">${fmtBs(usdToBs(cart.total, rate))}</td></tr>` : ""}
                    </table>
                    `,
                  );
                }}
                title="Imprimir presupuesto rápido"
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-panel-muted transition-colors hover:bg-panel-foreground/10 hover:text-panel-foreground"
              >
                <Printer className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Imprimir</span>
              </button>
              <button
                type="button"
                onClick={cart.clear}
                title="Vaciar ticket"
                className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-panel-muted transition-colors hover:bg-panel-foreground/10 hover:text-panel-foreground"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Vaciar</span>
              </button>
            </>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setTicketOpen(false)}
            aria-label="Cerrar ticket"
            className="h-8 w-8 text-panel-foreground hover:bg-panel-foreground/15 hover:text-panel-foreground md:hidden"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="shrink-0 border-b border-panel-foreground/10 bg-panel-foreground/[0.03] px-4 py-2.5">
        <div className="flex items-center gap-1.5">
          <ClientSelect
            clients={clients}
            value={cart.clientId}
            onChange={cart.setClient}
            className="min-w-0 flex-1 border-panel-foreground/20 bg-panel-foreground/5 text-panel-foreground"
          />
          {perms.canModifyCatalog && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              title="Registrar nuevo cliente"
              aria-label="Registrar nuevo cliente"
              onClick={() => setNewClientOpen(true)}
              className="h-10 w-10 shrink-0 border-panel-foreground/20 bg-panel-foreground/5 text-panel-foreground hover:bg-panel-foreground/15 hover:text-panel-foreground"
            >
              <UserPlus className="h-4 w-4" />
            </Button>
          )}
        </div>
        {cart.client ? (
          <p className="mt-1.5 text-[11px] text-panel-muted tabular">
            {cart.debt > 0 ? (
              <>
                Debe <b className="text-accent">{fmtUsd(cart.debt)}</b> ·{" "}
              </>
            ) : (
              "Sin deudas · "
            )}
            {Number(cart.client.credit_limit) > 0
              ? `Crédito disp. ${fmtUsd(cart.creditLeft)}`
              : "Solo contado"}
          </p>
        ) : (
          <p className="mt-1.5 text-[11px] text-panel-muted">
            Venta directa al contado sin registro.
          </p>
        )}
      </div>

      <div className="sidebar-scroll min-h-0 flex-1 overflow-y-auto px-4 py-1">
        <CartLines lines={cart.lines} onCount={cart.setCount} onRemove={cart.remove} dark />
      </div>

      <div className="shrink-0 space-y-2 border-t border-panel-foreground/15 bg-black/15 px-4 py-2.5">
        {showNote || cart.note ? (
          <Textarea
            value={cart.note}
            onChange={(e) => cart.setNote(e.target.value)}
            placeholder="Nota del ticket (opcional)…"
            rows={2}
            className="border-panel-foreground/20 bg-panel-foreground/5 text-xs text-panel-foreground placeholder:text-panel-muted"
          />
        ) : (
          <button
            type="button"
            onClick={() => setShowNote(true)}
            className="text-xs font-medium text-panel-muted transition-colors hover:text-panel-foreground"
          >
            + Agregar nota al ticket
          </button>
        )}

        {cart.lines.length > 0 && (
          <CartModifiers
            totals={cart.totals}
            discountEnabled={cart.discountEnabled}
            discountPct={cart.discountPct}
            discountUsd={cart.discountUsd}
            applyIva={cart.applyIva}
            applyIgtf={cart.applyIgtf}
            onDiscountEnabled={cart.setDiscountEnabled}
            onDiscountPct={cart.setDiscountPct}
            onDiscountUsd={cart.setDiscountUsd}
            onApplyIva={cart.setApplyIva}
            onApplyIgtf={cart.setApplyIgtf}
            dark
          />
        )}

        <div className="flex items-end justify-between gap-3 pt-0.5">
          <div className="min-w-0">
            <p className="eyebrow text-panel-muted">Total a cobrar</p>
            {(cart.totals.discountUsd > 0 || cart.totals.ivaUsd > 0 || cart.totals.igtfUsd > 0) && (
              <p className="mt-0.5 text-xs text-panel-muted tabular">Sub {fmtUsd(cart.subtotal)}</p>
            )}
          </div>
          <div className="shrink-0 text-right">
            <p className="font-display text-3xl font-extrabold leading-none text-accent tabular">
              {fmtUsd(cart.total)}
            </p>
            <p className="mt-0.5 text-xs text-panel-muted tabular">
              {fmtBs(usdToBs(cart.total, rate))}
            </p>
          </div>
        </div>

        <Button
          variant="accent"
          size="lg"
          className="h-11 w-full rounded-xl font-display text-lg font-extrabold uppercase tracking-wide shadow-sm"
          disabled={cart.lines.length === 0 || create.isPending}
          onClick={() => setPaying(true)}
          title="Atajo: F8"
        >
          <span>Cobrar {cart.lines.length > 0 && fmtUsd(cart.total)}</span>
          <ArrowRight className="h-4 w-4" strokeWidth={2.4} />
        </Button>

        <div className={cn("grid gap-2", perms.canReserveOrders ? "grid-cols-2" : "grid-cols-1")}>
          {perms.canReserveOrders && (
            <Button
              variant="outline"
              size="sm"
              className="h-9 border-panel-foreground/20 bg-panel-foreground/5 text-panel-foreground hover:bg-panel-foreground/15 hover:text-panel-foreground"
              disabled={cart.lines.length === 0 || create.isPending}
              onClick={() => save("pedido")}
            >
              <ClipboardList className="h-3.5 w-3.5" /> Apartar
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="h-9 border-panel-foreground/20 bg-panel-foreground/5 text-panel-foreground hover:bg-panel-foreground/15 hover:text-panel-foreground"
            disabled={cart.lines.length === 0 || create.isPending}
            onClick={() => save("cotizacion")}
          >
            <FileText className="h-3.5 w-3.5" /> Cotizar
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="pb-20 md:pb-0">
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <IconBadge icon={Store} tone="amber" size="lg" className="hidden sm:inline-flex" />
          <div className="min-w-0">
            <h1 className="page-title">Mostrador</h1>
            <p className="mt-1 text-xs text-muted-foreground sm:text-sm tabular">
              Tasa <b className="text-foreground">{fmtRate(rate)}</b> · {activeProductsCount}{" "}
              productos disponibles
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented<PriceKind>
            value={cart.kind}
            onChange={cart.setKind}
            options={[
              { value: "detal", label: "Detal" },
              { value: "mayor", label: "Mayor" },
            ]}
          />
          {perms.canModifyCatalog && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-9 rounded-xl">
                  <Plus className="h-4 w-4" />
                  <span>Nuevo</span>
                  <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem
                  onClick={() => setNewProductOpen(true)}
                  className="cursor-pointer"
                >
                  <PackagePlus className="h-4 w-4" /> Nuevo producto
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setNewClientOpen(true)} className="cursor-pointer">
                  <UserPlus className="h-4 w-4" /> Nuevo cliente
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setNewSupplierOpen(true)}
                  className="cursor-pointer"
                >
                  <Truck className="h-4 w-4" /> Nuevo proveedor
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_325px] xl:grid-cols-[minmax(0,1fr)_365px]">
        <div className="min-w-0">
          <ProductPicker
            products={products}
            categories={categories}
            kind={cart.kind}
            available={cart.available}
            inCartQty={cart.inCartQty}
            onPick={cart.add}
            searchInputRef={searchInputRef}
            rate={rate}
          />
        </div>
        <aside className="hidden md:block">
          <div className="sticky top-[4.25rem] h-[calc(100dvh-9.5rem)] min-h-[430px] max-h-[780px]">
            {ticket}
          </div>
        </aside>
      </div>

      {/* Phones: slim floating ticket bar */}
      <div className="fixed inset-x-3 bottom-3 z-30 md:hidden">
        <button
          type="button"
          onClick={() => setTicketOpen(true)}
          className="flex w-full items-center justify-between rounded-xl border border-sidebar-border/80 bg-panel px-4 py-2.5 text-panel-foreground shadow-pop"
        >
          <span className="flex items-center gap-2 text-sm font-semibold">
            <ShoppingCart className="h-4 w-4 text-accent" />
            <span>Ver ticket ({count})</span>
          </span>
          <span className="font-display text-2xl font-extrabold leading-none text-accent tabular">
            {fmtUsd(cart.total)}
          </span>
        </button>
      </div>

      <div
        className={cn(
          "fixed inset-0 z-40 bg-foreground/45 backdrop-blur-[1px] md:hidden",
          ticketOpen ? "block" : "hidden",
        )}
        onClick={() => setTicketOpen(false)}
      >
        <div
          className="absolute inset-x-2 bottom-2 top-2 max-h-[calc(100dvh-1rem)]"
          onClick={(e) => e.stopPropagation()}
        >
          {ticket}
        </div>
      </div>

      <PaymentDialog
        open={paying}
        onOpenChange={setPaying}
        totalUsd={cart.total}
        subtotalUsd={cart.subtotal}
        saleModifiers={{
          discountPct: cart.discountEnabled ? cart.discountPct : 0,
          discountUsd: cart.discountEnabled ? cart.discountUsd : 0,
          applyIva: cart.applyIva,
          applyIgtf: cart.applyIgtf,
        }}
        showModifiers
        rate={rate}
        title="Cobrar"
        description={cart.client ? cart.client.name : "Cliente de contado"}
        allowCredit={!!cart.client && Number(cart.client.credit_limit) > 0}
        confirmLabel="Cobrar y facturar"
        onConfirm={charge}
      />
      <DocDialog doc={doneDoc} onOpenChange={(v) => !v && setDoneId(null)} />

      {perms.canModifyCatalog && (
        <>
          <ClientFormDialog
            editing={newClientOpen ? "new" : null}
            onClose={() => setNewClientOpen(false)}
            onSaved={(c) => cart.setClient(c.id)}
          />
          <ProductFormDialog
            editing={newProductOpen ? "new" : null}
            onClose={() => setNewProductOpen(false)}
            categories={categories}
            rate={rate}
          />
          <SupplierFormDialog
            editing={newSupplierOpen ? "new" : null}
            onClose={() => setNewSupplierOpen(false)}
          />
        </>
      )}
    </div>
  );
}
