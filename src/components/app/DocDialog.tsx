import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { MessageCircle, Pencil, Printer, Receipt, RotateCcw, Truck } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ConfirmButton } from "./ConfirmButton";
import { PaymentDialog } from "./PaymentDialog";
import { StatusBadge } from "./ui-bits";
import {
  api,
  clientsQuery,
  DOC_KIND_LABEL,
  meQuery,
  paymentsQuery,
  profilesQuery,
  settingsQuery,
  useDbMutation,
  type Client,
  type Payment,
  type Profile,
  type SalesDoc,
  type Settings,
} from "@/lib/db";
import { useRate } from "@/lib/hooks";
import {
  fmtBs,
  fmtDate,
  fmtDateTime,
  fmtNum,
  fmtQty,
  fmtUsd,
  parseAmount,
  round2,
  usdToBs,
  whatsappUrl,
} from "@/lib/format";
import { packDocNote, unpackClient, unpackDocNote, type DeliveryNoteMeta } from "@/lib/meta";
import { balance, methodLabel, resolveDocRate } from "@/lib/pricing";
import { escapeHtml, printHtml, printTicketHtml } from "@/lib/print";
import { getPermissions, getPermissionsForProfile } from "@/lib/roles";
import logo from "@/assets/nonno-logo.webp";

export function docText(doc: SalesDoc, settings: Settings | undefined, rate: number) {
  const effectiveRate = resolveDocRate(doc.rate, rate);
  const { note, meta } = unpackDocNote(doc.note);
  const lines = [
    `*${settings?.company_name ?? "El Nonno"}*`,
    `${DOC_KIND_LABEL[doc.kind]} ${doc.number} · ${fmtDate(doc.created_at)}`,
    `Cliente: ${doc.client_name}`,
    "",
    ...doc.items.map(
      (i) =>
        `• ${fmtQty(i.count)} ${i.presentation ? i.presentation : i.unit} ${i.name} — ${fmtUsd(i.line_total)}`,
    ),
    "",
  ];
  if (meta.discountUsd && meta.discountUsd > 0)
    lines.push(`Descuento: -${fmtUsd(meta.discountUsd)}`);
  if (meta.ivaUsd && meta.ivaUsd > 0) lines.push(`IVA (16%): ${fmtUsd(meta.ivaUsd)}`);
  if (meta.igtfUsd && meta.igtfUsd > 0) lines.push(`IGTF (3%): ${fmtUsd(meta.igtfUsd)}`);
  lines.push(
    `*Total: ${fmtUsd(doc.total_usd)}* (${fmtBs(usdToBs(Number(doc.total_usd), effectiveRate))})`,
  );
  if (doc.kind === "factura" && balance(doc) > 0) lines.push(`Pendiente: ${fmtUsd(balance(doc))}`);
  if (note) lines.push(`Nota: ${note}`);
  lines.push(
    `Tasa de la venta: Bs ${effectiveRate.toLocaleString("de-DE", { maximumFractionDigits: 4 })}`,
  );
  return lines.join("\n");
}

