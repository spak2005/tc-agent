-- ─────────────────────────────────────────────────────────────────────────────
-- 0004_messages
--
-- Persisted AI SDK UIMessages. Stores the raw `parts` array verbatim so we
-- can faithfully replay tool calls, approvals, and streamed content into
-- useChat() on page load.
--
-- checkpointed_at marks messages that have been compressed into the user's
-- memory.md "Recent activity" section. The model context query filters on
-- checkpointed_at IS NULL; the UI query is unconditional so the user can
-- always scroll back through the full transcript.
-- ─────────────────────────────────────────────────────────────────────────────

create table public.messages (
    id uuid primary key default gen_random_uuid(),
    chat_id uuid not null references public.chats (id) on delete cascade,
    role text not null check (role in ('user', 'assistant', 'system')),
    parts jsonb not null,
    created_at timestamptz not null default now(),
    checkpointed_at timestamptz
);

-- Full ordered transcript fetch (UI).
create index messages_chat_id_created_at_idx
    on public.messages (chat_id, created_at);

-- "Live" messages still visible to the model — partial index keeps it tiny.
create index messages_chat_id_uncheckpointed_idx
    on public.messages (chat_id, created_at)
    where checkpointed_at is null;

comment on column public.messages.parts is
    'Full AI SDK UIMessage parts array (text, tool calls, approval state, etc.). '
    'Stored verbatim so useChat can replay it from initialMessages.';

comment on column public.messages.checkpointed_at is
    'Set by the server-side checkpointing pipeline when this message has been '
    'rolled into the memory.md "Recent activity" section. Excluded from the '
    'model context window thereafter; still visible in the UI.';

-- RLS — messages have no direct user_id; gate via chats.
alter table public.messages enable row level security;

create policy "Users can read messages in their own chats"
    on public.messages for select
    using (
        chat_id in (
            select id from public.chats where user_id = (select auth.uid())
        )
    );

create policy "Users can insert messages in their own chats"
    on public.messages for insert
    with check (
        chat_id in (
            select id from public.chats where user_id = (select auth.uid())
        )
    );

create policy "Users can update messages in their own chats"
    on public.messages for update
    using (
        chat_id in (
            select id from public.chats where user_id = (select auth.uid())
        )
    )
    with check (
        chat_id in (
            select id from public.chats where user_id = (select auth.uid())
        )
    );

create policy "Users can delete messages in their own chats"
    on public.messages for delete
    using (
        chat_id in (
            select id from public.chats where user_id = (select auth.uid())
        )
    );
