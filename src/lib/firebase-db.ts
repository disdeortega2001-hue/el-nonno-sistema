import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getRedirectResult,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updatePassword,
  updateProfile,
  type Unsubscribe,
  type User,
} from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from "firebase/firestore";
import type {
  CashClosing,
  Category,
  Client,
  EmployeeRecord,
  Payment,
  PaymentInput,
  Product,
  Profile,
  Purchase,
  PurchaseItem,
  SalesDoc,
  Settings,
  StockMovement,
  Supplier,
  UserRole,
} from "./db";
import { normalizeWeekdayList } from "./employees";
import { localDay, round2 } from "./format";
import {
  auth,
  db,
  getWorkerFirebaseAuth,
  googleProvider,
  handleFirestoreError,
  OperationType,
  sha256Hex,
} from "./firebase";
import {
  packClosingNote,
  packDocNote,
  packProductPresentations,
  packPurchaseNote,
  packSettingsProfiles,
  unpackClosingNote,
  unpackDocNote,
  unpackProductPresentations,
  unpackPurchaseNote,
  unpackSettingsProfiles,
  type CashExpense,
  type PurchasePaymentEntry,
  type StoredProfileMeta,
} from "./meta";
import { componentDemandMap, linesTotal, reservedByProduct, round3, type DocItem } from "./pricing";
import {
  BUILTIN_PROFILES,
  effectiveBaseRole,
  getAvailableProfiles,
  resolveProfileDefinition,
  type UserProfileKind,
} from "./roles";

const BIZ_ID = "el-nonno";
export const PRIMARY_CLOUD_ADMIN_EMAIL = "inversioneselnonno2025ca@gmail.com";
const BOOTSTRAP_ADMIN_EMAILS = new Set([PRIMARY_CLOUD_ADMIN_EMAIL]);
const INTERNAL_USER_DOMAIN = "elnonno.cloud";

export interface PresetCloudUser {
  id: string;
  username: string;
  fullName: string;
  roleLabel: string;
  profile: UserProfileKind;
}

export const PRESET_CLOUD_TEAM_USERS: PresetCloudUser[] = [
  {
    id: "preset-angela",
    username: "angela",
    fullName: "Admin Angela",
    roleLabel: "Directivo",
    profile: "admin",
  },
  {
    id: "preset-luis",
    username: "luis",
    fullName: "Admin Luis",
    roleLabel: "Directivo",
    profile: "admin",
  },
  {
    id: "preset-vendedor",
    username: "vendedor",
    fullName: "Vendedor",
    roleLabel: "Vendedor",
    profile: "vendedor",
  },
];

export function normalizeCloudLoginIdentifier(raw: string): {
  email: string;
  isUsernameAlias: boolean;
  usernameLabel: string;
} {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return { email: "", isUsernameAlias: false, usernameLabel: "" };
  if (trimmed === "admin" || trimmed === "principal" || trimmed === "admin principal") {
    return {
      email: PRIMARY_CLOUD_ADMIN_EMAIL,
      isUsernameAlias: false,
      usernameLabel: "admin",
    };
  }
  if (trimmed === "admin angela" || trimmed === "admin.angela") {
    return {
      email: `angela@${INTERNAL_USER_DOMAIN}`,
      isUsernameAlias: true,
      usernameLabel: "angela",
    };
  }
  if (trimmed === "admin luis" || trimmed === "admin.luis") {
    return {
      email: `luis@${INTERNAL_USER_DOMAIN}`,
      isUsernameAlias: true,
      usernameLabel: "luis",
    };
  }
  if (trimmed.includes("@")) {
    const isAlias = trimmed.endsWith(`@${INTERNAL_USER_DOMAIN}`);
    return {
      email: trimmed,
      isUsernameAlias: isAlias,
      usernameLabel: isAlias ? trimmed.slice(0, -(INTERNAL_USER_DOMAIN.length + 1)) : trimmed,
    };
  }
  const slug = trimmed
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9._-]+/g, ".")
    .replace(/^\.+|\.+$/g, "");
  return {
    email: slug ? `${slug}@${INTERNAL_USER_DOMAIN}` : "",
    isUsernameAlias: true,
    usernameLabel: slug,
  };
}

export function formatCloudUserIdentifier(email: string | null | undefined): string {
  const clean = (email ?? "").trim().toLowerCase();
  if (!clean) return "—";
  if (clean === PRIMARY_CLOUD_ADMIN_EMAIL) return "Usuario: admin (Principal)";
  if (clean.endsWith(`@${INTERNAL_USER_DOMAIN}`)) {
    return `Usuario: ${clean.slice(0, -(INTERNAL_USER_DOMAIN.length + 1))}`;
  }
  return clean;
}

function padCloudPin(rawPassword: string): string {
  return `EN#${rawPassword}#elnonno`;
}

export interface MemberInvite {
  id: string;
  email: string;
  display_name: string;
  role: UserProfileKind;
  createdBy: string;
  created_at: string;
}

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "id-" + Math.random().toString(36).slice(2, 11) + "-" + Date.now().toString(36);
}

function clip(val: unknown, maxLen: number): string {
  return String(val ?? "")
    .trim()
    .slice(0, maxLen);
}

function safeIdOrNull(val: unknown): string | null {
  const s = String(val ?? "").trim();
  if (!s) return null;
  if (/^[a-zA-Z0-9_-]+$/.test(s) && s.length <= 128) return s;
  return null;
}

function toIso(val: unknown, fallback?: string): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (
    val &&
    typeof val === "object" &&
    "toDate" in val &&
    typeof (val as { toDate: () => Date }).toDate === "function"
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === "string" && val) return val;
  return fallback ?? new Date().toISOString();
}

function addDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function isBootstrapEmail(email: string | null | undefined): boolean {
  return BOOTSTRAP_ADMIN_EMAILS.has((email ?? "").trim().toLowerCase());
}

function defaultCategoriesSeed() {
  return [
    {
      id: "11111111-0000-0000-0000-000000000001",
      name: "Charcutería",
      image_key: "charcuteria",
      image_url: null,
      sort: 1,
    },
    {
      id: "11111111-0000-0000-0000-000000000002",
      name: "Congelados",
      image_key: "congelados",
      image_url: null,
      sort: 2,
    },
    {
      id: "11111111-0000-0000-0000-000000000003",
      name: "Envases/Desechables",
      image_key: "envases",
      image_url: null,
      sort: 3,
    },
    {
      id: "11111111-0000-0000-0000-000000000004",
      name: "Panadería",
      image_key: "panaderia",
      image_url: null,
      sort: 4,
    },
    {
      id: "11111111-0000-0000-0000-000000000005",
      name: "Víveres",
      image_key: "viveres",
      image_url: null,
      sort: 5,
    },
  ];
}

// ---------- Doc Mappers (also shared with onSnapshot real-time sync) ----------
export function mapSettingsDoc(raw: DocumentData): Settings {
  const { note, userProfiles, customProfiles, disabledProfiles } = unpackSettingsProfiles(
    String(raw["price_list_note"] ?? ""),
  );
  return {
    id: 1,
    company_name: String(raw["company_name"] ?? "Inversiones El Nonno, C.A."),
    rif: String(raw["rif"] ?? ""),
    phone: String(raw["phone"] ?? ""),
    address: String(raw["address"] ?? ""),
    rate: Number(raw["rate"] ?? 0),
    rate_source: String(raw["rate_source"] ?? "bcv"),
    rate_updated_at: String(raw["rate_updated_at"] ?? new Date().toISOString()),
    price_list_note: note,
    userProfiles,
    customProfiles,
    disabledProfiles,
  };
}

export function mapCategoryDoc(id: string, raw: DocumentData): Category {
  return {
    id: String(raw["id"] ?? id),
    name: String(raw["name"] ?? ""),
    sort: Number(raw["sort"] ?? 0),
    image_key: (raw["image_key"] as string | null) ?? null,
    image_url: (raw["image_url"] as string | null) ?? null,
    created_at: toIso(raw["createdAt"]),
  };
}

export function mapProductDoc(id: string, raw: DocumentData): Product {
  const { presentations, meta } = unpackProductPresentations(raw["presentations"]);
  return {
    id: String(raw["id"] ?? id),
    code: String(raw["code"] ?? ""),
    name: String(raw["name"] ?? ""),
    category_id: (raw["category_id"] as string | null) ?? null,
    unit: String(raw["unit"] ?? "und"),
    cost: Number(raw["cost"] ?? 0),
    price_detal: Number(raw["price_detal"] ?? 0),
    price_mayor: Number(raw["price_mayor"] ?? 0),
    stock: Number(raw["stock"] ?? 0),
    min_stock: Number(raw["min_stock"] ?? 0),
    active: Boolean(raw["active"] ?? true),
    presentations,
    meta,
    created_at: toIso(raw["createdAt"]),
  };
}

export function mapClientDoc(id: string, raw: DocumentData): Client {
  return {
    id: String(raw["id"] ?? id),
    name: String(raw["name"] ?? ""),
    rif: String(raw["rif"] ?? ""),
    phone: String(raw["phone"] ?? ""),
    address: String(raw["address"] ?? ""),
    kind: String(raw["kind"] ?? "detal"),
    credit_limit: Number(raw["credit_limit"] ?? 0),
    credit_days: Number(raw["credit_days"] ?? 0),
    active: Boolean(raw["active"] ?? true),
    created_at: toIso(raw["createdAt"]),
  };
}

export function mapSupplierDoc(id: string, raw: DocumentData): Supplier {
  return {
    id: String(raw["id"] ?? id),
    name: String(raw["name"] ?? ""),
    rif: String(raw["rif"] ?? ""),
    phone: String(raw["phone"] ?? ""),
    address: String(raw["address"] ?? ""),
    created_at: toIso(raw["createdAt"]),
  };
}

export function mapSalesDoc(id: string, raw: DocumentData): SalesDoc {
  return {
    id: String(raw["id"] ?? id),
    kind: String(raw["kind"] ?? "factura"),
    number: String(raw["number"] ?? ""),
    status: String(raw["status"] ?? "abierta"),
    client_id: (raw["client_id"] as string | null) ?? null,
    client_name: String(raw["client_name"] ?? "Cliente de contado"),
    price_kind: String(raw["price_kind"] ?? "detal"),
    payment_type: String(raw["payment_type"] ?? "contado"),
    items: (Array.isArray(raw["items"]) ? raw["items"] : []) as DocItem[],
    total_usd: Number(raw["total_usd"] ?? 0),
    paid_usd: Number(raw["paid_usd"] ?? 0),
    rate: Number(raw["rate"] ?? 0),
    note: String(raw["note"] ?? ""),
    source_id: (raw["source_id"] as string | null) ?? null,
    due_date: (raw["due_date"] as string | null) ?? null,
    created_by: (raw["created_by"] as string | null) ?? null,
    created_at: toIso(raw["createdAt"]),
  };
}

export function mapPaymentDoc(id: string, raw: DocumentData): Payment {
  return {
    id: String(raw["id"] ?? id),
    doc_id: (raw["doc_id"] as string | null) ?? null,
    client_id: (raw["client_id"] as string | null) ?? null,
    method: String(raw["method"] ?? "efectivo_usd"),
    amount_usd: Number(raw["amount_usd"] ?? 0),
    amount_bs: Number(raw["amount_bs"] ?? 0),
    rate: Number(raw["rate"] ?? 0),
    reference: String(raw["reference"] ?? ""),
    created_by: (raw["created_by"] as string | null) ?? null,
    created_at: toIso(raw["createdAt"]),
  };
}

export function mapPurchaseDoc(id: string, raw: DocumentData): Purchase {
  return {
    id: String(raw["id"] ?? id),
    number: String(raw["number"] ?? ""),
    supplier_id: (raw["supplier_id"] as string | null) ?? null,
    supplier_name: String(raw["supplier_name"] ?? ""),
    invoice_no: String(raw["invoice_no"] ?? ""),
    control_no: String(raw["control_no"] ?? ""),
    invoice_date: String(raw["invoice_date"] ?? ""),
    items: (Array.isArray(raw["items"]) ? raw["items"] : []) as PurchaseItem[],
    total_usd: Number(raw["total_usd"] ?? 0),
    paid_usd: Number(raw["paid_usd"] ?? 0),
    payment_type: String(raw["payment_type"] ?? "contado"),
    status: String(raw["status"] ?? "registrada"),
    rate: Number(raw["rate"] ?? 0),
    note: String(raw["note"] ?? ""),
    created_by: (raw["created_by"] as string | null) ?? null,
    created_at: toIso(raw["createdAt"]),
  };
}

export function mapMovementDoc(id: string, raw: DocumentData): StockMovement {
  return {
    id: String(raw["id"] ?? id),
    product_id: String(raw["product_id"] ?? ""),
    qty: Number(raw["qty"] ?? 0),
    kind: String(raw["kind"] ?? "ajuste"),
    reason: String(raw["reason"] ?? ""),
    ref: String(raw["ref"] ?? ""),
    created_by: (raw["created_by"] as string | null) ?? null,
    created_at: toIso(raw["createdAt"]),
  };
}

export function mapClosingDoc(id: string, raw: DocumentData): CashClosing {
  return {
    id: String(raw["id"] ?? id),
    day: String(raw["day"] ?? id),
    opening_usd: Number(raw["opening_usd"] ?? 0),
    opening_bs: Number(raw["opening_bs"] ?? 0),
    counted_usd: Number(raw["counted_usd"] ?? 0),
    counted_bs: Number(raw["counted_bs"] ?? 0),
    pos_batch: String(raw["pos_batch"] ?? ""),
    pos_amount_bs: Number(raw["pos_amount_bs"] ?? 0),
    note: String(raw["note"] ?? ""),
    closed_by: (raw["closed_by"] as string | null) ?? null,
    closed_at: String(raw["closed_at"] ?? toIso(raw["updatedAt"])),
  };
}

export function mapEmployeeDoc(id: string, raw: DocumentData): EmployeeRecord {
  const freq = String(raw["pay_frequency"] ?? "quincenal");
  return {
    id: String(raw["id"] ?? id),
    user_id: (raw["user_id"] as string | null) ?? null,
    name: String(raw["name"] ?? ""),
    cedula: String(raw["cedula"] ?? ""),
    role_title: String(raw["role_title"] ?? "Vendedor"),
    phone: String(raw["phone"] ?? ""),
    email: String(raw["email"] ?? ""),
    address: String(raw["address"] ?? ""),
    photo: String(raw["photo"] ?? ""),
    hire_date: String(raw["hire_date"] ?? ""),
    active: Boolean(raw["active"] ?? true),
    salary_usd: Number(raw["salary_usd"] ?? 0),
    pay_frequency: freq === "semanal" || freq === "mensual" ? freq : "quincenal",
    rest_days: normalizeWeekdayList(raw["rest_days"]),
    loans: Array.isArray(raw["loans"]) ? raw["loans"] : [],
    credits: Array.isArray(raw["credits"]) ? raw["credits"] : [],
    absences: Array.isArray(raw["absences"]) ? raw["absences"] : [],
    notes: String(raw["notes"] ?? ""),
    created_at: toIso(raw["createdAt"]),
  };
}

// ---------- Auth & Profile Bootstrap ----------
export async function waitForFirebaseUser(): Promise<User | null> {
  try {
    await Promise.race([
      auth.authStateReady(),
      new Promise<void>((resolve) => setTimeout(resolve, 3500)),
    ]);
    return auth.currentUser;
  } catch {
    return auth?.currentUser ?? null;
  }
}

export function subscribeFirebaseAuth(cb: (user: User | null) => void): Unsubscribe {
  return onAuthStateChanged(auth, cb);
}

