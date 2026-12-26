import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/por-cobrar")({
  beforeLoad: () => {
    throw redirect({
      to: "/ventas",
      search: { tab: "por-cobrar" },
      replace: true,
    });
  },
});
