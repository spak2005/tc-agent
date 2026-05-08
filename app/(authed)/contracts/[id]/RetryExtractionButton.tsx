"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

interface Props {
  contractId: string;
}

/**
 * "Try again" affordance on the failed-extraction view of
 * /contracts/[id]. POSTs /api/contracts/[id]/extract — the server
 * route re-downloads the PDF, re-runs Sonnet 4.5, and persists the
 * result (success object or fresh sentinel).
 *
 * On success we router.refresh() so the server component re-reads
 * extracted_json and renders either the panel (success) or a
 * fresh failure message. The button stays disabled during the
 * 10–30 s round trip and surfaces a one-line error if the request
 * itself fails to complete.
 */
export function RetryExtractionButton({ contractId }: Props) {
  const router = useRouter();
  const [isRetrying, setIsRetrying] = useState(false);
  const [transportError, setTransportError] = useState<string | null>(null);
  const [, startNavigation] = useTransition();

  async function retry() {
    setIsRetrying(true);
    setTransportError(null);
    try {
      const response = await fetch(
        `/api/contracts/${contractId}/extract`,
        { method: "POST" },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        setTransportError(
          body.error ?? `Server returned ${response.status}`,
        );
        setIsRetrying(false);
        return;
      }
      // Success or in-app failure both end with the row updated;
      // refresh to let the server component re-render.
      startNavigation(() => {
        router.refresh();
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setTransportError(`Couldn't reach the server: ${message}`);
    } finally {
      setIsRetrying(false);
    }
  }

  return (
    <div className="mt-4 flex items-center gap-3">
      <button
        type="button"
        onClick={retry}
        disabled={isRetrying}
        className="inline-flex items-center gap-2 rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-700 disabled:opacity-60 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
      >
        {isRetrying ? "Trying again — this takes 10–30 s…" : "Try again"}
      </button>
      {transportError && (
        <p className="text-xs text-red-700 dark:text-red-400">
          {transportError}
        </p>
      )}
    </div>
  );
}
