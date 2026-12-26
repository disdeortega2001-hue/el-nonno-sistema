import type { StoredProfileMeta } from "./meta";

export type UserProfileKind = "admin" | "empleado" | "vendedor";
export type AssignedNonAdminProfile = Exclude<UserProfileKind, "admin">;

export const MODULE_OPTIONS = [
  { prefix: "/inicio", label: "Inicio (resumen del día)" },
  { prefix: "/mostrador", label: "Mostrador (caja rápida)" },
  { prefix: "/ventas", label: "Ventas y por cobrar" },
  { prefix: "/caja", label: "Caja del día" },
  { prefix: "/productos", label: "Productos, lista de precios e inventario" },
  { prefix: "/compras", label: "Compras, por pagar y proveedores" },
  { prefix: "/clientes", label: "Clientes" },
  { prefix: "/personal", label: "Personal y nómina" },
  { prefix: "/reportes", label: "Reportes" },
] as const;

export interface ProfileDefinition extends StoredProfileMeta {
  badge: string;
  builtin?: boolean;
  protected?: boolean;
}

export const PROFILE_INFO: Record<
  UserProfileKind,
  { label: string; badge: string; description: string }
> = {
  admin: {
    label: "Directivo",
    badge: "Directivo",
    description:
      "Acceso total: dirección, configuración, tasa BCV, aprobar usuarios, asignar perfiles y respaldos.",
  },
  empleado: {
    label: "Administrador",
    badge: "Administrador",
    description:
      "Gestión operativa: ventas, caja del día, por cobrar, inventario, compras, por pagar, clientes y reportes.",
  },
  vendedor: {
    label: "Vendedor",
    badge: "Vendedor",
    description:
      "Solo mostrador, ventas/cotizaciones, lista de precios y consulta de existencias (sin costos ni configuración).",
  },
};

const ALL_OPERATOR_ROUTES = [
  ...MODULE_OPTIONS.map((m) => m.prefix),
  "/por-cobrar",
  "/lista-precios",
  "/por-pagar",
];
const VENDEDOR_ALLOWED_PREFIXES = [
  "/mostrador",
  "/ventas",
  "/lista-precios",
  "/productos",
] as const;

export const BUILTIN_PROFILES: Record<UserProfileKind, ProfileDefinition> = {
  admin: {
    id: "admin",
    label: PROFILE_INFO.admin.label,
    badge: PROFILE_INFO.admin.badge,
    description: PROFILE_INFO.admin.description,
    builtin: true,
    protected: true,
    routes: [...ALL_OPERATOR_ROUTES, "/configuracion"],
    canModifyCatalog: true,
    canReserveOrders: true,
    canCollectDebt: true,
    canVoidOrCancelDocs: true,
    canViewCosts: true,
  },
  empleado: {
    id: "empleado",
    label: PROFILE_INFO.empleado.label,
    badge: PROFILE_INFO.empleado.badge,
    description: PROFILE_INFO.empleado.description,
    builtin: true,
    routes: [...ALL_OPERATOR_ROUTES],
    canModifyCatalog: true,
    canReserveOrders: true,
    canCollectDebt: true,
    canVoidOrCancelDocs: true,
    canViewCosts: true,
  },
  vendedor: {
    id: "vendedor",
    label: PROFILE_INFO.vendedor.label,
    badge: PROFILE_INFO.vendedor.badge,
    description: PROFILE_INFO.vendedor.description,
    builtin: true,
    routes: [...VENDEDOR_ALLOWED_PREFIXES],
    canModifyCatalog: false,
    canReserveOrders: false,
    canCollectDebt: false,
    canVoidOrCancelDocs: false,
    canViewCosts: false,
  },
};

export interface ProfileSettingsLike {
  userProfiles?: Record<string, string> | null;
  customProfiles?: StoredProfileMeta[] | null;
  disabledProfiles?: string[] | null;
}

/** Returns all active profiles (Directivo always first, then active built-ins and custom profiles). */
export function getAvailableProfiles(settings?: ProfileSettingsLike | null): ProfileDefinition[] {
  const disabled = new Set(settings?.disabledProfiles ?? []);
  const customMap = new Map<string, StoredProfileMeta>();
  for (const cp of settings?.customProfiles ?? []) {
    if (cp.id && cp.id !== "admin") customMap.set(cp.id, cp);
  }

  const list: ProfileDefinition[] = [BUILTIN_PROFILES.admin];

  for (const key of ["empleado", "vendedor"] as const) {
    if (disabled.has(key)) continue;
    const override = customMap.get(key);
    if (override) {
      list.push({
        ...override,
        badge: override.label,
        builtin: true,
      });
      customMap.delete(key);
    } else {
      list.push(BUILTIN_PROFILES[key]);
    }
  }

  for (const cp of customMap.values()) {
    list.push({
      ...cp,
      badge: cp.label,
      builtin: false,
    });
  }

  return list;
}

