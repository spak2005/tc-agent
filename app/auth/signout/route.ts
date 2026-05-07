import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Sign-out handler.
 *
 * Called from a <form method="POST"> in the dashboard header so it works
 * without JavaScript and uses Next's same-origin form-submission protection
 * (no CSRF token needed since Supabase auth cookies are SameSite=Lax).
 *
 * supabase.auth.signOut() clears the session cookie. We then redirect to
 * /login. GET is also wired so visiting /auth/signout directly works in
 * dev — handy for nuking a stuck session.
 */
async function handle(request: NextRequest) {
  const supabase = await createClient();
  await supabase.auth.signOut();

  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const POST = handle;
export const GET = handle;
