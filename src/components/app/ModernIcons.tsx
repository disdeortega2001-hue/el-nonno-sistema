import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type IconTone = "navy" | "amber" | "success" | "info" | "warning" | "danger" | "muted";

const TONE_CLASSES: Record<IconTone, string> = {
  navy: "bg-primary/10 text-primary ring-primary/15",
  amber: "bg-accent/20 text-accent-foreground ring-accent/35",
  success: "bg-success-soft text-success ring-success/20",
  info: "bg-info-soft text-info ring-info/20",
  warning: "bg-warning-soft text-warning ring-warning/25",
  danger: "bg-danger-soft text-destructive ring-destructive/20",
  muted: "bg-muted text-muted-foreground ring-border",
};

/**
 * Modern duotone squircle container for dashboard KPIs, payment methods,
 * empty states, and section rows.
 */
export function IconBadge({
  icon: Icon,
  tone = "muted",
  size = "md",
  className,
  children,
}: {
  icon?: ComponentType<{ className?: string; strokeWidth?: number }>;
  tone?: IconTone;
  size?: "sm" | "md" | "lg";
  className?: string;
  children?: ReactNode;
}) {
  const sizeCls =
    size === "sm"
      ? "h-7 w-7 rounded-lg"
      : size === "lg"
        ? "h-12 w-12 rounded-2xl"
        : "h-9 w-9 rounded-xl";
  const iconCls = size === "sm" ? "h-3.5 w-3.5" : size === "lg" ? "h-6 w-6" : "h-4 w-4";

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center ring-1 ring-inset transition-colors",
        sizeCls,
        TONE_CLASSES[tone],
        className,
      )}
    >
      {Icon ? <Icon className={iconCls} strokeWidth={2.15} /> : children}
    </span>
  );
}

/**
 * Sidebar & mobile drawer navigation medallion with clean duotone depth.
 */
export function NavIcon({
  icon: Icon,
  active,
}: {
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  active: boolean;
}) {
  return (
    <span
      className={cn(
        "relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-all duration-150",
        active
          ? "bg-sidebar-primary-foreground/15 text-sidebar-primary-foreground ring-1 ring-sidebar-primary-foreground/20"
          : "bg-sidebar-accent/70 text-sidebar-primary/85 group-hover:bg-sidebar-accent group-hover:text-sidebar-primary",
      )}
    >
      <Icon className="h-4 w-4" strokeWidth={active ? 2.3 : 2} />
    </span>
  );
}
