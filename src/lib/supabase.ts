import { createMiddleware } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { supabase as cloudSupabase } from "@/integrations/supabase/client";
import { createLocalSupabaseClient } from "./local-supabase";

export function hasSupabaseConfig(): boolean {
  const url =
    import.meta.env["VITE_SUPABASE_URL"] ||
    (typeof process !== "undefined" ? process.env["SUPABASE_URL"] : undefined);
  const key =
    import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
    (typeof process !== "undefined" ? process.env["SUPABASE_PUBLISHABLE_KEY"] : undefined);
  return Boolean(url && key);
}

let _client: SupabaseClient<Database> | undefined;

function resolveClient(): SupabaseClient<Database> {
  if (!_client) {
    _client = hasSupabaseConfig() ? cloudSupabase : createLocalSupabaseClient();
  }
  return _client;
}

export const supabase = new Proxy({} as SupabaseClient<Database>, {
  get(_, prop, receiver) {
    return Reflect.get(resolveClient(), prop, receiver);
  },
});

export const attachOptionalSupabaseAuth = createMiddleware({ type: "function" }).client(
  async ({ next }) => {
    if (!hasSupabaseConfig()) {
      return next({ headers: {} });
    }
    const { data } = await resolveClient().auth.getSession();
    const token = data.session?.access_token;
    return next({
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  },
);
