import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { EmployeeRecord } from "./employees";
import {
  packProductPresentations,
  packSettingsNote,
  packSettingsProfiles,
  unpackProductPresentations,
  unpackSettingsNote,
  unpackSettingsProfiles,
} from "./meta";
import {
  effectiveBaseRole,
  getAvailableProfiles,
  resolveProfileDefinition,
  type UserProfileKind,
} from "./roles";

const STORAGE_KEY = "el_nonno_local_db_v1";
const SESSION_KEY = "el_nonno_local_session_v1";

type TableName = keyof Database["public"]["Tables"];
type AnyRow = Record<string, unknown>;

/**
 * Cuentas de prueba con contraseña fija. Solo existen en desarrollo: en el build
 * de producción la lista queda vacía y ninguna clave conocida llega al navegador.
 */
const DEV_SEED_ACCOUNTS = [
  {
    id: "00000000-0000-4000-8000-000000000011",
    email: "angela@elnonno.com",
    password: "angela123",
    fullName: "Angela",
    roleTitle: "Directivo",
    profile: "admin" as const,
  },
  {
    id: "00000000-0000-4000-8000-000000000012",
    email: "sorangel@elnonno.com",
    password: "sorangel123",
    fullName: "Sorangel",
    roleTitle: "Administrador",
    profile: "empleado" as const,
  },
  {
    id: "00000000-0000-4000-8000-000000000013",
    email: "luisangel@elnonno.com",
    password: "luisangel123",
    fullName: "Luis Angel",
    roleTitle: "Directivo",
    profile: "admin" as const,
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    email: "vendedor@elnonno.com",
    password: "vendedor123",
    fullName: "Vendedor",
    roleTitle: "Vendedor",
    profile: "vendedor" as const,
  },
] as const;

// En producción la lista llega vacía; el tipo de tupla se conserva para el código de desarrollo.
export const DEFAULT_LOCAL_ACCOUNTS = (
  import.meta.env.DEV ? DEV_SEED_ACCOUNTS : []
) as typeof DEV_SEED_ACCOUNTS;

const LEGACY_PLACEHOLDER_IDS = new Set([
  "00000000-0000-4000-8000-000000000001",
  "00000000-0000-4000-8000-000000000002",
]);

interface LocalAuthUser {
  id: string;
  email: string;
  passwordHash: string;
  seedPassword?: string;
  fullName: string;
  createdAt: string;
}

interface LocalSession {
  access_token: string;
  user: {
    id: string;
    email: string;
  };
}

interface LocalDbState {
  users: LocalAuthUser[];
  seq: {
    cotizacion: number;
    pedido: number;
    factura: number;
    compra: number;
  };
  tables: Record<TableName, AnyRow[]>;
  employees?: EmployeeRecord[];
  deletedSeedIds?: string[];
}

const memoryStorage = new Map<string, string>();

function readStore(key: string): string | null {
  if (typeof window !== "undefined") {
    try {
      return window.localStorage.getItem(key);
    } catch {
      // Fallback to in-memory storage if localStorage is blocked
    }
  }
  return memoryStorage.get(key) ?? null;
}

function writeStore(key: string, value: string | null) {
  if (typeof window !== "undefined") {
    try {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
      return;
    } catch {
      // Fallback to in-memory storage
    }
  }
  if (value === null) memoryStorage.delete(key);
  else memoryStorage.set(key, value);
}

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const input = `${salt}:${password}`;
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const bytes = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // Deterministic fallback only when Web Crypto subtle is unavailable
  let acc = 2166136261;
  for (let i = 0; i < input.length; i++) {
    acc ^= input.charCodeAt(i);
    acc = Math.imul(acc, 16777619);
  }
  return (acc >>> 0).toString(16);
}

function seedDefaultAccounts(state: LocalDbState): boolean {
  let changed = false;
  const now = new Date().toISOString();
  if (!Array.isArray(state.users)) {
    state.users = [];
    changed = true;
  }
  if (!Array.isArray(state.tables.profiles)) {
    state.tables.profiles = [];
    changed = true;
  }
  if (!Array.isArray(state.tables.user_roles)) {
    state.tables.user_roles = [];
    changed = true;
  }

  if (state.users.some((u) => LEGACY_PLACEHOLDER_IDS.has(u.id))) {
    state.users = state.users.filter((u) => !LEGACY_PLACEHOLDER_IDS.has(u.id));
    state.tables.profiles = state.tables.profiles.filter(
      (p) => !LEGACY_PLACEHOLDER_IDS.has(String(p["id"] ?? "")),
    );
    state.tables.user_roles = state.tables.user_roles.filter(
      (r) => !LEGACY_PLACEHOLDER_IDS.has(String(r["user_id"] ?? "")),
    );
    changed = true;
  }

  const deletedSeedSet = new Set(Array.isArray(state.deletedSeedIds) ? state.deletedSeedIds : []);

  for (const acc of DEFAULT_LOCAL_ACCOUNTS) {
    if (deletedSeedSet.has(acc.id)) continue;
    const exists = state.users.some((u) => u.id === acc.id || u.email.toLowerCase() === acc.email);
    if (exists) continue;
    changed = true;
    state.users.push({
      id: acc.id,
      email: acc.email,
      passwordHash: "",
      seedPassword: acc.password,
      fullName: acc.fullName,
      createdAt: now,
    });
    if (!state.tables.profiles.some((p) => p["id"] === acc.id)) {
      state.tables.profiles.push({
        id: acc.id,
        display_name: acc.fullName,
        email: acc.email,
        active: true,
        created_at: now,
      });
    }
    if (!state.tables.user_roles.some((r) => r["user_id"] === acc.id && r["role"] === "empleado")) {
      state.tables.user_roles.push({ id: newId(), user_id: acc.id, role: "empleado" });
    }
    if (
      acc.profile === "admin" &&
      !state.tables.user_roles.some((r) => r["user_id"] === acc.id && r["role"] === "admin")
    ) {
      state.tables.user_roles.push({ id: newId(), user_id: acc.id, role: "admin" });
    }
    if (
      acc.profile === "vendedor" &&
      Array.isArray(state.tables.settings) &&
      state.tables.settings[0]
    ) {
      const sRow = state.tables.settings[0];
      const { note, userProfiles } = unpackSettingsNote(String(sRow["price_list_note"] ?? ""));
      if (!userProfiles[acc.id]) {
        sRow["price_list_note"] = packSettingsNote(note, { ...userProfiles, [acc.id]: "vendedor" });
      }
    }
  }

  if (!Array.isArray(state.employees)) {
    state.employees = DEFAULT_LOCAL_ACCOUNTS.map((acc) => ({
      id: `emp-${acc.id.slice(-4)}`,
      user_id: acc.id,
      name: acc.fullName,
      cedula: "",
      role_title: acc.roleTitle,
      phone: "",
      email: acc.email,
      address: "",
      photo: "",
      hire_date: now.slice(0, 10),
      active: true,
      salary_usd: 0,
      pay_frequency: "quincenal",
      rest_days: [],
      loans: [],
      credits: [],
      absences: [],
      notes: "",
      created_at: now,
    }));
    changed = true;
  }
  return changed;
}