export async function completeGoogleRedirectIfAny(): Promise<User | null> {
  try {
    const res = await getRedirectResult(auth);
    if (!res?.user) return null;
    if (!res.user.emailVerified) {
      await signOut(auth);
      throw new Error("Tu cuenta de Google debe tener el correo verificado.");
    }
    await ensureCurrentUserProfile(res.user);
    return res.user;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/popup|redirect|no-auth-event/i.test(msg)) return null;
    throw err;
  }
}

export async function signInWithGoogleFirebase(): Promise<User | null> {
  try {
    const cred = await signInWithPopup(auth, googleProvider);
    if (!cred.user.emailVerified) {
      await signOut(auth);
      throw new Error("Tu cuenta de Google debe tener el correo verificado.");
    }
    await ensureCurrentUserProfile(cred.user);
    return cred.user;
  } catch (err) {
    const code = (err as { code?: string })?.code ?? "";
    const inTopWindow = typeof window !== "undefined" && window.self === window.top;
    if (
      inTopWindow &&
      (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment")
    ) {
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    throw err;
  }
}

export async function signInWithEmailFirebase(identifier: string, password: string): Promise<User> {
  const { email } = normalizeCloudLoginIdentifier(identifier);
  if (!email) throw new Error("Escribe tu usuario o correo.");
  if (password.length < 3) throw new Error("La clave debe tener al menos 3 caracteres.");

  let cred;
  try {
    cred = await signInWithEmailAndPassword(auth, email, padCloudPin(password));
  } catch (err) {
    const code = (err as { code?: string })?.code ?? "";
    const canTryRaw =
      password.length >= 6 &&
      (code === "auth/invalid-credential" ||
        code === "auth/wrong-password" ||
        code === "auth/user-not-found");
    if (!canTryRaw) throw err;
    cred = await signInWithEmailAndPassword(auth, email, password);
  }

  const ensured = await ensureCurrentUserProfile(cred.user);
  if (isBootstrapEmail(cred.user.email) && !cred.user.emailVerified && !ensured.profile.active) {
    await sendEmailVerification(cred.user).catch(() => {});
    await signOut(auth);
    throw new Error("EMAIL_VERIFICATION_REQUIRED_ADMIN");
  }
  return cred.user;
}

export async function bootstrapDirectivoAccessFirebase(
  emailInput: string,
  password: string,
): Promise<"verification_sent" | "reset_sent"> {
  const { email } = normalizeCloudLoginIdentifier(emailInput);
  if (!isBootstrapEmail(email)) {
    throw new Error(
      "Solo el Directivo principal puede activar su acceso desde aquí. Pide al Directivo que cree tu usuario.",
    );
  }
  if (password.length < 3) {
    throw new Error("La clave debe tener al menos 3 dígitos o caracteres.");
  }
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, padCloudPin(password));
    await updateProfile(cred.user, { displayName: "Directivo" }).catch(() => {});
    await sendEmailVerification(cred.user).catch(() => {});
    await signOut(auth);
    return "verification_sent";
  } catch (err) {
    const code = (err as { code?: string })?.code ?? "";
    if (code === "auth/email-already-in-use") {
      await sendPasswordResetEmail(auth, email);
      return "reset_sent";
    }
    throw err;
  }
}

export async function updatePasswordFirebase(newPassword: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error("Debes iniciar sesión.");
  if (newPassword.length < 3) {
    throw new Error("La clave debe tener al menos 3 caracteres.");
  }
  try {
    await updatePassword(user, padCloudPin(newPassword));
  } catch (err) {
    const code = (err as { code?: string })?.code ?? "";
    if (code === "auth/requires-recent-login") {
      throw new Error("Por seguridad, cierra sesión y vuelve a entrar antes de cambiar tu clave.");
    }
    throw err;
  }
}

