-- ─────────────────────────────────────────────────────────────────────────────
-- 0002_contracts
--
-- Uploaded TREC 1-4 family resale contracts. One row per signed PDF.
-- pdf_url points at a Supabase Storage object (bucket created in Slice 2).
-- extracted_json is populated by the one-shot generateObject() call that
-- runs immediately after upload (Slice 2).
-- ─────────────────────────────────────────────────────────────────────────────

create table public.contracts (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.users (id) on delete cascade,
    pdf_url text not null,
    extracted_json jsonb,
    created_at timestamptz not null default now()
);

create index contracts_user_id_created_at_idx
    on public.contracts (user_id, created_at desc);

comment on column public.contracts.extracted_json is
    'Output of the TREC 1-4 Zod schema extraction (generateObject + Sonnet). '
    'NULL until extraction completes.';

-- RLS
alter table public.contracts enable row level security;

create policy "Users can read their own contracts"
    on public.contracts for select
    using (user_id = (select auth.uid()));

create policy "Users can insert their own contracts"
    on public.contracts for insert
    with check (user_id = (select auth.uid()));

create policy "Users can update their own contracts"
    on public.contracts for update
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

create policy "Users can delete their own contracts"
    on public.contracts for delete
    using (user_id = (select auth.uid()));