function createSeedState(): LocalDbState {
  const now = new Date().toISOString();
  const state: LocalDbState = {
    users: [],
    seq: { cotizacion: 0, pedido: 0, factura: 0, compra: 0 },
    tables: {
      settings: [
        {
          id: 1,
          company_name: "Inversiones El Nonno, C.A.",
          rif: "J-00000000-0",
          phone: "0424-3774030",
          address: "",
          rate: 918.7662,
          rate_source: "bcv",
          rate_updated_at: now,
          price_list_note: "Precios sujetos a cambio sin previo aviso.",
        },
      ],
      categories: [
        {
          id: "11111111-0000-0000-0000-000000000001",
          name: "Charcutería",
          image_key: "charcuteria",
          image_url: null,
          sort: 1,
          created_at: now,
        },
        {
          id: "11111111-0000-0000-0000-000000000002",
          name: "Congelados",
          image_key: "congelados",
          image_url: null,
          sort: 2,
          created_at: now,
        },
        {
          id: "11111111-0000-0000-0000-000000000003",
          name: "Envases/Desechables",
          image_key: "envases",
          image_url: null,
          sort: 3,
          created_at: now,
        },
        {
          id: "11111111-0000-0000-0000-000000000004",
          name: "Panadería",
          image_key: "panaderia",
          image_url: null,
          sort: 4,
          created_at: now,
        },
        {
          id: "11111111-0000-0000-0000-000000000005",
          name: "Víveres",
          image_key: "viveres",
          image_url: null,
          sort: 5,
          created_at: now,
        },
      ],
      products: [
        {
          id: newId(),
          code: "VIV-0002",
          name: "Azúcar refinada 1 kg",
          category_id: "11111111-0000-0000-0000-000000000005",
          unit: "und",
          price_detal: 1.25,
          price_mayor: 1.05,
          cost: 0.95,
          stock: 80,
          min_stock: 30,
          presentations: [],
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          code: "ENV-0001",
          name: "Envase de anime 1/2 kg",
          category_id: "11111111-0000-0000-0000-000000000003",
          unit: "und",
          price_detal: 0.12,
          price_mayor: 0.09,
          cost: 0.06,
          stock: 800,
          min_stock: 200,
          presentations: [{ name: "Paquete", qty: 25, price_detal: 2.75, price_mayor: 2.1 }],
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          code: "VIV-0001",
          name: "Harina de trigo 1 kg",
          category_id: "11111111-0000-0000-0000-000000000005",
          unit: "und",
          price_detal: 1.1,
          price_mayor: 0.95,
          cost: 0.8,
          stock: 140,
          min_stock: 30,
          presentations: [{ name: "Bulto", qty: 20, price_detal: 22, price_mayor: 19 }],
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          code: "CHA-0001",
          name: "Jamón de pierna",
          category_id: "11111111-0000-0000-0000-000000000001",
          unit: "kg",
          price_detal: 9.5,
          price_mayor: 8,
          cost: 6.2,
          stock: 27.5,
          min_stock: 5,
          presentations: [],
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          code: "VIV-0003",
          name: "Mantequilla 500 g",
          category_id: "11111111-0000-0000-0000-000000000005",
          unit: "und",
          price_detal: 3.9,
          price_mayor: 3.4,
          cost: 2.75,
          stock: 18,
          min_stock: 12,
          presentations: [],
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          code: "VIV-0004",
          name: "Mayonesa 5 kg",
          category_id: "11111111-0000-0000-0000-000000000005",
          unit: "und",
          price_detal: 11,
          price_mayor: 9.5,
          cost: 7.8,
          stock: 85,
          min_stock: 25,
          presentations: [{ name: "Caja", qty: 25, price_detal: 275, price_mayor: 237.5 }],
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          code: "CHA-0003",
          name: "Mortadela especial",
          category_id: "11111111-0000-0000-0000-000000000001",
          unit: "kg",
          price_detal: 5,
          price_mayor: 4.2,
          cost: 3.1,
          stock: 9.8,
          min_stock: 5,
          presentations: [],
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          code: "PAN-0001",
          name: "Pan campesino",
          category_id: "11111111-0000-0000-0000-000000000004",
          unit: "und",
          price_detal: 1,
          price_mayor: 0.85,
          cost: 0.55,
          stock: 60,
          min_stock: 20,
          presentations: [],
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          code: "PAN-0004",
          name: "Pan canilla",
          category_id: "11111111-0000-0000-0000-000000000004",
          unit: "und",
          price_detal: 0.3,
          price_mayor: 0.25,
          cost: 0.15,
          stock: 80,
          min_stock: 30,
          presentations: [],
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          code: "PAN-0002",
          name: "Pan de sándwich grande",
          category_id: "11111111-0000-0000-0000-000000000004",
          unit: "und",
          price_detal: 2.8,
          price_mayor: 2.4,
          cost: 1.7,
          stock: 25,
          min_stock: 10,
          presentations: [],
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          code: "PAN-0003",
          name: "Pan francés",
          category_id: "11111111-0000-0000-0000-000000000004",
          unit: "und",
          price_detal: 0.18,
          price_mayor: 0.15,
          cost: 0.09,
          stock: 300,
          min_stock: 100,
          presentations: [{ name: "Bolsa", qty: 10, price_detal: 1.8, price_mayor: 1.5 }],
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          code: "CHA-0004",
          name: "Queso amarillo",
          category_id: "11111111-0000-0000-0000-000000000001",
          unit: "kg",
          price_detal: 9,
          price_mayor: 7.8,
          cost: 6.5,
          stock: 9.75,
          min_stock: 4,
          presentations: [],
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          code: "CHA-0002",
          name: "Queso blanco duro",
          category_id: "11111111-0000-0000-0000-000000000001",
          unit: "kg",
          price_detal: 6.3,
          price_mayor: 5.5,
          cost: 4.4,
          stock: 4.2,
          min_stock: 4,
          presentations: [],
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          code: "CON-0001",
          name: "Salchicha tipo Viena",
          category_id: "11111111-0000-0000-0000-000000000002",
          unit: "kg",
          price_detal: 4.3,
          price_mayor: 3.6,
          cost: 2.9,
          stock: 12,
          min_stock: 5,
          presentations: [],
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          code: "CON-0002",
          name: "Helados de fresa",
          category_id: "11111111-0000-0000-0000-000000000002",
          unit: "und",
          price_detal: 5,
          price_mayor: 3.5,
          cost: 2.8,
          stock: 30,
          min_stock: 10,
          presentations: [],
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          code: "ENV-0002",
          name: "Vaso plástico 7 oz",
          category_id: "11111111-0000-0000-0000-000000000003",
          unit: "und",
          price_detal: 0.05,
          price_mayor: 0.03,
          cost: 0.02,
          stock: 150,
          min_stock: 100,
          presentations: [{ name: "Caja", qty: 1000, price_detal: 50, price_mayor: 30 }],
          active: true,
          created_at: now,
        },
      ],
      clients: [
        {
          id: newId(),
          name: "Bodega La Esquina",
          rif: "J-40123456-1",
          phone: "0414-1234567",
          address: "Calle 5, sector centro",
          kind: "mayor",
          credit_limit: 300,
          credit_days: 30,
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          name: "Cafetería El Buen Café",
          rif: "J-41234567-2",
          phone: "0424-7654321",
          address: "Av. principal, local 2",
          kind: "mayor",
          credit_limit: 0,
          credit_days: 0,
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          name: "Genesis Ortega",
          rif: "V-29782279",
          phone: "0412-9477795",
          address: "El Palmar",
          kind: "detal",
          credit_limit: 0,
          credit_days: 0,
          active: true,
          created_at: now,
        },
        {
          id: newId(),
          name: "María Pérez",
          rif: "V-12345678",
          phone: "0412-5550000",
          address: "",
          kind: "detal",
          credit_limit: 25,
          credit_days: 15,
          active: true,
          created_at: now,
        },
      ],
      suppliers: [
        {
          id: newId(),
          name: "Distribuidora Andina",
          rif: "J-30111222-3",
          phone: "0212-5551111",
          address: "",
          created_at: now,
        },
        {
          id: newId(),
          name: "Envases del Centro",
          rif: "J-30533444-5",
          phone: "0212-5550000",
          address: "",
          created_at: now,
        },
      ],
      sales_docs: [],
      payments: [],
      purchases: [],
      stock_movements: [],
      cash_closings: [],
      profiles: [],
      user_roles: [],
    },
  };
  seedDefaultAccounts(state);
  return state;
}

