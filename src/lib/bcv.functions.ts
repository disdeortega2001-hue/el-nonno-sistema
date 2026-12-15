import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

const optionalSupabaseAuth = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const SUPABASE_URL = process.env["SUPABASE_URL"];
  const SUPABASE_PUBLISHABLE_KEY = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    return next();
  }

  const request = getRequest();
  const authHeader = request?.headers?.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new Error("Unauthorized: No authorization header provided");
  }
  const token = authHeader.replace("Bearer ", "");
  if (!token || token.split(".").length !== 3) {
    throw new Error("Unauthorized: Invalid token");
  }

  const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    global: {
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${token}`,
      },
    },
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await supabase.auth.getClaims(token);
  if (error || !data?.claims?.sub) {
    throw new Error("Unauthorized: Invalid token");
  }

  return next();
});

/** Official BCV dollar rate (promedio) from DolarApi Venezuela. */
export const fetchBcvRate = createServerFn({ method: "GET" })
  .middleware([optionalSupabaseAuth])
  .handler(async () => {
    try {
      const res = await fetch("https://ve.dolarapi.com/v1/dolares/oficial", {
        headers: { accept: "application/json" },
      });
      if (!res.ok)
        return {
          rate: null as number | null,
          date: null as string | null,
          error: "No se pudo consultar el BCV",
        };
      const j = (await res.json()) as { promedio?: number; fechaActualizacion?: string };
      if (!j.promedio || j.promedio <= 0)
        return { rate: null, date: null, error: "El BCV no devolvió una tasa" };
      return {
        rate: Number(j.promedio),
        date: j.fechaActualizacion ?? null,
        error: null as string | null,
      };
    } catch (e) {
      console.error("BCV fetch failed", e);
      return { rate: null, date: null, error: "No se pudo consultar el BCV" };
    }
  });
