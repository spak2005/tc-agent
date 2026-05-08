# Slice 2 — Contract pipeline

A signed-in user uploads a TREC 1-4 PDF, Claude Sonnet 4.5 extracts
structured fields via `generateObject`, and a clean read-only "Extracted
from contract" panel renders the results on a dedicated `/contracts/[id]`
page. No chat yet — that's Slice 3.

## What's wired

### Pipeline at a glance

```
Browser                    Supabase Storage         POST /api/contracts            Anthropic
───────────────────────────────────────────────────────────────────────────────────────────
UploadContractButton.tsx
  validate (PDF, ≤25MB)
  crypto.randomUUID()
  → upload <userId>/<id>.pdf ─────►  bucket "contracts"
                                                    INSERT contracts row
                                                    download bytes from storage
                                                    extractContract(bytes)─────────►  generateObject
                                                                                       (Sonnet 4.5)
                                                    UPDATE extracted_json
                                                       success → TrecContract
                                                       failure → {_error,_failed_at}
  router.push(/contracts/[id])
```

`/contracts/[id]/page.tsx` reads `extracted_json` server-side and
branches on `classifyExtraction()`:

- `pending` → "Still reading…" placeholder (rare; see retry section).
- `ready`   → `<ExtractedContractPanel data={...}/>`
- `failed`  → red panel with `<RetryExtractionButton/>`.

### Files added

| File | Purpose |
| ---- | ------- |
| [`supabase/migrations/0006_contracts_storage.sql`](../supabase/migrations/0006_contracts_storage.sql) | Private `contracts` bucket + 4 RLS policies on `storage.objects`. Bucket-level `file_size_limit=25 MB`, `allowed_mime_types=['application/pdf']`. |
| [`lib/contracts/schema.ts`](../lib/contracts/schema.ts) | TREC 1-4 Zod schema + `ExtractionError` sentinel + `classifyExtraction()` decoder. The single most important artifact in this slice. |
| [`lib/contracts/storage.ts`](../lib/contracts/storage.ts) | `contractPdfPath`, `createContractDownloadUrl` (5-min signed URLs), `downloadContractPdf` (server-side bytes). |
| [`lib/contracts/extract.ts`](../lib/contracts/extract.ts) | `extractContract(pdfBytes)` — wraps `generateObject` + Sonnet 4.5 + 55s `AbortController`. Never throws. |
| [`app/api/contracts/route.ts`](../app/api/contracts/route.ts) | `POST` — auth → validate → confirm Storage object → INSERT row → download + extract → UPDATE → 201. |
| [`app/api/contracts/[id]/extract/route.ts`](../app/api/contracts/%5Bid%5D/extract/route.ts) | `POST` — retry-only. 409s if `classifyExtraction()` returns `ready`. |
| [`app/(authed)/dashboard/UploadContractButton.tsx`](../app/%28authed%29/dashboard/UploadContractButton.tsx) | Client component: file picker, 25 MB guard, direct browser→Storage upload, modal spinner during extraction, navigate on done. |
| [`app/(authed)/dashboard/page.tsx`](../app/%28authed%29/dashboard/page.tsx) | Dashboard list of contracts (newest first) with status pills + upload button. |
| [`app/(authed)/contracts/[id]/page.tsx`](../app/%28authed%29/contracts/%5Bid%5D/page.tsx) | Detail page: header, signed-URL "Download PDF", branch on extraction state. |
| [`app/(authed)/contracts/[id]/ExtractedContractPanel.tsx`](../app/%28authed%29/contracts/%5Bid%5D/ExtractedContractPanel.tsx) | Read-only sectioned card layout for the success state. |
| [`app/(authed)/contracts/[id]/RetryExtractionButton.tsx`](../app/%28authed%29/contracts/%5Bid%5D/RetryExtractionButton.tsx) | Client component: POST `/api/contracts/[id]/extract` and `router.refresh()`. |