/** Maps a profile definition to the underlying security tier required by Firestore rules. */
export function effectiveBaseRole(def: ProfileDefinition): UserProfileKind {
  if (def.id === "admin") return "admin";
  const routesOnlySeller = def.routes.every((r) =>
    VENDEDOR_ALLOWED_PREFIXES.some((prefix) => r === prefix || r.startsWith(prefix + "/")),
  );
  if (
    routesOnlySeller &&
    !def.canModifyCatalog &&
    !def.canReserveOrders &&
    !def.canCollectDebt &&
    !def.canVoidOrCancelDocs
  ) {
    return "vendedor";
  }
  return "empleado";
}

export function resolveProfileDefinition(
  userId: string,
  isAdmin: boolean,
  settings?: ProfileSettingsLike | null,
): ProfileDefinition {
  if (isAdmin) return BUILTIN_PROFILES.admin;
  const available = getAvailableProfiles(settings).filter((p) => p.id !== "admin");
  const assignedId = settings?.userProfiles?.[userId];
  if (assignedId) {
    const matched = available.find((p) => p.id === assignedId);
    if (matched) return matched;
  }
  const empleadoActive = available.find((p) => p.id === "empleado");
  if (empleadoActive) return empleadoActive;
  return available[0] ?? BUILTIN_PROFILES.empleado;
}

export function resolveUserProfile(
  userId: string,
  isAdmin: boolean,
  userProfiles?: Record<string, string> | null,
  settings?: ProfileSettingsLike | null,
): UserProfileKind {
  if (isAdmin) return "admin";
  if (settings) {
    return effectiveBaseRole(resolveProfileDefinition(userId, false, settings));
  }
  if (userProfiles && userProfiles[userId] === "vendedor") return "vendedor";
  return "empleado";
}

export function defaultRouteForDefinition(def: ProfileDefinition): string {
  if (canAccessRouteWithProfile(def, "/inicio")) return "/inicio";
  if (canAccessRouteWithProfile(def, "/mostrador")) return "/mostrador";
  return def.routes[0] || "/mostrador";
}

export function defaultRouteForProfile(role: UserProfileKind): "/inicio" | "/mostrador" {
  return role === "vendedor" ? "/mostrador" : "/inicio";
}

export function canAccessRouteWithProfile(def: ProfileDefinition, pathname: string): boolean {
  if (pathname === "/configuracion" || pathname.startsWith("/configuracion/")) {
    return def.id === "admin";
  }
  if (def.id === "admin") return true;
  if (pathname === "/inventario" || pathname.startsWith("/inventario/")) {
    const canManageInv = def.canModifyCatalog || def.canViewCosts;
    return def.routes.some(
      (prefix) =>
        prefix === "/inventario" ||
        (canManageInv && prefix === "/productos") ||
        pathname === prefix ||
        pathname.startsWith(prefix + "/"),
    );
  }
  if (pathname === "/por-cobrar" || pathname.startsWith("/por-cobrar/")) {
    return def.routes.some(
      (prefix) => prefix === "/por-cobrar" || (def.canCollectDebt && prefix === "/ventas"),
    );
  }
  if (pathname === "/por-pagar" || pathname.startsWith("/por-pagar/")) {
    return def.routes.some((prefix) => prefix === "/por-pagar" || prefix === "/compras");
  }
  if (pathname === "/lista-precios" || pathname.startsWith("/lista-precios/")) {
    return def.routes.some((prefix) => prefix === "/lista-precios" || prefix === "/productos");
  }
  return def.routes.some((prefix) => pathname === prefix || pathname.startsWith(prefix + "/"));
}

export function canAccessRoute(role: UserProfileKind, pathname: string): boolean {
  return canAccessRouteWithProfile(BUILTIN_PROFILES[role], pathname);
}

export function getPermissionsForProfile(def: ProfileDefinition) {
  const baseRole = effectiveBaseRole(def);
  const isAdmin = def.id === "admin";
  const isVendedor = baseRole === "vendedor";
  return {
    role: baseRole,
    profileId: def.id,
    profileLabel: def.label,
    isAdmin,
    isVendedor,
    canManageUsers: isAdmin,
    canModifyCatalog: isAdmin || def.canModifyCatalog,
    canModifySettings: isAdmin,
    canVoidOrCancelDocs: isAdmin || def.canVoidOrCancelDocs,
    canReserveOrders: isAdmin || def.canReserveOrders,
    canCollectDebt: isAdmin || def.canCollectDebt,
    canViewCosts: isAdmin || def.canViewCosts,
  };
}

export function getPermissions(role: UserProfileKind) {
  return getPermissionsForProfile(BUILTIN_PROFILES[role]);
}
