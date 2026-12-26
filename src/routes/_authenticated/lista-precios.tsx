import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/lista-precios")({
  beforeLoad: () => {
    throw redirect({
      to: "/productos",
      search: { tab: "lista-precios" },
      replace: true,
    });
  },
});
