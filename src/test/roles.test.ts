import { describe, expect, it } from "vitest";
import {
  packSettingsNote,
  packSettingsProfiles,
  unpackSettingsNote,
  unpackSettingsProfiles,
} from "@/lib/meta";
import {
  canAccessRoute,
  canAccessRouteWithProfile,
  defaultRouteForDefinition,
  defaultRouteForProfile,
  effectiveBaseRole,
  getAvailableProfiles,
  getPermissions,
  getPermissionsForProfile,
  PROFILE_INFO,
  resolveProfileDefinition,
  resolveUserProfile,
} from "@/lib/roles";
import {
  formatCloudUserIdentifier,
  normalizeCloudLoginIdentifier,
  PRESET_CLOUD_TEAM_USERS,
  PRIMARY_CLOUD_ADMIN_EMAIL,
} from "@/lib/firebase-db";

describe("Settings profile metadata packing", () => {
  it("packs and unpacks vendedor assignments without altering the footer note", () => {
    const packed = packSettingsNote("Precios sujetos a cambio.", {
      "user-1": "vendedor",
      "user-2": "empleado",
      "user-3": "vendedor",
    });
    const out = unpackSettingsNote(packed);
    expect(out.note).toBe("Precios sujetos a cambio.");
    expect(out.userProfiles).toEqual({
      "user-1": "vendedor",
      "user-3": "vendedor",
    });
  });

  it("omits metadata tag when no vendedor profiles exist", () => {
    const packed = packSettingsNote("Envíos gratis en la zona.", {});
    expect(packed).toBe("Envíos gratis en la zona.");
    expect(unpackSettingsNote(packed)).toEqual({
      note: "Envíos gratis en la zona.",
      userProfiles: {},
    });
  });

  it("packs and unpacks custom profiles and disabled built-in profiles without breaking unpackSettingsNote", () => {
    const packed = packSettingsProfiles("Precios sujetos a cambio.", {
      userProfiles: { u1: "cajero_tarde", u2: "vendedor" },
      customProfiles: [
        {
          id: "cajero_tarde",
          label: "Cajero Tarde",
          description: "Caja y mostrador",
          routes: ["/mostrador", "/caja", "/clientes"],
          canModifyCatalog: false,
          canReserveOrders: true,
          canCollectDebt: true,
          canVoidOrCancelDocs: false,
          canViewCosts: false,
        },
      ],
      disabledProfiles: ["vendedor"],
    });

    const compat = unpackSettingsNote(packed);
    expect(compat.note).toBe("Precios sujetos a cambio.");
    expect(compat.userProfiles).toEqual({ u1: "cajero_tarde", u2: "vendedor" });

    const full = unpackSettingsProfiles(packed);
    expect(full.note).toBe("Precios sujetos a cambio.");
    expect(full.disabledProfiles).toEqual(["vendedor"]);
    expect(full.customProfiles).toHaveLength(1);
    expect(full.customProfiles[0]?.label).toBe("Cajero Tarde");
    expect(full.customProfiles[0]?.canCollectDebt).toBe(true);
  });

  it("rejects profile configs that exceed 4000 characters", () => {
    const oversized = Array.from({ length: 20 }, (_, i) => ({
      id: `perfil_${i}`,
      label: `Perfil Extenso Número ${i}`,
      description: "Descripción larga para probar el límite de almacenamiento en settings.",
      routes: ["/mostrador", "/ventas", "/clientes", "/productos", "/inventario", "/caja"],
      canModifyCatalog: true,
      canReserveOrders: true,
      canCollectDebt: true,
      canVoidOrCancelDocs: true,
      canViewCosts: true,
    }));
    expect(() =>
      packSettingsProfiles("Nota larga", {
        userProfiles: {},
        customProfiles: oversized,
        disabledProfiles: [],
      }),
    ).toThrow(/límite/i);
  });
});