function loadState(): LocalDbState {
  const raw = readStore(STORAGE_KEY);
  if (!raw) {
    const seed = createSeedState();
    writeStore(STORAGE_KEY, JSON.stringify(seed));
    return seed;
  }
  try {
    const parsed = JSON.parse(raw) as LocalDbState;
    if (seedDefaultAccounts(parsed)) {
      writeStore(STORAGE_KEY, JSON.stringify(parsed));
    }
    return parsed;
  } catch {
    const seed = createSeedState();
    writeStore(STORAGE_KEY, JSON.stringify(seed));
    return seed;
  }
}

function saveState(state: LocalDbState) {
  writeStore(STORAGE_KEY, JSON.stringify(state));
}

function loadSession(): LocalSession | null {
  const raw = readStore(SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as LocalSession;
  } catch {
    return null;
  }
}

function saveSession(session: LocalSession | null) {
  writeStore(SESSION_KEY, session ? JSON.stringify(session) : null);
}

type AuthEvent = "SIGNED_IN" | "SIGNED_OUT" | "USER_UPDATED";
type AuthListener = (event: AuthEvent, session: LocalSession | null) => void;
const listeners = new Set<AuthListener>();

function emitAuth(event: AuthEvent, session: LocalSession | null) {
  for (const fn of listeners) {
    try {
      fn(event, session);
    } catch {
      // Ignore subscriber errors
    }
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function addDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function nextDocNumber(
  state: LocalDbState,
  kind: "cotizacion" | "pedido" | "factura" | "compra",
): string {
  state.seq[kind] += 1;
  const prefix =
    kind === "cotizacion" ? "COT" : kind === "pedido" ? "PED" : kind === "factura" ? "FAC" : "COM";
  return `${prefix}-${String(state.seq[kind]).padStart(6, "0")}`;
}

function reservedQty(state: LocalDbState, productId: string): number {
  let sum = 0;
  for (const d of state.tables.sales_docs) {
    if (d["kind"] === "pedido" && d["status"] === "por_facturar" && Array.isArray(d["items"])) {
      for (const it of d["items"] as AnyRow[]) {
        const prod = state.tables.products.find((p) => p["id"] === it["product_id"]);
        const combo = prod
          ? unpackProductPresentations(prod["presentations"]).meta.combo
          : undefined;
        if (combo && combo.length > 0) {
          for (const c of combo) {
            if (c.product_id === productId) sum += Number(it["qty"] ?? 0) * Number(c.qty ?? 0);
          }
        } else if (it["product_id"] === productId) {
          sum += Number(it["qty"] ?? 0);
        }
      }
    }
  }
  return sum;
}

function expandItemStockTargets(
  state: LocalDbState,
  items: AnyRow[],
): { product_id: string; qty: number; viaComboName?: string }[] {
  const agg = new Map<string, { qty: number; viaComboName?: string }>();
  for (const item of items) {
    const pid = String(item["product_id"]);
    const prod = state.tables.products.find((p) => p["id"] === pid);
    const combo = prod ? unpackProductPresentations(prod["presentations"]).meta.combo : undefined;
    if (combo && combo.length > 0) {
      for (const c of combo) {
        const addQty = Number(item["qty"] ?? 0) * Number(c.qty ?? 0);
        const prev = agg.get(c.product_id);
        agg.set(c.product_id, {
          qty: (prev?.qty ?? 0) + addQty,
          viaComboName: prev?.viaComboName ?? String(prod?.["name"] ?? item["name"] ?? "Combo"),
        });
      }
    } else {
      const addQty = Number(item["qty"] ?? 0);
      const prev = agg.get(pid);
      agg.set(pid, {
        qty: (prev?.qty ?? 0) + addQty,
        ...(prev?.viaComboName ? { viaComboName: prev.viaComboName } : {}),
      });
    }
  }
  return [...agg.entries()].map(([product_id, v]) => ({ product_id, ...v }));
}

function insertPayments(
  state: LocalDbState,
  docId: string,
  clientId: string | null,
  payments: AnyRow[],
  rate: number,
  userId: string,
): number {
  let total = 0;
  const now = new Date().toISOString();
  for (const p of payments) {
    const usd = Number(p["amount_usd"] ?? 0);
    if (usd <= 0) continue;
    state.tables.payments.push({
      id: newId(),
      doc_id: docId,
      client_id: clientId,
      method: String(p["method"] ?? "efectivo_usd"),
      amount_usd: usd,
      amount_bs: Number(p["amount_bs"] ?? 0),
      rate,
      reference: String(p["reference"] ?? ""),
      created_at: now,
      created_by: userId,
    });
    total += usd;
  }
  return total;
}

function deductStock(
  state: LocalDbState,
  items: AnyRow[],
  ref: string,
  excludeReservedDocId: string | null,
  userId: string,
) {
  const now = new Date().toISOString();
  const excludedDoc = excludeReservedDocId
    ? state.tables.sales_docs.find((d) => d["id"] === excludeReservedDocId)
    : null;
  const excludedDemand =
    excludedDoc && Array.isArray(excludedDoc["items"])
      ? new Map(
          expandItemStockTargets(state, excludedDoc["items"] as AnyRow[]).map((x) => [
            x.product_id,
            x.qty,
          ]),
        )
      : new Map<string, number>();

  const targets = expandItemStockTargets(state, items);
  for (const target of targets) {
    const prod = state.tables.products.find((p) => p["id"] === target.product_id);
    if (!prod) throw new Error("Producto no encontrado");
    const avail =
      Number(prod["stock"]) -
      reservedQty(state, String(prod["id"])) +
      (excludedDemand.get(target.product_id) ?? 0);
    if (avail + 0.0005 < target.qty) {
      throw new Error(
        `No hay suficiente "${String(prod["name"])}": quedan ${avail.toFixed(3)} disponibles`,
      );
    }
    prod["stock"] = Number(prod["stock"]) - target.qty;
    state.tables.stock_movements.push({
      id: newId(),
      product_id: prod["id"],
      qty: -target.qty,
      kind: "venta",
      reason: target.viaComboName ? `Venta (${target.viaComboName})` : "Venta",
      ref,
      created_at: now,
      created_by: userId,
    });
  }
}

function isAdminUser(state: LocalDbState, userId: string): boolean {
  return state.tables.user_roles.some((r) => r["user_id"] === userId && r["role"] === "admin");
}

function isMemberUser(state: LocalDbState, userId: string): boolean {
  return state.tables.profiles.some((p) => p["id"] === userId && p["active"] === true);
}

type QueryResult = { data: unknown; error: { message: string } | null };

class LocalQueryBuilder implements PromiseLike<QueryResult> {
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private payload: unknown = null;
  private upsertConflict: string | undefined;
  private filters: { col: string; val: unknown }[] = [];
  private orders: { col: string; ascending: boolean }[] = [];
  private maxRows: number | null = null;
  private expectSingle: "single" | "maybe" | null = null;
  private returnRows = false;

  constructor(private readonly table: TableName) {}

  select(_columns?: string) {
    if (this.op !== "select") this.returnRows = true;
    return this;
  }

  insert(rows: unknown) {
    this.op = "insert";
    this.payload = rows;
    return this;
  }

  update(patch: unknown) {
    this.op = "update";
    this.payload = patch;
    return this;
  }

  upsert(rows: unknown, opts?: { onConflict?: string }) {
    this.op = "upsert";
    this.payload = rows;
    this.upsertConflict = opts?.onConflict;
    return this;
  }

  delete() {
    this.op = "delete";
    return this;
  }

  eq(col: string, val: unknown) {
    this.filters.push({ col, val });
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.orders.push({ col, ascending: opts?.ascending ?? true });
    return this;
  }

  limit(n: number) {
    this.maxRows = n;
    return this;
  }

  single() {
    this.expectSingle = "single";
    this.returnRows = true;
    return this;
  }

  maybeSingle() {
    this.expectSingle = "maybe";
    this.returnRows = true;
    return this;
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  private matches(row: AnyRow): boolean {
    return this.filters.every((f) => row[f.col] === f.val);
  }

  private async execute(): Promise<QueryResult> {
    try {
      const state = loadState();
      const session = loadSession();
      const userId = session?.user.id ?? "";
      const rows = state.tables[this.table];

      if (this.op === "select") {
        let out = rows.filter((r) => this.matches(r)).map((r) => ({ ...r }));
        if (this.orders.length > 0) {
          out.sort((a, b) => {
            for (const o of this.orders) {
              const av = a[o.col];
              const bv = b[o.col];
              if (av === bv) continue;
              const cmp =
                typeof av === "number" && typeof bv === "number"
                  ? av - bv
                  : String(av ?? "").localeCompare(String(bv ?? ""));
              if (cmp !== 0) return o.ascending ? cmp : -cmp;
            }
            return 0;
          });
        }
        if (this.maxRows !== null) out = out.slice(0, this.maxRows);
        if (this.expectSingle === "single") {
          if (out.length === 0) return { data: null, error: { message: "No encontrado" } };
          return { data: out[0], error: null };
        }
        if (this.expectSingle === "maybe") {
          return { data: out[0] ?? null, error: null };
        }
        return { data: out, error: null };
      }

      if (this.op === "insert") {
        const list = (Array.isArray(this.payload) ? this.payload : [this.payload]) as AnyRow[];
        const now = new Date().toISOString();
        const inserted: AnyRow[] = [];
        for (const raw of list) {
          if (this.table === "products" && raw["code"]) {
            if (rows.some((r) => r["code"] === raw["code"])) {
              return {
                data: null,
                error: {
                  message: 'duplicate key value violates unique constraint "products_code_key"',
                },
              };
            }
          }
          if (this.table === "user_roles" && !isAdminUser(state, userId)) {
            return { data: null, error: { message: "permission denied for table user_roles" } };
          }
          const created: AnyRow = {
            ...(this.table !== "user_roles" ? { created_at: now } : {}),
            id: newId(),
            ...raw,
          };
          if (this.table === "products") {
            created["active"] ??= true;
            created["presentations"] ??= [];
            created["stock"] ??= 0;
            created["min_stock"] ??= 0;
            created["cost"] ??= 0;
            created["price_detal"] ??= 0;
            created["price_mayor"] ??= 0;
            created["unit"] ??= "und";
          }
          if (this.table === "clients") {
            created["active"] ??= true;
            created["rif"] ??= "";
            created["phone"] ??= "";
            created["address"] ??= "";
            created["kind"] ??= "detal";
            created["credit_limit"] ??= 0;
            created["credit_days"] ??= 0;
          }
          if (this.table === "suppliers") {
            created["rif"] ??= "";
            created["phone"] ??= "";
            created["address"] ??= "";
          }
          if (this.table === "categories") {
            created["sort"] ??= 0;
            created["image_key"] ??= null;
            created["image_url"] ??= null;
          }
          rows.push(created);
          inserted.push({ ...created });
        }
        saveState(state);
        if (this.expectSingle === "single" || this.expectSingle === "maybe") {
          return { data: inserted[0] ?? null, error: null };
        }
        return { data: this.returnRows ? inserted : null, error: null };
      }

      if (this.op === "update") {
        const patch = { ...(this.payload as AnyRow) };
        const updated: AnyRow[] = [];
        for (let idx = 0; idx < rows.length; idx++) {
          const cur = rows[idx]!;
          if (!this.matches(cur)) continue;
          if (this.table === "profiles") {
            if ("active" in patch && patch["active"] !== cur["active"]) {
              if (!isAdminUser(state, userId)) {
                return {
                  data: null,
                  error: { message: "Solo un administrador puede activar o desactivar usuarios" },
                };
              }
              if (cur["id"] === userId) {
                return { data: null, error: { message: "No puedes desactivarte a ti mismo" } };
              }
            }
            delete patch["email"];
          }
          if (this.table === "products" && patch["code"] && patch["code"] !== cur["code"]) {
            if (rows.some((r) => r["id"] !== cur["id"] && r["code"] === patch["code"])) {
              return {
                data: null,
                error: {
                  message: 'duplicate key value violates unique constraint "products_code_key"',
                },
              };
            }
          }
          const next = { ...cur, ...patch };
          rows[idx] = next;
          updated.push({ ...next });
        }
        saveState(state);
        if (this.expectSingle === "single") {
          return updated[0]
            ? { data: updated[0], error: null }
            : { data: null, error: { message: "No encontrado" } };
        }
        if (this.expectSingle === "maybe") {
          return { data: updated[0] ?? null, error: null };
        }
        return { data: this.returnRows ? updated : null, error: null };
      }

      if (this.op === "upsert") {
        const item = { ...(this.payload as AnyRow) };
        const conflictKey = this.upsertConflict ?? "id";
        const idx = rows.findIndex(
          (r) => r[conflictKey] !== undefined && r[conflictKey] === item[conflictKey],
        );
        const now = new Date().toISOString();
        let saved: AnyRow;
        if (idx >= 0) {
          saved = { ...rows[idx], ...item };
          if (this.table === "cash_closings") {
            saved["closed_at"] = now;
            saved["closed_by"] = userId || null;
          }
          rows[idx] = saved;
        } else {
          saved = {
            id: newId(),
            ...(this.table === "cash_closings"
              ? { closed_at: now, closed_by: userId || null }
              : { created_at: now }),
            ...item,
          };
          rows.push(saved);
        }
        saveState(state);
        return { data: this.returnRows ? { ...saved } : null, error: null };
      }

      if (this.op === "delete") {
        if (this.table === "user_roles" && !isAdminUser(state, userId)) {
          return { data: null, error: { message: "permission denied for table user_roles" } };
        }
        state.tables[this.table] = rows.filter((r) => {
          if (!this.matches(r)) return true;
          if (this.table === "user_roles" && r["user_id"] === userId) return true;
          return false;
        });
        saveState(state);
        return { data: null, error: null };
      }

      return { data: null, error: null };
    } catch (err) {
      return { data: null, error: { message: (err as Error).message } };
    }
  }
}

export function createLocalSupabaseClient(): SupabaseClient<Database> {
  const client = {
    auth: {
      async getSession() {
        const session = loadSession();
        if (!session) return { data: { session: null }, error: null };
        const state = loadState();
        const exists = state.users.some((u) => u.id === session.user.id);
        if (!exists) {
          saveSession(null);
          return { data: { session: null }, error: null };
        }
        return { data: { session }, error: null };
      },
      async getUser() {
        const session = loadSession();
        if (!session) return { data: { user: null }, error: null };
        const state = loadState();
        const exists = state.users.some((u) => u.id === session.user.id);
        if (!exists) {
          saveSession(null);
          return { data: { user: null }, error: null };
        }
        return { data: { user: { ...session.user } }, error: null };
      },
      onAuthStateChange(cb: AuthListener) {
        listeners.add(cb);
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                listeners.delete(cb);
              },
            },
          },
        };
      },
      async signInWithPassword({ email, password }: { email: string; password: string }) {
        const cleanEmail = email.trim().toLowerCase();
        const state = loadState();
        const user = state.users.find((u) => u.email.toLowerCase() === cleanEmail);
        if (!user) {
          return {
            data: { user: null, session: null },
            error: { message: "Invalid login credentials" },
          };
        }
        const hash = await hashPassword(password, user.id);
        let ok = false;
        if (user.passwordHash) {
          ok = hash === user.passwordHash;
        } else if (user.seedPassword) {
          const expectedHash = await hashPassword(user.seedPassword, user.id);
          if (hash === expectedHash) {
            ok = true;
            user.passwordHash = hash;
            delete user.seedPassword;
            saveState(state);
          }
        }
        if (!ok) {
          return {
            data: { user: null, session: null },
            error: { message: "Invalid login credentials" },
          };
        }
        const session: LocalSession = {
          access_token: `local.${user.id}.${Date.now()}`,
          user: { id: user.id, email: user.email },
        };
        saveSession(session);
        emitAuth("SIGNED_IN", session);
        return { data: { user: session.user, session }, error: null };
      },
      async signUp({
        email,
        password,
        options,
      }: {
        email: string;
        password: string;
        options?: { data?: { full_name?: string } };
      }) {
        const cleanEmail = email.trim().toLowerCase();
        const state = loadState();
        if (state.users.some((u) => u.email.toLowerCase() === cleanEmail)) {
          return {
            data: { user: null, session: null },
            error: { message: "User already registered" },
          };
        }
        const userId = newId();
        const now = new Date().toISOString();
        const isFirst = !state.tables.profiles.some((p) => p["active"] === true);
        const fullName = options?.data?.full_name?.trim() || cleanEmail.split("@")[0] || "Usuario";
        const passwordHash = await hashPassword(password, userId);

        state.users.push({
          id: userId,
          email: cleanEmail,
          passwordHash,
          fullName,
          createdAt: now,
        });
        state.tables.profiles.push({
          id: userId,
          display_name: fullName,
          email: cleanEmail,
          active: isFirst,
          created_at: now,
        });
        state.tables.user_roles.push({
          id: newId(),
          user_id: userId,
          role: "empleado",
        });
        if (isFirst) {
          state.tables.user_roles.push({
            id: newId(),
            user_id: userId,
            role: "admin",
          });
        }
        saveState(state);

        const session: LocalSession = {
          access_token: `local.${userId}.${Date.now()}`,
          user: { id: userId, email: cleanEmail },
        };
        saveSession(session);
        emitAuth("SIGNED_IN", session);
        return { data: { user: session.user, session }, error: null };
      },
      async resetPasswordForEmail(_email: string) {
        return { data: {}, error: null };
      },
      async updateUser({ password }: { password?: string }) {
        const session = loadSession();
        if (!session) return { data: { user: null }, error: { message: "No active session" } };
        if (password !== undefined) {
          if (password.length < 6) {
            return {
              data: { user: null },
              error: { message: "La clave debe tener al menos 6 caracteres." },
            };
          }
          const state = loadState();
          const user = state.users.find((u) => u.id === session.user.id);
          if (user) {
            user.passwordHash = await hashPassword(password, user.id);
            delete user.seedPassword;
            saveState(state);
          }
        }
        emitAuth("USER_UPDATED", session);
        return { data: { user: session.user }, error: null };
      },
      async signOut() {
        saveSession(null);
        emitAuth("SIGNED_OUT", null);
        return { error: null };
      },
    },

    from(table: TableName) {
      return new LocalQueryBuilder(table);
    },

    async rpc(fnName: string, args: AnyRow = {}): Promise<QueryResult> {
      try {
        const state = loadState();
        const session = loadSession();
        const userId = session?.user.id ?? "";
        if (!userId || !isMemberUser(state, userId)) {
          return { data: null, error: { message: "Sin permiso" } };
        }
        const now = new Date().toISOString();

        if (fnName === "create_sale_doc") {
          const kind = String(args["p_kind"]);
          const clientId = (args["p_client_id"] as string | null) ?? null;
          const items = (args["p_items"] as AnyRow[]) ?? [];
          const paymentType = String(args["p_payment_type"] ?? "contado");
          const note = String(args["p_note"] ?? "");
          const payments = (args["p_payments"] as AnyRow[]) ?? [];
          const rate = Number(args["p_rate"] ?? 1);

          if (!["cotizacion", "pedido", "factura"].includes(kind)) throw new Error("Tipo inválido");
          if (items.length === 0) throw new Error("Agrega al menos un producto");
          if (paymentType === "credito" && !clientId)
            throw new Error("Para vender a crédito elige un cliente");

          let clientName = "Cliente de contado";
          let priceKind = "detal";
          let dueDate: string | null = null;
          if (clientId) {
            const client = state.tables.clients.find((c) => c["id"] === clientId);
            if (!client) throw new Error("Cliente no encontrado");
            clientName = String(client["name"]);
            priceKind = String(client["kind"] ?? "detal");
            dueDate = addDays(Number(client["credit_days"] ?? 0));
          }

          if (kind === "pedido") {
            for (const target of expandItemStockTargets(state, items)) {
              const prod = state.tables.products.find((p) => p["id"] === target.product_id);
              const avail = prod
                ? Number(prod["stock"]) - reservedQty(state, String(prod["id"]))
                : 0;
              if (avail + 0.0005 < target.qty) {
                throw new Error(
                  `No hay suficiente "${String(prod?.["name"] ?? "producto")}" para apartar`,
                );
              }
            }
          }

          const total = round2(items.reduce((s, it) => s + Number(it["line_total"] ?? 0), 0));
          const number = nextDocNumber(state, kind as "cotizacion" | "pedido" | "factura");
          const status =
            kind === "cotizacion" ? "abierta" : kind === "pedido" ? "por_facturar" : "pendiente";
          const id = newId();
          const doc: AnyRow = {
            id,
            kind,
            number,
            status,
            client_id: clientId,
            client_name: clientName,
            price_kind: priceKind,
            payment_type: paymentType,
            items,
            total_usd: total,
            paid_usd: 0,
            rate,
            note,
            source_id: null,
            due_date: dueDate,
            created_at: now,
            created_by: userId,
          };
          state.tables.sales_docs.push(doc);

          if (kind === "factura") {
            deductStock(state, items, number, null, userId);
            const paid = insertPayments(state, id, clientId, payments, rate, userId);
            if (paymentType !== "credito" && paid + 0.009 < total) {
              throw new Error(`Falta cobrar $ ${round2(total - paid)}`);
            }
            doc["paid_usd"] = round2(paid);
            doc["status"] = paid + 0.009 >= total ? "pagada" : "pendiente";
          }

          saveState(state);
          return { data: id, error: null };
        }

        if (fnName === "convert_doc") {
          const docId = String(args["p_doc_id"]);
          const toKind = String(args["p_to_kind"]);
          const paymentType = String(args["p_payment_type"] ?? "contado");
          const payments = (args["p_payments"] as AnyRow[]) ?? [];
          const rate = Number(args["p_rate"] ?? 1);

          const src = state.tables.sales_docs.find((d) => d["id"] === docId);
          if (!src) throw new Error("Documento no encontrado");
          if (src["kind"] === "cotizacion" && src["status"] !== "abierta")
            throw new Error("Esta cotización ya no está abierta");
          if (src["kind"] === "pedido" && src["status"] !== "por_facturar")
            throw new Error("Este pedido ya no está por facturar");
          if (src["kind"] === "factura") throw new Error("Una factura no se puede convertir");
          if (
            !["pedido", "factura"].includes(toKind) ||
            (src["kind"] === "pedido" && toKind !== "factura")
          ) {
            throw new Error("Conversión inválida");
          }
          if (paymentType === "credito" && !src["client_id"])
            throw new Error("Para vender a crédito elige un cliente");

          const items = (src["items"] as AnyRow[]) ?? [];
          if (toKind === "pedido") {
            for (const target of expandItemStockTargets(state, items)) {
              const prod = state.tables.products.find((p) => p["id"] === target.product_id);
              const avail = prod
                ? Number(prod["stock"]) - reservedQty(state, String(prod["id"]))
                : 0;
              if (avail + 0.0005 < target.qty) {
                throw new Error(
                  `No hay suficiente "${String(prod?.["name"] ?? "producto")}" para apartar`,
                );
              }
            }
          }

          let dueDate: string | null = null;
          if (src["client_id"]) {
            const c = state.tables.clients.find((x) => x["id"] === src["client_id"]);
            dueDate = addDays(Number(c?.["credit_days"] ?? 0));
          }

          const number = nextDocNumber(state, toKind as "pedido" | "factura");
          const newDocId = newId();
          const newDoc: AnyRow = {
            id: newDocId,
            kind: toKind,
            number,
            status: toKind === "pedido" ? "por_facturar" : "pendiente",
            client_id: src["client_id"],
            client_name: src["client_name"],
            price_kind: src["price_kind"],
            payment_type: paymentType || src["payment_type"],
            items,
            total_usd: src["total_usd"],
            paid_usd: 0,
            rate,
            note: src["note"],
            source_id: src["id"],
            due_date: dueDate,
            created_at: now,
            created_by: userId,
          };
          state.tables.sales_docs.push(newDoc);

          if (toKind === "factura") {
            deductStock(state, items, number, src["kind"] === "pedido" ? docId : null, userId);
            const paid = insertPayments(
              state,
              newDocId,
              (src["client_id"] as string | null) ?? null,
              payments,
              rate,
              userId,
            );
            const total = Number(src["total_usd"]);
            if (paymentType !== "credito" && paid + 0.009 < total) {
              throw new Error(`Falta cobrar $ ${round2(total - paid)}`);
            }
            newDoc["paid_usd"] = round2(paid);
            newDoc["status"] = paid + 0.009 >= total ? "pagada" : "pendiente";
          }

          src["status"] = src["kind"] === "cotizacion" ? "convertida" : "facturado";
          saveState(state);
          return { data: newDocId, error: null };
        }

        if (fnName === "cancel_doc") {
          const docId = String(args["p_doc_id"]);
          const doc = state.tables.sales_docs.find((d) => d["id"] === docId);
          if (!doc) throw new Error("Documento no encontrado");
          if (doc["kind"] === "factura") {
            if (doc["status"] === "anulada") return { data: null, error: null };
            for (const target of expandItemStockTargets(state, (doc["items"] as AnyRow[]) ?? [])) {
              const prod = state.tables.products.find((p) => p["id"] === target.product_id);
              if (prod) prod["stock"] = Number(prod["stock"]) + target.qty;
              state.tables.stock_movements.push({
                id: newId(),
                product_id: target.product_id,
                qty: target.qty,
                kind: "anulacion",
                reason: "Factura anulada",
                ref: doc["number"],
                created_at: now,
                created_by: userId,
              });
            }
            state.tables.payments = state.tables.payments.filter((p) => p["doc_id"] !== docId);
            doc["status"] = "anulada";
            doc["paid_usd"] = 0;
          } else if (doc["kind"] === "pedido") {
            if (doc["status"] !== "por_facturar")
              throw new Error("Solo se cancelan pedidos por facturar");
            doc["status"] = "cancelado";
          } else {
            if (doc["status"] !== "abierta")
              throw new Error("Solo se cancelan cotizaciones abiertas");
            doc["status"] = "cancelada";
          }
          saveState(state);
          return { data: null, error: null };
        }

        if (fnName === "add_payment") {
          const docId = String(args["p_doc_id"]);
          const method = String(args["p_method"]);
          const amountUsd = Number(args["p_amount_usd"] ?? 0);
          const amountBs = Number(args["p_amount_bs"] ?? 0);
          const rate = Number(args["p_rate"] ?? 1);
          const reference = String(args["p_reference"] ?? "");

          const doc = state.tables.sales_docs.find((d) => d["id"] === docId);
          if (!doc || doc["kind"] !== "factura") throw new Error("Factura no encontrada");
          if (doc["status"] !== "pendiente")
            throw new Error("Esta factura no tiene saldo pendiente");
          if (amountUsd <= 0) throw new Error("El monto debe ser mayor a cero");
          const remaining = Number(doc["total_usd"]) - Number(doc["paid_usd"]);
          if (amountUsd > remaining + 0.009) {
            throw new Error(`El pago supera lo que se debe ($ ${round2(remaining)})`);
          }

          state.tables.payments.push({
            id: newId(),
            doc_id: doc["id"],
            client_id: doc["client_id"],
            method,
            amount_usd: amountUsd,
            amount_bs: amountBs,
            rate,
            reference,
            created_at: now,
            created_by: userId,
          });
          const nextPaid = Number(doc["paid_usd"]) + amountUsd;
          doc["paid_usd"] = round2(nextPaid);
          doc["status"] = nextPaid + 0.009 >= Number(doc["total_usd"]) ? "pagada" : "pendiente";
          saveState(state);
          return { data: null, error: null };
        }

        if (fnName === "register_purchase") {
          const supplierId = String(args["p_supplier_id"]);
          const items = (args["p_items"] as AnyRow[]) ?? [];
          if (items.length === 0) throw new Error("Agrega al menos un producto");
          const supplier = state.tables.suppliers.find((s) => s["id"] === supplierId);
          if (!supplier) throw new Error("Elige un proveedor");
          const supplierName = String(supplier["name"]);
          const total = round2(
            items.reduce(
              (s, it) => s + Number(it["packs"] ?? 0) * Number(it["cost_per_pack"] ?? 0),
              0,
            ),
          );
          const paymentType = String(args["p_payment_type"] ?? "contado");
          const paidInput = Number(args["p_paid_usd"] ?? 0);
          const paidUsd = round2(
            paymentType === "contado"
              ? total
              : paymentType === "credito"
                ? 0
                : Math.min(paidInput, total),
          );
          const number = nextDocNumber(state, "compra");
          const id = newId();

          state.tables.purchases.push({
            id,
            number,
            supplier_id: supplierId,
            supplier_name: supplierName,
            invoice_no: String(args["p_invoice_no"] ?? ""),
            control_no: String(args["p_control_no"] ?? ""),
            invoice_date: String(args["p_invoice_date"] || now.slice(0, 10)),
            items,
            total_usd: total,
            paid_usd: paidUsd,
            payment_type: paymentType,
            status: "registrada",
            rate: Number(args["p_rate"] ?? 1),
            note: String(args["p_note"] ?? ""),
            created_at: now,
            created_by: userId,
          });

          for (const it of items) {
            const unitsPerPack = Math.max(Number(it["units_per_pack"] ?? 1), 0.001);
            const units = Number(it["packs"] ?? 0) * unitsPerPack;
            const unitCost = Number(it["cost_per_pack"] ?? 0) / unitsPerPack;
            const prod = state.tables.products.find((p) => p["id"] === it["product_id"]);
            if (prod) {
              prod["stock"] = Number(prod["stock"]) + units;
              prod["cost"] = Math.round(unitCost * 10000) / 10000;
            }
            state.tables.stock_movements.push({
              id: newId(),
              product_id: it["product_id"],
              qty: units,
              kind: "compra",
              reason: `Compra a ${supplierName}`,
              ref: number,
              created_at: now,
              created_by: userId,
            });
          }
          saveState(state);
          return { data: id, error: null };
        }

        if (fnName === "void_purchase") {
          const id = String(args["p_id"]);
          const purchase = state.tables.purchases.find((p) => p["id"] === id);
          if (!purchase || purchase["status"] === "anulada") {
            throw new Error("Compra no encontrada o ya anulada");
          }
          for (const it of (purchase["items"] as AnyRow[]) ?? []) {
            const unitsPerPack = Math.max(Number(it["units_per_pack"] ?? 1), 0.001);
            const units = Number(it["packs"] ?? 0) * unitsPerPack;
            const prod = state.tables.products.find((p) => p["id"] === it["product_id"]);
            if (prod) prod["stock"] = Number(prod["stock"]) - units;
            state.tables.stock_movements.push({
              id: newId(),
              product_id: it["product_id"],
              qty: -units,
              kind: "anulacion",
              reason: "Compra anulada",
              ref: purchase["number"],
              created_at: now,
              created_by: userId,
            });
          }
          purchase["status"] = "anulada";
          saveState(state);
          return { data: null, error: null };
        }

        if (fnName === "adjust_stock") {
          const productId = String(args["p_product_id"]);
          const qty = Number(args["p_qty"] ?? 0);
          const kind = String(args["p_kind"]);
          const reason = String(args["p_reason"] ?? "");
          if (qty === 0) throw new Error("La cantidad no puede ser cero");
          if (!["ajuste", "merma"].includes(kind)) throw new Error("Tipo inválido");
          const prod = state.tables.products.find((p) => p["id"] === productId);
          if (!prod) throw new Error("Producto no encontrado");
          prod["stock"] = Number(prod["stock"]) + qty;
          state.tables.stock_movements.push({
            id: newId(),
            product_id: productId,
            qty,
            kind,
            reason,
            ref: "",
            created_at: now,
            created_by: userId,
          });
          saveState(state);
          return { data: null, error: null };
        }

        return { data: null, error: { message: `RPC no soportado: ${fnName}` } };
      } catch (err) {
        return { data: null, error: { message: (err as Error).message } };
      }
    },
  };

  return client as unknown as SupabaseClient<Database>;
}

