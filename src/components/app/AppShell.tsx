import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Component,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from "react";
import {
  Home,
  Store,
  ReceiptText,
  Wallet,
  Package,
  Truck,
  Users,
  BarChart3,
  Settings as SettingsIcon,
  LogOut,
  Menu,
  Clock,
  KeyRound,
  IdCard,
} from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  formatCloudUserIdentifier,
  isFirebaseCloud,
  signOutUnified,
  updateUnifiedPassword,
} from "@/lib/auth-bridge";
import { useFirebaseRealtimeSync } from "@/lib/firebase-sync";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { api, meQuery, settingsQuery } from "@/lib/db";
import { fetchBcvRate } from "@/lib/bcv.functions";
import { fmtRate } from "@/lib/format";
import {
  canAccessRouteWithProfile,
  defaultRouteForDefinition,
  effectiveBaseRole,
  resolveProfileDefinition,
  type ProfileDefinition,
} from "@/lib/roles";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { PageLoading } from "./ui-bits";
import { NavIcon } from "./ModernIcons";
import { PWAInstallButton } from "./PWAInstallButton";
import logo from "@/assets/nonno-logo.webp";

type NavItem = { to: string; label: string; icon: ComponentType<{ className?: string }> };
const NAV: { section?: string; items: NavItem[] }[] = [
  { items: [{ to: "/inicio", label: "Inicio", icon: Home }] },
  {
    section: "Vender",
    items: [
      { to: "/mostrador", label: "Mostrador", icon: Store },
      { to: "/ventas", label: "Ventas", icon: ReceiptText },
      { to: "/caja", label: "Caja del día", icon: Wallet },
    ],
  },
  {
    section: "Mercancía",
    items: [
      { to: "/productos", label: "Productos", icon: Package },
      { to: "/compras", label: "Compras", icon: Truck },
    ],
  },
  {
    section: "Más",
    items: [
      { to: "/clientes", label: "Clientes", icon: Users },
      { to: "/personal", label: "Personal", icon: IdCard },
      { to: "/reportes", label: "Reportes", icon: BarChart3 },
      { to: "/configuracion", label: "Configuración", icon: SettingsIcon },
    ],
  },
];

type SidebarMode = "full" | "rail";

