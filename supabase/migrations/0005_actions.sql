-- ─────────────────────────────────────────────────────────────────────────────
-- 0005_actions
--
-- Side-effecting actions proposed by the agent (send_email,
-- create_calendar_event). Lifecycle:
--   proposed  → user sees an inline approval card in chat
--   approved  → user clicked Approve; awaiting executor
--   rejected  → user clicked Deny
--   executed  → executor succeeded, executed_result has the API id
--   failed    → executor failed, error column has the message
--
-- parent_action_id supports edited drafts: if the user tweaks an email
-- before approving, the new row points at the original via parent_action_id
-- so we can audit the chain.
--
-- idempotency_key prevents double-execution if an executor is retried
-- (e.g., the Vercel function times out and the client retries the
-- approval). Generated client-side / from message id.
-- ─────────────────────────────────────────────────────────────────────────────

create table public.actions (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.users (id) on delete cascade,
    contract_id uuid references public.contracts (id) on delete cascade,
    kind text not null check (kind in ('send_email', 'create_calendar_event')),
    payload jsonb not null,
    status text not null
        check (status in ('proposed', 'approved', 'rejected', 'executed', 'failed'))
        default 'proposed',
    proposed_at timestamptz not null default now(),
    approved_at timestamptz,
    executed_at timestamptz,
    failed_at timestamptz,
    error text,
    executed_result jsonb,
    parent_action_id uuid references public.actions (id) on delete set null,
    idempotency_key text not null unique
);

create index actions_user_id_proposed_at_idx
    on public.actions (user_id, proposed_at desc);

create index actions_contract_id_idx
    on public.actions (contract_id);

create index actions_status_idx
    on public.actions (status)
    where status in ('proposed', 'approved');

comment on column public.actions.idempotency_key is
    'Stable key used to prevent double-execution on retry. Typically derived '
    'from the originating tool-call id so re-running the same approval is a no-op.';

comment on column public.actions.parent_action_id is
    'When the user edits a proposed draft before approving, the new row points '
    'at the superseded original. NULL for the first proposal in a chain.';

-- RLS — actions has user_id directly, so a simple policy suffices.
alter table public.actions enable row level security;

create policy "Users can read their own actions"
    on public.actions for select
    using (user_id = (select auth.uid()));

create policy "Users can insert their own actions"
    on public.actions for insert
    with check (user_id = (select auth.uid()));

create policy "Users can update their own actions"
    on public.actions for update
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

-- Deletes intentionally not allowed via RLS — actions are an audit trail.
-- If we ever need cleanup, do it from a service-role admin job.
