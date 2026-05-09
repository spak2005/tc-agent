import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Routes that require an authenticated user. Anything starting with one of
 * these prefixes will redirect unauthenticated visitors to /login.
 *
 * Note: the (authed) layout is the actual security boundary — it runs
 * getUser() on every request and redirects on its own. This list is a
 * courtesy that avoids a flash of unstyled "loading" before the layout
 * runs. Keep it in sync with the routes under app/(authed)/.
 */
const PROTECTED_PREFIXES = ["/dashboard", "/contracts", "/chats"];

/**
 * Routes that should always be accessible without auth. Authenticated users
 * hitting /login are NOT auto-redirected here — leave that to the page
 * itself if needed, so the user can sign out / sign in as a different user
 * without bouncing.
 */
const PUBLIC_PREFIXES = ["/login", "/auth"];

/**
 * Refresh the Supabase session on every request and gate protected routes.
 *
 * Per the @supabase/ssr docs, calling supabase.auth.getUser() between the
 * createServerClient() call and returning the response is critical: it
 * forces a token refresh when needed and ensures the response carries the
 * updated cookies. Without it, sessions can fall out of sync and users
 * appear logged out after their access token expires.
 */
export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  const isPublic = PUBLIC_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  if (!user && isProtected && !isPublic) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/login";
    redirectUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(redirectUrl);
  }

  return supabaseResponse;
}
