import { describe, expect, it } from "vitest";
import { applyProductCosts, costMapFromDocs, legacyCostOf } from "@/lib/product-costs";

describe("applyProductCosts", () => {
  it("une el costo privado a cada producto por id", () => {
    const products = [
      { id: "a", name: "Pan", cost: 0 },
      { id: "b", name: "Queso", cost: 0 },
    ];
    const costs = new Map([["a", 0.5]]);
    const merged = applyProductCosts(products, costs);
    expect(merged.map((p) => p.cost)).toEqual([0.5, 0]);
  });

  it("deja costo 0 cuando no hay registro privado (vendedor o producto nuevo)", () => {
    const merged = applyProductCosts([{ id: "x", cost: 9 }], new Map());
    expect(merged[0]?.cost).toBe(0);
  });

  it("no modifica la lista original", () => {
    const products = [{ id: "a", cost: 0 }];
    applyProductCosts(products, new Map([["a", 3]]));
    expect(products[0]?.cost).toBe(0);
  });
});

describe("legacyCostOf", () => {
  it("devuelve null cuando el documento ya no tiene costo", () => {
    expect(legacyCostOf({ id: "a", name: "Pan" })).toBeNull();
  });

  it("devuelve el costo heredado y nunca negativo", () => {
    expect(legacyCostOf({ cost: 1.25 })).toBe(1.25);
    expect(legacyCostOf({ cost: -4 })).toBe(0);
  });

  it("trata un valor no numérico como 0 (dato dañado)", () => {
    expect(legacyCostOf({ cost: "abc" })).toBe(0);
  });
});

describe("costMapFromDocs", () => {
  it("convierte documentos de product_costs en un mapa", () => {
    const map = costMapFromDocs([
      { id: "a", data: () => ({ cost: 2 }) },
      { id: "b", data: () => ({}) },
    ]);
    expect(map.get("a")).toBe(2);
    expect(map.get("b")).toBe(0);
  });
});