describe("Role resolution & route/action permissions", () => {
  it("exposes strictly the three authorized roles: Directivo, Administrador, and Vendedor", () => {
    expect(PROFILE_INFO.admin.label).toBe("Directivo");
    expect(PROFILE_INFO.admin.badge).toBe("Directivo");
    expect(PROFILE_INFO.empleado.label).toBe("Administrador");
    expect(PROFILE_INFO.empleado.badge).toBe("Administrador");
    expect(PROFILE_INFO.vendedor.label).toBe("Vendedor");
    expect(PROFILE_INFO.vendedor.badge).toBe("Vendedor");
  });

  it("resolves admin (Directivo), vendedor, and empleado (Administrador) accurately", () => {
    const map = { u1: "vendedor" };
    expect(resolveUserProfile("u1", true, map)).toBe("admin");
    expect(resolveUserProfile("u1", false, map)).toBe("vendedor");
    expect(resolveUserProfile("u2", false, map)).toBe("empleado");
  });

  it("restricts vendedor strictly to price list, selling, quoting, and read-only products", () => {
    expect(defaultRouteForProfile("vendedor")).toBe("/mostrador");
    expect(defaultRouteForProfile("empleado")).toBe("/inicio");

    expect(canAccessRoute("vendedor", "/mostrador")).toBe(true);
    expect(canAccessRoute("vendedor", "/ventas")).toBe(true);
    expect(canAccessRoute("vendedor", "/ventas/nuevo")).toBe(true);
    expect(canAccessRoute("vendedor", "/lista-precios")).toBe(true);
    expect(canAccessRoute("vendedor", "/productos")).toBe(true);

    for (const blocked of [
      "/inicio",
      "/por-cobrar",
      "/caja",
      "/inventario",
      "/compras",
      "/compras/nueva",
      "/clientes",
      "/personal",
      "/reportes",
    ]) {
      expect(canAccessRoute("vendedor", blocked)).toBe(false);
      expect(canAccessRoute("empleado", blocked)).toBe(true);
      expect(canAccessRoute("admin", blocked)).toBe(true);
    }

    expect(canAccessRoute("vendedor", "/configuracion")).toBe(false);
    expect(canAccessRoute("empleado", "/configuracion")).toBe(false);
    expect(canAccessRoute("admin", "/configuracion")).toBe(true);

    const p = getPermissions("vendedor");
    expect(p.canModifyCatalog).toBe(false);
    expect(p.canModifySettings).toBe(false);
    expect(p.canVoidOrCancelDocs).toBe(false);
    expect(p.canReserveOrders).toBe(false);
    expect(p.canCollectDebt).toBe(false);
    expect(p.canViewCosts).toBe(false);

    expect(getPermissions("empleado").canModifySettings).toBe(false);
    expect(getPermissions("admin").canModifySettings).toBe(true);
  });

  it("supports custom profiles, disabled built-in profiles, and resolves effectiveBaseRole cleanly", () => {
    const settingsLike = {
      userProfiles: { u1: "panadero_inv", u2: "vendedor" },
      customProfiles: [
        {
          id: "panadero_inv",
          label: "Encargado Almacén",
          description: "Solo inventario y compras",
          routes: ["/inventario", "/compras", "/productos"],
          canModifyCatalog: true,
          canReserveOrders: false,
          canCollectDebt: false,
          canVoidOrCancelDocs: false,
          canViewCosts: true,
        },
      ],
      disabledProfiles: ["vendedor"],
    };

    const available = getAvailableProfiles(settingsLike);
    expect(available.map((x) => x.id)).toEqual(["admin", "empleado", "panadero_inv"]);

    const customDef = resolveProfileDefinition("u1", false, settingsLike);
    expect(customDef.label).toBe("Encargado Almacén");
    expect(effectiveBaseRole(customDef)).toBe("empleado");
    expect(defaultRouteForDefinition(customDef)).toBe("/inventario");
    expect(canAccessRouteWithProfile(customDef, "/inventario")).toBe(true);
    expect(canAccessRouteWithProfile(customDef, "/configuracion")).toBe(false);
    expect(canAccessRouteWithProfile(customDef, "/caja")).toBe(false);

    const perms = getPermissionsForProfile(customDef);
    expect(perms.canModifyCatalog).toBe(true);
    expect(perms.canViewCosts).toBe(true);
    expect(perms.canCollectDebt).toBe(false);
    expect(perms.canManageUsers).toBe(false);

    // User whose assigned profile ("vendedor") was deleted/disabled falls back cleanly to empleado
    const fallbackDef = resolveProfileDefinition("u2", false, settingsLike);
    expect(fallbackDef.id).toBe("empleado");
  });

  it("maps cloud owner alias and preset team users cleanly", () => {
    expect(normalizeCloudLoginIdentifier("admin")).toEqual({
      email: PRIMARY_CLOUD_ADMIN_EMAIL,
      isUsernameAlias: false,
      usernameLabel: "admin",
    });
    expect(normalizeCloudLoginIdentifier("admin angela").email).toBe("angela@elnonno.cloud");
    expect(normalizeCloudLoginIdentifier("admin luis").email).toBe("luis@elnonno.cloud");
    expect(normalizeCloudLoginIdentifier("vendedor").email).toBe("vendedor@elnonno.cloud");
    expect(formatCloudUserIdentifier(PRIMARY_CLOUD_ADMIN_EMAIL)).toBe("Usuario: admin (Principal)");
    expect(PRESET_CLOUD_TEAM_USERS.map((u) => [u.username, u.profile])).toEqual([
      ["angela", "admin"],
      ["luis", "admin"],
      ["vendedor", "vendedor"],
    ]);
  });
});
