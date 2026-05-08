"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { CONTRACTS_BUCKET, contractPdfPath } from "@/lib/contracts/storage";

/** Hard cap on uploaded PDF size, mirroring the bucket-level limit set
 *  in supabase/migrations/0006_contracts_storage.sql. We check here
 *  too so users get an immediate "too large" message instead of a
 *  cryptic Storage rejection 30 MB into a slow upload. */
const MAX_PDF_BYTES = 25 * 1024 * 1024;

const ACCEPTED_MIME = "application/pdf";

/** Discriminated union for the modal phase. Mapping each phase to a
 *  separate variant keeps the JSX honest about what data exists when
 *  (e.g., `error` only on "error", `progressLabel` only on the busy
 *  states). */
type Phase =
  | { kind: "idle" }
  | { kind: "uploading"; filename: string }
  | { kind: "extracting"; filename: string }
  | { kind: "error"; message: string };

interface Props {
  /** Authenticated user's UUID. Passed in from the server-rendered
   *  parent so we don't need a separate client-side getUser() round
   *  trip. */
  userId: string;
}

/**
 * "Upload contract" affordance + modal that handles the full upload
 * pipeline:
 *
 *   1. Pick a file (PDF only, ≤25 MB).
 *   2. Generate a contract id (crypto.randomUUID) and PUT the bytes
 *      to Supabase Storage at `<userId>/<id>.pdf` directly from the
 *      browser.
 *
 *      We upload browser→Storage rather than browser→our API because
 *      Vercel Hobby caps Serverless request bodies at 4.5 MB, well
 *      under the 25 MB PDF ceiling. RLS on the `contracts` bucket
 *      restricts uploads to the user's own folder, so this is safe.
 *
 *   3. POST /api/contracts with `{ contract_id }`. The server inserts
 *      the row, runs Sonnet 4.5 extraction synchronously (10–30 s),
 *      and returns once extracted_json is committed.
 *
 *   4. Navigate to /contracts/[id]. The destination page reads
 *      extracted_json on render — no polling needed.
 *
 * Failure UX is intentionally minimal for V1: any error short-circuits
 * to a modal "Upload failed" view with a Try again button that resets
 * to idle. The retry on the contract page covers the post-upload
 * extraction-failed case separately.
 */
export function UploadContractButton({ userId }: Props) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [, startNavigation] = useTransition();

  function openPicker() {
    fileInputRef.current?.click();
  }

  function reset() {
    setPhase({ kind: "idle" });
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleFile(file: File) {
    if (file.type !== ACCEPTED_MIME) {
      setPhase({
        kind: "error",
        message: "That file isn't a PDF. Please pick a .pdf file.",
      });
      return;
    }
    if (file.size > MAX_PDF_BYTES) {
      const mb = (file.size / 1024 / 1024).toFixed(1);
      setPhase({
        kind: "error",
        message: `That PDF is ${mb} MB, which is over the 25 MB limit. Try compressing it first.`,
      });
      return;
    }

    const contractId = crypto.randomUUID();
    setPhase({ kind: "uploading", filename: file.name });

    const supabase = createClient();
    const { error: uploadError } = await supabase.storage
      .from(CONTRACTS_BUCKET)
      .upload(contractPdfPath(userId, contractId), file, {
        contentType: ACCEPTED_MIME,
        upsert: false,
      });
    if (uploadError) {
      setPhase({
        kind: "error",
        message: `Couldn't upload the PDF: ${uploadError.message}`,
      });
      return;
    }

    setPhase({ kind: "extracting", filename: file.name });

    let response: Response;
    try {
      response = await fetch("/api/contracts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contract_id: contractId }),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setPhase({
        kind: "error",
        message: `Couldn't reach the server to start extraction: ${message}`,
      });
      return;
    }

    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      setPhase({
        kind: "error",
        message:
          body.error ?? `Server returned ${response.status} starting extraction`,
      });
      return;
    }

    // Whether extraction itself succeeded or failed, the row exists now
    // and the contract page knows how to render either state. Navigate
    // and let that page handle retry if needed.
    startNavigation(() => {
      router.push(`/contracts/${contractId}`);
      router.refresh();
    });
  }

  const isBusy = phase.kind === "uploading" || phase.kind === "extracting";
  const isModalOpen = phase.kind !== "idle";

  return (
    <>
      <button
        type="button"
        onClick={openPicker}
        className="inline-flex items-center gap-2 rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-700 disabled:opacity-50 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
        disabled={isBusy}
      >
        Upload contract
      </button>
      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPTED_MIME}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleFile(file);
        }}
      />

      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-contract-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-md rounded-lg border border-black/10 bg-white p-6 shadow-xl dark:border-white/10 dark:bg-zinc-900">
            <h2
              id="upload-contract-title"
              className="text-base font-semibold tracking-tight text-zinc-900 dark:text-zinc-50"
            >
              {phase.kind === "uploading" && "Uploading PDF"}
              {phase.kind === "extracting" && "Reading your contract"}
              {phase.kind === "error" && "Upload failed"}
            </h2>

            {phase.kind === "uploading" && (
              <ModalBody filename={phase.filename}>
                Uploading the PDF to secure storage…
              </ModalBody>
            )}
            {phase.kind === "extracting" && (
              <ModalBody filename={phase.filename}>
                Pulling out parties, dates, financials, and contingencies.
                This usually takes 10–30 seconds — please don&apos;t close
                this tab.
              </ModalBody>
            )}
            {phase.kind === "error" && (
              <>
                <p className="mt-3 text-sm text-zinc-700 dark:text-zinc-300">
                  {phase.message}
                </p>
                <div className="mt-5 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={reset}
                    className="rounded-md border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-zinc-900 transition hover:bg-zinc-50 dark:border-white/15 dark:bg-zinc-900 dark:text-zinc-50 dark:hover:bg-zinc-800"
                  >
                    Try again
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function ModalBody({
  filename,
  children,
}: {
  filename: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <p className="mt-1 truncate text-xs text-zinc-500 dark:text-zinc-400">
        {filename}
      </p>
      <div className="mt-4 flex items-center gap-3">
        <Spinner />
        <p className="text-sm text-zinc-700 dark:text-zinc-300">{children}</p>
      </div>
    </>
  );
}

function Spinner() {
  return (
    <svg
      className="h-5 w-5 shrink-0 animate-spin text-zinc-500 dark:text-zinc-400"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="4"
      />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
      />
    </svg>
  );
}
