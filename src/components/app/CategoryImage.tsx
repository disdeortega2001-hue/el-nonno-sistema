import type { Category } from "@/lib/db";
import { cn } from "@/lib/utils";

export type CategoryIconKey =
  | "charcuteria"
  | "congelados"
  | "envases"
  | "panaderia"
  | "viveres"
  | "bebidas"
  | "lacteos"
  | "limpieza";

export const CATEGORY_ICON_META: Record<
  CategoryIconKey,
  {
    label: string;
    bg: string;
    ink: string;
    accent: string;
    ring: string;
  }
> = {
  charcuteria: {
    label: "Charcutería",
    bg: "bg-rose-500/[0.08]",
    ink: "text-rose-700",
    accent: "text-amber-500",
    ring: "ring-rose-500/20",
  },
  congelados: {
    label: "Congelados",
    bg: "bg-sky-500/[0.08]",
    ink: "text-sky-700",
    accent: "text-cyan-500",
    ring: "ring-sky-500/20",
  },
  envases: {
    label: "Envases",
    bg: "bg-emerald-500/[0.08]",
    ink: "text-emerald-700",
    accent: "text-teal-500",
    ring: "ring-emerald-500/20",
  },
  panaderia: {
    label: "Panadería",
    bg: "bg-amber-500/[0.11]",
    ink: "text-amber-800",
    accent: "text-orange-500",
    ring: "ring-amber-500/25",
  },
  viveres: {
    label: "Víveres",
    bg: "bg-slate-900/[0.06]",
    ink: "text-slate-800",
    accent: "text-amber-500",
    ring: "ring-slate-900/15",
  },
  bebidas: {
    label: "Bebidas",
    bg: "bg-indigo-500/[0.08]",
    ink: "text-indigo-700",
    accent: "text-amber-500",
    ring: "ring-indigo-500/20",
  },
  lacteos: {
    label: "Lácteos",
    bg: "bg-blue-500/[0.08]",
    ink: "text-blue-700",
    accent: "text-sky-500",
    ring: "ring-blue-500/20",
  },
  limpieza: {
    label: "Limpieza",
    bg: "bg-teal-500/[0.08]",
    ink: "text-teal-700",
    accent: "text-emerald-500",
    ring: "ring-teal-500/20",
  },
};

/** Backwards-compatible map of built-in category keys for Configuración selects. */
export const BUILTIN_CATEGORY_IMAGES: Record<CategoryIconKey, string> = {
  charcuteria: "Charcutería",
  congelados: "Congelados",
  envases: "Envases / Desechables",
  panaderia: "Panadería",
  viveres: "Víveres",
  bebidas: "Bebidas",
  lacteos: "Lácteos",
  limpieza: "Limpieza",
};

function inferCategoryKey(
  cat: Pick<Category, "image_key" | "name"> | null | undefined,
): CategoryIconKey | null {
  if (!cat) return null;
  if (cat.image_key && cat.image_key in CATEGORY_ICON_META) {
    return cat.image_key as CategoryIconKey;
  }
  const name = (cat.name ?? "").toLowerCase();
  if (/charcut|jam[oó]n|queso|embut|salchich|mortad/.test(name)) return "charcuteria";
  if (/congel|hielo|helad|nugget|papa|pollo|carne/.test(name)) return "congelados";
  if (/envase|desech|vaso|bolsa|bandeja|empaque|tapa/.test(name)) return "envases";
  if (/pan|boller|harina|repost|gallet|torta/.test(name)) return "panaderia";
  if (/bebida|refresc|jugo|agua|cervez|caf[eé]/.test(name)) return "bebidas";
  if (/l[aá]cteo|leche|yogur|mantequ/.test(name)) return "lacteos";
  if (/limp|jab[oó]n|cloro|deterg/.test(name)) return "limpieza";
  if (/v[ií]vere|grano|aceite|pasta|arroz|salsa|condim/.test(name)) return "viveres";
  return null;
}

