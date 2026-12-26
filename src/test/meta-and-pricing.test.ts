import { describe, expect, it } from "vitest";
import { parseCsvMatrix, parseProductsCsv } from "@/lib/csv-import";
import {
  packClient,
  packClosingNote,
  packDocNote,
  packProductPresentations,
  packPurchaseNote,
  packSupplier,
  unpackClient,
  unpackClosingNote,
  unpackDocNote,
  unpackProductPresentations,
  unpackPurchaseNote,
  unpackSupplier,
} from "@/lib/meta";
import { distributePayments } from "@/lib/payments";
import {
  applyTotalsToLines,
  comboStockAvailable,
  componentDemandMap,
  computeFullMethodTarget,
  computeSaleTotals,
  computeTotalsForPayment,
  linesTotal,
  nextSequentialProductCode,
  PAYMENT_METHODS,
  reservedByProduct,
  resolveDocRate,
  stockBreakdown,
  type DocItem,
  type DocLike,
  type ProductLike,
} from "@/lib/pricing";

describe("Optional metadata packing/unpacking", () => {
  it("keeps product presentations clean while preserving optional metadata", () => {
    const packed = packProductPresentations(
      [{ name: "Caja", qty: 12, price_detal: 24, price_mayor: 20 }],
      { brand: "Plumrose", barcode: "759001", location: "Cava 1", notes: "Refrigerado" },
    );
    const { presentations, meta } = unpackProductPresentations(packed);
    expect(presentations).toEqual([{ name: "Caja", qty: 12, price_detal: 24, price_mayor: 20 }]);
    expect(meta).toEqual({
      brand: "Plumrose",
      barcode: "759001",
      location: "Cava 1",
      notes: "Refrigerado",
    });
    expect(stockBreakdown(26, "und", presentations)).toBe("2 cajas + 2 und");

    const withPhoto = packProductPresentations([], { image: "data:image/jpeg;base64,abc123" });
    const unpackedPhoto = unpackProductPresentations(withPhoto);
    expect(unpackedPhoto.presentations).toEqual([]);
    expect(unpackedPhoto.meta.image).toBe("data:image/jpeg;base64,abc123");

    const withCombo = packProductPresentations([], {
      combo: [
        { product_id: "p1", code: "HAR-1", name: "Harina", unit: "und", qty: 2 },
        { product_id: "p2", code: "ACE-1", name: "Aceite", unit: "und", qty: 1 },
      ],
    });
    const unpackedCombo = unpackProductPresentations(withCombo);
    expect(unpackedCombo.meta.combo).toEqual([
      { product_id: "p1", code: "HAR-1", name: "Harina", unit: "und", qty: 2 },
      { product_id: "p2", code: "ACE-1", name: "Aceite", unit: "und", qty: 1 },
    ]);

    const withExpiry = packProductPresentations([], { expiryDate: "2027-03-15" });
    const unpackedExpiry = unpackProductPresentations(withExpiry);
    expect(unpackedExpiry.presentations).toEqual([]);
    expect(unpackedExpiry.meta.expiryDate).toBe("2027-03-15");
  });

  it("packs and unpacks client and supplier optional details without losing address", () => {
    const cRaw = packClient("Av. Bolívar 45", {
      contact: "María",
      email: "m@test.com",
      zone: "Centro",
    });
    const cOut = unpackClient(cRaw);
    expect(cOut.address).toBe("Av. Bolívar 45");
    expect(cOut.meta).toEqual({ contact: "María", email: "m@test.com", zone: "Centro" });

    const sRaw = packSupplier("", { contact: "José", terms: "15 días", notes: "Lácteos" });
    const sOut = unpackSupplier(sRaw);
    expect(sOut.address).toBe("");
    expect(sOut.meta).toEqual({ contact: "José", terms: "15 días", notes: "Lácteos" });
  });

  it("packs and unpacks cash closing expenses & multi-shift snapshots cleanly", () => {
    const packed = packClosingNote("Día movido", {
      expenses: [
        {
          id: "exp-1",
          time: "10:15",
          concept: "Hielo",
          category: "gasto",
          currency: "usd",
          amount_usd: 5,
          amount_bs: 0,
          by: "Ana",
        },
      ],
      shifts: [
        {
          id: "sh-1",
          label: "Turno Mañana",
          closed_at: "2026-11-25T13:00:00Z",
          closed_by_name: "Ana",
          opening_usd: 50,
          opening_bs: 1000,
          counted_usd: 150,
          counted_bs: 2500,
          expected_usd: 150,
          expected_bs: 2500,
          pos_batch: "001",
          pos_amount_bs: 500,
          note: "Sin novedad",
        },
      ],
    });
    const out = unpackClosingNote(packed);
    expect(out.note).toBe("Día movido");
    expect(out.meta.expenses).toHaveLength(1);
    expect(out.meta.expenses[0]?.concept).toBe("Hielo");
    expect(out.meta.shifts).toHaveLength(1);
    expect(out.meta.shifts[0]?.label).toBe("Turno Mañana");
  });

  it("packs and unpacks document modifiers, partial returns, and delivery metadata without losing user note", () => {
    const packed = packDocNote("Entregar antes de las 4pm", {
      subtotal: 100,
      discountPct: 10,
      discountUsd: 10,
      ivaPct: 16,
      ivaUsd: 14.4,
      delivery: {
        receiver: "Carlos Pérez",
        phone: "0414-0001122",
        address: "Calle 5, Centro",
        driver: "Motorizado Luis",
      },
      returns: [
        {
          at: "2026-11-25T15:00:00Z",
          reason: "Empaque dañado",
          amount_usd: 12,
          items: [{ name: "Queso", count: 1, amount_usd: 12 }],
        },
      ],
    });
    const out = unpackDocNote(packed);
    expect(out.note).toBe("Entregar antes de las 4pm");
    expect(out.meta.discountPct).toBe(10);
    expect(out.meta.ivaUsd).toBe(14.4);
    expect(out.meta.delivery).toEqual({
      receiver: "Carlos Pérez",
      phone: "0414-0001122",
      address: "Calle 5, Centro",
      driver: "Motorizado Luis",
    });
    expect(out.meta.returns?.[0]?.reason).toBe("Empaque dañado");
  });

  it("packs and unpacks purchase due date and supplier payments without losing note", () => {
    const packed = packPurchaseNote("Mercancía fría", {
      dueDate: "2026-12-15",
      payments: [
        {
          at: "2026-11-30T10:00:00Z",
          amount_usd: 45.5,
          method: "divisas",
          reference: "TRF-201",
          by: "Angela",
        },
      ],
    });
    const out = unpackPurchaseNote(packed);
    expect(out.note).toBe("Mercancía fría");
    expect(out.meta.dueDate).toBe("2026-12-15");
    expect(out.meta.payments).toHaveLength(1);
    expect(out.meta.payments?.[0]?.amount_usd).toBe(45.5);
    expect(out.meta.payments?.[0]?.reference).toBe("TRF-201");
  });
});

