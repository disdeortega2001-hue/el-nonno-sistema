/**
 * Costo de productos separado del documento público.
 *
 * En Firebase el costo vive en `product_costs/{productId}`, una colección que solo
 * pueden leer administradores y empleados. El documento `products/{id}` ya no lleva
 * el campo `cost`: los vendedores pueden leer productos (para vender) sin ver costos.
 *
 * Estas funciones no dependen de Firebase para poder probarse de forma aislada.
 */

export const PRODUCT_COSTS_COLLECTION = "product_costs";

/** Clave del campo heredado (antes el costo estaba dentro de products). */
export const LEGACY_COST_FIELD = "cost";

/** Une los costos de la colección privada a la lista de productos. Sin costo = 0. */
export function applyProductCosts<T extends { id: string; cost: number }>(
  products: T[],
  costs: Map<string, number>,
): T[] {
  return products.map((p) => ({ ...p, cost: costs.get(p.id) ?? 0 }));
}

/** Lee el costo heredado de un documento de producto, si todavía lo tiene. */
export function legacyCostOf(raw: Record<string, unknown>): number | null {
  if (!(LEGACY_COST_FIELD in raw)) return null;
  const n = Number(raw[LEGACY_COST_FIELD]);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

/**
 * Arma el mapa productId -> costo a partir de los documentos de product_costs.
 * Ignora filas sin id numérico válido.
 */
export function costMapFromDocs(
  docs: { id: string; data: () => Record<string, unknown> }[],
): Map<string, number> {
  const map = new Map<string, number>();
  for (const d of docs) {
    const n = Number(d.data()["cost"] ?? 0);
    map.set(d.id, Number.isFinite(n) ? Math.max(0, n) : 0);
  }
  return map;
}
