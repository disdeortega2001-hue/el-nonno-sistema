import type { Presentation } from "./pricing";

export interface ComboComponent {
  product_id: string;
  code: string;
  name: string;
  unit: string;
  qty: number;
}

export interface ProductMeta {
  brand?: string;
  barcode?: string;
  location?: string;
  notes?: string;
  image?: string;
  expiryDate?: string;
  combo?: ComboComponent[];
}

export interface ClientMeta {
  contact?: string;
  phone2?: string;
  email?: string;
  zone?: string;
  notes?: string;
}

export interface SupplierMeta {
  contact?: string;
  phone2?: string;
  email?: string;
  terms?: string;
  notes?: string;
}

interface RawMetaEntry {
  __meta: true;
  brand?: string;
  barcode?: string;
  location?: string;
  notes?: string;
  image?: string;
  expiryDate?: string;
  combo?: ComboComponent[];
}

function isMetaEntry(x: unknown): x is RawMetaEntry {
  return typeof x === "object" && x !== null && (x as Record<string, unknown>)["__meta"] === true;
}

function cleanComboList(raw: unknown): ComboComponent[] {
  if (!Array.isArray(raw)) return [];
  const out: ComboComponent[] = [];
  for (const c of raw) {
    if (!c || typeof c !== "object") continue;
    const rec = c as Record<string, unknown>;
    const product_id = String(rec["product_id"] ?? "").trim();
    const qty = Number(rec["qty"] ?? 0);
    if (!product_id || !(qty > 0)) continue;
    out.push({
      product_id,
      code: String(rec["code"] ?? ""),
      name: String(rec["name"] ?? ""),
      unit: String(rec["unit"] ?? "und"),
      qty,
    });
  }
  return out;
}

/** Splits stored JSONB presentations into pure Presentation[] and optional ProductMeta. */
export function unpackProductPresentations(raw: unknown): {
  presentations: Presentation[];
  meta: ProductMeta;
} {
  if (!Array.isArray(raw)) return { presentations: [], meta: {} };
  const presentations: Presentation[] = [];
  let meta: ProductMeta = {};
  for (const item of raw) {
    if (isMetaEntry(item)) {
      const combo = cleanComboList(item.combo);
      meta = {
        ...(item.brand ? { brand: item.brand } : {}),
        ...(item.barcode ? { barcode: item.barcode } : {}),
        ...(item.location ? { location: item.location } : {}),
        ...(item.notes ? { notes: item.notes } : {}),
        ...(item.image ? { image: item.image } : {}),
        ...(item.expiryDate ? { expiryDate: String(item.expiryDate).trim() } : {}),
        ...(combo.length > 0 ? { combo } : {}),
      };
    } else if (typeof item === "object" && item !== null && "name" in item && "qty" in item) {
      presentations.push(item as Presentation);
    }
  }
  return { presentations, meta };
}

/** Packs Presentation[] and optional ProductMeta back into the presentations JSONB column. */
export function packProductPresentations(
  presentations: Presentation[],
  meta: ProductMeta,
): unknown[] {
  const cleanMeta: RawMetaEntry = { __meta: true };
  let hasMeta = false;
  if (meta.brand?.trim()) {
    cleanMeta.brand = meta.brand.trim();
    hasMeta = true;
  }
  if (meta.barcode?.trim()) {
    cleanMeta.barcode = meta.barcode.trim();
    hasMeta = true;
  }
  if (meta.location?.trim()) {
    cleanMeta.location = meta.location.trim();
    hasMeta = true;
  }
  if (meta.notes?.trim()) {
    cleanMeta.notes = meta.notes.trim();
    hasMeta = true;
  }
  if (meta.image?.trim()) {
    cleanMeta.image = meta.image.trim();
    hasMeta = true;
  }
  if (meta.expiryDate?.trim()) {
    cleanMeta.expiryDate = meta.expiryDate.trim();
    hasMeta = true;
  }
  const combo = cleanComboList(meta.combo);
  if (combo.length > 0) {
    cleanMeta.combo = combo;
    hasMeta = true;
  }
  return hasMeta ? [...presentations, cleanMeta] : [...presentations];
}

