-- ─────────────────────────────────────────────────────────────────────────────
-- 0001_users
--
-- Per-user profile alongside auth.users. Stores:
--   - encrypted Google OAuth tokens (provider_token + refresh, app-layer
--     AES-256-GCM ciphertext; see lib/crypto/tokens.ts)
--   - the user's memory.md scratchpad, sectioned for the AI agent (Slice 4)
-- ─────────────────────────────────────────────────────────────────────────────

create table public.users (
    id uuid primary key references auth.users (id) on delete cascade,
    email text not null,
    google_tokens text,
    memory_md text not null default
        E'# Profile\n\n# Vendor preferences\n\n# Active deals\n\n# Recent activity\n',
    created_at timestamptz not null default now()
);

comment on column public.users.google_tokens is
    'Application-layer encrypted JSON blob containing access_token and refresh_token. '
    'Format: v1:<base64(iv||authTag||ciphertext)> via lib/crypto/tokens.ts.';

comment on column public.users.memory_md is
    'Sectioned markdown agent memory. Sections: Profile, Vendor preferences, '
    'Active deals (agent-writable via update_memory tool); Recent activity '
    '(server-only, populated by the checkpointing pipeline).';

-- RLS: every row is scoped to the authenticated user.
alter table public.users enable row level security;

create policy "Users can read their own row"
    on public.users for select
    using (id = (select auth.uid()));

create policy "Users can update their own row"
    on public.users for update
    using (id = (select auth.uid()))
    with check (id = (select auth.uid()));

-- INSERT is performed exclusively by the OAuth callback using the
-- service-role key (see lib/users/bootstrap.ts), which bypasses RLS.
-- We deliberately omit an INSERT policy so authenticated users cannot
-- create rows for arbitrary auth.users ids.
