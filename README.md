# tc-agent

A web app for residential real estate agents in Texas. Connect Gmail and
Google Calendar, upload a signed TREC 1-4 family resale contract, and chat
with an AI that proposes email drafts and calendar events. Each
side-effecting action is approved inline in the chat before it runs.

This is V1 — a deliberately short-lived MVP. Optimize for shipping, not
durability.

## Stack

- Next.js 16 (App Router) + TypeScript, single repo
- Supabase (Auth + Postgres + Storage)
- Tailwind CSS v4
- AI SDK (`ai`, `@ai-sdk/react`, `@ai-sdk/anthropic`) — wired in Slice 3+
- Deployed on Vercel Hobby (60s function timeout)

## Setup

### 1. Clone and install

```bash
git clone https://github.com/spak2005/tc-agent.git
cd tc-agent
npm install
```

### 2. Create a Supabase project

1. Go to [supabase.com](https://supabase.com) and create a new project.
2. From **Project Settings → API**, copy:
   - Project URL → `NEXT_PUBLIC_SUPABASE_URL`
   - `anon` `public` key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `service_role` `secret` key → `SUPABASE_SERVICE_ROLE_KEY`
3. Apply the migrations under [`supabase/migrations/`](./supabase/migrations)
   via the Supabase CLI (`supabase db push`) or by pasting each file into the
   SQL editor in order.

### 3. Configure Google OAuth

1. Open [Google Cloud Console](https://console.cloud.google.com), create a
   new project.
2. **APIs & Services → Library** → enable both:
   - Gmail API
   - Google Calendar API
3. **APIs & Services → OAuth consent screen**:
   - Type: External
   - Publishing status: **Testing** (V1 stays here; 100-user allowlist,
     7-day refresh-token expiry are accepted V1 limitations)
   - Scopes: add `gmail.readonly`, `gmail.send`,
     `https://www.googleapis.com/auth/calendar.events`, and
     `userinfo.email`
   - Test users: add your own Google account (and any beta testers)
4. **APIs & Services → Credentials → Create Credentials → OAuth Client ID**:
   - Application type: Web application
   - Authorized redirect URI:
     `https://<your-supabase-ref>.supabase.co/auth/v1/callback`
   - Copy the Client ID and Client Secret.
5. In Supabase Dashboard → **Authentication → Providers → Google**:
   - Enable the provider
   - Paste the Client ID and Client Secret
   - Save

### 4. Generate the token encryption key

`google_tokens` is encrypted at the application layer with AES-256-GCM
before being persisted to Postgres. Generate a 32-byte key:

```bash
openssl rand -base64 32
```

Put the result into `.env.local` as `TOKEN_ENCRYPTION_KEY`. Keep this value
safe — losing it makes existing `google_tokens` rows unrecoverable (users
will need to re-sign-in).

### 5. Configure environment variables

```bash
cp .env.example .env.local
# fill in the real values from steps 2–4
```

### 6. Run the dev server

```bash
npm run dev
```

Open <http://localhost:3000>. Click the Google sign-in button on `/login`,
grant the four scopes, and you should land on `/dashboard` showing your
email.

## Project structure

```
app/                 Next.js App Router routes (login, auth, dashboard)
lib/
  supabase/          Browser, server, and middleware clients
  crypto/            AES-256-GCM helpers for google_tokens
  users/             User row bootstrap on first sign-in
supabase/
  migrations/        SQL migrations (one file per table)
docs/                Slice notes and design docs
```

## License

Private / unlicensed for V1.