export function printDoc(
  doc: SalesDoc,
  settings: Settings | undefined,
  options?: {
    format?: "carta" | "ticket" | undefined;
    client?: Client | undefined;
    payments?: Payment[] | undefined;
    sellerName?: string | undefined;
  },
) {
  const format = options?.format ?? "carta";
  const client = options?.client;
  const sellerName = options?.sellerName;
  const clientAddress = client ? unpackClient(client.address).address : "";
  const docPayments = options?.payments ?? [];
  const docRate = Number(doc.rate) || Number(settings?.rate ?? 1);
  const owed = balance(doc);
  const { note, meta } = unpackDocNote(doc.note);
  const hasBreakdown = Boolean(
    (meta.discountUsd && meta.discountUsd > 0) ||
    (meta.ivaUsd && meta.ivaUsd > 0) ||
    (meta.igtfUsd && meta.igtfUsd > 0),
  );
  const rawItemSubtotal =
    meta.subtotal !== undefined
      ? meta.subtotal
      : round2(doc.items.reduce((s, i) => s + Number(i.count) * Number(i.price), 0));

  if (format === "ticket") {
    const itemRows = doc.items
      .map((i) => {
        const label = `${escapeHtml(i.name)}${i.presentation ? ` (${escapeHtml(i.presentation)} x${fmtQty(i.pres_qty)})` : ""}`;
        const origLine = round2(Number(i.count) * Number(i.price));
        return `<tr>
          <td colspan="3" class="b">${label}</td>
        </tr>
        <tr>
          <td class="muted">${fmtQty(i.count)} x ${fmtUsd(i.price)}</td>
          <td></td>
          <td class="r b">${fmtUsd(hasBreakdown ? origLine : i.line_total)}</td>
        </tr>`;
      })
      .join("");

    const payRows = docPayments
      .map(
        (p) =>
          `<tr><td>${escapeHtml(methodLabel(p.method))}${p.reference ? ` (${escapeHtml(p.reference)})` : ""}</td><td class="r">${fmtUsd(p.amount_usd)}${Number(p.amount_bs) > 0 ? ` (${fmtBs(p.amount_bs)})` : ""}</td></tr>`,
      )
      .join("");

    const breakdownRows = hasBreakdown
      ? `<tr><td class="muted">Subtotal</td><td class="r muted">${fmtUsd(rawItemSubtotal)}</td></tr>` +
        (meta.discountUsd
          ? `<tr><td class="muted">Descuento${meta.discountPct ? ` (${meta.discountPct}%)` : ""}</td><td class="r muted">-${fmtUsd(meta.discountUsd)}</td></tr>`
          : "") +
        (meta.ivaUsd
          ? `<tr><td class="muted">IVA (16%)</td><td class="r muted">${fmtUsd(meta.ivaUsd)}</td></tr>`
          : "") +
        (meta.igtfUsd
          ? `<tr><td class="muted">IGTF (3%)</td><td class="r muted">${fmtUsd(meta.igtfUsd)}</td></tr>`
          : "")
      : "";

    printTicketHtml(
      `${DOC_KIND_LABEL[doc.kind]} ${doc.number}`,
      `<div class="c">
        <p class="title">${escapeHtml(settings?.company_name ?? "El Nonno")}</p>
        ${settings?.rif ? `<div class="muted">RIF: ${escapeHtml(settings.rif)}</div>` : ""}
        ${settings?.phone ? `<div class="muted">Tel: ${escapeHtml(settings.phone)}</div>` : ""}
        ${settings?.address ? `<div class="muted">${escapeHtml(settings.address)}</div>` : ""}
        <div class="hr"></div>
        <p class="doc">${escapeHtml(DOC_KIND_LABEL[doc.kind] ?? doc.kind)} ${escapeHtml(doc.number)}</p>
        <div class="muted">${fmtDateTime(doc.created_at)}</div>
      </div>
      <div class="hr"></div>
      <div><b>Cliente:</b> ${escapeHtml(doc.client_name)}</div>
      ${client?.rif ? `<div class="muted">RIF/CI: ${escapeHtml(client.rif)}</div>` : ""}
      ${client?.phone ? `<div class="muted">Tel: ${escapeHtml(client.phone)}</div>` : ""}
      ${sellerName ? `<div class="muted">Vendedor: ${escapeHtml(sellerName)}</div>` : ""}
      <div><b>Pago:</b> ${doc.payment_type === "credito" ? "Crédito" : "Contado"}${doc.due_date ? ` · Vence: ${fmtDate(doc.due_date)}` : ""}</div>
      <div class="hr"></div>
      <table>
        <thead><tr><th>Descripción</th><th></th><th class="r">Total</th></tr></thead>
        <tbody>${itemRows}</tbody>
      </table>
      <div class="hr"></div>
      <table>
        ${breakdownRows}
        <tr><td class="tot">TOTAL USD</td><td class="r tot">${fmtUsd(doc.total_usd)}</td></tr>
        <tr><td class="muted">TOTAL BS</td><td class="r muted">${fmtBs(usdToBs(Number(doc.total_usd), docRate))}</td></tr>
        <tr><td class="muted">Tasa BCV</td><td class="r muted">Bs ${docRate.toLocaleString("de-DE", { maximumFractionDigits: 4 })}</td></tr>
      </table>
      ${payRows ? `<div class="hr"></div><div class="b">Pagos recibidos</div><table><tbody>${payRows}</tbody></table>` : ""}
      ${doc.kind === "factura" && owed > 0 ? `<div class="hr"></div><div class="r b">SALDO PENDIENTE: ${fmtUsd(owed)}</div>` : ""}
      ${note ? `<div class="hr"></div><div class="muted">Nota: ${escapeHtml(note)}</div>` : ""}
      <div class="hr"></div>
      <div class="c muted">¡Gracias por su compra!</div>`,
    );
    return;
  }

  const rows = doc.items
    .map((i) => {
      const origLine = round2(Number(i.count) * Number(i.price));
      return `<tr><td>${escapeHtml(i.code)}</td><td>${escapeHtml(i.name)}${i.presentation ? ` <span class="muted">(${escapeHtml(i.presentation)} x${fmtQty(i.pres_qty)})</span>` : ""}</td><td class="r">${fmtQty(i.count)}</td><td class="r">${fmtUsd(i.price)}</td><td class="r">${fmtUsd(hasBreakdown ? origLine : i.line_total)}</td></tr>`;
    })
    .join("");
  const logoUrl = new URL(logo, window.location.origin).href;
  const paySummary = docPayments.length
    ? `<h2>Pagos recibidos</h2><table><tbody>${docPayments
        .map(
          (p) =>
            `<tr><td>${escapeHtml(methodLabel(p.method))}${p.reference ? ` · Ref. <b>${escapeHtml(p.reference)}</b>` : ""} · <span class="muted">${fmtDateTime(p.created_at)}</span></td><td class="r">${fmtUsd(p.amount_usd)}${Number(p.amount_bs) > 0 ? ` <span class="muted">(${fmtBs(p.amount_bs)})</span>` : ""}</td></tr>`,
        )
        .join("")}</tbody></table>`
    : "";

  const breakdownHtml = hasBreakdown
    ? `<p class="r muted">Subtotal: ${fmtUsd(rawItemSubtotal)}` +
      (meta.discountUsd
        ? ` · Descuento${meta.discountPct ? ` (${meta.discountPct}%)` : ""}: -${fmtUsd(meta.discountUsd)}`
        : "") +
      (meta.ivaUsd ? ` · IVA (16%): ${fmtUsd(meta.ivaUsd)}` : "") +
      (meta.igtfUsd ? ` · IGTF (3%): ${fmtUsd(meta.igtfUsd)}` : "") +
      `</p>`
    : "";

  printHtml(
    `${DOC_KIND_LABEL[doc.kind]} ${doc.number}`,
    `<div class="head"><img src="${logoUrl}"><div><h1>${escapeHtml(settings?.company_name ?? "El Nonno")}</h1>
     <div class="muted">${escapeHtml(settings?.rif ?? "")} · ${escapeHtml(settings?.phone ?? "")} · ${escapeHtml(settings?.address ?? "")}</div></div>
     <div style="margin-left:auto;text-align:right"><h1>${DOC_KIND_LABEL[doc.kind]}</h1><div>${doc.number}</div><div class="muted">${fmtDate(doc.created_at)}</div></div></div>
     <p><b>Cliente:</b> ${escapeHtml(doc.client_name)}${client?.rif ? ` · <b>RIF/CI:</b> ${escapeHtml(client.rif)}` : ""}${client?.phone ? ` · <b>Tel:</b> ${escapeHtml(client.phone)}` : ""}${clientAddress ? ` · <b>Dir:</b> ${escapeHtml(clientAddress)}` : ""}<br>
     <b>Condición:</b> ${doc.payment_type === "credito" ? "Crédito" : "Contado"}${doc.due_date ? ` · <b>Vence:</b> ${fmtDate(doc.due_date)}` : ""}${sellerName ? ` · <b>Atendido por:</b> ${escapeHtml(sellerName)}` : ""}</p>
     <table><thead><tr><th>Código</th><th>Producto</th><th class="r">Cant.</th><th class="r">Precio</th><th class="r">Total</th></tr></thead><tbody>${rows}</tbody></table>
     ${breakdownHtml}
     <p class="r tot">Total ${fmtUsd(doc.total_usd)}</p>
     <p class="r muted">${fmtBs(usdToBs(Number(doc.total_usd), docRate))} · Tasa Bs ${docRate.toLocaleString("de-DE", { maximumFractionDigits: 4 })}</p>
     ${doc.kind === "factura" && owed > 0 ? `<p class="r"><b>Pagado:</b> ${fmtUsd(doc.paid_usd)} · <b>Saldo pendiente:</b> ${fmtUsd(owed)}</p>` : ""}
     ${paySummary}
     ${note ? `<p><b>Nota:</b> ${escapeHtml(note)}</p>` : ""}`,
  );
}

