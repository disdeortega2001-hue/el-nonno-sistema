import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Calculator,
  PackagePlus,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PageHeader, Panel, Segmented } from "@/components/app/ui-bits";
import { ensureAll, pageHead, RouteError, RouteNotFound } from "@/components/app/route-bits";
import { SupplierFormDialog } from "@/components/app/SupplierFormDialog";
import { ProductFormDialog } from "@/components/app/ProductFormDialog";
import {
  api,
  categoriesQuery,
  meQuery,
  productsQuery,
  settingsQuery,
  suppliersQuery,
  useDbMutation,
  type Product,
  type PurchaseItem,
} from "@/lib/db";
import {
  fmtBs,
  fmtNum,
  fmtQty,
  fmtUsd,
  localDay,
  parseAmount,
  round2,
  usdToBs,
} from "@/lib/format";
import { packPurchaseNote } from "@/lib/meta";

export const Route = createFileRoute("/_authenticated/compras_/nueva")({
  head: () =>
    pageHead("Registrar compra", "Factura del proveedor, productos que llegaron y cómo se pagó."),
  loader: ({ context }) =>
    ensureAll(context.queryClient, [
      settingsQuery,
      suppliersQuery,
      productsQuery,
      categoriesQuery,
      meQuery,
    ]),
  component: NuevaCompra,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

interface DraftLine extends PurchaseItem {
  packsStr: string;
  costStr: string;
  reprice: boolean;
  detalStr: string;
  mayorStr: string;
}

function NuevaCompra() {
  const navigate = useNavigate();
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const { data: suppliers } = useSuspenseQuery(suppliersQuery);
  const { data: products } = useSuspenseQuery(productsQuery);
  const { data: categories } = useSuspenseQuery(categoriesQuery);
  const { data: me } = useSuspenseQuery(meQuery);
  const rate = Number(settings.rate);

  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? "");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [controlNo, setControlNo] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(localDay());
  const [paymentType, setPaymentType] = useState<"contado" | "credito" | "abono">("contado");
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 15);
    return localDay(d);
  });
  const [paidStr, setPaidStr] = useState("");
  const [deductCash, setDeductCash] = useState(false);
  const [cashCurrency, setCashCurrency] = useState<"usd" | "bs">("usd");
  const [note, setNote] = useState("");
  const [q, setQ] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([]);

  const [newSupOpen, setNewSupOpen] = useState(false);
  const [newProdOpen, setNewProdOpen] = useState(false);

  const register = useDbMutation(api.registerPurchase);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const supplierById = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers]);

  const matchingProducts = useMemo(() => {
    const s = q.trim().toLowerCase();
    return products
      .filter(
        (p) =>
          p.active &&
          (!s ||
            p.name.toLowerCase().includes(s) ||
            p.code.toLowerCase().includes(s) ||
            (p.meta?.brand?.toLowerCase().includes(s) ?? false) ||
            (p.meta?.barcode?.toLowerCase().includes(s) ?? false)),
      )
      .slice(0, 12);
  }, [products, q]);

  function addProduct(p: Product) {
    setLines((prev) => [
      ...prev,
      {
        product_id: p.id,
        code: p.code,
        name: p.name,
        presentation: "Unidad",
        units_per_pack: 1,
        packs: 1,
        cost_per_pack: Number(p.cost),
        expiry: null,
        packsStr: "1",
        costStr: fmtNum(p.cost),
        reprice: false,
        detalStr: fmtNum(p.price_detal),
        mayorStr: fmtNum(p.price_mayor),
      },
    ]);
    setQ("");
  }

  function changePresentation(idx: number, presName: string) {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const p = productById.get(l.product_id);
        if (presName === "Unidad" || !p) {
          const c = p ? Number(p.cost) : l.cost_per_pack;
          return {
            ...l,
            presentation: "Unidad",
            units_per_pack: 1,
            cost_per_pack: c,
            costStr: fmtNum(c),
          };
        }
        const pr = p.presentations.find((x) => x.name === presName);
        if (!pr) return l;
        const c = round2(Number(p.cost) * Number(pr.qty));
        return {
          ...l,
          presentation: pr.name,
          units_per_pack: Number(pr.qty),
          cost_per_pack: c,
          costStr: fmtNum(c),
        };
      }),
    );
  }

  function applyLineMargin(idx: number, detalPct: number, mayorPct: number) {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const unitCost = parseAmount(l.costStr) / Math.max(1, l.units_per_pack);
        if (unitCost <= 0) return l;
        return {
          ...l,
          reprice: true,
          detalStr: fmtNum(round2(unitCost * (1 + detalPct / 100))),
          mayorStr: fmtNum(round2(unitCost * (1 + mayorPct / 100))),
        };
      }),
    );
  }

  const totalUsd = round2(
    lines.reduce((s, l) => s + parseAmount(l.packsStr) * parseAmount(l.costStr), 0),
  );

  async function submitPurchase(e: FormEvent) {
    e.preventDefault();
    if (!supplierId) {
      toast.error("Elige un proveedor.");
      return;
    }
    if (lines.length === 0) {
      toast.error("Agrega al menos un producto a la compra.");
      return;
    }
    const cleanItems: PurchaseItem[] = [];
    for (const l of lines) {
      const packs = parseAmount(l.packsStr);
      const costPerPack = round2(parseAmount(l.costStr));
      if (packs <= 0) {
        toast.error(`La cantidad de ${l.name} debe ser mayor a cero.`);
        return;
      }
      cleanItems.push({
        product_id: l.product_id,
        code: l.code,
        name: l.name,
        presentation: l.presentation,
        units_per_pack: l.units_per_pack,
        packs,
        cost_per_pack: costPerPack,
        expiry: l.expiry || null,
      });
    }

    const paidUsd =
      paymentType === "contado"
        ? totalUsd
        : paymentType === "credito"
          ? 0
          : Math.min(totalUsd, round2(parseAmount(paidStr)));

    const packedNote =
      paymentType !== "contado"
        ? packPurchaseNote(note, {
            ...(dueDate ? { dueDate } : {}),
            ...(paidUsd > 0
              ? {
                  payments: [
                    {
                      at: new Date().toISOString(),
                      amount_usd: paidUsd,
                      method: deductCash
                        ? cashCurrency === "bs"
                          ? "bolivares"
                          : "divisas"
                        : "divisas",
                      note: "Abono inicial al registrar compra",
                      ...(me?.profile?.display_name || me?.email
                        ? { by: me?.profile?.display_name || me?.email }
                        : {}),
                    },
                  ],
                }
              : {}),
          })
        : note.trim();

    try {
      await register.mutateAsync({
        supplierId,
        invoiceNo: invoiceNo.trim(),
        controlNo: controlNo.trim(),
        invoiceDate,
        items: cleanItems,
        paymentType,
        paidUsd,
        note: packedNote,
        rate,
      });

      // Apply optional price updates for products marked for repricing
      let repricedCount = 0;
      for (const l of lines) {
        if (!l.reprice) continue;
        const nextDetal = round2(parseAmount(l.detalStr));
        const nextMayor = round2(parseAmount(l.mayorStr)) || nextDetal;
        if (nextDetal > 0) {
          await api.upsert("products", {
            id: l.product_id,
            price_detal: nextDetal,
            price_mayor: nextMayor,
          });
          repricedCount += 1;
        }
      }

      if (deductCash && paidUsd > 0 && paymentType !== "credito") {
        const supName = supplierById.get(supplierId)?.name ?? "Proveedor";
        await api.recordCashExpense(localDay(), {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          time: new Date().toISOString(),
          concept: `Pago compra a ${supName}${invoiceNo ? ` (Fac. ${invoiceNo})` : ""}`,
          category: "proveedor",
          currency: cashCurrency,
          amount_usd: paidUsd,
          amount_bs: round2(paidUsd * (rate || 1)),
          ref: invoiceNo.trim() || undefined,
          by: me?.profile?.display_name || me?.email || undefined,
        });
      }

      toast.success(
        repricedCount > 0
          ? `Compra registrada, stock sumado y ${repricedCount} precio(s) actualizados`
          : "Compra registrada y mercancía sumada al inventario",
      );
      navigate({ to: "/compras" });
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <Link
        to="/compras"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" /> Volver a compras
      </Link>
      <PageHeader
        title="Registrar compra"
        subtitle="Ingresa la factura del proveedor para actualizar el inventario y el costo."
      />

      <form onSubmit={submitPurchase} className="space-y-6">
        <Panel title="Datos de la factura">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1 sm:col-span-2">
              <div className="flex items-center justify-between">
                <Label>Proveedor</Label>
                <button
                  type="button"
                  onClick={() => setNewSupOpen(true)}
                  className="text-xs font-semibold text-info hover:underline"
                >
                  + Nuevo proveedor
                </button>
              </div>
              <Select value={supplierId} onValueChange={setSupplierId}>
                <SelectTrigger>
                  <SelectValue placeholder="Elige el proveedor" />
                </SelectTrigger>
                <SelectContent>
                  {suppliers.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name} {s.rif ? `(${s.rif})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="invNo">Nº Factura</Label>
              <Input
                id="invNo"
                placeholder="000123"
                value={invoiceNo}
                onChange={(e) => setInvoiceNo(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ctrlNo">Nº Control</Label>
              <Input
                id="ctrlNo"
                placeholder="00-00123"
                value={controlNo}
                onChange={(e) => setControlNo(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="invDate">Fecha de factura</Label>
              <Input
                id="invDate"
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
              />
            </div>
          </div>
        </Panel>

        <Panel
          title="Mercancía recibida"
          description="Busca un producto para agregarlo o registra uno nuevo si no existe todavía."
          actions={
            <Button type="button" variant="outline" size="sm" onClick={() => setNewProdOpen(true)}>
              <PackagePlus className="h-4 w-4" /> Nuevo producto
            </Button>
          }
        >
          <div className="relative mb-3">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar producto por nombre, código, marca o código de barras…"
              className="pl-9"
            />
          </div>

          {q.trim() && (
            <div className="mb-4 grid gap-2 rounded-xl border bg-muted/40 p-2 sm:grid-cols-2 lg:grid-cols-3">
              {matchingProducts.length === 0 ? (
                <p className="col-span-full py-3 text-center text-sm text-muted-foreground">
                  Sin resultados.
                </p>
              ) : (
                matchingProducts.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => addProduct(p)}
                    className="flex items-center justify-between rounded-lg border bg-card px-3 py-2 text-left text-sm hover:border-accent"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{p.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {p.code} · stock {fmtQty(p.stock)} {p.unit}
                      </p>
                    </div>
                    <Plus className="h-4 w-4 shrink-0 text-accent-foreground" />
                  </button>
                ))
              )}
            </div>
          )}

          {lines.length === 0 ? (
            <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
              Escribe arriba el nombre de un producto para añadirlo.
            </p>
          ) : (
            <div className="space-y-3">
              {lines.map((l, idx) => {
                const p = productById.get(l.product_id);
                const packs = parseAmount(l.packsStr);
                const costPack = parseAmount(l.costStr);
                const sub = round2(packs * costPack);
                const totalUnits = packs * l.units_per_pack;
                const newUnitCost = costPack / Math.max(1, l.units_per_pack);
                const prevCost = Number(p?.cost ?? 0);
                const diffPct =
                  prevCost > 0 ? round2(((newUnitCost - prevCost) / prevCost) * 100) : 0;
                const currentDetal = l.reprice
                  ? parseAmount(l.detalStr)
                  : Number(p?.price_detal ?? 0);
                const currentMayor = l.reprice
                  ? parseAmount(l.mayorStr)
                  : Number(p?.price_mayor ?? 0);
                const costAbovePrice =
                  newUnitCost > 0 && (newUnitCost >= currentDetal || newUnitCost >= currentMayor);

                return (
                  <div key={idx} className="space-y-2 rounded-xl border bg-muted/20 p-3">
                    <div className="grid grid-cols-2 items-end gap-2 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_88px_100px_135px_auto]">
                      <div className="col-span-2 min-w-0 md:col-span-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-sm font-semibold">{l.name}</p>
                          {Math.abs(diffPct) >= 0.5 && (
                            <Badge variant={diffPct > 0 ? "warning" : "success"}>
                              {diffPct > 0 ? `+${diffPct}% costo` : `${diffPct}% costo`}
                            </Badge>
                          )}
                          {costAbovePrice && (
                            <Badge variant="danger">
                              <AlertTriangle className="mr-1 h-3 w-3" /> ¡Costo ≥ precio!
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Entran {fmtQty(totalUnits)} {p?.unit ?? "und"} ({fmtUsd(newUnitCost)}/
                          {p?.unit ?? "und"}) · Subtotal <b className="tabular">{fmtUsd(sub)}</b>
                        </p>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Presentación</Label>
                        <Select
                          value={l.presentation}
                          onValueChange={(v) => changePresentation(idx, v)}
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="Unidad">Unidad (x1)</SelectItem>
                            {(p?.presentations ?? []).map((pr) => (
                              <SelectItem key={pr.name} value={pr.name}>
                                {pr.name} (x{fmtQty(pr.qty)})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Cantidad</Label>
                        <Input
                          inputMode="decimal"
                          className="tabular"
                          value={l.packsStr}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, packsStr: e.target.value } : x,
                              ),
                            )
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Costo ($)</Label>
                        <Input
                          inputMode="decimal"
                          className="tabular"
                          value={l.costStr}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, costStr: e.target.value } : x,
                              ),
                            )
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Vencimiento</Label>
                        <Input
                          type="date"
                          value={l.expiry ?? ""}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, expiry: e.target.value || null } : x,
                              ),
                            )
                          }
                        />
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="text-destructive"
                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs">
                      <label className="flex cursor-pointer items-center gap-2 font-semibold">
                        <Switch
                          checked={l.reprice}
                          onCheckedChange={(v) =>
                            setLines((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, reprice: v } : x)),
                            )
                          }
                        />
                        <span>
                          Actualizar precio de venta (
                          {p ? `actual: ${fmtUsd(p.price_detal)} / ${fmtUsd(p.price_mayor)}` : ""})
                        </span>
                      </label>

                      {l.reprice && (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 text-muted-foreground">
                            <Calculator className="h-3.5 w-3.5" />
                          </span>
                          <button
                            type="button"
                            onClick={() => applyLineMargin(idx, 25, 15)}
                            className="rounded border bg-card px-2 py-0.5 font-semibold hover:border-accent"
                          >
                            +25%/+15%
                          </button>
                          <button
                            type="button"
                            onClick={() => applyLineMargin(idx, 30, 20)}
                            className="rounded border bg-card px-2 py-0.5 font-semibold hover:border-accent"
                          >
                            +30%/+20%
                          </button>
                          <button
                            type="button"
                            onClick={() => applyLineMargin(idx, 35, 22)}
                            className="rounded border bg-card px-2 py-0.5 font-semibold hover:border-accent"
                          >
                            +35%/+22%
                          </button>
                          <div className="flex items-center gap-1">
                            <span>Detal $</span>
                            <Input
                              inputMode="decimal"
                              className="h-7 w-20 text-right text-xs tabular"
                              value={l.detalStr}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((x, i) =>
                                    i === idx ? { ...x, detalStr: e.target.value } : x,
                                  ),
                                )
                              }
                            />
                          </div>
                          <div className="flex items-center gap-1">
                            <span>Mayor $</span>
                            <Input
                              inputMode="decimal"
                              className="h-7 w-20 text-right text-xs tabular"
                              value={l.mayorStr}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((x, i) =>
                                    i === idx ? { ...x, mayorStr: e.target.value } : x,
                                  ),
                                )
                              }
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <Panel title="Pago y notas">
            <div className="space-y-4">
              <div className="space-y-1">
                <Label>Condición de pago</Label>
                <Segmented<"contado" | "credito" | "abono">
                  value={paymentType}
                  onChange={setPaymentType}
                  options={[
                    { value: "contado", label: "Contado" },
                    { value: "credito", label: "Crédito" },
                    { value: "abono", label: "Abono" },
                  ]}
                />
              </div>
              {paymentType !== "contado" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {paymentType === "abono" && (
                    <div className="space-y-1">
                      <Label htmlFor="paidUsd">Monto abonado ($)</Label>
                      <Input
                        id="paidUsd"
                        inputMode="decimal"
                        placeholder="0,00"
                        className="tabular"
                        value={paidStr}
                        onChange={(e) => setPaidStr(e.target.value)}
                      />
                    </div>
                  )}
                  <div className="space-y-1">
                    <Label htmlFor="pDueDate">Fecha de vencimiento</Label>
                    <Input
                      id="pDueDate"
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                    />
                  </div>
                </div>
              )}
              {paymentType !== "credito" && (
                <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <Label htmlFor="deductCash" className="font-semibold">
                        Descontar de la caja de hoy
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        Registra el pago como egreso en efectivo de la gaveta.
                      </p>
                    </div>
                    <Switch id="deductCash" checked={deductCash} onCheckedChange={setDeductCash} />
                  </div>
                  {deductCash && (
                    <Segmented<"usd" | "bs">
                      value={cashCurrency}
                      onChange={setCashCurrency}
                      options={[
                        { value: "usd", label: "Pagado en Divisas ($)" },
                        { value: "bs", label: "Pagado en Efectivo (Bs)" },
                      ]}
                    />
                  )}
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor="pNote">Nota</Label>
                <Textarea
                  id="pNote"
                  rows={2}
                  placeholder="Observaciones sobre la factura o entrega…"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            </div>
          </Panel>

          <div className="flex flex-col justify-between rounded-2xl bg-gradient-panel p-6 text-panel-foreground shadow-card">
            <div>
              <p className="eyebrow text-panel-muted">Total de la compra</p>
              <p className="mt-1 font-display text-5xl font-extrabold text-accent tabular">
                {fmtUsd(totalUsd)}
              </p>
              <p className="text-sm text-panel-muted tabular">{fmtBs(usdToBs(totalUsd, rate))}</p>
            </div>
            <Button
              type="submit"
              variant="accent"
              size="xl"
              className="mt-6 w-full"
              disabled={lines.length === 0 || register.isPending}
            >
              {register.isPending ? "Guardando compra…" : "Guardar compra y sumar stock"}
            </Button>
          </div>
        </div>
      </form>

      <SupplierFormDialog
        editing={newSupOpen ? "new" : null}
        onClose={() => setNewSupOpen(false)}
        onSaved={(s) => setSupplierId(s.id)}
      />
      <ProductFormDialog
        editing={newProdOpen ? "new" : null}
        onClose={() => setNewProdOpen(false)}
        categories={categories}
        rate={rate}
        onSaved={(p) => addProduct(p)}
      />
    </div>
  );
}
