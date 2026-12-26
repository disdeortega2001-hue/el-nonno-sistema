import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/por-pagar")({
  beforeLoad: () => {
    throw redirect({
      to: "/compras",
      search: { tab: "por-pagar" },
      replace: true,
    });
  },
});