### Refactors

- `app/dashboard/{layout,page}.tsx` → `app/(authed)/{layout,dashboard/page}.tsx`. The route group means `/dashboard` and `/contracts/[id]` share the same auth shell + header. URLs unchanged.
- `lib/supabase/middleware.ts` `PROTECTED_PREFIXES` extended `["/dashboard"]` → `["/dashboard", "/contracts"]`. The `(authed)` layout's `getUser()` is the actual security boundary; middleware is a courtesy.

## Decisions and why

### Direct browser → Storage upload (not via our API route)

Vercel Hobby caps Serverless request bodies at **4.5 MB** — we can't route a 25 MB PDF through our own `POST /api/contracts`. Instead, the browser uses the `@supabase/ssr` browser client to PUT the file straight to Storage, then POSTs only the contract id (a few bytes) to our route. RLS on the `contracts` bucket scopes uploads to the user's own folder so this is safe.

### Synchronous extraction inside POST `/api/contracts`

Per the slice plan, the extraction call is **inline** with the row creation — no background jobs, no polling. The 30-second spinner lives on the upload modal. Reasons:

- Vercel Hobby has no reliable background-work primitive (`waitUntil` is bounded by the same 60s function timeout).
- Polling adds two endpoints and a state machine for the page.
- Synchronous is simply less code, and 30 s of "Reading your contract…" is acceptable UX for a one-shot upload.

`extractContract` aborts at 55 s, leaving ~5 s for Storage download + Postgres writes.

### Failure state lives in `extracted_json`, not a new column

When extraction fails we write `{ "_error": "...", "_failed_at": "..." }` into `extracted_json` instead of adding an `extraction_status` column. `classifyExtraction()` decodes the three states (`pending` / `failed` / `ready`) for both the dashboard list and the detail page. Avoids a schema migration; trivial to migrate to a real status column later if V2 needs it.

### Retry on failure, no manual JSON editing

`POST /api/contracts/[id]/extract` re-runs the extraction. It refuses (409) if the row already classifies as `ready` — re-extracting a successful contract is explicitly out of scope per the brief. Manual JSON edit is also explicitly deferred.

### Route group `(authed)`

