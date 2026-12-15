import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { hasSupabaseConfig, supabase } from "@/lib/supabase";
import { hasFirebaseConfig } from "@/lib/firebase";
import {
  fetchCategoriesFirebase,
  fetchClientsFirebase,
  fetchClosingsFirebase,
  fetchEmployeesFirebase,
  fetchInvitesFirebase,
  fetchMeFirebase,
  fetchMovementsFirebase,
  fetchPaymentsFirebase,
  fetchProductsFirebase,
  fetchProfilesFirebase,
  fetchPurchasesFirebase,
  fetchRolesFirebase,
  fetchSalesDocsFirebase,
  fetchSettingsFirebase,
  fetchSuppliersFirebase,
  firebaseApi,
  type MemberInvite,
} from "@/lib/firebase-db";
import {
  deleteLocalUser,
  exportLocalBackup,
  importLocalBackup,
  listLocalEmployees,
  removeLocalEmployee,
  setLocalUserPassword,
  upsertLocalEmployee,
} from "@/lib/local-supabase";
import type { EmployeeRecord } from "./employees";
import type { Tables } from "@/integrations/supabase/types";
import {
  componentDemandMap,
  linesTotal,
  reservedByProduct,
  round3,
  type DocItem,
  type Presentation,
} from "./pricing";
import {
  packClosingNote,
  packDocNote,
  packPurchaseNote,
  packSettingsProfiles,
  unpackClosingNote,
  unpackDocNote,
  unpackProductPresentations,
  unpackPurchaseNote,
  unpackSettingsProfiles,
  type CashExpense,
  type ProductMeta,
  type PurchasePaymentEntry,
  type StoredProfileMeta,
} from "./meta";
import { localDay, round2 } from "./format";
import {
  effectiveBaseRole,
  getAvailableProfiles,
  resolveProfileDefinition,
  type ProfileDefinition,
} from "./roles";

// ---------- Domain types (DB rows with typed JSON columns) ----------
export type Settings = Tables<"settings"> & {
  userProfiles: Record<string, string>;
  customProfiles: StoredProfileMeta[];
  disabledProfiles: string[];
};
export type Category = Tables<"categories">;
export type Product = Omit<Tables<"products">, "presentations"> & {
  presentations: Presentation[];
  meta?: ProductMeta;
};
export type Client = Tables<"clients">;
export type Supplier = Tables<"suppliers">;
export type SalesDoc = Omit<Tables<"sales_docs">, "items"> & { items: DocItem[] };
export type Payment = Tables<"payments">;
export interface PurchaseItem {
  product_id: string;
  code: string;
  name: string;
  /** Presentation bought (e.g. "Caja") or "Unidad". */
  presentation: string;
  units_per_pack: number;
  packs: number;
  cost_per_pack: number;
  expiry: string | null;
}
export type Purchase = Omit<Tables<"purchases">, "items"> & { items: PurchaseItem[] };
export type StockMovement = Tables<"stock_movements">;
export type CashClosing = Tables<"cash_closings">;
export type Profile = Tables<"profiles">;
export type UserRole = Tables<"user_roles">;
export type { MemberInvite };
export type {
  EmployeeRecord,
  EmployeeLoan,
  EmployeeCredit,
  EmployeeAbsence,
  WeekdayCode,
  PayFrequency,
} from "./employees";

function must<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

// ---------- Queries (all keys start with "db" so one invalidate refreshes everything) ----------
export const settingsQuery = queryOptions({
  queryKey: ["db", "settings"],
  queryFn: async () => {
    if (hasFirebaseConfig()) return fetchSettingsFirebase();
    const row = must(
      await supabase.from("settings").select("*").eq("id", 1).single(),
    ) as Tables<"settings">;
    const { note, userProfiles, customProfiles, disabledProfiles } = unpackSettingsProfiles(
      row.price_list_note,
    );
    return {
      ...row,
      price_list_note: note,
      userProfiles,
      customProfiles,
      disabledProfiles,
    } as Settings;
  },
});

export const categoriesQuery = queryOptions({
  queryKey: ["db", "categories"],
  queryFn: async () => {
    if (hasFirebaseConfig()) return fetchCategoriesFirebase();
    return must(
      await supabase.from("categories").select("*").order("sort").order("name"),
    ) as Category[];
  },
});

