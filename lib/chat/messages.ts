import type { SupabaseClient } from "@supabase/supabase-js";
import type { UIMessage } from "ai";

/**
 * Cap on how many uncheckpointed messages we ship to the model in a
 * single turn. Combined with the > 15 k-token checkpoint trigger this
 * is what keeps the live context window bounded. The UI is unaffected
 * — it loads the full transcript via loadMessagesForUI.
 */
const MODEL_CONTEXT_WINDOW_SIZE = 10;

interface MessageRow {
  id: string;
  role: "user" | "assistant" | "system";
  parts: UIMessage["parts"];
  created_at: string;
  checkpointed_at: string | null;
}

/**
 * Reconstruct a row's UIMessage shape from the persisted columns.
 * `parts` is stored verbatim as jsonb; we trust the producer (only
 * /api/chat writes here) to have stored well-formed AI SDK parts.
 */
function rowToUIMessage(row: MessageRow): UIMessage {
  return {
    id: row.id,
    role: row.role,
    parts: row.parts,
  };
}

/**
 * Load the full transcript for a chat — everything, including
 * messages whose `checkpointed_at` has been set. The UI shows them
 * all so the user can scroll back through history; the model just
 * sees a sliding window.
 *
 * Pass a user-scoped supabase client (createClient()): RLS on
 * public.messages joins through chats.user_id, so this naturally
 * 404s for chats the user doesn't own.
 */
export async function loadMessagesForUI(
  supabase: SupabaseClient,
  chatId: string,
): Promise<UIMessage[]> {
  const { data, error } = await supabase
    .from("messages")
    .select("id, role, parts, created_at, checkpointed_at")
    .eq("chat_id", chatId)
    .order("created_at", { ascending: true });

  if (error) {
    console.error(
      `[loadMessagesForUI] failed to load chat ${chatId}:`,
      error,
    );
    return [];
  }

  return (data ?? []).map((row) => rowToUIMessage(row as MessageRow));
}

/**
 * Load the messages the model should actually see for the next turn.
 *
 * Two filters compose:
 *
 *   1. checkpointed_at IS NULL — exclude turns that have already been
 *      compressed into memory.md "Recent activity". The model sees the
 *      summary in the system prompt instead.
 *   2. Last MODEL_CONTEXT_WINDOW_SIZE messages — sliding window so a
 *      genuinely long uncheckpointed conversation can't blow the
 *      context budget between checkpoint runs.
 *
 * We sort ascending so the array is in chronological order ready to
 * hand to convertToModelMessages. RLS gating is identical to the UI
 * loader — pass a user-scoped client.
 */
export async function loadModelContextMessages(
  supabase: SupabaseClient,
  chatId: string,
): Promise<UIMessage[]> {
  const { data, error } = await supabase
    .from("messages")
    .select("id, role, parts, created_at, checkpointed_at")
    .eq("chat_id", chatId)
    .is("checkpointed_at", null)
    .order("created_at", { ascending: true });

  if (error) {
    console.error(
      `[loadModelContextMessages] failed to load chat ${chatId}:`,
      error,
    );
    return [];
  }

  const all = (data ?? []).map((row) => rowToUIMessage(row as MessageRow));
  // Slice the last N; cheaper than a SQL "ORDER BY DESC LIMIT N then
  // reverse" and the volume per chat is bounded by the checkpoint
  // pipeline anyway.
  return all.slice(-MODEL_CONTEXT_WINDOW_SIZE);
}

/**
 * Persist any new messages from `messages` to public.messages, keyed
 * by id. AI SDK 6's `toUIMessageStreamResponse({ originalMessages, onFinish })`
 * passes us the *full* transcript on every turn (originalMessages
 * + the freshly streamed assistant response), so the natural
 * persistence strategy is: SELECT existing ids for this chat, INSERT
 * anything not already there.
 *
 * `parts` jsonb stores the AI SDK UIMessage parts array verbatim. No
 * flattening — Slice 4's tool calls and approval state need the full
 * structure to round-trip back into useChat on page reload.
 *
 * Idempotent: re-running with the same input array is a no-op. We do
 * NOT update existing rows; mid-stream parts arrive as the stream
 * progresses but the final committed snapshot is what we persist
 * here.
 */
export async function persistNewMessages(
  supabase: SupabaseClient,
  chatId: string,
  messages: UIMessage[],
): Promise<void> {
  if (messages.length === 0) return;

  const { data: existing, error: selectError } = await supabase
    .from("messages")
    .select("id")
    .eq("chat_id", chatId);
  if (selectError) {
    console.error(
      `[persistNewMessages] failed to load existing ids for ${chatId}:`,
      selectError,
    );
    return;
  }

  const existingIds = new Set((existing ?? []).map((row) => row.id as string));
  const toInsert = messages
    .filter((m) => !existingIds.has(m.id))
    .map((m) => ({
      id: m.id,
      chat_id: chatId,
      role: m.role,
      parts: m.parts,
    }));

  if (toInsert.length === 0) return;

  const { error: insertError } = await supabase
    .from("messages")
    .insert(toInsert);
  if (insertError) {
    console.error(
      `[persistNewMessages] insert failed for ${chatId}:`,
      insertError,
    );
  }
}
