import { createFileRoute, redirect } from "@tanstack/react-router";
import { fallback, zodValidator } from "@tanstack/zod-adapter";
import { z } from "zod";

const invSearchSchema = z.object({
  tab: fallback(z.enum(["catalogo", "carga", "movimientos", "vencimientos"]), "catalogo").default(
    "catalogo",
  ),
});

export const Route = createFileRoute("/_authenticated/inventario")({
  validateSearch: zodValidator(invSearchSchema),
  beforeLoad: ({ search }) => {
    throw redirect({
      to: "/productos",
      search: { tab: search.tab },
      replace: true,
    });
  },
});
