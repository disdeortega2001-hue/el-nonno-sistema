import { createFileRoute } from "@tanstack/react-router";
import { CatalogoProductos } from "@/components/app/CatalogoProductos";
import { ensureAll, pageHead, RouteError, RouteNotFound } from "@/components/app/route-bits";
import { categoriesQuery, meQuery, productsQuery, salesDocsQuery, settingsQuery } from "@/lib/db";

export const Route = createFileRoute("/_authenticated/productos")({
  head: () =>
    pageHead("Productos", "Catálogo con precios al detal y al mayor, costos y presentaciones."),
  loader: ({ context }) =>
    ensureAll(context.queryClient, [
      settingsQuery,
      productsQuery,
      categoriesQuery,
      salesDocsQuery,
      meQuery,
    ]),
  component: Productos,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

function Productos() {
  return <CatalogoProductos />;
}
