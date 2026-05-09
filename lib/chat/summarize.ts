import { anthropic } from "@ai-sdk/anthropic";
import { convertToModelMessages, generateText, type UIMessage } from "ai";

/**
 * Claude Haiku 4.5 — fast and cheap. We're summarising a chunk of
 * already-finished conversation, so we don't need Sonnet's reasoning
 * budget here. Hardcoded model id keeps the slice plan deterministic;
 * future tuning happens in one place.
 */
const SUMMARIZER_MODEL = "claude-haiku-4-5";

/**
 * The summarization rubric is verbatim per the slice spec — short,
 * declarative, and biased toward fact preservation over fluency. The
 * output goes straight into the user's memory.md "Recent activity"
 * section, where it's read by future system prompts; brevity matters
 * because every byte of memory.md is shipped on every chat turn.
 */
const SUMMARIZER_SYSTEM_PROMPT = [
  "You are summarizing a portion of a real estate agent's conversation",
  "with their AI assistant for long-term memory. Capture only:",
  "- Decisions and actions executed (with any IDs returned)",
  "- Facts learned about parties, properties, vendors",
  "- User preferences expressed",
  "- Anything unresolved or pending",
  "",
  "Output: a concise markdown block. Use bullet points. Begin with a",
  "timestamp header. Do not add commentary or fluff.",
].join("\n");

/**
 * Summarize an evicted slice of UI messages into a compact markdown
 * block. NEVER throws — failures bubble up as a thrown error from
 * `generateText` which we catch and surface to the caller via the
 * `null` return value, so the caller can decide whether to skip the
 * checkpoint or hold off until the next turn.
 *
 * The model output is returned verbatim; the caller wraps/anchors it
 * with the per-checkpoint metadata header (timestamp, chat id, message
 * id range) before appending to memory.md.
 */
export async function summarizeEvictedSlice(
  messages: UIMessage[],
): Promise<string | null> {
  if (messages.length === 0) return null;

  // Drop ids before handing to convertToModelMessages — its signature
  // explicitly Omits id, and we don't need them in the summarization
  // call. The model only cares about role + content.
  const idless = messages.map((m) => ({ role: m.role, parts: m.parts }));

  try {
    const modelMessages = await convertToModelMessages(idless);
    const { text } = await generateText({
      model: anthropic(SUMMARIZER_MODEL),
      system: SUMMARIZER_SYSTEM_PROMPT,
      messages: modelMessages,
    });
    const trimmed = text.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[summarizeEvictedSlice] Haiku call failed:", message);
    return null;
  }
}
