# El Nonno — Sistema de ventas

Punto de venta, inventario, caja y cuentas por cobrar de **Inversiones El Nonno, C.A.**

Módulos: inicio, mostrador, ventas (cotizaciones, pedidos, facturas), por cobrar, caja del día,
productos y lista de precios, inventario, compras, clientes, personal, reportes y configuración.

## Requisitos

- [Bun](https://bun.sh) 1.x (el proyecto usa `bun.lock`)
- Node.js 20 o superior (lo usa Vite y Vitest)

## Instalación y uso

```sh
bun install --frozen-lockfile
bun run dev        # servidor de desarrollo en http://localhost:3000
```

Otros comandos:

| Comando | Qué hace |
| --- | --- |
| `bun run build` | Compila la app para producción en `.output/` |
| `bun run start` | Sirve el build generado (`node .output/server/index.mjs`) |
| `bun run test` | Corre las pruebas unitarias (Vitest) |
| `bun run lint` | Revisa el código con ESLint |
| `bun run format` | Formatea con Prettier |

## Backend de datos

La app elige su backend según la configuración disponible:

1. **Firebase (Firestore)**: se activa con `firebase-applet-config.json`, que ya viene en el repositorio.
   Es el modo de nube por defecto.
2. **Supabase**: se activa si defines `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY`.
   Copia `.env.example` a `.env` y completa los valores.
3. **Local**: si no hay ninguno de los dos, los datos se guardan en el navegador (solo para pruebas).

Las claves de servicio (`SUPABASE_SERVICE_ROLE_KEY`, `LOVABLE_CRON_SECRET`) nunca deben ir en el código
ni en variables `VITE_*`, porque el navegador las vería.

## Estructura

```
src/routes/          Páginas (rutas por archivo, TanStack Router). Las de _authenticated/ requieren sesión.
src/components/app/  Componentes propios del negocio (diálogos, selectores, íconos)
src/components/ui/   Componentes base (shadcn/ui sobre Radix)
src/lib/             Lógica: datos, precios, impresión, importación CSV, autenticación
src/test/            Pruebas
drizzle/             Esquema de base de datos (Lovable)
firestore.rules      Reglas de seguridad de Firestore
```

## Notas para desarrollo

- `src/routeTree.gen.ts` se genera automáticamente al compilar; no se edita a mano.
- Los archivos de `drizzle/` y `supabase/migrations/` se cambian desde Lovable.
- Este proyecto está conectado a [Lovable](https://lovable.dev); los cambios que subas a `main` se sincronizan allí.
