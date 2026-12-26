import type { ComponentType, ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { IconBadge, type IconTone } from "@/components/app/ModernIcons";
import { cn } from "@/lib/utils";
import { DOC_STATUS } from "@/lib/db";

export function PageHeader({
  title,
  subtitle,
  actions,
  icon,
  iconTone = "navy",
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  icon?: ComponentType<{ className?: string; strokeWidth?: number }>;
  iconTone?: IconTone;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3 sm:mb-6 sm:gap-4">
      <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
        {icon && (
          <IconBadge icon={icon} tone={iconTone} size="lg" className="hidden sm:inline-flex" />
        )}
        <div className="min-w-0">
          <h1 className="page-title break-words">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** White card used for page sections. */
export function Panel({
  title,
  description,
  actions,
  children,
  className,
}: {
  title?: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("min-w-0 rounded-2xl border bg-card p-4 shadow-card sm:p-5", className)}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            {title && <h2 className="section-title">{title}</h2>}
            {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** KPI tile. `tone="panel"` is the dark navy hero tile with an amber figure. */
export function StatCard({
  label,
  value,
  hint,
  tone = "default",
  icon,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "default" | "panel" | "success" | "warning" | "danger";
  icon?: ReactNode;
}) {
  const toneCls = {
    default: "bg-card text-card-foreground",
    panel: "bg-gradient-panel text-panel-foreground border-transparent",
    success: "bg-card text-card-foreground",
    warning: "bg-card text-card-foreground",
    danger: "bg-card text-card-foreground",
  }[tone];
  const valueCls = {
    default: "text-foreground",
    panel: "text-accent",
    success: "text-success",
    warning: "text-warning",
    danger: "text-destructive",
  }[tone];
  const iconBadgeCls = {
    default: "bg-primary/8 text-primary ring-primary/12",
    panel: "bg-accent/20 text-accent ring-accent/30",
    success: "bg-success-soft text-success ring-success/20",
    warning: "bg-warning-soft text-warning ring-warning/25",
    danger: "bg-danger-soft text-destructive ring-destructive/20",
  }[tone];
  return (
    <div className={cn("min-w-0 rounded-2xl border p-4 shadow-card", toneCls)}>
      <div className="flex items-start justify-between gap-2">
        <p
          className={cn(
            "eyebrow leading-tight",
            tone === "panel" ? "text-panel-muted" : "text-muted-foreground",
          )}
        >
          {label}
        </p>
        {icon && (
          <span
            className={cn(
              "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset",
              iconBadgeCls,
            )}
          >
            {icon}
          </span>
        )}
      </div>
      <p
        className={cn(
          "mt-1.5 break-words font-display text-xl font-extrabold leading-tight tabular sm:text-2xl xl:text-[1.75rem]",
          valueCls,
        )}
      >
        {value}
      </p>
      {hint && (
        <p
          className={cn(
            "mt-1 text-xs leading-snug",
            tone === "panel" ? "text-panel-muted" : "text-muted-foreground",
          )}
        >
          {hint}
        </p>
      )}
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const s = DOC_STATUS[status] ?? { label: status, tone: "muted" as const };
  return <Badge variant={s.tone}>{s.label}</Badge>;
}

export function EmptyState({
  icon,
  title,
  action,
  className,
  children,
}: {
  icon?: ReactNode;
  title: string;
  action?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-2xl border border-dashed bg-muted/35 px-6 py-12 text-center",
        className,
      )}
    >
      {icon && (
        <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-card text-primary shadow-card ring-1 ring-inset ring-border">
          {icon}
        </div>
      )}
      <p className="font-semibold text-foreground">{title}</p>
      {children && <div className="mt-1 max-w-md text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

/** Segmented control used for tabs/filters (Detal/Mayor, Hoy/Ayer, etc). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
  className?: string;
}) {
  return (
    <div
      className={cn(
        "no-scrollbar inline-flex max-w-full items-center gap-1 overflow-x-auto overflow-y-hidden rounded-xl border bg-muted/75 p-1 sm:flex-wrap",
        className,
      )}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn(
            "shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-all duration-150 sm:text-sm",
            value === o.value
              ? "bg-panel text-panel-foreground shadow-sm"
              : "text-muted-foreground hover:bg-card/60 hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Minimalist underline tab bar shared across modules for consistent calm navigation. */
export function UnderlineTabs<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: {
    value: T;
    label: ReactNode;
    count?: number | undefined;
    icon?: ComponentType<{ className?: string }>;
  }[];
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "no-scrollbar flex max-w-full items-center gap-5 overflow-x-auto overflow-y-hidden border-b border-border/70 px-4 sm:px-5",
        className,
      )}
    >
      {options.map((o) => {
        const active = value === o.value;
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.value)}
            className={cn(
              "relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 py-3 text-sm transition-colors",
              active
                ? "border-accent font-semibold text-foreground"
                : "border-transparent font-medium text-muted-foreground hover:text-foreground",
            )}
          >
            {Icon && (
              <Icon
                className={cn(
                  "h-4 w-4 shrink-0",
                  active ? "text-foreground" : "text-muted-foreground",
                )}
              />
            )}
            <span>{o.label}</span>
            {o.count !== undefined && o.count > 0 && (
              <span
                className={cn(
                  "text-xs tabular",
                  active
                    ? "font-semibold text-accent-foreground/80 dark:text-accent"
                    : "font-normal text-muted-foreground",
                )}
              >
                {o.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function PageLoading() {
  return (
    <div className="flex h-64 items-center justify-center text-muted-foreground">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-accent border-t-transparent" />
    </div>
  );
}
