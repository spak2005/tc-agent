import type { UIMessage } from "ai";

/**
 * Cheap heuristic for token count. The 4-chars-per-token rule is the
 * canonical Anthropic / OpenAI rule of thumb; for English prose it's
 * within ±15 % of a real tokenizer, which is more than precise enough
 * for the only thing we use it for: deciding when to checkpoint.
 *
 * We deliberately don't ship a real tokenizer (tiktoken / @anthropic
 * tokenizer) because:
 *   - The two real options pull in megabytes of WASM / vocab tables.
 *   - The checkpoint trigger has a wide tolerance (15 k threshold,
 *     200 k context window), so a 15 % error is irrelevant.
 *   - This estimate runs in the hot path of every chat turn — keeping
 *     it pure-string-length means it costs microseconds.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Estimate the token cost of a UIMessage parts array. We sum the
 * character length of every text/reasoning part — these are the
 * payloads Anthropic actually bills against. Tool parts also incur
 * tokens via their input/output JSON; we approximate by JSON-stringifying
 * the whole part so future Slice 4 tool calls don't undercount.
 *
 * This is the unit the checkpoint pipeline cares about: "how big are
 * the live messages we'd send to the model, in tokens".
 */
export function estimateMessagesTokens(messages: UIMessage[]): number {
  let totalChars = 0;
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === "text" || part.type === "reasoning") {
        totalChars += part.text.length;
        continue;
      }
      // Tool parts, file parts, source parts, etc. — be conservative
      // and bill the whole serialized payload. Off by a constant
      // factor at worst.
      try {
        totalChars += JSON.stringify(part).length;
      } catch {
        // Cyclic or non-serializable part — skip rather than crash
        // a tokens estimate. Should never happen with AI SDK output.
      }
    }
  }
  return Math.ceil(totalChars / 4);
}
