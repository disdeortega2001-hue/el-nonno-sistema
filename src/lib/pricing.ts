import { round2 } from "./format";
import type { ProductMeta } from "./meta";

export type PriceKind = "detal" | "mayor";

export interface Presentation {
  name: string;
  qty: number;
  price_detal: number;
  price_mayor: number;
}

export interface ProductLike {
  id: string;
  code: string;
  name: string;
  unit: string;
  price_detal: number;
  price_mayor: number;
  stock: number;
  presentations: Presentation[];
  meta?: ProductMeta | undefined;
}

/** One line of a sale document, stored in sales_docs.items. */
export interface DocItem {
  product_id: string;
  code: string;
  name: string;
  unit: string;
  /** Presentation name (e.g. "Caja") or null when sold by the base unit. */
  presentation: string | null;
  /** Base units per presentation (1 when sold by unit). */
  pres_qty: number;
  /** How many units / presentations the customer takes. */
  count: number;
  /** Total base units = count * pres_qty (what leaves the shelf). */
  qty: number;
  /** Price per selected unit or presentation. */
  price: number;
  line_total: number;
}

export function unitPrice(
  p: Pick<ProductLike, "price_detal" | "price_mayor">,
  kind: PriceKind,
): number {
  return Number(kind === "mayor" ? p.price_mayor : p.price_detal);
}

export function presentationPrice(pr: Presentation, kind: PriceKind): number {
  return Number(kind === "mayor" ? pr.price_mayor : pr.price_detal);
}

export function buildLine(
  product: ProductLike,
  kind: PriceKind,
  count: number,
  presentation: Presentation | null = null,
): DocItem {
  const pres_qty = presentation ? Number(presentation.qty) : 1;
  const price = presentation ? presentationPrice(presentation, kind) : unitPrice(product, kind);
  return {
    product_id: product.id,
    code: product.code,
    name: product.name,
    unit: product.unit,
    presentation: presentation ? presentation.name : null,
    pres_qty,
    count,
    qty: round3(count * pres_qty),
    price,
    line_total: round2(count * price),
  };
}

/** Re-price existing lines when the price list (detal/mayor) changes. */
export function repriceLines(
  lines: DocItem[],
  products: ProductLike[],
  kind: PriceKind,
): DocItem[] {
  return lines.map((l) => {
    const p = products.find((x) => x.id === l.product_id);
    if (!p) return l;
    const pres = l.presentation
      ? (p.presentations.find((x) => x.name === l.presentation) ?? null)
      : null;
    return buildLine(p, kind, l.count, pres);
  });
}

export function linesTotal(lines: DocItem[]): number {
  return round2(lines.reduce((s, l) => s + l.line_total, 0));
}

/** Merge a new line into the cart: same product + presentation adds up. */
export function addToCart(
  lines: DocItem[],
  line: DocItem,
  product: ProductLike,
  kind: PriceKind,
): DocItem[] {
  const idx = lines.findIndex(
    (l) => l.product_id === line.product_id && l.presentation === line.presentation,
  );
  if (idx === -1) return [...lines, line];
  const existing = lines[idx]!;
  const pres = line.presentation
    ? (product.presentations.find((x) => x.name === line.presentation) ?? null)
    : null;
  const merged = buildLine(product, kind, existing.count + line.count, pres);
  return lines.map((l, i) => (i === idx ? merged : l));
}