const META_PREFIX = "[Datos:";
const META_REGEX = /\n?\[Datos:\s*([^\]]+)\]\s*$/;

/** Encodes address + labeled optional fields in a readable single text column. */
export function packAddressMeta(address: string, entries: [string, string | undefined][]): string {
  const base = address.trim();
  const parts = entries
    .map(([label, val]) => [label, (val ?? "").replace(/[|\]]/g, " ").trim()] as const)
    .filter(([, val]) => val.length > 0)
    .map(([label, val]) => `${label}: ${val}`);
  if (parts.length === 0) return base;
  const block = `${META_PREFIX} ${parts.join(" | ")}]`;
  return base ? `${base}\n${block}` : block;
}

/** Extracts plain address and labeled optional fields from an address column. */
export function unpackAddressMeta<T extends string>(
  raw: string | null | undefined,
  labelToKey: Record<string, T>,
): { address: string; meta: Partial<Record<T, string>> } {
  const text = raw ?? "";
  const match = text.match(META_REGEX);
  if (!match) return { address: text.trim(), meta: {} };
  const address = text.slice(0, match.index).trim();
  const meta: Partial<Record<T, string>> = {};
  for (const seg of match[1]!.split("|")) {
    const colon = seg.indexOf(":");
    if (colon === -1) continue;
    const label = seg.slice(0, colon).trim();
    const value = seg.slice(colon + 1).trim();
    const key = labelToKey[label];
    if (key && value) meta[key] = value;
  }
  return { address, meta };
}

export const CLIENT_META_LABELS: Record<string, keyof ClientMeta> = {
  Contacto: "contact",
  "Tel. Alt": "phone2",
  Correo: "email",
  Zona: "zone",
  Notas: "notes",
};

export const SUPPLIER_META_LABELS: Record<string, keyof SupplierMeta> = {
  Contacto: "contact",
  "Tel. Alt": "phone2",
  Correo: "email",
  Condiciones: "terms",
  Notas: "notes",
};

export function unpackClient(address: string | null | undefined) {
  return unpackAddressMeta<keyof ClientMeta>(address, CLIENT_META_LABELS);
}

export function packClient(address: string, meta: ClientMeta) {
  return packAddressMeta(address, [
    ["Contacto", meta.contact],
    ["Tel. Alt", meta.phone2],
    ["Correo", meta.email],
    ["Zona", meta.zone],
    ["Notas", meta.notes],
  ]);
}

export function unpackSupplier(address: string | null | undefined) {
  return unpackAddressMeta<keyof SupplierMeta>(address, SUPPLIER_META_LABELS);
}

export function packSupplier(address: string, meta: SupplierMeta) {
  return packAddressMeta(address, [
    ["Contacto", meta.contact],
    ["Tel. Alt", meta.phone2],
    ["Correo", meta.email],
    ["Condiciones", meta.terms],
    ["Notas", meta.notes],
  ]);
}

const PROFILES_PREFIX = "[Perfiles:";
const PROFILES_REGEX = /\n?\[Perfiles:\s*([^\]]*)\]\s*$/;
const ROLES_CFG_PREFIX = "[RolesConfig:";
const ROLES_CFG_REGEX = /\n?\[RolesConfig:\s*(\{[\s\S]*?\})\]\s*$/;

export interface StoredProfileMeta {
  id: string;
  label: string;
  description: string;
  routes: string[];
  canModifyCatalog: boolean;
  canReserveOrders: boolean;
  canCollectDebt: boolean;
  canVoidOrCancelDocs: boolean;
  canViewCosts: boolean;
}

export interface SettingsProfilesConfig {
  userProfiles: Record<string, string>;
  customProfiles: StoredProfileMeta[];
  disabledProfiles: string[];
}