export function deliveryNoteText(
  doc: SalesDoc,
  settings: Settings | undefined,
  delivery: DeliveryNoteMeta,
  showPrices = false,
) {
  const { note } = unpackDocNote(doc.note);
  const lines = [
    `*${settings?.company_name ?? "El Nonno"}* · *NOTA DE ENTREGA*`,
    `Ref. ${DOC_KIND_LABEL[doc.kind]} ${doc.number} · ${fmtDate(doc.created_at)}`,
    `Cliente: ${doc.client_name}`,
    ...(delivery.receiver ? [`Recibe: ${delivery.receiver}`] : []),
    ...(delivery.phone ? [`Teléfono: ${delivery.phone}`] : []),
    ...(delivery.address ? [`Dirección: ${delivery.address}`] : []),
    ...(delivery.driver ? [`Repartidor / Transporte: ${delivery.driver}`] : []),
    "",
    ...doc.items.map(
      (i) =>
        `• ${fmtQty(i.count)} ${i.presentation ? i.presentation : i.unit} — ${i.name}${showPrices ? ` (${fmtUsd(i.line_total)})` : ""}`,
    ),
    ...(showPrices ? ["", `*Total: ${fmtUsd(doc.total_usd)}*`] : []),
    ...(note ? ["", `Nota: ${note}`] : []),
  ];
  return lines.join("\n");
}

