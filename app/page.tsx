import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/**
 * Root route is just a directional redirect:
 *   - signed in  → /dashboard
 *   - signed out → /login
 */
export default async function RootPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  redirect(user ? "/dashboard" : "/login");
}
