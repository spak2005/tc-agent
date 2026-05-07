import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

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
 *      yields the Google provider tokens to us.
 *   5. (Slice 1, Commit 16 will plug in here) — encrypt the provider
 *      tokens and upsert into public.users.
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
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    return NextResponse.redirect(
      buildErrorRedirect(url.origin, error.message),
    );
  }

  return NextResponse.redirect(new URL(next, url.origin));
}

function buildErrorRedirect(origin: string, message: string): URL {
  const target = new URL("/login", origin);
  target.searchParams.set("error", message);
  return target;
}
