-- ─────────────────────────────────────────────────────────────────────────────
-- 0003_chats
--
-- One conversation thread between the user and the AI agent. Optionally
-- bound to a contract; chats can also be created without one (e.g., a
-- general "vendor preferences" thread).
-- ─────────────────────────────────────────────────────────────────────────────

create table public.chats (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.users (id) on delete cascade,
    contract_id uuid references public.contracts (id) on delete cascade,
    title text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index chats_user_id_updated_at_idx
    on public.chats (user_id, updated_at desc);

create index chats_contract_id_idx
    on public.chats (contract_id);

-- RLS
alter table public.chats enable row level security;

create policy "Users can read their own chats"
    on public.chats for select
    using (user_id = (select auth.uid()));

create policy "Users can insert their own chats"
    on public.chats for insert
    with check (user_id = (select auth.uid()));

create policy "Users can update their own chats"
    on public.chats for update
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

create policy "Users can delete their own chats"
    on public.chats for delete
    using (user_id = (select auth.uid()));
