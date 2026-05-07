import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/**
 * Supabase client for Server Components, Route Handlers, and Server Actions.
 *
 * Reads/writes the Supabase session cookies via Next's cookies() store.
 * In RSC contexts, cookieStore.set() throws — that's expected and we swallow
 * the error here because the middleware (lib/supabase/middleware.ts) is
 * responsible for refreshing/persisting cookies on every request.
 */
export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Called from a Server Component — middleware will refresh
            // the user's session on the next request.
          }
        },
      },
    },
  );
}

/**
 * Service-role Supabase client. Bypasses RLS — use only in trusted server
 * contexts (e.g., the OAuth callback writing encrypted tokens to
 * public.users on first sign-in). Never import from a Client Component.
 */
export function createServiceClient() {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      cookies: {
        getAll() {
          return [];
        },
        setAll() {},
      },
    },
  );
}
