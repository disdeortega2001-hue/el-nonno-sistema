import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Calculator,
  Camera,
  ChevronDown,
  ImagePlus,
  Layers,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api, productsQuery, useDbMutation, type Category, type Product } from "@/lib/db";
import { fmtNum, fmtQty, fmtUsd, parseAmount, round2 } from "@/lib/format";
import { compressImageFile } from "@/lib/image";
import { packProductPresentations, type ComboComponent } from "@/lib/meta";
import type { Presentation } from "@/lib/pricing";
import { nextSequentialProductCode, round3 } from "@/lib/pricing";

interface PresDraft {
  name: string;
  qty: string;
  price_detal: string;
  price_mayor: string;
}

const UNITS = ["und", "kg", "lt", "pq", "cja", "bot", "doc"] as const;

export function ProductFormDialog({
  editing,
  onClose,
  categories,
  rate = 0,
  onSaved,
}: {
  editing: Product | "new" | null;
  onClose: () => void;
  categories: Category[];
  rate?: number;
  onSaved?: (product: Product) => void;
}) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState<string>("none");
  const [unit, setUnit] = useState("und");
  const [cost, setCost] = useState("");
  const [costBs, setCostBs] = useState("");
  const [priceDetal, setPriceDetal] = useState("");
  const [priceMayor, setPriceMayor] = useState("");
  const [stock, setStock] = useState("");
  const [minStock, setMinStock] = useState("");
  const [active, setActive] = useState(true);
  const [presList, setPresList] = useState<PresDraft[]>([]);

  const [showMore, setShowMore] = useState(false);
  const [brand, setBrand] = useState("");
  const [barcode, setBarcode] = useState("");
  const [location, setLocation] = useState("");
  const [notes, setNotes] = useState("");
  const [image, setImage] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [pickingImage, setPickingImage] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const { data: allProducts = [] } = useQuery(productsQuery);
  const [isCombo, setIsCombo] = useState(false);
  const [comboItems, setComboItems] = useState<{ product_id: string; qty: string }[]>([]);
  const [pickCompId, setPickCompId] = useState<string>("");
  const [pickCompQty, setPickCompQty] = useState("1");

  const [keepOpen, setKeepOpen] = useState(false);

  const componentCandidates = useMemo(
    () =>
      allProducts.filter(
        (p) =>
          p.active &&
          (!editing || editing === "new" || p.id !== editing.id) &&
          !(p.meta?.combo && p.meta.combo.length > 0),
      ),
    [allProducts, editing],
  );

  const prodById = useMemo(() => new Map(allProducts.map((p) => [p.id, p])), [allProducts]);

  const comboMetrics = useMemo(() => {
    let sumCost = 0;
    let sumDetal = 0;
    let sumMayor = 0;
    let maxPacks = Infinity;
    for (const item of comboItems) {
      const p = prodById.get(item.product_id);
      const q = parseAmount(item.qty);
      if (!p || !(q > 0)) continue;
      sumCost += Number(p.cost) * q;
      sumDetal += Number(p.price_detal) * q;
      sumMayor += Number(p.price_mayor) * q;
      const packs = Math.floor((Number(p.stock) + 0.0005) / q);
      if (packs < maxPacks) maxPacks = packs;
    }
    return {
      cost: round2(sumCost),
      detal: round2(sumDetal),
      mayor: round2(sumMayor),
      availablePacks:
        comboItems.length > 0 && Number.isFinite(maxPacks) ? Math.max(0, maxPacks) : 0,
    };
  }, [comboItems, prodById]);

  const saveProduct = useDbMutation(
    async (v: {
      payload: Record<string, unknown>;
      stockDelta?: { productId: string; qty: number };
    }) => {
      const saved = await api.upsertReturning("products", v.payload);
      if (v.stockDelta && Math.abs(v.stockDelta.qty) > 0.0001) {
        await api.adjustStock({
          productId: v.stockDelta.productId,
          qty: v.stockDelta.qty,
          kind: "ajuste",
          reason: "Ajuste al editar producto",
        });
      }
      return saved;
    },
  );

  function resetForNew() {
    setCode("");
    setName("");
    setCategoryId(categories[0]?.id ?? "none");
    setUnit("und");
    setCost("");
    setCostBs("");
    setPriceDetal("");
    setPriceMayor("");
    setStock("0");
    setMinStock("5");
    setActive(true);
    setPresList([]);
    setBrand("");
    setBarcode("");
    setLocation("");
    setNotes("");
    setImage("");
    setExpiryDate("");
    setIsCombo(false);
    setComboItems([]);
    setPickCompId("");
    setPickCompQty("1");
    setShowMore(false);
  }

  useEffect(() => {
    if (!editing) return;
    if (editing === "new") {
      resetForNew();
    } else {
      setCode(editing.code);
      setName(editing.name);
      setCategoryId(editing.category_id ?? "none");
      setUnit(editing.unit || "und");
      setCost(fmtNum(editing.cost));
      setCostBs("");
      setPriceDetal(fmtNum(editing.price_detal));
      setPriceMayor(fmtNum(editing.price_mayor));
      setStock(fmtQty(editing.stock));
      setMinStock(fmtQty(editing.min_stock));
      setActive(editing.active);
      setPresList(
        (editing.presentations ?? []).map((pr) => ({
          name: pr.name,
          qty: String(pr.qty),
          price_detal: fmtNum(pr.price_detal),
          price_mayor: fmtNum(pr.price_mayor),
        })),
      );
      const m = editing.meta ?? {};
      setBrand(m.brand ?? "");
      setBarcode(m.barcode ?? "");
      setLocation(m.location ?? "");
      setNotes(m.notes ?? "");
      setImage(m.image ?? "");
      setExpiryDate(m.expiryDate ?? "");
      const existingCombo = m.combo ?? [];
      setIsCombo(existingCombo.length > 0);
      setComboItems(existingCombo.map((c) => ({ product_id: c.product_id, qty: fmtQty(c.qty) })));
      setPickCompId("");
      setPickCompQty("1");
      setShowMore(Boolean(m.brand || m.barcode || m.location || m.notes));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  async function handlePhotoPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setPickingImage(true);
    try {
      const dataUrl = await compressImageFile(file);
      setImage(dataUrl);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setPickingImage(false);
    }
  }

  function applyCostBs(bsInput: string) {
    setCostBs(bsInput);
    if (rate > 0) {
      const bs = parseAmount(bsInput);
      if (bs > 0) setCost(fmtNum(round2(bs / rate)));
    }
  }

  function applyMargin(detalPct: number, mayorPct: number) {
    const c = parseAmount(cost);
    if (c <= 0) {
      toast.error("Ingresa primero el costo en $.");
      return;
    }
    setPriceDetal(fmtNum(round2(c * (1 + detalPct / 100))));
    setPriceMayor(fmtNum(round2(c * (1 + mayorPct / 100))));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    if (!name.trim()) {
      toast.error("El nombre del producto es obligatorio.");
      return;
    }

    const finalCode = (
      code.trim() || nextSequentialProductCode(allProducts.map((p) => p.code))
    ).toUpperCase();

    const cleanCombo: ComboComponent[] = isCombo
      ? comboItems
          .map((item) => {
            const p = prodById.get(item.product_id);
            const qty = round3(parseAmount(item.qty));
            if (!p || !(qty > 0)) return null;
            return { product_id: p.id, code: p.code, name: p.name, unit: p.unit, qty };
          })
          .filter((x): x is ComboComponent => x !== null)
      : [];

    if (isCombo && cleanCombo.length === 0) {
      toast.error("Agrega al menos un producto dentro del combo.");
      return;
    }

    const cleanPres: Presentation[] = isCombo
      ? []
      : presList
          .filter((pr) => pr.name.trim() && parseAmount(pr.qty) > 0)
          .map((pr) => ({
            name: pr.name.trim(),
            qty: parseAmount(pr.qty),
            price_detal: round2(parseAmount(pr.price_detal)),
            price_mayor: round2(parseAmount(pr.price_mayor)),
          }));

    const packedPresentations = packProductPresentations(cleanPres, {
      brand,
      barcode,
      location,
      notes,
      image,
      expiryDate,
      ...(cleanCombo.length > 0 ? { combo: cleanCombo } : {}),
    });

    const stockVal = isCombo
      ? comboMetrics.availablePacks
      : Math.max(0, round3(parseAmount(stock)));
    const costVal = round2(parseAmount(cost)) || (isCombo ? comboMetrics.cost : 0);
    const detalVal = round2(parseAmount(priceDetal));
    const mayorVal = round2(parseAmount(priceMayor)) || detalVal;

    const payload: Record<string, unknown> = {
      code: finalCode,
      name: name.trim(),
      category_id: categoryId === "none" ? null : categoryId,
      unit: unit.trim() || (isCombo ? "combo" : "und"),
      cost: costVal,
      price_detal: detalVal,
      price_mayor: mayorVal,
      min_stock: Math.max(0, round3(parseAmount(minStock))),
      active,
      presentations: packedPresentations,
    };

    let stockDelta: { productId: string; qty: number } | undefined;
    if (editing === "new" || isCombo) {
      payload["stock"] = stockVal;
    } else {
      payload["id"] = editing.id;
      const delta = round3(stockVal - Number(editing.stock));
      if (Math.abs(delta) > 0.0001) {
        stockDelta = { productId: editing.id, qty: delta };
      }
    }
    if (editing !== "new" && isCombo) {
      payload["id"] = editing.id;
    }

    try {
      const saved = await saveProduct.mutateAsync(
        stockDelta ? { payload, stockDelta } : { payload },
      );
      const normalized: Product = {
        ...saved,
        presentations: cleanPres,
        meta: {
          ...(brand.trim() ? { brand: brand.trim() } : {}),
          ...(barcode.trim() ? { barcode: barcode.trim() } : {}),
          ...(location.trim() ? { location: location.trim() } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          ...(image.trim() ? { image: image.trim() } : {}),
          ...(expiryDate.trim() ? { expiryDate: expiryDate.trim() } : {}),
          ...(cleanCombo.length > 0 ? { combo: cleanCombo } : {}),
        },
      };
      onSaved?.(normalized);
      toast.success(editing === "new" ? "Producto registrado" : "Producto actualizado");
      if (editing === "new" && keepOpen) {
        resetForNew();
      } else {
        onClose();
      }
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  const costNum = parseAmount(cost);
  const detalNum = parseAmount(priceDetal);
  const marginDetal = costNum > 0 ? round2(((detalNum - costNum) / costNum) * 100) : null;

  return (
    <Dialog open={!!editing} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="page-title text-3xl">
            {editing === "new" ? "Registrar producto" : "Editar producto"}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-muted/30 p-3">
            <div className="relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-card">
              {image ? (
                <img
                  src={image}
                  alt={name || "Foto del producto"}
                  className="h-full w-full object-cover"
                />
              ) : (
                <Camera className="h-7 w-7 text-muted-foreground/60" />
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <div>
                <p className="text-sm font-semibold">Foto del producto (opcional)</p>
                <p className="text-xs text-muted-foreground">
                  Toma una foto con la cámara o elígela desde tu galería.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={handlePhotoPick}
                />
                <input
                  ref={galleryInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handlePhotoPick}
                />
                <Button
                  type="button"
                  variant="soft"
                  size="sm"
                  disabled={pickingImage}
                  onClick={() => cameraInputRef.current?.click()}
                >
                  <Camera className="h-4 w-4" /> Tomar foto
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pickingImage}
                  onClick={() => galleryInputRef.current?.click()}
                >
                  <ImagePlus className="h-4 w-4" /> Galería
                </Button>
                {image && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-destructive"
                    onClick={() => setImage("")}
                  >
                    <X className="h-4 w-4" /> Quitar
                  </Button>
                )}
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-[13rem_minmax(0,1fr)]">
            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="pfCode" className="truncate">
                  Código (opcional)
                </Label>
                <button
                  type="button"
                  onClick={() => setCode(nextSequentialProductCode(allProducts.map((p) => p.code)))}
                  className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-info hover:underline"
                >
                  <Sparkles className="h-3 w-3" /> Siguiente
                </button>
              </div>
              <Input
                id="pfCode"
                className="tabular"
                placeholder="Ej. PROD-0001"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="pfName">Nombre *</Label>
              <Input
                id="pfName"
                required
                placeholder="Ej. Queso Blanco Duro"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1 sm:col-span-2">
              <Label>Categoría</Label>
              <Select value={categoryId} onValueChange={setCategoryId}>
                <SelectTrigger>
                  <SelectValue placeholder="Sin categoría" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Sin categoría</SelectItem>
                  {categories.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Unidad base</Label>
              <Select value={unit} onValueChange={setUnit}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {UNITS.map((u) => (
                    <SelectItem key={u} value={u}>
                      {u}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="pfCost">Costo ($)</Label>
              <Input
                id="pfCost"
                inputMode="decimal"
                className="tabular"
                placeholder="0,00"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
              />
              {rate > 0 && (
                <Input
                  inputMode="decimal"
                  className="h-8 text-xs tabular"
                  placeholder={`En Bs (tasa ${fmtNum(rate, 2)})`}
                  value={costBs}
                  onChange={(e) => applyCostBs(e.target.value)}
                />
              )}
            </div>
            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="pfDetal" className="truncate">
                  Precio detal ($)
                </Label>
                {marginDetal !== null && (
                  <span className="shrink-0 text-xs font-semibold tabular text-muted-foreground">
                    {marginDetal > 0 ? `+${marginDetal}%` : `${marginDetal}%`}
                  </span>
                )}
              </div>
              <Input
                id="pfDetal"
                inputMode="decimal"
                className="tabular"
                placeholder="0,00"
                value={priceDetal}
                onChange={(e) => setPriceDetal(e.target.value)}
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="pfMayor" className="truncate">
                Precio mayor ($)
              </Label>
              <Input
                id="pfMayor"
                inputMode="decimal"
                className="tabular"
                placeholder="Igual al detal"
                value={priceMayor}
                onChange={(e) => setPriceMayor(e.target.value)}
              />
            </div>
          </div>

          {costNum > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-muted/50 px-3 py-2 text-xs">
              <span className="inline-flex items-center gap-1 font-semibold text-muted-foreground">
                <Calculator className="h-3.5 w-3.5" /> Calcular precios desde costo:
              </span>
              <button
                type="button"
                onClick={() => applyMargin(25, 15)}
                className="rounded border bg-card px-2 py-0.5 font-semibold hover:border-accent"
              >
                +25% / +15%
              </button>
              <button
                type="button"
                onClick={() => applyMargin(30, 20)}
                className="rounded border bg-card px-2 py-0.5 font-semibold hover:border-accent"
              >
                +30% / +20%
              </button>
              <button
                type="button"
                onClick={() => applyMargin(35, 22)}
                className="rounded border bg-card px-2 py-0.5 font-semibold hover:border-accent"
              >
                +35% / +22%
              </button>
              <button
                type="button"
                onClick={() => applyMargin(40, 25)}
                className="rounded border bg-card px-2 py-0.5 font-semibold hover:border-accent"
              >
                +40% / +25%
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/30 px-3 py-2.5">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-accent" />
              <div>
                <p className="text-sm font-semibold">Es un Combo / Paquete armado</p>
                <p className="text-xs text-muted-foreground">
                  Al venderlo descuenta automáticamente el inventario de cada producto incluido.
                </p>
              </div>
            </div>
            <Switch
              checked={isCombo}
              onCheckedChange={(checked) => {
                setIsCombo(checked);
                if (checked && unit === "und") setUnit("combo");
              }}
            />
          </div>

          {isCombo && (
            <div className="space-y-3 rounded-xl border border-accent/40 bg-accent/10 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">Productos que incluye el combo</p>
                <span className="text-xs font-semibold text-muted-foreground tabular">
                  Disponibles para armar:{" "}
                  <b className="text-foreground">{comboMetrics.availablePacks} combos</b>
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-[1fr_90px_auto]">
                <Select value={pickCompId} onValueChange={setPickCompId}>
                  <SelectTrigger className="bg-card">
                    <SelectValue placeholder="Elegir producto componente…" />
                  </SelectTrigger>
                  <SelectContent>
                    {componentCandidates.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name} ({fmtQty(p.stock)} {p.unit} · {fmtUsd(p.price_detal)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  inputMode="decimal"
                  className="bg-card tabular"
                  placeholder="Cant."
                  value={pickCompQty}
                  onChange={(e) => setPickCompQty(e.target.value)}
                />
                <Button
                  type="button"
                  variant="soft"
                  onClick={() => {
                    const q = round3(parseAmount(pickCompQty));
                    if (!pickCompId) {
                      toast.error("Selecciona un producto.");
                      return;
                    }
                    if (!(q > 0)) {
                      toast.error("Indica una cantidad mayor a cero.");
                      return;
                    }
                    setComboItems((prev) => {
                      const idx = prev.findIndex((x) => x.product_id === pickCompId);
                      if (idx >= 0) {
                        return prev.map((x, j) =>
                          j === idx ? { ...x, qty: fmtQty(round3(parseAmount(x.qty) + q)) } : x,
                        );
                      }
                      return [...prev, { product_id: pickCompId, qty: fmtQty(q) }];
                    });
                    setPickCompId("");
                    setPickCompQty("1");
                  }}
                >
                  <Plus className="h-4 w-4" /> Agregar
                </Button>
              </div>
              {comboItems.length > 0 && (
                <div className="divide-y rounded-lg border bg-card">
                  {comboItems.map((ci, idx) => {
                    const comp = prodById.get(ci.product_id);
                    return (
                      <div
                        key={ci.product_id}
                        className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold">{comp?.name ?? "Producto"}</p>
                          <p className="text-muted-foreground tabular">
                            Stock: {fmtQty(comp?.stock ?? 0)} {comp?.unit ?? "und"} · Costo{" "}
                            {fmtUsd(comp?.cost ?? 0)}
                          </p>
                        </div>
                        <Input
                          inputMode="decimal"
                          className="h-7 w-20 text-right tabular"
                          value={ci.qty}
                          onChange={(e) =>
                            setComboItems((prev) =>
                              prev.map((x, j) => (j === idx ? { ...x, qty: e.target.value } : x)),
                            )
                          }
                        />
                        <span className="w-8 text-muted-foreground">{comp?.unit ?? "und"}</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-destructive"
                          onClick={() => setComboItems((prev) => prev.filter((_, j) => j !== idx))}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
              {comboItems.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground tabular">
                    Suma componentes: Costo <b>{fmtUsd(comboMetrics.cost)}</b> · Detal{" "}
                    <b>{fmtUsd(comboMetrics.detal)}</b>
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setCost(fmtNum(comboMetrics.cost));
                        setPriceDetal(fmtNum(comboMetrics.detal));
                        setPriceMayor(fmtNum(comboMetrics.mayor));
                      }}
                      className="rounded border bg-card px-2 py-0.5 font-semibold hover:border-accent"
                    >
                      Usar suma ({fmtUsd(comboMetrics.detal)})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCost(fmtNum(comboMetrics.cost));
                        setPriceDetal(fmtNum(round2(comboMetrics.detal * 0.9)));
                        setPriceMayor(fmtNum(round2(comboMetrics.mayor * 0.92)));
                      }}
                      className="rounded border bg-card px-2 py-0.5 font-semibold hover:border-accent"
                    >
                      Promo -10% ({fmtUsd(round2(comboMetrics.detal * 0.9))})
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {!isCombo && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="pfStock">
                  {editing === "new" ? "Existencia inicial" : "Existencia física"}
                </Label>
                <Input
                  id="pfStock"
                  inputMode="decimal"
                  className="tabular"
                  value={stock}
                  onChange={(e) => setStock(e.target.value)}
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="pfMin">Stock mínimo</Label>
                <Input
                  id="pfMin"
                  inputMode="decimal"
                  className="tabular"
                  value={minStock}
                  onChange={(e) => setMinStock(e.target.value)}
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="pfExpiry" className="truncate">
                    Fecha vencimiento
                  </Label>
                  {expiryDate && (
                    <button
                      type="button"
                      onClick={() => setExpiryDate("")}
                      className="shrink-0 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
                    >
                      Limpiar
                    </button>
                  )}
                </div>
                <Input
                  id="pfExpiry"
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <span className="block text-sm font-medium leading-none text-foreground">
                  Estado en catálogo
                </span>
                <div className="flex h-10 items-center justify-between rounded-md border bg-background px-3">
                  <Label htmlFor="pfActive" className="cursor-pointer font-semibold">
                    {active ? "Activo para la venta" : "Oculto / inactivo"}
                  </Label>
                  <Switch id="pfActive" checked={active} onCheckedChange={setActive} />
                </div>
              </div>
            </div>
          )}

          {isCombo && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="pfExpiryCombo" className="truncate">
                    Fecha vencimiento (opcional)
                  </Label>
                  {expiryDate && (
                    <button
                      type="button"
                      onClick={() => setExpiryDate("")}
                      className="shrink-0 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
                    >
                      Limpiar
                    </button>
                  )}
                </div>
                <Input
                  id="pfExpiryCombo"
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <span className="block text-sm font-medium leading-none text-foreground">
                  Estado en mostrador
                </span>
                <div className="flex h-10 items-center justify-between rounded-md border bg-background px-3">
                  <Label htmlFor="pfActiveCombo" className="cursor-pointer font-semibold">
                    {active ? "Combo activo" : "Combo oculto"}
                  </Label>
                  <Switch id="pfActiveCombo" checked={active} onCheckedChange={setActive} />
                </div>
              </div>
            </div>
          )}

          <div className="rounded-xl border p-3">
            <button
              type="button"
              onClick={() => setShowMore((v) => !v)}
              className="flex w-full items-center justify-between text-left text-sm font-semibold"
            >
              <span>Más datos opcionales (marca, código de barras, ubicación, notas)</span>
              <ChevronDown
                className={`h-4 w-4 text-muted-foreground transition-transform ${showMore ? "rotate-180" : ""}`}
              />
            </button>
            {showMore && (
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="pfBrand" className="text-xs">
                    Marca
                  </Label>
                  <Input
                    id="pfBrand"
                    placeholder="Ej. Plumrose, Polar…"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pfBarcode" className="text-xs">
                    Código de barras / SKU
                  </Label>
                  <Input
                    id="pfBarcode"
                    placeholder="7591234567890"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pfLoc" className="text-xs">
                    Ubicación / Estante
                  </Label>
                  <Input
                    id="pfLoc"
                    placeholder="Ej. Cava 1, Pasillo A"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                  />
                </div>
                <div className="space-y-1 sm:col-span-3">
                  <Label htmlFor="pfNotes" className="text-xs">
                    Descripción / Observaciones
                  </Label>
                  <Textarea
                    id="pfNotes"
                    rows={2}
                    placeholder="Detalles del empaque, peso aproximado, proveedor habitual…"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>

          {!isCombo && (
            <div className="space-y-2 rounded-xl border p-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-semibold">
                    Presentaciones (cajas, bultos, paquetes) — opcional
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Permite vender por unidad o por paquete completo en el mostrador.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="soft"
                  size="sm"
                  onClick={() =>
                    setPresList((l) => [
                      ...l,
                      { name: "Caja", qty: "12", price_detal: "", price_mayor: "" },
                    ])
                  }
                >
                  <Plus className="h-4 w-4" /> Agregar
                </Button>
              </div>
              {presList.map((pr, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-2 items-end gap-2 rounded-lg border bg-muted/20 p-2 sm:grid-cols-[1.2fr_0.7fr_1fr_1fr_auto] sm:border-0 sm:bg-transparent sm:p-0"
                >
                  <div className="col-span-2 space-y-1 sm:col-span-1">
                    <Label className="text-xs">Nombre</Label>
                    <Input
                      placeholder="Caja"
                      value={pr.name}
                      onChange={(e) =>
                        setPresList((l) =>
                          l.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)),
                        )
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Unds</Label>
                    <Input
                      inputMode="decimal"
                      className="tabular"
                      value={pr.qty}
                      onChange={(e) =>
                        setPresList((l) =>
                          l.map((x, i) => (i === idx ? { ...x, qty: e.target.value } : x)),
                        )
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Detal $</Label>
                    <Input
                      inputMode="decimal"
                      className="tabular"
                      value={pr.price_detal}
                      onChange={(e) =>
                        setPresList((l) =>
                          l.map((x, i) => (i === idx ? { ...x, price_detal: e.target.value } : x)),
                        )
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Mayor $</Label>
                    <Input
                      inputMode="decimal"
                      className="tabular"
                      value={pr.price_mayor}
                      onChange={(e) =>
                        setPresList((l) =>
                          l.map((x, i) => (i === idx ? { ...x, price_mayor: e.target.value } : x)),
                        )
                      }
                    />
                  </div>
                  <div className="flex justify-end sm:block">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="text-destructive"
                      onClick={() => setPresList((l) => l.filter((_, i) => i !== idx))}
                      aria-label="Eliminar presentación"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <DialogFooter className="flex-wrap items-center gap-2 sm:justify-between">
            {editing === "new" ? (
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <Switch checked={keepOpen} onCheckedChange={setKeepOpen} />
                Guardar y registrar otro seguido
              </label>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancelar
              </Button>
              <Button type="submit" variant="accent" disabled={saveProduct.isPending}>
                {saveProduct.isPending
                  ? "Guardando…"
                  : editing === "new"
                    ? "Registrar producto"
                    : "Guardar cambios"}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
