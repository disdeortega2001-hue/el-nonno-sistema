import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { getUnifiedAuthUser } from "@/lib/auth-bridge";
import logo from "@/assets/nonno-logo.webp";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "El Nonno — Sistema de ventas" },
      {
        name: "description",
        content: "Sistema de ventas, inventario y caja de Inversiones El Nonno, C.A.",
      },
      { property: "og:title", content: "El Nonno — Sistema de ventas" },
      {
        property: "og:description",
        content: "Sistema de ventas, inventario y caja de Inversiones El Nonno, C.A.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

function Index() {
  const navigate = useNavigate();
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    let settled = false;
    const go = (to: "/inicio" | "/auth") => {
      if (settled) return;
      settled = true;
      navigate({ to, replace: true });
    };

    const slowTimer = setTimeout(() => setSlow(true), 1500);
    const fallbackTimer = setTimeout(() => go("/auth"), 3500);

    getUnifiedAuthUser()
      .then((user) => go(user ? "/inicio" : "/auth"))
      .catch(() => go("/auth"));

    return () => {
      settled = true;
      clearTimeout(slowTimer);
      clearTimeout(fallbackTimer);
    };
  }, [navigate]);

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-sidebar text-sidebar-foreground">
      <img src={logo} alt="El Nonno" className="h-24 w-24 animate-pulse rounded-full" />
      <p className="font-display text-3xl font-extrabold uppercase tracking-wide text-sidebar-primary">
        El Nonno
      </p>
      {slow && (
        <Link
          to="/auth"
          className="mt-2 rounded-lg border border-sidebar-border px-4 py-2 text-xs font-semibold text-sidebar-foreground hover:bg-sidebar-accent"
        >
          Continuar al acceso →
        </Link>
      )}
    </div>
  );
}
