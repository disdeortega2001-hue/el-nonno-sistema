import { useMemo } from "react";
import { toast } from "sonner";
import { EMPTY_CART, useCartStore } from "@/lib/cart-store";
import type { Client, Product, SalesDoc } from "@/lib/db";
import { fmtQty, round2 } from "@/lib/format";
import { packDocNote, unpackDocNote } from "@/lib/meta";
import {
  addToCart,
  applyTotalsToLines,
  buildLine,
  clientDebt,
  comboStockAvailable,
  componentDemandMap,
  computeSaleTotals,
  creditAvailable,
  isComboProduct,
  linesTotal,
  qtyInCart,
  repriceLines,
  reservedByProduct,
  round3,
  type DocItem,
  type PriceKind,
  type Presentation,
  type SaleTotalsBreakdown,
} from "@/lib/pricing";

/** Ticket logic shared by Mostrador and the new-document wizard, with stock checks. */
export function useSaleCart(
  key: string,
  data: { products: Product[]; clients: Client[]; docs: SalesDoc[] },
  enforceStock = true,
) {
  const cart = useCartStore((s) => s.carts[key]) ?? EMPTY_CART;
  const patch = useCartStore((s) => s.patch);
  const resetStore = useCartStore((s) => s.reset);
  const { products, clients, docs } = data;
  const reserved = useMemo(() => reservedByProduct(docs, products), [docs, products]);
  const cartDemand = useMemo(
    () => componentDemandMap(cart.lines, products),
    [cart.lines, products],
  );

  /** Units on the shelf not held by open pedidos. */
  const free = (p: Product) => round3(Number(p.stock) - (reserved.get(p.id) ?? 0));
  const available = (p: Product) => comboStockAvailable(p, products, reserved, cartDemand);
  const client = clients.find((c) => c.id === cart.clientId) ?? null;

  const subtotal = linesTotal(cart.lines);
  const effectiveDiscountPct = cart.discountEnabled ? cart.discountPct : 0;
  const effectiveDiscountUsd = cart.discountEnabled ? cart.discountUsd : 0;

  const totals = useMemo(
    () =>
      computeSaleTotals(subtotal, {
        discountPct: effectiveDiscountPct,
        discountUsd: effectiveDiscountUsd,
        applyIva: !cart.discountEnabled && cart.applyIva,
        applyIgtf: !cart.discountEnabled && !cart.applyIva && cart.applyIgtf,
      }),
    [
      subtotal,
      cart.discountEnabled,
      effectiveDiscountPct,
      effectiveDiscountUsd,
      cart.applyIva,
      cart.applyIgtf,
    ],
  );
  const total = totals.total;
  const debt = client ? clientDebt(docs, client.id) : 0;
  const creditLeft = client ? creditAvailable(Number(client.credit_limit), debt) : 0;

  function add(p: Product, pres: Presentation | null, qty = 1) {
    const safeQty = round3(qty);
    if (safeQty <= 0) return;
    const line = buildLine(p, cart.kind, safeQty, pres);
    if (enforceStock && line.qty > available(p) + 0.0005) {
      const unitLabel = isComboProduct(p) ? "combos" : p.unit;
      toast.error(
        `No hay suficiente ${p.name}. Quedan ${fmtQty(Math.max(0, available(p)))} ${unitLabel}.`,
      );
      return;
    }
    patch(key, { lines: addToCart(cart.lines, line, p, cart.kind) });
  }

  const inCartQty = (p: Product) => qtyInCart(cart.lines, p.id);

  function setCount(i: number, count: number) {
    const l = cart.lines[i];
    if (!l) return;
    const p = products.find((x) => x.id === l.product_id);
    if (!p) return;
    const pres = l.presentation
      ? (p.presentations.find((x) => x.name === l.presentation) ?? null)
      : null;
    const next = buildLine(p, cart.kind, count, pres);
    if (enforceStock) {
      const nextLines = cart.lines.map((x, j) => (j === i ? next : x));
      const nextDemand = componentDemandMap(nextLines, products);
      for (const [prodId, neededQty] of nextDemand.entries()) {
        const comp = products.find((x) => x.id === prodId);
        const max = comp ? free(comp) : 0;
        if (neededQty > max + 0.0005) {
          toast.error(
            `Solo quedan ${fmtQty(Math.max(0, max))} ${comp?.unit ?? "und"} de ${comp?.name ?? "producto"}.`,
          );
          return;
        }
      }
    }
    patch(key, { lines: cart.lines.map((x, j) => (j === i ? next : x)) });
  }

  function remove(i: number) {
    patch(key, { lines: cart.lines.filter((_, j) => j !== i) });
  }

  function setKind(kind: PriceKind) {
    patch(key, { kind, lines: repriceLines(cart.lines, products, kind) });
  }

  function setClient(id: string | null) {
    const c = clients.find((x) => x.id === id);
    const kind: PriceKind = c?.kind === "mayor" ? "mayor" : "detal";
    patch(key, { clientId: id, kind, lines: repriceLines(cart.lines, products, kind) });
  }

  function buildPayload(overrideTotals?: SaleTotalsBreakdown): {
    items: DocItem[];
    note: string;
    total: number;
  } {
    const effective = overrideTotals ?? totals;
    const hasModifiers = effective.discountUsd > 0 || effective.ivaUsd > 0 || effective.igtfUsd > 0;
    const items = hasModifiers ? applyTotalsToLines(cart.lines, effective.total) : cart.lines;
    const packedNote = hasModifiers
      ? packDocNote(cart.note, {
          subtotal: effective.subtotal,
          ...(effective.discountUsd > 0 && cart.discountPct > 0
            ? { discountPct: cart.discountPct }
            : {}),
          ...(effective.discountUsd > 0 ? { discountUsd: effective.discountUsd } : {}),
          ...(effective.ivaUsd > 0 ? { ivaPct: 16, ivaUsd: effective.ivaUsd } : {}),
          ...(effective.igtfUsd > 0 ? { igtfPct: 3, igtfUsd: effective.igtfUsd } : {}),
        })
      : cart.note.trim();
    return { items, note: packedNote, total: effective.total };
  }

  function loadFromDoc(doc: SalesDoc) {
    const unpacked = unpackDocNote(doc.note);
    const restoredLines = doc.items.map((it) => ({
      ...it,
      line_total: round2(Number(it.count) * Number(it.price)),
    }));
    const hasDisc = Boolean(
      (unpacked.meta.discountPct && unpacked.meta.discountPct > 0) ||
      (unpacked.meta.discountUsd && unpacked.meta.discountUsd > 0),
    );
    const hasIva = !hasDisc && Boolean(unpacked.meta.ivaUsd && unpacked.meta.ivaUsd > 0);
    const hasIgtf =
      !hasDisc && !hasIva && Boolean(unpacked.meta.igtfUsd && unpacked.meta.igtfUsd > 0);
    patch(key, {
      clientId: doc.client_id,
      kind: doc.price_kind === "mayor" ? "mayor" : "detal",
      lines: restoredLines,
      note: unpacked.note,
      discountEnabled: hasDisc,
      discountPct: hasDisc ? (unpacked.meta.discountPct ?? 0) : 0,
      discountUsd: hasDisc && !unpacked.meta.discountPct ? (unpacked.meta.discountUsd ?? 0) : 0,
      applyIva: hasIva,
      applyIgtf: hasIgtf,
    });
  }

  return {
    ...cart,
    client,
    subtotal,
    totals,
    total,
    debt,
    creditLeft,
    available,
    inCartQty,
    add,
    setCount,
    remove,
    setKind,
    setClient,
    setNote: (note: string) => patch(key, { note }),
    setDiscountEnabled: (enabled: boolean) =>
      patch(
        key,
        enabled
          ? { discountEnabled: true, applyIva: false, applyIgtf: false }
          : { discountEnabled: false, discountPct: 0, discountUsd: 0 },
      ),
    setDiscountPct: (discountPct: number) =>
      patch(key, {
        discountEnabled: true,
        discountPct: Math.max(0, Math.min(99, discountPct)),
        discountUsd: 0,
        applyIva: false,
        applyIgtf: false,
      }),
    setDiscountUsd: (discountUsd: number) =>
      patch(key, {
        discountEnabled: true,
        discountUsd: Math.max(0, discountUsd),
        discountPct: 0,
        applyIva: false,
        applyIgtf: false,
      }),
    setApplyIva: (applyIva: boolean) =>
      patch(
        key,
        applyIva
          ? {
              applyIva: true,
              applyIgtf: false,
              discountEnabled: false,
              discountPct: 0,
              discountUsd: 0,
            }
          : { applyIva: false },
      ),
    setApplyIgtf: (applyIgtf: boolean) =>
      patch(
        key,
        applyIgtf
          ? {
              applyIgtf: true,
              applyIva: false,
              discountEnabled: false,
              discountPct: 0,
              discountUsd: 0,
            }
          : { applyIgtf: false },
      ),
    buildPayload,
    loadFromDoc,
    clear: () =>
      patch(key, {
        lines: [],
        discountEnabled: false,
        discountPct: 0,
        discountUsd: 0,
        applyIva: false,
        applyIgtf: false,
      }),
    reset: () => resetStore(key),
  };
}
