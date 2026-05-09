import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ensureUserRow } from "@/lib/users/ensure";
import { extractContract } from "@/lib/contracts/extract";
import { downloadContractPdf } from "@/lib/contracts/storage";
import {
  classifyExtraction,
  type ExtractionError,
  type TrecContract,
} from "@/lib/contracts/schema";

export const maxDuration = 60;
export const runtime = "nodejs";

const idSchema = z.string().uuid();

type ResponseBody =
  | {
      id: string;
      status: "ready" | "failed";
      error?: string;
    }
  | { error: string };

/**
 * Retry a failed extraction. Backs the "Try again" button on the
 * contract page.
 *
 * Per the slice brief, re-extracting a successful contract is OUT
 * of scope for V1 — this route refuses (409) if extracted_json
 * already holds a valid TrecContract. Only `pending` (NULL) and
 * `failed` (sentinel) rows can be re-extracted.
 *
 * Flow mirrors POST /api/contracts but starts from an existing row
 * instead of creating one:
 *
 *   1. AuthN + UUID validation.
 *   2. SELECT the row scoped to the user (RLS does this for free).
 *      404 if not found.
 *   3. classifyExtraction() on the existing extracted_json.
 *      Refuse (409) if already "ready".
 *   4. Download PDF, run extractContract, persist result.
 *   5. Return 200 { id, status }.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse<ResponseBody>> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  // Safety net: guarantee public.users row exists. In practice a row
  // already does — the contract row we're re-extracting has a FK to
  // users.id and could not have been created without it — but calling
  // ensureUserRow here keeps every authed write path uniform and is
  // a single cheap SELECT in the steady state.
  try {
    await ensureUserRow(user.id, user.email);
  } catch (err) {
    console.error(
      "[POST /api/contracts/[id]/extract] ensureUserRow failed:",
      err,
    );
    return NextResponse.json(
      { error: "Could not initialise user record" },
      { status: 500 },
    );
  }

  const { id: rawId } = await params;
  const parsedId = idSchema.safeParse(rawId);
  if (!parsedId.success) {
    return NextResponse.json(
      { error: "Contract id must be a UUID" },
      { status: 400 },
    );
  }
  const contractId = parsedId.data;

  const { data: row, error: selectError } = await supabase
    .from("contracts")
    .select("id, extracted_json")
    .eq("id", contractId)
    .maybeSingle();
  if (selectError) {
    console.error(
      "[POST /api/contracts/[id]/extract] select failed:",
      selectError,
    );
    return NextResponse.json(
      { error: "Could not load contract" },
      { status: 500 },
    );
  }
  if (!row) {
    return NextResponse.json(
      { error: "Contract not found" },
      { status: 404 },
    );
  }

  const state = classifyExtraction(row.extracted_json);
  if (state.kind === "ready") {
    return NextResponse.json(
      {
        error:
          "This contract has already been extracted successfully. " +
          "Re-extracting an existing contract is out of scope for V1.",
      },
      { status: 409 },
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
      "[POST /api/contracts/[id]/extract] update failed:",
      updateError,
    );
    return await persistFailure(
      supabase,
      contractId,
      `Extraction succeeded but persistence failed: ${updateError.message}`,
    );
  }

  return NextResponse.json({ id: contractId, status: "ready" }, { status: 200 });
}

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
      "[POST /api/contracts/[id]/extract] could not persist failure sentinel:",
      updateError,
    );
  }
  return NextResponse.json(
    { id: contractId, status: "failed", error: errorMessage },
    { status: 200 },
  );
}
