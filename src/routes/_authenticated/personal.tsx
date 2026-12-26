import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  CalendarX2,
  Clock3,
  Coins,
  Download,
  FileText,
  IdCard,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  UserCheck,
  UserX,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { PageHeader, StatCard } from "@/components/app/ui-bits";
import { IconBadge } from "@/components/app/ModernIcons";
import { ensureAll, pageHead, RouteError, RouteNotFound } from "@/components/app/route-bits";
import { ConfirmButton } from "@/components/app/ConfirmButton";
import { EmployeeFichaDialog, printEmployeeFicha } from "@/components/app/EmployeeFichaDialog";
import {
  api,
  employeesQuery,
  meQuery,
  profilesQuery,
  settingsQuery,
  useDbMutation,
  type EmployeeRecord,
} from "@/lib/db";
import {
  PAY_FREQUENCY_LABEL,
  employeeCreditsPending,
  employeeLoansPending,
  employeeNetPay,
  formatRestDays,
} from "@/lib/employees";
import { fmtBs, fmtUsd, localDay, round2, usdToBs } from "@/lib/format";
import { downloadCsv, escapeHtml, printHtml } from "@/lib/print";
import { cn } from "@/lib/utils";
import logo from "@/assets/nonno-logo.webp";

export const Route = createFileRoute("/_authenticated/personal")({
  head: () =>
    pageHead(
      "Personal",
      "Fichas de empleados, sueldos, préstamos, consumos a crédito, libranzas y faltas.",
    ),
  loader: ({ context }) =>
    ensureAll(context.queryClient, [settingsQuery, employeesQuery, profilesQuery, meQuery]),
  component: PersonalPage,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "EP";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

function PersonalPage() {
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const { data: employees } = useSuspenseQuery(employeesQuery);
  const { data: profiles } = useSuspenseQuery(profilesQuery);
  const { data: me } = useSuspenseQuery(meQuery);
  const rate = Number(settings.rate);

  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<"active" | "inactive" | "all">("active");
  const [editing, setEditing] = useState<EmployeeRecord | "new" | null>(null);
  const removeEmployee = useDbMutation((id: string) => api.removeEmployee(id));

  const statusCounts = useMemo(() => {
    let active = 0;
    let inactive = 0;
    for (const e of employees) {
      if (e.active) active++;
      else inactive++;
    }
    return { active, inactive, all: employees.length };
  }, [employees]);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return employees.filter((e) => {
      if (statusFilter === "active" && !e.active) return false;
      if (statusFilter === "inactive" && e.active) return false;
      if (!s) return true;
      return (
        e.name.toLowerCase().includes(s) ||
        e.cedula.toLowerCase().includes(s) ||
        e.role_title.toLowerCase().includes(s) ||
        e.phone.toLowerCase().includes(s) ||
        e.email.toLowerCase().includes(s)
      );
    });
  }, [employees, q, statusFilter]);

  const activeList = useMemo(() => employees.filter((e) => e.active), [employees]);
  const totalPayrollUsd = round2(activeList.reduce((s, e) => s + Number(e.salary_usd || 0), 0));
  const totalLoansCreditsUsd = round2(
    activeList.reduce((s, e) => s + employeeLoansPending(e) + employeeCreditsPending(e), 0),
  );
  const totalNetUsd = round2(activeList.reduce((s, e) => s + employeeNetPay(e), 0));
  const filteredNetUsd = round2(list.reduce((s, e) => s + employeeNetPay(e), 0));
  const hasFilters = q.trim().length > 0 || statusFilter !== "active";

  function exportCsv() {
    downloadCsv(`personal-el-nonno-${localDay()}.csv`, [
      [
        "Nombre",
        "Cédula",
        "Cargo",
        "Teléfono",
        "Correo",
        "Estado",
        "Frecuencia",
        "Días libres",
        "Sueldo base $",
        "Préstamos pend. $",
        "Créditos pend. $",
        "Faltas",
        "Neto a pagar $",
        "Observaciones",
      ],
      ...list.map((e) => [
        e.name,
        e.cedula,
        e.role_title,
        e.phone,
        e.email,
        e.active ? "Activo" : "Inactivo",
        PAY_FREQUENCY_LABEL[e.pay_frequency],
        formatRestDays(e.rest_days),
        Number(e.salary_usd || 0),
        employeeLoansPending(e),
        employeeCreditsPending(e),
        e.absences.length,
        employeeNetPay(e),
        e.notes,
      ]),
    ]);
  }

  function printPayroll() {
    const rows = list
      .map((e) => {
        const loans = employeeLoansPending(e);
        const credits = employeeCreditsPending(e);
        const net = employeeNetPay(e);
        return `<tr>
          <td><b>${escapeHtml(e.name)}</b><div class="muted">${escapeHtml(e.cedula || e.phone || "")}</div></td>
          <td>${escapeHtml(e.role_title)}</td>
          <td>${escapeHtml(formatRestDays(e.rest_days))}</td>
          <td class="r">${fmtUsd(e.salary_usd)}</td>
          <td class="r">${fmtUsd(loans)}</td>
          <td class="r">${fmtUsd(credits)}</td>
          <td class="r">${e.absences.length}</td>
          <td class="r"><b>${fmtUsd(net)}</b><div class="muted">${fmtBs(usdToBs(net, rate))}</div></td>
        </tr>`;
      })
      .join("");

    const sumBase = round2(list.reduce((s, e) => s + Number(e.salary_usd || 0), 0));
    const sumLoans = round2(list.reduce((s, e) => s + employeeLoansPending(e), 0));
    const sumCredits = round2(list.reduce((s, e) => s + employeeCreditsPending(e), 0));
    const sumNet = round2(list.reduce((s, e) => s + employeeNetPay(e), 0));

    printHtml(
      `Nómina de personal — ${settings.company_name}`,
      `
      <div class="head">
        <img src="${logo}" alt="" />
        <div>
          <h1>${escapeHtml(settings.company_name)}</h1>
          <div class="muted">Resumen de personal y nómina · ${new Date().toLocaleDateString("es-VE")}</div>
        </div>
      </div>
      <table>
        <thead>
          <tr>
            <th>Empleado</th>
            <th>Cargo</th>
            <th>Días libres</th>
            <th class="r">Sueldo</th>
            <th class="r">Préstamos</th>
            <th class="r">Créditos</th>
            <th class="r">Faltas</th>
            <th class="r">Neto a pagar</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
        <tfoot>
          <tr>
            <th colspan="3">Totales (${list.length} empleados)</th>
            <th class="r">${fmtUsd(sumBase)}</th>
            <th class="r">${fmtUsd(sumLoans)}</th>
            <th class="r">${fmtUsd(sumCredits)}</th>
            <th></th>
            <th class="r tot">${fmtUsd(sumNet)}</th>
          </tr>
        </tfoot>
      </table>
      `,
    );
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        icon={IdCard}
        iconTone="navy"
        title="Personal y nómina"
        subtitle="Fichas individuales de empleados con foto, sueldo, préstamos, créditos, días libres, faltas y observaciones."
        actions={
          <>
            <Button variant="outline" onClick={printPayroll}>
              <Printer className="h-4 w-4" /> Imprimir nómina
            </Button>
            <Button variant="outline" onClick={exportCsv}>
              <Download className="h-4 w-4" /> Exportar CSV
            </Button>
            <Button variant="accent" onClick={() => setEditing("new")}>
              <Plus className="h-4 w-4" /> Nuevo empleado
            </Button>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          tone="panel"
          label="Personal activo"
          value={String(activeList.length)}
          hint={`de ${employees.length} fichas registradas`}
          icon={<Users className="h-4 w-4" />}
        />
        <StatCard
          label="Nómina base"
          value={fmtUsd(totalPayrollUsd)}
          hint={rate > 0 ? fmtBs(usdToBs(totalPayrollUsd, rate)) : "Sueldos base activos"}
          icon={<Wallet className="h-4 w-4" />}
        />
        <StatCard
          tone={totalLoansCreditsUsd > 0 ? "warning" : "default"}
          label="Préstamos y créditos"
          value={fmtUsd(totalLoansCreditsUsd)}
          hint="Descuentos pendientes"
          icon={<Coins className="h-4 w-4" />}
        />
        <StatCard
          tone="success"
          label="Neto estimado"
          value={fmtUsd(totalNetUsd)}
          hint={rate > 0 ? fmtBs(usdToBs(totalNetUsd, rate)) : "Luego de descuentos"}
          icon={<FileText className="h-4 w-4" />}
        />
      </div>

      {/* Unified Ventas-style Team Directory Portal */}
      <section className="overflow-hidden rounded-2xl border bg-card shadow-card">
        <div className="no-scrollbar flex items-end gap-1.5 overflow-x-auto overflow-y-hidden border-b bg-muted/35 px-3 pt-2.5 sm:px-5">
          {(
            [
              { id: "active", label: "Activos", icon: UserCheck, count: statusCounts.active },
              { id: "inactive", label: "Inactivos", icon: UserX, count: statusCounts.inactive },
              { id: "all", label: "Todos", icon: Users, count: statusCounts.all },
            ] as const
          ).map((t) => {
            const TabIcon = t.icon;
            const active = statusFilter === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setStatusFilter(t.id)}
                className={cn(
                  "group relative -mb-px inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-t-xl border px-3.5 py-2.5 text-sm font-semibold transition-all duration-150 sm:px-4",
                  active
                    ? "border-border border-b-card bg-card text-foreground shadow-[0_-1px_0_0_rgba(0,0,0,0.02)]"
                    : "border-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg transition-colors",
                    active
                      ? "bg-panel text-accent"
                      : "bg-muted text-muted-foreground group-hover:text-foreground",
                  )}
                >
                  <TabIcon className="h-3.5 w-3.5" strokeWidth={2.2} />
                </span>
                <span>{t.label}</span>
                <span
                  className={cn(
                    "rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular",
                    active ? "bg-accent text-accent-foreground" : "bg-muted text-foreground",
                  )}
                >
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-2.5 border-b bg-card px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar empleado por nombre, cédula, cargo o teléfono…"
              className="h-10 rounded-xl pl-9 pr-9"
            />
            {q && (
              <button
                type="button"
                onClick={() => setQ("")}
                aria-label="Limpiar búsqueda"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground sm:text-sm">
            <span className="tabular">
              <b className="text-foreground">{list.length}</b>{" "}
              {list.length === 1 ? "empleado" : "empleados"}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-bold text-foreground tabular">{fmtUsd(filteredNetUsd)}</span>
            <span className="hidden text-xs sm:inline">neto</span>
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setQ("");
                  setStatusFilter("active");
                }}
                className="inline-flex items-center gap-1 font-semibold text-foreground hover:underline"
              >
                <RotateCcw className="h-3 w-3" /> Limpiar
              </button>
            )}
          </div>
        </div>

        {list.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <IconBadge icon={IdCard} tone="navy" size="lg" className="mb-3" />
            <p className="text-base font-semibold text-foreground">No hay fichas de personal</p>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              {hasFilters
                ? "Ningún empleado coincide con los filtros actuales."
                : "Registra al equipo de la panadería para llevar control de sueldos, libranzas, préstamos y asistencias."}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {hasFilters && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setQ("");
                    setStatusFilter("active");
                  }}
                >
                  <RotateCcw className="h-4 w-4" /> Limpiar filtros
                </Button>
              )}
              <Button variant="accent" size="sm" onClick={() => setEditing("new")}>
                <Plus className="h-4 w-4" /> Registrar empleado
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid gap-4 p-4 sm:p-5 md:grid-cols-2 xl:grid-cols-3">
            {list.map((emp) => {
              const loans = employeeLoansPending(emp);
              const credits = employeeCreditsPending(emp);
              const net = employeeNetPay(emp);
              return (
                <div
                  key={emp.id}
                  className="flex min-w-0 flex-col justify-between overflow-hidden rounded-xl border bg-background transition-all hover:border-panel/40 hover:bg-card hover:shadow-sm"
                >
                  <div className="p-4">
                    <div className="flex items-start gap-3">
                      {emp.photo ? (
                        <img
                          src={emp.photo}
                          alt={emp.name}
                          className="h-14 w-14 shrink-0 rounded-2xl border object-cover"
                        />
                      ) : (
                        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-panel font-display text-xl font-extrabold text-accent">
                          {initialsFor(emp.name)}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="break-words font-display text-xl font-extrabold uppercase leading-tight tracking-tight text-foreground">
                            {emp.name}
                          </h3>
                          {!emp.active && <Badge variant="muted">Inactivo</Badge>}
                        </div>
                        <p className="mt-1 text-xs font-semibold text-foreground/85">
                          {emp.role_title}
                          <span className="font-normal text-muted-foreground">
                            {" "}
                            · {PAY_FREQUENCY_LABEL[emp.pay_frequency]}
                          </span>
                        </p>
                        {(emp.cedula || emp.phone) && (
                          <p className="mt-1 break-words text-xs text-muted-foreground">
                            {emp.cedula && `CI ${emp.cedula}`}
                            {emp.cedula && emp.phone && " · "}
                            {emp.phone}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border bg-muted/25 p-3 text-xs">
                      <div className="min-w-0">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Sueldo base
                        </p>
                        <p className="mt-0.5 font-display text-lg font-extrabold leading-tight text-foreground tabular">
                          {fmtUsd(emp.salary_usd)}
                        </p>
                      </div>
                      <div className="min-w-0 text-right">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Neto a pagar
                        </p>
                        <p className="mt-0.5 font-display text-lg font-extrabold leading-tight text-success tabular">
                          {fmtUsd(net)}
                        </p>
                        {rate > 0 && (
                          <p className="mt-0.5 text-[10px] leading-tight text-muted-foreground tabular">
                            {fmtBs(usdToBs(net, rate))}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="inline-flex items-center gap-1 rounded-lg bg-muted/60 px-2 py-1 text-muted-foreground">
                        <Clock3 className="h-3 w-3 shrink-0" />
                        <span>
                          Libra: <b className="text-foreground">{formatRestDays(emp.rest_days)}</b>
                        </span>
                      </span>
                      {loans > 0 && <Badge variant="warning">Préstamo {fmtUsd(loans)}</Badge>}
                      {credits > 0 && <Badge variant="warning">Crédito {fmtUsd(credits)}</Badge>}
                      {emp.absences.length > 0 && (
                        <Badge variant="danger">
                          <CalendarX2 className="mr-1 h-3 w-3" />
                          {emp.absences.length} {emp.absences.length === 1 ? "falta" : "faltas"}
                        </Badge>
                      )}
                    </div>

                    {emp.notes && (
                      <p className="mt-2.5 line-clamp-2 rounded-lg border border-dashed bg-muted/20 px-2.5 py-1.5 text-xs leading-relaxed text-muted-foreground">
                        {emp.notes}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t bg-muted/25 px-4 py-2.5">
                    <Button variant="accent" size="sm" onClick={() => setEditing(emp)}>
                      Abrir ficha
                    </Button>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Imprimir ficha"
                        aria-label="Imprimir ficha"
                        onClick={() => printEmployeeFicha(emp, settings, rate)}
                      >
                        <Printer className="h-4 w-4" />
                      </Button>
                      {me?.isAdmin && (
                        <ConfirmButton
                          variant="ghost"
                          size="icon"
                          className="text-destructive"
                          title={`¿Eliminar ficha de ${emp.name}?`}
                          confirmLabel="Eliminar"
                          onConfirm={async () => {
                            try {
                              await removeEmployee.mutateAsync(emp.id);
                              toast.success("Ficha eliminada");
                            } catch (err) {
                              toast.error((err as Error).message);
                              throw err;
                            }
                          }}
                        >
                          <Trash2 className="h-4 w-4" />
                        </ConfirmButton>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <EmployeeFichaDialog
        editing={editing}
        onClose={() => setEditing(null)}
        profiles={profiles}
        settings={settings}
        rate={rate}
        canDelete={!!me?.isAdmin}
      />
    </div>
  );
}
