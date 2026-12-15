import { round2 } from "./format";

export type WeekdayCode = "lun" | "mar" | "mie" | "jue" | "vie" | "sab" | "dom";
export type PayFrequency = "semanal" | "quincenal" | "mensual";

export const WEEKDAYS: { code: WeekdayCode; short: string; label: string }[] = [
  { code: "lun", short: "Lun", label: "Lunes" },
  { code: "mar", short: "Mar", label: "Martes" },
  { code: "mie", short: "Mié", label: "Miércoles" },
  { code: "jue", short: "Jue", label: "Jueves" },
  { code: "vie", short: "Vie", label: "Viernes" },
  { code: "sab", short: "Sáb", label: "Sábado" },
  { code: "dom", short: "Dom", label: "Domingo" },
];

export const PAY_FREQUENCY_LABEL: Record<PayFrequency, string> = {
  semanal: "Semanal",
  quincenal: "Quincenal",
  mensual: "Mensual",
};

export interface EmployeeLoan {
  id: string;
  date: string;
  amount_usd: number;
  paid_usd: number;
  note: string;
}

export interface EmployeeCredit {
  id: string;
  date: string;
  amount_usd: number;
  paid_usd: number;
  note: string;
}

export interface EmployeeAbsence {
  id: string;
  date: string;
  reason: string;
  justified: boolean;
}

export interface EmployeeRecord {
  id: string;
  user_id: string | null;
  name: string;
  cedula: string;
  role_title: string;
  phone: string;
  email: string;
  address: string;
  photo: string;
  hire_date: string;
  active: boolean;
  salary_usd: number;
  pay_frequency: PayFrequency;
  rest_days: WeekdayCode[];
  loans: EmployeeLoan[];
  credits: EmployeeCredit[];
  absences: EmployeeAbsence[];
  notes: string;
  created_at: string;
}

export function employeeLoansPending(emp: Pick<EmployeeRecord, "loans">): number {
  return round2(
    (emp.loans ?? []).reduce(
      (s, l) => s + Math.max(0, Number(l.amount_usd || 0) - Number(l.paid_usd || 0)),
      0,
    ),
  );
}

export function employeeCreditsPending(emp: Pick<EmployeeRecord, "credits">): number {
  return round2(
    (emp.credits ?? []).reduce(
      (s, c) => s + Math.max(0, Number(c.amount_usd || 0) - Number(c.paid_usd || 0)),
      0,
    ),
  );
}

export function employeeNetPay(
  emp: Pick<EmployeeRecord, "salary_usd" | "loans" | "credits">,
): number {
  return round2(
    Number(emp.salary_usd || 0) - employeeLoansPending(emp) - employeeCreditsPending(emp),
  );
}

export function formatRestDays(restDays: WeekdayCode[] | undefined): string {
  if (!restDays || restDays.length === 0) return "Sin definir";
  const map = new Map(WEEKDAYS.map((w) => [w.code, w.short]));
  return restDays.map((d) => map.get(d) ?? d).join(" · ");
}

export function normalizeWeekdayList(raw: unknown): WeekdayCode[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<string>(WEEKDAYS.map((w) => w.code));
  const out: WeekdayCode[] = [];
  for (const item of raw) {
    const s = String(item);
    if (valid.has(s) && !out.includes(s as WeekdayCode)) {
      out.push(s as WeekdayCode);
    }
  }
  return out;
}