describe("Sale modifiers, proportional line scaling, and payment distribution", () => {
  it("enforces mutual exclusion between discount, IVA 16%, and IGTF 3% and scales line totals", () => {
    // Discount cannot stack with IVA or IGTF
    const withDiscount = computeSaleTotals(100, {
      discountPct: 10,
      applyIva: true,
      applyIgtf: true,
    });
    expect(withDiscount.discountUsd).toBe(10);
    expect(withDiscount.ivaUsd).toBe(0);
    expect(withDiscount.igtfUsd).toBe(0);
    expect(withDiscount.total).toBe(90);

    // IVA 16% alone cannot stack with IGTF
    const withIva = computeSaleTotals(100, {
      applyIva: true,
      applyIgtf: true,
    });
    expect(withIva.discountUsd).toBe(0);
    expect(withIva.ivaUsd).toBe(16);
    expect(withIva.igtfUsd).toBe(0);
    expect(withIva.total).toBe(116);

    // IGTF 3% alone
    const withIgtf = computeSaleTotals(100, {
      applyIgtf: true,
      divisasBaseUsd: 100,
    });
    expect(withIgtf.discountUsd).toBe(0);
    expect(withIgtf.ivaUsd).toBe(0);
    expect(withIgtf.igtfUsd).toBe(3);
    expect(withIgtf.total).toBe(103);

    // Auto-tax by payment method: Bs -> IVA 16%, Divisas -> IGTF 3%, Discount active -> neither
    const bsPay = computeTotalsForPayment(100, {}, { pago_movil: 11600 }, true);
    expect(bsPay.activeModifier).toBe("iva");
    expect(bsPay.breakdown.ivaUsd).toBe(16);
    expect(bsPay.breakdown.igtfUsd).toBe(0);
    expect(bsPay.breakdown.total).toBe(116);

    const usdPay = computeTotalsForPayment(100, { applyIva: true }, { divisas: 103 }, true);
    expect(usdPay.activeModifier).toBe("igtf");
    expect(usdPay.breakdown.ivaUsd).toBe(0);
    expect(usdPay.breakdown.igtfUsd).toBe(3);
    expect(usdPay.breakdown.total).toBe(103);

    const discBsPay = computeTotalsForPayment(100, { discountPct: 10 }, { punto: 9000 }, true);
    expect(discBsPay.activeModifier).toBe("discount");
    expect(discBsPay.breakdown.discountUsd).toBe(10);
    expect(discBsPay.breakdown.ivaUsd).toBe(0);
    expect(discBsPay.breakdown.total).toBe(90);

    const lines: DocItem[] = [
      {
        product_id: "p1",
        code: "01",
        name: "A",
        unit: "und",
        presentation: null,
        pres_qty: 1,
        count: 1,
        qty: 1,
        price: 33.33,
        line_total: 33.33,
      },
      {
        product_id: "p2",
        code: "02",
        name: "B",
        unit: "und",
        presentation: null,
        pres_qty: 1,
        count: 2,
        qty: 2,
        price: 33.335,
        line_total: 66.67,
      },
    ];
    const scaled = applyTotalsToLines(lines, withIva.total);
    expect(linesTotal(scaled)).toBe(withIva.total);
    expect(scaled[0]?.qty).toBe(1);
    expect(scaled[1]?.qty).toBe(2);
  });

  it("preserves payment references when distributing payments across open invoices", () => {
    const result = distributePayments(
      [
        { id: "inv-1", balance: 10 },
        { id: "inv-2", balance: 20 },
      ],
      [{ method: "pago_movil", amount_usd: 15, amount_bs: 1500, reference: "PM-8899" }],
    );
    expect(result).toEqual([
      {
        docId: "inv-1",
        method: "pago_movil",
        amount_usd: 10,
        amount_bs: 1000,
        reference: "PM-8899",
      },
      { docId: "inv-2", method: "pago_movil", amount_usd: 5, amount_bs: 500, reference: "PM-8899" },
    ]);
  });

  it("includes Transferencia in Bs and auto-fills full amounts in Bs (+16% IVA) or USD (+3% IGTF)", () => {
    expect(PAYMENT_METHODS.some((m) => m.key === "transferencia" && m.currency === "bs")).toBe(
      true,
    );

    const rate = 500;
    const bsTransfer = computeTotalsForPayment(10, {}, { transferencia: 5800 }, true);
    expect(bsTransfer.activeModifier).toBe("iva");
    expect(bsTransfer.breakdown.total).toBe(11.6);

    const autoTransfer = computeFullMethodTarget(10, {}, "transferencia", rate, true);
    expect(autoTransfer.activeModifier).toBe("iva");
    expect(autoTransfer.totalUsd).toBe(11.6);
    expect(autoTransfer.inputAmount).toBe(5800);

    const autoPagoMovil = computeFullMethodTarget(10, {}, "pago_movil", rate, true);
    expect(autoPagoMovil.inputAmount).toBe(5800);

    const autoDivisas = computeFullMethodTarget(10, {}, "divisas", rate, true);
    expect(autoDivisas.activeModifier).toBe("igtf");
    expect(autoDivisas.totalUsd).toBe(10.3);
    expect(autoDivisas.inputAmount).toBe(10.3);

    // By default (autoTaxByMethod = false), no tax is forced automatically
    const defaultBs = computeTotalsForPayment(10, {}, { transferencia: 5000 });
    expect(defaultBs.activeModifier).toBe("none");
    expect(defaultBs.breakdown.total).toBe(10);
    expect(defaultBs.breakdown.ivaUsd).toBe(0);

    const defaultDivisas = computeFullMethodTarget(10, {}, "divisas", rate);
    expect(defaultDivisas.activeModifier).toBe("none");
    expect(defaultDivisas.totalUsd).toBe(10);
    expect(defaultDivisas.inputAmount).toBe(10);

    // Explicit modifier still works when chosen by cashier
    const explicitIva = computeFullMethodTarget(10, { applyIva: true }, "transferencia", rate);
    expect(explicitIva.activeModifier).toBe("iva");
    expect(explicitIva.totalUsd).toBe(11.6);
    expect(explicitIva.inputAmount).toBe(5800);

    const autoWithDiscount = computeFullMethodTarget(
      10,
      { discountPct: 10 },
      "transferencia",
      rate,
      true,
    );
    expect(autoWithDiscount.activeModifier).toBe("discount");
    expect(autoWithDiscount.totalUsd).toBe(9);
    expect(autoWithDiscount.inputAmount).toBe(4500);
  });
});

