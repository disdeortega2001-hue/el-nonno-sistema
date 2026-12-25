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
  HandCoins,
  Wallet,
  Package,
  Tags,
  Boxes,
  Truck,
  Users,
  BarChart3,
  Settings as SettingsIcon,
  LogOut,
  Menu,
  Clock,
  KeyRound,
  Landmark,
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
      { to: "/por-cobrar", label: "Por cobrar", icon: HandCoins },
      { to: "/caja", label: "Caja del día", icon: Wallet },
    ],
  },
  {
    section: "Mercancía",
    items: [
      { to: "/productos", label: "Productos", icon: Package },
      { to: "/lista-precios", label: "Lista de precios", icon: Tags },
      { to: "/inventario", label: "Inventario", icon: Boxes },
      { to: "/compras", label: "Compras", icon: Truck },
      { to: "/por-pagar", label: "Por pagar", icon: Landmark },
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

function SidebarNav({
  profileDef,
  onNavigate,
}: {
  profileDef: ProfileDefinition;
  onNavigate?: () => void;
}) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const sections = NAV.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) =>
        canAccessRouteWithProfile(profileDef, item.to) &&
        // Productos vive dentro de Inventario (pestaña Catálogo); solo se muestra
        // por separado a perfiles que no tienen acceso a Inventario (vendedor).
        !(item.to === "/productos" && canAccessRouteWithProfile(profileDef, "/inventario")),
    ),
  })).filter((group) => group.items.length > 0);

  return (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-6">
      {sections.map((group, gi) => (
        <div key={gi}>
          {group.section && (
            <p className="eyebrow mb-1.5 px-3 text-sidebar-muted">{group.section}</p>
          )}
          <ul className="space-y-0.5">
            {group.items.map((item) => {
              const active = path === item.to || path.startsWith(item.to + "/");
              const Icon = item.icon;
              return (
                <li key={item.to}>
                  <Link
                    to={item.to}
                    onClick={onNavigate}
                    className={cn(
                      "group flex items-center gap-3 rounded-xl px-2.5 py-2 text-sm font-semibold transition-colors",
                      active
                        ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-sm"
                        : "text-sidebar-foreground/85 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    )}
                  >
                    <NavIcon icon={Icon} active={active} />
                    <span>{item.label}</span>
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

function Brand({ to }: { to: string }) {
  return (
    <Link to={to} className="flex items-center gap-3 px-5 py-5">
      <img
        src={logo}
        alt="El Nonno"
        className="h-11 w-11 rounded-full ring-2 ring-sidebar-primary/60"
      />
      <div>
        <p className="font-display text-2xl font-extrabold uppercase leading-none tracking-wide text-sidebar-primary">
          El Nonno
        </p>
        <p className="text-[11px] text-sidebar-muted">Todo para surtir tu negocio</p>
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
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col bg-sidebar text-sidebar-foreground lg:flex">
        <Brand to={homePath} />
        <SidebarNav profileDef={profileDef} />
      </aside>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="left"
          className="flex w-64 flex-col border-sidebar-border bg-sidebar p-0 text-sidebar-foreground"
        >
          <SheetTitle className="sr-only">Menú</SheetTitle>
          <Brand to={homePath} />
          <SidebarNav profileDef={profileDef} onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-12 items-center gap-1.5 border-b bg-background/90 px-2.5 backdrop-blur sm:h-14 sm:gap-3 sm:px-4 lg:px-8">
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0 lg:hidden"
            onClick={() => setOpen(true)}
            aria-label="Abrir menú"
          >
            <Menu className="h-5 w-5" />
          </Button>
          {canOpenConfig ? (
            <Link
              to="/configuracion"
              className="inline-flex min-w-0 shrink items-center gap-1.5 whitespace-nowrap rounded-full bg-accent px-2.5 py-1 text-[11px] font-bold text-accent-foreground shadow-sm sm:gap-2 sm:px-3 sm:text-xs"
              title="Cambiar tasa en Configuración"
            >
              {ratePill}
            </Link>
          ) : (
            <div className="inline-flex min-w-0 shrink items-center gap-1.5 whitespace-nowrap rounded-full bg-accent px-2.5 py-1 text-[11px] font-bold text-accent-foreground shadow-sm sm:gap-2 sm:px-3 sm:text-xs">
              {ratePill}
            </div>
          )}
          <div className="ml-auto flex min-w-0 shrink-0 items-center gap-1 sm:gap-2.5">
            <span className="hidden max-w-[140px] truncate text-sm text-muted-foreground sm:inline lg:max-w-[200px]">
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
        <main className="min-w-0 flex-1 px-3 py-4 sm:px-4 sm:py-6 lg:px-8 lg:py-8">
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