export function categoryStyleMeta(cat: Pick<Category, "image_key" | "name"> | null | undefined) {
  const key = inferCategoryKey(cat);
  if (!key) {
    return {
      key: null,
      bg: "bg-muted/80",
      ink: "text-foreground",
      accent: "text-amber-500",
      ring: "ring-border",
    };
  }
  return { key, ...CATEGORY_ICON_META[key] };
}

export function categoryImageSrc(
  cat: Pick<Category, "image_url" | "image_key"> | null | undefined,
): string | null {
  if (!cat) return null;
  if (cat.image_url) return cat.image_url;
  return null;
}

function CategoryVectorGlyph({
  iconKey,
  accentCls,
  className,
}: {
  iconKey: CategoryIconKey;
  accentCls: string;
  className?: string;
}) {
  switch (iconKey) {
    case "charcuteria":
      return (
        <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
          {/* Cheese wedge duotone */}
          <path
            d="M5 18.5 18.5 7.5a2 2 0 0 1 2.7.2L27 14v9.5a2.5 2.5 0 0 1-2.5 2.5H7.5A2.5 2.5 0 0 1 5 23.5v-5Z"
            className={accentCls}
            fill="currentColor"
            fillOpacity="0.28"
          />
          <path
            d="M5 18.5 19.2 7.2a1.8 1.8 0 0 1 2.5.3L27 14H6.5A1.5 1.5 0 0 1 5 18.5Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M5 18.5v5A2.5 2.5 0 0 0 7.5 26h17a2.5 2.5 0 0 0 2.5-2.5V14"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <circle cx="12.5" cy="20.5" r="1.6" fill="currentColor" />
          <circle cx="19.5" cy="18.5" r="1.3" fill="currentColor" />
          <circle cx="21.5" cy="22.5" r="1" fill="currentColor" />
        </svg>
      );
    case "congelados":
      return (
        <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
          {/* Modern frost hexagon & crystal */}
          <polygon
            points="16,4 26.5,10 26.5,22 16,28 5.5,22 5.5,10"
            className={accentCls}
            fill="currentColor"
            fillOpacity="0.25"
          />
          <path
            d="M16 4v24M5.6 10l20.8 12M26.4 10 5.6 22"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M12.5 7.5 16 10.5l3.5-3M12.5 24.5 16 21.5l3.5 3M7.5 14l4-1-1-4M24.5 18l-4 1 1 4"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="16" cy="16" r="2.2" fill="currentColor" />
        </svg>
      );
    case "envases":
      return (
        <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
          {/* Modern takeaway tray + cup */}
          <rect
            x="5"
            y="12"
            width="22"
            height="14"
            rx="3.5"
            className={accentCls}
            fill="currentColor"
            fillOpacity="0.26"
          />
          <path
            d="M7 9.5A2.5 2.5 0 0 1 9.5 7h13A2.5 2.5 0 0 1 25 9.5V12H7V9.5Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M5 12h22l-1.7 11.4a2.8 2.8 0 0 1-2.8 2.4H9.5a2.8 2.8 0 0 1-2.8-2.4L5 12Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path d="M11.5 17.5h9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case "panaderia":
      return (
        <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
          {/* Modern artisan loaf / croissant */}
          <path
            d="M4.5 20.5c0-6.2 5-11 11.5-11s11.5 4.8 11.5 11a3.5 3.5 0 0 1-3.5 3.5H8a3.5 3.5 0 0 1-3.5-3.5Z"
            className={accentCls}
            fill="currentColor"
            fillOpacity="0.28"
          />
          <path
            d="M4.5 20.5c0-6.2 5-11 11.5-11s11.5 4.8 11.5 11a3.5 3.5 0 0 1-3.5 3.5H8a3.5 3.5 0 0 1-3.5-3.5Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M11 13.5c1.2 1.8 1.4 3.5.7 5.5M16 12.2c1 2 1 3.8.2 6.2M21 13.5c.8 1.7.7 3.3-.2 5.2"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </svg>
      );
    case "viveres":
      return (
        <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
          {/* Modern grocery basket + jar */}
          <path
            d="M6.5 14h19l-2 11a2.5 2.5 0 0 1-2.5 2H11a2.5 2.5 0 0 1-2.5-2l-2-11Z"
            className={accentCls}
            fill="currentColor"
            fillOpacity="0.26"
          />
          <path
            d="M4.5 14h23M10.5 14l3-7M21.5 14l-3-7"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M6.5 14 8.5 25a2.5 2.5 0 0 0 2.5 2h10a2.5 2.5 0 0 0 2.5-2l2-11"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M12.5 18.5v4.5M16 18.5v4.5M19.5 18.5v4.5"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </svg>
      );
    case "bebidas":
      return (
        <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
          <path
            d="M12 6h8v3.5l2.5 3.5V25a2.5 2.5 0 0 1-2.5 2h-8A2.5 2.5 0 0 1 9.5 25V13L12 9.5V6Z"
            className={accentCls}
            fill="currentColor"
            fillOpacity="0.26"
          />
          <path
            d="M12 5h8v4.2l2.5 3.8V25a2.5 2.5 0 0 1-2.5 2h-8A2.5 2.5 0 0 1 9.5 25V13L12 9.2V5Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M10 16.5h12M10 21.5h12"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      );
    case "lacteos":
      return (
        <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
          <path
            d="M9 12.5h14V25a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2V12.5Z"
            className={accentCls}
            fill="currentColor"
            fillOpacity="0.26"
          />
          <path
            d="M11.5 5h9L23 12.5V25a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2V12.5L11.5 5Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path d="M9.5 12.5h13" stroke="currentColor" strokeWidth="2" />
          <path
            d="M16 16.5c1.8 2 2.5 3.3 2.5 4.4a2.5 2.5 0 0 1-5 0c0-1.1.7-2.4 2.5-4.4Z"
            fill="currentColor"
          />
        </svg>
      );
    case "limpieza":
      return (
        <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
          <path
            d="M12 12h8l2.5 4.5V25a2.5 2.5 0 0 1-2.5 2h-8a2.5 2.5 0 0 1-2.5-2v-8.5L12 12Z"
            className={accentCls}
            fill="currentColor"
            fillOpacity="0.26"
          />
          <path
            d="M13 6h7l1.5 2.5H15V12h5l2.5 4.5V25a2.5 2.5 0 0 1-2.5 2h-8a2.5 2.5 0 0 1-2.5-2v-8.5L12 12h3V8.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M24.5 7.5v3M23 9h3"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}

/**
 * Modern duotone category visual.
 * - `variant="tile"`: soft tinted squircle/medallion with duotone vector artwork.
 * - `variant="chip"`: clean inline icon for compact tabs and category pills.
 */
export function CategoryImage({
  category,
  className,
  variant = "tile",
}: {
  category: Pick<Category, "image_url" | "image_key" | "name"> | null | undefined;
  className?: string;
  variant?: "tile" | "chip";
}) {
  if (category?.image_url) {
    return (
      <img
        src={category.image_url}
        alt={category.name || ""}
        referrerPolicy="no-referrer"
        className={cn("object-cover", variant === "chip" ? "rounded" : "rounded-xl", className)}
        loading="lazy"
      />
    );
  }

  const meta = categoryStyleMeta(category);

  if (variant === "chip") {
    return meta.key ? (
      <span className={cn("inline-flex items-center justify-center", meta.ink, className)}>
        <CategoryVectorGlyph iconKey={meta.key} accentCls={meta.accent} className="h-full w-full" />
      </span>
    ) : (
      <span
        className={cn(
          "inline-flex items-center justify-center rounded bg-muted font-display text-[11px] font-extrabold text-foreground",
          className,
        )}
      >
        {category?.name?.charAt(0).toUpperCase() ?? "?"}
      </span>
    );
  }

  return (
    <div
      className={cn(
        "relative flex items-center justify-center overflow-hidden rounded-xl ring-1 ring-inset",
        meta.bg,
        meta.ink,
        meta.ring,
        className,
      )}
    >
      {meta.key ? (
        <CategoryVectorGlyph
          iconKey={meta.key}
          accentCls={meta.accent}
          className="h-[64%] w-[64%]"
        />
      ) : (
        <span className="font-display text-lg font-extrabold uppercase">
          {category?.name?.charAt(0) ?? "?"}
        </span>
      )}
    </div>
  );
}
