-- Chat sections: students choose a section, and only that section's staff see,
-- receive and answer the conversation.
--   Sections: academics (Classes & Academic Planning), college_career (College & Career),
--             sports (Sports), clubs_events (Clubs & School Events; was "clubs").
--   The other topics (navigation, new_student, other) stay general.
-- A support staff member assigned to one or more sections (staff_sections) sees
-- only those sections. A support staff member with no section sees only the
-- general topics. Enforced here, in the access rules, not only in the website.
-- Staff can forward a request that is still in To review to another section.

-- "Clubs" becomes "Clubs & School Events"; existing requests and guides keep it.
alter type public.request_topic rename value 'clubs' to 'clubs_events';
alter type public.request_topic add value 'academics';
alter type public.request_topic add value 'college_career';
alter type public.request_topic add value 'sports';

-- Text, not the enum: new enum values cannot be used in the transaction that adds them.
create function public.section_topics() returns text[]
language sql immutable as $$ select array['academics', 'college_career', 'sports', 'clubs_events'] $$;

create table public.staff_sections (
  account_id uuid not null references public.accounts (id) on delete cascade,
  section text not null check (section = any (public.section_topics())),
  primary key (account_id, section)
);
alter table public.staff_sections enable row level security;
grant select on public.staff_sections to app_user;
create policy "sections: own or managers" on public.staff_sections for select to app_user
  using (account_id = public.current_account() or public.has_permission('manage_accounts'));

-- Whether the signed-in staff member handles requests with this topic.
create function public.staff_handles_topic(p_topic text) returns boolean
language sql stable security definer set search_path = public as $$
  select case when p_topic = any (public.section_topics())
    then exists (select 1 from public.staff_sections where account_id = public.current_account() and section = p_topic)
    else not exists (select 1 from public.staff_sections where account_id = public.current_account()) end
$$;

