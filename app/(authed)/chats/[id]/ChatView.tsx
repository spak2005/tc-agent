"use client";

import type { UIMessage } from "ai";

interface Props {
  chatId: string;
  initialMessages: UIMessage[];
}

/**
 * Slice 3 ChatView placeholder. Commit 20 wires `useChat` and the
 * full streaming surface; this scaffold exists so the server page
 * compiles in commit 19 without forward-referencing the not-yet-
 * built client. Renders the persisted transcript as static text
 * (good enough to verify RLS + load path on refresh).
 */
export function ChatView({ initialMessages }: Props) {
  return (
    <div className="flex-1 overflow-y-auto">
      {initialMessages.length === 0 ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          No messages yet. Composer lands in commit 21.
        </p>
      ) : (
        <ul className="space-y-3">
          {initialMessages.map((m) => (
            <li
              key={m.id}
              className="rounded-md border border-black/5 bg-white p-3 text-sm text-zinc-900 dark:border-white/10 dark:bg-zinc-950 dark:text-zinc-50"
            >
              <span className="text-[10px] font-medium uppercase tracking-wide text-zinc-500">
                {m.role}
              </span>
              <div className="mt-1 whitespace-pre-wrap">
                {m.parts
                  .filter((p) => p.type === "text")
                  .map((p) => (p as { text: string }).text)
                  .join("")}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
