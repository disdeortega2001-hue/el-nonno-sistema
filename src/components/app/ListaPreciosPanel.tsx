import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Copy, MessageCircle, Printer, Tags } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { EmptyState, Segmented } from "@/components/app/ui-bits";
import { CategoryImage } from "@/components/app/CategoryImage";
import {
  categoriesQuery,
  productsQuery,
  salesDocsQuery,
  settingsQuery,
  type Category,
  type Product,
} from "@/lib/db";
import { fmtBs, fmtDate, fmtQty, fmtRate, fmtUsd, usdToBs, whatsappUrl } from "@/lib/format";
import {
  comboStockAvailable,
  isComboProduct,
  presentationPrice,
  reservedByProduct,
  stockBreakdown,
  unitPrice,
  type PriceKind,
} from "@/lib/pricing";
import { escapeHtml, printHtml } from "@/lib/print";
import logo from "@/assets/nonno-logo.webp";

export function ListaPreciosPanel({ cat = "all", query = "" }: { cat?: string; query?: string }) {
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const { data: products } = useSuspenseQuery(productsQuery);
  const { data: categories } = useSuspenseQuery(categoriesQuery);
  const { data: docs } = useSuspenseQuery(salesDocsQuery);
  const reserved = useMemo(() => reservedByProduct(docs, products), [docs, products]);
  const rate = Number(settings.rate);

  const [kind, setKind] = useState<PriceKind>("mayor");
  const [onlyStock, setOnlyStock] = useState(true);
  const [showBs, setShowBs] = useState(true);

  const filtered = useMemo(() => {
    const s = query.trim().toLowerCase();
    return products.filter((p) => {
      const avail = comboStockAvailable(p, products, reserved);
      return (
        p.active &&
        (!onlyStock || avail > 0) &&
        (cat === "all" || p.category_id === cat) &&
        (!s || p.name.toLowerCase().includes(s) || p.code.toLowerCase().includes(s))
      );
    });
  }, [products, reserved, onlyStock, cat, query]);

  const groups = useMemo(() => {
    const out: { category: Category | null; items: Product[] }[] = [];
    for (const c of categories) {
      const items = filtered.filter((p) => p.category_id === c.id);
      if (items.length > 0) out.push({ category: c, items });
    }
    const uncat = filtered.filter(
      (p) => !p.category_id || !categories.some((c) => c.id === p.category_id),
    );
    if (uncat.length > 0) out.push({ category: null, items: uncat });
    return out;
  }, [categories, filtered]);

  const listText = useMemo(() => {
    const lines = [
      `*${settings.company_name}*`,
      `Lista de precios al *${kind === "mayor" ? "MAYOR" : "DETAL"}* · ${fmtDate(new Date())}`,
      `Tasa BCV: ${fmtRate(rate)}`,
      "",
    ];
    for (const g of groups) {
      lines.push(`*${(g.category?.name ?? "Otros").toUpperCase()}*`);
      for (const p of g.items) {
        const u = unitPrice(p, kind);
        const bs = showBs ? ` (${fmtBs(usdToBs(u, rate))})` : "";
        lines.push(`• ${p.name} (${p.unit}): *${fmtUsd(u)}*${bs}`);
        for (const pr of p.presentations) {
          const pu = presentationPrice(pr, kind);
          const pbs = showBs ? ` (${fmtBs(usdToBs(pu, rate))})` : "";
          lines.push(`   ↳ ${pr.name} x${fmtQty(pr.qty)}: *${fmtUsd(pu)}*${pbs}`);
        }
      }
      lines.push("");
    }
    if (settings.price_list_note) lines.push(settings.price_list_note);
    return lines.join("\n").trim();
  }, [groups, settings, kind, rate, showBs]);

  async function copyList() {
    try {
      await navigator.clipboard.writeText(listText);
      toast.success("Lista copiada al portapapeles");
    } catch {
      toast.error("No se pudo copiar automáticamente.");
    }
  }

  function printList() {
    const logoUrl = new URL(logo, window.location.origin).href;
    const sections = groups
      .map((g) => {
        const rows = g.items
          .map((p) => {
            const u = unitPrice(p, kind);
            const pres = p.presentations
              .map(
                (pr) =>
                  `${escapeHtml(pr.name)} x${fmtQty(pr.qty)}: <b>${fmtUsd(presentationPrice(pr, kind))}</b>`,
              )
              .join(" · ");
            return `<tr>
              <td>${escapeHtml(p.code)}</td>
              <td><b>${escapeHtml(p.name)}</b>${pres ? `<div class="muted">${pres}</div>` : ""}</td>
              <td>${escapeHtml(p.unit)}</td>
              <td class="r"><b>${fmtUsd(u)}</b></td>
              ${showBs ? `<td class="r">${fmtBs(usdToBs(u, rate))}</td>` : ""}
            </tr>`;
          })
          .join("");
        return `<h2>${escapeHtml(g.category?.name ?? "Otros")}</h2>
          <table><thead><tr><th>Código</th><th>Producto</th><th>Und</th><th class="r">USD</th>${showBs ? '<th class="r">Bs</th>' : ""}</tr></thead><tbody>${rows}</tbody></table>`;
      })
      .join("");

    printHtml(
      `Lista de precios ${kind} — ${settings.company_name}`,
      `<div class="head"><img src="${logoUrl}"><div><h1>${escapeHtml(settings.company_name)}</h1>
       <div class="muted">${escapeHtml(settings.rif)} · ${escapeHtml(settings.phone)} · ${escapeHtml(settings.address)}</div></div>
       <div style="margin-left:auto;text-align:right"><h1>Lista ${kind === "mayor" ? "Al Mayor" : "Al Detal"}</h1><div>${fmtDate(new Date())}</div><div class="muted">${fmtRate(rate)}</div></div></div>
       ${sections}
       ${settings.price_list_note ? `<p style="margin-top:16px"><b>Nota:</b> ${escapeHtml(settings.price_list_note)}</p>` : ""}`,
    );
  }

  return (
    <div className="space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <Segmented<PriceKind>
            value={kind}
            onChange={setKind}
            options={[
              { value: "mayor", label: "Al mayor" },
              { value: "detal", label: "Al detal" },
            ]}
          />
          <div className="flex items-center gap-2">
            <Switch id="lpOnlyStock" checked={onlyStock} onCheckedChange={setOnlyStock} />
            <Label htmlFor="lpOnlyStock" className="text-xs font-medium sm:text-sm">
              Solo con existencia
            </Label>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="lpShowBs" checked={showBs} onCheckedChange={setShowBs} />
            <Label htmlFor="lpShowBs" className="text-xs font-medium sm:text-sm">
              Mostrar Bs
            </Label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={copyList} disabled={filtered.length === 0}>
            <Copy className="h-4 w-4" /> Copiar
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a href={whatsappUrl("", listText)} target="_blank" rel="noreferrer">
              <MessageCircle className="h-4 w-4" /> WhatsApp
            </a>
          </Button>
          <Button variant="accent" size="sm" onClick={printList} disabled={filtered.length === 0}>
            <Printer className="h-4 w-4" /> PDF / Imprimir
          </Button>
        </div>
      </div>

      {groups.length === 0 ? (
        <EmptyState
          icon={<Tags className="h-7 w-7" />}
          title="No hay productos para mostrar"
          className="border-0 bg-muted/25 py-10"
        >
          Prueba desactivar "Solo con existencia" o cambiar la categoría.
        </EmptyState>
      ) : (
        <div className="space-y-5">
          {groups.map((g) => (
            <div key={g.category?.id ?? "other"} className="overflow-hidden rounded-xl border">
              <div className="flex items-center justify-between gap-2 border-b bg-muted/35 px-4 py-2.5">
                <div className="flex items-center gap-2.5">
                  <CategoryImage category={g.category} className="h-7 w-7 rounded-lg" />
                  <h3 className="font-display text-lg font-bold uppercase tracking-wide text-foreground">
                    {g.category?.name ?? "Otros productos"}
                  </h3>
                </div>
                <span className="text-xs font-medium text-muted-foreground tabular">
                  {g.items.length} {g.items.length === 1 ? "producto" : "productos"}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b bg-muted/20 text-left text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2">Código</th>
                      <th className="px-4 py-2">Producto</th>
                      <th className="px-4 py-2">Presentaciones</th>
                      <th className="px-4 py-2 text-right">Existencia</th>
                      <th className="px-4 py-2 text-right">Precio $</th>
                      {showBs && <th className="px-4 py-2 text-right">Precio Bs</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {g.items.map((p) => {
                      const u = unitPrice(p, kind);
                      const isCombo = isComboProduct(p);
                      const avail = comboStockAvailable(p, products, reserved);
                      return (
                        <tr key={p.id} className="border-t first:border-t-0 hover:bg-muted/25">
                          <td className="px-4 py-2.5 text-xs text-muted-foreground tabular">
                            {p.code}
                          </td>
                          <td className="px-4 py-2.5 font-semibold">
                            <div className="flex items-center gap-2.5">
                              {p.meta?.image && (
                                <img
                                  src={p.meta.image}
                                  alt={p.name}
                                  referrerPolicy="no-referrer"
                                  className="h-8 w-8 shrink-0 rounded-lg border object-cover"
                                />
                              )}
                              <span>
                                {p.name}{" "}
                                <span className="text-xs font-normal text-muted-foreground">
                                  / {p.unit}
                                </span>
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-xs text-muted-foreground">
                            {isCombo
                              ? `Combo: ${p.meta!.combo!.map((c) => `${fmtQty(c.qty)}x ${c.name}`).join(" + ")}`
                              : p.presentations.length === 0
                                ? "—"
                                : p.presentations
                                    .map(
                                      (pr) =>
                                        `${pr.name} x${fmtQty(pr.qty)}: ${fmtUsd(presentationPrice(pr, kind))}`,
                                    )
                                    .join(" · ")}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right text-xs font-semibold tabular ${avail <= 0 ? "text-destructive" : "text-muted-foreground"}`}
                          >
                            {avail <= 0
                              ? "Agotado"
                              : isCombo
                                ? `${fmtQty(avail)} combos`
                                : stockBreakdown(avail, p.unit, p.presentations)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-bold tabular">{fmtUsd(u)}</td>
                          {showBs && (
                            <td className="px-4 py-2.5 text-right text-muted-foreground tabular">
                              {fmtBs(usdToBs(u, rate))}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      {settings.price_list_note && (
        <p className="rounded-xl border bg-muted/40 px-4 py-3 text-xs text-muted-foreground sm:text-sm">
          <b className="text-foreground">Nota al pie:</b> {settings.price_list_note}
        </p>
      )}
    </div>
  );
}
