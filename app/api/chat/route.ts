import { NextResponse } from "next/server";
import { z } from "zod";
import { anthropic } from "@ai-sdk/anthropic";
import {
  convertToModelMessages,
  streamText,
  type ModelMessage,
  type UIMessage,
} from "ai";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { ensureUserRow } from "@/lib/users/ensure";
import { assembleSystemPrompt } from "@/lib/chat/system-prompt";
import {
  loadModelContextMessages,
  persistNewMessages,
} from "@/lib/chat/messages";
import { maybeCheckpoint } from "@/lib/chat/checkpoint";
import { maybeGenerateChatTitle } from "@/lib/chat/title";

/**
 * Slice 3 chat model. Claude Sonnet 4.5 is the user-facing model for
 * the chat experience; checkpointing + title use Haiku separately.
 */
const CHAT_MODEL = "claude-sonnet-4-5";

/** Vercel Hobby per-route ceiling. The chat call is the main thing
 *  that can stretch past 30 s on a long generation, so we max out. */
export const maxDuration = 60;

/** Force the Node.js runtime — same reasoning as /api/contracts. */
export const runtime = "nodejs";

const requestSchema = z.object({
  /** Chat row this request belongs to. The route validates ownership
   *  before touching the LLM. */
  chatId: z.string().uuid(),
  /** AI SDK 6 useChat ships the full message array with every send;
   *  we use the trailing message as "the new user turn" indirectly
   *  via convertToModelMessages, but we keep the whole thing for
   *  round-tripping into onFinish. */
  messages: z.array(z.unknown()),
});

/**
 * POST /api/chat — server end of the streaming chat surface.
 *
 * Slice 3 deliverable. This commit lays down the skeleton:
 *   - auth + chatId validation,
 *   - ensure caller owns the chat,
 *   - load extracted_json (if any) for the bound contract,
 *   - load memory.md from public.users,
 *   - assemble the cached system prompt,
 *   - load the sliding-window of uncheckpointed messages,
 *   - call streamText against Sonnet 4.5,
 *   - stream back via toUIMessageStreamResponse with a stable
 *     generateId for new assistant message ids.
 *
 * Persistence + checkpointing + title generation hooks land in the
 * next three commits inside the same `onFinish` callback.
 */
