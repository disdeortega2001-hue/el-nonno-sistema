import { beforeEach, describe, expect, it } from "vitest";
import { deleteManualBackup, listManualBackups, saveManualBackup } from "@/lib/manual-backups";

describe("Manual backup snapshots", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("saves, parses stats, lists newest-first, and deletes snapshots cleanly", () => {
    const sampleA = JSON.stringify({
      version: 1,
      tables: {
        products: [{ id: "p1" }, { id: "p2" }],
        clients: [{ id: "c1" }],
        sales_docs: [{ id: "d1" }, { id: "d2" }, { id: "d3" }],
        purchases: [],
      },
    });
    const sampleB = JSON.stringify({
      version: 1,
      tables: {
        products: [{ id: "p1" }],
        clients: [],
        sales_docs: [],
        purchases: [{ id: "pu1" }],
      },
    });

    const first = saveManualBackup(sampleA, "Antes de cierre");
    expect(first.label).toBe("Antes de cierre");
    expect(first.stats).toEqual({ products: 2, clients: 1, sales: 3, purchases: 0 });

    const second = saveManualBackup(sampleB, "   ");
    expect(second.label).toBe("Respaldo manual");
    expect(second.stats).toEqual({ products: 1, clients: 0, sales: 0, purchases: 1 });

    const all = listManualBackups();
    expect(all).toHaveLength(2);
    expect(all[0]?.id).toBe(second.id);
    expect(all[1]?.id).toBe(first.id);

    const afterDelete = deleteManualBackup(second.id);
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0]?.id).toBe(first.id);
  });

  it("rejects invalid JSON payloads without modifying stored history", () => {
    expect(() => saveManualBackup("{not valid json", "Bad")).toThrow();
    expect(() => saveManualBackup(JSON.stringify({ ok: true }), "Missing tables")).toThrow(
      /formato válido/i,
    );
    expect(listManualBackups()).toEqual([]);
  });
});
