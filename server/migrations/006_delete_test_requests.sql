-- Deleting test requests from the staff website (for trying the Chat flow).
-- Only staff who manage accounts, and only requests asked by a test account
-- (accounts.test_account): real students' conversations cannot be deleted
-- here. The request goes with its messages, history, reports and read marks
-- (on delete cascade). Every delete is written to the audit log.

create function public.delete_test_request(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  r public.support_requests;
  messages int;
begin
  perform public.require_manager();
  select * into r from public.support_requests where id = p_id;
  if r.id is null then raise exception 'That request does not exist.' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.accounts where id = r.student_id and test_account) then
    raise exception 'Only requests from test accounts can be deleted.' using errcode = 'P0001';
  end if;
  select count(*) into messages from public.request_messages where request_id = p_id;
  delete from public.support_requests where id = p_id;
  perform public.audit('delete_test_request', r.student_id,
    jsonb_build_object('question', left(r.question, 120), 'status', r.status, 'messages', messages));
  -- Nobody can see a deleted row any more, so tell every signed-in screen to refresh.
  perform pg_notify('bell', json_build_object('t', 'resync')::text);
end $$;

-- Whether the signed-in staff member may delete this request (for the website's button).
create function public.can_delete_request(p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_permission('manage_accounts') and exists (
    select 1 from public.support_requests r join public.accounts a on a.id = r.student_id
    where r.id = p_id and a.test_account)
$$;

revoke execute on function public.delete_test_request(uuid), public.can_delete_request(uuid) from public;
grant execute on function public.delete_test_request(uuid), public.can_delete_request(uuid) to app_user;