export const productsQuery = queryOptions({
  queryKey: ["db", "products"],
  queryFn: async () => {
    if (hasFirebaseConfig()) return fetchProductsFirebase();
    const rows = must(await supabase.from("products").select("*").order("name"));
    return rows.map((r) => {
      const { presentations, meta } = unpackProductPresentations(r.presentations);
      return { ...r, presentations, meta } as Product;
    });
  },
});

export const clientsQuery = queryOptions({
  queryKey: ["db", "clients"],
  queryFn: async () => {
    if (hasFirebaseConfig()) return fetchClientsFirebase();
    return must(await supabase.from("clients").select("*").order("name")) as Client[];
  },
});

export const suppliersQuery = queryOptions({
  queryKey: ["db", "suppliers"],
  queryFn: async () => {
    if (hasFirebaseConfig()) return fetchSuppliersFirebase();
    return must(await supabase.from("suppliers").select("*").order("name")) as Supplier[];
  },
});

export const salesDocsQuery = queryOptions({
  queryKey: ["db", "sales_docs"],
  queryFn: async () => {
    if (hasFirebaseConfig()) return fetchSalesDocsFirebase();
    return must(
      await supabase
        .from("sales_docs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(1000),
    ) as unknown as SalesDoc[];
  },
});

export const paymentsQuery = queryOptions({
  queryKey: ["db", "payments"],
  queryFn: async () => {
    if (hasFirebaseConfig()) return fetchPaymentsFirebase();
    return must(
      await supabase
        .from("payments")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(1000),
    ) as Payment[];
  },
});

export const purchasesQuery = queryOptions({
  queryKey: ["db", "purchases"],
  queryFn: async () => {
    if (hasFirebaseConfig()) return fetchPurchasesFirebase();
    return must(
      await supabase
        .from("purchases")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(1000),
    ) as unknown as Purchase[];
  },
});

export const movementsQuery = queryOptions({
  queryKey: ["db", "stock_movements"],
  queryFn: async () => {
    if (hasFirebaseConfig()) return fetchMovementsFirebase();
    return must(
      await supabase
        .from("stock_movements")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(500),
    ) as StockMovement[];
  },
});

export const closingsQuery = queryOptions({
  queryKey: ["db", "cash_closings"],
  queryFn: async () => {
    if (hasFirebaseConfig()) return fetchClosingsFirebase();
    return must(
      await supabase
        .from("cash_closings")
        .select("*")
        .order("day", { ascending: false })
        .limit(200),
    ) as CashClosing[];
  },
});

export const profilesQuery = queryOptions({
  queryKey: ["db", "profiles"],
  queryFn: async () => {
    if (hasFirebaseConfig()) return fetchProfilesFirebase();
    return must(await supabase.from("profiles").select("*").order("created_at")) as Profile[];
  },
});

export const rolesQuery = queryOptions({
  queryKey: ["db", "user_roles"],
  queryFn: async () => {
    if (hasFirebaseConfig()) return fetchRolesFirebase();
    return must(await supabase.from("user_roles").select("*")) as UserRole[];
  },
});

export const invitesQuery = queryOptions({
  queryKey: ["db", "invites"],
  queryFn: async () => {
    if (hasFirebaseConfig()) return fetchInvitesFirebase();
    return [] as MemberInvite[];
  },
});

export const employeesQuery = queryOptions({
  queryKey: ["db", "employees"],
  queryFn: async () => {
    if (hasFirebaseConfig()) return fetchEmployeesFirebase();
    return listLocalEmployees();
  },
});

/** The signed-in user's own profile + roles (works even before approval). */
export const meQuery = queryOptions({
  queryKey: ["db", "me"],
  queryFn: async () => {
    if (hasFirebaseConfig()) return fetchMeFirebase();
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) return null;
    const profile = must(
      await supabase.from("profiles").select("*").eq("id", u.user.id).maybeSingle(),
    ) as Profile | null;
    const roles = must(
      await supabase.from("user_roles").select("role").eq("user_id", u.user.id),
    ) as { role: string }[];
    const isAdmin = roles.some((r) => r.role === "admin");
    let parsedSettings = unpackSettingsProfiles("");
    if (profile?.active) {
      const { data: sRow } = await supabase
        .from("settings")
        .select("price_list_note")
        .eq("id", 1)
        .maybeSingle();
      parsedSettings = unpackSettingsProfiles(sRow?.price_list_note);
    }
    const profileDef: ProfileDefinition = resolveProfileDefinition(
      u.user.id,
      isAdmin,
      parsedSettings,
    );
    const roleKind = effectiveBaseRole(profileDef);
    return {
      id: u.user.id,
      email: u.user.email ?? "",
      profile,
      isAdmin,
      roleKind,
      profileId: profileDef.id,
      profileDef,
    };
  },
});