export async function sendPasswordResetFirebase(identifier: string): Promise<void> {
  const { email, isUsernameAlias } = normalizeCloudLoginIdentifier(identifier);
  if (!email) throw new Error("Escribe tu correo electrónico.");
  if (isUsernameAlias) {
    throw new Error(
      "Los usuarios creados por el Directivo no tienen bandeja de correo. Pídele al Directivo un nuevo usuario o usa el correo del Directivo.",
    );
  }
  await sendPasswordResetEmail(auth, email);
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

async function seedInitialBusinessIfMissing(): Promise<void> {
  const settingsRef = doc(db, "settings", "main");
  let settingsSnap;
  try {
    settingsSnap = await getDoc(settingsRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, "settings/main");
  }
  if (settingsSnap.exists()) return;

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  batch.set(settingsRef, {
    id: 1,
    bizId: BIZ_ID,
    company_name: "Inversiones El Nonno, C.A.",
    rif: "J-00000000-0",
    phone: "0424-3774030",
    address: "",
    rate: 918.7662,
    rate_source: "bcv",
    rate_updated_at: nowIso,
    price_list_note: "Precios sujetos a cambio sin previo aviso.",
    seeded: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, "counters", "docs"), {
    bizId: BIZ_ID,
    cotizacion: 0,
    pedido: 0,
    factura: 0,
    compra: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  for (const cat of defaultCategoriesSeed()) {
    batch.set(doc(db, "categories", cat.id), {
      id: cat.id,
      bizId: BIZ_ID,
      name: cat.name,
      sort: cat.sort,
      image_key: cat.image_key,
      image_url: cat.image_url,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, "settings/main");
  }
}

export async function ensureCurrentUserProfile(user: User): Promise<{
  profile: Profile;
  role: UserProfileKind;
  isAdmin: boolean;
}> {
  if (!user.email) {
    throw new Error("Tu cuenta no tiene un correo electrónico asociado.");
  }
  const uid = user.uid;
  const email = user.email.trim().toLowerCase();
  const emailVerified = user.emailVerified === true;
  const userRef = doc(db, "users", uid);
  const contactRef = doc(db, "users", uid, "private", "contact");
  const adminRef = doc(db, "admins", uid);
  const invKey = await sha256Hex(email);
  const inviteRef = doc(db, "memberInvites", invKey);

  let userSnap;
  let adminSnap;
  try {
    [userSnap, adminSnap] = await Promise.all([getDoc(userRef), getDoc(adminRef)]);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }

  const bootstrap = emailVerified && isBootstrapEmail(email);
  let role: UserProfileKind = bootstrap ? "admin" : "empleado";
  let active = bootstrap;
  let displayName = clip(user.displayName || email.split("@")[0] || "Usuario", 120);

  if (!userSnap.exists()) {
    let inviteData: DocumentData | null = null;
    if (!bootstrap && emailVerified) {
      try {
        const invSnap = await getDoc(inviteRef);
        if (invSnap.exists()) inviteData = invSnap.data();
      } catch {
        inviteData = null;
      }
    }

    if (inviteData) {
      const invRole = String(inviteData["role"] ?? "empleado");
      role = invRole === "admin" || invRole === "vendedor" ? invRole : "empleado";
      active = true;
      displayName = clip(inviteData["display_name"] || displayName, 120);
    }

    try {
      await setDoc(userRef, {
        id: uid,
        display_name: displayName,
        active,
        role,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${uid}`);
    }

    try {
      await setDoc(contactRef, {
        email,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${uid}/private/contact`);
    }

    if (role === "admin") {
      try {
        await setDoc(adminRef, {
          uid,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `admins/${uid}`);
      }
    }

    if (inviteData) {
      try {
        await deleteDoc(inviteRef);
      } catch {
        // Non-fatal if invite cleanup already occurred
      }
    }

    return {
      profile: {
        id: uid,
        display_name: displayName,
        email,
        active,
        created_at: new Date().toISOString(),
      },
      role,
      isAdmin: role === "admin",
    };
  }

  const data = userSnap.data()!;
  active = Boolean(data["active"]);
  const storedRole = String(data["role"] ?? "empleado");
  role = storedRole === "admin" || storedRole === "vendedor" ? storedRole : "empleado";
  displayName = String(data["display_name"] ?? displayName);

  // If pending user with verified email now has an invite, activate cleanly
  if (!active && !bootstrap && emailVerified) {
    try {
      const invSnap = await getDoc(inviteRef);
      if (invSnap.exists()) {
        const inv = invSnap.data();
        const invRole = String(inv["role"] ?? "empleado");
        role = invRole === "admin" || invRole === "vendedor" ? invRole : "empleado";
        active = true;
        displayName = clip(inv["display_name"] || displayName, 120);
        await updateDoc(userRef, {
          active: true,
          role,
          display_name: displayName,
          updatedAt: serverTimestamp(),
        });
        if (role === "admin" && !adminSnap.exists()) {
          await setDoc(adminRef, { uid, createdAt: serverTimestamp() });
        }
        await deleteDoc(inviteRef).catch(() => {});
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
    }
  }

  // Ensure bootstrap admin always has active admin status & marker
  if (bootstrap && (!active || role !== "admin" || !adminSnap.exists())) {
    if (!active || role !== "admin") {
      try {
        await updateDoc(userRef, {
          active: true,
          role: "admin",
          updatedAt: serverTimestamp(),
        });
        active = true;
        role = "admin";
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
      }
    }
    if (!adminSnap.exists()) {
      try {
        await setDoc(adminRef, { uid, createdAt: serverTimestamp() });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `admins/${uid}`);
      }
    }
  }

  return {
    profile: {
      id: uid,
      display_name: displayName,
      email,
      active,
      created_at: toIso(data["createdAt"]),
    },
    role,
    isAdmin: bootstrap || adminSnap.exists() || role === "admin",
  };
}

function requireActiveUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Debes iniciar sesión.");
  return uid;
}

// ---------- Queries ----------
export async function fetchMeFirebase() {
  const user = await waitForFirebaseUser();
  if (!user) return null;
  const { profile, role, isAdmin } = await ensureCurrentUserProfile(user);

  let parsedSettings = unpackSettingsProfiles("");
  if (profile.active) {
    if (isAdmin) {
      await seedInitialBusinessIfMissing();
    }
    try {
      const sSnap = await getDoc(doc(db, "settings", "main"));
      if (sSnap.exists()) {
        parsedSettings = unpackSettingsProfiles(String(sSnap.data()["price_list_note"] ?? ""));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, "settings/main");
    }
  }

  const effectiveUserProfiles =
    role === "vendedor" && !parsedSettings.userProfiles[user.uid]
      ? { ...parsedSettings.userProfiles, [user.uid]: "vendedor" }
      : parsedSettings.userProfiles;
  const profileDef = resolveProfileDefinition(user.uid, isAdmin, {
    ...parsedSettings,
    userProfiles: effectiveUserProfiles,
  });
  const effectiveRole = effectiveBaseRole(profileDef);

  return {
    id: user.uid,
    email: user.email ?? "",
    profile,
    isAdmin,
    roleKind: effectiveRole,
    profileId: profileDef.id,
    profileDef,
  };
}

export async function fetchSettingsFirebase(): Promise<Settings> {
  try {
    const snap = await getDoc(doc(db, "settings", "main"));
    if (!snap.exists()) {
      return {
        id: 1,
        company_name: "Inversiones El Nonno, C.A.",
        rif: "J-00000000-0",
        phone: "0424-3774030",
        address: "",
        rate: 918.7662,
        rate_source: "bcv",
        rate_updated_at: new Date().toISOString(),
        price_list_note: "Precios sujetos a cambio sin previo aviso.",
        userProfiles: {},
        customProfiles: [],
        disabledProfiles: [],
      };
    }
    return mapSettingsDoc(snap.data());
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, "settings/main");
  }
}

async function listBizCollection(name: string, maxRows: number) {
  try {
    const q = query(collection(db, name), where("bizId", "==", BIZ_ID), limit(maxRows));
    const snap = await getDocs(q);
    return snap.docs;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, name);
  }
}

export async function fetchCategoriesFirebase(): Promise<Category[]> {
  const docs = await listBizCollection("categories", 100);
  return docs
    .map((d) => mapCategoryDoc(d.id, d.data()))
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
}

let canReadProductCostsFlag = false;
let migrationRanForUid: string | null = null;

export function setCanReadProductCosts(allowed: boolean) {
  canReadProductCostsFlag = allowed;
  if (!allowed) migrationRanForUid = null;
}

export function mapProductCostDoc(id: string, raw: DocumentData): { id: string; cost: number } {
  return {
    id,
    cost: Math.max(0, Number(raw["cost"] ?? 0)),
  };
}

export async function fetchProductCostsFirebase(): Promise<Map<string, number>> {
  const docs = await listBizCollection("product_costs", 1000);
  const map = new Map<string, number>();
  for (const d of docs) {
    const parsed = mapProductCostDoc(d.id, d.data());
    map.set(parsed.id, parsed.cost);
  }
  return map;
}

export function mergeProductCosts(products: Product[], costs: Map<string, number>): Product[] {
  if (costs.size === 0) return products;
  return products.map((p) => {
    const protectedCost = costs.get(p.id);
    if (protectedCost === undefined) return p;
    return { ...p, cost: protectedCost };
  });
}

export async function migrateLegacyProductCostsFirebase(): Promise<number> {
  const uid = auth.currentUser?.uid ?? null;
  if (!uid || !canReadProductCostsFlag || migrationRanForUid === uid) return 0;
  migrationRanForUid = uid;
  try {
    const [prodDocs, costDocs] = await Promise.all([
      listBizCollection("products", 1000),
      listBizCollection("product_costs", 1000),
    ]);
    const existingCosts = new Map<string, number>();
    for (const d of costDocs) {
      existingCosts.set(d.id, Math.max(0, Number(d.data()["cost"] ?? 0)));
    }

    const createCostOps: ((b: ReturnType<typeof writeBatch>) => void)[] = [];
    const zeroProdOps: ((b: ReturnType<typeof writeBatch>) => void)[] = [];

    for (const d of prodDocs) {
      const legacyCost = Math.max(0, Number(d.data()["cost"] ?? 0));
      if (legacyCost <= 0) continue;
      if (!existingCosts.has(d.id)) {
        createCostOps.push((b) =>
          b.set(doc(db, "product_costs", d.id), {
            id: d.id,
            bizId: BIZ_ID,
            cost: legacyCost,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }
      zeroProdOps.push((b) =>
        b.update(doc(db, "products", d.id), {
          cost: 0,
          updatedAt: serverTimestamp(),
        }),
      );
    }

    const commitOps = async (ops: ((b: ReturnType<typeof writeBatch>) => void)[]) => {
      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        for (const fn of ops.slice(i, i + 400)) fn(batch);
        await batch.commit();
      }
    };

    // Always write /product_costs first so live cost data can never be lost
    if (createCostOps.length > 0) {
      await commitOps(createCostOps);
    }
    if (zeroProdOps.length > 0) {
      await commitOps(zeroProdOps);
    }
    return zeroProdOps.length;
  } catch (err) {
    // Allow retry on next session load if transient error occurred
    migrationRanForUid = null;
    console.warn("[migrateLegacyProductCosts]", err);
    return 0;
  }
}

export async function fetchProductsFirebase(
  includeCosts = canReadProductCostsFlag,
): Promise<Product[]> {
  const docs = await listBizCollection("products", 1000);
  const products = docs
    .map((d) => mapProductDoc(d.id, d.data()))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!includeCosts) return products;
  try {
    const costMap = await fetchProductCostsFirebase();
    return mergeProductCosts(products, costMap);
  } catch {
    return products;
  }
}

export async function fetchClientsFirebase(): Promise<Client[]> {
  const docs = await listBizCollection("clients", 500);
  return docs.map((d) => mapClientDoc(d.id, d.data())).sort((a, b) => a.name.localeCompare(b.name));
}

export async function fetchSuppliersFirebase(): Promise<Supplier[]> {
  const docs = await listBizCollection("suppliers", 500);
  return docs
    .map((d) => mapSupplierDoc(d.id, d.data()))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function fetchSalesDocsFirebase(): Promise<SalesDoc[]> {
  const docs = await listBizCollection("sales_docs", 500);
  return docs
    .map((d) => mapSalesDoc(d.id, d.data()))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function fetchPaymentsFirebase(): Promise<Payment[]> {
  const docs = await listBizCollection("payments", 500);
  return docs
    .map((d) => mapPaymentDoc(d.id, d.data()))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function fetchPurchasesFirebase(): Promise<Purchase[]> {
  const docs = await listBizCollection("purchases", 500);
  return docs
    .map((d) => mapPurchaseDoc(d.id, d.data()))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function fetchMovementsFirebase(): Promise<StockMovement[]> {
  const docs = await listBizCollection("stock_movements", 500);
  return docs
    .map((d) => mapMovementDoc(d.id, d.data()))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function fetchClosingsFirebase(): Promise<CashClosing[]> {
  const docs = await listBizCollection("cash_closings", 200);
  return docs.map((d) => mapClosingDoc(d.id, d.data())).sort((a, b) => b.day.localeCompare(a.day));
}

export async function fetchEmployeesFirebase(): Promise<EmployeeRecord[]> {
  const docs = await listBizCollection("employees", 200);
  return docs
    .map((d) => mapEmployeeDoc(d.id, d.data()))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function isCurrentUserAdmin(): Promise<boolean> {
  const user = auth.currentUser ?? (await waitForFirebaseUser());
  if (!user) return false;
  if (isBootstrapEmail(user.email)) return true;
  try {
    const snap = await getDoc(doc(db, "admins", user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function fetchProfilesFirebase(): Promise<Profile[]> {
  const user = auth.currentUser ?? (await waitForFirebaseUser());
  if (!user) return [];
  const admin = await isCurrentUserAdmin();
  if (!admin) {
    try {
      const ownSnap = await getDoc(doc(db, "users", user.uid));
      if (!ownSnap.exists()) return [];
      const d = ownSnap.data();
      return [
        {
          id: ownSnap.id,
          display_name: String(d["display_name"] ?? ""),
          email: user.email ?? null,
          active: Boolean(d["active"]),
          created_at: toIso(d["createdAt"]),
        },
      ];
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
    }
  }

  try {
    const snap = await getDocs(query(collection(db, "users"), limit(100)));
    const rows = await Promise.all(
      snap.docs.map(async (uDoc) => {
        const d = uDoc.data();
        let email: string | null = null;
        try {
          const contactSnap = await getDoc(doc(db, "users", uDoc.id, "private", "contact"));
          if (contactSnap.exists()) email = String(contactSnap.data()["email"] ?? "");
        } catch {
          email = null;
        }
        return {
          id: String(d["id"] ?? uDoc.id),
          display_name: String(d["display_name"] ?? ""),
          email,
          active: Boolean(d["active"]),
          created_at: toIso(d["createdAt"]),
        };
      }),
    );
    return rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, "users");
  }
}

export async function fetchRolesFirebase(): Promise<UserRole[]> {
  const user = auth.currentUser ?? (await waitForFirebaseUser());
  if (!user) return [];
  const admin = await isCurrentUserAdmin();
  if (!admin) {
    try {
      const ownSnap = await getDoc(doc(db, "users", user.uid));
      if (!ownSnap.exists()) return [];
      const role = String(ownSnap.data()["role"] ?? "empleado");
      return [
        {
          id: user.uid,
          user_id: user.uid,
          role: role === "admin" ? "admin" : "empleado",
        },
      ];
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
    }
  }

  try {
    const snap = await getDocs(query(collection(db, "admins"), limit(100)));
    return snap.docs.map((d) => ({
      id: d.id,
      user_id: String(d.data()["uid"] ?? d.id),
      role: "admin" as const,
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, "admins");
  }
}

export async function fetchInvitesFirebase(): Promise<MemberInvite[]> {
  const admin = await isCurrentUserAdmin();
  if (!admin) return [];
  try {
    const snap = await getDocs(query(collection(db, "memberInvites"), limit(100)));
    return snap.docs
      .map((d) => {
        const raw = d.data();
        const r = String(raw["role"] ?? "empleado");
        const role: UserProfileKind = r === "admin" || r === "vendedor" ? r : "empleado";
        return {
          id: d.id,
          email: String(raw["email"] ?? ""),
          display_name: String(raw["display_name"] ?? ""),
          role,
          createdBy: String(raw["createdBy"] ?? ""),
          created_at: toIso(raw["createdAt"]),
        };
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, "memberInvites");
  }
}

// ---------- Stock & Helper Calculations ----------
function expandProductDemand(
  items: DocItem[],
  productMap: Map<string, Product>,
): { product_id: string; qty: number; viaComboName?: string }[] {
  const agg = new Map<string, { qty: number; viaComboName?: string }>();
  for (const item of items) {
    const prod = productMap.get(item.product_id);
    const combo = prod?.meta?.combo;
    if (combo && combo.length > 0) {
      for (const c of combo) {
        const addQty = round3(Number(item.qty || 0) * Number(c.qty || 0));
        if (!(addQty > 0)) continue;
        const prev = agg.get(c.product_id);
        agg.set(c.product_id, {
          qty: round3((prev?.qty ?? 0) + addQty),
          viaComboName: prev?.viaComboName ?? prod.name,
        });
      }
    } else {
      const addQty = round3(Number(item.qty || 0));
      if (!(addQty > 0)) continue;
      const prev = agg.get(item.product_id);
      agg.set(item.product_id, {
        qty: round3((prev?.qty ?? 0) + addQty),
        ...(prev?.viaComboName ? { viaComboName: prev.viaComboName } : {}),
      });
    }
  }
  return [...agg.entries()].map(([product_id, v]) => ({ product_id, ...v }));
}

function docPrefix(kind: "cotizacion" | "pedido" | "factura" | "compra"): string {
  return kind === "cotizacion"
    ? "COT"
    : kind === "pedido"
      ? "PED"
      : kind === "factura"
        ? "FAC"
        : "COM";
}

function formatSeq(kind: "cotizacion" | "pedido" | "factura" | "compra", n: number): string {
  return `${docPrefix(kind)}-${String(n).padStart(6, "0")}`;
}

// ---------- Cloud Operations (API parity with src/lib/db.ts) ----------
export const firebaseApi = {
  async createSaleDoc(v: {
    kind: "cotizacion" | "pedido" | "factura";
    clientId: string | null;
    items: DocItem[];
    paymentType: "contado" | "credito";
    note?: string;
    payments?: PaymentInput[];
    rate: number;
  }): Promise<string> {
    const uid = requireActiveUid();
    if (!["cotizacion", "pedido", "factura"].includes(v.kind)) throw new Error("Tipo inválido");
    if (v.items.length === 0) throw new Error("Agrega al menos un producto.");
    if (v.paymentType === "credito" && !v.clientId)
      throw new Error("Para vender a crédito elige un cliente.");

    const [allProds, allDocs] = await Promise.all([
      fetchProductsFirebase(),
      fetchSalesDocsFirebase(),
    ]);
    const prodMap = new Map(allProds.map((p) => [p.id, p]));
    const reserved = reservedByProduct(allDocs, allProds);
    const targets = expandProductDemand(v.items, prodMap);
    const newIdVal = newId();

    const cleanPayments =
      v.kind === "factura" ? (v.payments ?? []).filter((p) => Number(p.amount_usd) > 0) : [];

    try {
      await runTransaction(db, async (tx) => {
        const counterRef = doc(db, "counters", "docs");
        const counterSnap = await tx.get(counterRef);
        const clientRef = v.clientId ? doc(db, "clients", v.clientId) : null;
        const clientSnap = clientRef ? await tx.get(clientRef) : null;

        const targetProdSnaps = new Map<
          string,
          { ref: ReturnType<typeof doc>; stock: number; name: string }
        >();
        for (const t of targets) {
          const ref = doc(db, "products", t.product_id);
          const snap = await tx.get(ref);
          if (!snap.exists()) throw new Error("Producto no encontrado.");
          targetProdSnaps.set(t.product_id, {
            ref,
            stock: Number(snap.data()["stock"] ?? 0),
            name: String(snap.data()["name"] ?? "Producto"),
          });
        }

        let clientName = "Cliente de contado";
        let priceKind: "detal" | "mayor" = "detal";
        let dueDate: string | null = null;
        if (v.clientId) {
          if (!clientSnap?.exists()) throw new Error("Cliente no encontrado.");
          const c = clientSnap.data();
          clientName = clip(c["name"] || "Cliente", 160);
          priceKind = c["kind"] === "mayor" ? "mayor" : "detal";
          dueDate = addDays(Number(c["credit_days"] ?? 0));
        }

        if (v.kind === "pedido" || v.kind === "factura") {
          for (const t of targets) {
            const pInfo = targetProdSnaps.get(t.product_id)!;
            const avail = round3(pInfo.stock - (reserved.get(t.product_id) ?? 0));
            if (avail + 0.0005 < t.qty) {
              throw new Error(
                `No hay suficiente "${pInfo.name}": quedan ${avail.toFixed(3)} disponibles.`,
              );
            }
          }
        }

        const cData = counterSnap.exists()
          ? counterSnap.data()
          : { cotizacion: 0, pedido: 0, factura: 0, compra: 0 };
        const nextNumVal = Number(cData[v.kind] ?? 0) + 1;
        const docNumber = formatSeq(v.kind, nextNumVal);
        const total = round2(linesTotal(v.items));

        const paidUsd =
          v.kind === "factura"
            ? round2(cleanPayments.reduce((s, p) => s + Number(p.amount_usd), 0))
            : 0;
        if (v.kind === "factura" && v.paymentType !== "credito" && paidUsd + 0.009 < total) {
          throw new Error(`Falta cobrar $ ${round2(total - paidUsd)}`);
        }

        const status =
          v.kind === "cotizacion"
            ? "abierta"
            : v.kind === "pedido"
              ? "por_facturar"
              : paidUsd + 0.009 >= total
                ? "pagada"
                : "pendiente";

        if (counterSnap.exists()) {
          tx.update(counterRef, {
            [v.kind]: nextNumVal,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(counterRef, {
            bizId: BIZ_ID,
            cotizacion: v.kind === "cotizacion" ? nextNumVal : 0,
            pedido: v.kind === "pedido" ? nextNumVal : 0,
            factura: v.kind === "factura" ? nextNumVal : 0,
            compra: 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        tx.set(doc(db, "sales_docs", newIdVal), {
          id: newIdVal,
          bizId: BIZ_ID,
          kind: v.kind,
          number: docNumber,
          status,
          client_id: safeIdOrNull(v.clientId),
          client_name: clientName,
          price_kind: priceKind,
          payment_type: v.paymentType,
          items: v.items,
          total_usd: total,
          paid_usd: paidUsd,
          rate: Math.max(0, Number(v.rate) || 0),
          note: clip(v.note ?? "", 8000),
          source_id: null,
          due_date: dueDate,
          created_by: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (v.kind === "factura") {
          for (const t of targets) {
            const pInfo = targetProdSnaps.get(t.product_id)!;
            tx.update(pInfo.ref, {
              stock: round3(pInfo.stock - t.qty),
              updatedAt: serverTimestamp(),
            });
            const movId = newId();
            tx.set(doc(db, "stock_movements", movId), {
              id: movId,
              bizId: BIZ_ID,
              product_id: t.product_id,
              qty: -t.qty,
              kind: "venta",
              reason: clip(t.viaComboName ? `Venta (${t.viaComboName})` : "Venta", 300),
              ref: docNumber,
              created_by: uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
      });

      if (v.kind === "factura" && cleanPayments.length > 0) {
        const payBatch = writeBatch(db);
        for (const p of cleanPayments) {
          const payId = newId();
          payBatch.set(doc(db, "payments", payId), {
            id: payId,
            bizId: BIZ_ID,
            doc_id: newIdVal,
            client_id: safeIdOrNull(v.clientId),
            method: clip(p.method || "efectivo_usd", 48),
            amount_usd: round2(Number(p.amount_usd)),
            amount_bs: round2(Math.max(0, Number(p.amount_bs || 0))),
            rate: Math.max(0, Number(v.rate) || 0),
            reference: clip(p.reference ?? "", 120),
            created_by: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await payBatch.commit();
      }
      return newIdVal;
    } catch (err) {
      if (err instanceof Error && !/permission|Missing or insufficient/i.test(err.message)) {
        throw err;
      }
      handleFirestoreError(err, OperationType.WRITE, `sales_docs/${newIdVal}`);
    }
  },

  async convertDoc(v: {
    docId: string;
    toKind: "pedido" | "factura";
    paymentType: "contado" | "credito";
    payments?: PaymentInput[];
    rate: number;
  }): Promise<string> {
    const uid = requireActiveUid();
    const [allProds, allDocs] = await Promise.all([
      fetchProductsFirebase(),
      fetchSalesDocsFirebase(),
    ]);
    const prodMap = new Map(allProds.map((p) => [p.id, p]));
    const newIdVal = newId();

    const cleanPayments =
      v.toKind === "factura" ? (v.payments ?? []).filter((p) => Number(p.amount_usd) > 0) : [];
    let resolvedClientId: string | null = null;

    try {
      await runTransaction(db, async (tx) => {
        const srcRef = doc(db, "sales_docs", v.docId);
        const counterRef = doc(db, "counters", "docs");
        const [srcSnap, counterSnap] = await Promise.all([tx.get(srcRef), tx.get(counterRef)]);

        if (!srcSnap.exists()) throw new Error("Documento no encontrado.");
        const src = srcSnap.data();
        const srcKind = String(src["kind"]);
        const srcStatus = String(src["status"]);
        if (srcKind === "cotizacion" && srcStatus !== "abierta")
          throw new Error("Esta cotización ya no está abierta.");
        if (srcKind === "pedido" && srcStatus !== "por_facturar")
          throw new Error("Este pedido ya no está por facturar.");
        if (srcKind === "factura") throw new Error("Una factura no se puede convertir.");
        if (
          !["pedido", "factura"].includes(v.toKind) ||
          (srcKind === "pedido" && v.toKind !== "factura")
        ) {
          throw new Error("Conversión inválida.");
        }
        const clientId = safeIdOrNull(src["client_id"]);
        resolvedClientId = clientId;
        if (v.paymentType === "credito" && !clientId)
          throw new Error("Para vender a crédito elige un cliente.");

        const clientSnap = clientId ? await tx.get(doc(db, "clients", clientId)) : null;
        const items = (Array.isArray(src["items"]) ? src["items"] : []) as DocItem[];
        const targets = expandProductDemand(items, prodMap);
        const otherDocs = srcKind === "pedido" ? allDocs.filter((d) => d.id !== v.docId) : allDocs;
        const reserved = reservedByProduct(otherDocs, allProds);

        const targetProdSnaps = new Map<
          string,
          { ref: ReturnType<typeof doc>; stock: number; name: string }
        >();
        for (const t of targets) {
          const ref = doc(db, "products", t.product_id);
          const snap = await tx.get(ref);
          if (!snap.exists()) throw new Error("Producto no encontrado.");
          const stock = Number(snap.data()["stock"] ?? 0);
          const name = String(snap.data()["name"] ?? "Producto");
          const avail = round3(stock - (reserved.get(t.product_id) ?? 0));
          if (avail + 0.0005 < t.qty) {
            throw new Error(`No hay suficiente "${name}": quedan ${avail.toFixed(3)} disponibles.`);
          }
          targetProdSnaps.set(t.product_id, { ref, stock, name });
        }

        const cData = counterSnap.exists()
          ? counterSnap.data()
          : { cotizacion: 0, pedido: 0, factura: 0, compra: 0 };
        const nextNumVal = Number(cData[v.toKind] ?? 0) + 1;
        const docNumber = formatSeq(v.toKind, nextNumVal);
        const total = round2(Number(src["total_usd"] ?? linesTotal(items)));
        const dueDate = clientSnap?.exists()
          ? addDays(Number(clientSnap.data()["credit_days"] ?? 0))
          : null;

        const paidUsd =
          v.toKind === "factura"
            ? round2(cleanPayments.reduce((s, p) => s + Number(p.amount_usd), 0))
            : 0;
        if (v.toKind === "factura" && v.paymentType !== "credito" && paidUsd + 0.009 < total) {
          throw new Error(`Falta cobrar $ ${round2(total - paidUsd)}`);
        }

        const nextStatus =
          v.toKind === "pedido"
            ? "por_facturar"
            : paidUsd + 0.009 >= total
              ? "pagada"
              : "pendiente";

        if (counterSnap.exists()) {
          tx.update(counterRef, { [v.toKind]: nextNumVal, updatedAt: serverTimestamp() });
        } else {
          tx.set(counterRef, {
            bizId: BIZ_ID,
            cotizacion: 0,
            pedido: v.toKind === "pedido" ? nextNumVal : 0,
            factura: v.toKind === "factura" ? nextNumVal : 0,
            compra: 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        tx.set(doc(db, "sales_docs", newIdVal), {
          id: newIdVal,
          bizId: BIZ_ID,
          kind: v.toKind,
          number: docNumber,
          status: nextStatus,
          client_id: clientId,
          client_name: clip(src["client_name"] || "Cliente de contado", 160),
          price_kind: src["price_kind"] === "mayor" ? "mayor" : "detal",
          payment_type:
            v.paymentType || (src["payment_type"] === "credito" ? "credito" : "contado"),
          items,
          total_usd: total,
          paid_usd: paidUsd,
          rate: Math.max(0, Number(v.rate) || 0),
          note: clip(src["note"] ?? "", 8000),
          source_id: v.docId,
          due_date: dueDate,
          created_by: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        tx.update(srcRef, {
          status: srcKind === "cotizacion" ? "convertida" : "facturado",
          updatedAt: serverTimestamp(),
        });

        if (v.toKind === "factura") {
          for (const t of targets) {
            const pInfo = targetProdSnaps.get(t.product_id)!;
            tx.update(pInfo.ref, {
              stock: round3(pInfo.stock - t.qty),
              updatedAt: serverTimestamp(),
            });
            const movId = newId();
            tx.set(doc(db, "stock_movements", movId), {
              id: movId,
              bizId: BIZ_ID,
              product_id: t.product_id,
              qty: -t.qty,
              kind: "venta",
              reason: clip(t.viaComboName ? `Venta (${t.viaComboName})` : "Venta", 300),
              ref: docNumber,
              created_by: uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
      });

      if (v.toKind === "factura" && cleanPayments.length > 0) {
        const payBatch = writeBatch(db);
        for (const p of cleanPayments) {
          const payId = newId();
          payBatch.set(doc(db, "payments", payId), {
            id: payId,
            bizId: BIZ_ID,
            doc_id: newIdVal,
            client_id: resolvedClientId,
            method: clip(p.method || "efectivo_usd", 48),
            amount_usd: round2(Number(p.amount_usd)),
            amount_bs: round2(Math.max(0, Number(p.amount_bs || 0))),
            rate: Math.max(0, Number(v.rate) || 0),
            reference: clip(p.reference ?? "", 120),
            created_by: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await payBatch.commit();
      }
      return newIdVal;
    } catch (err) {
      if (err instanceof Error && !/permission|Missing or insufficient/i.test(err.message)) {
        throw err;
      }
      handleFirestoreError(err, OperationType.WRITE, `sales_docs/${newIdVal}`);
    }
  },

  async cancelDoc(docId: string): Promise<void> {
    const uid = requireActiveUid();
    const [allProds, allPayments] = await Promise.all([
      fetchProductsFirebase(),
      fetchPaymentsFirebase(),
    ]);
    const prodMap = new Map(allProds.map((p) => [p.id, p]));
    const docPayments = allPayments.filter((p) => p.doc_id === docId);

    try {
      await runTransaction(db, async (tx) => {
        const docRef = doc(db, "sales_docs", docId);
        const docSnap = await tx.get(docRef);
        if (!docSnap.exists()) throw new Error("Documento no encontrado.");
        const d = docSnap.data();
        const kind = String(d["kind"]);
        const status = String(d["status"]);

        if (kind === "factura") {
          if (status === "anulada") return;
          const items = (Array.isArray(d["items"]) ? d["items"] : []) as DocItem[];
          const targets = expandProductDemand(items, prodMap);
          const prodSnaps = new Map<string, { ref: ReturnType<typeof doc>; stock: number }>();
          for (const t of targets) {
            const pRef = doc(db, "products", t.product_id);
            const pSnap = await tx.get(pRef);
            if (pSnap.exists()) {
              prodSnaps.set(t.product_id, { ref: pRef, stock: Number(pSnap.data()["stock"] ?? 0) });
            }
          }

          for (const t of targets) {
            const pInfo = prodSnaps.get(t.product_id);
            if (pInfo) {
              tx.update(pInfo.ref, {
                stock: round3(pInfo.stock + t.qty),
                updatedAt: serverTimestamp(),
              });
              const movId = newId();
              tx.set(doc(db, "stock_movements", movId), {
                id: movId,
                bizId: BIZ_ID,
                product_id: t.product_id,
                qty: t.qty,
                kind: "anulacion",
                reason: "Factura anulada",
                ref: clip(d["number"] ?? "", 64),
                created_by: uid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          }

          for (const p of docPayments) {
            tx.delete(doc(db, "payments", p.id));
          }

          tx.update(docRef, {
            status: "anulada",
            paid_usd: 0,
            updatedAt: serverTimestamp(),
          });
        } else if (kind === "pedido") {
          if (status !== "por_facturar") throw new Error("Solo se cancelan pedidos por facturar.");
          tx.update(docRef, { status: "cancelado", updatedAt: serverTimestamp() });
        } else {
          if (status !== "abierta") throw new Error("Solo se cancelan cotizaciones abiertas.");
          tx.update(docRef, { status: "cancelada", updatedAt: serverTimestamp() });
        }
      });
    } catch (err) {
      if (err instanceof Error && !/permission|Missing or insufficient/i.test(err.message)) {
        throw err;
      }
      handleFirestoreError(err, OperationType.UPDATE, `sales_docs/${docId}`);
    }
  },

  async addPayment(v: {
    docId: string;
    method: string;
    amountUsd: number;
    amountBs: number;
    rate: number;
    reference?: string;
  }): Promise<void> {
    const uid = requireActiveUid();
    const amountUsd = round2(Number(v.amountUsd ?? 0));
    if (amountUsd <= 0) throw new Error("El monto debe ser mayor a cero.");

    try {
      await runTransaction(db, async (tx) => {
        const docRef = doc(db, "sales_docs", v.docId);
        const docSnap = await tx.get(docRef);
        if (!docSnap.exists() || docSnap.data()["kind"] !== "factura")
          throw new Error("Factura no encontrada.");
        const d = docSnap.data();
        if (d["status"] !== "pendiente") throw new Error("Esta factura no tiene saldo pendiente.");

        const total = Number(d["total_usd"] ?? 0);
        const curPaid = Number(d["paid_usd"] ?? 0);
        const remaining = total - curPaid;
        if (amountUsd > remaining + 0.009) {
          throw new Error(`El pago supera lo que se debe ($ ${round2(remaining)})`);
        }

        const nextPaid = round2(curPaid + amountUsd);
        const nextStatus = nextPaid + 0.009 >= total ? "pagada" : "pendiente";

        const payId = newId();
        tx.set(doc(db, "payments", payId), {
          id: payId,
          bizId: BIZ_ID,
          doc_id: v.docId,
          client_id: safeIdOrNull(d["client_id"]),
          method: clip(v.method || "efectivo_usd", 48),
          amount_usd: amountUsd,
          amount_bs: round2(Math.max(0, Number(v.amountBs ?? 0))),
          rate: Math.max(0, Number(v.rate ?? 0)),
          reference: clip(v.reference ?? "", 120),
          created_by: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        tx.update(docRef, {
          paid_usd: nextPaid,
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      });
    } catch (err) {
      if (err instanceof Error && !/permission|Missing or insufficient/i.test(err.message)) {
        throw err;
      }
      handleFirestoreError(err, OperationType.WRITE, `sales_docs/${v.docId}`);
    }
  },

  async registerPurchase(v: {
    supplierId: string;
    invoiceNo: string;
    controlNo: string;
    invoiceDate: string;
    items: PurchaseItem[];
    paymentType: "contado" | "credito" | "abono";
    paidUsd: number;
    note: string;
    rate: number;
  }): Promise<string> {
    const uid = requireActiveUid();
    if (v.items.length === 0) throw new Error("Agrega al menos un producto.");
    const purchaseId = newId();

    try {
      await runTransaction(db, async (tx) => {
        const counterRef = doc(db, "counters", "docs");
        const supRef = doc(db, "suppliers", v.supplierId);
        const [counterSnap, supSnap] = await Promise.all([tx.get(counterRef), tx.get(supRef)]);
        if (!supSnap.exists()) throw new Error("Elige un proveedor.");

        const uniqueProdIds = [...new Set(v.items.map((it) => it.product_id))];
        const prodSnaps = new Map<
          string,
          {
            ref: ReturnType<typeof doc>;
            costRef: ReturnType<typeof doc>;
            stock: number;
            hasCostDoc: boolean;
          }
        >();
        for (const pid of uniqueProdIds) {
          const pRef = doc(db, "products", pid);
          const cRef = doc(db, "product_costs", pid);
          const [pSnap, cSnap] = await Promise.all([tx.get(pRef), tx.get(cRef)]);
          if (pSnap.exists()) {
            prodSnaps.set(pid, {
              ref: pRef,
              costRef: cRef,
              stock: Number(pSnap.data()["stock"] ?? 0),
              hasCostDoc: cSnap.exists(),
            });
          }
        }

        const cData = counterSnap.exists()
          ? counterSnap.data()
          : { cotizacion: 0, pedido: 0, factura: 0, compra: 0 };
        const nextNumVal = Number(cData["compra"] ?? 0) + 1;
        const number = formatSeq("compra", nextNumVal);
        const supplierName = clip(supSnap.data()["name"] ?? "Proveedor", 160);
        const total = round2(
          v.items.reduce((s, it) => s + Number(it.packs) * Number(it.cost_per_pack), 0),
        );
        const paidUsd = round2(
          v.paymentType === "contado"
            ? total
            : v.paymentType === "credito"
              ? 0
              : Math.min(Math.max(0, v.paidUsd), total),
        );

        if (counterSnap.exists()) {
          tx.update(counterRef, { compra: nextNumVal, updatedAt: serverTimestamp() });
        } else {
          tx.set(counterRef, {
            bizId: BIZ_ID,
            cotizacion: 0,
            pedido: 0,
            factura: 0,
            compra: nextNumVal,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        tx.set(doc(db, "purchases", purchaseId), {
          id: purchaseId,
          bizId: BIZ_ID,
          number,
          supplier_id: safeIdOrNull(v.supplierId),
          supplier_name: supplierName,
          invoice_no: clip(v.invoiceNo, 64),
          control_no: clip(v.controlNo, 64),
          invoice_date: clip(v.invoiceDate || localDay(), 32),
          items: v.items,
          total_usd: total,
          paid_usd: paidUsd,
          payment_type: v.paymentType,
          status: "registrada",
          rate: Math.max(0, Number(v.rate) || 0),
          note: clip(v.note, 8000),
          created_by: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        // Accumulate multi-line purchase items per product cleanly
        const stockDelta = new Map<string, number>();
        const lastCost = new Map<string, number>();
        for (const it of v.items) {
          const unitsPerPack = Math.max(Number(it.units_per_pack || 1), 0.001);
          const units = round3(Number(it.packs) * unitsPerPack);
          const unitCost = Math.round((Number(it.cost_per_pack) / unitsPerPack) * 10000) / 10000;
          stockDelta.set(it.product_id, round3((stockDelta.get(it.product_id) ?? 0) + units));
          lastCost.set(it.product_id, Math.max(0, unitCost));

          if (prodSnaps.has(it.product_id)) {
            const movId = newId();
            tx.set(doc(db, "stock_movements", movId), {
              id: movId,
              bizId: BIZ_ID,
              product_id: it.product_id,
              qty: units,
              kind: "compra",
              reason: clip(`Compra a ${supplierName}`, 300),
              ref: number,
              created_by: uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }

        for (const [pid, delta] of stockDelta.entries()) {
          const pInfo = prodSnaps.get(pid);
          if (pInfo) {
            const newCost = Math.max(0, lastCost.get(pid) ?? 0);
            tx.update(pInfo.ref, {
              stock: round3(pInfo.stock + delta),
              cost: 0,
              updatedAt: serverTimestamp(),
            });
            if (pInfo.hasCostDoc) {
              tx.update(pInfo.costRef, {
                cost: newCost,
                updatedAt: serverTimestamp(),
              });
            } else {
              tx.set(pInfo.costRef, {
                id: pid,
                bizId: BIZ_ID,
                cost: newCost,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          }
        }
      });
      return purchaseId;
    } catch (err) {
      if (err instanceof Error && !/permission|Missing or insufficient/i.test(err.message)) {
        throw err;
      }
      handleFirestoreError(err, OperationType.WRITE, `purchases/${purchaseId}`);
    }
  },

  async voidPurchase(id: string): Promise<void> {
    const uid = requireActiveUid();
    try {
      await runTransaction(db, async (tx) => {
        const purRef = doc(db, "purchases", id);
        const purSnap = await tx.get(purRef);
        if (!purSnap.exists() || purSnap.data()["status"] === "anulada") {
          throw new Error("Compra no encontrada o ya anulada.");
        }
        const p = purSnap.data();
        const items = (Array.isArray(p["items"]) ? p["items"] : []) as PurchaseItem[];
        const uniqueProdIds = [...new Set(items.map((it) => it.product_id))];
        const prodSnaps = new Map<string, { ref: ReturnType<typeof doc>; stock: number }>();
        for (const pid of uniqueProdIds) {
          const pRef = doc(db, "products", pid);
          const pSnap = await tx.get(pRef);
          if (pSnap.exists()) {
            prodSnaps.set(pid, { ref: pRef, stock: Number(pSnap.data()["stock"] ?? 0) });
          }
        }

        const stockDelta = new Map<string, number>();
        for (const it of items) {
          const unitsPerPack = Math.max(Number(it.units_per_pack || 1), 0.001);
          const units = round3(Number(it.packs) * unitsPerPack);
          stockDelta.set(it.product_id, round3((stockDelta.get(it.product_id) ?? 0) + units));
          if (prodSnaps.has(it.product_id)) {
            const movId = newId();
            tx.set(doc(db, "stock_movements", movId), {
              id: movId,
              bizId: BIZ_ID,
              product_id: it.product_id,
              qty: -units,
              kind: "anulacion",
              reason: "Compra anulada",
              ref: clip(p["number"] ?? "", 64),
              created_by: uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }

        for (const [pid, delta] of stockDelta.entries()) {
          const pInfo = prodSnaps.get(pid);
          if (pInfo) {
            tx.update(pInfo.ref, {
              stock: round3(pInfo.stock - delta),
              updatedAt: serverTimestamp(),
            });
          }
        }

        tx.update(purRef, { status: "anulada", updatedAt: serverTimestamp() });
      });
    } catch (err) {
      if (err instanceof Error && !/permission|Missing or insufficient/i.test(err.message)) {
        throw err;
      }
      handleFirestoreError(err, OperationType.UPDATE, `purchases/${id}`);
    }
  },

  async adjustStock(v: {
    productId: string;
    qty: number;
    kind: "ajuste" | "merma";
    reason: string;
  }): Promise<void> {
    const uid = requireActiveUid();
    const qty = round3(Number(v.qty));
    if (qty === 0) throw new Error("La cantidad no puede ser cero.");

    try {
      await runTransaction(db, async (tx) => {
        const pRef = doc(db, "products", v.productId);
        const pSnap = await tx.get(pRef);
        if (!pSnap.exists()) throw new Error("Producto no encontrado.");
        const curStock = Number(pSnap.data()["stock"] ?? 0);

        tx.update(pRef, {
          stock: round3(curStock + qty),
          updatedAt: serverTimestamp(),
        });

        const movId = newId();
        tx.set(doc(db, "stock_movements", movId), {
          id: movId,
          bizId: BIZ_ID,
          product_id: v.productId,
          qty,
          kind: v.kind,
          reason: clip(v.reason, 300),
          ref: "",
          created_by: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    } catch (err) {
      if (err instanceof Error && !/permission|Missing or insufficient/i.test(err.message)) {
        throw err;
      }
      handleFirestoreError(err, OperationType.WRITE, `products/${v.productId}`);
    }
  },

  async upsertReturning<T extends "products" | "clients" | "suppliers" | "categories">(
    table: T,
    row: Record<string, unknown>,
  ): Promise<unknown> {
    requireActiveUid();
    const isUpdate = Boolean(row["id"]);
    const id = isUpdate ? String(row["id"]) : newId();
    const ref = doc(db, table, id);

    try {
      if (table === "products") {
        const code = clip(row["code"], 64);
        const existingProds = await fetchProductsFirebase(false);
        if (existingProds.some((p) => p.id !== id && p.code.toLowerCase() === code.toLowerCase())) {
          throw new Error("Ya existe un producto con ese código.");
        }
        const costRef = doc(db, "product_costs", id);
        const hasCostField = "cost" in row;
        const safeCost = Math.max(0, Number(row["cost"] ?? 0));
        if (isUpdate) {
          const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
          if ("code" in row) patch["code"] = code;
          if ("name" in row) patch["name"] = clip(row["name"], 200);
          if ("category_id" in row) patch["category_id"] = safeIdOrNull(row["category_id"]);
          if ("unit" in row) patch["unit"] = clip(row["unit"] || "und", 24);
          // Always keep products.cost zeroed; sensitive cost lives in /product_costs/{id}
          if (hasCostField) patch["cost"] = 0;
          if ("price_detal" in row)
            patch["price_detal"] = Math.max(0, Number(row["price_detal"] ?? 0));
          if ("price_mayor" in row)
            patch["price_mayor"] = Math.max(0, Number(row["price_mayor"] ?? 0));
          if ("stock" in row) patch["stock"] = Number(row["stock"] ?? 0);
          if ("min_stock" in row) patch["min_stock"] = Math.max(0, Number(row["min_stock"] ?? 0));
          if ("active" in row) patch["active"] = Boolean(row["active"]);
          if ("presentations" in row)
            patch["presentations"] = Array.isArray(row["presentations"])
              ? row["presentations"].slice(0, 30)
              : [];
          await updateDoc(ref, patch);
          if (hasCostField) {
            const cSnap = await getDoc(costRef);
            if (cSnap.exists()) {
              await updateDoc(costRef, { cost: safeCost, updatedAt: serverTimestamp() });
            } else {
              await setDoc(costRef, {
                id,
                bizId: BIZ_ID,
                cost: safeCost,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          }
        } else {
          await setDoc(ref, {
            id,
            bizId: BIZ_ID,
            code,
            name: clip(row["name"], 200),
            category_id: safeIdOrNull(row["category_id"]),
            unit: clip(row["unit"] || "und", 24),
            cost: 0,
            price_detal: Math.max(0, Number(row["price_detal"] ?? 0)),
            price_mayor: Math.max(0, Number(row["price_mayor"] ?? 0)),
            stock: Number(row["stock"] ?? 0),
            min_stock: Math.max(0, Number(row["min_stock"] ?? 0)),
            active: row["active"] === undefined ? true : Boolean(row["active"]),
            presentations: Array.isArray(row["presentations"])
              ? row["presentations"].slice(0, 30)
              : [],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await setDoc(costRef, {
            id,
            bizId: BIZ_ID,
            cost: safeCost,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        const saved = await getDoc(ref);
        if (!saved.exists()) return null;
        const mapped = mapProductDoc(saved.id, saved.data());
        if (hasCostField) return { ...mapped, cost: safeCost };
        if (canReadProductCostsFlag) {
          const cSnap = await getDoc(costRef).catch(() => null);
          if (cSnap?.exists())
            return { ...mapped, cost: Math.max(0, Number(cSnap.data()["cost"] ?? 0)) };
        }
        return mapped;
      }

      if (table === "categories") {
        if (isUpdate) {
          const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
          if ("name" in row) patch["name"] = clip(row["name"], 120);
          if ("sort" in row) patch["sort"] = Number(row["sort"] ?? 0);
          if ("image_key" in row)
            patch["image_key"] = row["image_key"] ? clip(row["image_key"], 64) : null;
          if ("image_url" in row)
            patch["image_url"] = row["image_url"] ? clip(row["image_url"], 1000) : null;
          await updateDoc(ref, patch);
        } else {
          await setDoc(ref, {
            id,
            bizId: BIZ_ID,
            name: clip(row["name"], 120),
            sort: Number(row["sort"] ?? 0),
            image_key: row["image_key"] ? clip(row["image_key"], 64) : null,
            image_url: row["image_url"] ? clip(row["image_url"], 1000) : null,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        const saved = await getDoc(ref);
        return saved.exists() ? mapCategoryDoc(saved.id, saved.data()) : null;
      }

      if (table === "clients") {
        if (isUpdate) {
          const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
          if ("name" in row) patch["name"] = clip(row["name"], 160);
          if ("rif" in row) patch["rif"] = clip(row["rif"] ?? "", 40);
          if ("phone" in row) patch["phone"] = clip(row["phone"] ?? "", 40);
          if ("address" in row) patch["address"] = clip(row["address"] ?? "", 500);
          if ("kind" in row) patch["kind"] = row["kind"] === "mayor" ? "mayor" : "detal";
          if ("credit_limit" in row)
            patch["credit_limit"] = Math.max(0, Number(row["credit_limit"] ?? 0));
          if ("credit_days" in row)
            patch["credit_days"] = Math.max(0, Number(row["credit_days"] ?? 0));
          if ("active" in row) patch["active"] = Boolean(row["active"]);
          await updateDoc(ref, patch);
        } else {
          await setDoc(ref, {
            id,
            bizId: BIZ_ID,
            name: clip(row["name"], 160),
            rif: clip(row["rif"] ?? "", 40),
            phone: clip(row["phone"] ?? "", 40),
            address: clip(row["address"] ?? "", 500),
            kind: row["kind"] === "mayor" ? "mayor" : "detal",
            credit_limit: Math.max(0, Number(row["credit_limit"] ?? 0)),
            credit_days: Math.max(0, Number(row["credit_days"] ?? 0)),
            active: row["active"] === undefined ? true : Boolean(row["active"]),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        const saved = await getDoc(ref);
        return saved.exists() ? mapClientDoc(saved.id, saved.data()) : null;
      }

      if (table === "suppliers") {
        if (isUpdate) {
          const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
          if ("name" in row) patch["name"] = clip(row["name"], 160);
          if ("rif" in row) patch["rif"] = clip(row["rif"] ?? "", 40);
          if ("phone" in row) patch["phone"] = clip(row["phone"] ?? "", 40);
          if ("address" in row) patch["address"] = clip(row["address"] ?? "", 500);
          await updateDoc(ref, patch);
        } else {
          await setDoc(ref, {
            id,
            bizId: BIZ_ID,
            name: clip(row["name"], 160),
            rif: clip(row["rif"] ?? "", 40),
            phone: clip(row["phone"] ?? "", 40),
            address: clip(row["address"] ?? "", 500),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        const saved = await getDoc(ref);
        return saved.exists() ? mapSupplierDoc(saved.id, saved.data()) : null;
      }

      return null;
    } catch (err) {
      if (err instanceof Error && /Ya existe un producto/.test(err.message)) throw err;
      handleFirestoreError(
        err,
        isUpdate ? OperationType.UPDATE : OperationType.CREATE,
        `${table}/${id}`,
      );
    }
  },

  async upsert<T extends "products" | "clients" | "suppliers" | "categories">(
    table: T,
    row: Record<string, unknown>,
  ): Promise<void> {
    await firebaseApi.upsertReturning(table, row);
  },

  async payPurchase(v: {
    id: string;
    paidUsd: number;
    paymentType: "contado" | "credito" | "abono";
    note?: string;
  }) {
    requireActiveUid();
    const patch: Record<string, unknown> = {
      paid_usd: round2(Math.max(0, v.paidUsd)),
      payment_type: v.paymentType,
      updatedAt: serverTimestamp(),
    };
    if (v.note !== undefined) patch["note"] = clip(v.note, 8000);
    try {
      await updateDoc(doc(db, "purchases", v.id), patch);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `purchases/${v.id}`);
    }
  },

  async addPurchasePayment(v: {
    purchase: Purchase;
    amountUsd: number;
    amountBs?: number;
    method: string;
    reference?: string;
    by?: string;
    note?: string;
    deductFromCash?: boolean;
    rate?: number;
  }) {
    requireActiveUid();
    const amt = round2(Math.max(0, v.amountUsd));
    if (amt <= 0) throw new Error("El monto a abonar debe ser mayor a cero.");
    const total = round2(Number(v.purchase.total_usd));
    const curPaid = round2(Number(v.purchase.paid_usd));
    const remaining = round2(Math.max(0, total - curPaid));
    if (amt > remaining + 0.01) {
      throw new Error(
        `El monto ($ ${amt.toFixed(2)}) supera el saldo pendiente ($ ${remaining.toFixed(2)}).`,
      );
    }
    const nextPaid = round2(Math.min(total, curPaid + amt));
    const settled = nextPaid + 0.009 >= total;
    const unpacked = unpackPurchaseNote(v.purchase.note);
    const entry: PurchasePaymentEntry = {
      at: new Date().toISOString(),
      amount_usd: amt,
      ...(v.amountBs && v.amountBs > 0 ? { amount_bs: round2(v.amountBs) } : {}),
      method: v.method,
      ...(v.reference?.trim() ? { reference: v.reference.trim() } : {}),
      ...(v.by?.trim() ? { by: v.by.trim() } : {}),
      ...(v.note?.trim() ? { note: v.note.trim() } : {}),
    };
    const nextNote = clip(
      packPurchaseNote(unpacked.note, {
        ...unpacked.meta,
        payments: [...(unpacked.meta.payments ?? []), entry],
      }),
      8000,
    );

    try {
      await updateDoc(doc(db, "purchases", v.purchase.id), {
        paid_usd: nextPaid,
        payment_type: settled ? "contado" : "abono",
        note: nextNote,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `purchases/${v.purchase.id}`);
    }

    if (v.deductFromCash) {
      const isBs = v.method === "bolivares";
      const rate = v.rate && v.rate > 0 ? v.rate : 1;
      const cashBs = v.amountBs && v.amountBs > 0 ? round2(v.amountBs) : round2(amt * rate);
      await firebaseApi.recordCashExpense(localDay(), {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        time: new Date().toISOString(),
        concept: `Pago a ${v.purchase.supplier_name} (${v.purchase.number})`,
        category: "proveedor",
        currency: isBs ? "bs" : "usd",
        amount_usd: amt,
        amount_bs: cashBs,
        ...(v.reference?.trim() ? { ref: v.reference.trim() } : {}),
        ...(v.by?.trim() ? { by: v.by.trim() } : {}),
      });
    }
  },

  async updateDocNote(docId: string, note: string): Promise<void> {
    requireActiveUid();
    try {
      await updateDoc(doc(db, "sales_docs", docId), {
        note: clip(note, 8000),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `sales_docs/${docId}`);
    }
  },

  async remove(
    table: "products" | "clients" | "suppliers" | "categories",
    id: string,
  ): Promise<void> {
    requireActiveUid();
    try {
      await deleteDoc(doc(db, table, id));
      if (table === "products") {
        await deleteDoc(doc(db, "product_costs", id)).catch(() => {});
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `${table}/${id}`);
    }
  },

  async updateSettings(patch: Record<string, unknown>): Promise<void> {
    requireActiveUid();
    const ref = doc(db, "settings", "main");
    try {
      const curSnap = await getDoc(ref);
      const { userProfiles, customProfiles, disabledProfiles, price_list_note, ...rest } = patch;
      const dbPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };

      if ("company_name" in rest)
        dbPatch["company_name"] = clip(rest["company_name"] || "El Nonno", 160);
      if ("rif" in rest) dbPatch["rif"] = clip(rest["rif"] ?? "", 40);
      if ("phone" in rest) dbPatch["phone"] = clip(rest["phone"] ?? "", 40);
      if ("address" in rest) dbPatch["address"] = clip(rest["address"] ?? "", 300);
      if ("rate" in rest) dbPatch["rate"] = Math.max(0, Number(rest["rate"] ?? 0));
      if ("rate_source" in rest)
        dbPatch["rate_source"] = rest["rate_source"] === "manual" ? "manual" : "bcv";
      if ("rate_updated_at" in rest)
        dbPatch["rate_updated_at"] = clip(rest["rate_updated_at"] ?? new Date().toISOString(), 64);

      if (
        price_list_note !== undefined ||
        userProfiles !== undefined ||
        customProfiles !== undefined ||
        disabledProfiles !== undefined
      ) {
        const curRawNote = curSnap.exists() ? String(curSnap.data()["price_list_note"] ?? "") : "";
        const unpacked = unpackSettingsProfiles(curRawNote);
        const nextNote = price_list_note !== undefined ? String(price_list_note) : unpacked.note;
        const nextProfiles =
          userProfiles !== undefined
            ? (userProfiles as Record<string, string>)
            : unpacked.userProfiles;
        const nextCustom =
          customProfiles !== undefined
            ? (customProfiles as StoredProfileMeta[])
            : unpacked.customProfiles;
        const nextDisabled =
          disabledProfiles !== undefined
            ? (disabledProfiles as string[])
            : unpacked.disabledProfiles;
        dbPatch["price_list_note"] = packSettingsProfiles(nextNote, {
          userProfiles: nextProfiles,
          customProfiles: nextCustom,
          disabledProfiles: nextDisabled,
        });
      }

      if (curSnap.exists()) {
        await updateDoc(ref, dbPatch);
      } else {
        await setDoc(ref, {
          id: 1,
          bizId: BIZ_ID,
          company_name: "Inversiones El Nonno, C.A.",
          rif: "J-00000000-0",
          phone: "0424-3774030",
          address: "",
          rate: 918.7662,
          rate_source: "bcv",
          rate_updated_at: new Date().toISOString(),
          price_list_note: "",
          seeded: true,
          ...dbPatch,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      if (err instanceof Error && /límite de perfiles/i.test(err.message)) throw err;
      handleFirestoreError(err, OperationType.UPDATE, "settings/main");
    }
  },

  async saveClosing(row: Omit<CashClosing, "id" | "closed_at" | "closed_by">): Promise<void> {
    const uid = requireActiveUid();
    const dayId = clip(row.day, 20);
    const ref = doc(db, "cash_closings", dayId);
    const nowIso = new Date().toISOString();
    try {
      const snap = await getDoc(ref);
      const payload = {
        opening_usd: Math.max(0, round2(Number(row.opening_usd ?? 0))),
        opening_bs: Math.max(0, round2(Number(row.opening_bs ?? 0))),
        counted_usd: Math.max(0, round2(Number(row.counted_usd ?? 0))),
        counted_bs: Math.max(0, round2(Number(row.counted_bs ?? 0))),
        pos_batch: clip(row.pos_batch ?? "", 64),
        pos_amount_bs: Math.max(0, round2(Number(row.pos_amount_bs ?? 0))),
        note: clip(row.note ?? "", 16000),
        closed_by: uid,
        closed_at: nowIso,
        updatedAt: serverTimestamp(),
      };
      if (snap.exists()) {
        await updateDoc(ref, payload);
      } else {
        await setDoc(ref, {
          id: dayId,
          bizId: BIZ_ID,
          day: dayId,
          ...payload,
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `cash_closings/${dayId}`);
    }
  },

  async setMemberActive(userId: string, active: boolean): Promise<void> {
    const uid = requireActiveUid();
    if (userId === uid && !active) {
      throw new Error("No puedes desactivarte a ti mismo.");
    }
    try {
      await updateDoc(doc(db, "users", userId), {
        active,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
    }
  },

  async setAdmin(userId: string, admin: boolean): Promise<void> {
    const uid = requireActiveUid();
    const markerRef = doc(db, "admins", userId);
    try {
      if (admin) {
        const snap = await getDoc(markerRef);
        if (!snap.exists()) {
          await setDoc(markerRef, { uid: userId, createdAt: serverTimestamp() });
        }
      } else {
        if (userId === uid)
          throw new Error("No puedes quitarte el acceso administrador a ti mismo.");
        await deleteDoc(markerRef);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `admins/${userId}`);
    }
  },

  async setUserProfile(userId: string, profileId: string): Promise<void> {
    requireActiveUid();
    try {
      const sRef = doc(db, "settings", "main");
      const sSnap = await getDoc(sRef);
      const unpacked = unpackSettingsProfiles(
        sSnap.exists() ? String(sSnap.data()["price_list_note"] ?? "") : "",
      );
      const available = getAvailableProfiles(unpacked);
      const def = available.find((p) => p.id === profileId);
      if (!def) throw new Error("Perfil no encontrado.");
      const baseRole = effectiveBaseRole(def);

      await updateDoc(doc(db, "users", userId), {
        role: baseRole,
        updatedAt: serverTimestamp(),
      });
      await firebaseApi.setAdmin(userId, profileId === "admin");

      if (sSnap.exists()) {
        const nextProfiles: Record<string, string> = { ...unpacked.userProfiles };
        if (profileId !== "admin" && profileId !== "empleado") {
          nextProfiles[userId] = profileId;
        } else {
          delete nextProfiles[userId];
        }
        await updateDoc(sRef, {
          price_list_note: packSettingsProfiles(unpacked.note, {
            userProfiles: nextProfiles,
            customProfiles: unpacked.customProfiles,
            disabledProfiles: unpacked.disabledProfiles,
          }),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      if (err instanceof Error && /Perfil no encontrado|límite de perfiles/i.test(err.message))
        throw err;
      handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
    }
  },

  async saveAccessProfile(profile: StoredProfileMeta): Promise<void> {
    requireActiveUid();
    const sRef = doc(db, "settings", "main");
    try {
      const sSnap = await getDoc(sRef);
      const unpacked = unpackSettingsProfiles(
        sSnap.exists() ? String(sSnap.data()["price_list_note"] ?? "") : "",
      );
      const nextCustom = unpacked.customProfiles.filter((c) => c.id !== profile.id);
      nextCustom.push(profile);
      const nextDisabled = unpacked.disabledProfiles.filter((d) => d !== profile.id);
      const packed = packSettingsProfiles(unpacked.note, {
        userProfiles: unpacked.userProfiles,
        customProfiles: nextCustom,
        disabledProfiles: nextDisabled,
      });
      if (sSnap.exists()) {
        await updateDoc(sRef, { price_list_note: packed, updatedAt: serverTimestamp() });
      }
      const nextDef = { ...profile, badge: profile.label };
      const nextBaseRole = effectiveBaseRole(nextDef);
      const affectedUids =
        profile.id === "empleado"
          ? (await getDocs(query(collection(db, "users"), limit(100)))).docs
              .filter((uDoc) => {
                const d = uDoc.data();
                return (
                  String(d["role"] ?? "empleado") !== "admin" && !unpacked.userProfiles[uDoc.id]
                );
              })
              .map((uDoc) => uDoc.id)
          : Object.entries(unpacked.userProfiles)
              .filter(([, assigned]) => assigned === profile.id)
              .map(([uid]) => uid);
      for (const uid of affectedUids) {
        await updateDoc(doc(db, "users", uid), {
          role: nextBaseRole,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    } catch (err) {
      if (err instanceof Error && /límite de perfiles/i.test(err.message)) throw err;
      handleFirestoreError(err, OperationType.UPDATE, "settings/main");
    }
  },

  async deleteAccessProfile(profileId: string): Promise<void> {
    if (profileId === "admin")
      throw new Error("El perfil Directivo es protegido y no se puede eliminar.");
    requireActiveUid();
    const sRef = doc(db, "settings", "main");
    try {
      const sSnap = await getDoc(sRef);
      const unpacked = unpackSettingsProfiles(
        sSnap.exists() ? String(sSnap.data()["price_list_note"] ?? "") : "",
      );
      const nextCustom = unpacked.customProfiles.filter((c) => c.id !== profileId);
      const nextDisabled =
        profileId === "empleado" || profileId === "vendedor"
          ? [...new Set([...unpacked.disabledProfiles, profileId])]
          : unpacked.disabledProfiles;
      const remaining = getAvailableProfiles({
        userProfiles: unpacked.userProfiles,
        customProfiles: nextCustom,
        disabledProfiles: nextDisabled,
      }).filter((p) => p.id !== "admin");
      if (remaining.length === 0) {
        throw new Error("Debe quedar al menos un perfil operativo disponible.");
      }
      const fallback = remaining[0]!;
      const fallbackBaseRole = effectiveBaseRole(fallback);
      const nextProfiles = { ...unpacked.userProfiles };
      const reassignedUids: string[] = [];

      if (profileId === "empleado") {
        const usersSnap = await getDocs(query(collection(db, "users"), limit(100)));
        for (const uDoc of usersSnap.docs) {
          const role = String(uDoc.data()["role"] ?? "empleado");
          if (role !== "admin" && !nextProfiles[uDoc.id]) {
            nextProfiles[uDoc.id] = fallback.id;
            reassignedUids.push(uDoc.id);
          }
        }
      } else {
        for (const [uid, assigned] of Object.entries(nextProfiles)) {
          if (assigned === profileId) {
            if (fallback.id === "empleado") delete nextProfiles[uid];
            else nextProfiles[uid] = fallback.id;
            reassignedUids.push(uid);
          }
        }
      }

      const packed = packSettingsProfiles(unpacked.note, {
        userProfiles: nextProfiles,
        customProfiles: nextCustom,
        disabledProfiles: nextDisabled,
      });
      if (sSnap.exists()) {
        await updateDoc(sRef, { price_list_note: packed, updatedAt: serverTimestamp() });
      }
      for (const uid of reassignedUids) {
        await updateDoc(doc(db, "users", uid), {
          role: fallbackBaseRole,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    } catch (err) {
      if (
        err instanceof Error &&
        /protegido|al menos un perfil|límite de perfiles/i.test(err.message)
      )
        throw err;
      handleFirestoreError(err, OperationType.UPDATE, "settings/main");
    }
  },

  async restoreBaseProfiles(): Promise<void> {
    requireActiveUid();
    const sRef = doc(db, "settings", "main");
    try {
      const sSnap = await getDoc(sRef);
      if (!sSnap.exists()) return;
      const unpacked = unpackSettingsProfiles(String(sSnap.data()["price_list_note"] ?? ""));
      const packed = packSettingsProfiles(unpacked.note, {
        userProfiles: unpacked.userProfiles,
        customProfiles: unpacked.customProfiles.filter(
          (c) => c.id !== "empleado" && c.id !== "vendedor",
        ),
        disabledProfiles: [],
      });
      await updateDoc(sRef, { price_list_note: packed, updatedAt: serverTimestamp() });

      const usersSnap = await getDocs(query(collection(db, "users"), limit(100)));
      for (const uDoc of usersSnap.docs) {
        const curRole = String(uDoc.data()["role"] ?? "empleado");
        if (curRole === "admin") continue;
        const assigned = unpacked.userProfiles[uDoc.id];
        if (!assigned || assigned === "empleado") {
          await updateDoc(doc(db, "users", uDoc.id), {
            role: "empleado",
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        } else if (assigned === "vendedor") {
          await updateDoc(doc(db, "users", uDoc.id), {
            role: "vendedor",
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, "settings/main");
    }
  },

  async deleteTeamMember(userId: string): Promise<{ selfDeleted: boolean }> {
    const uid = requireActiveUid();
    const isSelf = userId === uid;

    try {
      // Read private contact BEFORE deleting users/{userId} because security rules check parent user doc existence
      let targetEmail = "";
      try {
        const contactSnap = await getDoc(doc(db, "users", userId, "private", "contact"));
        if (contactSnap.exists()) {
          targetEmail = String(contactSnap.data()["email"] ?? "")
            .trim()
            .toLowerCase();
        }
      } catch {
        targetEmail = "";
      }
      if (isSelf && !targetEmail) {
        targetEmail = (auth.currentUser?.email ?? "").trim().toLowerCase();
      }
      if (isBootstrapEmail(targetEmail)) {
        throw new Error("No puedes eliminar al Directivo principal del sistema.");
      }

      if (targetEmail) {
        const invKey = await sha256Hex(targetEmail);
        await deleteDoc(doc(db, "memberInvites", invKey)).catch(() => {});
      }

      await deleteDoc(doc(db, "users", userId, "private", "contact")).catch(() => {});
      await deleteDoc(doc(db, "users", userId));

      const sRef = doc(db, "settings", "main");
      const sSnap = await getDoc(sRef);
      if (sSnap.exists()) {
        const unpacked = unpackSettingsProfiles(String(sSnap.data()["price_list_note"] ?? ""));
        if (unpacked.userProfiles[userId]) {
          const nextProfiles = { ...unpacked.userProfiles };
          delete nextProfiles[userId];
          await updateDoc(sRef, {
            price_list_note: packSettingsProfiles(unpacked.note, {
              userProfiles: nextProfiles,
              customProfiles: unpacked.customProfiles,
              disabledProfiles: unpacked.disabledProfiles,
            }),
            updatedAt: serverTimestamp(),
          });
        }
      }

      const linkedEmps = await getDocs(
        query(
          collection(db, "employees"),
          where("bizId", "==", BIZ_ID),
          where("user_id", "==", userId),
        ),
      ).catch(() => null);
      if (linkedEmps && !linkedEmps.empty) {
        for (const empDoc of linkedEmps.docs) {
          await updateDoc(empDoc.ref, { user_id: null, updatedAt: serverTimestamp() }).catch(
            () => {},
          );
        }
      }

      // Delete admin marker LAST so isAdmin() remains true for all cleanup writes above when self-deleting.
      const adminSnap = await getDoc(doc(db, "admins", userId)).catch(() => null);
      if (adminSnap?.exists()) {
        await deleteDoc(doc(db, "admins", userId));
      }

      if (isSelf) {
        await signOut(auth).catch(() => {});
      }
      return { selfDeleted: isSelf };
    } catch (err) {
      if (err instanceof Error && /No puedes eliminar/i.test(err.message)) throw err;
      handleFirestoreError(err, OperationType.DELETE, `users/${userId}`);
    }
  },

  async updateMyName(userId: string, name: string): Promise<void> {
    requireActiveUid();
    const clean = clip(name, 120);
    if (!clean) throw new Error("Escribe un nombre válido.");
    try {
      await updateDoc(doc(db, "users", userId), {
        display_name: clean,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
    }
  },

  async inviteTeamMember(v: { email: string; displayName: string; role: string }): Promise<void> {
    const uid = requireActiveUid();
    const email = v.email.trim().toLowerCase();
    if (!email || !email.includes("@")) throw new Error("Escribe un correo electrónico válido.");
    const displayName = clip(v.displayName || email.split("@")[0] || "Usuario", 120);
    const inviteId = await sha256Hex(email);
    const ref = doc(db, "memberInvites", inviteId);
    const baseRole: UserProfileKind =
      v.role === "admin" ? "admin" : v.role === "vendedor" ? "vendedor" : "empleado";

    const existingProfiles = await fetchProfilesFirebase();
    const match = existingProfiles.find((p) => (p.email ?? "").trim().toLowerCase() === email);
    if (match) {
      await updateDoc(doc(db, "users", match.id), {
        active: true,
        role: baseRole,
        display_name: displayName,
        updatedAt: serverTimestamp(),
      });
      await firebaseApi.setUserProfile(match.id, v.role);
      return;
    }

    try {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(ref, {
          display_name: displayName,
          role: baseRole,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          id: inviteId,
          email: clip(email, 254),
          display_name: displayName,
          role: baseRole,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `memberInvites/${inviteId}`);
    }
  },

  async createTeamMember(v: {
    identifier: string;
    password: string;
    displayName: string;
    role: string;
  }): Promise<void> {
    requireActiveUid();
    const { email, isUsernameAlias, usernameLabel } = normalizeCloudLoginIdentifier(v.identifier);
    if (!email) throw new Error("Escribe un usuario válido o un correo.");
    if (v.password.length < 3) {
      throw new Error("La clave debe tener al menos 3 dígitos o caracteres.");
    }
    const displayName = clip(
      v.displayName || usernameLabel || email.split("@")[0] || "Usuario",
      120,
    );

    const sRef = doc(db, "settings", "main");
    const sSnap = await getDoc(sRef);
    const unpacked = unpackSettingsProfiles(
      sSnap.exists() ? String(sSnap.data()["price_list_note"] ?? "") : "",
    );
    const available = getAvailableProfiles(unpacked);
    const def = available.find((p) => p.id === v.role) ?? BUILTIN_PROFILES.empleado;
    const baseRole = effectiveBaseRole(def);

    const workerAuth = getWorkerFirebaseAuth();
    let newUid = "";
    try {
      const cred = await createUserWithEmailAndPassword(workerAuth, email, padCloudPin(v.password));
      newUid = cred.user.uid;
      await updateProfile(cred.user, { displayName }).catch(() => {});
    } catch (err) {
      const code = (err as { code?: string })?.code ?? "";
      if (code === "auth/email-already-in-use") {
        // If this account was previously deleted from Firestore and the Directivo supplies its current password, re-link it cleanly.
        try {
          const existingCred = await signInWithEmailAndPassword(
            workerAuth,
            email,
            padCloudPin(v.password),
          );
          newUid = existingCred.user.uid;
          await updateProfile(existingCred.user, { displayName }).catch(() => {});
        } catch {
          throw new Error(
            isUsernameAlias
              ? `El usuario «${usernameLabel}» ya existe en la nube. Si lo borraste antes, escribe su clave anterior o usa otro nombre (ej. ${usernameLabel}2).`
              : `El correo ${email} ya está registrado en la nube.`,
          );
        }
      } else {
        throw err;
      }
    } finally {
      await signOut(workerAuth).catch(() => {});
    }

    try {
      await setDoc(doc(db, "users", newUid), {
        id: newUid,
        display_name: displayName,
        active: true,
        role: baseRole,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, "users", newUid, "private", "contact"), {
        email: clip(email, 254),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (v.role === "admin") {
        await setDoc(doc(db, "admins", newUid), {
          uid: newUid,
          createdAt: serverTimestamp(),
        });
      }
      if (v.role !== "admin" && v.role !== "empleado" && sSnap.exists()) {
        const nextProfiles: Record<string, string> = { ...unpacked.userProfiles, [newUid]: v.role };
        await updateDoc(sRef, {
          price_list_note: packSettingsProfiles(unpacked.note, {
            userProfiles: nextProfiles,
            customProfiles: unpacked.customProfiles,
            disabledProfiles: unpacked.disabledProfiles,
          }),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${newUid}`);
    }
  },

  async revokeInvite(inviteId: string): Promise<void> {
    requireActiveUid();
    try {
      await deleteDoc(doc(db, "memberInvites", inviteId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `memberInvites/${inviteId}`);
    }
  },

  async resetTeamMemberPassword(v: {
    userId: string;
    email: string;
    currentPassword?: string;
    newPassword: string;
  }): Promise<void> {
    const uid = requireActiveUid();
    if (v.newPassword.length < 3) {
      throw new Error("La clave debe tener al menos 3 caracteres.");
    }

    if (v.userId === uid) {
      const currentUser = auth.currentUser;
      if (!currentUser) throw new Error("Debes iniciar sesión.");
      try {
        await updatePassword(currentUser, padCloudPin(v.newPassword));
        return;
      } catch (err) {
        const code = (err as { code?: string })?.code ?? "";
        if (code === "auth/requires-recent-login") {
          if (v.currentPassword && currentUser.email) {
            try {
              await reauthenticateWithCredential(
                currentUser,
                EmailAuthProvider.credential(currentUser.email, padCloudPin(v.currentPassword)),
              );
            } catch (reErr) {
              const reCode = (reErr as { code?: string })?.code ?? "";
              const canTryRaw =
                v.currentPassword.length >= 6 &&
                (reCode === "auth/invalid-credential" || reCode === "auth/wrong-password");
              if (!canTryRaw) {
                throw new Error("La clave actual no es correcta.");
              }
              await reauthenticateWithCredential(
                currentUser,
                EmailAuthProvider.credential(currentUser.email, v.currentPassword),
              );
            }
            await updatePassword(currentUser, padCloudPin(v.newPassword));
            return;
          }
          throw new Error(
            "Por seguridad, escribe tu clave actual o cierra sesión y vuelve a entrar para cambiarla.",
          );
        }
        throw err;
      }
    }

    const targetEmail = (v.email ?? "").trim().toLowerCase();
    if (!targetEmail) {
      throw new Error("Este usuario no tiene un identificador de acceso asociado.");
    }
    const curPass = (v.currentPassword ?? "").trim();
    if (!curPass) {
      throw new Error("Escribe la clave actual de este usuario para cambiarla.");
    }

    const workerAuth = getWorkerFirebaseAuth();
    try {
      let cred;
      try {
        cred = await signInWithEmailAndPassword(workerAuth, targetEmail, padCloudPin(curPass));
      } catch (err) {
        const code = (err as { code?: string })?.code ?? "";
        const canTryRaw =
          curPass.length >= 6 &&
          (code === "auth/invalid-credential" ||
            code === "auth/wrong-password" ||
            code === "auth/user-not-found");
        if (!canTryRaw) {
          if (code === "auth/invalid-credential" || code === "auth/wrong-password") {
            throw new Error("La clave actual de este usuario no es correcta.");
          }
          if (code === "auth/user-not-found") {
            throw new Error("No se encontró esta cuenta en el acceso.");
          }
          throw err;
        }
        try {
          cred = await signInWithEmailAndPassword(workerAuth, targetEmail, curPass);
        } catch (rawErr) {
          const rawCode = (rawErr as { code?: string })?.code ?? "";
          if (rawCode === "auth/invalid-credential" || rawCode === "auth/wrong-password") {
            throw new Error("La clave actual de este usuario no es correcta.");
          }
          if (rawCode === "auth/user-not-found") {
            throw new Error("No se encontró esta cuenta en el acceso.");
          }
          throw rawErr;
        }
      }
      await updatePassword(cred.user, padCloudPin(v.newPassword));
    } finally {
      await signOut(workerAuth).catch(() => {});
    }
  },

  async recordCashExpense(day: string, expense: CashExpense): Promise<void> {
    const uid = requireActiveUid();
    const dayId = clip(day, 20);
    const ref = doc(db, "cash_closings", dayId);
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        const cur = snap.exists() ? snap.data() : null;
        const parsed = unpackClosingNote(cur ? String(cur["note"] ?? "") : "");
        const nextNote = clip(
          packClosingNote(parsed.note, {
            expenses: [...parsed.meta.expenses, expense],
            shifts: parsed.meta.shifts,
          }),
          16000,
        );
        const nowIso = new Date().toISOString();
        if (snap.exists() && cur) {
          tx.update(ref, {
            note: nextNote,
            closed_by: uid,
            closed_at: nowIso,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(ref, {
            id: dayId,
            bizId: BIZ_ID,
            day: dayId,
            opening_usd: 0,
            opening_bs: 0,
            counted_usd: 0,
            counted_bs: 0,
            pos_batch: "",
            pos_amount_bs: 0,
            note: nextNote,
            closed_by: uid,
            closed_at: nowIso,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `cash_closings/${dayId}`);
    }
  },

  async removeCashExpense(day: string, expenseId: string): Promise<void> {
    const uid = requireActiveUid();
    const dayId = clip(day, 20);
    const ref = doc(db, "cash_closings", dayId);
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) return;
        const cur = snap.data();
        const parsed = unpackClosingNote(String(cur["note"] ?? ""));
        const nextNote = clip(
          packClosingNote(parsed.note, {
            expenses: parsed.meta.expenses.filter((e) => e.id !== expenseId),
            shifts: parsed.meta.shifts,
          }),
          16000,
        );
        tx.update(ref, {
          note: nextNote,
          closed_by: uid,
          closed_at: new Date().toISOString(),
          updatedAt: serverTimestamp(),
        });
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `cash_closings/${dayId}`);
    }
  },

  async updateOpenDoc(v: {
    docId: string;
    kind: "cotizacion" | "pedido";
    clientId: string | null;
    clientName: string;
    priceKind: "detal" | "mayor";
    items: DocItem[];
    note: string;
    rate: number;
  }): Promise<void> {
    requireActiveUid();
    if (v.items.length === 0) throw new Error("Agrega al menos un producto.");
    if (v.kind === "pedido") {
      if (!v.clientId) throw new Error("Un pedido requiere un cliente.");
      const [allProds, allDocs] = await Promise.all([
        fetchProductsFirebase(),
        fetchSalesDocsFirebase(),
      ]);
      const otherDocs = allDocs.filter((d) => d.id !== v.docId);
      const reserved = reservedByProduct(otherDocs, allProds);
      const demand = componentDemandMap(v.items, allProds);
      for (const [prodId, neededQty] of demand.entries()) {
        const prod = allProds.find((p) => p.id === prodId);
        const avail = prod ? round3(Number(prod.stock) - (reserved.get(prod.id) ?? 0)) : 0;
        if (avail + 0.0005 < neededQty) {
          throw new Error(
            `No hay suficiente "${prod?.name ?? "producto"}" para apartar (disponible: ${avail}).`,
          );
        }
      }
    }
    try {
      await updateDoc(doc(db, "sales_docs", v.docId), {
        client_id: safeIdOrNull(v.clientId),
        client_name: clip(v.clientName || "Cliente", 160),
        price_kind: v.priceKind,
        items: v.items,
        total_usd: round2(linesTotal(v.items)),
        note: clip(v.note, 8000),
        rate: Math.max(0, Number(v.rate) || 0),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `sales_docs/${v.docId}`);
    }
  },

  async returnInvoiceItems(v: {
    doc: SalesDoc;
    returns: { index: number; returnCount: number }[];
    reason: string;
    refundCash: boolean;
    rate: number;
    userName?: string;
  }): Promise<void> {
    requireActiveUid();
    if (v.doc.kind !== "factura" || v.doc.status === "anulada") {
      throw new Error("Solo se pueden hacer devoluciones en facturas activas.");
    }
    const clean = v.returns.filter((r) => r.returnCount > 0);
    if (clean.length === 0) throw new Error("Indica al menos una cantidad a devolver.");

    const returnMap = new Map(clean.map((r) => [r.index, r.returnCount]));
    const nextItems: DocItem[] = [];
    const returnedSummary: { name: string; count: number; amount_usd: number }[] = [];
    let returnedAmountTotal = 0;

    for (let i = 0; i < v.doc.items.length; i++) {
      const it = v.doc.items[i]!;
      const reqCount = returnMap.get(i) ?? 0;
      if (reqCount <= 0) {
        nextItems.push(it);
        continue;
      }
      if (reqCount > it.count + 0.0005) {
        throw new Error(`No puedes devolver más de ${it.count} de ${it.name}.`);
      }
      const ratio = Math.min(1, reqCount / it.count);
      const returnLineUsd = round2(Number(it.line_total) * ratio);
      returnedAmountTotal = round2(returnedAmountTotal + returnLineUsd);
      returnedSummary.push({ name: it.name, count: reqCount, amount_usd: returnLineUsd });

      const returnUnits = round3(reqCount * Number(it.pres_qty || 1));
      const pSnap = await getDoc(doc(db, "products", it.product_id));
      const combo = pSnap.exists()
        ? unpackProductPresentations(pSnap.data()["presentations"]).meta.combo
        : undefined;
      if (combo && combo.length > 0) {
        for (const comp of combo) {
          await firebaseApi.adjustStock({
            productId: comp.product_id,
            qty: round3(returnUnits * Number(comp.qty)),
            kind: "ajuste",
            reason: `Devolución ${v.doc.number} (${it.name}): ${v.reason.trim() || "Devolución parcial"}`,
          });
        }
      } else {
        await firebaseApi.adjustStock({
          productId: it.product_id,
          qty: returnUnits,
          kind: "ajuste",
          reason: `Devolución ${v.doc.number}: ${v.reason.trim() || "Devolución parcial"}`,
        });
      }

      const remCount = round3(it.count - reqCount);
      if (remCount > 0.0005) {
        nextItems.push({
          ...it,
          count: remCount,
          qty: round3(remCount * Number(it.pres_qty || 1)),
          line_total: round2(Math.max(0, Number(it.line_total) - returnLineUsd)),
        });
      }
    }

    if (nextItems.length === 0) {
      await firebaseApi.cancelDoc(v.doc.id);
      if (v.refundCash && Number(v.doc.paid_usd) > 0) {
        const refundAmt = round2(Number(v.doc.paid_usd));
        await firebaseApi.recordCashExpense(localDay(), {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          time: new Date().toISOString(),
          concept: `Reembolso por devolución total ${v.doc.number}`,
          category: "reembolso",
          currency: "usd",
          amount_usd: refundAmt,
          amount_bs: round2(refundAmt * (v.rate || 1)),
          ref: v.doc.number,
          by: v.userName,
        });
      }
      return;
    }

    const nextTotal = round2(linesTotal(nextItems));
    const curPaid = Number(v.doc.paid_usd);
    const refundUsd = curPaid > nextTotal ? round2(curPaid - nextTotal) : 0;
    const nextPaid = round2(Math.min(curPaid, nextTotal));
    const nextStatus = nextPaid + 0.009 >= nextTotal ? "pagada" : "pendiente";

    const unpacked = unpackDocNote(v.doc.note);
    const nextNote = clip(
      packDocNote(unpacked.note, {
        ...unpacked.meta,
        returns: [
          ...(unpacked.meta.returns ?? []),
          {
            at: new Date().toISOString(),
            reason: v.reason.trim() || "Devolución parcial",
            amount_usd: returnedAmountTotal,
            items: returnedSummary,
          },
        ],
      }),
      8000,
    );

    try {
      await updateDoc(doc(db, "sales_docs", v.doc.id), {
        items: nextItems,
        total_usd: nextTotal,
        paid_usd: nextPaid,
        status: nextStatus,
        note: nextNote,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `sales_docs/${v.doc.id}`);
    }

    if (v.refundCash && refundUsd > 0) {
      await firebaseApi.recordCashExpense(localDay(), {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        time: new Date().toISOString(),
        concept: `Reembolso devolución ${v.doc.number} (${v.doc.client_name})`,
        category: "reembolso",
        currency: "usd",
        amount_usd: refundUsd,
        amount_bs: round2(refundUsd * (v.rate || 1)),
        ref: v.doc.number,
        by: v.userName,
      });
    }
  },

  async exportBackup(): Promise<string> {
    requireActiveUid();
    const [
      settings,
      categories,
      products,
      productCostMap,
      clients,
      suppliers,
      sales_docs,
      payments,
      purchases,
      stock_movements,
      cash_closings,
      employees,
      counterSnap,
    ] = await Promise.all([
      getDoc(doc(db, "settings", "main")),
      fetchCategoriesFirebase(),
      fetchProductsFirebase(false),
      fetchProductCostsFirebase().catch(() => new Map<string, number>()),
      fetchClientsFirebase(),
      fetchSuppliersFirebase(),
      fetchSalesDocsFirebase(),
      fetchPaymentsFirebase(),
      fetchPurchasesFirebase(),
      fetchMovementsFirebase(),
      fetchClosingsFirebase(),
      fetchEmployeesFirebase().catch(() => [] as EmployeeRecord[]),
      getDoc(doc(db, "counters", "docs")),
    ]);

    const seq = counterSnap.exists()
      ? {
          cotizacion: Number(counterSnap.data()["cotizacion"] ?? 0),
          pedido: Number(counterSnap.data()["pedido"] ?? 0),
          factura: Number(counterSnap.data()["factura"] ?? 0),
          compra: Number(counterSnap.data()["compra"] ?? 0),
        }
      : { cotizacion: 0, pedido: 0, factura: 0, compra: 0 };

    const mergedProducts = mergeProductCosts(products, productCostMap);
    const packedProducts = mergedProducts.map((p) => ({
      ...p,
      presentations: packProductPresentations(p.presentations, p.meta ?? {}),
    }));
    const product_costs = mergedProducts.map((p) => ({
      id: p.id,
      bizId: BIZ_ID,
      cost: Math.max(0, Number(p.cost ?? 0)),
    }));

    return JSON.stringify(
      {
        version: 2,
        exported_at: new Date().toISOString(),
        seq,
        tables: {
          settings: settings.exists() ? [settings.data()] : [],
          categories,
          products: packedProducts,
          product_costs,
          clients,
          suppliers,
          sales_docs,
          payments,
          purchases,
          stock_movements,
          cash_closings,
          employees,
        },
      },
      null,
      2,
    );
  },

  async upsertEmployee(
    emp: Omit<EmployeeRecord, "id" | "created_at"> & { id?: string },
  ): Promise<EmployeeRecord> {
    requireActiveUid();
    const isUpdate = Boolean(emp.id);
    const id = emp.id ? (safeIdOrNull(emp.id) ?? newId()) : newId();
    const ref = doc(db, "employees", id);
    const body = {
      user_id: safeIdOrNull(emp.user_id),
      name: clip(emp.name || "Empleado", 160),
      cedula: clip(emp.cedula ?? "", 40),
      role_title: clip(emp.role_title || "Vendedor", 80),
      phone: clip(emp.phone ?? "", 40),
      email: clip(emp.email ?? "", 254),
      address: clip(emp.address ?? "", 300),
      photo: String(emp.photo ?? "").slice(0, 120000),
      hire_date: clip(emp.hire_date ?? "", 32),
      active: Boolean(emp.active ?? true),
      salary_usd: Math.max(0, round2(Number(emp.salary_usd ?? 0))),
      pay_frequency:
        emp.pay_frequency === "semanal" || emp.pay_frequency === "mensual"
          ? emp.pay_frequency
          : ("quincenal" as const),
      rest_days: normalizeWeekdayList(emp.rest_days).slice(0, 7),
      loans: (Array.isArray(emp.loans) ? emp.loans : []).slice(0, 120),
      credits: (Array.isArray(emp.credits) ? emp.credits : []).slice(0, 120),
      absences: (Array.isArray(emp.absences) ? emp.absences : []).slice(0, 200),
      notes: clip(emp.notes ?? "", 4000),
    };
    try {
      if (isUpdate) {
        await updateDoc(ref, {
          ...body,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          id,
          bizId: BIZ_ID,
          ...body,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      const saved = await getDoc(ref);
      return saved.exists()
        ? mapEmployeeDoc(saved.id, saved.data())
        : { id, ...body, created_at: new Date().toISOString() };
    } catch (err) {
      handleFirestoreError(
        err,
        isUpdate ? OperationType.UPDATE : OperationType.CREATE,
        `employees/${id}`,
      );
    }
  },

  async removeEmployee(id: string): Promise<void> {
    requireActiveUid();
    try {
      await deleteDoc(doc(db, "employees", id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `employees/${id}`);
    }
  },

  async restoreBackup(rawJson: string): Promise<void> {
    const uid = requireActiveUid();
    const parsed = JSON.parse(rawJson) as Partial<{
      seq: { cotizacion?: number; pedido?: number; factura?: number; compra?: number };
      tables: Record<string, Record<string, unknown>[]>;
      employees?: Record<string, unknown>[];
    }>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !parsed.tables ||
      typeof parsed.tables !== "object"
    ) {
      throw new Error("El archivo no tiene un formato de respaldo válido.");
    }

    // Clear existing business collections before importing (admin only)
    const collectionsToReplace = [
      "payments",
      "stock_movements",
      "purchases",
      "sales_docs",
      "cash_closings",
      "product_costs",
      "products",
      "categories",
      "clients",
      "suppliers",
      "employees",
    ] as const;

    const commitOps = async (ops: ((batch: ReturnType<typeof writeBatch>) => void)[]) => {
      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        for (const fn of ops.slice(i, i + 400)) fn(batch);
        await batch.commit();
      }
    };

    try {
      for (const colName of collectionsToReplace) {
        const existing = await getDocs(
          query(collection(db, colName), where("bizId", "==", BIZ_ID), limit(1000)),
        );
        if (!existing.empty) {
          await commitOps(existing.docs.map((d) => (batch) => batch.delete(d.ref)));
        }
      }

      // Settings & Counters
      const sArr = Array.isArray(parsed.tables["settings"]) ? parsed.tables["settings"] : [];
      const sRaw = sArr[0];
      if (sRaw) {
        await setDoc(doc(db, "settings", "main"), {
          id: 1,
          bizId: BIZ_ID,
          company_name: clip(sRaw["company_name"] || "Inversiones El Nonno, C.A.", 160),
          rif: clip(sRaw["rif"] ?? "", 40),
          phone: clip(sRaw["phone"] ?? "", 40),
          address: clip(sRaw["address"] ?? "", 300),
          rate: Math.max(0, Number(sRaw["rate"] ?? 0)),
          rate_source: sRaw["rate_source"] === "manual" ? "manual" : "bcv",
          rate_updated_at: clip(sRaw["rate_updated_at"] ?? new Date().toISOString(), 64),
          price_list_note: clip(sRaw["price_list_note"] ?? "", 4000),
          seeded: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const seq = parsed.seq ?? {};
      await setDoc(doc(db, "counters", "docs"), {
        bizId: BIZ_ID,
        cotizacion: Math.max(0, Number(seq.cotizacion ?? 0)),
        pedido: Math.max(0, Number(seq.pedido ?? 0)),
        factura: Math.max(0, Number(seq.factura ?? 0)),
        compra: Math.max(0, Number(seq.compra ?? 0)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const catIds = new Set<string>();
      const catOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      for (const c of parsed.tables["categories"] ?? []) {
        const id = safeIdOrNull(c["id"]) ?? newId();
        catIds.add(id);
        catOps.push((b) =>
          b.set(doc(db, "categories", id), {
            id,
            bizId: BIZ_ID,
            name: clip(c["name"] || "Categoría", 120),
            sort: Number(c["sort"] ?? 0),
            image_key: c["image_key"] ? clip(c["image_key"], 64) : null,
            image_url: c["image_url"] ? clip(c["image_url"], 1000) : null,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }
      await commitOps(catOps);

      const clientIds = new Set<string>();
      const clientOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      for (const cl of parsed.tables["clients"] ?? []) {
        const id = safeIdOrNull(cl["id"]) ?? newId();
        clientIds.add(id);
        clientOps.push((b) =>
          b.set(doc(db, "clients", id), {
            id,
            bizId: BIZ_ID,
            name: clip(cl["name"] || "Cliente", 160),
            rif: clip(cl["rif"] ?? "", 40),
            phone: clip(cl["phone"] ?? "", 40),
            address: clip(cl["address"] ?? "", 500),
            kind: cl["kind"] === "mayor" ? "mayor" : "detal",
            credit_limit: Math.max(0, Number(cl["credit_limit"] ?? 0)),
            credit_days: Math.max(0, Number(cl["credit_days"] ?? 0)),
            active: cl["active"] === undefined ? true : Boolean(cl["active"]),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }
      await commitOps(clientOps);

      const supIds = new Set<string>();
      const supOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      for (const s of parsed.tables["suppliers"] ?? []) {
        const id = safeIdOrNull(s["id"]) ?? newId();
        supIds.add(id);
        supOps.push((b) =>
          b.set(doc(db, "suppliers", id), {
            id,
            bizId: BIZ_ID,
            name: clip(s["name"] || "Proveedor", 160),
            rif: clip(s["rif"] ?? "", 40),
            phone: clip(s["phone"] ?? "", 40),
            address: clip(s["address"] ?? "", 500),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }
      await commitOps(supOps);

      const costFromBackup = new Map<string, number>();
      for (const c of parsed.tables["product_costs"] ?? []) {
        const cid = safeIdOrNull(c["id"]);
        if (cid) costFromBackup.set(cid, Math.max(0, Number(c["cost"] ?? 0)));
      }

      const prodIds = new Set<string>();
      const prodOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      const costOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      for (const p of parsed.tables["products"] ?? []) {
        const id = safeIdOrNull(p["id"]) ?? newId();
        prodIds.add(id);
        const catId = safeIdOrNull(p["category_id"]);
        const restoredCost = costFromBackup.has(id)
          ? (costFromBackup.get(id) ?? 0)
          : Math.max(0, Number(p["cost"] ?? 0));
        prodOps.push((b) =>
          b.set(doc(db, "products", id), {
            id,
            bizId: BIZ_ID,
            code: clip(p["code"] || id.slice(0, 8), 64),
            name: clip(p["name"] || "Producto", 200),
            category_id: catId && catIds.has(catId) ? catId : null,
            unit: clip(p["unit"] || "und", 24),
            cost: 0,
            price_detal: Math.max(0, Number(p["price_detal"] ?? 0)),
            price_mayor: Math.max(0, Number(p["price_mayor"] ?? 0)),
            stock: Number(p["stock"] ?? 0),
            min_stock: Math.max(0, Number(p["min_stock"] ?? 0)),
            active: p["active"] === undefined ? true : Boolean(p["active"]),
            presentations: Array.isArray(p["presentations"]) ? p["presentations"].slice(0, 30) : [],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
        costOps.push((b) =>
          b.set(doc(db, "product_costs", id), {
            id,
            bizId: BIZ_ID,
            cost: restoredCost,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }
      await commitOps(prodOps);
      await commitOps(costOps);

      const docIds = new Set<string>();
      const docOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      for (const d of parsed.tables["sales_docs"] ?? []) {
        const id = safeIdOrNull(d["id"]) ?? newId();
        const items = Array.isArray(d["items"]) ? d["items"] : [];
        if (items.length === 0) continue;
        docIds.add(id);
        const cId = safeIdOrNull(d["client_id"]);
        docOps.push((b) =>
          b.set(doc(db, "sales_docs", id), {
            id,
            bizId: BIZ_ID,
            kind: ["cotizacion", "pedido", "factura"].includes(String(d["kind"]))
              ? String(d["kind"])
              : "factura",
            number: clip(d["number"] || "DOC-000001", 32),
            status: clip(d["status"] || "pagada", 24),
            client_id: cId && clientIds.has(cId) ? cId : null,
            client_name: clip(d["client_name"] || "Cliente de contado", 160),
            price_kind: d["price_kind"] === "mayor" ? "mayor" : "detal",
            payment_type: d["payment_type"] === "credito" ? "credito" : "contado",
            items: items.slice(0, 250),
            total_usd: Math.max(0, Number(d["total_usd"] ?? 0)),
            paid_usd: Math.max(0, Number(d["paid_usd"] ?? 0)),
            rate: Math.max(0, Number(d["rate"] ?? 0)),
            note: clip(d["note"] ?? "", 8000),
            source_id: null,
            due_date: d["due_date"] ? clip(d["due_date"], 32) : null,
            created_by: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }
      await commitOps(docOps);

      const payOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      for (const py of parsed.tables["payments"] ?? []) {
        const docId = safeIdOrNull(py["doc_id"]);
        if (!docId || !docIds.has(docId) || !(Number(py["amount_usd"] ?? 0) > 0)) continue;
        const id = safeIdOrNull(py["id"]) ?? newId();
        const cId = safeIdOrNull(py["client_id"]);
        payOps.push((b) =>
          b.set(doc(db, "payments", id), {
            id,
            bizId: BIZ_ID,
            doc_id: docId,
            client_id: cId && clientIds.has(cId) ? cId : null,
            method: clip(py["method"] || "efectivo_usd", 48),
            amount_usd: Number(py["amount_usd"]),
            amount_bs: Math.max(0, Number(py["amount_bs"] ?? 0)),
            rate: Math.max(0, Number(py["rate"] ?? 0)),
            reference: clip(py["reference"] ?? "", 120),
            created_by: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }
      await commitOps(payOps);

      const purOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      for (const pu of parsed.tables["purchases"] ?? []) {
        const items = Array.isArray(pu["items"]) ? pu["items"] : [];
        if (items.length === 0) continue;
        const id = safeIdOrNull(pu["id"]) ?? newId();
        const sId = safeIdOrNull(pu["supplier_id"]);
        purOps.push((b) =>
          b.set(doc(db, "purchases", id), {
            id,
            bizId: BIZ_ID,
            number: clip(pu["number"] || "COM-000001", 32),
            supplier_id: sId && supIds.has(sId) ? sId : null,
            supplier_name: clip(pu["supplier_name"] || "Proveedor", 160),
            invoice_no: clip(pu["invoice_no"] ?? "", 64),
            control_no: clip(pu["control_no"] ?? "", 64),
            invoice_date: clip(pu["invoice_date"] ?? localDay(), 32),
            items: items.slice(0, 250),
            total_usd: Math.max(0, Number(pu["total_usd"] ?? 0)),
            paid_usd: Math.max(0, Number(pu["paid_usd"] ?? 0)),
            payment_type: ["contado", "credito", "abono"].includes(String(pu["payment_type"]))
              ? String(pu["payment_type"])
              : "contado",
            status: pu["status"] === "anulada" ? "anulada" : "registrada",
            rate: Math.max(0, Number(pu["rate"] ?? 0)),
            note: clip(pu["note"] ?? "", 8000),
            created_by: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }
      await commitOps(purOps);

      const movOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      for (const m of parsed.tables["stock_movements"] ?? []) {
        const pid = safeIdOrNull(m["product_id"]);
        const qty = Number(m["qty"] ?? 0);
        if (!pid || !prodIds.has(pid) || qty === 0) continue;
        const id = safeIdOrNull(m["id"]) ?? newId();
        movOps.push((b) =>
          b.set(doc(db, "stock_movements", id), {
            id,
            bizId: BIZ_ID,
            product_id: pid,
            qty,
            kind: ["venta", "compra", "ajuste", "merma", "anulacion"].includes(String(m["kind"]))
              ? String(m["kind"])
              : "ajuste",
            reason: clip(m["reason"] ?? "", 300),
            ref: clip(m["ref"] ?? "", 64),
            created_by: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }
      await commitOps(movOps);

      const closeOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      for (const cc of parsed.tables["cash_closings"] ?? []) {
        const day = clip(cc["day"] || "", 20);
        if (!day || !/^[a-zA-Z0-9_-]+$/.test(day)) continue;
        closeOps.push((b) =>
          b.set(doc(db, "cash_closings", day), {
            id: day,
            bizId: BIZ_ID,
            day,
            opening_usd: Math.max(0, Number(cc["opening_usd"] ?? 0)),
            opening_bs: Math.max(0, Number(cc["opening_bs"] ?? 0)),
            counted_usd: Math.max(0, Number(cc["counted_usd"] ?? 0)),
            counted_bs: Math.max(0, Number(cc["counted_bs"] ?? 0)),
            pos_batch: clip(cc["pos_batch"] ?? "", 64),
            pos_amount_bs: Math.max(0, Number(cc["pos_amount_bs"] ?? 0)),
            note: clip(cc["note"] ?? "", 16000),
            closed_by: uid,
            closed_at: clip(cc["closed_at"] ?? new Date().toISOString(), 64),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }
      await commitOps(closeOps);

      const empRawList = Array.isArray(parsed.tables["employees"])
        ? parsed.tables["employees"]
        : Array.isArray(parsed.employees)
          ? parsed.employees
          : [];
      const empOps: ((batch: ReturnType<typeof writeBatch>) => void)[] = [];
      for (const e of empRawList) {
        const id = safeIdOrNull(e["id"]) ?? newId();
        const freq = String(e["pay_frequency"] ?? "quincenal");
        empOps.push((b) =>
          b.set(doc(db, "employees", id), {
            id,
            bizId: BIZ_ID,
            user_id: safeIdOrNull(e["user_id"]),
            name: clip(e["name"] || "Empleado", 160),
            cedula: clip(e["cedula"] ?? "", 40),
            role_title: clip(e["role_title"] || "Vendedor", 80),
            phone: clip(e["phone"] ?? "", 40),
            email: clip(e["email"] ?? "", 254),
            address: clip(e["address"] ?? "", 300),
            photo: String(e["photo"] ?? "").slice(0, 120000),
            hire_date: clip(e["hire_date"] ?? "", 32),
            active: e["active"] === undefined ? true : Boolean(e["active"]),
            salary_usd: Math.max(0, round2(Number(e["salary_usd"] ?? 0))),
            pay_frequency: freq === "semanal" || freq === "mensual" ? freq : "quincenal",
            rest_days: normalizeWeekdayList(e["rest_days"]).slice(0, 7),
            loans: (Array.isArray(e["loans"]) ? e["loans"] : []).slice(0, 120),
            credits: (Array.isArray(e["credits"]) ? e["credits"] : []).slice(0, 120),
            absences: (Array.isArray(e["absences"]) ? e["absences"] : []).slice(0, 200),
            notes: clip(e["notes"] ?? "", 4000),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }
      await commitOps(empOps);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, "restoreBackup");
    }
  },
};
