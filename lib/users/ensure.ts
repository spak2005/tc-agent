import { createServiceClient } from "@/lib/supabase/server";
import { MEMORY_MD_SKELETON } from "@/lib/users/bootstrap";

/**
 * Defensive safety net that guarantees a public.users row exists for
 * `userId` before any code path tries to insert into a child table
 * with a foreign key to public.users.id (contracts, chats, messages,
 * actions, …).
 *
 * The primary path is bootstrapUserFromSession in the OAuth callback
 * — under normal operation this function performs a single SELECT and
 * returns. It only has to backfill in edge cases:
 *   - the user signed in before bootstrapUserFromSession existed,
 *   - the OAuth callback failed silently mid-flight,
 *   - a manual SQL change deleted the row.
 *
 * Uses the service-role client because there is intentionally no
 * INSERT RLS policy on public.users (omitting it prevents authenticated
 * users from creating rows for arbitrary auth.uid values). Restricting
 * the INSERT here to `id = userId` is what keeps the safety net safe.
 *
 * Notes:
 *   - We do NOT write google_tokens here. Without an OAuth callback we
 *     have no fresh provider tokens to encrypt, and overwriting an
 *     existing row's tokens with NULL would break Google API access.
 *     A user who lands on this backfill path can chat against the
 *     contract right away, but they'll need to sign out and back in
 *     before any feature that talks to Google (Slice 4+) works.
 *   - We do NOT replace ensureMemorySkeleton — that function is
 *     downstream of this one. ensureUserRow guarantees the row;
 *     ensureMemorySkeleton guarantees the canonical sections inside
 *     memory_md given the row exists.
 */
export async function ensureUserRow(
  userId: string,
  email: string | null | undefined,
): Promise<void> {
  const supabase = createServiceClient();

  const { data: existing, error: selectError } = await supabase
    .from("users")
    .select("id")
    .eq("id", userId)
    .maybeSingle();

  if (selectError) {
    throw new Error(
      `[ensureUserRow] failed to look up user row: ${selectError.message}`,
    );
  }

  if (existing) return;

  if (!email) {
    throw new Error(
      `[ensureUserRow] cannot backfill public.users row for ${userId}: ` +
        "session is missing email. The user must sign in again so the " +
        "OAuth callback can run bootstrapUserFromSession.",
    );
  }

  console.warn(
    `[ensureUserRow] Backfilling missing public.users row for ${userId}. ` +
      "This is a safety-net path — bootstrapUserFromSession should have " +
      "run on OAuth callback. The user may need to sign out and back in " +
      "to refresh their Google provider tokens.",
  );

  const { error: insertError } = await supabase.from("users").insert({
    id: userId,
    email,
    google_tokens: null,
    memory_md: MEMORY_MD_SKELETON,
  });

  if (insertError) {
    // 23505 (unique_violation) means a concurrent request beat us to
    // the INSERT — that's fine, the row exists now.
    if (insertError.code === "23505") return;
    throw new Error(
      `[ensureUserRow] failed to backfill public.users row: ${insertError.message}`,
    );
  }
}