-- Support staff whose section (or general) covers this request.
create function public.staff_covers(r uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_permission('support') and exists (
    select 1 from public.support_requests x where x.id = r and public.staff_handles_topic(x.topic::text))
$$;

-- ---------------------------------------------------------------- who sees what

create or replace function public.can_see_request(r uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_party(r) or public.staff_covers(r)
$$;

create or replace function public.staff_reads_thread(r uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.staff_covers(r) and (
    public.supervise_all()
    or exists (select 1 from public.reports p where p.request_id = r)
    or exists (select 1 from public.support_requests x where x.id = r
      and (x.status in ('with_staff', 'follow_up') or x.staff_id = public.current_account())))
$$;

drop policy "events: support" on public.request_events;
create policy "events: staff of the request's section" on public.request_events for select to app_user
  using (public.staff_covers(request_id));
drop policy "reports: support" on public.reports;
create policy "reports: staff of the request's section" on public.reports for select to app_user
  using (public.staff_covers(request_id));

-- ---------------------------------------------------------------- staff actions, section-checked

create or replace function public.assign_guide(p_id uuid, p_guide uuid) returns public.support_requests
language plpgsql security definer set search_path = public as $$
declare rec public.support_requests;
begin
  if not public.has_permission('support') then raise exception 'Only support staff can assign guides.' using errcode = '42501'; end if;
  if not public.staff_covers(p_id) then raise exception 'Not your request.' using errcode = '42501'; end if;
  if not public.is_active_guide(p_guide) then raise exception 'That account is not an active guide.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.support_requests where id = p_id and student_id = p_guide) then
    raise exception 'A guide cannot be assigned their own request.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.support_requests where id = p_id and status = 'with_staff' and sensitive) then
    raise exception 'Sensitive requests stay with staff.' using errcode = 'P0001';
  end if;
  update public.support_requests set status = 'with_guide', guide_id = p_guide,
    guide_name = (select display_name from public.accounts where id = p_guide),
    assigned_by = public.current_account(), assigned_at = now(), updated_at = now()
  where id = p_id and (status = 'submitted' or (status = 'with_staff' and not sensitive))
  returning * into rec;
  if rec.id is null then raise exception 'This request is not waiting for review.' using errcode = 'P0001'; end if;
  perform public.log_event(p_id, 'assigned', rec.guide_name);
  return rec;
end $$;

create or replace function public.keep_with_staff(p_id uuid) returns public.support_requests
language plpgsql security definer set search_path = public as $$
declare rec public.support_requests;
begin
  if not public.has_permission('support') then raise exception 'Only support staff can take requests.' using errcode = '42501'; end if;
  if not public.staff_covers(p_id) then raise exception 'Not your request.' using errcode = '42501'; end if;
  update public.support_requests set status = 'with_staff', sensitive = true,
    staff_id = public.current_account(), staff_name = public.my_name(), updated_at = now()
  where id = p_id and status = 'submitted'
  returning * into rec;
  if rec.id is null then raise exception 'This request is not waiting for review.' using errcode = 'P0001'; end if;
  perform public.log_event(p_id, 'kept_by_staff');
  return rec;
end $$;

create or replace function public.resolve_request(p_id uuid, p_note text) returns public.support_requests
language plpgsql security definer set search_path = public as $$
declare rec public.support_requests;
begin
  if not public.has_permission('support') then raise exception 'Only support staff can resolve requests.' using errcode = '42501'; end if;
  if not public.staff_covers(p_id) then raise exception 'Not your request.' using errcode = '42501'; end if;
  update public.support_requests set status = 'resolved', resolved_at = now(), updated_at = now(),
    resolution_note = nullif(left(btrim(coalesce(p_note, '')), 1000), ''),
    staff_id = coalesce(staff_id, public.current_account()), staff_name = coalesce(staff_name, public.my_name())
  where id = p_id and status <> 'resolved'
  returning * into rec;
  if rec.id is null then raise exception 'This request is already resolved.' using errcode = 'P0001'; end if;
  perform public.log_event(p_id, 'resolved', rec.resolution_note);
  return rec;
end $$;

create or replace function public.resolve_report(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r uuid;
begin
  if not public.has_permission('support') then raise exception 'Only support staff can resolve reports.' using errcode = '42501'; end if;
  select request_id into r from public.reports where id = p_id;
  if r is null or not public.staff_covers(r) then raise exception 'Not your request.' using errcode = '42501'; end if;
  update public.reports set resolved_at = now(), resolved_by = public.current_account()
  where id = p_id and resolved_at is null returning request_id into r;
  if r is not null then perform public.log_event(r, 'report_resolved'); end if;
end $$;

create or replace function public.send_message(p_id uuid, p_body text) returns public.request_messages
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.current_account();
  r public.support_requests;
  role text;
  rec public.request_messages;
begin
  select * into r from public.support_requests where id = p_id;
  -- Staff of the request's section writing during review take the request first (migration 004).
  if r.id is not null and r.status = 'submitted' and public.staff_covers(p_id) and me <> r.student_id then
    update public.support_requests set status = 'with_staff', staff_id = me, staff_name = public.my_name(), updated_at = now()
    where id = p_id and status = 'submitted'
    returning * into r;
    if r.id is null then raise exception 'This request is not waiting for review.' using errcode = 'P0001'; end if;
    perform public.log_event(p_id, 'taken_by_staff');
  end if;
  if r.id is null or not public.can_read_thread(p_id) then
    raise exception 'Not your request.' using errcode = '42501';
  end if;
  if r.status in ('submitted', 'resolved') then
    raise exception 'Messages can be sent only while the request is open with a guide or staff.' using errcode = 'P0001';
  end if;
  if me = r.student_id then role := 'student';
  elsif me = r.guide_id and r.status in ('with_guide', 'follow_up') then role := 'guide';
  elsif public.staff_reads_thread(p_id) then
    role := 'staff';
    if r.staff_id is null then
      update public.support_requests set staff_id = me, staff_name = public.my_name(), updated_at = now() where id = p_id;
    end if;
  else
    raise exception 'You cannot send messages in this request.' using errcode = '42501';
  end if;
  insert into public.request_messages (request_id, sender_id, sender_role, sender_name, body)
  values (p_id, me, role, public.my_name(), btrim(p_body)) returning * into rec;
  return rec;
end $$;

create or replace function public.unread_requests() returns setof uuid
language sql stable security definer set search_path = public as $$
  select r.id from public.support_requests r
  left join public.request_reads seen on seen.request_id = r.id and seen.account_id = public.current_account()
  where public.staff_covers(r.id) and r.status <> 'resolved'
    and (seen.request_id is null
      or exists (select 1 from public.request_messages m
        where m.request_id = r.id and m.id > seen.seen_message_id and m.sender_role in ('student', 'guide')
          and public.staff_reads_thread(r.id))
      or exists (select 1 from public.request_events e
        where e.request_id = r.id and e.id > seen.seen_event_id and e.kind in ('declined', 'guide_done', 'reported')))
$$;

-- ---------------------------------------------------------------- forwarding and assigning sections

-- Move a request that is still in To review to another section (or to the general topics).
-- The staff who forwarded it no longer see it unless they also handle the new one.
create function public.forward_request(p_id uuid, p_topic public.request_topic) returns public.support_requests
language plpgsql security definer set search_path = public as $$
declare
  rec public.support_requests;
  old_topic text;
begin
  if not public.staff_covers(p_id) then raise exception 'Not your request.' using errcode = '42501'; end if;
  select topic::text into old_topic from public.support_requests where id = p_id;
  if old_topic = p_topic::text then raise exception 'The request is already in that section.' using errcode = 'P0001'; end if;
  update public.support_requests set topic = p_topic, updated_at = now()
  where id = p_id and status = 'submitted'
  returning * into rec;
  if rec.id is null then raise exception 'Only a request still in To review can be forwarded.' using errcode = 'P0001'; end if;
  perform public.log_event(p_id, 'forwarded', old_topic || ' > ' || p_topic::text);
  return rec;
end $$;

-- Which sections a support staff member handles (none = the general topics).
create function public.set_staff_sections(p_account uuid, p_sections text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_manager();
  if (select kind from public.accounts where id = p_account) is distinct from 'staff' then
    raise exception 'Sections are for staff accounts.' using errcode = 'P0001';
  end if;
  if exists (select 1 from unnest(p_sections) s where not (s = any (public.section_topics()))) then
    raise exception 'Unknown section.' using errcode = 'P0001';
  end if;
  delete from public.staff_sections where account_id = p_account;
  insert into public.staff_sections (account_id, section) select p_account, s from unnest(p_sections) as s group by s;
  perform public.audit('set_sections', p_account, jsonb_build_object('sections', p_sections));
end $$;

revoke execute on function public.section_topics(), public.staff_handles_topic(text), public.staff_covers(uuid),
  public.forward_request(uuid, public.request_topic), public.set_staff_sections(uuid, text[]) from public;
grant execute on function public.section_topics(), public.staff_handles_topic(text), public.staff_covers(uuid),
  public.forward_request(uuid, public.request_topic), public.set_staff_sections(uuid, text[]) to app_user;
