"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

interface Props {
  contractId: string;
}

/**
 * Entry point to the chat surface from the contract detail page.
 *
 * Behaviour:
 *   - POSTs to /api/chats with `{ contract_id }`. The route looks up
 *     an existing chat for `(user, contract)` first and only INSERTs
 *     when none exists, so clicking twice is idempotent.
 *   - On 200/201 navigates to /chats/<id>. The destination page
 *     loads the persisted transcript server-side; useChat hydrates
 *     from there.
 *   - On error surfaces the message inline. We deliberately do not
 *     use a modal here — failures are rare and a small inline note
 *     is less interruptive than a dialog.
 *
 * Disabled state covers two cases: the in-flight POST and the
 * router transition that follows. The button stays disabled until
 * the destination page paints, so an impatient double-click can't
 * fire two POSTs.
 */
export function StartChatButton({ contractId }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isPosting, setIsPosting] = useState(false);
  const [isNavigating, startNavigation] = useTransition();

  const isBusy = isPosting || isNavigating;

  async function start() {
    if (isBusy) return;
    setError(null);
    setIsPosting(true);
    try {
      const response = await fetch("/api/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contract_id: contractId }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        chat_id?: string;
        error?: string;
      };
      if (!response.ok || !body.chat_id) {
        setError(body.error ?? `Server returned ${response.status}`);
        return;
      }
      startNavigation(() => {
        router.push(`/chats/${body.chat_id}`);
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(`Couldn't reach the server: ${message}`);
    } finally {
      setIsPosting(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={start}
        disabled={isBusy}
        className="inline-flex items-center gap-2 rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-700 disabled:opacity-50 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
      >
        {isBusy ? "Opening chat…" : "Start chat"}
      </button>
      {error && (
        <p className="text-[11px] text-red-700 dark:text-red-400">{error}</p>
      )}
    </div>
  );
}
