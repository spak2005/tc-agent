"use client";

import { useState, type KeyboardEvent } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";

interface Props {
  chatId: string;
  initialMessages: UIMessage[];
}

/**
 * Slice 3 ChatView — `useChat` wired to `/api/chat`.
 *
 * This commit lands the streaming surface and the bubble layout:
 *   - useChat is configured with the persisted transcript so a
 *     refresh re-shows the full conversation immediately.
 *   - DefaultChatTransport's `body` field rides chatId on every
 *     send, matching the server's `requestSchema`. The route uses
 *     it to scope the SELECT to the right chat row.
 *   - User-side message ids are crypto.randomUUID() so they fit
 *     the `messages.id` uuid PK without conversion (the server
 *     uses the same generator for assistant ids).
 *
 * Composer (textarea + Enter handling), autoscroll, and markdown
 * rendering are layered on in commits 21-23.
 */
export function ChatView({ chatId, initialMessages }: Props) {
  const [draft, setDraft] = useState("");
  const { messages, sendMessage, status } = useChat({
    id: chatId,
    messages: initialMessages,
    generateId: () => crypto.randomUUID(),
    transport: new DefaultChatTransport({
      api: "/api/chat",
      body: { chatId },
    }),
  });

  // Status semantics from AI SDK 6:
  //   submitted — request sent, waiting for first byte
  //   streaming — bytes flowing in
  //   ready     — last response done, accepting new input
  //   error     — transport / server error
  const isStreaming = status === "submitted" || status === "streaming";

  function submit() {
    const trimmed = draft.trim();
    if (!trimmed || isStreaming) return;
    setDraft("");
    void sendMessage({ text: trimmed });
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Convention from every chat UI of the past five years: Enter
    // sends, Shift+Enter inserts a newline. preventDefault on the
    // send path so we don't get a stray newline after submit.
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }

  return (
    <div className="flex flex-1 flex-col gap-4 overflow-hidden">
      <ol className="flex-1 space-y-4 overflow-y-auto pb-4">
        {messages.length === 0 ? (
          <li className="rounded-md border border-dashed border-black/10 bg-white p-6 text-center text-sm text-zinc-500 dark:border-white/10 dark:bg-zinc-950 dark:text-zinc-400">
            Send a message to start the conversation.
          </li>
        ) : (
          messages.map((message) => (
            <Bubble key={message.id} message={message} />
          ))
        )}
      </ol>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex items-end gap-2 rounded-md border border-black/10 bg-white p-2 dark:border-white/15 dark:bg-zinc-950"
      >
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={1}
          placeholder="Ask about this contract…"
          disabled={isStreaming}
          className="max-h-40 min-h-[2.25rem] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 disabled:opacity-50 dark:text-zinc-50 dark:placeholder:text-zinc-500"
        />
        <button
          type="submit"
          disabled={isStreaming || draft.trim().length === 0}
          className="shrink-0 rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-700 disabled:opacity-50 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
        >
          Send
        </button>
      </form>
    </div>
  );
}

function Bubble({ message }: { message: UIMessage }) {
  const text = message.parts
    .filter((p) => p.type === "text")
    .map((p) => (p as { text: string }).text)
    .join("");
  const isUser = message.role === "user";

  return (
    <li className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm ${
          isUser
            ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
            : "border border-black/10 bg-white text-zinc-900 dark:border-white/10 dark:bg-zinc-950 dark:text-zinc-50"
        }`}
      >
        {text}
      </div>
    </li>
  );
}
