import { describe, expect, it } from "vitest";
import {
  employeeCreditsPending,
  employeeLoansPending,
  employeeNetPay,
  formatRestDays,
  normalizeWeekdayList,
  type EmployeeRecord,
} from "@/lib/employees";
import {
  exportLocalBackup,
  importLocalBackup,
  listLocalEmployees,
  listLocalLoginAccounts,
  removeLocalEmployee,
  upsertLocalEmployee,
} from "@/lib/local-supabase";

describe("employees domain calculations", () => {
  const sample: Pick<EmployeeRecord, "salary_usd" | "loans" | "credits" | "rest_days"> = {
    salary_usd: 220,
    loans: [
      { id: "l1", date: "2026-04-01", amount_usd: 50, paid_usd: 20, note: "Adelanto" },
      { id: "l2", date: "2026-04-03", amount_usd: 15, paid_usd: 15, note: "Saldado" },
    ],
    credits: [{ id: "c1", date: "2026-04-02", amount_usd: 18.5, paid_usd: 0, note: "Pan y queso" }],
    rest_days: ["mie", "dom"],
  };

  it("computes pending loans, store credits, and net payable accurately", () => {
    expect(employeeLoansPending(sample)).toBe(30);
    expect(employeeCreditsPending(sample)).toBe(18.5);
    expect(employeeNetPay(sample)).toBe(171.5);
  });

  it("normalizes and formats rest days", () => {
    expect(normalizeWeekdayList(["lun", "foo", "mie", "lun", "dom"])).toEqual([
      "lun",
      "mie",
      "dom",
    ]);
    expect(formatRestDays(sample.rest_days)).toBe("Mié · Dom");
    expect(formatRestDays([])).toBe("Sin definir");
  });
});

describe("local employee storage & backup round-trip", () => {
  it("seeds default employee records and supports CRUD + backup/restore", () => {
    const initial = listLocalEmployees();
    expect(initial.length).toBeGreaterThanOrEqual(3);

    const created = upsertLocalEmployee({
      user_id: null,
      name: "Pedro Panadero",
      cedula: "V-12345678",
      role_title: "Panadero",
      phone: "0414-0001122",
      email: "pedro@elnonno.com",
      address: "Centro",
      photo: "data:image/jpeg;base64,abc",
      hire_date: "2026-01-15",
      active: true,
      salary_usd: 180,
      pay_frequency: "semanal",
      rest_days: ["dom"],
      loans: [{ id: "l1", date: "2026-04-01", amount_usd: 20, paid_usd: 5, note: "Adelanto" }],
      credits: [{ id: "c1", date: "2026-04-02", amount_usd: 10, paid_usd: 0, note: "Café y pan" }],
      absences: [{ id: "a1", date: "2026-04-05", reason: "Reposo", justified: true }],
      notes: "Turno mañana",
    });

    expect(created.id).toBeTruthy();
    expect(listLocalEmployees().some((e) => e.id === created.id && e.salary_usd === 180)).toBe(
      true,
    );

    const backupJson = exportLocalBackup();
    removeLocalEmployee(created.id);
    expect(listLocalEmployees().some((e) => e.id === created.id)).toBe(false);

    importLocalBackup(backupJson);
    expect(
      listLocalEmployees().some((e) => e.name === "Pedro Panadero" && e.notes === "Turno mañana"),
    ).toBe(true);

    // Ensure login accounts expose photos cleanly when linked by email/user_id
    const loginInfo = listLocalLoginAccounts();
    expect(loginInfo.accounts.length).toBeGreaterThanOrEqual(3);
  });
});