function stripRolesConfigBlock(raw: string): {
  rest: string;
  customProfiles: StoredProfileMeta[];
  disabledProfiles: string[];
} {
  const match = raw.match(ROLES_CFG_REGEX);
  if (!match) return { rest: raw, customProfiles: [], disabledProfiles: [] };
  const rest = raw.slice(0, match.index).trim();
  try {
    const parsed = JSON.parse(match[1]!) as {
      c?: Partial<StoredProfileMeta>[];
      d?: string[];
    };
    const customProfiles: StoredProfileMeta[] = Array.isArray(parsed.c)
      ? parsed.c
          .filter(
            (item) =>
              item &&
              typeof item.id === "string" &&
              item.id.trim().length > 0 &&
              item.id !== "admin",
          )
          .map((item) => ({
            id: String(item.id)
              .replace(/[|=\]\s]/g, "")
              .slice(0, 32),
            label:
              String(item.label ?? "Perfil")
                .trim()
                .slice(0, 40) || "Perfil",
            description: String(item.description ?? "")
              .trim()
              .slice(0, 180),
            routes: Array.isArray(item.routes)
              ? item.routes
                  .map((r) => String(r).trim())
                  .filter(Boolean)
                  .slice(0, 20)
              : ["/mostrador"],
            canModifyCatalog: Boolean(item.canModifyCatalog),
            canReserveOrders: Boolean(item.canReserveOrders),
            canCollectDebt: Boolean(item.canCollectDebt),
            canVoidOrCancelDocs: Boolean(item.canVoidOrCancelDocs),
            canViewCosts: Boolean(item.canViewCosts),
          }))
      : [];
    const disabledProfiles: string[] = Array.isArray(parsed.d)
      ? parsed.d.map((x) => String(x).trim()).filter((x) => x.length > 0 && x !== "admin")
      : [];
    return { rest, customProfiles, disabledProfiles };
  } catch {
    return { rest, customProfiles: [], disabledProfiles: [] };
  }
}

/** Extracts plain price_list_note and assigned non-admin profile overrides (e.g. "vendedor" or custom ID). */
export function unpackSettingsNote(raw: string | null | undefined): {
  note: string;
  userProfiles: Record<string, string>;
} {
  const { rest } = stripRolesConfigBlock(raw ?? "");
  const match = rest.match(PROFILES_REGEX);
  if (!match) return { note: rest.trim(), userProfiles: {} };
  const note = rest.slice(0, match.index).trim();
  const userProfiles: Record<string, string> = {};
  for (const seg of match[1]!.split("|")) {
    const eq = seg.indexOf("=");
    if (eq === -1) continue;
    const uid = seg.slice(0, eq).trim();
    const role = seg.slice(eq + 1).trim();
    if (uid && role && role !== "empleado") userProfiles[uid] = role;
  }
  return { note, userProfiles };
}

/** Extracts footer note, user profile assignments, custom profiles, and hidden built-ins. */
export function unpackSettingsProfiles(raw: string | null | undefined): {
  note: string;
  userProfiles: Record<string, string>;
  customProfiles: StoredProfileMeta[];
  disabledProfiles: string[];
} {
  const { rest, customProfiles, disabledProfiles } = stripRolesConfigBlock(raw ?? "");
  const { note, userProfiles } = unpackSettingsNote(rest);
  return { note, userProfiles, customProfiles, disabledProfiles };
}

/** Packs clean price_list_note and non-admin profile overrides into settings.price_list_note. */
export function packSettingsNote(note: string, userProfiles: Record<string, string>): string {
  const base = note.trim();
  const entries = Object.entries(userProfiles)
    .filter(
      ([uid, role]) =>
        uid.trim().length > 0 && role.trim().length > 0 && role !== "empleado" && role !== "admin",
    )
    .map(([uid, role]) => `${uid.replace(/[|=\]\s]/g, "")}=${role.replace(/[|=\]\s]/g, "")}`)
    .sort();
  if (entries.length === 0) return base;
  const block = `${PROFILES_PREFIX} ${entries.join("|")}]`;
  return base ? `${base}\n${block}` : block;
}

