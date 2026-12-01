-- Announcement details (shown as "Announcements"; the table and API stay "updates"), from
-- what the College and Career Center posts: end dates and sign-up deadlines, a kind, who it
-- is for, several photos, PDF files and labeled links. The server checks the same rules
-- (server/src/routes/updates.ts); these checks hold even if it did not.

-- An earlier draft of this migration (012_announcement_links.sql, never released) added a
-- single link column on development databases; links below replace it.
alter table public.updates drop column if exists link_url;

-- https links with a real host name only: never javascript: or other schemes.
create function public.valid_update_link(u text) returns boolean
language sql immutable as $$
  select u is not null and length(u) <= 500
    and u ~ '^https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}(:[0-9]+)?([/?#][^[:space:]]*)?$'
$$;

-- links: [{ "label": "Sign-up form", "url": "https://..." }], at most 4.
create function public.valid_update_links(j jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(j) = 'array' and jsonb_array_length(j) <= 4 and not exists (
    select 1 from jsonb_array_elements(j) e
    where jsonb_typeof(e) <> 'object'
      or not public.valid_update_link(e ->> 'url')
      or length(coalesce(e ->> 'label', '')) > 60)
$$;

-- files: [{ "path": "<uuid>.pdf", "name": "Flyer.pdf", "size": 12345 }], at most 4 PDFs.
create function public.valid_update_files(j jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(j) = 'array' and jsonb_array_length(j) <= 4 and not exists (
    select 1 from jsonb_array_elements(j) e
    where jsonb_typeof(e) <> 'object'
      or coalesce(e ->> 'path', '') !~ '^[a-z0-9-]{8,80}\.pdf$'
      or length(coalesce(e ->> 'name', '')) not between 1 and 100
      or jsonb_typeof(e -> 'size') <> 'number')
$$;

alter table public.updates
  add column ends_at timestamptz,
  add column deadline_at timestamptz,
  add column kind text check (kind in
    ('event', 'college_visit', 'volunteer', 'program', 'scholarship', 'job', 'dual_enrollment', 'reminder')),
  add column grades smallint[] not null default '{}' check (grades <@ '{9,10,11,12}'::smallint[]),
  add column audience_note text check (length(audience_note) <= 80),
  -- Photos in order; the first is also photo_path (the card picture older apps show).
  add column photos text[] not null default '{}' check (
    cardinality(photos) <= 4
    and array_to_string(photos, ' ') ~ '^([a-z0-9-]{8,80}\.(jpg|png|webp|heic)( |$))*$'),
  add column files jsonb not null default '[]' check (public.valid_update_files(files)),
  add column links jsonb not null default '[]' check (public.valid_update_links(links)),
  add constraint updates_ends_after_start check (ends_at is null or (starts_at is not null and ends_at >= starts_at));

-- Existing photos become the first (only) photo.
update public.updates set photos = array[photo_path] where photo_path is not null;
