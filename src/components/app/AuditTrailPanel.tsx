import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Panel, Segmented } from "@/components/app/ui-bits";
import {
  movementsQuery,
  productsQuery,
  profilesQuery,
  purchasesQuery,
  salesDocsQuery,
} from "@/lib/db";
import { fmtDateTime, fmtQty, fmtUsd } from "@/lib/format";
import { unpackDocNote } from "@/lib/meta";

type AuditFilter = "all" | "anulacion" | "ajuste" | "merma";

type AuditRow = {
  id: string;
  at: string;
  kind: "anulacion" | "ajuste" | "merma";
  label: string;
  ref: string;
  actor: string;
  detail: string;
  amountLabel?: string;
};

/**
 * Chronological trail of sensitive operations derived from existing Firestore records:
 * voided invoices, voided purchases, stock adjustments, and mermas.
 */
export function AuditTrailPanel() {
  const { data: docs = [] } = useQuery(salesDocsQuery);
  const { data: purchases = [] } = useQuery(purchasesQuery);
  const { data: movements = [] } = useQuery(movementsQuery);
  const { data: products = [] } = useQuery(productsQuery);
  const { data: profiles = [] } = useQuery(profilesQuery);

  const [filter, setFilter] = useState<AuditFilter>("all");
  const [visibleLimit, setVisibleLimit] = useState(25);

  const rows = useMemo<AuditRow[]>(() => {
    const userById = new Map(profiles.map((p) => [p.id, p.display_name || p.email || "Usuario"]));
    const prodById = new Map(products.map((p) => [p.id, p]));
    const out: AuditRow[] = [];

    for (const d of docs) {
      if (d.status !== "anulada") continue;
      const cleanNote = unpackDocNote(d.note).note;
      out.push({
        id: `sale-${d.id}`,
        at: d.created_at,
        kind: "anulacion",
        label: "Factura anulada",
        ref: d.number,
        actor: d.created_by ? (userById.get(d.created_by) ?? "Usuario") : "Sistema",
        detail: `${d.client_name}${cleanNote ? ` · ${cleanNote}` : ""}`,
        amountLabel: fmtUsd(d.total_usd),
      });
    }

    for (const pu of purchases) {
      if (pu.status !== "anulada") continue;
      out.push({
        id: `pur-${pu.id}`,
        at: pu.created_at,
        kind: "anulacion",
        label: "Compra anulada",
        ref: pu.number,
        actor: pu.created_by ? (userById.get(pu.created_by) ?? "Usuario") : "Sistema",
        detail: pu.supplier_name,
        amountLabel: fmtUsd(pu.total_usd),
      });
    }

    for (const m of movements) {
      if (m.kind !== "ajuste" && m.kind !== "merma" && m.kind !== "anulacion") continue;
      const prod = prodById.get(m.product_id);
      const qtyNum = Number(m.qty);
      out.push({
        id: `mov-${m.id}`,
        at: m.created_at,
        kind: m.kind,
        label:
          m.kind === "merma"
            ? "Merma registrada"
            : m.kind === "ajuste"
              ? "Ajuste de stock"
              : "Reverso por anulación",
        ref: m.ref || prod?.code || "—",
        actor: m.created_by ? (userById.get(m.created_by) ?? "Usuario") : "—",
        detail: `${prod?.name ?? "Producto"} · ${m.reason || "Sin motivo"}`,
        amountLabel: `${qtyNum >= 0 ? "+" : ""}${fmtQty(qtyNum)} ${prod?.unit ?? ""}`,
      });
    }

    return out.sort((a, b) => (b.at || "").localeCompare(a.at || ""));
  }, [docs, purchases, movements, products, profiles]);

  const filtered = useMemo(
    () => (filter === "all" ? rows : rows.filter((r) => r.kind === filter)),
    [rows, filter],
  );

  return (
    <Panel
      title="Registro de acciones sensibles"
      description="Historial de facturas y compras anuladas, ajustes manuales de inventario y mermas registradas."
      actions={
        <Segmented<AuditFilter>
          value={filter}
          onChange={(next) => {
            setFilter(next);
            setVisibleLimit(25);
          }}
          options={[
            { value: "all", label: `Todos (${rows.length})` },
            { value: "anulacion", label: "Anulaciones" },
            { value: "ajuste", label: "Ajustes" },
            { value: "merma", label: "Mermas" },
          ]}
        />
      }
    >
      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed py-10 text-center">
          <ShieldAlert className="mb-2 h-6 w-6 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">Sin eventos en esta categoría</p>
          <p className="mt-1 max-w-sm text-xs text-muted-foreground">
            Cuando se anulen facturas o compras, o se apliquen ajustes y mermas, quedarán listados
            aquí automáticamente.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 whitespace-nowrap">Fecha</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Acción</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Ref.</th>
                <th className="px-4 py-2.5">Detalle / Motivo</th>
                <th className="px-4 py-2.5 whitespace-nowrap">Usuario</th>
                <th className="px-4 py-2.5 text-right whitespace-nowrap">Impacto</th>
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, visibleLimit).map((r) => (
                <tr key={r.id} className="border-t transition-colors hover:bg-muted/35">
                  <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground tabular">
                    {fmtDateTime(r.at)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5">
                    <Badge
                      variant={
                        r.kind === "merma" ? "danger" : r.kind === "anulacion" ? "warning" : "info"
                      }
                    >
                      {r.label}
                    </Badge>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-xs font-semibold text-foreground">
                    {r.ref}
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">{r.detail}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-xs text-foreground">
                    {r.actor}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular">
                    {r.amountLabel ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length > visibleLimit && (
            <div className="flex justify-center border-t bg-muted/15 px-4 py-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setVisibleLimit((n) => n + 25)}
              >
                Ver más ({filtered.length - visibleLimit} restantes)
              </Button>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
