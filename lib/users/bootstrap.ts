import type { Session } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/server";
import { encryptToken } from "@/lib/crypto/tokens";

/**
 * Default skeleton for users.memory_md. The first three sections are
 * agent-writable via the update_memory tool; "Recent activity" is reserved
 * for the server-side checkpointing pipeline (Slice 3) and must not be
 * modified by the agent.
 *
 * Kept in sync with the DEFAULT clause on public.users.memory_md so that
 * a row inserted by either path gets the same skeleton.
 *
 * Exported so the defensive backfill in lib/users/ensure.ts produces a
 * row identical to the OAuth-callback path.
 */
export const MEMORY_MD_SKELETON =
  "# Profile\n\n# Vendor preferences\n\n# Active deals\n\n# Recent activity\n";

interface GoogleTokensBlob {
  access_token: string;
  refresh_token: string | null;
  /** ISO 8601 timestamp; null if Google didn't include expiry. */
  expires_at: string | null;
}

/**
 * On a successful OAuth callback, persist the Google provider tokens to
 * public.users (encrypted at the application layer) and ensure the row
 * exists with the memory.md skeleton.
 *
 * Two-step instead of upsert:
 *   - First sign-in:    INSERT with email + encrypted tokens + skeleton.
 *   - Subsequent:       UPDATE email + encrypted tokens, leave memory_md
 *                       alone so we don't blow away the user's accumulated
 *                       agent memory.
 *
 * Edge case: Google only returns provider_refresh_token on the *first*
 * authorization OR when prompt=consent forces a re-consent. We force
 * prompt=consent in /login so this should be reliable, but we log a
 * warning if it's missing so the issue surfaces during dev rather than
 * later when token refresh starts failing in Slice 4.
 */
export async function bootstrapUserFromSession(session: Session): Promise<void> {
  const userId = session.user.id;
  const email = session.user.email;
  if (!email) {
    throw new Error(
      "OAuth session is missing user email; cannot bootstrap user row.",
    );
  }

  const accessToken = session.provider_token;
  const refreshToken = session.provider_refresh_token;

  if (!accessToken) {
    console.warn(
      `[bootstrap] No provider_token on session for user ${userId}. ` +
        "Google API calls will fail until the user signs in again.",
    );
  }

  if (!refreshToken) {
    console.warn(
      `[bootstrap] No provider_refresh_token for user ${userId}. ` +
        "Without it we can't refresh the access token after expiry; access " +
        "will silently break in ~1 hour. Verify access_type=offline + " +
        "prompt=consent are set on signInWithOAuth.",
    );
  }

  const tokensBlob: GoogleTokensBlob = {
    access_token: accessToken ?? "",
    refresh_token: refreshToken ?? null,
    expires_at: session.expires_at
      ? new Date(session.expires_at * 1000).toISOString()
      : null,
  };

  const encrypted = encryptToken(JSON.stringify(tokensBlob));

  const supabase = createServiceClient();

  const { data: existing, error: selectError } = await supabase
    .from("users")
    .select("id")
    .eq("id", userId)
    .maybeSingle();

  if (selectError) {
    throw new Error(`Failed to look up user row: ${selectError.message}`);
  }

  if (existing) {
    const { error: updateError } = await supabase
      .from("users")
      .update({ email, google_tokens: encrypted })
      .eq("id", userId);
    if (updateError) {
      throw new Error(
        `Failed to update user tokens: ${updateError.message}`,
      );
    }
    return;
  }

  const { error: insertError } = await supabase.from("users").insert({
    id: userId,
    email,
    google_tokens: encrypted,
    memory_md: MEMORY_MD_SKELETON,
  });

  if (insertError) {
    throw new Error(
      `Failed to insert user row on first sign-in: ${insertError.message}`,
    );
  }
}