export function exportLocalBackup(): string {
  const state = loadState();
  return JSON.stringify(
    {
      version: 1,
      exported_at: new Date().toISOString(),
      seq: state.seq,
      tables: {
        settings: state.tables.settings,
        categories: state.tables.categories,
        products: state.tables.products,
        clients: state.tables.clients,
        suppliers: state.tables.suppliers,
        sales_docs: state.tables.sales_docs,
        payments: state.tables.payments,
        purchases: state.tables.purchases,
        stock_movements: state.tables.stock_movements,
        cash_closings: state.tables.cash_closings,
      },
      employees: state.employees ?? [],
    },
    null,
    2,
  );
}

export function importLocalBackup(rawJson: string): void {
  const parsed = JSON.parse(rawJson) as Partial<{
    version: number;
    seq: LocalDbState["seq"];
    tables: Partial<LocalDbState["tables"]>;
    employees: EmployeeRecord[];
  }>;
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !parsed.tables ||
    typeof parsed.tables !== "object"
  ) {
    throw new Error("El archivo no tiene un formato de respaldo válido.");
  }
  const current = loadState();
  const businessTables = [
    "settings",
    "categories",
    "products",
    "clients",
    "suppliers",
    "sales_docs",
    "payments",
    "purchases",
    "stock_movements",
    "cash_closings",
  ] as const;

  for (const t of businessTables) {
    const incoming = parsed.tables[t];
    if (Array.isArray(incoming)) {
      current.tables[t] = incoming;
    }
  }
  if (Array.isArray(parsed.employees)) {
    current.employees = parsed.employees;
  }
  if (parsed.seq && typeof parsed.seq === "object") {
    current.seq = {
      cotizacion: Number(parsed.seq.cotizacion ?? current.seq.cotizacion) || 0,
      pedido: Number(parsed.seq.pedido ?? current.seq.pedido) || 0,
      factura: Number(parsed.seq.factura ?? current.seq.factura) || 0,
      compra: Number(parsed.seq.compra ?? current.seq.compra) || 0,
    };
  }
  saveState(current);
}

