-- ─────────────────────────────────────────────────────────────────────────────
-- 0006_contracts_storage
--
-- Private Supabase Storage bucket for uploaded TREC 1-4 PDFs. Objects are
-- laid out as `<user_id>/<contract_id>.pdf`, which lets us scope RLS by
-- inspecting the first folder segment of the object name.
--
-- Bucket-level enforcement:
--   - file_size_limit: 25 MB (matches client-side validation in the
--     UploadContractButton component; gives us a server-side floor in
--     case the client check is bypassed).
--   - allowed_mime_types: only application/pdf.
--   - public: false. All reads happen through short-lived signed URLs
--     issued by the server (lib/contracts/storage.ts).
-- ─────────────────────────────────────────────────────────────────────────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
    'contracts',
    'contracts',
    false,
    26214400,                       -- 25 * 1024 * 1024
    array['application/pdf']
)
on conflict (id) do update set
    public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- RLS on storage.objects is enabled by default in Supabase. Policies below
-- restrict every op on the contracts bucket to objects whose first folder
-- segment matches the caller's auth.uid().
--
-- storage.foldername(name) returns text[] of the path segments; [1] is the
-- first directory. We compare it to auth.uid()::text because object names
-- are plain text.

create policy "Users can read their own contract PDFs"
    on storage.objects for select
    using (
        bucket_id = 'contracts'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );

create policy "Users can upload contract PDFs to their own folder"
    on storage.objects for insert
    with check (
        bucket_id = 'contracts'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );

create policy "Users can update their own contract PDFs"
    on storage.objects for update
    using (
        bucket_id = 'contracts'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    )
    with check (
        bucket_id = 'contracts'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );

create policy "Users can delete their own contract PDFs"
    on storage.objects for delete
    using (
        bucket_id = 'contracts'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );
