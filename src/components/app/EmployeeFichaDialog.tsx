import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  CalendarX2,
  Camera,
  Check,
  Coins,
  CreditCard,
  ImageOff,
  Plus,
  Printer,
  Trash2,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmButton } from "./ConfirmButton";
import { Segmented } from "./ui-bits";
import { api, useDbMutation, type EmployeeRecord, type Profile, type Settings } from "@/lib/db";
import {
  PAY_FREQUENCY_LABEL,
  WEEKDAYS,
  employeeCreditsPending,
  employeeLoansPending,
  employeeNetPay,
  formatRestDays,
  type EmployeeAbsence,
  type EmployeeCredit,
  type EmployeeLoan,
  type PayFrequency,
  type WeekdayCode,
} from "@/lib/employees";
import {
  fmtBs,
  fmtDate,
  fmtNum,
  fmtUsd,
  localDay,
  parseAmount,
  round2,
  usdToBs,
} from "@/lib/format";
import { compressImageFile } from "@/lib/image";
import { escapeHtml, printHtml } from "@/lib/print";
import { cn } from "@/lib/utils";
import logo from "@/assets/nonno-logo.webp";

type FichaTab = "datos" | "finanzas" | "faltas";

const ROLE_PRESETS = ["Directivo", "Administrador", "Vendedor", "Panadero", "Ayudante", "Cajero"];

function createBlankEmployee(): Omit<EmployeeRecord, "id" | "created_at"> {
  return {
    user_id: null,
    name: "",
    cedula: "",
    role_title: "Panadero",
    phone: "",
    email: "",
    address: "",
    photo: "",
    hire_date: localDay(),
    active: true,
    salary_usd: 0,
    pay_frequency: "quincenal",
    rest_days: [],
    loans: [],
    credits: [],
    absences: [],
    notes: "",
  };
}

function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function printEmployeeFicha(
  emp: Pick<
    EmployeeRecord,
    | "name"
    | "cedula"
    | "role_title"
    | "phone"
    | "email"
    | "address"
    | "photo"
    | "hire_date"
    | "active"
    | "salary_usd"
    | "pay_frequency"
    | "rest_days"
    | "loans"
    | "credits"
    | "absences"
    | "notes"
  >,
  settings: Pick<Settings, "company_name" | "rif" | "phone" | "address">,
  rate: number,
) {
  const loansPend = employeeLoansPending(emp);
  const creditsPend = employeeCreditsPending(emp);
  const netUsd = employeeNetPay(emp);
  const freqLabel = PAY_FREQUENCY_LABEL[emp.pay_frequency] ?? "Quincenal";

  const photoHtml = emp.photo
    ? `<img src="${escapeHtml(emp.photo)}" alt="" style="width:78px;height:78px;border-radius:14px;object-fit:cover;border:2px solid #f5b301" />`
    : `<div style="width:78px;height:78px;border-radius:14px;background:#14213d;color:#f5b301;display:flex;align-items:center;justify-content:center;font-size:26px;font-weight:800">${escapeHtml(
        (emp.name || "E").slice(0, 2).toUpperCase(),
      )}</div>`;

  const loanRows =
    emp.loans.length === 0
      ? `<tr><td colspan="4" class="muted">Sin préstamos registrados</td></tr>`
      : emp.loans
          .map((l) => {
            const pend = Math.max(0, round2(l.amount_usd - l.paid_usd));
            return `<tr>
              <td>${escapeHtml(l.date || "—")}</td>
              <td>${escapeHtml(l.note || "Préstamo")}</td>
              <td class="r">${fmtUsd(l.amount_usd)} / Abonado ${fmtUsd(l.paid_usd)}</td>
              <td class="r"><b>${fmtUsd(pend)}</b></td>
            </tr>`;
          })
          .join("");

  const creditRows =
    emp.credits.length === 0
      ? `<tr><td colspan="4" class="muted">Sin créditos registrados</td></tr>`
      : emp.credits
          .map((c) => {
            const pend = Math.max(0, round2(c.amount_usd - c.paid_usd));
            return `<tr>
              <td>${escapeHtml(c.date || "—")}</td>
              <td>${escapeHtml(c.note || "Consumo en tienda")}</td>
              <td class="r">${fmtUsd(c.amount_usd)} / Abonado ${fmtUsd(c.paid_usd)}</td>
              <td class="r"><b>${fmtUsd(pend)}</b></td>
            </tr>`;
          })
          .join("");

  const absenceRows =
    emp.absences.length === 0
      ? `<tr><td colspan="3" class="muted">Sin faltas registradas</td></tr>`
      : emp.absences
          .map(
            (a) => `<tr>
              <td>${escapeHtml(a.date || "—")}</td>
              <td>${a.justified ? "Justificada" : "Injustificada"}</td>
              <td>${escapeHtml(a.reason || "—")}</td>
            </tr>`,
          )
          .join("");

  printHtml(
    `Ficha de empleado — ${emp.name || "Personal"}`,
    `
    <div class="head">
      <img src="${logo}" alt="" />
      <div style="flex:1">
        <h1>${escapeHtml(settings.company_name)}</h1>
        <div class="muted">${settings.rif ? `RIF ${escapeHtml(settings.rif)} · ` : ""}${escapeHtml(settings.phone)}</div>
        <div style="font-weight:700;margin-top:4px">FICHA INDIVIDUAL DE EMPLEADO · ${new Date().toLocaleDateString("es-VE")}</div>
      </div>
      ${photoHtml}
    </div>

    <h2>Datos personales y cargo</h2>
    <table>
      <tr><td><b>Nombre:</b> ${escapeHtml(emp.name || "—")}</td><td><b>Cédula:</b> ${escapeHtml(emp.cedula || "—")}</td></tr>
      <tr><td><b>Cargo:</b> ${escapeHtml(emp.role_title || "—")}</td><td><b>Estado:</b> ${emp.active ? "Activo" : "Inactivo"}</td></tr>
      <tr><td><b>Teléfono:</b> ${escapeHtml(emp.phone || "—")}</td><td><b>Correo:</b> ${escapeHtml(emp.email || "—")}</td></tr>
      <tr><td><b>Ingreso:</b> ${emp.hire_date ? escapeHtml(fmtDate(emp.hire_date + "T12:00:00")) : "—"}</td><td><b>Días libres:</b> ${escapeHtml(formatRestDays(emp.rest_days))}</td></tr>
      <tr><td colspan="2"><b>Dirección:</b> ${escapeHtml(emp.address || "—")}</td></tr>
    </table>

    <h2>Sueldo y liquidación estimada</h2>
    <table>
      <tr><td><b>Sueldo base (${escapeHtml(freqLabel)})</b></td><td class="r">${fmtUsd(emp.salary_usd)} (${fmtBs(usdToBs(emp.salary_usd, rate))})</td></tr>
      <tr><td>Préstamos pendientes</td><td class="r">- ${fmtUsd(loansPend)}</td></tr>
      <tr><td>Créditos en tienda pendientes</td><td class="r">- ${fmtUsd(creditsPend)}</td></tr>
      <tr><td class="tot">Neto estimado a pagar</td><td class="r tot">${fmtUsd(netUsd)} (${fmtBs(usdToBs(netUsd, rate))})</td></tr>
    </table>

    <h2>Préstamos</h2>
    <table>
      <thead><tr><th>Fecha</th><th>Detalle</th><th class="r">Monto / Abono</th><th class="r">Saldo</th></tr></thead>
      <tbody>${loanRows}</tbody>
    </table>

    <h2>Consumos a crédito</h2>
    <table>
      <thead><tr><th>Fecha</th><th>Concepto / Productos</th><th class="r">Monto / Abono</th><th class="r">Saldo</th></tr></thead>
      <tbody>${creditRows}</tbody>
    </table>

    <h2>Registro de faltas</h2>
    <table>
      <thead><tr><th>Fecha</th><th>Tipo</th><th>Motivo</th></tr></thead>
      <tbody>${absenceRows}</tbody>
    </table>

    ${emp.notes ? `<h2>Observaciones</h2><p style="margin-top:8px;white-space:pre-wrap">${escapeHtml(emp.notes)}</p>` : ""}

    <div style="display:flex;justify-content:space-between;gap:40px;margin-top:46px">
      <div style="flex:1;border-top:1px solid #14213d;padding-top:6px;text-align:center;font-size:12px">Firma del empleado</div>
      <div style="flex:1;border-top:1px solid #14213d;padding-top:6px;text-align:center;font-size:12px">Administración · ${escapeHtml(settings.company_name)}</div>
    </div>
    `,
  );
}

