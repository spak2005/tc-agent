import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Storage layout helpers for the private `contracts` bucket created in
 * supabase/migrations/0006_contracts_storage.sql.
 *
 * Layout: every PDF lives at `<user_id>/<contract_id>.pdf`.
 *
 *   - The leading `<user_id>/` segment is what the bucket's RLS policies
 *     compare against (storage.foldername(name)[1] = auth.uid()::text),
 *     so this convention is load-bearing — do not change without also
 *     editing the SQL policies.
 *   - One PDF per contract row keeps lookups deterministic (no need to
 *     persist a separate object name; we always know where the bytes
 *     live given the contract id).
 */
export const CONTRACTS_BUCKET = "contracts";

/** Build the bucket-relative path for a contract's PDF. */
export function contractPdfPath(userId: string, contractId: string): string {
  return `${userId}/${contractId}.pdf`;
}

/**
 * Default lifetime for a download signed URL. Five minutes is plenty
 * for the user to click through and the browser to fetch the PDF, but
 * short enough that a copied link is useless if it leaks.
 */
const DEFAULT_SIGNED_URL_TTL_SECONDS = 60 * 5;

/**
 * Mint a short-lived signed URL for a contract PDF. Works with either
 * a service-role client (server-side, RLS bypassed) or a user-scoped
 * client (RLS enforced — the user can only sign URLs for their own
 * objects, which is what we want when this is called from a route
 * handler running under the user's session).
 *
 * Returns null if Supabase Storage rejects the request — caller decides
 * how to surface the error (most call sites just hide the download
 * link and log).
 */
export async function createContractDownloadUrl(
  supabase: SupabaseClient,
  userId: string,
  contractId: string,
  ttlSeconds: number = DEFAULT_SIGNED_URL_TTL_SECONDS,
): Promise<string | null> {
  const { data, error } = await supabase.storage
    .from(CONTRACTS_BUCKET)
    .createSignedUrl(contractPdfPath(userId, contractId), ttlSeconds);
  if (error || !data) {
    console.error(
      `[storage] createSignedUrl failed for ${userId}/${contractId}.pdf:`,
      error,
    );
    return null;
  }
  return data.signedUrl;
}

/**
 * Server-side download of a contract PDF as raw bytes, for handing to
 * the LLM extraction call. Caller must use a client with permission to
 * read the object (service-role, or a user-scoped client whose session
 * matches `userId`).
 *
 * Throws on any failure — the API route turns the throw into a 5xx +
 * an `_error` row on contracts.
 */
export async function downloadContractPdf(
  supabase: SupabaseClient,
  userId: string,
  contractId: string,
): Promise<Uint8Array> {
  const { data, error } = await supabase.storage
    .from(CONTRACTS_BUCKET)
    .download(contractPdfPath(userId, contractId));
  if (error || !data) {
    throw new Error(
      `Failed to download ${contractPdfPath(userId, contractId)} from ` +
        `Storage: ${error?.message ?? "no data returned"}`,
    );
  }
  const buffer = await data.arrayBuffer();
  return new Uint8Array(buffer);
}
