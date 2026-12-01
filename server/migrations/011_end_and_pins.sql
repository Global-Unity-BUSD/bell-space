-- Ending a conversation, reporting for 7 days after it ends, and pinned conversations.

-- ---------------------------------------------------------------- ending a conversation

-- The student, or the guide assigned to it, can end a conversation. It goes to staff
-- follow-up (staff decide when it is resolved), and the student can still write to staff
-- there. The guide's part is over: guides write only while the request is with them.
-- Replaces the guide's "Mark done" in the app; mark_guide_done stays for older app versions.
create function public.end_conversation(p_id uuid, p_reason text) returns public.support_requests
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.current_account();
  rec public.support_requests;
begin
  update public.support_requests set status = 'follow_up', updated_at = now()
  where id = p_id and (
    (guide_id = me and status = 'with_guide')
    or (student_id = me and status in ('with_guide', 'with_staff')))
  returning * into rec;
  if rec.id is null then
    raise exception 'Only the student or the assigned guide can end this conversation while it is open.' using errcode = 'P0001';
  end if;
  perform public.log_event(p_id, 'ended', nullif(left(btrim(coalesce(p_reason, '')), 500), ''));
  return rec;
end $$;

-- As in migration 007, except that a guide writes only while the request is with them.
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
  elsif me = r.guide_id then
    if r.status <> 'with_guide' then
      raise exception 'This conversation has ended. Staff will follow up with the student.' using errcode = 'P0001';
    end if;
    role := 'guide';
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

-- ---------------------------------------------------------------- reporting

-- Reports: while the conversation is open, and for 7 days after it was resolved (a guide
-- may end a conversation without really helping). One open report per person (010).
create or replace function public.report_request(p_id uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if not public.is_party(p_id) then raise exception 'Not your request.' using errcode = '42501'; end if;
  if exists (select 1 from public.support_requests
    where id = p_id and status = 'resolved' and resolved_at < now() - interval '7 days') then
    raise exception 'This conversation ended more than 7 days ago, so it can no longer be reported.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.reports where request_id = p_id and reporter_id = public.current_account() and resolved_at is null) then
    raise exception 'You already reported this conversation. Staff will look at it.' using errcode = 'P0001';
  end if;
  insert into public.reports (request_id, reporter_id, reporter_name, reason)
  values (p_id, public.current_account(), public.my_name(), btrim(p_reason)) returning id into rid;
  perform public.log_event(p_id, 'reported');
  return rid;
end $$;

-- Whether the signed-in person has a report on this conversation that staff have not
-- handled yet (the app shows "Reported" instead of the Report button, also after a restart).
create function public.my_report_open(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.reports
    where request_id = p_id and reporter_id = public.current_account() and resolved_at is null)
$$;

-- Unread for staff (migration 007): an ended conversation counts as new, and so does a
-- report made after the conversation was resolved (allowed for 7 days), until opened.
create or replace function public.unread_requests() returns setof uuid
language sql stable security definer set search_path = public as $$
  select r.id from public.support_requests r
  left join public.request_reads seen on seen.request_id = r.id and seen.account_id = public.current_account()
  where public.staff_covers(r.id)
    and (r.status <> 'resolved' or exists (select 1 from public.request_events e
      where e.request_id = r.id and e.kind = 'reported' and e.id > coalesce(seen.seen_event_id, 0)
        and e.id > (select max(done.id) from public.request_events done
          where done.request_id = r.id and done.kind in ('resolved', 'withdrawn'))))
    and (seen.request_id is null
      or exists (select 1 from public.request_messages m
        where m.request_id = r.id and m.id > seen.seen_message_id and m.sender_role in ('student', 'guide')
          and public.staff_reads_thread(r.id))
      or exists (select 1 from public.request_events e
        where e.request_id = r.id and e.id > seen.seen_event_id and e.kind in ('declined', 'guide_done', 'ended', 'reported')))
$$;

-- ---------------------------------------------------------------- pins

-- Each person pins up to 5 conversations to the top of their own lists (app and website).
-- Only conversations they can see; a pin stops showing when access ends (for example
-- after forwarding to another section) and is deleted with the conversation.
create table public.request_pins (
  account_id uuid not null references public.accounts (id) on delete cascade,
  request_id uuid not null references public.support_requests (id) on delete cascade,
  pinned_at timestamptz not null default now(),
  primary key (account_id, request_id)
);
create index request_pins_request on public.request_pins (request_id);
-- No direct access: only through the functions below.
alter table public.request_pins enable row level security;

create function public.set_request_pin(p_id uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := public.current_account();
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if not p_on then
    delete from public.request_pins where account_id = me and request_id = p_id;
    return;
  end if;
  if not public.can_see_request(p_id) then raise exception 'Not your request.' using errcode = '42501'; end if;
  -- One pin change per person at a time, so two quick taps cannot pass the limit together.
  perform pg_advisory_xact_lock(hashtextextended('request_pins:' || me::text, 0));
  if exists (select 1 from public.request_pins where account_id = me and request_id = p_id) then return; end if;
  if (select count(*) from public.request_pins p where p.account_id = me and public.can_see_request(p.request_id)) >= 5 then
    raise exception 'You can pin up to 5 conversations. Unpin one first.' using errcode = 'P0001';
  end if;
  -- Pins on conversations no longer visible do not count, and are cleared now.
  delete from public.request_pins p where p.account_id = me and not public.can_see_request(p.request_id);
  insert into public.request_pins (account_id, request_id) values (me, p_id);
end $$;

create function public.my_pins() returns setof uuid
language sql stable security definer set search_path = public as $$
  select request_id from public.request_pins
  where account_id = public.current_account() and public.can_see_request(request_id)
  order by pinned_at desc
$$;

revoke execute on function public.end_conversation(uuid, text), public.my_report_open(uuid),
  public.set_request_pin(uuid, boolean), public.my_pins() from public;
grant execute on function public.end_conversation(uuid, text), public.my_report_open(uuid),
  public.set_request_pin(uuid, boolean), public.my_pins() to app_user;
