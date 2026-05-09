import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ensureUserRow } from "@/lib/users/ensure";
import { ensureMemorySkeleton } from "@/lib/memory/skeleton";

/** Force the Node.js runtime — service-role client + AI SDK paths
 *  pull in Node-specific APIs that don't run on Edge. */
export const runtime = "nodejs";

const requestSchema = z.object({
  /** Contract this chat is anchored to. Slice 3 only supports
   *  contract-bound chats; the dashboard "Start chat" affordance
   *  isn't wired in V1. */
  contract_id: z.string().uuid(),
});

type ResponseBody = { chat_id: string } | { error: string };

/**
 * POST /api/chats — create-or-reuse the chat row for `(user, contract)`.
 *
 * Slice 3 enforces "one chat per contract" at the application layer:
 * we look up an existing chat for this user + contract first, and only
 * INSERT if none exists. There is intentionally no DB unique
 * constraint — rapid double-clicks can create two rows in a race, and
 * we accept that as a V1 cost rather than fight Postgres conflict
 * handling.
 *
 * Steps:
 *   1. AuthN: require a signed-in user. 401 otherwise.
 *   2. Validate body: `{ contract_id: uuid }`. 400 if malformed.
 *   3. Confirm the contract belongs to the user. RLS would 404 on
 *      SELECT for someone else's contract anyway, but checking here
 *      gives a clearer error.
 *   4. Look up an existing chat for `(user_id, contract_id)`. If
 *      found, return its id.
 *   5. Otherwise INSERT a new chat with `title: null`. The first
 *      successful turn populates the title via maybeGenerateChatTitle.
 *   6. Best-effort `ensureMemorySkeleton` so the chat route can rely
 *      on `# Recent activity` being present.
 *
 * Returns `{ chat_id }` either way; the client only cares about
 * navigating to `/chats/<id>`.
 */
export async function POST(req: Request): Promise<NextResponse<ResponseBody>> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  // Safety net: guarantee public.users row exists before we insert
  // into chats (FK on user_id). Stacks with ensureMemorySkeleton
  // below — this one ensures the row, that one ensures the canonical
  // sections inside memory_md given the row exists.
  try {
    await ensureUserRow(user.id, user.email);
  } catch (err) {
    console.error("[POST /api/chats] ensureUserRow failed:", err);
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
      { error: "contract_id must be a UUID" },
      { status: 400 },
    );
  }
  const { contract_id: contractId } = parsed.data;

  // Confirm the contract exists and is owned by the caller. RLS
  // restricts the SELECT, so a foreign user's id resolves to no row.
  const { data: contract, error: contractError } = await supabase
    .from("contracts")
    .select("id")
    .eq("id", contractId)
    .maybeSingle();
  if (contractError) {
    console.error("[POST /api/chats] contract lookup failed:", contractError);
    return NextResponse.json(
      { error: "Could not look up contract" },
      { status: 500 },
    );
  }
  if (!contract) {
    return NextResponse.json({ error: "Contract not found" }, { status: 404 });
  }

  // Look up an existing chat for this (user, contract). RLS scopes
  // chats to user_id = auth.uid() so this is implicitly user-scoped.
  const { data: existing, error: existingError } = await supabase
    .from("chats")
    .select("id")
    .eq("user_id", user.id)
    .eq("contract_id", contractId)
    .maybeSingle();
  if (existingError) {
    console.error("[POST /api/chats] existing-chat lookup failed:", existingError);
    return NextResponse.json(
      { error: "Could not look up existing chat" },
      { status: 500 },
    );
  }

  if (existing) {
    // Defensive: keep the user's memory.md skeleton intact even when
    // we're reusing an existing chat — cheap, idempotent, and means
    // the chat route can assume the section exists.
    await ensureMemorySkeleton(user.id);
    return NextResponse.json({ chat_id: existing.id }, { status: 200 });
  }

  const { data: inserted, error: insertError } = await supabase
    .from("chats")
    .insert({
      user_id: user.id,
      contract_id: contractId,
      title: null,
    })
    .select("id")
    .single();
  if (insertError || !inserted) {
    console.error("[POST /api/chats] chat insert failed:", insertError);
    return NextResponse.json(
      { error: "Could not create chat" },
      { status: 500 },
    );
  }

  await ensureMemorySkeleton(user.id);

  return NextResponse.json({ chat_id: inserted.id }, { status: 201 });
}
