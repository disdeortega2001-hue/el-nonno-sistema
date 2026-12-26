import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Database,
  Download,
  History,
  IdCard,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  Shield,
  Tags,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PageHeader, Panel, Segmented, UnderlineTabs } from "@/components/app/ui-bits";
import { ensureAll, pageHead, RouteError, RouteNotFound } from "@/components/app/route-bits";
import { AuditTrailPanel } from "@/components/app/AuditTrailPanel";
import { BUILTIN_CATEGORY_IMAGES, CategoryImage } from "@/components/app/CategoryImage";
import { ConfirmButton } from "@/components/app/ConfirmButton";
import {
  api,
  categoriesQuery,
  invitesQuery,
  meQuery,
  profilesQuery,
  rolesQuery,
  settingsQuery,
  useDbMutation,
  type Category,
} from "@/lib/db";
import { fetchBcvRate } from "@/lib/bcv.functions";
import { fmtDateTime, fmtNum, fmtRate, localDay, parseAmount } from "@/lib/format";
import {
  BUILTIN_PROFILES,
  effectiveBaseRole,
  getAvailableProfiles,
  MODULE_OPTIONS,
  PROFILE_INFO,
  resolveProfileDefinition,
  type ProfileDefinition,
} from "@/lib/roles";
import type { StoredProfileMeta } from "@/lib/meta";
import { hasSupabaseConfig } from "@/lib/supabase";
import {
  formatCloudUserIdentifier,
  isCloudSyncEnabled,
  isFirebaseCloud,
  normalizeCloudLoginIdentifier,
  PRESET_CLOUD_TEAM_USERS,
  PRIMARY_CLOUD_ADMIN_EMAIL,
  resetUnifiedPassword,
  updateUnifiedPassword,
} from "@/lib/auth-bridge";
import { createLocalUser } from "@/lib/local-supabase";
import {
  deleteManualBackup,
  listManualBackups,
  saveManualBackup,
  type ManualBackupEntry,
} from "@/lib/manual-backups";