export function round3(n: number) {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

/** Base units a cart already takes from a product (all presentations). */
export function qtyInCart(lines: DocItem[], productId: string): number {
  return round3(lines.filter((l) => l.product_id === productId).reduce((s, l) => s + l.qty, 0));
}

export function isComboProduct(p: Pick<ProductLike, "meta">): boolean {
  return Boolean(p.meta?.combo && p.meta.combo.length > 0);
}

/** Total shelf units required from each component/regular product for a set of lines. */
export function componentDemandMap(lines: DocItem[], products: ProductLike[]): Map<string, number> {
  const byId = new Map(products.map((p) => [p.id, p]));
  const demand = new Map<string, number>();
  for (const l of lines) {
    const prod = byId.get(l.product_id);
    const combo = prod?.meta?.combo;
    if (combo && combo.length > 0) {
      for (const comp of combo) {
        const needed = round3(Number(l.qty) * Number(comp.qty));
        demand.set(comp.product_id, round3((demand.get(comp.product_id) ?? 0) + needed));
      }
    } else {
      demand.set(l.product_id, round3((demand.get(l.product_id) ?? 0) + Number(l.qty)));
    }
  }
  return demand;
}

/** Available packs of a combo product given current product stocks, reserved map, and extra cart demand. */
export function comboStockAvailable(
  product: ProductLike,
  products: ProductLike[],
  reserved: Map<string, number>,
  cartDemand: Map<string, number> = new Map(),
): number {
  const combo = product.meta?.combo;
  if (!combo || combo.length === 0) {
    return round3(
      Number(product.stock) - (reserved.get(product.id) ?? 0) - (cartDemand.get(product.id) ?? 0),
    );
  }
  const byId = new Map(products.map((p) => [p.id, p]));
  let minPacks = Infinity;
  for (const c of combo) {
    const comp = byId.get(c.product_id);
    if (!comp || !(c.qty > 0)) return 0;
    const availComp = round3(
      Number(comp.stock) - (reserved.get(comp.id) ?? 0) - (cartDemand.get(comp.id) ?? 0),
    );
    const packs = Math.floor((availComp + 0.0005) / Number(c.qty));
    if (packs < minPacks) minPacks = packs;
  }
  return Number.isFinite(minPacks) ? Math.max(0, minPacks) : 0;
}

/** "3 cajas + 10 und" style breakdown using the largest presentation. */
export function stockBreakdown(stock: number, unit: string, presentations: Presentation[]): string {
  const base = `${formatQty(stock)} ${unit}`;
  const big = [...presentations].sort((a, b) => b.qty - a.qty)[0];
  if (!big || big.qty <= 1 || stock < big.qty) return base;
  const packs = Math.floor(stock / big.qty);
  const rest = round3(stock - packs * big.qty);
  const name = packs === 1 ? big.name.toLowerCase() : pluralEs(big.name.toLowerCase());
  return rest > 0 ? `${packs} ${name} + ${formatQty(rest)} ${unit}` : `${packs} ${name}`;
}

function pluralEs(w: string) {
  if (/[aeiou]$/.test(w)) return w + "s";
  return w + "es";
}

function formatQty(n: number) {
  return new Intl.NumberFormat("de-DE", { maximumFractionDigits: 3 }).format(n);
}

export interface DocLike {
  id: string;
  kind: string;
  status: string;
  client_id: string | null;
  items: DocItem[];
  total_usd: number;
  paid_usd: number;
}

/** Units held by open orders (pedidos por facturar), per product id (expanding combos if products passed). */
export function reservedByProduct(
  docs: DocLike[],
  products: ProductLike[] = [],
): Map<string, number> {
  const byId = new Map(products.map((p) => [p.id, p]));
  const m = new Map<string, number>();
  for (const d of docs) {
    if (d.kind !== "pedido" || d.status !== "por_facturar") continue;
    for (const it of d.items) {
      const prod = byId.get(it.product_id);
      const combo = prod?.meta?.combo;
      if (combo && combo.length > 0) {
        for (const c of combo) {
          m.set(c.product_id, round3((m.get(c.product_id) ?? 0) + Number(it.qty) * Number(c.qty)));
        }
      } else {
        m.set(it.product_id, round3((m.get(it.product_id) ?? 0) + Number(it.qty)));
      }
    }
  }
  return m;
}

export function balance(d: Pick<DocLike, "total_usd" | "paid_usd">): number {
  return round2(Number(d.total_usd) - Number(d.paid_usd));
}

/** What a client still owes across pending invoices. */
export function clientDebt(docs: DocLike[], clientId: string): number {
  return round2(
    docs
      .filter((d) => d.kind === "factura" && d.status === "pendiente" && d.client_id === clientId)
      .reduce((s, d) => s + balance(d), 0),
  );
}

/** Remaining credit; a limit of 0 means no credit allowed. */
export function creditAvailable(limit: number, debt: number): number {
  return round2(Math.max(0, Number(limit) - debt));
}

export type PaymentMethod = "divisas" | "bolivares" | "pago_movil" | "transferencia" | "punto";

export const PAYMENT_METHODS: { key: PaymentMethod; label: string; currency: "usd" | "bs" }[] = [
  { key: "divisas", label: "Divisas", currency: "usd" },
  { key: "bolivares", label: "Bolívares", currency: "bs" },
  { key: "pago_movil", label: "Pago móvil", currency: "bs" },
  { key: "transferencia", label: "Transferencia", currency: "bs" },
  { key: "punto", label: "Punto de venta", currency: "bs" },
];

export const methodLabel = (k: string) => PAYMENT_METHODS.find((m) => m.key === k)?.label ?? k;

export interface SaleModifiers {
  discountPct?: number | undefined;
  discountUsd?: number | undefined;
  applyIva?: boolean | undefined;
  applyIgtf?: boolean | undefined;
  /** Base amount in USD paid in foreign currency cash (divisas) when calculating IGTF 3%. */
  divisasBaseUsd?: number | undefined;
}

export interface SaleTotalsBreakdown {
  subtotal: number;
  discountUsd: number;
  taxableBase: number;
  ivaUsd: number;
  igtfUsd: number;
  total: number;
}

export function computeSaleTotals(subtotal: number, mod: SaleModifiers = {}): SaleTotalsBreakdown {
  const sub = round2(Math.max(0, subtotal));
  const rawDisc =
    mod.discountPct && mod.discountPct > 0
      ? round2((sub * Math.min(99, mod.discountPct)) / 100)
      : round2(Math.max(0, mod.discountUsd ?? 0));
  const discountUsd = Math.min(sub, rawDisc);
  // Descuento, IVA (16%), and IGTF (3%) are strictly mutually exclusive.
  if (discountUsd > 0) {
    const taxableBase = round2(Math.max(0, sub - discountUsd));
    return { subtotal: sub, discountUsd, taxableBase, ivaUsd: 0, igtfUsd: 0, total: taxableBase };
  }
  if (mod.applyIva) {
    const ivaUsd = round2(sub * 0.16);
    return {
      subtotal: sub,
      discountUsd: 0,
      taxableBase: sub,
      ivaUsd,
      igtfUsd: 0,
      total: round2(sub + ivaUsd),
    };
  }
  if (mod.applyIgtf) {
    const igtfBase =
      mod.divisasBaseUsd !== undefined ? Math.min(sub, Math.max(0, mod.divisasBaseUsd)) : sub;
    const igtfUsd = round2(igtfBase * 0.03);
    return {
      subtotal: sub,
      discountUsd: 0,
      taxableBase: sub,
      ivaUsd: 0,
      igtfUsd,
      total: round2(sub + igtfUsd),
    };
  }
  return { subtotal: sub, discountUsd: 0, taxableBase: sub, ivaUsd: 0, igtfUsd: 0, total: sub };
}

export type ActiveSaleModifier = "none" | "discount" | "iva" | "igtf";

/**
 * Resolves the effective sale breakdown for a given payment tender:
 * - Descuento, IVA (16%), and IGTF (3%) cannot be active together.
 * - If Descuento is active, neither IVA nor IGTF is applied regardless of payment method.
 * - Otherwise, when autoTaxByMethod is enabled and a payment method has an amount:
 *   - Divisas ($) automatically applies IGTF (3% on divisas base, no IVA).
 *   - Bs methods (bolivares, pago_movil, transferencia, punto) without Divisas automatically apply IVA (16%).
 */
export function computeTotalsForPayment(
  subtotal: number,
  cartMod: Pick<SaleModifiers, "discountPct" | "discountUsd" | "applyIva" | "applyIgtf">,
  tender: Partial<Record<PaymentMethod, number>>,
  autoTaxByMethod = false,
): { breakdown: SaleTotalsBreakdown; activeModifier: ActiveSaleModifier } {
  const discCheck = computeSaleTotals(subtotal, {
    discountPct: cartMod.discountPct,
    discountUsd: cartMod.discountUsd,
  });
  if (discCheck.discountUsd > 0) {
    return { breakdown: discCheck, activeModifier: "discount" };
  }

  const div = Math.max(0, Number(tender.divisas ?? 0));
  const hasBs =
    Math.max(0, Number(tender.bolivares ?? 0)) > 0 ||
    Math.max(0, Number(tender.pago_movil ?? 0)) > 0 ||
    Math.max(0, Number(tender.transferencia ?? 0)) > 0 ||
    Math.max(0, Number(tender.punto ?? 0)) > 0;

  if (autoTaxByMethod) {
    if (div > 0) {
      return {
        breakdown: computeSaleTotals(subtotal, {
          applyIgtf: true,
          divisasBaseUsd: Math.min(subtotal, div),
        }),
        activeModifier: "igtf",
      };
    }
    if (hasBs) {
      return {
        breakdown: computeSaleTotals(subtotal, { applyIva: true }),
        activeModifier: "iva",
      };
    }
  }

  if (cartMod.applyIva) {
    return { breakdown: computeSaleTotals(subtotal, { applyIva: true }), activeModifier: "iva" };
  }
  if (cartMod.applyIgtf) {
    return {
      breakdown: computeSaleTotals(subtotal, {
        applyIgtf: true,
        divisasBaseUsd: div > 0 ? Math.min(subtotal, div) : subtotal,
      }),
      activeModifier: "igtf",
    };
  }
  return { breakdown: computeSaleTotals(subtotal, {}), activeModifier: "none" };
}

/** Computes the exact full payment amount for a single selected payment method in its currency ($ or Bs). */
export function computeFullMethodTarget(
  subtotal: number,
  cartMod: Pick<SaleModifiers, "discountPct" | "discountUsd" | "applyIva" | "applyIgtf">,
  method: PaymentMethod,
  rate: number,
  autoTaxByMethod = false,
): { totalUsd: number; inputAmount: number; activeModifier: ActiveSaleModifier } {
  const dummyTender: Partial<Record<PaymentMethod, number>> =
    method === "divisas" ? { divisas: Math.max(1, subtotal * 1.1) } : { [method]: 1 };
  const { breakdown, activeModifier } = computeTotalsForPayment(
    subtotal,
    cartMod,
    dummyTender,
    autoTaxByMethod,
  );
  const inputAmount =
    method === "divisas" ? breakdown.total : round2(breakdown.total * (Number(rate) || 0));
  return { totalUsd: breakdown.total, inputAmount, activeModifier };
}

/**
 * Generates the next deterministic sequential product code (e.g., PROD-0001, PROD-0002).
 * Scans existing codes matching `<prefix>-<digits>` case-insensitively and skips any collision.
 */
export function nextSequentialProductCode(
  existingCodes: readonly string[],
  prefix = "PROD",
): string {
  const cleanPrefix = prefix.trim().toUpperCase() || "PROD";
  const escaped = cleanPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^${escaped}-(\\d+)$`, "i");
  const used = new Set<string>();
  let maxNum = 0;

  for (const raw of existingCodes) {
    const code = String(raw ?? "")
      .trim()
      .toUpperCase();
    if (!code) continue;
    used.add(code);
    const match = pattern.exec(code);
    if (match?.[1]) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }

  let candidateNum = maxNum + 1;
  while (true) {
    const candidate = `${cleanPrefix}-${String(candidateNum).padStart(4, "0")}`;
    if (!used.has(candidate)) return candidate;
    candidateNum += 1;
  }
}

/** Returns the saved rate on a sales document when valid, otherwise falls back to current rate. */
export function resolveDocRate(docRate: number | null | undefined, fallbackRate: number): number {
  const saved = Number(docRate ?? 0);
  if (Number.isFinite(saved) && saved > 0) return saved;
  const fallback = Number(fallbackRate ?? 0);
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 1;
}

/**
 * Adjusts line_total values proportionally so their sum equals `finalTotal` exactly.
 * Keeps `count`, `qty`, and `price` intact so inventory deduction is unaffected.
 */
export function applyTotalsToLines(lines: DocItem[], finalTotal: number): DocItem[] {
  if (lines.length === 0) return [];
  const sub = linesTotal(lines);
  if (Math.abs(sub - finalTotal) < 0.005 || sub <= 0) return lines;
  const factor = finalTotal / sub;
  const scaled = lines.map((l) => ({ ...l, line_total: round2(l.line_total * factor) }));
  const diff = round2(finalTotal - linesTotal(scaled));
  if (Math.abs(diff) > 0) {
    const lastIdx = scaled.length - 1;
    scaled[lastIdx] = {
      ...scaled[lastIdx]!,
      line_total: round2(Math.max(0, scaled[lastIdx]!.line_total + diff)),
    };
  }
  return scaled;
}