export function EmployeeFichaDialog({
  editing,
  onClose,
  profiles,
  settings,
  rate,
  canDelete = false,
}: {
  editing: EmployeeRecord | "new" | null;
  onClose: () => void;
  profiles: Profile[];
  settings: Settings;
  rate: number;
  canDelete?: boolean;
}) {
  const [tab, setTab] = useState<FichaTab>("datos");
  const [form, setForm] = useState<Omit<EmployeeRecord, "id" | "created_at">>(createBlankEmployee);
  const [compressing, setCompressing] = useState(false);

  // Quick sub-forms for loans, credits, absences
  const [loanAmount, setLoanAmount] = useState("");
  const [loanDate, setLoanDate] = useState(localDay());
  const [loanNote, setLoanNote] = useState("");

  const [creditAmount, setCreditAmount] = useState("");
  const [creditDate, setCreditDate] = useState(localDay());
  const [creditNote, setCreditNote] = useState("");

  const [absDate, setAbsDate] = useState(localDay());
  const [absReason, setAbsReason] = useState("");
  const [absJustified, setAbsJustified] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const saveEmp = useDbMutation(api.upsertEmployee);
  const removeEmp = useDbMutation((id: string) => api.removeEmployee(id));

  useEffect(() => {
    if (!editing) return;
    setTab("datos");
    setLoanAmount("");
    setLoanDate(localDay());
    setLoanNote("");
    setCreditAmount("");
    setCreditDate(localDay());
    setCreditNote("");
    setAbsDate(localDay());
    setAbsReason("");
    setAbsJustified(false);

    if (editing === "new") {
      setForm(createBlankEmployee());
    } else {
      setForm({
        user_id: editing.user_id,
        name: editing.name,
        cedula: editing.cedula,
        role_title: editing.role_title || "Vendedor",
        phone: editing.phone,
        email: editing.email,
        address: editing.address,
        photo: editing.photo,
        hire_date: editing.hire_date || localDay(),
        active: editing.active,
        salary_usd: Number(editing.salary_usd || 0),
        pay_frequency: editing.pay_frequency,
        rest_days: [...(editing.rest_days ?? [])],
        loans: [...(editing.loans ?? [])],
        credits: [...(editing.credits ?? [])],
        absences: [...(editing.absences ?? [])],
        notes: editing.notes ?? "",
      });
    }
  }, [editing]);

  async function handlePhotoFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setCompressing(true);
    try {
      const dataUrl = await compressImageFile(file, 260, 0.72);
      setForm((f) => ({ ...f, photo: dataUrl }));
    } catch (err) {
      toast.error((err as Error).message || "No se pudo cargar la foto");
    } finally {
      setCompressing(false);
    }
  }

  function toggleRestDay(code: WeekdayCode) {
    setForm((f) => ({
      ...f,
      rest_days: f.rest_days.includes(code)
        ? f.rest_days.filter((d) => d !== code)
        : [...f.rest_days, code],
    }));
  }

  function addLoan() {
    const amt = round2(parseAmount(loanAmount));
    if (amt <= 0) {
      toast.error("Indica un monto válido para el préstamo.");
      return;
    }
    const next: EmployeeLoan = {
      id: uid(),
      date: loanDate || localDay(),
      amount_usd: amt,
      paid_usd: 0,
      note: loanNote.trim() || "Préstamo personal",
    };
    setForm((f) => ({ ...f, loans: [next, ...f.loans] }));
    setLoanAmount("");
    setLoanNote("");
  }

  function payLoanFull(id: string) {
    setForm((f) => ({
      ...f,
      loans: f.loans.map((l) => (l.id === id ? { ...l, paid_usd: l.amount_usd } : l)),
    }));
  }

  function addLoanAbono(id: string) {
    const target = form.loans.find((l) => l.id === id);
    if (!target) return;
    const rem = round2(Math.max(0, target.amount_usd - target.paid_usd));
    if (rem <= 0) return;
    const half = round2(Math.min(rem, Math.max(1, target.amount_usd / 2)));
    setForm((f) => ({
      ...f,
      loans: f.loans.map((l) =>
        l.id === id ? { ...l, paid_usd: round2(Math.min(l.amount_usd, l.paid_usd + half)) } : l,
      ),
    }));
  }

  function addCredit() {
    const amt = round2(parseAmount(creditAmount));
    if (amt <= 0) {
      toast.error("Indica un monto válido para el crédito.");
      return;
    }
    const next: EmployeeCredit = {
      id: uid(),
      date: creditDate || localDay(),
      amount_usd: amt,
      paid_usd: 0,
      note: creditNote.trim() || "Consumo en panadería / tienda",
    };
    setForm((f) => ({ ...f, credits: [next, ...f.credits] }));
    setCreditAmount("");
    setCreditNote("");
  }

  function payCreditFull(id: string) {
    setForm((f) => ({
      ...f,
      credits: f.credits.map((c) => (c.id === id ? { ...c, paid_usd: c.amount_usd } : c)),
    }));
  }

  function addAbsence() {
    const next: EmployeeAbsence = {
      id: uid(),
      date: absDate || localDay(),
      reason: absReason.trim() || (absJustified ? "Permiso / reposo" : "Ausencia"),
      justified: absJustified,
    };
    setForm((f) => ({ ...f, absences: [next, ...f.absences] }));
    setAbsReason("");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.error("Escribe el nombre del empleado.");
      setTab("datos");
      return;
    }
    try {
      await saveEmp.mutateAsync({
        ...(editing && editing !== "new" ? { id: editing.id } : {}),
        ...form,
        name: form.name.trim(),
        role_title: form.role_title.trim() || "Empleado",
      });
      toast.success(editing === "new" ? "Ficha de empleado creada" : "Ficha actualizada");
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  const loansPending = employeeLoansPending(form);
  const creditsPending = employeeCreditsPending(form);
  const netPay = employeeNetPay(form);

  return (
    <Dialog open={!!editing} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="page-title text-3xl">
            {editing === "new" ? "Nueva ficha de empleado" : `Ficha: ${form.name || "Empleado"}`}
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-4">
          <Segmented<FichaTab>
            value={tab}
            onChange={setTab}
            options={[
              { value: "datos", label: "Datos, foto y sueldo" },
              {
                value: "finanzas",
                label: `Préstamos y créditos (${form.loans.filter((l) => l.amount_usd > l.paid_usd).length + form.credits.filter((c) => c.amount_usd > c.paid_usd).length})`,
              },
              { value: "faltas", label: `Faltas y notas (${form.absences.length})` },
            ]}
          />

          {tab === "datos" && (
            <div className="space-y-4">
              <div className="flex flex-col gap-4 rounded-xl border bg-muted/25 p-4 sm:flex-row sm:items-center">
                <div className="flex items-center gap-3">
                  {form.photo ? (
                    <img
                      src={form.photo}
                      alt={form.name || "Empleado"}
                      className="h-20 w-20 shrink-0 rounded-2xl border object-cover shadow-xs"
                    />
                  ) : (
                    <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl border bg-panel text-accent">
                      <UserRound className="h-9 w-9" />
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handlePhotoFile}
                    />
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={compressing}
                        onClick={() => fileRef.current?.click()}
                      >
                        <Camera className="h-3.5 w-3.5" />
                        {compressing ? "Procesando…" : form.photo ? "Cambiar foto" : "Subir foto"}
                      </Button>
                      {form.photo && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="text-destructive"
                          onClick={() => setForm((f) => ({ ...f, photo: "" }))}
                        >
                          <ImageOff className="h-3.5 w-3.5" /> Quitar
                        </Button>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Se optimiza automáticamente para móvil y PC.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 sm:ml-auto">
                  <Switch
                    id="empActive"
                    checked={form.active}
                    onCheckedChange={(v) => setForm((f) => ({ ...f, active: v }))}
                  />
                  <Label htmlFor="empActive" className="text-sm font-semibold">
                    {form.active ? "Empleado activo" : "Inactivo"}
                  </Label>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="empName">Nombre completo *</Label>
                  <Input
                    id="empName"
                    required
                    placeholder="Ej. María González"
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="empCedula">Cédula</Label>
                  <Input
                    id="empCedula"
                    placeholder="V-00.000.000"
                    value={form.cedula}
                    onChange={(e) => setForm((f) => ({ ...f, cedula: e.target.value }))}
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="empRole">Cargo en la panadería</Label>
                  <Input
                    id="empRole"
                    placeholder="Panadero, Cajero, Vendedor…"
                    value={form.role_title}
                    onChange={(e) => setForm((f) => ({ ...f, role_title: e.target.value }))}
                  />
                  <div className="flex flex-wrap gap-1">
                    {ROLE_PRESETS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, role_title: r }))}
                        className={cn(
                          "rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors",
                          form.role_title.toLowerCase() === r.toLowerCase()
                            ? "border-panel bg-panel text-panel-foreground"
                            : "bg-background text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <Label>Usuario del sistema (opcional)</Label>
                  <Select
                    value={form.user_id ?? "none"}
                    onValueChange={(val) => {
                      if (val === "none") {
                        setForm((f) => ({ ...f, user_id: null }));
                      } else {
                        const prof = profiles.find((p) => p.id === val);
                        setForm((f) => ({
                          ...f,
                          user_id: val,
                          name: f.name.trim() ? f.name : prof?.display_name || f.name,
                          email: f.email.trim() ? f.email : prof?.email || f.email,
                        }));
                      }
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Sin usuario vinculado" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Sin usuario vinculado</SelectItem>
                      {profiles.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.display_name || p.email || "Usuario"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">
                    Si lo vinculas, su foto aparecerá en el acceso rápido.
                  </p>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="empPhone">Teléfono</Label>
                  <Input
                    id="empPhone"
                    placeholder="0414-0000000"
                    value={form.phone}
                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="empEmail">Correo</Label>
                  <Input
                    id="empEmail"
                    type="email"
                    placeholder="correo@ejemplo.com"
                    value={form.email}
                    onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="empHire">Fecha de ingreso</Label>
                  <Input
                    id="empHire"
                    type="date"
                    value={form.hire_date}
                    onChange={(e) => setForm((f) => ({ ...f, hire_date: e.target.value }))}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor="empAddr">Dirección</Label>
                <Input
                  id="empAddr"
                  placeholder="Sector, calle o referencia"
                  value={form.address}
                  onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                />
              </div>

              <div className="grid gap-3 rounded-xl border bg-muted/20 p-3.5 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="empSalary">Sueldo base ($ USD)</Label>
                  <Input
                    id="empSalary"
                    inputMode="decimal"
                    className="tabular font-semibold"
                    value={form.salary_usd ? String(form.salary_usd) : ""}
                    placeholder="0.00"
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        salary_usd: Math.max(0, parseAmount(e.target.value)),
                      }))
                    }
                  />
                  {rate > 0 && (
                    <p className="text-[11px] text-muted-foreground tabular">
                      Equivale a{" "}
                      <b className="text-foreground">{fmtBs(usdToBs(form.salary_usd, rate))}</b>
                    </p>
                  )}
                </div>
                <div className="space-y-1">
                  <Label>Frecuencia de pago</Label>
                  <Select
                    value={form.pay_frequency}
                    onValueChange={(v) =>
                      setForm((f) => ({ ...f, pay_frequency: v as PayFrequency }))
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="semanal">Semanal</SelectItem>
                      <SelectItem value="quincenal">Quincenal</SelectItem>
                      <SelectItem value="mensual">Mensual</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-2">
                <Label>Días que libra en la semana</Label>
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAYS.map((w) => {
                    const checked = form.rest_days.includes(w.code);
                    return (
                      <button
                        key={w.code}
                        type="button"
                        onClick={() => toggleRestDay(w.code)}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors",
                          checked
                            ? "border-panel bg-panel text-panel-foreground shadow-xs"
                            : "bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                        )}
                      >
                        {checked && <Check className="h-3 w-3 text-accent" />}
                        {w.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {tab === "finanzas" && (
            <div className="space-y-5">
              <div className="grid gap-2.5 rounded-xl bg-gradient-panel p-4 text-panel-foreground sm:grid-cols-4">
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-panel-muted">
                    Sueldo base
                  </p>
                  <p className="font-display text-xl font-extrabold tabular">
                    {fmtUsd(form.salary_usd)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-panel-muted">
                    Préstamos pend.
                  </p>
                  <p className="font-display text-xl font-extrabold text-warning tabular">
                    -{fmtUsd(loansPending)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-panel-muted">
                    Créditos tienda
                  </p>
                  <p className="font-display text-xl font-extrabold text-warning tabular">
                    -{fmtUsd(creditsPending)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-panel-muted">
                    Neto a pagar
                  </p>
                  <p className="font-display text-2xl font-extrabold text-accent tabular">
                    {fmtUsd(netPay)}
                  </p>
                  {rate > 0 && (
                    <p className="text-[11px] text-panel-muted tabular">
                      {fmtBs(usdToBs(netPay, rate))}
                    </p>
                  )}
                </div>
              </div>

              {/* Préstamos */}
              <div className="space-y-3 rounded-xl border p-3.5">
                <div className="flex items-center gap-2">
                  <Coins className="h-4 w-4 text-primary" />
                  <h3 className="font-display text-lg font-extrabold uppercase">
                    Préstamos o adelantos
                  </h3>
                </div>
                <div className="grid gap-2 sm:grid-cols-[135px_120px_1fr_auto]">
                  <Input
                    type="date"
                    value={loanDate}
                    onChange={(e) => setLoanDate(e.target.value)}
                  />
                  <Input
                    inputMode="decimal"
                    placeholder="Monto $"
                    className="tabular"
                    value={loanAmount}
                    onChange={(e) => setLoanAmount(e.target.value)}
                  />
                  <Input
                    placeholder="Motivo del préstamo o adelanto…"
                    value={loanNote}
                    onChange={(e) => setLoanNote(e.target.value)}
                  />
                  <Button type="button" variant="accent" onClick={addLoan}>
                    <Plus className="h-4 w-4" /> Agregar
                  </Button>
                </div>

                {form.loans.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Sin préstamos registrados.</p>
                ) : (
                  <div className="divide-y rounded-lg border">
                    {form.loans.map((l) => {
                      const rem = round2(Math.max(0, l.amount_usd - l.paid_usd));
                      const settled = rem <= 0.009;
                      return (
                        <div
                          key={l.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-foreground">{l.note || "Préstamo"}</p>
                            <p className="text-muted-foreground tabular">
                              {l.date} · Monto {fmtUsd(l.amount_usd)} · Abonado {fmtUsd(l.paid_usd)}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Badge variant={settled ? "success" : "warning"}>
                              {settled ? "Pagado" : `Debe ${fmtUsd(rem)}`}
                            </Badge>
                            {!settled && (
                              <>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => addLoanAbono(l.id)}
                                >
                                  50%
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => payLoanFull(l.id)}
                                >
                                  Saldar
                                </Button>
                              </>
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-destructive"
                              onClick={() =>
                                setForm((f) => ({
                                  ...f,
                                  loans: f.loans.filter((x) => x.id !== l.id),
                                }))
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Créditos en tienda */}
              <div className="space-y-3 rounded-xl border p-3.5">
                <div className="flex items-center gap-2">
                  <CreditCard className="h-4 w-4 text-primary" />
                  <h3 className="font-display text-lg font-extrabold uppercase">
                    Consumos a crédito en tienda
                  </h3>
                </div>
                <div className="grid gap-2 sm:grid-cols-[135px_120px_1fr_auto]">
                  <Input
                    type="date"
                    value={creditDate}
                    onChange={(e) => setCreditDate(e.target.value)}
                  />
                  <Input
                    inputMode="decimal"
                    placeholder="Monto $"
                    className="tabular"
                    value={creditAmount}
                    onChange={(e) => setCreditAmount(e.target.value)}
                  />
                  <Input
                    placeholder="¿Qué sacó a crédito? (Ej. Pan, queso, víveres…)"
                    value={creditNote}
                    onChange={(e) => setCreditNote(e.target.value)}
                  />
                  <Button type="button" variant="accent" onClick={addCredit}>
                    <Plus className="h-4 w-4" /> Anotar
                  </Button>
                </div>

                {form.credits.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Sin consumos a crédito registrados.
                  </p>
                ) : (
                  <div className="divide-y rounded-lg border">
                    {form.credits.map((c) => {
                      const rem = round2(Math.max(0, c.amount_usd - c.paid_usd));
                      const settled = rem <= 0.009;
                      return (
                        <div
                          key={c.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-foreground">{c.note || "Consumo"}</p>
                            <p className="text-muted-foreground tabular">
                              {c.date} · Monto {fmtUsd(c.amount_usd)} · Abonado {fmtUsd(c.paid_usd)}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Badge variant={settled ? "success" : "warning"}>
                              {settled ? "Pagado" : `Debe ${fmtUsd(rem)}`}
                            </Badge>
                            {!settled && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                onClick={() => payCreditFull(c.id)}
                              >
                                Saldar
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-destructive"
                              onClick={() =>
                                setForm((f) => ({
                                  ...f,
                                  credits: f.credits.filter((x) => x.id !== c.id),
                                }))
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "faltas" && (
            <div className="space-y-4">
              <div className="space-y-3 rounded-xl border p-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CalendarX2 className="h-4 w-4 text-primary" />
                    <h3 className="font-display text-lg font-extrabold uppercase">
                      Registrar falta / inasistencia
                    </h3>
                  </div>
                  <span className="text-xs text-muted-foreground tabular">
                    {form.absences.length} {form.absences.length === 1 ? "falta" : "faltas"}
                  </span>
                </div>

                <div className="grid gap-2 sm:grid-cols-[140px_1fr_auto_auto] sm:items-center">
                  <Input type="date" value={absDate} onChange={(e) => setAbsDate(e.target.value)} />
                  <Input
                    placeholder="Motivo de la falta…"
                    value={absReason}
                    onChange={(e) => setAbsReason(e.target.value)}
                  />
                  <label className="flex items-center gap-1.5 text-xs font-medium">
                    <Switch checked={absJustified} onCheckedChange={setAbsJustified} />
                    Justificada
                  </label>
                  <Button type="button" variant="accent" onClick={addAbsence}>
                    <Plus className="h-4 w-4" /> Registrar
                  </Button>
                </div>

                {form.absences.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Sin inasistencias registradas.</p>
                ) : (
                  <div className="divide-y rounded-lg border">
                    {form.absences.map((a) => (
                      <div
                        key={a.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold tabular">{a.date}</span>
                          <span className="mx-1.5 text-muted-foreground">·</span>
                          <span className="text-foreground">{a.reason}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Badge variant={a.justified ? "info" : "danger"}>
                            {a.justified ? "Justificada" : "Injustificada"}
                          </Badge>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-destructive"
                            onClick={() =>
                              setForm((f) => ({
                                ...f,
                                absences: f.absences.filter((x) => x.id !== a.id),
                              }))
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="empNotes">Observaciones generales</Label>
                <Textarea
                  id="empNotes"
                  rows={4}
                  placeholder="Notas sobre desempeño, puntualidad, tallas de uniforme, acuerdos especiales…"
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                />
              </div>
            </div>
          )}

          <DialogFooter className="flex-wrap gap-2">
            <div className="flex flex-wrap items-center gap-2 sm:mr-auto">
              <Button
                type="button"
                variant="outline"
                onClick={() => printEmployeeFicha(form, settings, rate)}
              >
                <Printer className="h-4 w-4" /> Imprimir ficha
              </Button>
              {editing && editing !== "new" && canDelete && (
                <ConfirmButton
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  title={`¿Eliminar ficha de ${editing.name}?`}
                  confirmLabel="Sí, eliminar"
                  disabled={removeEmp.isPending}
                  onConfirm={async () => {
                    try {
                      await removeEmp.mutateAsync(editing.id);
                      toast.success("Ficha eliminada");
                      onClose();
                    } catch (err) {
                      toast.error((err as Error).message);
                      throw err;
                    }
                  }}
                >
                  <Trash2 className="h-4 w-4" /> Eliminar ficha
                </ConfirmButton>
              )}
            </div>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" variant="accent" disabled={saveEmp.isPending}>
              {saveEmp.isPending ? "Guardando…" : "Guardar ficha"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
