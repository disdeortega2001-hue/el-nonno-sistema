import { useMemo, useRef, useState, type ChangeEvent } from "react";
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api, useDbMutation, type Category, type Product } from "@/lib/db";
import { parseProductsCsv, PRODUCT_CSV_TEMPLATE_ROWS } from "@/lib/csv-import";
import { fmtQty, fmtUsd } from "@/lib/format";
import { packProductPresentations } from "@/lib/meta";
import { round3 } from "@/lib/pricing";
import { downloadCsv } from "@/lib/print";

export function ProductImportDialog({
  open,
  onOpenChange,
  products,
  categories,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  products: Product[];
  categories: Category[];
}) {
  const [rawText, setRawText] = useState("");
  const [fileName, setFileName] = useState("");
  const [updateExisting, setUpdateExisting] = useState(true);
  const [createCategories, setCreateCategories] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);

  const existingByCode = useMemo(
    () => new Map(products.map((p) => [p.code.trim().toUpperCase(), p])),
    [products],
  );
  const existingCodes = useMemo(() => new Set(existingByCode.keys()), [existingByCode]);

  const parsed = useMemo(() => {
    if (!rawText.trim()) return null;
    return parseProductsCsv(rawText, existingCodes);
  }, [rawText, existingCodes]);

  const importRows = useDbMutation(async () => {
    if (!parsed || parsed.missingRequiredColumns.length > 0) {
      throw new Error(parsed?.missingRequiredColumns[0] ?? "Agrega un archivo CSV primero.");
    }
    const valid = parsed.rows.filter((r) => r.action !== "error");
    if (valid.length === 0) throw new Error("No hay filas válidas para importar.");

    const catMap = new Map(categories.map((c) => [c.name.trim().toLowerCase(), c.id]));
    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;

    for (const r of valid) {
      let categoryId: string | null = null;
      if (r.categoryName) {
        const key = r.categoryName.trim().toLowerCase();
        if (catMap.has(key)) {
          categoryId = catMap.get(key)!;
        } else if (createCategories) {
          const newCat = await api.upsertReturning("categories", {
            name: r.categoryName.trim(),
            sort: categories.length + catMap.size + 1,
          });
          catMap.set(key, newCat.id);
          categoryId = newCat.id;
        }
      }

      const existing = existingByCode.get(r.code);
      if (existing) {
        if (!updateExisting) {
          skippedCount++;
          continue;
        }
        const mergedMeta = {
          ...(existing.meta ?? {}),
          ...(r.brand ? { brand: r.brand } : {}),
          ...(r.barcode ? { barcode: r.barcode } : {}),
          ...(r.location ? { location: r.location } : {}),
        };
        await api.upsert("products", {
          id: existing.id,
          code: r.code,
          name: r.name,
          category_id: categoryId ?? existing.category_id,
          unit: r.unit,
          cost: r.cost,
          price_detal: r.price_detal,
          price_mayor: r.price_mayor,
          min_stock: r.min_stock,
          active: r.active,
          presentations: packProductPresentations(existing.presentations, mergedMeta),
        });
        const delta = round3(r.stock - Number(existing.stock));
        if (Math.abs(delta) > 0.0001) {
          await api.adjustStock({
            productId: existing.id,
            qty: delta,
            kind: "ajuste",
            reason: "Importación masiva CSV",
          });
        }
        updatedCount++;
      } else {
        await api.upsert("products", {
          code: r.code,
          name: r.name,
          category_id: categoryId,
          unit: r.unit,
          cost: r.cost,
          price_detal: r.price_detal,
          price_mayor: r.price_mayor,
          stock: r.stock,
          min_stock: r.min_stock,
          active: r.active,
          presentations: packProductPresentations([], {
            ...(r.brand ? { brand: r.brand } : {}),
            ...(r.barcode ? { barcode: r.barcode } : {}),
            ...(r.location ? { location: r.location } : {}),
          }),
        });
        createdCount++;
      }
    }

    return { createdCount, updatedCount, skippedCount };
  });

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setFileName(file.name);
    const text = await file.text();
    setRawText(text);
  }

  function closeAndReset(v: boolean) {
    if (!v) {
      setRawText("");
      setFileName("");
    }
    onOpenChange(v);
  }

  const createCount = parsed?.rows.filter((r) => r.action === "create").length ?? 0;
  const updateCount = parsed?.rows.filter((r) => r.action === "update").length ?? 0;
  const errorCount = parsed?.rows.filter((r) => r.action === "error").length ?? 0;
  const readyCount = createCount + (updateExisting ? updateCount : 0);

  return (
    <Dialog open={open} onOpenChange={closeAndReset}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="page-title flex items-center gap-2 text-3xl">
            <FileSpreadsheet className="h-6 w-6 text-accent" /> Carga masiva desde Excel / CSV
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/40 p-3.5 text-sm">
            <div>
              <p className="font-semibold">1. Prepara tu tabla en Excel o Google Sheets</p>
              <p className="text-xs text-muted-foreground">
                Guárdala como <b>CSV (delimitado por comas o punto y coma)</b>, o copia y pega las
                filas abajo.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                downloadCsv("plantilla-productos-el-nonno.csv", PRODUCT_CSV_TEMPLATE_ROWS)
              }
            >
              <Download className="h-4 w-4" /> Descargar plantilla
            </Button>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="csvPaste">2. Sube el archivo .csv o pega las filas aquí</Label>
              <div>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,.tsv,.txt,text/csv"
                  className="hidden"
                  onChange={handleFile}
                />
                <Button
                  type="button"
                  variant="soft"
                  size="sm"
                  onClick={() => fileRef.current?.click()}
                >
                  <Upload className="h-4 w-4" />{" "}
                  {fileName ? `Archivo: ${fileName}` : "Elegir archivo .csv"}
                </Button>
              </div>
            </div>
            <Textarea
              id="csvPaste"
              rows={4}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={
                "Código;Nombre;Categoría;Unidad;Costo $;Detal $;Mayor $;Stock;Mínimo\nVIV-0100;Arroz blanco 1 kg;Víveres;und;1,15;1,50;1,30;60;15"
              }
              className="font-mono text-xs"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2 text-xs">
              <span>Actualizar si ya existe el código</span>
              <Switch checked={updateExisting} onCheckedChange={setUpdateExisting} />
            </label>
            <label className="flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2 text-xs">
              <span>Crear categorías nuevas automáticamente</span>
              <Switch checked={createCategories} onCheckedChange={setCreateCategories} />
            </label>
          </div>

          {parsed && parsed.missingRequiredColumns.length > 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{parsed.missingRequiredColumns[0]}</span>
            </div>
          )}

          {parsed && parsed.rows.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold">Vista previa ({parsed.rows.length} filas):</span>
                {createCount > 0 && <Badge variant="success">{createCount} nuevos</Badge>}
                {updateCount > 0 && (
                  <Badge variant={updateExisting ? "info" : "muted"}>
                    {updateCount} {updateExisting ? "a actualizar" : "omitidos por código"}
                  </Badge>
                )}
                {errorCount > 0 && <Badge variant="danger">{errorCount} con error</Badge>}
              </div>

              <div className="max-h-60 overflow-auto rounded-xl border">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-muted text-left uppercase text-muted-foreground">
                    <tr>
                      <th className="px-2.5 py-2">Estado</th>
                      <th className="px-2.5 py-2">Código</th>
                      <th className="px-2.5 py-2">Nombre</th>
                      <th className="px-2.5 py-2">Categoría</th>
                      <th className="px-2.5 py-2 text-right">Costo</th>
                      <th className="px-2.5 py-2 text-right">Detal</th>
                      <th className="px-2.5 py-2 text-right">Mayor</th>
                      <th className="px-2.5 py-2 text-right">Stock</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsed.rows.slice(0, 100).map((r) => (
                      <tr key={r.rowNumber} className="border-t">
                        <td className="px-2.5 py-1.5 whitespace-nowrap">
                          {r.action === "error" ? (
                            <Badge variant="danger" title={r.error}>
                              {r.error}
                            </Badge>
                          ) : r.action === "update" ? (
                            <Badge variant={updateExisting ? "info" : "muted"}>
                              {updateExisting ? "Actualizar" : "Omitir"}
                            </Badge>
                          ) : (
                            <Badge variant="success">Nuevo</Badge>
                          )}
                        </td>
                        <td className="px-2.5 py-1.5 font-mono">{r.code || "—"}</td>
                        <td className="px-2.5 py-1.5 font-semibold">{r.name || "—"}</td>
                        <td className="px-2.5 py-1.5 text-muted-foreground">
                          {r.categoryName || "—"}
                        </td>
                        <td className="px-2.5 py-1.5 text-right tabular">{fmtUsd(r.cost)}</td>
                        <td className="px-2.5 py-1.5 text-right font-semibold tabular">
                          {fmtUsd(r.price_detal)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right tabular">
                          {fmtUsd(r.price_mayor)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right tabular">
                          {fmtQty(r.stock)} {r.unit}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => closeAndReset(false)}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="accent"
            disabled={readyCount === 0 || importRows.isPending}
            onClick={async () => {
              try {
                const res = await importRows.mutateAsync();
                toast.success(
                  `Importación lista: ${res.createdCount} creados, ${res.updatedCount} actualizados` +
                    (res.skippedCount > 0 ? `, ${res.skippedCount} omitidos` : ""),
                );
                closeAndReset(false);
              } catch (err) {
                toast.error((err as Error).message);
              }
            }}
          >
            <CheckCircle2 className="h-4 w-4" />
            {importRows.isPending
              ? "Importando…"
              : `Importar ${readyCount} producto${readyCount === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
