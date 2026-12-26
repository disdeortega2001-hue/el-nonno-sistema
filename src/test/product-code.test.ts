import { describe, expect, it } from "vitest";
import { nextProductCode, productCodeSequence } from "@/lib/product-code";

describe("códigos de producto en secuencia", () => {
  it("empieza en PRD-0001 cuando no hay productos", () => {
    expect(nextProductCode([])).toBe("PRD-0001");
  });

  it("continúa desde el mayor código existente", () => {
    expect(nextProductCode(["PRD-0001", "PRD-0002"])).toBe("PRD-0003");
  });

  it("no reutiliza huecos dejados por productos eliminados", () => {
    expect(nextProductCode(["PRD-0001", "PRD-0007"])).toBe("PRD-0008");
  });

  it("ignora códigos que no siguen el formato, pero no los repite", () => {
    expect(nextProductCode(["7791234567890", "PAN-123", "prd-0002"])).toBe("PRD-0003");
  });

  it("entrega códigos distintos en llamadas sucesivas", () => {
    const next = productCodeSequence(["PRD-0009"]);
    expect([next(), next(), next()]).toEqual(["PRD-0010", "PRD-0011", "PRD-0012"]);
  });

  it("compara sin importar mayúsculas", () => {
    expect(nextProductCode(["prd-0004"])).toBe("PRD-0005");
  });
});
