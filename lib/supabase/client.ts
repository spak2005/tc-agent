import { createBrowserClient } from "@supabase/ssr";

/**
 * Supabase client for use in Client Components and other browser contexts.
 *
 * Reads cookies via the browser's document.cookie. Pair with the server
 * client (lib/supabase/server.ts) and middleware (lib/supabase/middleware.ts)
 * so a single session works seamlessly across RSC, route handlers, server
 * actions, and the browser.
 */
export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}