function SidebarNav({
  profileDef,
  onNavigate,
  rail = false,
}: {
  profileDef: ProfileDefinition;
  onNavigate?: () => void;
  rail?: boolean;
}) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const sections = NAV.map((group) => ({
    ...group,
    items: group.items.filter((item) => canAccessRouteWithProfile(profileDef, item.to)),
  })).filter((group) => group.items.length > 0);

  return (
    <nav
      className={cn(
        "sidebar-scroll flex-1 overflow-y-auto py-3",
        rail ? "space-y-2.5 px-2" : "space-y-3.5 px-3 xl:space-y-4",
      )}
    >
      {sections.map((group, gi) => (
        <div key={gi}>
          {group.section && !rail && (
            <p className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-wider text-sidebar-muted">
              {group.section}
            </p>
          )}
          {group.section && rail && gi > 0 && (
            <div className="mx-2 mb-2 border-t border-sidebar-border/60" aria-hidden="true" />
          )}
          <ul className="space-y-1">
            {group.items.map((item) => {
              const active = path === item.to || path.startsWith(item.to + "/");
              const Icon = item.icon;
              return (
                <li key={item.to}>
                  <Link
                    to={item.to}
                    onClick={onNavigate}
                    title={rail ? item.label : undefined}
                    aria-label={rail ? item.label : undefined}
                    className={cn(
                      "group flex items-center whitespace-nowrap rounded-xl text-sm font-medium transition-colors duration-150",
                      rail ? "justify-center px-0 py-1.5" : "gap-2.5 px-2.5 py-1.5",
                      active
                        ? "bg-sidebar-primary font-semibold text-sidebar-primary-foreground shadow-sm"
                        : "text-sidebar-foreground/85 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    )}
                  >
                    <NavIcon icon={Icon} active={active} />
                    {!rail && <span>{item.label}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Brand({
  to,
  rail = false,
  onToggle,
  onNavigate,
}: {
  to: string;
  rail?: boolean;
  onToggle?: () => void;
  onNavigate?: () => void;
}) {
  if (onToggle) {
    return (
      <div
        className={cn(
          "flex items-center border-b border-sidebar-border/60 py-3",
          rail ? "justify-center px-2" : "gap-3 px-4",
        )}
      >
        <button
          type="button"
          onClick={onToggle}
          title={rail ? "Abrir menú" : "Contraer menú"}
          aria-label={rail ? "Abrir menú" : "Contraer menú"}
          className="shrink-0 cursor-pointer rounded-full transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <img
            src={logo}
            alt="El Nonno"
            className={cn(
              "rounded-full ring-2 ring-sidebar-primary/65 transition-shadow hover:ring-sidebar-primary",
              rail ? "h-9 w-9" : "h-10 w-10",
            )}
          />
        </button>
        {!rail && (
          <Link to={to} className="min-w-0 transition-opacity hover:opacity-90">
            <p className="font-display text-2xl font-extrabold uppercase leading-none tracking-wide text-sidebar-primary">
              El Nonno
            </p>
            <p className="mt-0.5 truncate text-[11px] text-sidebar-muted">
              Todo para surtir tu negocio
            </p>
          </Link>
        )}
      </div>
    );
  }

  return (
    <Link
      to={to}
      onClick={onNavigate}
      className="flex items-center gap-3 border-b border-sidebar-border/60 px-5 py-3 transition-opacity hover:opacity-90"
    >
      <img
        src={logo}
        alt="El Nonno"
        className="h-10 w-10 shrink-0 rounded-full ring-2 ring-sidebar-primary/60"
      />
      <div className="min-w-0">
        <p className="font-display text-2xl font-extrabold uppercase leading-none tracking-wide text-sidebar-primary">
          El Nonno
        </p>
        <p className="mt-0.5 truncate text-[11px] text-sidebar-muted">
          Todo para surtir tu negocio
        </p>
      </div>
    </Link>
  );
}

/** Keeps the BCV rate fresh: refreshes automatically when it is older than 1 hour (unless set by hand). */
function useAutoBcv(enabled: boolean) {
  const { data: settings } = useQuery(settingsQuery);
  const qc = useQueryClient();
  const getRate = useServerFn(fetchBcvRate);
  const done = useRef(false);
  useEffect(() => {
    if (!enabled || !settings || done.current) return;
    if (settings.rate_source !== "bcv") return;
    const age = Date.now() - new Date(settings.rate_updated_at).getTime();
    if (age < 60 * 60 * 1000) return;
    done.current = true;
    getRate()
      .then(async (r) => {
        if (!r.rate) return;
        await api.updateSettings({ rate: r.rate, rate_updated_at: new Date().toISOString() });
        qc.invalidateQueries({ queryKey: ["db", "settings"] });
      })
      .catch(() => {});
  }, [enabled, settings, getRate, qc]);
}

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error) {
    let msg = error.message || "Error inesperado al cargar la pantalla.";
    if (msg.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(msg) as { error?: string };
        if (parsed.error) msg = parsed.error;
      } catch {
        // ignore JSON parse issues
      }
    }
    return { hasError: true, message: msg };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("AppErrorBoundary:", error, info);
  }

  override render() {
    if (this.state.hasError) {
      const permissionMsg = /permission|insufficient/i.test(this.state.message)
        ? "Tu cuenta no tiene permisos suficientes para ver esta sección."
        : /quota/i.test(this.state.message)
          ? "Se alcanzó el límite diario de consultas gratuitas. Intenta mañana."
          : this.state.message;
      return (
        <div className="mx-auto my-12 max-w-md rounded-2xl border bg-card p-6 text-center shadow-card">
          <h2 className="font-display text-2xl font-extrabold uppercase text-foreground">
            No se pudo cargar
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">{permissionMsg}</p>
          <div className="mt-5 flex justify-center gap-2">
            <Button
              variant="accent"
              onClick={() => {
                this.setState({ hasError: false, message: "" });
              }}
            >
              Reintentar
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function AppShell() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: me, isLoading, isFetching } = useQuery(meQuery);
  const active = !!me?.profile?.active;
  const { data: settings, isLoading: settingsLoading } = useQuery({
    ...settingsQuery,
    enabled: active,
  });
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (!signingOut && !isLoading && !isFetching && !me) {
      navigate({ to: "/auth", replace: true });
    }
  }, [signingOut, isLoading, isFetching, me, navigate]);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await qc.cancelQueries();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await signOutUnified();
      qc.clear();
      await navigate({ to: "/auth", replace: true });
    } catch (err) {
      console.error("Sign out error:", err);
      window.location.assign("/auth");
    }
  }

  if (signingOut || isLoading || (!me && isFetching) || (active && settingsLoading))
    return <PageLoading />;

  if (!me) return <PageLoading />;

  if (!active) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-sidebar p-6 text-sidebar-foreground">
        <div className="max-w-md text-center animate-pop-in">
          <img src={logo} alt="" className="mx-auto mb-6 h-24 w-24 rounded-full" />
          <Clock className="mx-auto mb-3 h-8 w-8 text-sidebar-primary" />
          <h1 className="font-display text-4xl font-extrabold uppercase">Esperando aprobación</h1>
          <p className="mt-3 text-sidebar-muted">
            Tu cuenta{" "}
            <b className="text-sidebar-foreground">{formatCloudUserIdentifier(me.email)}</b> ya está
            creada. Pídele a un <b className="text-sidebar-foreground">Directivo</b> de El Nonno que
            te active en <b className="text-sidebar-foreground">Configuración → Usuarios</b>.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <Button
              variant="accent"
              onClick={() => qc.invalidateQueries({ queryKey: ["db", "me"] })}
            >
              Ya me activaron
            </Button>
            <Button
              variant="ghost"
              className="text-sidebar-foreground hover:bg-sidebar-accent"
              onClick={signOut}
            >
              Salir
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const profileDef = resolveProfileDefinition(me.id, me.isAdmin, settings);

  return (
    <ActiveShell
      key={me.id}
      me={me}
      profileDef={profileDef}
      rate={Number(settings?.rate ?? 0)}
      rateSource={settings?.rate_source ?? "bcv"}
      open={open}
      setOpen={setOpen}
      signOut={signOut}
    />
  );
}

function ActiveShell({
  me,
  profileDef,
  rate,
  rateSource,
  open,
  setOpen,
  signOut,
}: {
  me: { email: string; profile: { display_name: string } | null };
  profileDef: ProfileDefinition;
  rate: number;
  rateSource: string;
  open: boolean;
  setOpen: (v: boolean) => void;
  signOut: () => void;
}) {
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const roleKind = effectiveBaseRole(profileDef);
  const allowed = canAccessRouteWithProfile(profileDef, path);
  const homePath = defaultRouteForDefinition(profileDef);

  useEffect(() => {
    if (!allowed) {
      navigate({ to: homePath, replace: true });
    }
  }, [allowed, homePath, navigate]);

  useAutoBcv(profileDef.id === "admin");
  useFirebaseRealtimeSync(
    true,
    canAccessRouteWithProfile(profileDef, "/personal"),
    roleKind !== "vendedor",
  );
  const name = me.profile?.display_name || me.email;
  const canOpenConfig = canAccessRouteWithProfile(profileDef, "/configuracion");

  const [sidebarMode, setSidebarMode] = useState<SidebarMode>(() => {
    try {
      const saved = window.localStorage.getItem("el_nonno_sidebar_mode_v1");
      if (saved === "full" || saved === "rail") return saved;
      if (
        saved === "hidden" ||
        window.localStorage.getItem("el_nonno_sidebar_collapsed_v1") === "1"
      )
        return "rail";
      return "full";
    } catch {
      return "full";
    }
  });
  const toggleSidebarMode = () => {
    setSidebarMode((prev) => {
      const next: SidebarMode = prev === "full" ? "rail" : "full";
      try {
        window.localStorage.setItem("el_nonno_sidebar_mode_v1", next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const [passOpen, setPassOpen] = useState(false);
  const [newPass, setNewPass] = useState("");
  const [confirmPass, setConfirmPass] = useState("");
  const [savingPass, setSavingPass] = useState(false);

  const minPassLen = isFirebaseCloud() ? 3 : 6;

  async function submitMyPassword(e: React.FormEvent) {
    e.preventDefault();
    if (newPass.length < minPassLen) {
      toast.error(`La clave debe tener al menos ${minPassLen} caracteres.`);
      return;
    }
    if (newPass !== confirmPass) {
      toast.error("Las claves no coinciden.");
      return;
    }
    setSavingPass(true);
    try {
      await updateUnifiedPassword(newPass);
      toast.success("Tu clave ha sido actualizada.");
      setPassOpen(false);
      setNewPass("");
      setConfirmPass("");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSavingPass(false);
    }
  }

  const ratePill = (
    <>
      <span className="eyebrow">
        <span className="sm:hidden">{rateSource === "bcv" ? "BCV" : "Manual"}</span>
        <span className="hidden sm:inline">
          {rateSource === "bcv" ? "Tasa BCV" : "Tasa manual"}
        </span>
      </span>
      <span className="tabular">{fmtRate(rate)}</span>
    </>
  );

  return (
    <div className="flex min-h-dvh w-full overflow-x-clip bg-background">
      <aside
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col border-r border-sidebar-border/40 bg-sidebar text-sidebar-foreground transition-[width] duration-150 lg:flex",
          sidebarMode === "rail" ? "w-16" : "w-60",
        )}
      >
        <Brand to={homePath} rail={sidebarMode === "rail"} onToggle={toggleSidebarMode} />
        <SidebarNav profileDef={profileDef} rail={sidebarMode === "rail"} />
      </aside>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="left"
          className="flex w-64 flex-col border-sidebar-border bg-sidebar p-0 text-sidebar-foreground"
        >
          <SheetTitle className="sr-only">Menú</SheetTitle>
          <Brand to={homePath} onNavigate={() => setOpen(false)} />
          <SidebarNav profileDef={profileDef} onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-card/95 px-3 backdrop-blur sm:gap-3 sm:px-5 lg:px-8">
          <Button
            variant="outline"
            size="sm"
            className="h-9 shrink-0 gap-1.5 px-2.5 lg:hidden"
            onClick={() => setOpen(true)}
            aria-label="Abrir menú"
          >
            <Menu className="h-4 w-4" />
            <span className="hidden text-xs font-semibold sm:inline">Menú</span>
          </Button>
          {canOpenConfig ? (
            <Link
              to="/configuracion"
              className="inline-flex h-9 min-w-0 shrink items-center gap-1.5 whitespace-nowrap rounded-lg border border-accent/40 bg-accent/15 px-2.5 text-[11px] font-bold text-foreground transition-colors hover:bg-accent/25 sm:gap-2 sm:px-3 sm:text-xs"
              title="Cambiar tasa en Configuración"
            >
              {ratePill}
            </Link>
          ) : (
            <div className="inline-flex h-9 min-w-0 shrink items-center gap-1.5 whitespace-nowrap rounded-lg border border-accent/40 bg-accent/15 px-2.5 text-[11px] font-bold text-foreground sm:gap-2 sm:px-3 sm:text-xs">
              {ratePill}
            </div>
          )}
          <div className="ml-auto flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-2.5">
            <span className="hidden max-w-[160px] truncate text-sm font-medium text-muted-foreground sm:inline lg:max-w-[210px]">
              {name}
            </span>
            <Badge
              variant={
                profileDef.id === "admin" ? "info" : roleKind === "vendedor" ? "warning" : "muted"
              }
              className="max-w-[98px] truncate sm:max-w-none"
            >
              {profileDef.badge}
            </Badge>
            <PWAInstallButton variant="ghost" compact />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setNewPass("");
                setConfirmPass("");
                setPassOpen(true);
              }}
              aria-label="Cambiar mi clave"
              title="Cambiar mi clave"
              className="px-2 sm:px-2.5"
            >
              <KeyRound className="h-4 w-4" />
              <span className="hidden md:inline">Clave</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={signOut}
              aria-label="Salir"
              className="px-2 sm:px-3"
            >
              <LogOut className="h-4 w-4" /> <span className="hidden sm:inline">Salir</span>
            </Button>
          </div>
        </header>
        <main className="min-w-0 flex-1 px-3 py-4 sm:px-4 sm:py-5 lg:px-8 lg:py-4">
          <AppErrorBoundary>{allowed ? <Outlet /> : <PageLoading />}</AppErrorBoundary>
        </main>
      </div>

      <Dialog open={passOpen} onOpenChange={setPassOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="page-title text-2xl">Cambiar mi clave</DialogTitle>
          </DialogHeader>
          <form onSubmit={submitMyPassword} className="space-y-4">
            <p className="text-xs text-muted-foreground">
              Cuenta: <b className="text-foreground">{formatCloudUserIdentifier(me.email)}</b>
            </p>
            <div className="space-y-1">
              <Label htmlFor="headerNewPass">Nueva clave (mínimo {minPassLen} caracteres)</Label>
              <Input
                id="headerNewPass"
                type="password"
                required
                minLength={minPassLen}
                autoComplete="new-password"
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="headerConfirmPass">Confirmar nueva clave</Label>
              <Input
                id="headerConfirmPass"
                type="password"
                required
                minLength={minPassLen}
                autoComplete="new-password"
                value={confirmPass}
                onChange={(e) => setConfirmPass(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setPassOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" variant="accent" disabled={savingPass}>
                {savingPass ? "Guardando…" : "Guardar clave"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