export function hasLocalUsers(): boolean {
  return loadState().users.length > 0;
}

export async function enterLocalAdmin(
  emailInput?: string,
  nameInput?: string,
): Promise<LocalSession> {
  // Atajo solo para desarrollo y pruebas: en producción no existe.
  if (!import.meta.env.DEV) {
    throw new Error("Acceso directo deshabilitado en producción.");
  }
  const state = loadState();
  const existingAdmin = state.users.find(
    (u) => isAdminUser(state, u.id) && isMemberUser(state, u.id),
  );
  if (existingAdmin) {
    const session: LocalSession = {
      access_token: `local.${existingAdmin.id}.${Date.now()}`,
      user: { id: existingAdmin.id, email: existingAdmin.email },
    };
    saveSession(session);
    emitAuth("SIGNED_IN", session);
    return session;
  }

  const rawEmail = emailInput?.trim().toLowerCase();
  const cleanEmail = rawEmail && rawEmail.includes("@") ? rawEmail : "admin@elnonno.local";
  const now = new Date().toISOString();

  const existingByEmail = state.users.find((u) => u.email.toLowerCase() === cleanEmail);
  let targetUserId: string;
  let targetEmail: string;

  if (existingByEmail) {
    targetUserId = existingByEmail.id;
    targetEmail = existingByEmail.email;
    const prof = state.tables.profiles.find((p) => p["id"] === targetUserId);
    if (prof) {
      prof["active"] = true;
    } else {
      state.tables.profiles.push({
        id: targetUserId,
        display_name: existingByEmail.fullName || "Directivo",
        email: targetEmail,
        active: true,
        created_at: now,
      });
    }
    if (
      !state.tables.user_roles.some((r) => r["user_id"] === targetUserId && r["role"] === "admin")
    ) {
      state.tables.user_roles.push({ id: newId(), user_id: targetUserId, role: "admin" });
    }
  } else {
    targetUserId = newId();
    targetEmail = cleanEmail;
    const fullName = nameInput?.trim() || "Directivo";
    const passwordHash = await hashPassword("elnonno-local", targetUserId);
    state.users.push({
      id: targetUserId,
      email: targetEmail,
      passwordHash,
      fullName,
      createdAt: now,
    });
    state.tables.profiles.push({
      id: targetUserId,
      display_name: fullName,
      email: targetEmail,
      active: true,
      created_at: now,
    });
    state.tables.user_roles.push({ id: newId(), user_id: targetUserId, role: "empleado" });
    state.tables.user_roles.push({ id: newId(), user_id: targetUserId, role: "admin" });
  }

  saveState(state);
  const session: LocalSession = {
    access_token: `local.${targetUserId}.${Date.now()}`,
    user: { id: targetUserId, email: targetEmail },
  };
  saveSession(session);
  emitAuth("SIGNED_IN", session);
  return session;
}