`/dashboard` and `/contracts/[id]` both need the same auth gate + header. The `(authed)` route group lets one layout wrap both without changing either URL. This means future `(authed)` routes (Slice 3's chat surface, etc.) drop in without any extra plumbing.

## TREC 1-4 Zod schema

`lib/contracts/schema.ts` is the single source of truth — model output, Postgres `jsonb`, and the UI panel all run off the same `TrecContract` type. Sections covered (matching TREC form 20-18):

- `parties.{buyers, sellers}` — both arrays of `{ name }`. Multi-buyer / multi-seller is common.
- `property.{streetAddress, city, county, state, zip, legalDescription}`
- `salesPrice.{cashPortion, financingPortion, totalSalesPrice}` — numbers, USD.
- `earnestMoney.{amount, escrowAgentName, escrowAgentAddress, additionalAmount, additionalDueDate}`
- `titlePolicy.{issuingCompany, paidBy}` — `paidBy` is `"buyer" | "seller" | "split"`.
- `survey.{type, paidBy, deadlineDays}` — `type` is `"existing" | "new"`.
- `financing.{loanType, contingencyDays}` — `loanType` is `"cash" | "conventional" | "fha" | "va" | "usda" | "other"`.
- `optionPeriod.{optionFee, optionPeriodDays, optionDeadlineDate}`
- `closingDate`
- `possession.{type, daysAfterClosing}` — `type` is `"at_closing" | "after_closing"`.
- `specialProvisions` — verbatim free text.
- `attorneys.{buyerAttorney, sellerAttorney}`
- `listingBroker`, `otherBroker` — both `{ firm, firmLicense, agentName, agentLicense, agentEmail, agentPhone }`.

**Every leaf is `.nullable()`.** Real signed contracts have blank lines, illegible handwriting, and "see addendum" stubs. The system prompt explicitly tells Sonnet 4.5: "Do NOT infer, calculate, or fill in 'reasonable' values. If a field is blank, illegible, crossed out, says 'N/A', or is otherwise missing, return null."

## Env additions

| Var | Source | Required for |
| --- | ------ | ------------ |
| `ANTHROPIC_API_KEY` | <https://console.anthropic.com/settings/keys> | `extractContract()` |

## Manual setup before first use

1. Apply the new migration to your Supabase project:
   ```bash
   supabase db push
   ```
   (or paste `supabase/migrations/0006_contracts_storage.sql` into the SQL editor.)
2. Add `ANTHROPIC_API_KEY` to `.env.local`.
3. `npm run dev`, sign in, click **Upload contract**, pick a TREC 1-4 PDF.

## Verification

1. Empty dashboard shows the "No contracts yet" empty state plus the **Upload contract** button.
2. Upload a real signed TREC 1-4. Modal goes through "Uploading PDF" → "Reading your contract" → navigation completes within ~30 s.
3. `/contracts/[id]` shows the populated panel — parties, address, dates, money, brokers, special provisions.
4. Click **Download PDF** — a new tab opens to the original PDF via a 5-minute signed URL.
5. Back on the dashboard, the new contract is at the top with a green **Ready** pill.
6. Force a failure (e.g., temporarily break `ANTHROPIC_API_KEY`, re-upload) — the contract page shows the red failure panel with the error verbatim and a **Try again** button. Restore the key, click Try again, watch the panel become a successful extraction.
7. Sign out, visit `/contracts/<some-uuid>` — middleware bounces you to `/login`.
8. Sign in as user A, upload a contract, copy the `/contracts/[id]` URL, sign in as user B, visit it — 404 (RLS on `contracts` SELECT plus 404 on the `maybeSingle` miss).

## What was deferred

Out of this slice (per brief):

- **Editing extracted fields** — read-only display only.
- **Re-extracting an existing contract** — only failed/pending rows can run extraction; `POST /api/contracts/[id]/extract` 409s on `ready`.
- **Manual JSON edit on failure** — retry-only.
- **Chat surface** — Slice 3.
- **Tools / Google API calls** — Slice 4.
- **Multiple contracts per chat** — explicitly out of V1 scope.
- **Background extraction with polling UI** — synchronous is fine on Hobby; revisit if we move to Pro.

## Known watch-outs

- **60s Vercel function ceiling.** `extractContract` aborts at 55s. A genuinely long PDF (scanned, very dense) might still time out. Mitigation if we hit it: switch to `streamObject` to keep the connection alive, or break extraction into two passes (page 1–N, page N+1–end).
- **Signed URLs expire after 5 minutes.** A user who keeps `/contracts/[id]` open for 6 minutes and then clicks Download will get a 403. Acceptable for V1 — the page re-issues a fresh URL on every render. Mitigation if it bites: reduce or extend per situation; route the click through a server action that re-mints on demand.
- **Orphaned PDFs.** If the upload to Storage succeeds but the POST to `/api/contracts` fails (network blip, browser crash), the bytes sit in Storage with no row pointing at them. Acceptable for V1; a janitor that drops Storage objects with no matching `contracts.id` after 24h is a future cleanup.
- **`generateObject` is `@deprecated` in AI SDK 6** in favour of `generateText({ output })`. The brief specifies `generateObject`; it still works in v6. Migration path is mechanical if it's ever removed.

## Deviations from the original sketch

- We added a route group refactor (`(authed)`) not strictly required by the brief; it pays for itself in the second authed route landing in the same slice and every authed route afterwards. Pure file move + comment refresh, no behavior change.
- Failure state stored as `{_error, _failed_at}` inside `extracted_json` instead of a new `extraction_status` column. Mentioned at planning time; user approved the in-jsonb approach.
