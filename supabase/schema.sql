-- JOY STUDIO — optional cloud project schema (Supabase)
--
-- Run once in the Supabase SQL editor of your own project, then paste the
-- project URL and the *anon / publishable* key into JOY STUDIO → Settings →
-- Account & Security. Never use the service_role key in a browser app.
--
-- Ownership is enforced by Postgres row level security, not by the client.
-- Photos and RAW files are never stored here: the app rewrites only small
-- workspace metadata (theme/name/language), adjust values and user presets,
-- plus opt-in 480 px JPEG previews under the 'previews' bucket.

create table if not exists public.workspace_state (
  user_id    uuid        not null references auth.users (id) on delete cascade,
  key        text        not null check (key in ('prefs', 'edits', 'presets')),
  value      jsonb       not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

alter table public.workspace_state enable row level security;
-- No policy for the anon role: signed-out requests are denied by default.

drop policy if exists "workspace_state owner select" on public.workspace_state;
create policy "workspace_state owner select" on public.workspace_state
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "workspace_state owner insert" on public.workspace_state;
create policy "workspace_state owner insert" on public.workspace_state
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "workspace_state owner update" on public.workspace_state;
create policy "workspace_state owner update" on public.workspace_state
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "workspace_state owner delete" on public.workspace_state;
create policy "workspace_state owner delete" on public.workspace_state
  for delete to authenticated
  using (auth.uid() = user_id);

-- Private bucket for opt-in JPEG previews. Each object must live under a
-- folder named after the owner's uid: previews/<uid>/<photoId>.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('previews', 'previews', false, 2097152, array['image/jpeg'])
on conflict (id) do update
  set public = false,
      file_size_limit = 2097152,
      allowed_mime_types = array['image/jpeg'];

drop policy if exists "previews owner read" on storage.objects;
create policy "previews owner read" on storage.objects
  for select to authenticated
  using (bucket_id = 'previews' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "previews owner insert" on storage.objects;
create policy "previews owner insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'previews' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "previews owner update" on storage.objects;
create policy "previews owner update" on storage.objects
  for update to authenticated
  using (bucket_id = 'previews' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'previews' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "previews owner delete" on storage.objects;
create policy "previews owner delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'previews' and (storage.foldername(name))[1] = auth.uid()::text);