export async function createLocalUser({
  email,
  password,
  fullName,
  profile,
}: {
  email: string;
  password: string;
  fullName: string;
  profile: string;
}): Promise<{ id: string; email: string }> {
  const state = loadState();
  const session = loadSession();
  if (!session || !isAdminUser(state, session.user.id)) {
    throw new Error("Solo un directivo puede crear usuarios.");
  }
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes("@")) {
    throw new Error("Escribe un correo válido.");
  }
  if (password.length < 6) {
    throw new Error("La clave debe tener al menos 6 caracteres.");
  }
  if (state.users.some((u) => u.email.toLowerCase() === cleanEmail)) {
    throw new Error("Ese correo ya está registrado.");
  }
  const userId = newId();
  const now = new Date().toISOString();
  const name = fullName.trim() || cleanEmail.split("@")[0] || "Usuario";
  const passwordHash = await hashPassword(password, userId);

  const sRow = Array.isArray(state.tables.settings) ? state.tables.settings[0] : undefined;
  const unpacked = unpackSettingsProfiles(String(sRow?.["price_list_note"] ?? ""));
  const available = getAvailableProfiles(unpacked);
  const chosenDef = available.find((p) => p.id === profile);
  const baseRole = chosenDef
    ? effectiveBaseRole(chosenDef)
    : profile === "admin"
      ? "admin"
      : profile === "vendedor"
        ? "vendedor"
        : "empleado";

  state.users.push({
    id: userId,
    email: cleanEmail,
    passwordHash,
    fullName: name,
    createdAt: now,
  });
  state.tables.profiles.push({
    id: userId,
    display_name: name,
    email: cleanEmail,
    active: true,
    created_at: now,
  });
  state.tables.user_roles.push({
    id: newId(),
    user_id: userId,
    role: baseRole === "admin" ? "empleado" : baseRole,
  });
  if (profile === "admin") {
    state.tables.user_roles.push({ id: newId(), user_id: userId, role: "admin" });
  }
  if (profile !== "admin" && profile !== "empleado" && sRow) {
    sRow["price_list_note"] = packSettingsProfiles(unpacked.note, {
      userProfiles: { ...unpacked.userProfiles, [userId]: profile },
      customProfiles: unpacked.customProfiles,
      disabledProfiles: unpacked.disabledProfiles,
    });
  }

  const matchingSeed = DEFAULT_LOCAL_ACCOUNTS.find((a) => a.email === cleanEmail);
  if (matchingSeed && Array.isArray(state.deletedSeedIds)) {
    state.deletedSeedIds = state.deletedSeedIds.filter((id) => id !== matchingSeed.id);
  }
  saveState(state);
  return { id: userId, email: cleanEmail };
}

