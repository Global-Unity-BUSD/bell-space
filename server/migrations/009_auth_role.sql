-- Sign-in functions get their own role (security audit S1.2).
-- auth_lookup returns password hashes and session_create makes a session for any
-- enabled account, so the everyday role (app_user) must not be able to call them:
-- SQL run as app_user could otherwise read hashes or mint a session for anyone.
-- The server's sign-in code uses a separate connection (AUTH_DATABASE_URL, login
-- role bellspace_auth, a member of auth_user only); everything else uses app_user.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'auth_user') then
    create role auth_user nologin;
  end if;
end $$;

grant usage on schema public to auth_user;

revoke execute on function public.auth_lookup(text), public.session_create(uuid, text, text, integer) from app_user;
grant execute on function public.auth_lookup(text), public.session_create(uuid, text, text, integer),
  public.session_resolve(text), public.session_delete(text) to auth_user;
