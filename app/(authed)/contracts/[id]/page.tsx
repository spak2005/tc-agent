import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createContractDownloadUrl } from "@/lib/contracts/storage";
import { classifyExtraction } from "@/lib/contracts/schema";
import { ExtractedContractPanel } from "./ExtractedContractPanel";
import { RetryExtractionButton } from "./RetryExtractionButton";
import { StartChatButton } from "./StartChatButton";

const idSchema = z.string().uuid();

/**
 * Per-contract detail page. Slice 2 deliverable: a clean read-only
 * surface for what the AI extracted from a uploaded TREC 1-4 PDF.
 *
 * This commit adds the scaffold:
 *   - load the row (RLS scopes to user, so a leaked id from another
 *     user's URL just 404s here),
 *   - mint a 5-minute signed URL for the original PDF,
 *   - show the page header + "Download PDF" + "Back to dashboard",
 *   - branch on classifyExtraction(extracted_json) and render
 *     placeholder content for each state.
 *
 * The full ExtractedContractPanel lands in commit 13. The retry-on-
 * failure UI lands in commit 14.
 */
export default async function ContractPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: rawId } = await params;
  const parsedId = idSchema.safeParse(rawId);
  if (!parsedId.success) {
    notFound();
  }
  const contractId = parsedId.data;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/login");
  }

  const { data: contract, error } = await supabase
    .from("contracts")
    .select("id, pdf_url, extracted_json, created_at")
    .eq("id", contractId)
    .maybeSingle();

  if (error) {
    console.error("[contracts/[id]] select failed:", error);
  }
  if (!contract) {
    notFound();
  }

  const downloadUrl = await createContractDownloadUrl(
    supabase,
    user.id,
    contract.id,
  );
  const state = classifyExtraction(contract.extracted_json);

  return (
    <section className="mx-auto w-full max-w-3xl px-6 py-10">
      <div className="flex items-center justify-between gap-4">
        <Link
          href="/dashboard"
          className="text-xs font-medium text-zinc-600 transition hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-50"
        >
          ← Back to dashboard
        </Link>
        <div className="flex items-center gap-2">
          {downloadUrl && (
            <a
              href={downloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-black/10 bg-white px-2.5 py-1 text-xs font-medium text-zinc-900 transition hover:bg-zinc-50 dark:border-white/15 dark:bg-zinc-900 dark:text-zinc-50 dark:hover:bg-zinc-800"
            >
              Download PDF
            </a>
          )}
          {state.kind === "ready" && <StartChatButton contractId={contract.id} />}
        </div>
      </div>

      <h1 className="mt-6 text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
        Contract
      </h1>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
        Uploaded {formatDate(contract.created_at)} ·{" "}
        <span className="font-mono">{contract.id.slice(0, 8)}…</span>
      </p>

      <div className="mt-8">
        {state.kind === "pending" && (
          <PendingPanel />
        )}
        {state.kind === "ready" && (
          <>
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              Extracted from contract
            </h2>
            <ExtractedContractPanel data={state.data} />
          </>
        )}
        {state.kind === "failed" && (
          <FailedPanel
            contractId={contract.id}
            error={state.error}
            failedAt={state.failedAt}
          />
        )}
      </div>
    </section>
  );
}

function PendingPanel() {
  return (
    <div className="rounded-lg border border-dashed border-black/15 bg-white p-8 dark:border-white/15 dark:bg-zinc-950">
      <p className="text-sm font-medium text-zinc-900 dark:text-zinc-50">
        Still reading your contract
      </p>
      <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
        Extraction normally completes during upload. If you&apos;re seeing this
        for more than a minute, the upload likely failed midway — head back
        to the dashboard and try again.
      </p>
    </div>
  );
}

function FailedPanel({
  contractId,
  error,
  failedAt,
}: {
  contractId: string;
  error: string;
  failedAt: string;
}) {
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-5 dark:border-red-900/40 dark:bg-red-950/30">
      <p className="text-sm font-medium text-red-900 dark:text-red-200">
        Extraction failed
      </p>
      <p className="mt-1 text-xs text-red-700 dark:text-red-300">
        {formatFailureTimestamp(failedAt)}
      </p>
      <p className="mt-3 break-words font-mono text-xs text-red-800 dark:text-red-300">
        {error}
      </p>
      <RetryExtractionButton contractId={contractId} />
    </div>
  );
}

function formatFailureTimestamp(iso: string): string {
  try {
    return `Last attempt ${new Date(iso).toLocaleString()}`;
  } catch {
    return `Last attempt ${iso}`;
  }
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}
