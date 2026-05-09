import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ensureUserRow } from "@/lib/users/ensure";
import { extractContract } from "@/lib/contracts/extract";
import {
  CONTRACTS_BUCKET,
  contractPdfPath,
  downloadContractPdf,
} from "@/lib/contracts/storage";
import type {
  ExtractionError,
  TrecContract,
} from "@/lib/contracts/schema";

/**
 * Bump Vercel's per-route timeout to the Hobby maximum. extractContract
 * itself bounds the Anthropic call at 55s; the extra 5s here is for
 * the surrounding Storage download + Postgres writes.
 */
export const maxDuration = 60;

/** Force the Node.js runtime. The AI SDK + Anthropic provider rely on
 *  Node-specific APIs and don't run on Edge. */
export const runtime = "nodejs";

const requestSchema = z.object({
  /** UUID generated client-side. Must already point at an uploaded
   *  PDF in Storage at `<user_id>/<contract_id>.pdf`. */
  contract_id: z.string().uuid(),
});

type ResponseBody =
  | {
      id: string;
      status: "ready" | "failed";
      error?: string;
    }
  | { error: string };

/**
 * Create a contract row for a PDF the user has already uploaded to
 * Storage, then run TREC 1-4 extraction inline. Synchronous by design
 * — see the slice planning notes for why we don't use background jobs
 * on Vercel Hobby.
 *
 * Flow:
 *
 *   1. AuthN: getUser() under the user's session cookie. 401 if
 *      missing.
 *   2. Validate body: { contract_id: uuid }. 400 if malformed.
 *   3. Confirm Storage object exists at <user_id>/<contract_id>.pdf.
 *      Refuse to insert a row pointing at nothing.
 *   4. INSERT public.contracts row with extracted_json = NULL.
 *      Refuse 409 on duplicate key (caller should generate a fresh
 *      UUID per upload).
 *   5. Download the PDF bytes server-side and hand them to
 *      extractContract().
 *   6. UPDATE extracted_json with either the parsed object or the
 *      {_error, _failed_at} sentinel — never throws past this point.
 *   7. Return { id, status: "ready" | "failed" }. The client decides
 *      whether to navigate immediately or surface the error.
 */
export async function POST(req: Request): Promise<NextResponse<ResponseBody>> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  // Safety net: guarantee public.users row exists before we insert
  // into contracts (which has a FK to users.id). Normally a no-op
  // SELECT — bootstrapUserFromSession in the OAuth callback is the
  // primary path. See lib/users/ensure.ts.
  try {
    await ensureUserRow(user.id, user.email);
  } catch (err) {
    console.error("[POST /api/contracts] ensureUserRow failed:", err);
    return NextResponse.json(
      { error: "Could not initialise user record" },
      { status: 500 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "contract_id must be a UUID matching the uploaded PDF" },
      { status: 400 },
    );
  }
  const { contract_id: contractId } = parsed.data;

  // Verify the PDF exists. Storage doesn't have a cheap HEAD — use
  // list() against the parent folder filtered by the file name.
  const { data: listed, error: listError } = await supabase.storage
    .from(CONTRACTS_BUCKET)
    .list(user.id, { search: `${contractId}.pdf`, limit: 1 });
  if (listError) {
    console.error("[POST /api/contracts] storage.list failed:", listError);
    return NextResponse.json(
      { error: "Could not verify uploaded PDF" },
      { status: 500 },
    );
  }
  const found = (listed ?? []).some(
    (entry) => entry.name === `${contractId}.pdf`,
  );
  if (!found) {
    return NextResponse.json(
      {
        error:
          "No PDF found at the expected Storage path. Did the upload " +
          "complete before you called this route?",
      },
      { status: 404 },
    );
  }

  const pdfPath = contractPdfPath(user.id, contractId);

  const { error: insertError } = await supabase
    .from("contracts")
    .insert({
      id: contractId,
      user_id: user.id,
      pdf_url: pdfPath,
      extracted_json: null,
    });
  if (insertError) {
    // 23505 is unique_violation — the caller reused an id.
    if (insertError.code === "23505") {
      return NextResponse.json(
        { error: "A contract with that id already exists" },
        { status: 409 },
      );
    }
    console.error("[POST /api/contracts] insert failed:", insertError);
    return NextResponse.json(
      { error: "Could not create contract row" },
      { status: 500 },
    );
  }

  let pdfBytes: Uint8Array;
  try {
    pdfBytes = await downloadContractPdf(supabase, user.id, contractId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return await persistFailure(
      supabase,
      contractId,
      `Could not download PDF from Storage: ${message}`,
    );
  }

  const result = await extractContract(pdfBytes);

  if (!result.ok) {
    return await persistFailure(supabase, contractId, result.error);
  }

  const { error: updateError } = await supabase
    .from("contracts")
    .update({ extracted_json: result.data satisfies TrecContract })
    .eq("id", contractId);
  if (updateError) {
    console.error(
      "[POST /api/contracts] update extracted_json failed:",
      updateError,
    );
    // We have parsed data but couldn't persist it. Treat as failure so
    // the user gets a retry button rather than a silently empty page.
    return await persistFailure(
      supabase,
      contractId,
      `Extraction succeeded but persistence failed: ${updateError.message}`,
    );
  }

  return NextResponse.json({ id: contractId, status: "ready" }, { status: 201 });
}

/**
 * Write the {_error, _failed_at} sentinel into extracted_json and
 * return a 200 response describing the failure. We swallow any
 * secondary error from the UPDATE itself — the caller already knows
 * something went wrong; logging is enough.
 *
 * We deliberately return 200 (not 5xx): the upload flow succeeded,
 * the row exists, and the user has a retry path on the contract
 * page. A 5xx would make the client think nothing happened and
 * (probably) re-POST.
 */
async function persistFailure(
  supabase: Awaited<ReturnType<typeof createClient>>,
  contractId: string,
  errorMessage: string,
): Promise<NextResponse<ResponseBody>> {
  const sentinel: ExtractionError = {
    _error: errorMessage,
    _failed_at: new Date().toISOString(),
  };
  const { error: updateError } = await supabase
    .from("contracts")
    .update({ extracted_json: sentinel })
    .eq("id", contractId);
  if (updateError) {
    console.error(
      "[POST /api/contracts] could not even persist failure sentinel:",
      updateError,
    );
  }
  return NextResponse.json(
    { id: contractId, status: "failed", error: errorMessage },
    { status: 200 },
  );
}