export function printDeliveryNote(
  doc: SalesDoc,
  settings: Settings | undefined,
  options: {
    client?: Client | undefined;
    sellerName?: string | undefined;
    delivery: DeliveryNoteMeta;
    showPrices: boolean;
  },
) {
  const client = options.client;
  const d = options.delivery;
  const fallbackAddr = client ? unpackClient(client.address).address : "";
  const address = d.address?.trim() || fallbackAddr;
  const phone = d.phone?.trim() || client?.phone || "";
  const receiver = d.receiver?.trim() || doc.client_name;
  const { note } = unpackDocNote(doc.note);
  const logoUrl = new URL(logo, window.location.origin).href;

  const rows = doc.items
    .map((i) => {
      const unitLabel = i.presentation
        ? `${escapeHtml(i.presentation)} (x${fmtQty(i.pres_qty)})`
        : escapeHtml(i.unit);
      return `<tr>
        <td>${escapeHtml(i.code)}</td>
        <td><b>${escapeHtml(i.name)}</b></td>
        <td>${unitLabel}</td>
        <td class="r"><b>${fmtQty(i.count)}</b></td>
        ${options.showPrices ? `<td class="r">${fmtUsd(i.price)}</td><td class="r"><b>${fmtUsd(i.line_total)}</b></td>` : ""}
      </tr>`;
    })
    .join("");

  printHtml(
    `Nota de Entrega — ${doc.number}`,
    `<div class="head"><img src="${logoUrl}"><div><h1>${escapeHtml(settings?.company_name ?? "El Nonno")}</h1>
     <div class="muted">${escapeHtml(settings?.rif ?? "")} · ${escapeHtml(settings?.phone ?? "")} · ${escapeHtml(settings?.address ?? "")}</div></div>
     <div style="margin-left:auto;text-align:right"><h1>Nota de Entrega</h1><div>Ref. ${escapeHtml(doc.number)}</div><div class="muted">${fmtDateTime(d.dispatchedAt || new Date())}</div></div></div>
     <table style="margin-top:12px"><tbody>
       <tr><td><b>Cliente:</b> ${escapeHtml(doc.client_name)}${client?.rif ? ` (${escapeHtml(client.rif)})` : ""}</td><td><b>Recibe:</b> ${escapeHtml(receiver)}</td></tr>
       <tr><td><b>Dirección de entrega:</b> ${escapeHtml(address || "Retiro en tienda / Sin dirección")}</td><td><b>Teléfono:</b> ${escapeHtml(phone || "—")}</td></tr>
       <tr><td><b>Repartidor / Vehículo:</b> ${escapeHtml(d.driver || "—")}</td><td><b>Despachado por:</b> ${escapeHtml(options.sellerName || "—")}</td></tr>
     </tbody></table>
     <h2>Detalle de mercancía</h2>
     <table>
       <thead><tr><th>Código</th><th>Producto</th><th>Presentación / Und</th><th class="r">Cant.</th>${options.showPrices ? '<th class="r">Precio</th><th class="r">Total</th>' : ""}</tr></thead>
       <tbody>${rows}</tbody>
     </table>
     ${options.showPrices ? `<p class="r tot">Total: ${fmtUsd(doc.total_usd)}</p>` : ""}
     ${note ? `<p style="margin-top:10px"><b>Observaciones:</b> ${escapeHtml(note)}</p>` : ""}
     <div style="display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-top:44px">
       <div style="border-top:1px solid #14213d;padding-top:6px;text-align:center;font-size:12px">
         <b>Entregado / Despachado por</b><br><span class="muted">Nombre y firma</span>
       </div>
       <div style="border-top:1px solid #14213d;padding-top:6px;text-align:center;font-size:12px">
         <b>Recibido conforme (Cliente)</b><br><span class="muted">Nombre, C.I., Firma y Fecha</span>
       </div>
     </div>`,
  );
}