/** Packs note, user profile assignments, and custom/disabled access profiles within 4000 chars. */
export function packSettingsProfiles(note: string, config: SettingsProfilesConfig): string {
  const withAssignments = packSettingsNote(note, config.userProfiles);
  const customClean = (config.customProfiles ?? [])
    .filter((c) => c.id && c.id !== "admin")
    .map((c) => ({
      id: c.id.replace(/[|=\]\s]/g, "").slice(0, 32),
      label: c.label.trim().slice(0, 40),
      description: c.description.trim().slice(0, 180),
      routes: c.routes,
      canModifyCatalog: Boolean(c.canModifyCatalog),
      canReserveOrders: Boolean(c.canReserveOrders),
      canCollectDebt: Boolean(c.canCollectDebt),
      canVoidOrCancelDocs: Boolean(c.canVoidOrCancelDocs),
      canViewCosts: Boolean(c.canViewCosts),
    }));
  const disabledClean = [
    ...new Set((config.disabledProfiles ?? []).filter((d) => d && d !== "admin")),
  ];
  if (customClean.length === 0 && disabledClean.length === 0) return withAssignments;
  const payload = JSON.stringify({
    ...(customClean.length > 0 ? { c: customClean } : {}),
    ...(disabledClean.length > 0 ? { d: disabledClean } : {}),
  });
  const block = `${ROLES_CFG_PREFIX} ${payload}]`;
  const combined = withAssignments ? `${withAssignments}\n${block}` : block;
  if (combined.length > 4000) {
    throw new Error(
      "El límite de perfiles personalizados está lleno. Elimina alguno o acorta las descripciones.",
    );
  }
  return combined;
}

// ---------- Cash closings metadata (expenses + multi-shift closings) ----------
export interface CashExpense {
  id: string;
  time: string;
  concept: string;
  category: "gasto" | "proveedor" | "retiro" | "reembolso";
  currency: "usd" | "bs";
  amount_usd: number;
  amount_bs: number;
  ref?: string | undefined;
  by?: string | undefined;
}

export interface CashShift {
  id: string;
  label: string;
  closed_at: string;
  closed_by_name: string;
  opening_usd: number;
  opening_bs: number;
  counted_usd: number;
  counted_bs: number;
  expected_usd: number;
  expected_bs: number;
  pos_batch: string;
  pos_amount_bs: number;
  note: string;
}

export interface ClosingMeta {
  expenses: CashExpense[];
  shifts: CashShift[];
}

const CLOSING_REGEX = /\n?\[CajaMeta:\s*(\{[\s\S]*\})\]\s*$/;

export function unpackClosingNote(raw: string | null | undefined): {
  note: string;
  meta: ClosingMeta;
} {
  const text = raw ?? "";
  const match = text.match(CLOSING_REGEX);
  if (!match) return { note: text.trim(), meta: { expenses: [], shifts: [] } };
  const note = text.slice(0, match.index).trim();
  try {
    const parsed = JSON.parse(match[1]!) as Partial<ClosingMeta>;
    return {
      note,
      meta: {
        expenses: Array.isArray(parsed.expenses) ? parsed.expenses : [],
        shifts: Array.isArray(parsed.shifts) ? parsed.shifts : [],
      },
    };
  } catch {
    return { note, meta: { expenses: [], shifts: [] } };
  }
}

export function packClosingNote(note: string, meta: ClosingMeta): string {
  const base = note.trim();
  const hasExpenses = meta.expenses.length > 0;
  const hasShifts = meta.shifts.length > 0;
  if (!hasExpenses && !hasShifts) return base;
  const block = `[CajaMeta: ${JSON.stringify({ expenses: meta.expenses, shifts: meta.shifts })}]`;
  return base ? `${base}\n${block}` : block;
}

// ---------- Sales document metadata (discounts, IVA/IGTF, partial returns, delivery notes) ----------
export interface DocReturnEntry {
  at: string;
  reason: string;
  amount_usd: number;
  items: { name: string; count: number; amount_usd: number }[];
}

export interface DeliveryNoteMeta {
  driver?: string;
  receiver?: string;
  phone?: string;
  address?: string;
  dispatchedAt?: string;
}

export interface DocMeta {
  subtotal?: number;
  discountPct?: number;
  discountUsd?: number;
  ivaPct?: number;
  ivaUsd?: number;
  igtfPct?: number;
  igtfUsd?: number;
  returns?: DocReturnEntry[];
  delivery?: DeliveryNoteMeta;
}

