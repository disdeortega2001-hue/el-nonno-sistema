import { beforeEach, describe, expect, it } from "vitest";
import {
  createLocalSupabaseClient,
  createLocalUser,
  DEFAULT_LOCAL_ACCOUNTS,
  deleteLocalUser,
  enterLocalAdmin,
  exportLocalBackup,
  hasLocalUsers,
  importLocalBackup,
  listLocalEmployees,
  listLocalLoginAccounts,
  setLocalUserPassword,
  upsertLocalEmployee,
} from "@/lib/local-supabase";
import { packProductPresentations, packSettingsProfiles, unpackSettingsNote } from "@/lib/meta";
import type { Json } from "@/integrations/supabase/types";
import { resolveUserProfile } from "@/lib/roles";

describe("Local Supabase fallback engine", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("seeds default Angela (admin), Sorangel (caja), Luis Angel (jefe), and Vendedor credentials", async () => {
    const sb = createLocalSupabaseClient();
    expect(DEFAULT_LOCAL_ACCOUNTS.length).toBe(4);

    // 1. Angela (Administrador) logs in
    const angelaRes = await sb.auth.signInWithPassword({
      email: DEFAULT_LOCAL_ACCOUNTS[0].email,
      password: DEFAULT_LOCAL_ACCOUNTS[0].password,
    });
    expect(angelaRes.error).toBeNull();
    const { data: angelaRoles } = await sb
      .from("user_roles")
      .select("role")
      .eq("user_id", angelaRes.data.user!.id);
    expect(angelaRoles?.some((r) => r.role === "admin")).toBe(true);

    // 2. Sorangel (Caja / Empleado) logs in
    const sorangelRes = await sb.auth.signInWithPassword({
      email: DEFAULT_LOCAL_ACCOUNTS[1].email,
      password: DEFAULT_LOCAL_ACCOUNTS[1].password,
    });
    expect(sorangelRes.error).toBeNull();
    const { data: sorangelRoles } = await sb
      .from("user_roles")
      .select("role")
      .eq("user_id", sorangelRes.data.user!.id);
    expect(sorangelRoles?.some((r) => r.role === "admin")).toBe(false);

    // 3. Luis Angel (Jefe / Administrador) logs in
    const luisAngelRes = await sb.auth.signInWithPassword({
      email: DEFAULT_LOCAL_ACCOUNTS[2].email,
      password: DEFAULT_LOCAL_ACCOUNTS[2].password,
    });
    expect(luisAngelRes.error).toBeNull();
    const { data: luisAngelRoles } = await sb
      .from("user_roles")
      .select("role")
      .eq("user_id", luisAngelRes.data.user!.id);
    expect(luisAngelRoles?.some((r) => r.role === "admin")).toBe(true);

    // 4. Pre-seeded Vendedor logs in and resolves to vendedor profile
    const vendRes = await sb.auth.signInWithPassword({
      email: DEFAULT_LOCAL_ACCOUNTS[3].email,
      password: DEFAULT_LOCAL_ACCOUNTS[3].password,
    });
    expect(vendRes.error).toBeNull();
    const { data: sRow } = await sb.from("settings").select("price_list_note").eq("id", 1).single();
    const { userProfiles } = unpackSettingsNote(sRow?.price_list_note);
    expect(resolveUserProfile(vendRes.data.user!.id, false, userProfiles)).toBe("vendedor");

    // 3. New signUp stays pending until admin activates it
    const extra = await sb.auth.signUp({
      email: "nuevo@nonno.test",
      password: "secret123",
      options: { data: { full_name: "Nuevo" } },
    });
    expect(extra.error).toBeNull();
    const { data: pNew } = await sb
      .from("profiles")
      .select("*")
      .eq("id", extra.data.user!.id)
      .single();
    expect(pNew?.active).toBe(false);

    // 4. Admin activates new user and creates a custom seller account
    await sb.auth.signInWithPassword({
      email: DEFAULT_LOCAL_ACCOUNTS[0].email,
      password: DEFAULT_LOCAL_ACCOUNTS[0].password,
    });
    const { error: actErr } = await sb
      .from("profiles")
      .update({ active: true })
      .eq("id", extra.data.user!.id);
    expect(actErr).toBeNull();

    const created = await createLocalUser({
      email: "luis@elnonno.com",
      password: "clave123",
      fullName: "Luis Vendedor",
      profile: "vendedor",
    });
    const { data: updatedSettings } = await sb
      .from("settings")
      .select("price_list_note")
      .eq("id", 1)
      .single();
    expect(unpackSettingsNote(updatedSettings?.price_list_note).userProfiles[created.id]).toBe(
      "vendedor",
    );

    const luisLogin = await sb.auth.signInWithPassword({
      email: "luis@elnonno.com",
      password: "clave123",
    });
    expect(luisLogin.error).toBeNull();
  });

  it("clears orphaned stale sessions when local users store is missing", async () => {
    const sb = createLocalSupabaseClient();
    const created = await sb.auth.signUp({
      email: "temp@nonno.test",
      password: "secret123",
      options: { data: { full_name: "Temp" } },
    });
    expect(created.data.user).toBeTruthy();

    // Simulate db cleared while an orphaned session key remained
    window.localStorage.removeItem("el_nonno_local_db_v1");

    const { data: userRes } = await sb.auth.getUser();
    expect(userRes.user).toBeNull();
    const { data: sessRes } = await sb.auth.getSession();
    expect(sessRes.session).toBeNull();
    expect(hasLocalUsers()).toBe(true);
  });

  it("enters directly as active admin using enterLocalAdmin", async () => {
    const sb = createLocalSupabaseClient();
    const sess = await enterLocalAdmin();
    expect(sess.user.email).toBe(DEFAULT_LOCAL_ACCOUNTS[0].email);
    const { data: prof } = await sb.from("profiles").select("*").eq("id", sess.user.id).single();
    expect(prof?.active).toBe(true);
  });

  it("executes sale creation, stock deduction, payment insertion, and voiding cleanly", async () => {
    const sb = createLocalSupabaseClient();
    await sb.auth.signInWithPassword({
      email: DEFAULT_LOCAL_ACCOUNTS[0].email,
      password: DEFAULT_LOCAL_ACCOUNTS[0].password,
    });

    const { data: products } = await sb.from("products").select("*").order("name");
    expect((products?.length ?? 0) > 0).toBe(true);
    const prod = products![0]!;
    const initialStock = Number(prod.stock);

    const { data: docId, error: rpcErr } = await sb.rpc("create_sale_doc", {
      p_kind: "factura",
      p_client_id: null as unknown as string,
      p_items: [
        {
          product_id: prod.id,
          code: prod.code,
          name: prod.name,
          unit: prod.unit,
          presentation: null,
          pres_qty: 1,
          count: 2,
          qty: 2,
          price: Number(prod.price_detal),
          line_total: Number(prod.price_detal) * 2,
        },
      ],
      p_payment_type: "contado",
      p_note: "",
      p_payments: [
        {
          method: "efectivo_usd",
          amount_usd: Number(prod.price_detal) * 2,
          amount_bs: 0,
          reference: "",
        },
      ],
      p_rate: 900,
    });
    expect(rpcErr).toBeNull();
    expect(typeof docId).toBe("string");

    const { data: afterSale } = await sb.from("products").select("*").eq("id", prod.id).single();
    expect(Number(afterSale?.stock)).toBe(initialStock - 2);

    const { error: cancelErr } = await sb.rpc("cancel_doc", { p_doc_id: docId as string });
    expect(cancelErr).toBeNull();

    const { data: afterCancel } = await sb.from("products").select("*").eq("id", prod.id).single();
    expect(Number(afterCancel?.stock)).toBe(initialStock);
  });

  it("exports and restores a local JSON backup preserving modified data", async () => {
    const sb = createLocalSupabaseClient();
    await sb.auth.signInWithPassword({
      email: DEFAULT_LOCAL_ACCOUNTS[0].email,
      password: DEFAULT_LOCAL_ACCOUNTS[0].password,
    });
    await sb.from("clients").insert({ name: "Cliente Respaldo" });
    const raw = exportLocalBackup();

    window.localStorage.clear();
    const sbFresh = createLocalSupabaseClient();
    const { data: before } = await sbFresh.from("clients").select("*");
    expect(before?.some((c) => c.name === "Cliente Respaldo")).toBe(false);

    importLocalBackup(raw);
    const { data: after } = await sbFresh.from("clients").select("*");
    expect(after?.some((c) => c.name === "Cliente Respaldo")).toBe(true);
  });

  it("allows users to change their own password and admins to reset any team member password", async () => {
    const sb = createLocalSupabaseClient();

    // Sorangel logs in and updates her own password
    const sorangel = DEFAULT_LOCAL_ACCOUNTS[1];
    await sb.auth.signInWithPassword({ email: sorangel.email, password: sorangel.password });

    const tooShort = await sb.auth.updateUser({ password: "123" });
    expect(tooShort.error).toBeTruthy();

    const updated = await sb.auth.updateUser({ password: "nuevaClave2026" });
    expect(updated.error).toBeNull();

    // Old password fails, new password succeeds
    const oldTry = await sb.auth.signInWithPassword({
      email: sorangel.email,
      password: sorangel.password,
    });
    expect(oldTry.error).toBeTruthy();
    const newTry = await sb.auth.signInWithPassword({
      email: sorangel.email,
      password: "nuevaClave2026",
    });
    expect(newTry.error).toBeNull();

    // Non-admin cannot reset another user's password
    await expect(
      setLocalUserPassword(DEFAULT_LOCAL_ACCOUNTS[0].id, "otraClave123"),
    ).rejects.toThrow();

    // Angela (admin) resets Sorangel's password
    await sb.auth.signInWithPassword({
      email: DEFAULT_LOCAL_ACCOUNTS[0].email,
      password: DEFAULT_LOCAL_ACCOUNTS[0].password,
    });
    await setLocalUserPassword(sorangel.id, "resetPorAdmin99");

    const afterAdminReset = await sb.auth.signInWithPassword({
      email: sorangel.email,
      password: "resetPorAdmin99",
    });
    expect(afterAdminReset.error).toBeNull();
  });

  it("lists active accounts and company info cleanly for the POS login selector without passwords", async () => {
    const info = listLocalLoginAccounts();
    expect(info.companyName).toBe("Inversiones El Nonno, C.A.");
    expect(info.accounts.map((a) => a.fullName)).toEqual([
      "Angela",
      "Sorangel",
      "Luis Angel",
      "Vendedor",
    ]);
    expect(info.accounts.map((a) => a.roleLabel)).toEqual([
      "Directivo",
      "Administrador",
      "Directivo",
      "Vendedor",
    ]);
    for (const acc of info.accounts) {
      expect("password" in acc).toBe(false);
    }
  });

  it("reserves, deducts, and restores component stock when selling and voiding a combo product", async () => {
    const sb = createLocalSupabaseClient();
    await sb.auth.signInWithPassword({
      email: DEFAULT_LOCAL_ACCOUNTS[0].email,
      password: DEFAULT_LOCAL_ACCOUNTS[0].password,
    });

    const { data: products } = await sb.from("products").select("*").order("name");
    const compA = products![0]!;
    const compB = products![1]!;
    const startA = Number(compA.stock);
    const startB = Number(compB.stock);

    const { data: comboRow, error: insErr } = await sb
      .from("products")
      .insert({
        code: "CMB-TEST-1",
        name: "Combo Desayuno Test",
        unit: "und",
        cost: 5,
        price_detal: 8,
        price_mayor: 7,
        stock: 0,
        min_stock: 0,
        presentations: packProductPresentations([], {
          combo: [
            { product_id: compA.id, code: compA.code, name: compA.name, unit: compA.unit, qty: 2 },
            { product_id: compB.id, code: compB.code, name: compB.name, unit: compB.unit, qty: 1 },
          ],
        }) as Json,
      })
      .select("*")
      .single();
    expect(insErr).toBeNull();

    // Creating a pedido validates component availability cleanly
    const comboItem = {
      product_id: comboRow!.id,
      code: comboRow!.code,
      name: comboRow!.name,
      unit: "und",
      presentation: null,
      pres_qty: 1,
      count: 2,
      qty: 2,
      price: 8,
      line_total: 16,
    };

    const { data: pedId, error: pedErr } = await sb.rpc("create_sale_doc", {
      p_kind: "pedido",
      p_client_id: null as unknown as string,
      p_items: [comboItem],
      p_payment_type: "contado",
      p_note: "",
      p_payments: [],
      p_rate: 900,
    });
    expect(pedErr).toBeNull();

    // Converting pedido to factura deducts 2*2=4 from compA and 2*1=2 from compB
    const { data: facId, error: facErr } = await sb.rpc("convert_doc", {
      p_doc_id: pedId as string,
      p_to_kind: "factura",
      p_payment_type: "contado",
      p_payments: [{ method: "divisas", amount_usd: 16, amount_bs: 0, reference: "" }],
      p_rate: 900,
    });
    expect(facErr).toBeNull();

    const { data: afterA } = await sb.from("products").select("stock").eq("id", compA.id).single();
    const { data: afterB } = await sb.from("products").select("stock").eq("id", compB.id).single();
    expect(Number(afterA?.stock)).toBe(startA - 4);
    expect(Number(afterB?.stock)).toBe(startB - 2);

    // Anular factura restores component stocks
    const { error: voidErr } = await sb.rpc("cancel_doc", { p_doc_id: facId as string });
    expect(voidErr).toBeNull();

    const { data: restoredA } = await sb
      .from("products")
      .select("stock")
      .eq("id", compA.id)
      .single();
    const { data: restoredB } = await sb
      .from("products")
      .select("stock")
      .eq("id", compB.id)
      .single();
    expect(Number(restoredA?.stock)).toBe(startA);
    expect(Number(restoredB?.stock)).toBe(startB);
  });

  it("allows admins to delete team users and own non-primary account, cleaning metadata and employee links", async () => {
    const sb = createLocalSupabaseClient();
    const adminSess = await enterLocalAdmin();

    // Configure custom profile first
    await sb
      .from("settings")
      .update({
        price_list_note: packSettingsProfiles("Nota tienda", {
          userProfiles: {},
          customProfiles: [
            {
              id: "cajero_tarde",
              label: "Cajero Tarde",
              description: "Mostrador y caja",
              routes: ["/mostrador", "/caja"],
              canModifyCatalog: false,
              canReserveOrders: false,
              canCollectDebt: true,
              canVoidOrCancelDocs: false,
              canViewCosts: false,
            },
          ],
          disabledProfiles: [],
        }),
      })
      .eq("id", 1);

    const created = await createLocalUser({
      email: "cajero@elnonno.com",
      password: "clave123",
      fullName: "Cajero Prueba",
      profile: "cajero_tarde",
    });

    upsertLocalEmployee({
      name: "Cajero Prueba",
      user_id: created.id,
      cedula: "V-12345678",
      role_title: "Cajero",
      phone: "",
      email: "cajero@elnonno.com",
      address: "",
      photo: "",
      hire_date: "2026-01-01",
      active: true,
      salary_usd: 150,
      pay_frequency: "quincenal",
      rest_days: [],
      loans: [],
      credits: [],
      absences: [],
      notes: "",
    });

    // Delete created user cleanly
    expect(deleteLocalUser(created.id)).toEqual({ selfDeleted: false });

    const { data: profAfter } = await sb
      .from("profiles")
      .select("*")
      .eq("id", created.id)
      .maybeSingle();
    expect(profAfter).toBeNull();

    const { data: sAfter } = await sb
      .from("settings")
      .select("price_list_note")
      .eq("id", 1)
      .single();
    expect(unpackSettingsNote(sAfter?.price_list_note).userProfiles[created.id]).toBeUndefined();

    const empsAfter = listLocalEmployees();
    const linked = empsAfter.find((e) => e.name === "Cajero Prueba");
    expect(linked?.user_id).toBeNull();

    // Primary owner cannot be deleted, whereas non-primary admin can delete self cleanly
    const primaryOwner = await createLocalUser({
      email: "inversioneselnonno2025ca@gmail.com",
      password: "clave_owner_1",
      fullName: "Directivo Principal",
      profile: "admin",
    });
    expect(() => deleteLocalUser(primaryOwner.id)).toThrow();

    expect(deleteLocalUser(adminSess.user.id)).toEqual({ selfDeleted: true });
    const { data: selfProf } = await sb
      .from("profiles")
      .select("*")
      .eq("id", adminSess.user.id)
      .maybeSingle();
    expect(selfProf).toBeNull();
  });
});