export function deleteLocalUser(userId: string): { selfDeleted: boolean } {
  const state = loadState();
  const session = loadSession();
  if (!session || !isAdminUser(state, session.user.id)) {
    throw new Error("Solo un directivo puede eliminar usuarios.");
  }
  const target =
    state.users.find((u) => u.id === userId) ??
    state.tables.profiles.find((p) => p["id"] === userId);
  if (!target) {
    throw new Error("Usuario no encontrado.");
  }
  const targetEmail = String(("email" in target ? target.email : "") ?? "")
    .trim()
    .toLowerCase();
  if (targetEmail === "inversioneselnonno2025ca@gmail.com") {
    throw new Error("No puedes eliminar al Directivo principal del sistema.");
  }
  const isSelf = userId === session.user.id;
  state.users = state.users.filter((u) => u.id !== userId);
  state.tables.profiles = state.tables.profiles.filter((p) => p["id"] !== userId);
  state.tables.user_roles = state.tables.user_roles.filter((r) => r["user_id"] !== userId);
  if (Array.isArray(state.tables.settings) && state.tables.settings[0]) {
    const sRow = state.tables.settings[0];
    const unpacked = unpackSettingsProfiles(String(sRow["price_list_note"] ?? ""));
    if (unpacked.userProfiles[userId]) {
      const nextProfiles = { ...unpacked.userProfiles };
      delete nextProfiles[userId];
      sRow["price_list_note"] = packSettingsProfiles(unpacked.note, {
        userProfiles: nextProfiles,
        customProfiles: unpacked.customProfiles,
        disabledProfiles: unpacked.disabledProfiles,
      });
    }
  }
  if (Array.isArray(state.employees)) {
    state.employees = state.employees.map((e) =>
      e.user_id === userId ? { ...e, user_id: null } : e,
    );
  }
  const matchingSeed = DEFAULT_LOCAL_ACCOUNTS.find(
    (a) => a.id === userId || a.email === targetEmail,
  );
  if (matchingSeed) {
    const prev = Array.isArray(state.deletedSeedIds) ? state.deletedSeedIds : [];
    if (!prev.includes(matchingSeed.id)) {
      state.deletedSeedIds = [...prev, matchingSeed.id];
    }
  }
  saveState(state);
  if (isSelf) {
    saveSession(null);
    emitAuth("SIGNED_OUT", null);
  }
  return { selfDeleted: isSelf };
}

