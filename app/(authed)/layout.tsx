import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/**
 * Shared shell for every authenticated route. The (authed) folder is a
 * Next.js route group: it groups routes for layout purposes without
 * affecting their URLs, so /dashboard, /contracts/[id], and any future
 * authed route all render inside this header + auth gate.
 *
 * Auth boundary: this layout is THE gate. Every (authed) page runs the
 * `getUser` check below before rendering. The middleware redirect for
 * /dashboard etc. is a courtesy that avoids a flash of "loading" for
 * unauthenticated users — it is not the security boundary.
 *
 * Renders a thin top bar with the user's email and a sign-out form
 * (POST so it works without JS).
 */
export default async function AuthedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  return (
    <div className="flex min-h-svh flex-col bg-zinc-50 dark:bg-black">
      <header className="border-b border-black/10 bg-white dark:border-white/10 dark:bg-zinc-950">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between px-6 py-3">
          <div className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            tc-agent
          </div>
          <div className="flex items-center gap-3 text-xs text-zinc-600 dark:text-zinc-400">
            <span className="hidden sm:inline">{user.email}</span>
            <form action="/auth/signout" method="post">
              <button
                type="submit"
                className="rounded-md border border-black/10 bg-white px-2.5 py-1 font-medium text-zinc-900 transition hover:bg-zinc-50 dark:border-white/15 dark:bg-zinc-900 dark:text-zinc-50 dark:hover:bg-zinc-800"
              >
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="flex-1">{children}</main>
    </div>
  );
}
