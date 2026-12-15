import { createFileRoute, redirect } from "@tanstack/react-router";
import { getUnifiedAuthUser } from "@/lib/auth-bridge";
import { AppShell } from "@/components/app/AppShell";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const user = await getUnifiedAuthUser();
    if (!user) throw redirect({ to: "/auth" });
  },
  component: AppShell,
});
