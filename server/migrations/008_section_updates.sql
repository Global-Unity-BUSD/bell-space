-- Updates by section: an update belongs to a chat section (Sports, Clubs &
-- School Events, ...) or is school-wide (section null).
-- Section staff (staff_sections, migration 007) post, edit and delete only their
-- own sections' updates; staff with the Updates permission manage all of them.
-- Students and signed-out visitors still see every published update.

alter table public.updates add column section text check (section = any (public.section_topics()));

-- Whether the signed-in staff member may write updates for this section (null = school-wide).
create function public.can_edit_update_section(p_section text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_permission('updates') or (p_section is not null and exists (
    select 1 from public.staff_sections s join public.accounts a on a.id = s.account_id
    where s.account_id = public.current_account() and s.section = p_section and a.kind = 'staff' and not a.disabled))
$$;

-- Whether the signed-in staff member may post updates at all (the Updates page, photo uploads).
create function public.can_post_updates() returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_permission('updates') or exists (
    select 1 from public.staff_sections s join public.accounts a on a.id = s.account_id
    where s.account_id = public.current_account() and a.kind = 'staff' and not a.disabled)
$$;

drop policy "updates: published or editors" on public.updates;
drop policy "updates: editors insert" on public.updates;
drop policy "updates: editors update" on public.updates;
drop policy "updates: editors delete" on public.updates;
create policy "updates: published, or editors of its section" on public.updates for select to app_user
  using (status = 'published' or public.can_edit_update_section(section));
create policy "updates: editors of its section insert" on public.updates for insert to app_user
  with check (public.can_edit_update_section(section));
-- Both checks: no editing another section's update, and no moving yours into another section.
create policy "updates: editors of its section update" on public.updates for update to app_user
  using (public.can_edit_update_section(section)) with check (public.can_edit_update_section(section));
create policy "updates: editors of its section delete" on public.updates for delete to app_user
  using (public.can_edit_update_section(section));

revoke execute on function public.can_edit_update_section(text), public.can_post_updates() from public;
grant execute on function public.can_edit_update_section(text), public.can_post_updates() to app_user;