/** Detail of a cotización / pedido / factura with every action it allows. */
export function DocDialog({
  doc,
  onOpenChange,
}: {
  doc: SalesDoc | null;
  onOpenChange: (v: boolean) => void;
}) {
  const navigate = useNavigate();
  const rate = useRate();
  const { data: settings } = useQuery(settingsQuery);
  const { data: payments = [] } = useQuery(paymentsQuery);
  const { data: clients = [] } = useQuery(clientsQuery);
  const { data: profiles = [] } = useQuery(profilesQuery);
  const { data: me } = useQuery(meQuery);
  const perms = me?.profileDef
    ? getPermissionsForProfile(me.profileDef)
    : getPermissions(me?.roleKind ?? "empleado");
  const [pay, setPay] = useState<null | "facturar" | "abonar">(null);
  const [returning, setReturning] = useState(false);
  const [deliveryOpen, setDeliveryOpen] = useState(false);

  const mConvert = useDbMutation(api.convertDoc);
  const mCancel = useDbMutation(api.cancelDoc);
  const mPay = useDbMutation(
    async (v: {
      docId: string;
      list: {
        method: string;
        amount_usd: number;
        amount_bs: number;
        reference?: string | undefined;
      }[];
    }) => {
      for (const p of v.list) {
        await api.addPayment({
          docId: v.docId,
          method: p.method,
          amountUsd: p.amount_usd,
          amountBs: p.amount_bs,
          rate,
          ...(p.reference ? { reference: p.reference } : {}),
        });
      }
    },
  );

  const profileMap = useMemo(() => {
    const m = new Map<string, Profile>();
    for (const p of profiles) m.set(p.id, p);
    return m;
  }, [profiles]);

  if (!doc) return null;
  const client = clients.find((c) => c.id === doc.client_id);
  const docPayments = payments.filter((p) => p.doc_id === doc.id);
  const owed = balance(doc);
  const sellerProfile = doc.created_by ? profileMap.get(doc.created_by) : undefined;
  const sellerName = sellerProfile?.display_name || sellerProfile?.email || undefined;
  const { note, meta } = unpackDocNote(doc.note);
  const hasBreakdown = Boolean(
    (meta.discountUsd && meta.discountUsd > 0) ||
    (meta.ivaUsd && meta.ivaUsd > 0) ||
    (meta.igtfUsd && meta.igtfUsd > 0),
  );
  const rawSubtotal =
    meta.subtotal !== undefined
      ? meta.subtotal
      : round2(doc.items.reduce((s, i) => s + Number(i.count) * Number(i.price), 0));

  async function run(fn: () => Promise<unknown>, ok: string) {
    try {
      await fn();
      toast.success(ok);
      onOpenChange(false);
    } catch (e) {
      toast.error((e as Error).message);
      throw e;
    }
  }

  const canEditOpenDoc =
    (doc.kind === "cotizacion" && doc.status === "abierta") ||
    (doc.kind === "pedido" && doc.status === "por_facturar" && perms.canReserveOrders);

  return (
    <>
      <Dialog open={!!doc && !pay && !returning && !deliveryOpen} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <p className="eyebrow text-muted-foreground">{DOC_KIND_LABEL[doc.kind]}</p>
            <DialogTitle className="page-title flex flex-wrap items-center gap-3 text-3xl">
              {doc.number} <StatusBadge status={doc.status} />
            </DialogTitle>
          </DialogHeader>

          <div className="grid gap-2 text-sm sm:grid-cols-4">
            <div>
              <p className="eyebrow text-muted-foreground">Cliente</p>
              <p className="font-semibold">{doc.client_name}</p>
              <p className="text-xs text-muted-foreground">
                {doc.price_kind === "mayor" ? "Precios al mayor" : "Precios al detal"}
              </p>
            </div>
            <div>
              <p className="eyebrow text-muted-foreground">Fecha</p>
              <p className="font-semibold">{fmtDateTime(doc.created_at)}</p>
            </div>
            <div>
              <p className="eyebrow text-muted-foreground">Pago</p>
              <p className="font-semibold">
                {doc.payment_type === "credito" ? "Crédito" : "Contado"}
              </p>
              {doc.due_date && doc.kind === "factura" && (
                <p className="text-xs text-muted-foreground">Vence {fmtDate(doc.due_date)}</p>
              )}
            </div>
            <div>
              <p className="eyebrow text-muted-foreground">Vendedor</p>
              <p className="font-semibold">{sellerName ?? "—"}</p>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Producto</th>
                  <th className="px-3 py-2 text-right">Cant.</th>
                  <th className="px-3 py-2 text-right">Precio</th>
                  <th className="px-3 py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {doc.items.map((i) => {
                  const origLine = round2(Number(i.count) * Number(i.price));
                  return (
                    <tr key={i.product_id + (i.presentation ?? "")} className="border-t">
                      <td className="px-3 py-2">
                        {i.name}
                        {i.presentation && (
                          <span className="text-xs text-muted-foreground">
                            {" "}
                            · {i.presentation} x{fmtQty(i.pres_qty)}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular">{fmtQty(i.count)}</td>
                      <td className="px-3 py-2 text-right tabular">{fmtUsd(i.price)}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular">
                        {fmtUsd(hasBreakdown ? origLine : i.line_total)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl bg-gradient-panel p-4 text-panel-foreground">
            <div>
              {hasBreakdown && (
                <div className="mb-1 space-y-0.5 text-xs text-panel-muted tabular">
                  <p>Subtotal: {fmtUsd(rawSubtotal)}</p>
                  {meta.discountUsd ? (
                    <p>
                      Descuento{meta.discountPct ? ` (${meta.discountPct}%)` : ""}: -
                      {fmtUsd(meta.discountUsd)}
                    </p>
                  ) : null}
                  {meta.ivaUsd ? <p>IVA (16%): {fmtUsd(meta.ivaUsd)}</p> : null}
                  {meta.igtfUsd ? <p>IGTF (3%): {fmtUsd(meta.igtfUsd)}</p> : null}
                </div>
              )}
              <p className="eyebrow text-panel-muted">Total</p>
              <p className="font-display text-3xl font-extrabold text-accent tabular">
                {fmtUsd(doc.total_usd)}
              </p>
              <p className="text-xs text-panel-muted tabular">
                {fmtBs(usdToBs(Number(doc.total_usd), resolveDocRate(doc.rate, rate)))}{" "}
                {Number(doc.rate) > 0
                  ? `(tasa de la venta: Bs ${Number(doc.rate).toLocaleString("de-DE", { maximumFractionDigits: 4 })})`
                  : "(tasa de hoy)"}
              </p>
            </div>
            {doc.kind === "factura" && (
              <div className="text-right text-sm">
                <p className="tabular">Pagado {fmtUsd(doc.paid_usd)}</p>
                <p className="font-bold tabular text-accent">Debe {fmtUsd(owed)}</p>
              </div>
            )}
          </div>

          {note && (
            <p className="text-sm">
              <b>Nota:</b> {note}
            </p>
          )}

          {meta.delivery && (
            <div className="rounded-lg border border-info/30 bg-info/10 p-3 text-xs">
              <p className="font-bold uppercase tracking-wide text-info">
                Despacho / Nota de entrega
              </p>
              <p className="mt-1 text-foreground">
                Recibe: <b>{meta.delivery.receiver || doc.client_name}</b>
                {meta.delivery.address ? ` · Dir: ${meta.delivery.address}` : ""}
                {meta.delivery.driver ? ` · Repartidor: ${meta.delivery.driver}` : ""}
              </p>
            </div>
          )}

          {meta.returns && meta.returns.length > 0 && (
            <div className="rounded-lg border border-warning/40 bg-warning-soft/50 p-3 text-xs">
              <p className="font-bold uppercase tracking-wide text-warning">
                Devoluciones parciales registradas
              </p>
              <ul className="mt-1 space-y-1">
                {meta.returns.map((r, idx) => (
                  <li key={idx}>
                    <span className="font-semibold">{fmtDateTime(r.at)}</span> · {r.reason} ·{" "}
                    <span className="tabular font-semibold">-{fmtUsd(r.amount_usd)}</span> (
                    {r.items.map((x) => `${fmtQty(x.count)} ${x.name}`).join(", ")})
                  </li>
                ))}
              </ul>
            </div>
          )}

          {docPayments.length > 0 && (
            <div>
              <p className="eyebrow mb-1 text-muted-foreground">Pagos recibidos</p>
              <ul className="divide-y rounded-lg border text-sm">
                {docPayments.map((p) => (
                  <li key={p.id} className="flex justify-between px-3 py-2">
                    <span>
                      {methodLabel(p.method)}
                      {p.reference && (
                        <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-xs font-semibold">
                          Ref. {p.reference}
                        </span>
                      )}
                      {" · "}
                      <span className="text-muted-foreground">{fmtDateTime(p.created_at)}</span>
                    </span>
                    <span className="font-semibold tabular">
                      {fmtUsd(p.amount_usd)}
                      {Number(p.amount_bs) > 0 && (
                        <span className="ml-1 text-xs text-muted-foreground">
                          ({fmtBs(p.amount_bs)})
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap gap-2 border-t pt-4">
            <Button
              variant="outline"
              onClick={() =>
                printDoc(doc, settings, {
                  format: "ticket",
                  client,
                  payments: docPayments,
                  sellerName,
                })
              }
            >
              <Receipt className="h-4 w-4" /> Imprimir Ticket
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                printDoc(doc, settings, {
                  format: "carta",
                  client,
                  payments: docPayments,
                  sellerName,
                })
              }
            >
              <Printer className="h-4 w-4" /> Imprimir Carta
            </Button>
            {(doc.kind === "factura" || doc.kind === "pedido") &&
              doc.status !== "anulada" &&
              doc.status !== "cancelado" && (
                <Button variant="outline" onClick={() => setDeliveryOpen(true)}>
                  <Truck className="h-4 w-4" /> Nota de entrega
                </Button>
              )}
            <Button variant="outline" asChild>
              <a
                href={whatsappUrl(client?.phone ?? "", docText(doc, settings, rate))}
                target="_blank"
                rel="noreferrer"
              >
                <MessageCircle className="h-4 w-4" /> WhatsApp
              </a>
            </Button>
            <div className="ml-auto flex flex-wrap gap-2">
              {canEditOpenDoc && (
                <Button
                  variant="outline"
                  onClick={() => {
                    onOpenChange(false);
                    navigate({
                      to: "/ventas/nuevo",
                      search: { tipo: doc.kind as "cotizacion" | "pedido", editar: doc.id },
                    });
                  }}
                >
                  <Pencil className="h-4 w-4" /> Editar
                </Button>
              )}
              {doc.kind === "cotizacion" && doc.status === "abierta" && (
                <>
                  {perms.canVoidOrCancelDocs && (
                    <ConfirmButton
                      variant="ghost"
                      title="¿Cancelar esta cotización?"
                      onConfirm={() =>
                        run(() => mCancel.mutateAsync(doc.id), "Cotización cancelada")
                      }
                    >
                      Cancelar
                    </ConfirmButton>
                  )}
                  {perms.canReserveOrders && (
                    <ConfirmButton
                      variant="soft"
                      title="¿Pasar a pedido?"
                      description="La mercancía queda apartada hasta que se facture."
                      onConfirm={() =>
                        run(
                          () =>
                            mConvert.mutateAsync({
                              docId: doc.id,
                              toKind: "pedido",
                              paymentType: "contado",
                              rate,
                            }),
                          "Pedido creado",
                        )
                      }
                    >
                      Pasar a pedido
                    </ConfirmButton>
                  )}
                  <Button variant="accent" onClick={() => setPay("facturar")}>
                    Facturar
                  </Button>
                </>
              )}
              {doc.kind === "pedido" && doc.status === "por_facturar" && (
                <>
                  {perms.canVoidOrCancelDocs && (
                    <ConfirmButton
                      variant="ghost"
                      title="¿Cancelar este pedido?"
                      description="La mercancía apartada vuelve a estar disponible."
                      onConfirm={() => run(() => mCancel.mutateAsync(doc.id), "Pedido cancelado")}
                    >
                      Cancelar pedido
                    </ConfirmButton>
                  )}
                  <Button variant="accent" onClick={() => setPay("facturar")}>
                    Facturar
                  </Button>
                </>
              )}
              {doc.kind === "factura" && doc.status !== "anulada" && (
                <>
                  {perms.canVoidOrCancelDocs && (
                    <>
                      <Button variant="outline" onClick={() => setReturning(true)}>
                        <RotateCcw className="h-4 w-4" /> Devolución parcial
                      </Button>
                      <ConfirmButton
                        variant="ghost"
                        className="text-destructive"
                        title="¿Anular esta factura?"
                        description="La mercancía regresa al inventario y se borran sus pagos."
                        confirmLabel="Sí, anular"
                        onConfirm={() => run(() => mCancel.mutateAsync(doc.id), "Factura anulada")}
                      >
                        Anular
                      </ConfirmButton>
                    </>
                  )}
                  {perms.canCollectDebt && doc.status === "pendiente" && (
                    <Button variant="success" onClick={() => setPay("abonar")}>
                      Registrar pago
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <PaymentDialog
        open={pay === "facturar"}
        onOpenChange={(v) => !v && setPay(null)}
        totalUsd={Number(doc.total_usd)}
        rate={rate}
        title={`Facturar ${doc.number}`}
        description={doc.client_name}
        allowCredit={!!doc.client_id}
        confirmLabel="Facturar"
        onConfirm={async (r) => {
          try {
            await mConvert.mutateAsync({
              docId: doc.id,
              toKind: "factura",
              paymentType: r.paymentType,
              payments: r.payments,
              rate,
            });
            toast.success("Factura emitida");
            setPay(null);
            onOpenChange(false);
          } catch (e) {
            toast.error((e as Error).message);
            throw e;
          }
        }}
      />
      <PaymentDialog
        open={pay === "abonar"}
        onOpenChange={(v) => !v && setPay(null)}
        totalUsd={owed}
        rate={rate}
        title="Registrar pago"
        description={`${doc.number} · ${doc.client_name}`}
        creditOnly
        confirmLabel="Guardar pago"
        onConfirm={async (r) => {
          try {
            await mPay.mutateAsync({ docId: doc.id, list: r.payments });
            toast.success("Pago registrado");
            setPay(null);
            onOpenChange(false);
          } catch (e) {
            toast.error((e as Error).message);
            throw e;
          }
        }}
      />
      <PartialReturnDialog
        open={returning}
        onOpenChange={setReturning}
        doc={doc}
        rate={rate}
        userName={me?.profile?.display_name || me?.email || undefined}
        onDone={() => {
          setReturning(false);
          onOpenChange(false);
        }}
      />
      <DeliveryNoteDialog
        open={deliveryOpen}
        onOpenChange={setDeliveryOpen}
        doc={doc}
        client={client}
        settings={settings}
        sellerName={sellerName}
      />
    </>
  );
}

function PartialReturnDialog({
  open,
  onOpenChange,
  doc,
  rate,
  userName,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  doc: SalesDoc;
  rate: number;
  userName?: string | undefined;
  onDone: () => void;
}) {
  const [counts, setCounts] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [refundCash, setRefundCash] = useState(true);
  const doReturn = useDbMutation(api.returnInvoiceItems);

  useEffect(() => {
    if (open) {
      setCounts(doc.items.map(() => "0"));
      setReason("");
      setRefundCash(Number(doc.paid_usd) > 0);
    }
  }, [open, doc]);

  const parsedCounts = doc.items.map((it, i) => {
    const val = Math.max(0, parseAmount(counts[i] ?? "0"));
    return Math.min(it.count, val);
  });
  const returnTotalUsd = round2(
    doc.items.reduce((s, it, i) => {
      const c = parsedCounts[i] ?? 0;
      if (c <= 0) return s;
      return s + round2(Number(it.line_total) * Math.min(1, c / it.count));
    }, 0),
  );
  const nextTotal = round2(Math.max(0, Number(doc.total_usd) - returnTotalUsd));
  const cashRefundUsd =
    Number(doc.paid_usd) > nextTotal ? round2(Number(doc.paid_usd) - nextTotal) : 0;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const returns = parsedCounts
      .map((c, idx) => ({ index: idx, returnCount: c }))
      .filter((x) => x.returnCount > 0);
    if (returns.length === 0) {
      toast.error("Indica al menos una cantidad a devolver.");
      return;
    }
    try {
      await doReturn.mutateAsync({
        doc,
        returns,
        reason: reason.trim() || "Devolución parcial",
        refundCash,
        rate,
        ...(userName ? { userName } : {}),
      });
      toast.success("Devolución registrada e inventario actualizado");
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="page-title text-2xl">
            Devolución parcial · {doc.number}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Indica la cantidad a devolver de cada producto. La mercancía regresará al inventario
            automáticamente.
          </p>
          <div className="divide-y rounded-lg border">
            {doc.items.map((it, idx) => (
              <div
                key={`${it.product_id}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm sm:flex-nowrap sm:gap-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{it.name}</p>
                  <p className="text-xs text-muted-foreground">
                    Facturado: {fmtQty(it.count)} {it.presentation ?? it.unit} ·{" "}
                    {fmtUsd(it.line_total)}
                  </p>
                </div>
                <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
                  <Label className="text-xs text-muted-foreground">Devolver</Label>
                  <Input
                    inputMode="decimal"
                    className="h-8 w-24 text-right tabular"
                    value={counts[idx] ?? "0"}
                    onChange={(e) =>
                      setCounts((prev) => prev.map((x, j) => (j === idx ? e.target.value : x)))
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setCounts((prev) => prev.map((x, j) => (j === idx ? fmtNum(it.count) : x)))
                    }
                  >
                    Todo
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-1">
            <Label htmlFor="retReason">Motivo de la devolución</Label>
            <Input
              id="retReason"
              placeholder="Ej. Producto cambiado, empaque dañado…"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <div className="rounded-xl bg-muted/50 p-3 text-sm">
            <div className="flex justify-between">
              <span>Monto devuelto:</span>
              <b className="tabular text-destructive">-{fmtUsd(returnTotalUsd)}</b>
            </div>
            <div className="flex justify-between">
              <span>Nuevo total de factura:</span>
              <b className="tabular">{fmtUsd(nextTotal)}</b>
            </div>
            {cashRefundUsd > 0 && (
              <div className="mt-2 flex items-center justify-between border-t pt-2">
                <div>
                  <p className="font-semibold">
                    Registrar salida de caja ({fmtUsd(cashRefundUsd)})
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Descuenta el reembolso del efectivo de hoy.
                  </p>
                </div>
                <Switch checked={refundCash} onCheckedChange={setRefundCash} />
              </div>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={returnTotalUsd <= 0 || doReturn.isPending}
            >
              {doReturn.isPending ? "Aplicando…" : "Confirmar devolución"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeliveryNoteDialog({
  open,
  onOpenChange,
  doc,
  client,
  settings,
  sellerName,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  doc: SalesDoc;
  client: Client | undefined;
  settings: Settings | undefined;
  sellerName?: string | undefined;
}) {
  const [receiver, setReceiver] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [driver, setDriver] = useState("");
  const [showPrices, setShowPrices] = useState(false);

  const saveDelivery = useDbMutation((nextNote: string) => api.updateDocNote(doc.id, nextNote));

  useEffect(() => {
    if (!open) return;
    const { meta } = unpackDocNote(doc.note);
    const clientAddr = client ? unpackClient(client.address).address : "";
    setReceiver(meta.delivery?.receiver ?? doc.client_name);
    setPhone(meta.delivery?.phone ?? client?.phone ?? "");
    setAddress(meta.delivery?.address ?? clientAddr);
    setDriver(meta.delivery?.driver ?? "");
    setShowPrices(false);
  }, [open, doc, client]);

  const currentMeta: DeliveryNoteMeta = {
    receiver: receiver.trim(),
    phone: phone.trim(),
    address: address.trim(),
    driver: driver.trim(),
    dispatchedAt: new Date().toISOString(),
  };

  async function saveAndPrint() {
    const unpacked = unpackDocNote(doc.note);
    const nextNote = packDocNote(unpacked.note, {
      ...unpacked.meta,
      delivery: currentMeta,
    });
    try {
      await saveDelivery.mutateAsync(nextNote);
      printDeliveryNote(doc, settings, {
        client,
        sellerName,
        delivery: currentMeta,
        showPrices,
      });
      toast.success("Nota de entrega generada");
      onOpenChange(false);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="page-title flex items-center gap-2 text-2xl">
            <Truck className="h-5 w-5 text-accent" /> Nota de entrega · {doc.number}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="dnRecv">Quien recibe</Label>
              <Input
                id="dnRecv"
                value={receiver}
                onChange={(e) => setReceiver(e.target.value)}
                placeholder={doc.client_name}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="dnPhone">Teléfono</Label>
              <Input
                id="dnPhone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="0414-..."
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="dnAddr">Dirección de entrega</Label>
            <Input
              id="dnAddr"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Sector, calle, punto de referencia…"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="dnDriver">Repartidor / Transporte / Placa (opcional)</Label>
            <Input
              id="dnDriver"
              value={driver}
              onChange={(e) => setDriver(e.target.value)}
              placeholder="Ej. Moto / Camión ABC-123"
            />
          </div>
          <label className="flex cursor-pointer items-center justify-between rounded-lg border bg-muted/30 px-3 py-2 text-sm">
            <div>
              <p className="font-semibold">Mostrar precios en la nota</p>
              <p className="text-xs text-muted-foreground">
                Desactívalo para entregar solo cantidades al chofer o almacén.
              </p>
            </div>
            <Switch checked={showPrices} onCheckedChange={setShowPrices} />
          </label>
        </div>
        <DialogFooter className="flex-wrap gap-2">
          <Button variant="outline" asChild>
            <a
              href={whatsappUrl(
                phone || client?.phone || "",
                deliveryNoteText(doc, settings, currentMeta, showPrices),
              )}
              target="_blank"
              rel="noreferrer"
            >
              <MessageCircle className="h-4 w-4" /> Enviar WhatsApp
            </a>
          </Button>
          <Button variant="accent" disabled={saveDelivery.isPending} onClick={saveAndPrint}>
            <Printer className="h-4 w-4" />{" "}
            {saveDelivery.isPending ? "Generando…" : "Guardar e imprimir"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
