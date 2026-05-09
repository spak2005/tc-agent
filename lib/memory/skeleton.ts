import { createServiceClient } from "@/lib/supabase/server";

/**
 * The four top-level sections every users.memory_md row must carry.
 * Order matches the seed in supabase/migrations/0001_users.sql and the
 * INSERT in lib/users/bootstrap.ts so that a row created by either path
 * looks identical.
 */
const REQUIRED_SECTIONS = [
  "Profile",
  "Vendor preferences",
  "Active deals",
  "Recent activity",
] as const;

/**
 * Build a fresh skeleton string with empty bodies under every required
 * header. This is what new users get on first sign-in; ensureMemorySkeleton
 * also falls back to it if the row is somehow empty.
 */
function buildSkeleton(): string {
  return REQUIRED_SECTIONS.map((name) => `# ${name}\n`).join("\n") + "";
}

/**
 * Defensive idempotent repair for users.memory_md. Slice 1 already seeds
 * the four headers on first sign-in, so under normal operation this is a
 * no-op. It exists for the rare case where the row was trampled (manual
 * SQL edit, partially-failed migration, etc.) — the chat checkpointing
 * pipeline relies on `# Recent activity` existing, so we make sure of it
 * before the first chat turn rather than discovering the breakage in
 * production.
 *
 * Behaviour:
 *   - missing row              → no-op (bootstrap is responsible).
 *   - row exists, all headers  → no UPDATE, returns memoryMd unchanged.
 *   - row exists, some missing → UPDATE with the original content
 *                                 preserved verbatim and any missing
 *                                 headers appended in canonical order
 *                                 with empty bodies.
 *   - row exists, empty value  → UPDATE with the canonical skeleton.
 *
 * Uses the service-role client so we can repair the row even when called
 * from a context that doesn't have the user's session cookie. Safe
 * because we restrict the UPDATE to `id = userId`.
 */
export async function ensureMemorySkeleton(userId: string): Promise<void> {
  const supabase = createServiceClient();

  const { data, error } = await supabase
    .from("users")
    .select("memory_md")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    console.error(
      `[ensureMemorySkeleton] could not load users.memory_md for ${userId}:`,
      error,
    );
    return;
  }
  if (!data) return;

  const current = (data.memory_md ?? "") as string;

  if (current.trim().length === 0) {
    const { error: updateError } = await supabase
      .from("users")
      .update({ memory_md: buildSkeleton() })
      .eq("id", userId);
    if (updateError) {
      console.error(
        `[ensureMemorySkeleton] failed to seed empty memory_md for ${userId}:`,
        updateError,
      );
    }
    return;
  }

  const missing = REQUIRED_SECTIONS.filter(
    (name) => !sectionHeaderPresent(current, name),
  );
  if (missing.length === 0) return;

  // Preserve everything we already have. Just append empty headers for
  // anything missing, in canonical order.
  const trimmed = current.endsWith("\n") ? current : current + "\n";
  const additions = missing.map((name) => `\n# ${name}\n`).join("");
  const next = trimmed + additions;

  const { error: updateError } = await supabase
    .from("users")
    .update({ memory_md: next })
    .eq("id", userId);
  if (updateError) {
    console.error(
      `[ensureMemorySkeleton] failed to repair memory_md for ${userId}:`,
      updateError,
    );
  }
}

function sectionHeaderPresent(md: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^# ${escaped}\\s*$`, "m").test(md);
}