export const Route = createFileRoute("/_authenticated/configuracion")({
  head: () =>
    pageHead("Configuración", "Tasa BCV, datos de la empresa, categorías, usuarios y respaldo."),
  loader: ({ context }) =>
    ensureAll(context.queryClient, [
      settingsQuery,
      categoriesQuery,
      profilesQuery,
      rolesQuery,
      meQuery,
    ]),
  component: Configuracion,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

type Tab = "empresa-tasa" | "categorias" | "usuarios" | "respaldo";
const LAST_BACKUP_KEY = "el_nonno_last_backup_at_v1";

function readLastBackupAt(): string | null {
  try {
    return window.localStorage.getItem(LAST_BACKUP_KEY);
  } catch {
    return null;
  }
}

function recordLastBackupAt(iso: string) {
  try {
    window.localStorage.setItem(LAST_BACKUP_KEY, iso);
  } catch {
    // ignore storage errors
  }
}

function Configuracion() {
  const { data: settings } = useSuspenseQuery(settingsQuery);
  const { data: categories } = useSuspenseQuery(categoriesQuery);
  const { data: profiles } = useSuspenseQuery(profilesQuery);
  const { data: roles } = useSuspenseQuery(rolesQuery);
  const { data: me } = useSuspenseQuery(meQuery);
  const isFirebase = isFirebaseCloud();
  const isSupabase = hasSupabaseConfig() && !isFirebase;
  const isCloud = isCloudSyncEnabled();
  const { data: invites = [] } = useQuery({
    ...invitesQuery,
    enabled: isFirebase && !!me?.isAdmin,
  });

  const [tab, setTab] = useState<Tab>("empresa-tasa");

  // --- Tasa BCV ---
  const [rateSource, setRateSource] = useState<"bcv" | "manual">(
    settings.rate_source === "manual" ? "manual" : "bcv",
  );
  const [manualRate, setManualRate] = useState(fmtNum(settings.rate, 4));
  const [fetchingBcv, setFetchingBcv] = useState(false);
  const getBcvRate = useServerFn(fetchBcvRate);
  const saveSettings = useDbMutation(api.updateSettings);

  async function syncBcvNow() {
    setFetchingBcv(true);
    try {
      const res = await getBcvRate();
      if (!res.rate) {
        toast.error(res.error ?? "No se pudo consultar el BCV");
        return;
      }
      await saveSettings.mutateAsync({
        rate: res.rate,
        rate_source: "bcv",
        rate_updated_at: new Date().toISOString(),
      });
      setRateSource("bcv");
      setManualRate(fmtNum(res.rate, 4));
      toast.success(`Tasa BCV actualizada: ${fmtRate(res.rate)}`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setFetchingBcv(false);
    }
  }

  async function saveRate(e: FormEvent) {
    e.preventDefault();
    const n = parseAmount(manualRate);
    if (n <= 0) {
      toast.error("La tasa debe ser mayor a cero.");
      return;
    }
    try {
      await saveSettings.mutateAsync({
        rate: n,
        rate_source: rateSource,
        rate_updated_at: new Date().toISOString(),
      });
      toast.success("Tasa guardada");
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  // --- Empresa ---
  const [companyName, setCompanyName] = useState(settings.company_name);
  const [rif, setRif] = useState(settings.rif);
  const [phone, setPhone] = useState(settings.phone);
  const [address, setAddress] = useState(settings.address);
  const [priceListNote, setPriceListNote] = useState(settings.price_list_note);

  async function submitCompany(e: FormEvent) {
    e.preventDefault();
    try {
      await saveSettings.mutateAsync({
        company_name: companyName.trim(),
        rif: rif.trim(),
        phone: phone.trim(),
        address: address.trim(),
        price_list_note: priceListNote.trim(),
      });
      toast.success("Datos de la empresa guardados");
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  // --- Categorías ---
  const [editingCat, setEditingCat] = useState<Category | "new" | null>(null);
  const [catName, setCatName] = useState("");
  const [catSort, setCatSort] = useState("1");
  const [catImageKey, setCatImageKey] = useState<string>("viveres");
  const [catImageUrl, setCatImageUrl] = useState("");
  const saveCategory = useDbMutation((row: Record<string, unknown>) =>
    api.upsert("categories", row),
  );
  const deleteCategory = useDbMutation((id: string) => api.remove("categories", id));

  function openNewCat() {
    setEditingCat("new");
    setCatName("");
    setCatSort(String((categories.length + 1) * 10));
    setCatImageKey("viveres");
    setCatImageUrl("");
  }

  function openEditCat(c: Category) {
    setEditingCat(c);
    setCatName(c.name);
    setCatSort(String(c.sort));
    setCatImageKey(c.image_key ?? "none");
    setCatImageUrl(c.image_url ?? "");
  }

  async function submitCategory(e: FormEvent) {
    e.preventDefault();
    if (!catName.trim()) return;
    const payload: Record<string, unknown> = {
      name: catName.trim(),
      sort: Math.round(parseAmount(catSort)),
      image_key: catImageKey === "none" ? null : catImageKey,
      image_url: catImageUrl.trim() || null,
    };
    if (editingCat !== "new" && editingCat) payload["id"] = editingCat.id;
    try {
      await saveCategory.mutateAsync(payload);
      toast.success(editingCat === "new" ? "Categoría creada" : "Categoría actualizada");
      setEditingCat(null);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  // --- Usuarios & Perfiles ---
  const [myName, setMyName] = useState(me?.profile?.display_name ?? "");
  const saveMyName = useDbMutation((name: string) => api.updateMyName(me!.id, name));
  const toggleActive = useDbMutation((v: { userId: string; active: boolean }) =>
    api.setMemberActive(v.userId, v.active),
  );
  const changeProfile = useDbMutation((v: { userId: string; profile: string }) =>
    api.setUserProfile(v.userId, v.profile),
  );
  const deleteUserMut = useDbMutation((userId: string) => api.deleteTeamMember(userId));
  const saveAccessProfileMut = useDbMutation((p: StoredProfileMeta) => api.saveAccessProfile(p));
  const deleteAccessProfileMut = useDbMutation((profileId: string) =>
    api.deleteAccessProfile(profileId),
  );
  const restoreBaseProfilesMut = useDbMutation(() => api.restoreBaseProfiles());

  const availableProfiles = getAvailableProfiles(settings);
  const nonAdminProfiles = availableProfiles.filter((p) => p.id !== "admin");
  const canRestoreBaseProfiles =
    (settings.disabledProfiles?.length ?? 0) > 0 ||
    (settings.customProfiles ?? []).some((c) => c.id === "empleado" || c.id === "vendedor");

  const [newUserName, setNewUserName] = useState("");
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPass, setNewUserPass] = useState("");
  const [newUserProfile, setNewUserProfile] = useState<string>(
    availableProfiles.find((p) => p.id === "vendedor")?.id ?? nonAdminProfiles[0]?.id ?? "admin",
  );
  const effectiveNewUserProfile = availableProfiles.some((p) => p.id === newUserProfile)
    ? newUserProfile
    : (nonAdminProfiles[0]?.id ?? "admin");

  const createUserMut = useDbMutation(
    async (v: {
      email: string;
      password: string;
      fullName: string;
      profile: string;
    }): Promise<void> => {
      if (isFirebase) {
        await api.createTeamMember({
          identifier: v.email,
          password: v.password,
          displayName: v.fullName,
          role: v.profile,
        });
      } else {
        await createLocalUser(v);
      }
    },
  );
  const revokeInviteMut = useDbMutation((inviteId: string) => api.revokeInvite(inviteId));
  const [presetPasswords, setPresetPasswords] = useState<Record<string, string>>({});
  const [enablingPresetId, setEnablingPresetId] = useState<string | null>(null);
  const pendingPresetUsers = PRESET_CLOUD_TEAM_USERS.filter((preset) => {
    const presetEmail = normalizeCloudLoginIdentifier(preset.username).email.toLowerCase();
    return !profiles.some((p) => {
      const em = (p.email ?? "").trim().toLowerCase();
      const dn = (p.display_name ?? "").trim().toLowerCase();
      return (
        em === presetEmail ||
        em === `${preset.username}@elnonno.com` ||
        dn === preset.fullName.toLowerCase()
      );
    });
  });
  const [myNewPass, setMyNewPass] = useState("");
  const [myConfirmPass, setMyConfirmPass] = useState("");
  const [savingMyPass, setSavingMyPass] = useState(false);
  const [resetTarget, setResetTarget] = useState<{
    id: string;
    name: string;
    email: string;
    isSelf: boolean;
  } | null>(null);
  const [targetCurrentPass, setTargetCurrentPass] = useState("");
  const [targetNewPass, setTargetNewPass] = useState("");
  const [savingTargetPass, setSavingTargetPass] = useState(false);
  const [sendingResetLink, setSendingResetLink] = useState(false);

  // Profile editor dialog state
  const [editingProf, setEditingProf] = useState<ProfileDefinition | "new" | null>(null);
  const [profLabel, setProfLabel] = useState("");
  const [profDesc, setProfDesc] = useState("");
  const [profRoutes, setProfRoutes] = useState<string[]>(["/mostrador", "/ventas", "/productos"]);
  const [profCanCatalog, setProfCanCatalog] = useState(false);
  const [profCanReserve, setProfCanReserve] = useState(false);
  const [profCanCollect, setProfCanCollect] = useState(false);
  const [profCanVoid, setProfCanVoid] = useState(false);
  const [profCanCosts, setProfCanCosts] = useState(false);

  function openNewProfile() {
    setEditingProf("new");
    setProfLabel("");
    setProfDesc("");
    setProfRoutes(["/mostrador", "/ventas", "/productos"]);
    setProfCanCatalog(false);
    setProfCanReserve(false);
    setProfCanCollect(false);
    setProfCanVoid(false);
    setProfCanCosts(false);
  }

  function openEditProfile(p: ProfileDefinition) {
    setEditingProf(p);
    setProfLabel(p.label);
    setProfDesc(p.description);
    setProfRoutes([...p.routes]);
    setProfCanCatalog(p.canModifyCatalog);
    setProfCanReserve(p.canReserveOrders);
    setProfCanCollect(p.canCollectDebt);
    setProfCanVoid(p.canVoidOrCancelDocs);
    setProfCanCosts(p.canViewCosts);
  }

  function toggleProfRoute(prefix: string) {
    setProfRoutes((prev) =>
      prev.includes(prefix) ? prev.filter((r) => r !== prefix) : [...prev, prefix],
    );
  }

  async function submitProfile(e: FormEvent) {
    e.preventDefault();
    const label = profLabel.trim();
    if (!label) {
      toast.error("Escribe un nombre para el perfil.");
      return;
    }
    if (profRoutes.length === 0) {
      toast.error("Selecciona al menos una pantalla permitida.");
      return;
    }
    const id =
      editingProf && editingProf !== "new" ? editingProf.id : `p_${Date.now().toString(36)}`;
    try {
      await saveAccessProfileMut.mutateAsync({
        id,
        label,
        description: profDesc.trim() || `${profRoutes.length} pantallas autorizadas.`,
        routes: profRoutes,
        canModifyCatalog: profCanCatalog,
        canReserveOrders: profCanReserve,
        canCollectDebt: profCanCollect,
        canVoidOrCancelDocs: profCanVoid,
        canViewCosts: profCanCosts,
      });
      toast.success(editingProf === "new" ? "Perfil creado" : "Perfil actualizado");
      setEditingProf(null);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  const minCloudPassLen = isFirebase ? 3 : 6;

  async function submitMyPassword(e: FormEvent) {
    e.preventDefault();
    if (myNewPass.length < minCloudPassLen) {
      toast.error(`La clave debe tener al menos ${minCloudPassLen} caracteres.`);
      return;
    }
    if (myNewPass !== myConfirmPass) {
      toast.error("Las claves no coinciden.");
      return;
    }
    setSavingMyPass(true);
    try {
      await updateUnifiedPassword(myNewPass);
      setMyNewPass("");
      setMyConfirmPass("");
      toast.success("Clave actualizada correctamente");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSavingMyPass(false);
    }
  }

  async function submitResetTargetPassword(e: FormEvent) {
    e.preventDefault();
    if (!resetTarget) return;
    if (targetNewPass.length < minCloudPassLen) {
      toast.error(`La clave debe tener al menos ${minCloudPassLen} caracteres.`);
      return;
    }
    if (isFirebase && !resetTarget.isSelf && !targetCurrentPass.trim()) {
      toast.error(`Escribe la clave actual de ${resetTarget.name}.`);
      return;
    }
    setSavingTargetPass(true);
    try {
      await api.resetTeamMemberPassword({
        userId: resetTarget.id,
        email: resetTarget.email,
        currentPassword: targetCurrentPass,
        newPassword: targetNewPass,
      });
      toast.success(`Clave de ${resetTarget.name} actualizada`);
      setResetTarget(null);
      setTargetCurrentPass("");
      setTargetNewPass("");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSavingTargetPass(false);
    }
  }

  // --- Respaldo ---
  const qc = useQueryClient();
  const [backupLabel, setBackupLabel] = useState("");
  const [manualBackups, setManualBackups] = useState<ManualBackupEntry[]>(() =>
    listManualBackups(),
  );
  const [savingManualBackup, setSavingManualBackup] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(() => readLastBackupAt());
  const fileRef = useRef<HTMLInputElement>(null);

  function markBackupDone() {
    const nowIso = new Date().toISOString();
    recordLastBackupAt(nowIso);
    setLastBackupAt(nowIso);
  }

  async function handleSaveManualBackup(e?: FormEvent) {
    e?.preventDefault();
    setSavingManualBackup(true);
    try {
      const json = await api.exportBackup();
      saveManualBackup(json, backupLabel);
      setManualBackups(listManualBackups());
      setBackupLabel("");
      markBackupDone();
      toast.success("Respaldo guardado correctamente");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSavingManualBackup(false);
    }
  }

  function downloadBackupJson(json: string, filename: string) {
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function handleExportBackup() {
    setExportingBackup(true);
    try {
      const json = await api.exportBackup();
      downloadBackupJson(json, `respaldo-el-nonno-${localDay()}.json`);
      markBackupDone();
      toast.success("Respaldo descargado");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setExportingBackup(false);
    }
  }

  async function handleRestoreManualBackup(entry: ManualBackupEntry) {
    setRestoringBackup(true);
    try {
      await api.restoreBackup(entry.payloadJson);
      await qc.invalidateQueries({ queryKey: ["db"] });
      toast.success(`Respaldo "${entry.label}" restaurado`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setRestoringBackup(false);
    }
  }

  async function handleRestoreFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setRestoringBackup(true);
    try {
      const text = await file.text();
      await api.restoreBackup(text);
      await qc.invalidateQueries({ queryKey: ["db"] });
      toast.success("Respaldo restaurado correctamente");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setRestoringBackup(false);
    }
  }

  const activeTab: Tab = !me?.isAdmin && tab === "respaldo" ? "empresa-tasa" : tab;
  const tabOptions: {
    value: Tab;
    label: string;
    icon: typeof Settings;
  }[] = [
    { value: "empresa-tasa", label: "Empresa y tasa", icon: Building2 },
    { value: "categorias", label: "Categorías", icon: Tags },
    { value: "usuarios", label: "Usuarios y perfiles", icon: Users },
    ...(me?.isAdmin
      ? [{ value: "respaldo" as const, label: "Respaldo y auditoría", icon: Database }]
      : []),
  ];

  const daysSinceBackup = lastBackupAt
    ? Math.floor((Date.now() - new Date(lastBackupAt).getTime()) / (24 * 60 * 60 * 1000))
    : null;
  const backupNeedsAttention = daysSinceBackup === null || daysSinceBackup >= 7;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Settings}
        iconTone="navy"
        title="Configuración"
        subtitle="Tasa del dólar BCV, datos del negocio, categorías, usuarios y respaldo."
      />

      <div className="overflow-hidden rounded-2xl border bg-card shadow-card">
        <UnderlineTabs<Tab>
          value={activeTab}
          onChange={setTab}
          ariaLabel="Secciones de configuración"
          options={tabOptions}
        />
      </div>

      {activeTab === "empresa-tasa" && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl bg-gradient-panel p-6 text-panel-foreground shadow-card">
              <p className="eyebrow text-panel-muted">
                {settings.rate_source === "bcv" ? "Tasa BCV automática" : "Tasa manual"}
              </p>
              <p className="mt-1 font-display text-5xl font-extrabold text-accent tabular">
                {fmtRate(settings.rate)}
              </p>
              <p className="mt-2 text-xs text-panel-muted">
                Última actualización: {fmtDateTime(settings.rate_updated_at)}
              </p>
              <Button variant="accent" className="mt-5" onClick={syncBcvNow} disabled={fetchingBcv}>
                <RefreshCw className={`h-4 w-4 ${fetchingBcv ? "animate-spin" : ""}`} />
                {fetchingBcv ? "Consultando BCV…" : "Consultar tasa BCV ahora"}
              </Button>
            </div>

            <Panel
              title="Modo y ajuste manual"
              description="El modo automático actualiza la tasa cada hora al usar el sistema."
            >
              <form onSubmit={saveRate} className="space-y-4">
                <Segmented<"bcv" | "manual">
                  value={rateSource}
                  onChange={setRateSource}
                  options={[
                    { value: "bcv", label: "Automática (BCV)" },
                    { value: "manual", label: "Manual" },
                  ]}
                />
                <div className="space-y-1">
                  <Label htmlFor="manualRate">Valor (Bs por $)</Label>
                  <Input
                    id="manualRate"
                    inputMode="decimal"
                    className="tabular"
                    value={manualRate}
                    onChange={(e) => setManualRate(e.target.value)}
                  />
                </div>
                <Button type="submit" variant="accent" disabled={saveSettings.isPending}>
                  {saveSettings.isPending ? "Guardando…" : "Guardar tasa"}
                </Button>
              </form>
            </Panel>
          </div>

          <Panel
            title="Datos de Inversiones El Nonno"
            description="Aparecen en los documentos impresos y en la lista de precios."
          >
            <form onSubmit={submitCompany} className="max-w-2xl space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="coName">Nombre de la empresa</Label>
                  <Input
                    id="coName"
                    required
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="coRif">RIF</Label>
                  <Input id="coRif" value={rif} onChange={(e) => setRif(e.target.value)} />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="coPhone">Teléfono</Label>
                  <Input id="coPhone" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="coAddr">Dirección</Label>
                  <Input id="coAddr" value={address} onChange={(e) => setAddress(e.target.value)} />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="coNote">Nota al pie en lista de precios</Label>
                <Textarea
                  id="coNote"
                  rows={2}
                  placeholder="Ej. Precios sujetos a cambio sin previo aviso. Envíos gratis en la zona."
                  value={priceListNote}
                  onChange={(e) => setPriceListNote(e.target.value)}
                />
              </div>
              <Button type="submit" variant="accent" disabled={saveSettings.isPending}>
                {saveSettings.isPending ? "Guardando…" : "Guardar cambios"}
              </Button>
            </form>
          </Panel>
        </div>
      )}

      {activeTab === "categorias" && (
        <Panel
          title="Categorías de productos"
          actions={
            <Button variant="accent" size="sm" onClick={openNewCat}>
              <Plus className="h-4 w-4" /> Nueva categoría
            </Button>
          }
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {categories.map((c) => (
              <div key={c.id} className="flex items-center justify-between rounded-xl border p-3">
                <div className="flex items-center gap-3">
                  <CategoryImage category={c} className="h-12 w-12 shrink-0 rounded-xl" />
                  <div>
                    <p className="font-semibold">{c.name}</p>
                    <p className="text-xs text-muted-foreground">Orden: {c.sort}</p>
                  </div>
                </div>
                <div className="flex gap-1">
                  <Button variant="ghost" size="icon" onClick={() => openEditCat(c)}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <ConfirmButton
                    variant="ghost"
                    size="icon"
                    className="text-destructive"
                    title={`¿Eliminar categoría ${c.name}?`}
                    confirmLabel="Eliminar"
                    onConfirm={async () => {
                      try {
                        await deleteCategory.mutateAsync(c.id);
                        toast.success("Categoría eliminada");
                      } catch (err) {
                        toast.error((err as Error).message);
                        throw err;
                      }
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </ConfirmButton>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {activeTab === "usuarios" && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Mi nombre">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!myName.trim() || !me) return;
                  try {
                    await saveMyName.mutateAsync(myName.trim());
                    toast.success("Nombre actualizado");
                  } catch (err) {
                    toast.error((err as Error).message);
                  }
                }}
                className="flex flex-col gap-2 sm:flex-row"
              >
                <Input
                  value={myName}
                  onChange={(e) => setMyName(e.target.value)}
                  placeholder="Tu nombre"
                />
                <Button type="submit" variant="accent" disabled={saveMyName.isPending}>
                  Guardar
                </Button>
              </form>
            </Panel>

            <Panel
              title="Cambiar mi clave"
              description={
                isFirebase
                  ? `${formatCloudUserIdentifier(me?.email)} · Actualiza la contraseña con la que inicias sesión.`
                  : "Actualiza la contraseña con la que inicias sesión."
              }
            >
              <form
                onSubmit={submitMyPassword}
                className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
              >
                <div className="space-y-1">
                  <Label htmlFor="cfgMyPass" className="text-xs">
                    Nueva clave (mín. {minCloudPassLen})
                  </Label>
                  <Input
                    id="cfgMyPass"
                    type="password"
                    required
                    minLength={minCloudPassLen}
                    autoComplete="new-password"
                    placeholder="••••••"
                    value={myNewPass}
                    onChange={(e) => setMyNewPass(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="cfgMyPass2" className="text-xs">
                    Confirmar
                  </Label>
                  <Input
                    id="cfgMyPass2"
                    type="password"
                    required
                    minLength={minCloudPassLen}
                    autoComplete="new-password"
                    placeholder="••••••"
                    value={myConfirmPass}
                    onChange={(e) => setMyConfirmPass(e.target.value)}
                  />
                </div>
                <Button type="submit" variant="accent" disabled={savingMyPass}>
                  <KeyRound className="h-4 w-4" />
                  {savingMyPass ? "Guardando…" : "Cambiar"}
                </Button>
              </form>
            </Panel>
          </div>

          <Panel
            title="Perfiles disponibles"
            description="Crea, edita o elimina perfiles para definir qué pantallas y acciones puede usar cada trabajador."
            actions={
              me?.isAdmin && (
                <div className="flex flex-wrap gap-2">
                  {canRestoreBaseProfiles && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={restoreBaseProfilesMut.isPending}
                      onClick={async () => {
                        try {
                          await restoreBaseProfilesMut.mutateAsync();
                          toast.success("Perfiles base restaurados");
                        } catch (err) {
                          toast.error((err as Error).message);
                        }
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Restaurar base
                    </Button>
                  )}
                  <Button variant="accent" size="sm" onClick={openNewProfile}>
                    <Plus className="h-4 w-4" /> Nuevo perfil
                  </Button>
                </div>
              )
            }
          >
            <div className="grid gap-3 md:grid-cols-3">
              {availableProfiles.map((prof) => {
                const base = effectiveBaseRole(prof);
                const variant =
                  prof.id === "admin" ? "info" : base === "vendedor" ? "warning" : "muted";
                const canDeleteThis = Boolean(
                  me?.isAdmin && !prof.protected && nonAdminProfiles.length > 1,
                );
                return (
                  <div
                    key={prof.id}
                    className="flex min-w-0 flex-col justify-between rounded-xl border bg-muted/30 p-3.5"
                  >
                    <div>
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <Badge variant={variant} className="max-w-full truncate">
                          {prof.id === "admin" && <Shield className="mr-1 h-3 w-3 shrink-0" />}
                          {prof.label}
                        </Badge>
                        {prof.protected ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                            <Lock className="h-3 w-3" /> Protegido
                          </span>
                        ) : (
                          me?.isAdmin && (
                            <div className="flex items-center gap-0.5">
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                aria-label={`Editar perfil ${prof.label}`}
                                onClick={() => openEditProfile(prof)}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <ConfirmButton
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-destructive"
                                disabled={!canDeleteThis || deleteAccessProfileMut.isPending}
                                aria-label={`Eliminar perfil ${prof.label}`}
                                title={`¿Eliminar el perfil ${prof.label}?`}
                                confirmLabel="Eliminar"
                                onConfirm={async () => {
                                  try {
                                    await deleteAccessProfileMut.mutateAsync(prof.id);
                                    toast.success(`Perfil ${prof.label} eliminado`);
                                  } catch (err) {
                                    toast.error((err as Error).message);
                                    throw err;
                                  }
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </ConfirmButton>
                            </div>
                          )
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">{prof.description}</p>
                    </div>
                    <p className="mt-2.5 text-[11px] font-medium text-muted-foreground">
                      {prof.id === "admin"
                        ? "Acceso completo al sistema"
                        : `${prof.routes.length} ${prof.routes.length === 1 ? "pantalla" : "pantallas"} · ${
                            prof.canViewCosts ? "Ve costos" : "Sin costos"
                          }`}
                    </p>
                  </div>
                );
              })}
            </div>
          </Panel>

          <Panel
            title="Fichas de empleados y nómina"
            description="Administra las fotos, sueldos, préstamos, consumos a crédito, días libres, faltas y observaciones del equipo."
            actions={
              <Button variant="accent" asChild>
                <Link to="/personal">
                  <IdCard className="h-4 w-4" /> Ir a fichas de personal
                </Link>
              </Button>
            }
          >
            <p className="text-xs text-muted-foreground">
              Desde <b className="text-foreground">Personal</b> puedes crear la ficha completa de
              cada trabajador, imprimirla, exportarla o eliminarla.
            </p>
          </Panel>

          {isFirebase && me?.isAdmin && invites.length > 0 && (
            <Panel title="Autorizaciones pendientes">
              <div className="divide-y rounded-lg border">
                {invites.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold">{inv.display_name}</span>
                      <span className="ml-2 text-xs text-muted-foreground">
                        {formatCloudUserIdentifier(inv.email)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        variant={
                          inv.role === "admin"
                            ? "info"
                            : inv.role === "vendedor"
                              ? "warning"
                              : "muted"
                        }
                      >
                        {availableProfiles.find((p) => p.id === inv.role)?.badge ??
                          PROFILE_INFO[inv.role]?.badge ??
                          inv.role}
                      </Badge>
                      <ConfirmButton
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-destructive"
                        title={`¿Quitar autorización de ${inv.display_name}?`}
                        confirmLabel="Quitar"
                        onConfirm={async () => {
                          try {
                            await revokeInviteMut.mutateAsync(inv.id);
                            toast.success("Autorización eliminada");
                          } catch (err) {
                            toast.error((err as Error).message);
                            throw err;
                          }
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </ConfirmButton>
                    </div>
                  </div>
                ))}
              </div>
            </Panel>
          )}

          {(!isCloud || isFirebase) && me?.isAdmin && pendingPresetUsers.length > 0 && (
            <Panel
              title="Habilitar usuarios del equipo"
              description="Estos accesos ya están listos con su perfil asignado. Solo escribe la clave que deseas para cada uno y presiona Habilitar."
            >
              <div className="space-y-3">
                {pendingPresetUsers.map((preset) => {
                  const pwVal = presetPasswords[preset.id] ?? "";
                  const busyPreset = enablingPresetId === preset.id;
                  return (
                    <form
                      key={preset.id}
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (pwVal.length < minCloudPassLen) {
                          toast.error(
                            `La clave debe tener al menos ${minCloudPassLen} caracteres.`,
                          );
                          return;
                        }
                        setEnablingPresetId(preset.id);
                        try {
                          await createUserMut.mutateAsync({
                            email: preset.username,
                            password: pwVal,
                            fullName: preset.fullName,
                            profile: preset.profile,
                          });
                          setPresetPasswords((prev) => {
                            const next = { ...prev };
                            delete next[preset.id];
                            return next;
                          });
                          toast.success(
                            `${preset.fullName} habilitado con usuario «${preset.username}»`,
                          );
                        } catch (err) {
                          toast.error((err as Error).message);
                        } finally {
                          setEnablingPresetId(null);
                        }
                      }}
                      className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-foreground">{preset.fullName}</span>
                          <Badge variant={preset.profile === "admin" ? "info" : "warning"}>
                            {preset.roleLabel}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Usuario de acceso: {preset.username}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 sm:w-auto">
                        <Input
                          type="password"
                          required
                          minLength={minCloudPassLen}
                          placeholder={`Clave (mín. ${minCloudPassLen})`}
                          value={pwVal}
                          onChange={(e) =>
                            setPresetPasswords((prev) => ({ ...prev, [preset.id]: e.target.value }))
                          }
                          className="h-9 w-full sm:w-44"
                        />
                        <Button
                          type="submit"
                          variant="accent"
                          size="sm"
                          disabled={busyPreset || createUserMut.isPending}
                        >
                          {busyPreset ? "Guardando…" : "Habilitar"}
                        </Button>
                      </div>
                    </form>
                  );
                })}
              </div>
            </Panel>
          )}

          {(!isCloud || isFirebase) && me?.isAdmin && (
            <Panel
              title="Crear nuevo usuario (solo Directivo)"
              description="Registra el nombre, usuario, clave y perfil para un miembro del equipo."
            >
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await createUserMut.mutateAsync({
                      email: newUserEmail,
                      password: newUserPass,
                      fullName: newUserName,
                      profile: effectiveNewUserProfile,
                    });
                    setNewUserName("");
                    setNewUserEmail("");
                    setNewUserPass("");
                    toast.success("Usuario creado y activado");
                  } catch (err) {
                    toast.error((err as Error).message);
                  }
                }}
                className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_190px_auto] lg:items-end"
              >
                <div className="min-w-0 space-y-1">
                  <Label htmlFor="nuName" className="text-xs">
                    Nombre
                  </Label>
                  <Input
                    id="nuName"
                    required
                    placeholder="Nombre completo"
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                  />
                </div>
                <div className="min-w-0 space-y-1">
                  <Label htmlFor="nuEmail" className="text-xs">
                    {isFirebase ? "Usuario" : "Correo"}
                  </Label>
                  <Input
                    id="nuEmail"
                    type={isFirebase ? "text" : "email"}
                    required
                    placeholder={isFirebase ? "Nombre de usuario" : "Correo"}
                    value={newUserEmail}
                    onChange={(e) => setNewUserEmail(e.target.value)}
                  />
                </div>
                <div className="min-w-0 space-y-1">
                  <Label htmlFor="nuPass" className="text-xs">
                    Clave (mín. {minCloudPassLen})
                  </Label>
                  <Input
                    id="nuPass"
                    type="password"
                    required
                    minLength={minCloudPassLen}
                    placeholder="••••••"
                    value={newUserPass}
                    onChange={(e) => setNewUserPass(e.target.value)}
                  />
                </div>
                <div className="min-w-0 space-y-1">
                  <Label className="text-xs">Perfil</Label>
                  <Select value={effectiveNewUserProfile} onValueChange={setNewUserProfile}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {availableProfiles.map((prof) => (
                        <SelectItem key={prof.id} value={prof.id}>
                          {prof.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button type="submit" variant="accent" disabled={createUserMut.isPending}>
                  <Plus className="h-4 w-4" /> Crear usuario
                </Button>
              </form>
            </Panel>
          )}

          <Panel
            title="Equipo y aprobaciones"
            description={
              me?.isAdmin
                ? "Activa o desactiva cuentas, asigna su perfil o elimina usuarios que ya no trabajen en la panadería."
                : "Solo los directivos pueden aprobar, modificar o eliminar usuarios."
            }
          >
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5">Usuario</th>
                    <th className="px-4 py-2.5">Estado</th>
                    <th className="px-4 py-2.5">Perfil actual</th>
                    {me?.isAdmin && <th className="px-4 py-2.5 text-right">Acceso activo</th>}
                    {me?.isAdmin && <th className="px-4 py-2.5 text-right">Asignar perfil</th>}
                    {!isSupabase && me?.isAdmin && (
                      <th className="px-4 py-2.5 text-right">Clave</th>
                    )}
                    {me?.isAdmin && <th className="px-4 py-2.5 text-right">Eliminar</th>}
                  </tr>
                </thead>
                <tbody>
                  {profiles.map((p) => {
                    const isAdmin = roles.some((r) => r.user_id === p.id && r.role === "admin");
                    const profDef = resolveProfileDefinition(p.id, isAdmin, settings);
                    const baseRole = effectiveBaseRole(profDef);
                    const isSelf = p.id === me?.id;
                    const emailLower = (p.email ?? "").trim().toLowerCase();
                    const isBootstrapOwner = emailLower === PRIMARY_CLOUD_ADMIN_EMAIL;
                    const canDeleteMember = !isBootstrapOwner;
                    return (
                      <tr key={p.id} className="border-t">
                        <td className="px-4 py-2.5">
                          <p className="font-semibold">
                            {p.display_name || "Sin nombre"}{" "}
                            {isSelf && <span className="text-xs text-muted-foreground">(tú)</span>}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {formatCloudUserIdentifier(p.email)}
                          </p>
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge variant={p.active ? "success" : "warning"}>
                            {p.active ? "Activo" : "Pendiente"}
                          </Badge>
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge
                            variant={
                              profDef.id === "admin"
                                ? "info"
                                : baseRole === "vendedor"
                                  ? "warning"
                                  : "muted"
                            }
                          >
                            {profDef.id === "admin" && <Shield className="mr-1 h-3 w-3" />}
                            {profDef.badge}
                          </Badge>
                        </td>
                        {me?.isAdmin && (
                          <td className="px-4 py-2.5 text-right">
                            <Switch
                              checked={p.active}
                              disabled={isSelf}
                              onCheckedChange={async (v) => {
                                try {
                                  await toggleActive.mutateAsync({ userId: p.id, active: v });
                                  toast.success(v ? "Usuario aprobado" : "Usuario desactivado");
                                } catch (err) {
                                  toast.error((err as Error).message);
                                }
                              }}
                            />
                          </td>
                        )}
                        {me?.isAdmin && (
                          <td className="px-4 py-2.5 text-right">
                            <Select
                              value={profDef.id}
                              disabled={isSelf || changeProfile.isPending}
                              onValueChange={async (val) => {
                                const chosen = availableProfiles.find((x) => x.id === val);
                                try {
                                  await changeProfile.mutateAsync({ userId: p.id, profile: val });
                                  toast.success(`Perfil actualizado a ${chosen?.label ?? val}`);
                                } catch (err) {
                                  toast.error((err as Error).message);
                                }
                              }}
                            >
                              <SelectTrigger className="ml-auto h-8 w-full min-w-[140px] sm:w-44">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {availableProfiles.map((prof) => (
                                  <SelectItem key={prof.id} value={prof.id}>
                                    {prof.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </td>
                        )}
                        {!isSupabase && me?.isAdmin && (
                          <td className="px-4 py-2.5 text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setTargetCurrentPass("");
                                setTargetNewPass("");
                                setResetTarget({
                                  id: p.id,
                                  name: p.display_name || p.email || "Usuario",
                                  email: p.email ?? "",
                                  isSelf,
                                });
                              }}
                            >
                              <KeyRound className="h-3.5 w-3.5" /> Cambiar
                            </Button>
                          </td>
                        )}
                        {me?.isAdmin && (
                          <td className="px-4 py-2.5 text-right">
                            <ConfirmButton
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-destructive"
                              disabled={!canDeleteMember || deleteUserMut.isPending}
                              aria-label={`Eliminar usuario ${p.display_name || p.email || p.id}`}
                              title={
                                isBootstrapOwner
                                  ? "El Directivo principal está protegido"
                                  : isSelf
                                    ? `¿Eliminar tu perfil (${p.display_name || "este usuario"})?`
                                    : `¿Eliminar a ${p.display_name || "este usuario"}?`
                              }
                              description={
                                isSelf
                                  ? "Se eliminará este perfil de acceso y se cerrará la sesión inmediatamente."
                                  : undefined
                              }
                              confirmLabel="Eliminar"
                              onConfirm={async () => {
                                try {
                                  const res = await deleteUserMut.mutateAsync(p.id);
                                  toast.success("Usuario eliminado");
                                  if (res?.selfDeleted) {
                                    window.location.assign("/auth");
                                  }
                                } catch (err) {
                                  toast.error((err as Error).message);
                                  throw err;
                                }
                              }}
                            >
                              <Trash2 className="h-4 w-4" />
                            </ConfirmButton>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}

      {activeTab === "respaldo" && me?.isAdmin && (
        <div className="space-y-6">
          <div
            className={
              backupNeedsAttention
                ? "flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/40 bg-warning-soft/50 px-4 py-3 text-sm"
                : "flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-success/30 bg-success-soft/40 px-4 py-3 text-sm"
            }
          >
            <div className="flex items-center gap-2.5">
              {backupNeedsAttention ? (
                <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
              )}
              <p className="text-foreground">
                {lastBackupAt ? (
                  <>
                    Último respaldo guardado/descargado:{" "}
                    <b className="tabular">{fmtDateTime(lastBackupAt)}</b>
                    {daysSinceBackup !== null && daysSinceBackup >= 7 && (
                      <span className="ml-1.5 text-warning font-medium">
                        (hace {daysSinceBackup} días — conviene actualizarlo)
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <b>Aún no hay respaldo registrado en este equipo.</b> Te recomendamos guardar o
                    descargar una copia semanal.
                  </>
                )}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExportBackup}
              disabled={exportingBackup}
            >
              <Download className="h-3.5 w-3.5" /> Descargar copia ahora
            </Button>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel
              title="Guardar respaldo manual"
              description="Guarda una copia de productos, clientes, proveedores, ventas, compras y caja para restaurarla cuando lo necesites."
            >
              <form onSubmit={handleSaveManualBackup} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="backupLabel">Nombre del respaldo (opcional)</Label>
                  <Input
                    id="backupLabel"
                    maxLength={80}
                    placeholder="Ej. Antes de inventario, Cierre semanal…"
                    value={backupLabel}
                    onChange={(e) => setBackupLabel(e.target.value)}
                  />
                </div>
                <div className="flex flex-wrap gap-2.5">
                  <Button
                    type="submit"
                    variant="accent"
                    disabled={savingManualBackup || exportingBackup || restoringBackup}
                  >
                    <Save className="h-4 w-4" />
                    {savingManualBackup ? "Guardando…" : "Guardar respaldo ahora"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleExportBackup}
                    disabled={exportingBackup || savingManualBackup}
                  >
                    <Download className="h-4 w-4" />
                    {exportingBackup ? "Generando…" : "Descargar (.json)"}
                  </Button>
                  {!isSupabase && (
                    <>
                      <input
                        ref={fileRef}
                        type="file"
                        accept="application/json,.json"
                        className="hidden"
                        onChange={handleRestoreFile}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => fileRef.current?.click()}
                        disabled={restoringBackup || savingManualBackup}
                      >
                        <Upload className="h-4 w-4" />
                        {restoringBackup ? "Restaurando…" : "Restaurar archivo (.json)"}
                      </Button>
                    </>
                  )}
                </div>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Database className="h-3.5 w-3.5 shrink-0" />
                  También puedes descargar el archivo JSON o restaurar una copia exportada desde
                  otro equipo.
                </p>
              </form>
            </Panel>

            <Panel
              title="Respaldos anteriores"
              description={
                manualBackups.length > 0
                  ? `${manualBackups.length} ${manualBackups.length === 1 ? "copia guardada" : "copias guardadas"} para restaurar en un toque.`
                  : "Aquí aparecerán tus respaldos manuales para restaurar datos anteriores cuando quieras."
              }
            >
              {manualBackups.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed py-8 text-center">
                  <History className="mb-2 h-6 w-6 text-muted-foreground" />
                  <p className="text-sm font-medium">Sin respaldos manuales todavía</p>
                  <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                    Presiona «Guardar respaldo ahora» para conservar un punto de restauración.
                  </p>
                </div>
              ) : (
                <div className="max-h-[420px] space-y-2.5 overflow-y-auto pr-1">
                  {manualBackups.map((bk) => (
                    <div
                      key={bk.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/20 p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold text-foreground">{bk.label}</p>
                        <p className="text-xs text-muted-foreground">
                          {fmtDateTime(bk.created_at)}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground tabular">
                          {bk.stats.products} prod. · {bk.stats.clients} clientes · {bk.stats.sales}{" "}
                          ventas · {bk.stats.purchases} compras
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <ConfirmButton
                          variant="outline"
                          size="sm"
                          disabled={restoringBackup}
                          title={`¿Restaurar "${bk.label}"?`}
                          description="Se restaurarán los productos, clientes, proveedores, ventas, compras y caja de esa fecha."
                          confirmLabel="Restaurar"
                          onConfirm={() => handleRestoreManualBackup(bk)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" /> Restaurar
                        </ConfirmButton>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          title="Descargar respaldo (.json)"
                          onClick={() => {
                            downloadBackupJson(
                              bk.payloadJson,
                              `respaldo-el-nonno-${bk.created_at.slice(0, 10)}.json`,
                            );
                            toast.success("Respaldo descargado");
                          }}
                        >
                          <Download className="h-4 w-4" />
                        </Button>
                        <ConfirmButton
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-destructive"
                          title={`¿Eliminar respaldo "${bk.label}"?`}
                          confirmLabel="Eliminar"
                          onConfirm={async () => {
                            setManualBackups(deleteManualBackup(bk.id));
                            toast.success("Respaldo eliminado");
                          }}
                        >
                          <Trash2 className="h-4 w-4" />
                        </ConfirmButton>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>

          <AuditTrailPanel />
        </div>
      )}

      <Dialog open={!!editingCat} onOpenChange={(v) => !v && setEditingCat(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="page-title text-3xl">
              {editingCat === "new" ? "Nueva categoría" : "Editar categoría"}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={submitCategory} className="space-y-4">
            <div className="grid grid-cols-[1fr_90px] gap-3">
              <div className="space-y-1">
                <Label htmlFor="catName">Nombre</Label>
                <Input
                  id="catName"
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="catSort">Orden</Label>
                <Input
                  id="catSort"
                  inputMode="numeric"
                  className="tabular"
                  value={catSort}
                  onChange={(e) => setCatSort(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Icono incluido</Label>
              <div className="flex items-center gap-3">
                <CategoryImage
                  category={{
                    name: catName || "Categoría",
                    image_key: catImageKey === "none" ? null : catImageKey,
                    image_url: catImageUrl.trim() || null,
                  }}
                  className="h-11 w-11 shrink-0 rounded-xl"
                />
                <div className="min-w-0 flex-1">
                  <Select value={catImageKey} onValueChange={setCatImageKey}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Inicial del nombre</SelectItem>
                      {Object.entries(BUILTIN_CATEGORY_IMAGES).map(([k, label]) => (
                        <SelectItem key={k} value={k}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="catUrl">O URL de imagen propia (opcional)</Label>
              <Input
                id="catUrl"
                placeholder="https://…"
                value={catImageUrl}
                onChange={(e) => setCatImageUrl(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setEditingCat(null)}>
                Cancelar
              </Button>
              <Button type="submit" variant="accent" disabled={saveCategory.isPending}>
                Guardar
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!editingProf} onOpenChange={(v) => !v && setEditingProf(null)}>
        <DialogContent className="max-h-[92dvh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="page-title text-3xl">
              {editingProf === "new"
                ? "Nuevo perfil de acceso"
                : editingProf
                  ? `Editar perfil: ${editingProf.label}`
                  : "Perfil de acceso"}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={submitProfile} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="profLabel">Nombre del perfil</Label>
                <Input
                  id="profLabel"
                  required
                  maxLength={40}
                  placeholder="Ej. Cajero, Panadero, Despachador"
                  value={profLabel}
                  onChange={(e) => setProfLabel(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="profDesc">Descripción breve</Label>
                <Input
                  id="profDesc"
                  maxLength={180}
                  placeholder="Qué puede hacer este perfil"
                  value={profDesc}
                  onChange={(e) => setProfDesc(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-sm font-semibold">Pantallas permitidas</Label>
                <div className="flex gap-2 text-xs">
                  <button
                    type="button"
                    className="font-semibold text-foreground hover:underline"
                    onClick={() => setProfRoutes(BUILTIN_PROFILES.empleado.routes)}
                  >
                    Seleccionar todas
                  </button>
                  <span className="text-muted-foreground">·</span>
                  <button
                    type="button"
                    className="font-semibold text-muted-foreground hover:text-foreground hover:underline"
                    onClick={() => setProfRoutes(["/mostrador", "/ventas", "/productos"])}
                  >
                    Solo mostrador
                  </button>
                </div>
              </div>
              <div className="grid gap-2 rounded-xl border bg-muted/20 p-3 sm:grid-cols-2">
                {MODULE_OPTIONS.map((m) => (
                  <label
                    key={m.prefix}
                    className="flex cursor-pointer items-center gap-2 text-xs font-medium"
                  >
                    <input
                      type="checkbox"
                      checked={profRoutes.includes(m.prefix)}
                      onChange={() => toggleProfRoute(m.prefix)}
                      className="h-4 w-4 accent-panel"
                    />
                    <span>{m.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-sm font-semibold">Acciones permitidas</Label>
              <div className="grid gap-2 rounded-xl border bg-muted/20 p-3 sm:grid-cols-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={profCanCatalog}
                    onChange={(e) => setProfCanCatalog(e.target.checked)}
                    className="h-4 w-4 accent-panel"
                  />
                  <span>Crear / editar productos y clientes</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={profCanReserve}
                    onChange={(e) => setProfCanReserve(e.target.checked)}
                    className="h-4 w-4 accent-panel"
                  />
                  <span>Apartar pedidos y editar cotizaciones</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={profCanCollect}
                    onChange={(e) => setProfCanCollect(e.target.checked)}
                    className="h-4 w-4 accent-panel"
                  />
                  <span>Cobrar deudas y registrar pagos</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={profCanVoid}
                    onChange={(e) => setProfCanVoid(e.target.checked)}
                    className="h-4 w-4 accent-panel"
                  />
                  <span>Anular facturas / hacer devoluciones</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={profCanCosts}
                    onChange={(e) => setProfCanCosts(e.target.checked)}
                    className="h-4 w-4 accent-panel"
                  />
                  <span>Ver costos y márgenes de ganancia</span>
                </label>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setEditingProf(null)}>
                Cancelar
              </Button>
              <Button type="submit" variant="accent" disabled={saveAccessProfileMut.isPending}>
                {saveAccessProfileMut.isPending ? "Guardando…" : "Guardar perfil"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!resetTarget}
        onOpenChange={(v) => {
          if (!v) {
            setResetTarget(null);
            setTargetCurrentPass("");
            setTargetNewPass("");
          }
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="page-title text-2xl">
              Cambiar clave de {resetTarget?.name}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={submitResetTargetPassword} className="space-y-4">
            {resetTarget?.email && (
              <p className="text-xs text-muted-foreground">
                Acceso:{" "}
                <b className="text-foreground">{formatCloudUserIdentifier(resetTarget.email)}</b>
              </p>
            )}
            {isFirebase && resetTarget && !resetTarget.isSelf && (
              <div className="space-y-1">
                <Label htmlFor="targetCurPass">Clave actual de {resetTarget.name}</Label>
                <Input
                  id="targetCurPass"
                  type="password"
                  required
                  minLength={minCloudPassLen}
                  autoComplete="current-password"
                  placeholder="Clave actual"
                  value={targetCurrentPass}
                  onChange={(e) => setTargetCurrentPass(e.target.value)}
                />
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="targetNewPass">
                Nueva clave (mínimo {minCloudPassLen} caracteres)
              </Label>
              <Input
                id="targetNewPass"
                type="password"
                required
                minLength={minCloudPassLen}
                autoComplete="new-password"
                placeholder="••••••"
                value={targetNewPass}
                onChange={(e) => setTargetNewPass(e.target.value)}
              />
            </div>
            {isFirebase &&
              resetTarget?.email &&
              resetTarget.email.includes("@") &&
              !resetTarget.email.endsWith("@elnonno.cloud") && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full"
                  disabled={sendingResetLink}
                  onClick={async () => {
                    if (!resetTarget?.email) return;
                    setSendingResetLink(true);
                    try {
                      await resetUnifiedPassword(resetTarget.email);
                      toast.success(`Enlace enviado a ${resetTarget.email}`);
                    } catch (err) {
                      toast.error((err as Error).message);
                    } finally {
                      setSendingResetLink(false);
                    }
                  }}
                >
                  {sendingResetLink ? "Enviando…" : "O enviar enlace de cambio al correo"}
                </Button>
              )}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setResetTarget(null)}>
                Cancelar
              </Button>
              <Button type="submit" variant="accent" disabled={savingTargetPass}>
                {savingTargetPass ? "Guardando…" : "Guardar clave"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
