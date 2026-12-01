import type { Db } from './db.ts';

// Creates or updates the runtime login roles from their connection strings
// (security audit S1.1-2), so a Docker deployment needs no manual SQL:
//   DATABASE_URL       -> e.g. bellspace_app,  member of app_user only
//   AUTH_DATABASE_URL  -> e.g. bellspace_auth, member of auth_user only
// Runs once at start-up as the owner (DB_SETUP_ROLES=true), after migrations.
// A role is skipped when it is the owner itself (one-URL development setups).

const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;
const literal = (s: string) => {
  if (s.includes('\0')) throw new Error('Database passwords cannot contain NUL.');
  return `'${s.replace(/'/g, "''")}'`;
};

function credentials(url: string) {
  const u = new URL(url);
  return { user: decodeURIComponent(u.username), password: decodeURIComponent(u.password) };
}

export async function ensureLoginRoles(db: Db, urls: { app: string; auth: string | null; owner: string | null },
  log: (line: string) => void = () => {}) {
  const owner = urls.owner ? credentials(urls.owner).user : null;
  const wanted = [{ url: urls.app, group: 'app_user' }, ...(urls.auth ? [{ url: urls.auth, group: 'auth_user' }] : [])];
  for (const { url, group } of wanted) {
    const { user, password } = credentials(url);
    if (!owner || user === owner) { log(`Database role setup: ${user} is the owner; not changed.`); continue; }
    if (!ROLE_NAME.test(user)) throw new Error(`Database role name "${user}" is not allowed.`);
    if (!password) throw new Error(`Database role ${user} needs a password in its connection string.`);
    await db.owner(async (tx) => {
      const [exists] = await tx.query('select 1 from pg_roles where rolname = $1', [user]);
      // Always a plain login role: never superuser, never able to create roles or skip row security.
      const attrs = `login password ${literal(password)} nosuperuser nocreaterole nocreatedb noreplication nobypassrls`;
      await tx.exec(exists ? `alter role ${user} with ${attrs}` : `create role ${user} with ${attrs}`);
      await tx.exec(`grant ${group} to ${user}`);
    });
    log(`Database role setup: ${user} (${group}) ready.`);
  }
}