describe("Combo stock calculations and reservations", () => {
  const flour: ProductLike = {
    id: "p-harina",
    code: "HAR-1",
    name: "Harina",
    unit: "und",
    price_detal: 1.5,
    price_mayor: 1.3,
    stock: 11,
    presentations: [],
  };
  const oil: ProductLike = {
    id: "p-aceite",
    code: "ACE-1",
    name: "Aceite",
    unit: "und",
    price_detal: 4,
    price_mayor: 3.6,
    stock: 4,
    presentations: [],
  };
  const combo: ProductLike = {
    id: "p-combo",
    code: "CMB-1",
    name: "Combo Arepas",
    unit: "und",
    price_detal: 6.5,
    price_mayor: 6,
    stock: 0,
    presentations: [],
    meta: {
      combo: [
        { product_id: "p-harina", code: "HAR-1", name: "Harina", unit: "und", qty: 2 },
        { product_id: "p-aceite", code: "ACE-1", name: "Aceite", unit: "und", qty: 1 },
      ],
    },
  };
  const products = [flour, oil, combo];

  it("derives assemblable combo stock from limiting component, open pedidos, and mixed cart lines", () => {
    const docs: DocLike[] = [
      {
        id: "ped-1",
        kind: "pedido",
        status: "por_facturar",
        client_id: null,
        total_usd: 13,
        paid_usd: 0,
        items: [
          {
            product_id: "p-combo",
            code: "CMB-1",
            name: "Combo Arepas",
            unit: "und",
            presentation: null,
            pres_qty: 1,
            count: 2,
            qty: 2,
            price: 6.5,
            line_total: 13,
          },
        ],
      },
    ];

    const reserved = reservedByProduct(docs, products);
    // 2 combos reserve 4 Harina + 2 Aceite -> leaves 7 Harina (3 pairs) and 2 Aceite -> max 2 combos
    expect(reserved.get("p-harina")).toBe(4);
    expect(reserved.get("p-aceite")).toBe(2);
    expect(comboStockAvailable(combo, products, reserved)).toBe(2);

    const cartDemand = componentDemandMap(
      [
        {
          product_id: "p-combo",
          code: "CMB-1",
          name: "Combo Arepas",
          unit: "und",
          presentation: null,
          pres_qty: 1,
          count: 1,
          qty: 1,
          price: 6.5,
          line_total: 6.5,
        },
        {
          product_id: "p-harina",
          code: "HAR-1",
          name: "Harina",
          unit: "und",
          presentation: null,
          pres_qty: 1,
          count: 3,
          qty: 3,
          price: 1.5,
          line_total: 4.5,
        },
      ],
      products,
    );
    expect(cartDemand.get("p-harina")).toBe(5);
    expect(cartDemand.get("p-aceite")).toBe(1);
    // Remaining after cart: Harina = 11 - 4 - 5 = 2 (1 pack), Aceite = 4 - 2 - 1 = 1 (1 pack)
    expect(comboStockAvailable(combo, products, reserved, cartDemand)).toBe(1);
  });
});

