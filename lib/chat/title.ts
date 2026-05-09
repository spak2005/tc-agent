import { anthropic } from "@ai-sdk/anthropic";
import { convertToModelMessages, generateText, type UIMessage } from "ai";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * Same model as the checkpoint summarizer — we only need a few words.
 * Hardcoded to keep model selection in one obvious place per task.
 */
const TITLE_MODEL = "claude-haiku-4-5";

/**
 * Tight rubric. We want a label, not a sentence. Note the explicit
 * "no quotation marks" — Haiku occasionally wraps its output in
 * quotes which then leak into the chat list UI.
 */
const TITLE_SYSTEM_PROMPT = [
  "You write very short labels for chat threads between a Texas real",
  "estate agent and an AI assistant. Read the first user message and",
  "first assistant reply, then output a 3 to 6 word title summarising",
  "what the conversation is about.",
  "",
  "Rules:",
  "- 3 to 6 words. No more.",
  "- Title case. No trailing punctuation.",
  "- No quotation marks. No emoji. No commentary.",
  "- Reference the property, party, or topic when obvious from the",
  "  conversation. Otherwise pick a neutral descriptive label.",
  "- Output the title only. Nothing else.",
].join("\n");

/**
 * Best-effort title generation, called from `/api/chat`'s onFinish.
 *
 * Conditions for actually doing the work:
 *   1. The chat row currently has `title IS NULL`. We never overwrite
 *      a title once set; users may have manual titles in V2.
 *   2. The conversation contains at least one user message AND one
 *      assistant message. Trying to title a chat with only a "hello"
 *      gives Haiku nothing to work with.
 *
 * Failure leaves `title` NULL; the next turn will try again. The UI
 * renders "Untitled chat" as a placeholder until the row is set.
 *
 * Service-role client so we can bypass RLS without threading the
 * user's session into the post-stream callback. Restricted to
 * `id = chatId AND user_id = userId` to keep the trust surface small.
 */
export async function maybeGenerateChatTitle(
  chatId: string,
  userId: string,
  messages: UIMessage[],
): Promise<void> {
  const hasUser = messages.some((m) => m.role === "user");
  const hasAssistant = messages.some((m) => m.role === "assistant");
  if (!hasUser || !hasAssistant) return;

  const supabase = createServiceClient();

  const { data: chatRow, error: loadError } = await supabase
    .from("chats")
    .select("id, title, user_id")
    .eq("id", chatId)
    .maybeSingle();
  if (loadError || !chatRow) {
    console.error(
      `[maybeGenerateChatTitle] could not load chat ${chatId}:`,
      loadError,
    );
    return;
  }
  if (chatRow.user_id !== userId) {
    // Defensive — shouldn't ever happen because the route handler
    // already validated ownership, but a wrong userId in the
    // callback would otherwise let us write across users.
    console.error(
      `[maybeGenerateChatTitle] user ${userId} does not own chat ${chatId}; refusing.`,
    );
    return;
  }
  if (chatRow.title) return;

  // Take just the first turn — that's the most reliable signal and
  // keeps the prompt cheap. If the conversation later pivots, the
  // title will look slightly stale; that's a V2 problem.
  const firstUser = messages.find((m) => m.role === "user");
  const firstAssistant = messages.find((m) => m.role === "assistant");
  if (!firstUser || !firstAssistant) return;

  let title: string;
  try {
    const modelMessages = await convertToModelMessages(
      [firstUser, firstAssistant].map((m) => ({
        role: m.role,
        parts: m.parts,
      })),
    );
    const { text } = await generateText({
      model: anthropic(TITLE_MODEL),
      system: TITLE_SYSTEM_PROMPT,
      messages: modelMessages,
    });
    title = sanitiseTitle(text);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      `[maybeGenerateChatTitle] Haiku call failed for ${chatId}:`,
      message,
    );
    return;
  }

  if (!title) return;

  const { error: updateError } = await supabase
    .from("chats")
    .update({ title })
    .eq("id", chatId)
    .is("title", null);
  if (updateError) {
    console.error(
      `[maybeGenerateChatTitle] failed to UPDATE title for ${chatId}:`,
      updateError,
    );
  }
}

/**
 * Strip Haiku's occasional rough edges — wrapping quotes, trailing
 * punctuation, and overlong outputs. Returns an empty string for
 * anything we wouldn't want to render in the UI; caller treats
 * empty as "skip the UPDATE".
 */
function sanitiseTitle(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^["'\u2018\u2019\u201C\u201D]+|["'\u2018\u2019\u201C\u201D]+$/g, "")
    .replace(/[.!?]+$/g, "")
    .trim();
  if (cleaned.length === 0) return "";
  if (cleaned.length > 80) return cleaned.slice(0, 80).trim();
  return cleaned;
}
