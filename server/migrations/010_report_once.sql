-- One open report per person per conversation (security audit S1.5): reporting
-- the same conversation again while staff have not handled the first report
-- adds nothing and could flood the staff queue.

-- Earlier duplicates (from before this rule): keep the newest open one.
update public.reports r set resolved_at = now()
where r.resolved_at is null and exists (
  select 1 from public.reports newer
  where newer.request_id = r.request_id and newer.reporter_id = r.reporter_id
    and newer.resolved_at is null and (newer.created_at, newer.id) > (r.created_at, r.id));

create unique index reports_one_open on public.reports (request_id, reporter_id) where resolved_at is null;

create or replace function public.report_request(p_id uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if not public.is_party(p_id) then raise exception 'Not your request.' using errcode = '42501'; end if;
  if exists (select 1 from public.reports where request_id = p_id and reporter_id = public.current_account() and resolved_at is null) then
    raise exception 'You already reported this conversation. Staff will look at it.' using errcode = 'P0001';
  end if;
  insert into public.reports (request_id, reporter_id, reporter_name, reason)
  values (p_id, public.current_account(), public.my_name(), btrim(p_reason)) returning id into rid;
  perform public.log_event(p_id, 'reported');
  return rid;
end $$;