// ---------- Mutations ----------
/** Wraps an async action, refreshes all data afterwards. Errors surface as Error with a friendly message. */
export function useDbMutation<TVars, TResult = unknown>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => qc.invalidateQueries({ queryKey: ["db"] }),
  });
}

function rpcError(e: { message: string } | null) {
  if (e) throw new Error(friendly(e.message));
}

export function friendly(msg: string): string {
  let clean = msg;
  if (clean.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(clean) as { error?: string };
      if (parsed.error) clean = parsed.error;
    } catch {
      // Keep original string
    }
  }
  if (/row-level security|permission denied|insufficient permissions/i.test(clean)) {
    return "No tienes permiso para hacer esto.";
  }
  if (/quota exceeded/i.test(clean)) {
    return "Se alcanzó el límite diario gratuito de sincronización. Se reinicia mañana automáticamente.";
  }
  if (/duplicate key.*code/i.test(clean)) return "Ya existe un producto con ese código.";
  return clean;
}

export interface PaymentInput {
  method: string;
  amount_usd: number;
  amount_bs: number;
  reference?: string;
}

export const api = {
  async createSaleDoc(v: {
    kind: "cotizacion" | "pedido" | "factura";
    clientId: string | null;
    items: DocItem[];
    paymentType: "contado" | "credito";
    note?: string;
    payments?: PaymentInput[];
    rate: number;
  }): Promise<string> {
    if (hasFirebaseConfig()) return firebaseApi.createSaleDoc(v);
    const { data, error } = await supabase.rpc("create_sale_doc", {
      p_kind: v.kind,
      p_client_id: v.clientId as string,
      p_items: v.items as never,
      p_payment_type: v.paymentType,
      p_note: v.note ?? "",
      p_payments: (v.payments ?? []) as never,
      p_rate: v.rate,
    });
    rpcError(error);
    return data as string;
  },
  async convertDoc(v: {
    docId: string;
    toKind: "pedido" | "factura";
    paymentType: "contado" | "credito";
    payments?: PaymentInput[];
    rate: number;
  }): Promise<string> {
    if (hasFirebaseConfig()) return firebaseApi.convertDoc(v);
    const { data, error } = await supabase.rpc("convert_doc", {
      p_doc_id: v.docId,
      p_to_kind: v.toKind,
      p_payment_type: v.paymentType,
      p_payments: (v.payments ?? []) as never,
      p_rate: v.rate,
    });
    rpcError(error);
    return data as string;
  },
  async cancelDoc(docId: string) {
    if (hasFirebaseConfig()) return firebaseApi.cancelDoc(docId);
    const { error } = await supabase.rpc("cancel_doc", { p_doc_id: docId });
    rpcError(error);
  },
  async addPayment(v: {
    docId: string;
    method: string;
    amountUsd: number;
    amountBs: number;
    rate: number;
    reference?: string;
  }) {
    if (hasFirebaseConfig()) return firebaseApi.addPayment(v);
    const { error } = await supabase.rpc("add_payment", {
      p_doc_id: v.docId,
      p_method: v.method,
      p_amount_usd: v.amountUsd,
      p_amount_bs: v.amountBs,
      p_rate: v.rate,
      p_reference: v.reference ?? "",
    });
    rpcError(error);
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
    if (hasFirebaseConfig()) return firebaseApi.registerPurchase(v);
    const { data, error } = await supabase.rpc("register_purchase", {
      p_supplier_id: v.supplierId,
      p_invoice_no: v.invoiceNo,
      p_control_no: v.controlNo,
      p_invoice_date: v.invoiceDate,
      p_items: v.items as never,
      p_payment_type: v.paymentType,
      p_paid_usd: v.paidUsd,
      p_note: v.note,
      p_rate: v.rate,
    });
    rpcError(error);
    return data as string;
  },
  async voidPurchase(id: string) {
    if (hasFirebaseConfig()) return firebaseApi.voidPurchase(id);
    const { error } = await supabase.rpc("void_purchase", { p_id: id });
    rpcError(error);
  },
  async adjustStock(v: {
    productId: string;
    qty: number;
    kind: "ajuste" | "merma";
    reason: string;
  }) {
    if (hasFirebaseConfig()) return firebaseApi.adjustStock(v);
    const { error } = await supabase.rpc("adjust_stock", {
      p_product_id: v.productId,
      p_qty: v.qty,
      p_kind: v.kind,
      p_reason: v.reason,
    });
    rpcError(error);
  },
  async upsert<T extends "products" | "clients" | "suppliers" | "categories">(
    table: T,
    row: Record<string, unknown>,
  ) {
    if (hasFirebaseConfig()) return firebaseApi.upsert(table, row);
    const { error } = row["id"]
      ? await supabase
          .from(table)
          .update(row as never)
          .eq("id" as never, row["id"] as never)
      : await supabase.from(table).insert(row as never);
    rpcError(error);
  },
  async upsertReturning<T extends "products" | "clients" | "suppliers" | "categories">(
    table: T,
    row: Record<string, unknown>,
  ): Promise<Tables<T>> {
    if (hasFirebaseConfig()) return firebaseApi.upsertReturning(table, row) as Promise<Tables<T>>;
    const res = row["id"]
      ? await supabase
          .from(table)
          .update(row as never)
          .eq("id" as never, row["id"] as never)
          .select("*")
          .single()
      : await supabase
          .from(table)
          .insert(row as never)
          .select("*")
          .single();
    rpcError(res.error);
    return res.data as Tables<T>;
  },
  async payPurchase(v: {
    id: string;
    paidUsd: number;
    paymentType: "contado" | "credito" | "abono";
    note?: string;
  }) {
    if (hasFirebaseConfig()) return firebaseApi.payPurchase(v);
    const patch: Record<string, unknown> = {
      paid_usd: v.paidUsd,
      payment_type: v.paymentType,
    };
    if (v.note !== undefined) patch["note"] = v.note;
    const { error } = await supabase
      .from("purchases")
      .update(patch as never)
      .eq("id", v.id);
    rpcError(error);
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
    const nextNote = packPurchaseNote(unpacked.note, {
      ...unpacked.meta,
      payments: [...(unpacked.meta.payments ?? []), entry],
    });
    const { error } = await supabase
      .from("purchases")
      .update({
        paid_usd: nextPaid,
        payment_type: settled ? "contado" : "abono",
        note: nextNote,
      })
      .eq("id", v.purchase.id);
    rpcError(error);

    if (v.deductFromCash) {
      const isBs = v.method === "bolivares";
      const rate = v.rate && v.rate > 0 ? v.rate : 1;
      const cashBs = v.amountBs && v.amountBs > 0 ? round2(v.amountBs) : round2(amt * rate);
      await api.recordCashExpense(localDay(), {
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
  async updateDocNote(docId: string, note: string) {
    if (hasFirebaseConfig()) return firebaseApi.updateDocNote(docId, note);
    const { error } = await supabase.from("sales_docs").update({ note }).eq("id", docId);
    rpcError(error);
  },
  async remove(table: "products" | "clients" | "suppliers" | "categories", id: string) {
    if (hasFirebaseConfig()) return firebaseApi.remove(table, id);
    const { error } = await supabase
      .from(table)
      .delete()
      .eq("id" as never, id as never);
    rpcError(error);
  },
  async updateSettings(
    patch: Partial<Tables<"settings">> & {
      userProfiles?: Record<string, string>;
      customProfiles?: StoredProfileMeta[];
      disabledProfiles?: string[];
    },
  ) {
    if (hasFirebaseConfig()) return firebaseApi.updateSettings(patch as Record<string, unknown>);
    const { userProfiles, customProfiles, disabledProfiles, price_list_note, ...rest } = patch;
    const dbPatch: Partial<Tables<"settings">> = { ...rest };
    if (
      price_list_note !== undefined ||
      userProfiles !== undefined ||
      customProfiles !== undefined ||
      disabledProfiles !== undefined
    ) {
      const { data: cur, error: readErr } = await supabase
        .from("settings")
        .select("price_list_note")
        .eq("id", 1)
        .single();
      rpcError(readErr);
      const unpacked = unpackSettingsProfiles(cur?.price_list_note);
      const nextNote = price_list_note !== undefined ? price_list_note : unpacked.note;
      const nextProfiles = userProfiles !== undefined ? userProfiles : unpacked.userProfiles;
      const nextCustom = customProfiles !== undefined ? customProfiles : unpacked.customProfiles;
      const nextDisabled =
        disabledProfiles !== undefined ? disabledProfiles : unpacked.disabledProfiles;
      dbPatch.price_list_note = packSettingsProfiles(nextNote, {
        userProfiles: nextProfiles,
        customProfiles: nextCustom,
        disabledProfiles: nextDisabled,
      });
    }
    const { error } = await supabase.from("settings").update(dbPatch).eq("id", 1);
    rpcError(error);
  },
  async saveClosing(row: Omit<CashClosing, "id" | "closed_at" | "closed_by">) {
    if (hasFirebaseConfig()) return firebaseApi.saveClosing(row);
    const { error } = await supabase.from("cash_closings").upsert(row, { onConflict: "day" });
    rpcError(error);
  },
  async setMemberActive(userId: string, active: boolean) {
    if (hasFirebaseConfig()) return firebaseApi.setMemberActive(userId, active);
    const { error } = await supabase.from("profiles").update({ active }).eq("id", userId);
    rpcError(error);
  },
  async setAdmin(userId: string, admin: boolean) {
    if (hasFirebaseConfig()) return firebaseApi.setAdmin(userId, admin);
    if (admin) {
      const { data: existing, error: qErr } = await supabase
        .from("user_roles")
        .select("id")
        .eq("user_id", userId)
        .eq("role", "admin")
        .maybeSingle();
      rpcError(qErr);
      if (!existing) {
        const { error } = await supabase
          .from("user_roles")
          .insert({ user_id: userId, role: "admin" });
        rpcError(error);
      }
    } else {
      const { error } = await supabase
        .from("user_roles")
        .delete()
        .eq("user_id", userId)
        .eq("role", "admin");
      rpcError(error);
    }
  },
  async setUserProfile(userId: string, profileId: string) {
    if (hasFirebaseConfig()) return firebaseApi.setUserProfile(userId, profileId);
    await api.setAdmin(userId, profileId === "admin");
    const { data: cur, error: readErr } = await supabase
      .from("settings")
      .select("price_list_note")
      .eq("id", 1)
      .single();
    rpcError(readErr);
    const unpacked = unpackSettingsProfiles(cur?.price_list_note);
    const nextProfiles: Record<string, string> = { ...unpacked.userProfiles };
    if (profileId !== "admin" && profileId !== "empleado") {
      nextProfiles[userId] = profileId;
    } else {
      delete nextProfiles[userId];
    }
    const packed = packSettingsProfiles(unpacked.note, {
      userProfiles: nextProfiles,
      customProfiles: unpacked.customProfiles,
      disabledProfiles: unpacked.disabledProfiles,
    });
    const { error: upErr } = await supabase
      .from("settings")
      .update({ price_list_note: packed })
      .eq("id", 1);
    rpcError(upErr);
  },
  async saveAccessProfile(profile: StoredProfileMeta) {
    if (hasFirebaseConfig()) return firebaseApi.saveAccessProfile(profile);
    const { data: cur, error: readErr } = await supabase
      .from("settings")
      .select("price_list_note")
      .eq("id", 1)
      .single();
    rpcError(readErr);
    const unpacked = unpackSettingsProfiles(cur?.price_list_note);
    const nextCustom = unpacked.customProfiles.filter((c) => c.id !== profile.id);
    nextCustom.push(profile);
    const nextDisabled = unpacked.disabledProfiles.filter((d) => d !== profile.id);
    const packed = packSettingsProfiles(unpacked.note, {
      userProfiles: unpacked.userProfiles,
      customProfiles: nextCustom,
      disabledProfiles: nextDisabled,
    });
    const { error: upErr } = await supabase
      .from("settings")
      .update({ price_list_note: packed })
      .eq("id", 1);
    rpcError(upErr);
  },
  async deleteAccessProfile(profileId: string) {
    if (profileId === "admin")
      throw new Error("El perfil Directivo es protegido y no se puede eliminar.");
    if (hasFirebaseConfig()) return firebaseApi.deleteAccessProfile(profileId);
    const { data: cur, error: readErr } = await supabase
      .from("settings")
      .select("price_list_note")
      .eq("id", 1)
      .single();
    rpcError(readErr);
    const unpacked = unpackSettingsProfiles(cur?.price_list_note);
    const remaining = getAvailableProfiles({
      userProfiles: unpacked.userProfiles,
      customProfiles: unpacked.customProfiles.filter((c) => c.id !== profileId),
      disabledProfiles:
        profileId === "empleado" || profileId === "vendedor"
          ? [...new Set([...unpacked.disabledProfiles, profileId])]
          : unpacked.disabledProfiles,
    }).filter((p) => p.id !== "admin");
    if (remaining.length === 0) {
      throw new Error("Debe quedar al menos un perfil operativo disponible.");
    }
    const fallback = remaining[0]!;
    const nextUserProfiles = { ...unpacked.userProfiles };
    for (const [uid, assigned] of Object.entries(nextUserProfiles)) {
      if (assigned === profileId) {
        if (fallback.id === "empleado") delete nextUserProfiles[uid];
        else nextUserProfiles[uid] = fallback.id;
      }
    }
    const packed = packSettingsProfiles(unpacked.note, {
      userProfiles: nextUserProfiles,
      customProfiles: unpacked.customProfiles.filter((c) => c.id !== profileId),
      disabledProfiles:
        profileId === "empleado" || profileId === "vendedor"
          ? [...new Set([...unpacked.disabledProfiles, profileId])]
          : unpacked.disabledProfiles,
    });
    const { error: upErr } = await supabase
      .from("settings")
      .update({ price_list_note: packed })
      .eq("id", 1);
    rpcError(upErr);
  },
  async restoreBaseProfiles() {
    if (hasFirebaseConfig()) return firebaseApi.restoreBaseProfiles();
    const { data: cur, error: readErr } = await supabase
      .from("settings")
      .select("price_list_note")
      .eq("id", 1)
      .single();
    rpcError(readErr);
    const unpacked = unpackSettingsProfiles(cur?.price_list_note);
    const packed = packSettingsProfiles(unpacked.note, {
      userProfiles: unpacked.userProfiles,
      customProfiles: unpacked.customProfiles.filter(
        (c) => c.id !== "empleado" && c.id !== "vendedor",
      ),
      disabledProfiles: [],
    });
    const { error: upErr } = await supabase
      .from("settings")
      .update({ price_list_note: packed })
      .eq("id", 1);
    rpcError(upErr);
  },
  async deleteTeamMember(userId: string): Promise<{ selfDeleted: boolean }> {
    if (hasFirebaseConfig()) return firebaseApi.deleteTeamMember(userId);
    if (hasSupabaseConfig()) {
      throw new Error(
        "La eliminación de cuentas solo está disponible en modo Nube Firebase o almacenamiento local.",
      );
    }
    return deleteLocalUser(userId);
  },
  async updateMyName(userId: string, name: string) {
    if (hasFirebaseConfig()) return firebaseApi.updateMyName(userId, name);
    const { error } = await supabase
      .from("profiles")
      .update({ display_name: name })
      .eq("id", userId);
    rpcError(error);
  },
  async inviteTeamMember(v: { email: string; displayName: string; role: string }) {
    if (!hasFirebaseConfig()) {
      throw new Error("Solo disponible en modo Nube Firebase.");
    }
    return firebaseApi.inviteTeamMember(v);
  },
  async createTeamMember(v: {
    identifier: string;
    password: string;
    displayName: string;
    role: string;
  }) {
    if (!hasFirebaseConfig()) {
      throw new Error("Solo disponible en modo Nube Firebase.");
    }
    return firebaseApi.createTeamMember(v);
  },
  async revokeInvite(inviteId: string) {
    if (!hasFirebaseConfig()) return;
    return firebaseApi.revokeInvite(inviteId);
  },
  async resetTeamMemberPassword(v: {
    userId: string;
    email: string;
    currentPassword?: string;
    newPassword: string;
  }) {
    if (hasFirebaseConfig()) return firebaseApi.resetTeamMemberPassword(v);
    if (hasSupabaseConfig()) {
      throw new Error("En este modo cada usuario cambia su clave desde su sesión.");
    }
    await setLocalUserPassword(v.userId, v.newPassword);
  },
  async recordCashExpense(day: string, expense: CashExpense) {
    if (hasFirebaseConfig()) return firebaseApi.recordCashExpense(day, expense);
    const { data: existing, error: qErr } = await supabase
      .from("cash_closings")
      .select("*")
      .eq("day", day)
      .maybeSingle();
    rpcError(qErr);
    const parsed = unpackClosingNote(existing?.note);
    const nextNote = packClosingNote(parsed.note, {
      expenses: [...parsed.meta.expenses, expense],
      shifts: parsed.meta.shifts,
    });
    const row = {
      day,
      opening_usd: Number(existing?.opening_usd ?? 0),
      opening_bs: Number(existing?.opening_bs ?? 0),
      counted_usd: Number(existing?.counted_usd ?? 0),
      counted_bs: Number(existing?.counted_bs ?? 0),
      pos_batch: existing?.pos_batch ?? "",
      pos_amount_bs: Number(existing?.pos_amount_bs ?? 0),
      note: nextNote,
    };
    const { error } = await supabase.from("cash_closings").upsert(row, { onConflict: "day" });
    rpcError(error);
  },
  async removeCashExpense(day: string, expenseId: string) {
    if (hasFirebaseConfig()) return firebaseApi.removeCashExpense(day, expenseId);
    const { data: existing, error: qErr } = await supabase
      .from("cash_closings")
      .select("*")
      .eq("day", day)
      .maybeSingle();
    rpcError(qErr);
    if (!existing) return;
    const parsed = unpackClosingNote(existing.note);
    const nextNote = packClosingNote(parsed.note, {
      expenses: parsed.meta.expenses.filter((e) => e.id !== expenseId),
      shifts: parsed.meta.shifts,
    });
    const { error } = await supabase
      .from("cash_closings")
      .update({ note: nextNote })
      .eq("id", existing.id);
    rpcError(error);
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
  }) {
    if (hasFirebaseConfig()) return firebaseApi.updateOpenDoc(v);
    if (v.items.length === 0) throw new Error("Agrega al menos un producto.");
    if (v.kind === "pedido") {
      if (!v.clientId) throw new Error("Un pedido requiere un cliente.");
      const [{ data: prods, error: pErr }, { data: docs, error: dErr }] = await Promise.all([
        supabase.from("products").select("*"),
        supabase
          .from("sales_docs")
          .select("id, kind, status, client_id, items, total_usd, paid_usd"),
      ]);
      rpcError(pErr);
      rpcError(dErr);
      const parsedProds: Product[] = (prods ?? []).map((r) => {
        const { presentations, meta } = unpackProductPresentations(r.presentations);
        return { ...r, presentations, meta } as Product;
      });
      const otherDocs = (docs ?? []).filter((d) => d.id !== v.docId) as unknown as SalesDoc[];
      const reserved = reservedByProduct(otherDocs, parsedProds);
      const demand = componentDemandMap(v.items, parsedProds);
      for (const [prodId, neededQty] of demand.entries()) {
        const prod = parsedProds.find((p) => p.id === prodId);
        const avail = prod ? round3(Number(prod.stock) - (reserved.get(prod.id) ?? 0)) : 0;
        if (avail + 0.0005 < neededQty) {
          throw new Error(
            `No hay suficiente "${prod?.name ?? "producto"}" para apartar (disponible: ${avail}).`,
          );
        }
      }
    }
    const totalUsd = round2(linesTotal(v.items));
    const { error } = await supabase
      .from("sales_docs")
      .update({
        client_id: v.clientId,
        client_name: v.clientName,
        price_kind: v.priceKind,
        items: v.items as never,
        total_usd: totalUsd,
        note: v.note,
        rate: v.rate,
      })
      .eq("id", v.docId);
    rpcError(error);
  },
  async returnInvoiceItems(v: {
    doc: SalesDoc;
    returns: { index: number; returnCount: number }[];
    reason: string;
    refundCash: boolean;
    rate: number;
    userName?: string;
  }) {
    if (hasFirebaseConfig()) return firebaseApi.returnInvoiceItems(v);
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
      const { data: prodRow } = await supabase
        .from("products")
        .select("presentations")
        .eq("id", it.product_id)
        .maybeSingle();
      const combo = prodRow
        ? unpackProductPresentations(prodRow.presentations).meta.combo
        : undefined;
      if (combo && combo.length > 0) {
        for (const comp of combo) {
          await api.adjustStock({
            productId: comp.product_id,
            qty: round3(returnUnits * Number(comp.qty)),
            kind: "ajuste",
            reason: `Devolución ${v.doc.number} (${it.name}): ${v.reason.trim() || "Devolución parcial"}`,
          });
        }
      } else {
        await api.adjustStock({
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
      // If every single item was returned, void the invoice cleanly.
      await api.cancelDoc(v.doc.id);
      if (v.refundCash && Number(v.doc.paid_usd) > 0) {
        const refundAmt = round2(Number(v.doc.paid_usd));
        await api.recordCashExpense(localDay(), {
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
    const nextNote = packDocNote(unpacked.note, {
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
    });

    const { error } = await supabase
      .from("sales_docs")
      .update({
        items: nextItems as never,
        total_usd: nextTotal,
        paid_usd: nextPaid,
        status: nextStatus,
        note: nextNote,
      })
      .eq("id", v.doc.id);
    rpcError(error);

    if (v.refundCash && refundUsd > 0) {
      await api.recordCashExpense(localDay(), {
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
    if (hasFirebaseConfig()) return firebaseApi.exportBackup();
    if (!hasSupabaseConfig()) {
      return exportLocalBackup();
    }
    const [
      settings,
      categories,
      products,
      clients,
      suppliers,
      sales_docs,
      payments,
      purchases,
      stock_movements,
      cash_closings,
    ] = await Promise.all([
      supabase.from("settings").select("*"),
      supabase.from("categories").select("*"),
      supabase.from("products").select("*"),
      supabase.from("clients").select("*"),
      supabase.from("suppliers").select("*"),
      supabase.from("sales_docs").select("*"),
      supabase.from("payments").select("*"),
      supabase.from("purchases").select("*"),
      supabase.from("stock_movements").select("*"),
      supabase.from("cash_closings").select("*"),
    ]);
    return JSON.stringify(
      {
        version: 1,
        exported_at: new Date().toISOString(),
        tables: {
          settings: settings.data ?? [],
          categories: categories.data ?? [],
          products: products.data ?? [],
          clients: clients.data ?? [],
          suppliers: suppliers.data ?? [],
          sales_docs: sales_docs.data ?? [],
          payments: payments.data ?? [],
          purchases: purchases.data ?? [],
          stock_movements: stock_movements.data ?? [],
          cash_closings: cash_closings.data ?? [],
        },
      },
      null,
      2,
    );
  },
  async restoreBackup(rawJson: string) {
    if (hasFirebaseConfig()) return firebaseApi.restoreBackup(rawJson);
    if (hasSupabaseConfig()) {
      throw new Error(
        "La restauración desde archivo solo está disponible en modo almacenamiento local.",
      );
    }
    importLocalBackup(rawJson);
  },
  async upsertEmployee(
    emp: Omit<EmployeeRecord, "id" | "created_at"> & { id?: string },
  ): Promise<EmployeeRecord> {
    if (hasFirebaseConfig()) return firebaseApi.upsertEmployee(emp);
    return upsertLocalEmployee(emp);
  },
  async removeEmployee(id: string) {
    if (hasFirebaseConfig()) return firebaseApi.removeEmployee(id);
    removeLocalEmployee(id);
  },
};

export const DOC_KIND_LABEL: Record<string, string> = {
  cotizacion: "Cotización",
  pedido: "Pedido",
  factura: "Factura",
};

export const DOC_STATUS: Record<
  string,
  { label: string; tone: "success" | "warning" | "danger" | "info" | "muted" }
> = {
  abierta: { label: "Abierta", tone: "info" },
  convertida: { label: "Convertida", tone: "muted" },
  cancelada: { label: "Cancelada", tone: "danger" },
  por_facturar: { label: "Por facturar", tone: "warning" },
  facturado: { label: "Facturado", tone: "success" },
  cancelado: { label: "Cancelado", tone: "danger" },
  pagada: { label: "Pagada", tone: "success" },
  pendiente: { label: "Por cobrar", tone: "warning" },
  anulada: { label: "Anulada", tone: "danger" },
};