const DOC_META_REGEX = /\n?\[DocMeta:\s*(\{[\s\S]*\})\]\s*$/;

export function unpackDocNote(raw: string | null | undefined): {
  note: string;
  meta: DocMeta;
} {
  const text = raw ?? "";
  const match = text.match(DOC_META_REGEX);
  if (!match) return { note: text.trim(), meta: {} };
  const note = text.slice(0, match.index).trim();
  try {
    const parsed = JSON.parse(match[1]!) as DocMeta;
    return { note, meta: parsed && typeof parsed === "object" ? parsed : {} };
  } catch {
    return { note, meta: {} };
  }
}

export function packDocNote(note: string, meta: DocMeta): string {
  const base = note.trim();
  const clean: DocMeta = {};
  if (meta.subtotal !== undefined) clean.subtotal = meta.subtotal;
  if (meta.discountPct && meta.discountPct > 0) clean.discountPct = meta.discountPct;
  if (meta.discountUsd && meta.discountUsd > 0) clean.discountUsd = meta.discountUsd;
  if (meta.ivaPct && meta.ivaPct > 0) clean.ivaPct = meta.ivaPct;
  if (meta.ivaUsd && meta.ivaUsd > 0) clean.ivaUsd = meta.ivaUsd;
  if (meta.igtfPct && meta.igtfPct > 0) clean.igtfPct = meta.igtfPct;
  if (meta.igtfUsd && meta.igtfUsd > 0) clean.igtfUsd = meta.igtfUsd;
  if (meta.returns && meta.returns.length > 0) clean.returns = meta.returns;
  if (meta.delivery) {
    const d: DeliveryNoteMeta = {};
    if (meta.delivery.driver?.trim()) d.driver = meta.delivery.driver.trim();
    if (meta.delivery.receiver?.trim()) d.receiver = meta.delivery.receiver.trim();
    if (meta.delivery.phone?.trim()) d.phone = meta.delivery.phone.trim();
    if (meta.delivery.address?.trim()) d.address = meta.delivery.address.trim();
    if (meta.delivery.dispatchedAt?.trim()) d.dispatchedAt = meta.delivery.dispatchedAt.trim();
    if (Object.keys(d).length > 0) clean.delivery = d;
  }
  if (Object.keys(clean).length === 0) return base;
  const block = `[DocMeta: ${JSON.stringify(clean)}]`;
  return base ? `${base}\n${block}` : block;
}

// ---------- Purchase metadata (due date + supplier payment log) ----------
export interface PurchasePaymentEntry {
  at: string;
  amount_usd: number;
  amount_bs?: number;
  method?: string;
  reference?: string;
  by?: string;
  note?: string;
}

export interface PurchaseMeta {
  dueDate?: string;
  payments?: PurchasePaymentEntry[];
}

const PURCHASE_META_REGEX = /\n?\[CompraMeta:\s*(\{[\s\S]*\})\]\s*$/;

export function unpackPurchaseNote(raw: string | null | undefined): {
  note: string;
  meta: PurchaseMeta;
} {
  const text = raw ?? "";
  const match = text.match(PURCHASE_META_REGEX);
  if (!match) return { note: text.trim(), meta: {} };
  const note = text.slice(0, match.index).trim();
  try {
    const parsed = JSON.parse(match[1]!) as PurchaseMeta;
    return {
      note,
      meta: {
        ...(parsed?.dueDate ? { dueDate: String(parsed.dueDate) } : {}),
        ...(Array.isArray(parsed?.payments) ? { payments: parsed.payments } : {}),
      },
    };
  } catch {
    return { note, meta: {} };
  }
}

export function packPurchaseNote(note: string, meta: PurchaseMeta): string {
  const base = note.trim();
  const clean: PurchaseMeta = {};
  if (meta.dueDate?.trim()) clean.dueDate = meta.dueDate.trim();
  if (meta.payments && meta.payments.length > 0) clean.payments = meta.payments;
  if (Object.keys(clean).length === 0) return base;
  const block = `[CompraMeta: ${JSON.stringify(clean)}]`;
  return base ? `${base}\n${block}` : block;
}
