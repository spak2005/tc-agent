import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { loadMessagesForUI } from "@/lib/chat/messages";
import { ChatView } from "./ChatView";

const idSchema = z.string().uuid();

/**
 * Per-chat page. Slice 3 deliverable.
 *
 * Server-side responsibilities (this file):
 *   - validate the URL slug,
 *   - confirm the chat exists and belongs to the caller (RLS does
 *     the heavy lifting; we just present a 404 on miss),
 *   - hand the bound contract id forward so the assistant has a
 *     way to refer back to it,
 *   - load the FULL transcript (no slicing, no checkpointing
 *     filter) so refresh restores the conversation faithfully.
 *
 * Client-side responsibilities (ChatView):
 *   - run useChat against /api/chat,
 *   - render bubbles + composer + autoscroll,
 *   - render assistant text via sanitized markdown.
 *
 * The bound contract row (if any) is loaded for header context —
 * the chat surface in V1 is contract-only, so we always show "Chat
 * about <contract id snippet>" or the placeholder title.
 */
export default async function ChatPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: rawId } = await params;
  const parsedId = idSchema.safeParse(rawId);
  if (!parsedId.success) notFound();
  const chatId = parsedId.data;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: chat, error: chatError } = await supabase
    .from("chats")
    .select("id, title, contract_id, created_at, updated_at")
    .eq("id", chatId)
    .maybeSingle();
  if (chatError) {
    console.error("[chats/[id]] select failed:", chatError);
  }
  if (!chat) notFound();

  const initialMessages = await loadMessagesForUI(supabase, chat.id);

  return (
    <section className="mx-auto flex h-[calc(100svh-49px)] w-full max-w-3xl flex-col px-6 py-6">
      <header className="flex items-center justify-between gap-4 pb-4">
        <Link
          href={chat.contract_id ? `/contracts/${chat.contract_id}` : "/dashboard"}
          className="text-xs font-medium text-zinc-600 transition hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-50"
        >
          ← Back to {chat.contract_id ? "contract" : "dashboard"}
        </Link>
        <h1 className="truncate text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          {chat.title ?? "Untitled chat"}
        </h1>
      </header>

      <ChatView chatId={chat.id} initialMessages={initialMessages} />
    </section>
  );
}