export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  // Safety net: guarantee public.users row exists before downstream
  // reads. The streaming path SELECTs users.memory_md and the
  // onFinish hooks INSERT into messages/actions (FK to users.id), so
  // a missing row would surface as a confusing mid-stream failure.
  try {
    await ensureUserRow(user.id, user.email);
  } catch (err) {
    console.error("[POST /api/chat] ensureUserRow failed:", err);
    return NextResponse.json(
      { error: "Could not initialise user record" },
      { status: 500 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Body must be { chatId: uuid, messages: UIMessage[] }" },
      { status: 400 },
    );
  }
  const { chatId } = parsed.data;
  // Trust the messages array shape only enough to round-trip it back
  // through the AI SDK as `originalMessages` later. Persistence will
  // diff by id and ignore anything that doesn't match a real row.
  const incomingMessages = parsed.data.messages as UIMessage[];

  // Confirm chat ownership + grab the bound contract id. RLS would
  // 404 someone else's chat anyway, but pulling contract_id in the
  // same query saves a round trip.
  const { data: chat, error: chatError } = await supabase
    .from("chats")
    .select("id, user_id, contract_id")
    .eq("id", chatId)
    .maybeSingle();
  if (chatError) {
    console.error("[POST /api/chat] chat lookup failed:", chatError);
    return NextResponse.json(
      { error: "Could not look up chat" },
      { status: 500 },
    );
  }
  if (!chat || chat.user_id !== user.id) {
    return NextResponse.json({ error: "Chat not found" }, { status: 404 });
  }

  // memory.md lives on public.users. RLS scopes the SELECT to the
  // caller; service-role would also work but the user-scoped client
  // is enough for read.
  const { data: userRow, error: userError } = await supabase
    .from("users")
    .select("memory_md")
    .eq("id", user.id)
    .maybeSingle();
  if (userError) {
    console.error("[POST /api/chat] users lookup failed:", userError);
  }
  const memoryMd = (userRow?.memory_md ?? null) as string | null;

  // Bound contract is optional in the schema (Slice 1) but Slice 3's
  // entry point is contract-only. Stringify the extracted_json for
  // the system prompt; if a contract row is somehow missing or
  // pending extraction we just pass null and the agent says so.
  let extractedJson: string | null = null;
  if (chat.contract_id) {
    const { data: contract, error: contractError } = await supabase
      .from("contracts")
      .select("extracted_json")
      .eq("id", chat.contract_id)
      .maybeSingle();
    if (contractError) {
      console.error("[POST /api/chat] contract lookup failed:", contractError);
    }
    if (contract?.extracted_json) {
      try {
        extractedJson = JSON.stringify(contract.extracted_json, null, 2);
      } catch {
        extractedJson = null;
      }
    }
  }

  const systemMessage = assembleSystemPrompt({ memoryMd, extractedJson });

  // Load the live model-context window. We use a service-role client
  // for these post-validation reads so we don't fight RLS in the
  // streaming path; chat ownership has already been verified above.
  const serviceSupabase = createServiceClient();
  const liveMessages = await loadModelContextMessages(serviceSupabase, chatId);

  // The newest user turn arrives in `incomingMessages` from useChat
  // and isn't yet persisted. Persistence happens in onFinish (next
  // commit); for this turn we splice the freshest user message onto
  // the live window so the model sees what the user just typed.
  const lastIncoming = incomingMessages[incomingMessages.length - 1];
  if (lastIncoming && lastIncoming.role === "user") {
    const alreadyInLive = liveMessages.some((m) => m.id === lastIncoming.id);
    if (!alreadyInLive) {
      liveMessages.push(lastIncoming);
    }
  }

  const modelMessages: ModelMessage[] = [
    systemMessage,
    ...(await convertToModelMessages(
      liveMessages.map((m) => ({ role: m.role, parts: m.parts })),
    )),
  ];

  const result = streamText({
    model: anthropic(CHAT_MODEL),
    messages: modelMessages,
  });

  return result.toUIMessageStreamResponse({
    // Persisted messages live in a UUID PK column. Generate UUIDs for
    // any new assistant message ids the SDK creates so they round-trip
    // straight into Postgres without conversion. The matching client
    // useChat is configured with the same generator for user messages.
    originalMessages: incomingMessages,
    generateMessageId: () => crypto.randomUUID(),
    /**
     * onFinish fires after the AI SDK has finalised the assistant
     * message stream — the `messages` argument is the full transcript
     * (originalMessages plus the new assistant turn). We diff by id
     * against public.messages and INSERT anything not yet present.
     *
     * Wrapped in try/catch because the stream itself has already been
     * sent to the client; a persistence error here must not surface
     * as a torn UI response.
     */
    onFinish: async ({ messages: finalMessages }) => {
      try {
        await persistNewMessages(serviceSupabase, chatId, finalMessages);
      } catch (err) {
        console.error(
          `[POST /api/chat] persistNewMessages threw for ${chatId}:`,
          err,
        );
      }
      // Checkpointing is a "should never block the user" pipeline
      // even though we await it here. The await makes sure Vercel
      // doesn't terminate the function before the Haiku call lands,
      // and we're already past the user-visible stream resolution
      // by the time onFinish fires.
      try {
        await maybeCheckpoint(chatId, user.id);
      } catch (err) {
        console.error(
          `[POST /api/chat] maybeCheckpoint threw for ${chatId}:`,
          err,
        );
      }
      // Title generation is gated on "title IS NULL AND we now have
      // at least one user + one assistant message". The helper
      // enforces both, so calling unconditionally is fine; failure
      // simply leaves the title null and the next turn retries.
      try {
        await maybeGenerateChatTitle(chatId, user.id, finalMessages);
      } catch (err) {
        console.error(
          `[POST /api/chat] maybeGenerateChatTitle threw for ${chatId}:`,
          err,
        );
      }
    },
  });
}
