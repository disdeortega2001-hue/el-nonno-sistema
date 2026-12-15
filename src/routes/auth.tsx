import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Cloud,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  RotateCcw,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { hasSupabaseConfig } from "@/lib/supabase";
import {
  bootstrapDirectivoAccessUnified,
  getUnifiedAuthUser,
  isFirebaseCloud,
  PRESET_CLOUD_TEAM_USERS,
  resetUnifiedPassword,
  signInUnifiedEmail,
  subscribeUnifiedAuth,
} from "@/lib/auth-bridge";
import { listLocalLoginAccounts, type LocalLoginAccount } from "@/lib/local-supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PWAInstallButton } from "@/components/app/PWAInstallButton";
import { cn } from "@/lib/utils";
import logo from "@/assets/nonno-logo.webp";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Entrar — El Nonno" },
      { name: "description", content: "Entra al sistema de ventas de Inversiones El Nonno, C.A." },
      { property: "og:title", content: "Entrar — El Nonno" },
      {
        property: "og:description",
        content: "Entra al sistema de ventas de Inversiones El Nonno, C.A.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

type Mode = "login" | "activate_owner" | "forgot" | "forgot_user";

const CUSTOM_EMAIL_VALUE = "__custom__";
const FIREBASE_PROVIDERS_URL =
  "https://console.firebase.google.com/project/nimble-handbook-3cbh2/authentication/providers";

const CLOUD_QUICK_USERS = PRESET_CLOUD_TEAM_USERS;
const LAST_CLOUD_USERNAME_KEY = "el_nonno_last_cloud_username_v1";

function readSavedCloudUsername(): string {
  try {
    const val = (window.localStorage.getItem(LAST_CLOUD_USERNAME_KEY) ?? "").trim().toLowerCase();
    return val && !val.includes("@") ? val : "";
  } catch {
    return "";
  }
}

function saveCloudUsername(identifier: string) {
  const clean = identifier.trim().toLowerCase();
  if (!clean || clean.includes("@")) return;
  try {
    window.localStorage.setItem(LAST_CLOUD_USERNAME_KEY, clean);
  } catch {
    // ignore storage limits
  }
}

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "EN";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

function roleLabelColor(profile: LocalLoginAccount["profile"]): string {
  return profile === "admin"
    ? "text-info"
    : profile === "vendedor"
      ? "text-warning"
      : "text-muted-foreground";
}

function AuthPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const firebaseMode = isFirebaseCloud();
  const cloudMode = hasSupabaseConfig();

  const [mode, setMode] = useState<Mode>("login");
  const [companyName, setCompanyName] = useState("Inversiones El Nonno, C.A.");
  const [companyRif, setCompanyRif] = useState("");
  const [accounts, setAccounts] = useState<LocalLoginAccount[]>([]);
  const [selectedEmail, setSelectedEmail] = useState<string>("");
  const [selectedCloudOption, setSelectedCloudOption] = useState<string>(() =>
    firebaseMode ? (CLOUD_QUICK_USERS[0]?.username ?? "angela") : "",
  );

  const [email, setEmail] = useState(() =>
    firebaseMode ? (CLOUD_QUICK_USERS[0]?.username ?? "angela") : "",
  );
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [providerDisabledError, setProviderDisabledError] = useState(false);
  const [offerAdminBootstrap, setOfferAdminBootstrap] = useState(false);
  const userInputRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (firebaseMode) {
      const remembered = readSavedCloudUsername();
      if (remembered) {
        const isPreset = CLOUD_QUICK_USERS.some((u) => u.username === remembered);
        setSelectedCloudOption(isPreset ? remembered : CUSTOM_EMAIL_VALUE);
        setEmail(remembered);
      }
    } else if (!cloudMode && !firebaseMode) {
      const info = listLocalLoginAccounts();
      setCompanyName(info.companyName);
      setCompanyRif(info.companyRif);
      setAccounts(info.accounts);
      const first = info.accounts[0];
      if (first) {
        setSelectedEmail(first.email);
        setEmail(first.email);
      } else {
        setSelectedEmail(CUSTOM_EMAIL_VALUE);
      }
    }

    getUnifiedAuthUser()
      .then((user) => {
        if (user) navigate({ to: "/inicio", replace: true });
      })
      .catch(() => {});

    return subscribeUnifiedAuth((event, user) => {
      if (event === "SIGNED_IN" && user) {
        qc.invalidateQueries({ queryKey: ["db"] });
        navigate({ to: "/inicio", replace: true });
      }
    });
  }, [firebaseMode, cloudMode, navigate, qc]);

  const usingSelector = !firebaseMode && !cloudMode && mode === "login" && accounts.length > 0;
  const usingCloudDropdown = firebaseMode && mode === "login";
  const isCustomEmail =
    (!usingSelector && !usingCloudDropdown) ||
    (usingSelector && selectedEmail === CUSTOM_EMAIL_VALUE) ||
    (usingCloudDropdown && selectedCloudOption === CUSTOM_EMAIL_VALUE);
  const activeAccount = usingSelector ? accounts.find((a) => a.email === selectedEmail) : undefined;
  const activeCloudPreset = usingCloudDropdown
    ? CLOUD_QUICK_USERS.find((u) => u.username === selectedCloudOption)
    : undefined;
  const minPassLen = firebaseMode ? 3 : 6;

  function handleSelectCloudOption(val: string) {
    setSelectedCloudOption(val);
    setPassword("");
    setAuthError(null);
    setProviderDisabledError(false);
    setOfferAdminBootstrap(false);
    if (val === CUSTOM_EMAIL_VALUE) {
      setEmail("");
      setTimeout(() => userInputRef.current?.focus(), 20);
    } else {
      setEmail(val);
      setTimeout(() => passwordRef.current?.focus(), 20);
    }
  }

  function handleSelectAccount(val: string) {
    setSelectedEmail(val);
    setPassword("");
    setAuthError(null);
    setProviderDisabledError(false);
    setOfferAdminBootstrap(false);
    if (val === CUSTOM_EMAIL_VALUE) {
      setEmail("");
    } else {
      setEmail(val);
      setTimeout(() => passwordRef.current?.focus(), 20);
    }
  }

  function handleSwitchMode(nextMode: Mode) {
    setMode(nextMode);
    setAuthError(null);
    setProviderDisabledError(false);
    setOfferAdminBootstrap(false);
    setPassword("");
    setShowPassword(false);
    if (nextMode === "activate_owner" && firebaseMode) {
      setEmail("admin");
    } else if (nextMode === "login" && firebaseMode) {
      const preset = CLOUD_QUICK_USERS.find((u) => u.username === selectedCloudOption);
      setEmail(preset ? preset.username : "");
    } else if (mode === "activate_owner") {
      setEmail("");
    }
  }

  function handleResetForm() {
    setPassword("");
    setShowPassword(false);
    setAuthError(null);
    setProviderDisabledError(false);
    setOfferAdminBootstrap(false);
    if (mode !== "login") {
      handleSwitchMode("login");
      return;
    }
    if (usingCloudDropdown && CLOUD_QUICK_USERS[0]) {
      setSelectedCloudOption(CLOUD_QUICK_USERS[0].username);
      setEmail(CLOUD_QUICK_USERS[0].username);
    } else if (usingSelector && accounts[0]) {
      setSelectedEmail(accounts[0].email);
      setEmail(accounts[0].email);
    } else {
      setEmail("");
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const targetEmail = (
      isCustomEmail ? email : usingCloudDropdown ? selectedCloudOption : selectedEmail
    ).trim();
    if (!targetEmail) {
      toast.error("Escribe tu usuario.");
      return;
    }

    setBusy(true);
    setAuthError(null);
    setProviderDisabledError(false);
    setOfferAdminBootstrap(false);
    const destLabel = targetEmail.includes("@")
      ? targetEmail
      : "el correo autorizado del Directivo principal";
    try {
      if (mode === "login") {
        const user = await signInUnifiedEmail(targetEmail, password);
        if (user) {
          if (firebaseMode && !targetEmail.includes("@")) {
            saveCloudUsername(targetEmail);
          }
          await qc.invalidateQueries({ queryKey: ["db"] });
          navigate({ to: "/inicio", replace: true });
        }
      } else if (mode === "activate_owner") {
        const result = await bootstrapDirectivoAccessUnified(targetEmail, password);
        setSent(
          result === "verification_sent"
            ? `Te enviamos un enlace de verificación a ${destLabel}. Ábrelo una sola vez para confirmar la cuenta de Directivo y luego inicia sesión aquí.`
            : `La cuenta ya estaba registrada. Te enviamos un enlace a ${destLabel} para crear tu clave y luego entrar aquí.`,
        );
      } else {
        await resetUnifiedPassword(targetEmail);
        setSent(
          `Te enviamos un enlace a ${destLabel} para crear o cambiar tu clave en la nube. Revisa tu bandeja y luego inicia sesión aquí.`,
        );
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : "Algo salió mal";
      if (raw === "EMAIL_VERIFICATION_REQUIRED_ADMIN") {
        setSent(
          `Te enviamos un enlace de verificación a ${destLabel}. Ábrelo una sola vez para confirmar tu cuenta de Directivo en la nube y luego inicia sesión aquí.`,
        );
        return;
      }
      const isOpNotAllowed = /operation-not-allowed/i.test(raw);
      setProviderDisabledError(isOpNotAllowed);
      const isBadCred = /invalid-credential|invalid login|wrong-password|user-not-found/i.test(raw);
      const lowerId = targetEmail.trim().toLowerCase();
      setOfferAdminBootstrap(
        firebaseMode &&
          mode === "login" &&
          isBadCred &&
          (lowerId === "admin" || lowerId.includes("@")),
      );
      const friendly = isOpNotAllowed
        ? "Falta activar el botón «Correo electrónico / Contraseña» en Firebase Authentication (solo se hace una vez)."
        : /weak-password/i.test(raw)
          ? `La clave debe tener al menos ${minPassLen} caracteres.`
          : /invalid-email/i.test(raw)
            ? "Escribe un usuario válido (letras o números, sin espacios raros)."
            : isBadCred
              ? "Usuario o clave incorrectos."
              : /too-many-requests/i.test(raw)
                ? "Demasiados intentos seguidos. Espera unos segundos e intenta de nuevo."
                : /email not confirmed/i.test(raw)
                  ? "Primero confirma tu correo con el enlace que te enviamos."
                  : raw;
      setAuthError(friendly);
      toast.error(friendly);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-dvh overflow-x-clip lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-sidebar p-12 text-sidebar-foreground lg:flex">
        <div className="flex items-center gap-3">
          <img
            src={logo}
            alt="El Nonno"
            className="h-12 w-12 rounded-full ring-2 ring-sidebar-primary/60"
          />
          <div>
            <p className="font-display text-2xl font-extrabold uppercase leading-none text-sidebar-primary">
              El Nonno
            </p>
            <p className="text-xs text-sidebar-muted">Todo para surtir tu negocio</p>
          </div>
        </div>
        <div>
          <img src={logo} alt="El Nonno" className="mb-8 h-52 w-52 rounded-full shadow-pop" />
          <h1 className="font-display text-6xl font-extrabold uppercase leading-[0.95] text-balance">
            Panadería,
            <br />
            charcutería, envases
            <br />
            <span className="text-sidebar-primary">y víveres.</span>
          </h1>
          <p className="mt-4 max-w-md text-sidebar-muted">
            Vende en mostrador, controla tu inventario, fichas de empleados y cuadra la caja del día
            desde cualquier equipo.
          </p>
        </div>
        <p className="text-xs text-sidebar-muted">
          {companyName}
          {companyRif ? ` · ${companyRif}` : ""}
        </p>
      </div>

      <div className="flex flex-col items-center justify-center bg-background px-4 py-6 sm:p-6">
        <div className="w-full max-w-[520px] animate-pop-in">
          <div className="overflow-hidden rounded-2xl border bg-card shadow-card">
            <div className="border-b bg-sidebar px-4 py-4 text-sidebar-foreground sm:px-6 sm:py-5">
              <div className="flex items-center gap-3 text-left lg:justify-center lg:text-center">
                <img
                  src={logo}
                  alt="El Nonno"
                  className="h-11 w-11 shrink-0 rounded-full ring-2 ring-sidebar-primary/60 lg:hidden"
                />
                <div className="min-w-0 flex-1 lg:flex-initial">
                  <p className="text-[11px] font-semibold uppercase tracking-widest text-sidebar-muted">
                    Empresa seleccionada
                  </p>
                  <h2 className="mt-0.5 truncate font-display text-xl font-extrabold uppercase tracking-wide text-sidebar-foreground sm:text-2xl">
                    {companyName}
                  </h2>
                  {companyRif && <p className="text-xs text-sidebar-muted">RIF {companyRif}</p>}
                </div>
              </div>
            </div>

            <div className="p-4 sm:p-6">
              {sent ? (
                <div className="space-y-3 rounded-xl border bg-success-soft p-4 text-sm text-success">
                  <p>{sent}</p>
                  <Button
                    variant="link"
                    className="h-auto p-0 font-semibold text-success"
                    onClick={() => {
                      setSent(null);
                      handleSwitchMode("login");
                    }}
                  >
                    Volver a iniciar sesión
                  </Button>
                </div>
              ) : (
                <>
                  {firebaseMode && (
                    <div className="mb-4 space-y-1.5">
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-success">
                        <Cloud className="h-3.5 w-3.5 shrink-0" />
                        <span>Nube conectada · Usuario y clave</span>
                      </div>
                      <h3 className="font-display text-2xl font-extrabold uppercase tracking-tight text-foreground">
                        {mode === "login"
                          ? "Iniciar sesión"
                          : mode === "activate_owner"
                            ? "Primer acceso del Directivo"
                            : mode === "forgot_user"
                              ? "Recuperar usuario"
                              : "Recuperar clave"}
                      </h3>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {mode === "login"
                          ? "Ingresa tu usuario y tu clave para entrar al sistema."
                          : mode === "activate_owner"
                            ? "Uso exclusivo del Directivo principal para activar su primera clave en la nube."
                            : mode === "forgot_user"
                              ? "Cómo recuperar o confirmar tu usuario de acceso en la nube."
                              : "Uso exclusivo del Directivo principal para restablecer su clave."}
                      </p>
                    </div>
                  )}

                  <form onSubmit={submit} className="space-y-4 sm:space-y-5">
                    {usingCloudDropdown && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <Label htmlFor="cloudUserSelect" className="text-sm font-semibold">
                            Usuario
                          </Label>
                          <button
                            type="button"
                            className="text-xs font-medium text-muted-foreground hover:text-foreground"
                            onClick={() => handleSwitchMode("forgot_user")}
                          >
                            ¿Olvidaste tu usuario?
                          </button>
                        </div>
                        <div className="flex items-center gap-2">
                          <Select
                            value={selectedCloudOption}
                            onValueChange={handleSelectCloudOption}
                          >
                            <SelectTrigger
                              id="cloudUserSelect"
                              className="h-11 min-w-0 flex-1 border-panel/30 bg-panel/5 font-display text-base font-bold uppercase tracking-wide text-foreground"
                            >
                              <SelectValue placeholder="Selecciona un usuario">
                                {selectedCloudOption === CUSTOM_EMAIL_VALUE
                                  ? "Otro usuario…"
                                  : activeCloudPreset
                                    ? activeCloudPreset.fullName.toUpperCase()
                                    : "Selecciona un usuario"}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {CLOUD_QUICK_USERS.map((u) => (
                                <SelectItem key={u.id} value={u.username} className="font-semibold">
                                  {u.fullName.toUpperCase()}
                                </SelectItem>
                              ))}
                              <SelectItem value={CUSTOM_EMAIL_VALUE}>Otro usuario…</SelectItem>
                            </SelectContent>
                          </Select>
                          <div
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border bg-muted/50 text-foreground"
                            aria-hidden="true"
                          >
                            <UserRound className="h-5 w-5" />
                          </div>
                        </div>
                        {activeCloudPreset && (
                          <p className="text-center text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                            {activeCloudPreset.fullName}
                          </p>
                        )}
                      </div>
                    )}

                    {usingSelector ? (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label className="text-sm font-semibold">Elige tu usuario</Label>
                          <span className="text-[11px] text-muted-foreground">
                            3 roles autorizados
                          </span>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {accounts.slice(0, 4).map((acc) => {
                            const active = selectedEmail === acc.email;
                            return (
                              <button
                                key={acc.id}
                                type="button"
                                onClick={() => handleSelectAccount(acc.email)}
                                className={cn(
                                  "flex min-w-0 items-center gap-2.5 rounded-xl border p-2.5 text-left transition-all",
                                  active
                                    ? "border-panel bg-accent/15 ring-2 ring-accent/40 shadow-sm"
                                    : "bg-background hover:bg-muted/50",
                                )}
                              >
                                {acc.photo ? (
                                  <img
                                    src={acc.photo}
                                    alt={acc.fullName}
                                    className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-border"
                                  />
                                ) : (
                                  <span
                                    className={cn(
                                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-extrabold",
                                      active ? "bg-panel text-accent" : "bg-muted text-foreground",
                                    )}
                                  >
                                    {initialsFor(acc.fullName)}
                                  </span>
                                )}
                                <span className="min-w-0 flex-1">
                                  <span className="block text-xs font-bold leading-snug text-foreground">
                                    {acc.fullName}
                                  </span>
                                  <span
                                    className={cn(
                                      "mt-0.5 block text-[11px] font-semibold",
                                      roleLabelColor(acc.profile),
                                    )}
                                  >
                                    {acc.roleLabel}
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex items-center gap-2">
                          <Select value={selectedEmail} onValueChange={handleSelectAccount}>
                            <SelectTrigger
                              id="userSelect"
                              className="h-10 min-w-0 flex-1 text-sm font-semibold"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <UserRound className="h-4 w-4 shrink-0 text-muted-foreground" />
                                <SelectValue placeholder="Selecciona un usuario">
                                  {selectedEmail === CUSTOM_EMAIL_VALUE
                                    ? "Otro usuario…"
                                    : activeAccount
                                      ? `${activeAccount.fullName} — ${activeAccount.roleLabel}`
                                      : "Selecciona un usuario"}
                                </SelectValue>
                              </div>
                            </SelectTrigger>
                            <SelectContent>
                              {accounts.map((acc) => (
                                <SelectItem key={acc.id} value={acc.email}>
                                  {acc.fullName} — {acc.roleLabel}
                                </SelectItem>
                              ))}
                              <SelectItem value={CUSTOM_EMAIL_VALUE}>Otro usuario…</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>

                        {activeAccount && (
                          <p className="break-words text-xs leading-relaxed text-muted-foreground">
                            {activeAccount.fullName} · {activeAccount.roleLabel} ·{" "}
                            {activeAccount.email}
                          </p>
                        )}
                      </div>
                    ) : null}

                    {mode === "forgot_user" ? (
                      <div className="space-y-4">
                        <div className="space-y-2.5 rounded-xl border bg-muted/40 p-4 text-xs leading-relaxed text-muted-foreground">
                          <p>
                            <span className="font-semibold text-foreground">
                              Directivo principal:
                            </span>{" "}
                            entra con el correo de la empresa autorizado para la nube. Si aún no has
                            creado tu clave, entra por{" "}
                            <span className="font-semibold text-foreground">
                              Primer acceso del Directivo
                            </span>
                            .
                          </p>
                          <p>
                            <span className="font-semibold text-foreground">
                              Administrador o Vendedor:
                            </span>{" "}
                            pídele al Directivo que revise tu usuario en{" "}
                            <span className="font-semibold text-foreground">
                              Configuración → Usuarios
                            </span>{" "}
                            o te asigne uno nuevo.
                          </p>
                        </div>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <Button
                            type="button"
                            variant="accent"
                            size="lg"
                            className="h-11 font-bold uppercase tracking-wide"
                            onClick={() => handleSwitchMode("activate_owner")}
                          >
                            <ShieldCheck className="h-4 w-4" />
                            Primer acceso
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="lg"
                            className="h-11 font-bold uppercase tracking-wide"
                            onClick={() => handleSwitchMode("login")}
                          >
                            <RotateCcw className="h-4 w-4" />
                            Volver
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {isCustomEmail && (
                          <div className="space-y-1.5">
                            {usingCloudDropdown ? (
                              <Label htmlFor="email" className="sr-only">
                                Nombre de usuario
                              </Label>
                            ) : (
                              <div className="flex items-center justify-between">
                                <Label htmlFor="email" className="text-sm font-semibold">
                                  {mode === "activate_owner" || mode === "forgot"
                                    ? "Cuenta del Directivo"
                                    : firebaseMode
                                      ? "Usuario"
                                      : "Correo"}
                                </Label>
                                {mode === "login" && firebaseMode && (
                                  <button
                                    type="button"
                                    className="text-xs font-medium text-muted-foreground hover:text-foreground"
                                    onClick={() => handleSwitchMode("forgot_user")}
                                  >
                                    ¿Olvidaste tu usuario?
                                  </button>
                                )}
                              </div>
                            )}
                            <Input
                              ref={userInputRef}
                              id="email"
                              type={firebaseMode ? "text" : "email"}
                              required
                              autoComplete="username"
                              placeholder={
                                mode === "activate_owner" || mode === "forgot"
                                  ? "Usuario principal o correo autorizado"
                                  : "Ingresa tu usuario"
                              }
                              value={email}
                              onChange={(e) => setEmail(e.target.value)}
                              className="h-11"
                            />
                          </div>
                        )}

                        {mode !== "forgot" && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <Label htmlFor="password" className="text-sm font-semibold">
                                Clave
                              </Label>
                              {mode === "login" && (cloudMode || firebaseMode) && (
                                <button
                                  type="button"
                                  className="text-xs font-medium text-muted-foreground hover:text-foreground"
                                  onClick={() => handleSwitchMode("forgot")}
                                >
                                  ¿Olvidaste tu clave?
                                </button>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              <div className="relative min-w-0 flex-1">
                                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                                <Input
                                  ref={passwordRef}
                                  id="password"
                                  type={showPassword ? "text" : "password"}
                                  required
                                  minLength={minPassLen}
                                  autoComplete={
                                    mode === "activate_owner" ? "new-password" : "current-password"
                                  }
                                  placeholder="Ingresa tu clave"
                                  value={password}
                                  onChange={(e) => setPassword(e.target.value)}
                                  className="h-11 pl-9 pr-10"
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowPassword((v) => !v)}
                                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted-foreground hover:text-foreground"
                                  aria-label={showPassword ? "Ocultar clave" : "Ver clave"}
                                  title={showPassword ? "Ocultar clave" : "Ver clave"}
                                >
                                  {showPassword ? (
                                    <EyeOff className="h-4 w-4" />
                                  ) : (
                                    <Eye className="h-4 w-4" />
                                  )}
                                </button>
                              </div>
                              <div
                                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border bg-muted/50 text-foreground"
                                aria-hidden="true"
                              >
                                <KeyRound className="h-5 w-5" />
                              </div>
                            </div>
                          </div>
                        )}

                        {authError && (
                          <div className="space-y-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                            <p className="font-semibold">{authError}</p>
                            {offerAdminBootstrap && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="w-full bg-background text-foreground"
                                onClick={() => handleSwitchMode("activate_owner")}
                              >
                                <ShieldCheck className="h-3.5 w-3.5" /> ¿Primera vez como Admin
                                principal? Activar clave aquí
                              </Button>
                            )}
                            {providerDisabledError && (
                              <div className="space-y-2 pt-1 text-foreground">
                                <ol className="list-inside list-decimal space-y-0.5 text-[11px] text-muted-foreground">
                                  <li>Abre Firebase Authentication con el botón de abajo.</li>
                                  <li>
                                    Toca <b>Correo electrónico / Contraseña</b>.
                                  </li>
                                  <li>
                                    Activa <b>Habilitar</b> y presiona <b>Guardar</b>.
                                  </li>
                                </ol>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="w-full bg-background text-foreground"
                                  asChild
                                >
                                  <a
                                    href={FIREBASE_PROVIDERS_URL}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  >
                                    <ExternalLink className="h-3.5 w-3.5" /> Activar
                                    Correo/Contraseña en Firebase Console
                                  </a>
                                </Button>
                              </div>
                            )}
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-2.5 pt-1">
                          <Button
                            type="submit"
                            variant="accent"
                            size="lg"
                            className="h-11 font-bold uppercase tracking-wide"
                            disabled={busy}
                          >
                            <LogIn className="h-4 w-4" />
                            {busy
                              ? "Conectando…"
                              : mode === "login"
                                ? "Acceder"
                                : mode === "activate_owner"
                                  ? "Activar"
                                  : "Enviar"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="lg"
                            className="h-11 font-bold uppercase tracking-wide"
                            disabled={busy}
                            onClick={handleResetForm}
                          >
                            <RotateCcw className="h-4 w-4" />
                            {mode === "login" ? "Limpiar" : "Volver"}
                          </Button>
                        </div>
                      </>
                    )}
                  </form>

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-xs text-muted-foreground">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      {mode === "login" ? (
                        <>
                          <span className="inline-flex items-center gap-1.5">
                            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-success" />
                            <span>Solo usuarios creados por el Directivo</span>
                          </span>
                          {firebaseMode && (
                            <button
                              type="button"
                              className="font-semibold text-foreground underline-offset-4 hover:underline"
                              onClick={() => handleSwitchMode("activate_owner")}
                            >
                              Primer acceso del Directivo
                            </button>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          className="font-semibold text-foreground underline-offset-4 hover:underline"
                          onClick={() => handleSwitchMode("login")}
                        >
                          Volver a iniciar sesión
                        </button>
                      )}
                    </div>
                    <PWAInstallButton variant="soft" size="sm" />
                  </div>
                </>
              )}
            </div>

            <div className="border-t bg-muted/40 px-6 py-3 text-center text-[11px] text-muted-foreground">
              Licencia autorizada ·{" "}
              <span className="font-semibold text-foreground">{companyName}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