describe("Bulk CSV/Excel product parser", () => {
  it("parses semicolon Excel CSV with BOM, Spanish headers, and comma decimals", () => {
    const csv =
      "\uFEFFCódigo;Nombre;Categoría;Unidad;Costo $;Detal $;Mayor $;Stock;Mínimo;Activo\n" +
      "VIV-0100;Harina Pan 1 kg;Víveres;und;0,95;1,35;1,20;50;10;Sí\n" +
      'VIV-0200;"Pasta larga ""Premium""";Víveres;und;1,10;1,60;;24,5;5;No';

    const matrix = parseCsvMatrix(csv);
    expect(matrix).toHaveLength(3);
    expect(matrix[2]?.[1]).toBe('Pasta larga "Premium"');

    const { rows, missingRequiredColumns } = parseProductsCsv(csv, new Set(["VIV-0100"]));
    expect(missingRequiredColumns).toEqual([]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      code: "VIV-0100",
      name: "Harina Pan 1 kg",
      cost: 0.95,
      price_detal: 1.35,
      price_mayor: 1.2,
      stock: 50,
      active: true,
      action: "update",
    });
    expect(rows[1]).toMatchObject({
      code: "VIV-0200",
      price_detal: 1.6,
      price_mayor: 1.6,
      stock: 24.5,
      active: false,
      action: "create",
    });
  });

  it("detects comma/tab formats and flags missing names, duplicate codes, and missing headers", () => {
    const missingHeader = parseProductsCsv("Codigo,Precio\nA-1,2.50", new Set());
    expect(missingHeader.missingRequiredColumns.length).toBeGreaterThan(0);

    const tsv = "Codigo\tNombre\tDetal\nA-1\tQueso\t8.5\nA-1\tQueso dup\t9.0\nA-2\t\t5.0";
    const res = parseProductsCsv(tsv, new Set());
    expect(res.rows[0]?.action).toBe("create");
    expect(res.rows[1]?.action).toBe("error");
    expect(res.rows[1]?.error).toContain("duplicado");
    expect(res.rows[2]?.action).toBe("error");
    expect(res.rows[2]?.error).toContain("nombre");
  });
});

describe("Sequential product codes & per-sale exchange rate", () => {
  it("generates deterministic sequential PROD-XXXX codes ignoring non-matching legacy codes", () => {
    expect(nextSequentialProductCode([])).toBe("PROD-0001");
    expect(nextSequentialProductCode(["HAR-123", "QUESO-9"])).toBe("PROD-0001");
    expect(nextSequentialProductCode(["PROD-0001", "prod-0004", "HAR-999"])).toBe("PROD-0005");
    expect(nextSequentialProductCode(["PROD-0012"])).toBe("PROD-0013");
  });

  it("preserves each document's saved exchange rate and falls back cleanly when missing", () => {
    expect(resolveDocRate(48.5, 95)).toBe(48.5);
    expect(resolveDocRate(0, 95)).toBe(95);
    expect(resolveDocRate(null, 95)).toBe(95);
    expect(resolveDocRate(undefined, 0)).toBe(1);
  });
});
