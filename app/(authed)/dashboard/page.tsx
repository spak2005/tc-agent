import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/**
 * Authenticated landing page.
 *
 * Slice 1 scope is intentionally minimal: confirm we're signed in by
 * showing the user's email. Future slices will replace this with the
 * contracts list, upload affordance, and chat surface.
 *
 * Middleware (lib/supabase/middleware.ts) guards this route, but we double
 * up here in case middleware is bypassed or the session expires between
 * cookie read and render.
 */
export default async function DashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  return (
    <section className="mx-auto w-full max-w-3xl px-6 py-12">
      <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
        Welcome
      </h1>
      <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
        Signed in as{" "}
        <span className="font-medium text-zinc-900 dark:text-zinc-50">
          {user.email}
        </span>
        .
      </p>
      <p className="mt-8 text-sm text-zinc-500 dark:text-zinc-500">
        Contracts and chat will land here in upcoming slices.
      </p>
    </section>
  );
}
