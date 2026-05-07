import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { bootstrapUserFromSession } from "@/lib/users/bootstrap";

/**
 * Google OAuth callback handler.
 *
 * Flow:
 *   1. Browser hits /login → Supabase signInWithOAuth → Google consent
 *   2. Google redirects to https://<project>.supabase.co/auth/v1/callback
 *      with the auth code; Supabase exchanges with Google and gets a
 *      session that includes provider_token + provider_refresh_token
 *   3. Supabase redirects here (the redirectTo we set in /login) with the
 *      auth code on this app's domain.
 *   4. exchangeCodeForSession persists the Supabase session cookie and
 *      yields the Google provider tokens.
 *   5. bootstrapUserFromSession encrypts the provider tokens and ensures
 *      a public.users row exists with the memory.md skeleton.
 *   6. Redirect to ?next=… (defaults to /dashboard).
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const errorDescription =
    url.searchParams.get("error_description") ?? url.searchParams.get("error");
  const next = url.searchParams.get("next") ?? "/dashboard";

  if (errorDescription) {
    return NextResponse.redirect(
      buildErrorRedirect(url.origin, errorDescription),
    );
  }

  if (!code) {
    return NextResponse.redirect(
      buildErrorRedirect(url.origin, "Missing auth code"),
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    return NextResponse.redirect(
      buildErrorRedirect(url.origin, error.message),
    );
  }

  if (!data.session) {
    return NextResponse.redirect(
      buildErrorRedirect(url.origin, "No session returned after code exchange"),
    );
  }

  try {
    await bootstrapUserFromSession(data.session);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Bootstrap failed";
    console.error("[auth/callback] bootstrap failed:", message);
    return NextResponse.redirect(buildErrorRedirect(url.origin, message));
  }

  return NextResponse.redirect(new URL(next, url.origin));
}

function buildErrorRedirect(origin: string, message: string): URL {
  const target = new URL("/login", origin);
  target.searchParams.set("error", message);
  return target;
}
