# Slice 1 — Foundation

Stand up the empty house. By end of slice: a user can sign in with Google,
grant Gmail + Calendar scopes, their tokens land encrypted in
`public.users.google_tokens`, all 5 DB tables exist with RLS, and
`/dashboard` shows their email behind middleware.

No LLM. No PDFs. No chat. No Google API calls beyond the OAuth flow itself.

## What's wired

### Project

- `npx create-next-app@latest` — Next.js **16.2.6** (newer than the
  plan's "Next.js 15+"; App Router conventions unchanged), TypeScript,
  Tailwind v4, ESLint, Turbopack.
- `npm` package manager.

### Supabase clients

| File | Purpose |
| ---- | ------- |
| `lib/supabase/client.ts` | Browser client (`createBrowserClient`). Used by `/login`. |
| `lib/supabase/server.ts` | Server client (anon-key, cookie-aware) + service-role client. Used by RSC, route handlers, and the OAuth callback's user bootstrap. |
| `lib/supabase/middleware.ts` | `updateSession()` helper that refreshes the session and gates `/dashboard*` for unauthed users. |
| `middleware.ts` | Next.js middleware entrypoint at repo root. |

### Database

`supabase/migrations/` (one SQL file per table):

| # | Table | RLS strategy |
| - | ----- | ------------ |
| `0001` | `public.users` | `id = auth.uid()` for SELECT/UPDATE; INSERT only via service role. |
| `0002` | `public.contracts` | Direct `user_id = auth.uid()` on all four ops. |
| `0003` | `public.chats` | Direct `user_id = auth.uid()` on all four ops. |
| `0004` | `public.messages` | Subquery via `chats.user_id = auth.uid()` (no direct user_id column). |
| `0005` | `public.actions` | Direct `user_id = auth.uid()`. DELETE intentionally not policied — actions are an append-only audit trail. |

All policies use `(select auth.uid())` so the planner caches the result
once per query rather than re-evaluating per row.

### Token encryption

- `lib/crypto/tokens.ts` — AES-256-GCM, key from `TOKEN_ENCRYPTION_KEY`.
- Output format: `v1:<base64(iv(12) || authTag(16) || ciphertext)>`.
- Versioned prefix lets us add a `v2` branch later without breaking
  existing rows.
- Smoke-tested round-trip during commit; bad-version-prefix rejection
  also tested.

### Auth flow

```
/login (client)
  → supabase.auth.signInWithOAuth(google, scopes, access_type=offline, prompt=consent)
    → Google consent
      → https://<ref>.supabase.co/auth/v1/callback (code)
        → /auth/callback (this app)
          → supabase.auth.exchangeCodeForSession(code)
            → bootstrapUserFromSession(session)
              → SELECT users WHERE id = uid
                ├─ exists  → UPDATE google_tokens (encrypted)
                └─ missing → INSERT (email, encrypted tokens, memory.md skeleton)
            → redirect to ?next=… (default /dashboard)
```

`bootstrapUserFromSession` is deliberately not an upsert — re-signing-in
must NOT clobber the user's accumulated `memory_md`.

## Env checklist

| Var | Source |
| --- | ------ |
| `NEXT_PUBLIC_SITE_URL` | Local: `http://localhost:3000`. Vercel: deployment URL. |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase Dashboard → Settings → API |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase Dashboard → Settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Dashboard → Settings → API (server-only!) |
| `TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32` |

External setup (not in this repo):

- Supabase project provisioned, all five migrations applied (CLI
  `supabase db push` or paste-into-SQL-editor).
- Google Cloud OAuth client created (Web app, redirect
  `https://<ref>.supabase.co/auth/v1/callback`); Gmail + Calendar APIs
  enabled; OAuth consent screen in Testing with the four scopes; you
  added as a test user.
- Supabase Auth → Providers → Google enabled with the GCloud Client ID +
  Secret pasted in.

## Verification

1. `npm run dev`. Visit `http://localhost:3000` — redirects to `/login`.
2. Visit `/dashboard` while signed out — redirects to
   `/login?next=%2Fdashboard`.
3. Click "Continue with Google". Consent screen lists the four scopes.
4. Approve — bounce through `/auth/callback` lands on `/dashboard`
   showing your email and a Sign out button.
5. In Supabase Studio:
   ```sql
   select id, email, length(google_tokens), left(memory_md, 80)
   from public.users;
   ```
   One row, ciphertext starts with `v1:`, `memory_md` starts with
   `# Profile`.
6. Click Sign out — back to `/login`.
7. Sign in again — same row updated (`google_tokens` rotated,
   `memory_md` preserved). Watch the dev console for the
   `[bootstrap] No provider_refresh_token` warning; **it should not
   appear** on the first or second sign-in. If it does, double-check
   `prompt=consent` in `app/login/page.tsx`.

## What was deferred

Explicitly out of this slice (will land in later slices):

- **Token refresh / re-auth UX.** Slice 4 will need to detect expired
  Google tokens and prompt re-auth. Right now we just persist what
  Supabase gives us.
- **Storage bucket for PDFs.** Slice 2 creates `contracts` bucket and
  the upload UI.
- **Onboarding fields** (brokerage, signature, voice samples). Deferred
  per brief.
- **Polished landing page.** Bare-bones is fine for V1.
- **Production error monitoring / Sentry.** Out of V1 scope per brief.

## Deviations from the plan

- Plan said "Next.js 15+"; the actual install is **16.2.6**. App Router
  is unchanged so the implementation matches the plan's intent.
- `users.google_tokens` is `text` (encrypted ciphertext), not `jsonb`
  as listed in the brief. Storing an encrypted blob as `jsonb` would
  require explicit JSON quoting and add zero value over `text`. The
  decrypted plaintext is JSON, which is what the brief was after.
- `/login` is wrapped in `<Suspense>` because Next 16 requires it for
  `useSearchParams`. Not in the plan but trivially required.