export async function setLocalUserPassword(userId: string, newPassword: string): Promise<void> {
  const state = loadState();
  const session = loadSession();
  if (!session || !isAdminUser(state, session.user.id)) {
    throw new Error("Solo un directivo puede cambiar la clave de otro usuario.");
  }
  if (newPassword.length < 6) {
    throw new Error("La clave debe tener al menos 6 caracteres.");
  }
  const user = state.users.find((u) => u.id === userId);
  if (!user) {
    throw new Error("Usuario no encontrado.");
  }
  user.passwordHash = await hashPassword(newPassword, user.id);
  delete user.seedPassword;
  saveState(state);
}

export interface LocalLoginAccount {
  id: string;
  email: string;
  fullName: string;
  roleLabel: string;
  profile: UserProfileKind;
  photo?: string;
}

export function listLocalLoginAccounts(): {
  companyName: string;
  companyRif: string;
  accounts: LocalLoginAccount[];
} {
  const state = loadState();
  const sRow = state.tables.settings?.[0];
  const companyName = String(sRow?.["company_name"] ?? "Inversiones El Nonno, C.A.");
  const companyRif = String(sRow?.["rif"] ?? "");
  const parsedSettings = unpackSettingsProfiles(String(sRow?.["price_list_note"] ?? ""));
  const presetTitles = new Map<string, string>(
    DEFAULT_LOCAL_ACCOUNTS.map((a) => [a.id, a.roleTitle]),
  );
  const empByUser = new Map<string, EmployeeRecord>();
  const empByEmail = new Map<string, EmployeeRecord>();
  for (const emp of state.employees ?? []) {
    if (emp.user_id) empByUser.set(emp.user_id, emp);
    if (emp.email) empByEmail.set(emp.email.trim().toLowerCase(), emp);
  }

  const accounts: LocalLoginAccount[] = [];
  for (const prof of state.tables.profiles ?? []) {
    if (prof["active"] !== true) continue;
    const id = String(prof["id"] ?? "");
    const email = String(prof["email"] ?? "");
    if (!id || !email) continue;
    const isAdmin = (state.tables.user_roles ?? []).some(
      (r) => r["user_id"] === id && r["role"] === "admin",
    );
    const def = resolveProfileDefinition(id, isAdmin, parsedSettings);
    const profile = effectiveBaseRole(def);
    const fullName =
      String(prof["display_name"] ?? email.split("@")[0] ?? "Usuario").trim() || "Usuario";
    const roleLabel = presetTitles.get(id) ?? def.badge;
    const matchedEmp = empByUser.get(id) ?? empByEmail.get(email.trim().toLowerCase());
    accounts.push({
      id,
      email,
      fullName,
      roleLabel,
      profile,
      ...(matchedEmp?.photo ? { photo: matchedEmp.photo } : {}),
    });
  }

  return { companyName, companyRif, accounts };
}

export function listLocalEmployees(): EmployeeRecord[] {
  const state = loadState();
  return [...(state.employees ?? [])].sort((a, b) => a.name.localeCompare(b.name));
}

export function upsertLocalEmployee(
  input: Omit<EmployeeRecord, "id" | "created_at"> & { id?: string; created_at?: string },
): EmployeeRecord {
  const state = loadState();
  const list = [...(state.employees ?? [])];
  const now = new Date().toISOString();
  const id = input.id || newId();
  const idx = list.findIndex((e) => e.id === id);
  const record: EmployeeRecord = {
    ...input,
    id,
    created_at: idx >= 0 ? list[idx]!.created_at : input.created_at || now,
  };
  if (idx >= 0) list[idx] = record;
  else list.push(record);
  state.employees = list;
  saveState(state);
  return record;
}

export function removeLocalEmployee(id: string): void {
  const state = loadState();
  state.employees = (state.employees ?? []).filter((e) => e.id !== id);
  saveState(state);
}
