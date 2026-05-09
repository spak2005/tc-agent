import type { UIMessage } from "ai";
import { createServiceClient } from "@/lib/supabase/server";
import { appendToMemorySection } from "@/lib/memory/sections";
import { estimateMessagesTokens } from "@/lib/chat/tokens";
import { summarizeEvictedSlice } from "@/lib/chat/summarize";

/**
 * Checkpoint trigger threshold in estimated tokens. Picked well below
 * Claude Sonnet 4.5's 200 k context so we have plenty of headroom for
 * the system prompt + memory.md + extracted contract JSON, and rotate
 * old turns out before any of those grow large. Slice-spec value.
 */
const CHECKPOINT_TRIGGER_TOKENS = 15_000;

/**
 * Number of most-recent uncheckpointed messages to retain after a
 * checkpoint runs. Keeps a fluid window of "still on the table" turns
 * for the model while everything older gets compressed into
 * memory.md "Recent activity".
 */
const RETAIN_TAIL_SIZE = 10;

/** Header for `# Recent activity` — the only memory.md section
 *  the server writes to. Agent-writable sections live elsewhere. */
const RECENT_ACTIVITY_SECTION = "Recent activity";

/**
 * Run the checkpointing pipeline for a chat. Called from
 * `/api/chat`'s onFinish AFTER the message stream has resolved and
 * persistence has run, so a slow Haiku call never blocks the user.
 *
 * Pipeline:
 *
 *   1. Load all uncheckpointed messages for `chatId`. We use the
 *      service-role client so we don't need to thread the user's
 *      session into the post-stream callback. Safe because the chatId
 *      ownership has already been verified by the route handler before
 *      the stream started.
 *   2. Estimate token cost. Bail if under the trigger threshold.
 *   3. Pending-approval guard: if any message has a tool part in the
 *      `approval-requested` state, refuse to checkpoint until that
 *      tool call has resolved. Slice 4 will introduce real approval
 *      tools; this guard ships from day one to keep the contract
 *      stable.
 *   4. Split off the trailing RETAIN_TAIL_SIZE messages — those stay
 *      live. Everything older becomes the "evicted slice" we hand to
 *      Haiku.
 *   5. Summarize the evicted slice. On Haiku failure, abort without
 *      persisting anything; we'll retry next turn when the threshold
 *      is still tripped.
 *   6. Append the summary block (with metadata header — timestamp,
 *      chat id, message id range) to `# Recent activity` in
 *      users.memory_md.
 *   7. Mark every evicted row `checkpointed_at = now()`. They remain
 *      in the UI; they just stop influencing future model context
 *      windows.
 *
 * Best-effort throughout. We log on failures and otherwise return —
 * the chat must keep working even if memory compression has a bad
 * day.
 */
export async function maybeCheckpoint(
  chatId: string,
  userId: string,
): Promise<void> {
  const supabase = createServiceClient();

  const { data: rows, error: loadError } = await supabase
    .from("messages")
    .select("id, role, parts, created_at, checkpointed_at")
    .eq("chat_id", chatId)
    .is("checkpointed_at", null)
    .order("created_at", { ascending: true });

  if (loadError) {
    console.error(
      `[maybeCheckpoint] failed to load uncheckpointed messages for ${chatId}:`,
      loadError,
    );
    return;
  }
  const uncheckpointed = (rows ?? []).map((row) => ({
    id: row.id as string,
    role: row.role as UIMessage["role"],
    parts: row.parts as UIMessage["parts"],
  })) satisfies UIMessage[];

  if (uncheckpointed.length === 0) return;

  const tokens = estimateMessagesTokens(uncheckpointed);
  if (tokens <= CHECKPOINT_TRIGGER_TOKENS) return;

  if (hasPendingApproval(uncheckpointed)) {
    console.warn(
      `[maybeCheckpoint] chat ${chatId} would checkpoint but has a ` +
        `pending tool approval; deferring.`,
    );
    return;
  }

  if (uncheckpointed.length <= RETAIN_TAIL_SIZE) {
    // Threshold tripped but we can't actually evict anything without
    // dropping the live tail. The pragmatic fix is to grow the tail
    // less aggressively in future turns; for now, do nothing.
    return;
  }

  const evicted = uncheckpointed.slice(0, -RETAIN_TAIL_SIZE);

  const summary = await summarizeEvictedSlice(evicted);
  if (!summary) {
    console.warn(
      `[maybeCheckpoint] Haiku returned no summary for chat ${chatId}; ` +
        "skipping memory write and message marking, will retry next turn.",
    );
    return;
  }

  const block = formatCheckpointBlock({
    chatId,
    summary,
    firstMessageId: evicted[0].id,
    lastMessageId: evicted[evicted.length - 1].id,
  });

  const { data: userRow, error: userLoadError } = await supabase
    .from("users")
    .select("memory_md")
    .eq("id", userId)
    .maybeSingle();
  if (userLoadError || !userRow) {
    console.error(
      `[maybeCheckpoint] could not load memory_md for ${userId}:`,
      userLoadError,
    );
    return;
  }
  const nextMemory = appendToMemorySection(
    (userRow.memory_md ?? "") as string,
    RECENT_ACTIVITY_SECTION,
    block,
  );

  const { error: memoryUpdateError } = await supabase
    .from("users")
    .update({ memory_md: nextMemory })
    .eq("id", userId);
  if (memoryUpdateError) {
    console.error(
      `[maybeCheckpoint] failed to update memory_md for ${userId}:`,
      memoryUpdateError,
    );
    return;
  }

  const evictedIds = evicted.map((m) => m.id);
  const { error: markError } = await supabase
    .from("messages")
    .update({ checkpointed_at: new Date().toISOString() })
    .in("id", evictedIds);
  if (markError) {
    console.error(
      `[maybeCheckpoint] memory.md updated but failed to mark ${evictedIds.length} ` +
        `messages checkpointed for chat ${chatId}:`,
      markError,
    );
  }
}

/**
 * True iff any message contains a tool part in the
 * `approval-requested` state — Slice 4's mechanism for "user must say
 * yes before I send this email". Slice 3 has no such tools, but we
 * implement the guard now so adding tools in Slice 4 needs zero
 * checkpoint changes.
 */
function hasPendingApproval(messages: UIMessage[]): boolean {
  for (const message of messages) {
    for (const part of message.parts) {
      if (
        typeof part === "object" &&
        part !== null &&
        "state" in part &&
        (part as { state?: string }).state === "approval-requested"
      ) {
        return true;
      }
    }
  }
  return false;
}

interface BlockArgs {
  chatId: string;
  summary: string;
  firstMessageId: string;
  lastMessageId: string;
}

/**
 * Wrap Haiku's raw markdown output with a metadata header so future
 * readers (the agent, the user inspecting memory.md) can see when and
 * what was compressed. Format kept stable on purpose — Slice 4's
 * agent will parse it back if it needs to cite the source.
 */
function formatCheckpointBlock({
  chatId,
  summary,
  firstMessageId,
  lastMessageId,
}: BlockArgs): string {
  const ts = new Date().toISOString();
  const header =
    `### ${ts} · chat ${chatId} · ${firstMessageId.slice(0, 8)}…${lastMessageId.slice(0, 8)}`;
  return `${header}\n\n${summary.trim()}`;
}
