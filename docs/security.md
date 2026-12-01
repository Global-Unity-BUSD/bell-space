# Security

How Bell Space protects student data, what is in place, and what comes next. The
full plan, from the 2026-11-30 audit, is in three phases: S1 (done, below), S2 and S3.

## What is in place

**Access rules live in the database.** Every request runs in its own transaction as
the `app_user` role with row-level security; changes go through checked functions
(`server/migrations/`), tested in `server/tests/rules.test.ts`. Chat sections,
supervision, guides, pins and Announcements editors are all enforced there, not only on screen.

**Database logins (S1.1-2).** Three logins, each with only what it needs:

| Login | Member of | Used for |
| --- | --- | --- |
| owner (`MIGRATE_DATABASE_URL`) | owns the schema | migrations at start-up, admin scripts; closed after start-up |
| `bellspace_app` (`DATABASE_URL`) | `app_user` | everything at runtime |
| `bellspace_auth` (`AUTH_DATABASE_URL`) | `auth_user` | sign-in only |

`bellspace_app` cannot read password hashes, create sessions, run programs, or turn off
row security. Only `auth_user` can call `auth_lookup` and `session_create` (migration
009), and it can read no tables. In Docker the two logins are created at start-up from
their URLs (`DB_SETUP_ROLES=true`, `server/src/dbRoles.ts`).

**Sign-in.** scrypt password hashes; 256-bit session tokens stored only as SHA-256 hashes;
the website uses an httpOnly, SameSite=Strict cookie plus a required `X-Bell-Client`
header on changes; the app keeps its token in the phone's secure storage (iOS Keychain,
Android Keystore; S1.6). Release builds accept only an https server address.

**Rate limits (S1.4-5, `server/src/limits.ts`).** Failed sign-ins: 10 per 15 minutes per
address and email, 30 per hour per email from any address (password spraying), 100 per
15 minutes per address. Actions per account: 30 messages a minute, 5 new questions an
hour, 5 reports a day, 20 photo or PDF uploads an hour, 60 pin changes a minute. One open report per person per
conversation (migration 010). Flooding the limiter with new keys never resets a blocked
key. Failed and blocked sign-ins are logged with the address and a short hash of the
email (no passwords, no readable emails).

**Network (S1.3).** The server is meant to sit behind BUSD's HTTPS reverse proxy.
`TRUST_PROXY` believes only that proxy (`true` = one hop, or its address), so clients
cannot fake their address in `X-Forwarded-For`. In Docker the port listens on this
machine only unless `BIND_ADDRESS` says otherwise.

**Backups (S1.7, `deploy/backup.sh`).** Encrypted to a public key (`age` or `gpg`) whose
private key BUSD IT keeps off the server; the script refuses to write unencrypted backups
unless told it is local testing. Files are private to the backup user; a failed run
leaves nothing behind; an optional second copy goes to `BACKUP_COPY_DIR`. Test a restore
every month.

**Other.** Security headers (CSP, nosniff, no framing, no referrer), 64 KB request bodies,
photo and PDF types checked from the file's bytes, announcement links https only
(checked by the server and the database), no secrets in git (`.env` files ignored).

## Known gaps and next steps

- **Identity inside the database.** Row rules trust the `app.account_id` setting that the
  server sets per transaction. SQL running as `bellspace_app` could set it to another
  account. That needs SQL injection, and none is known (all SQL is parameterized or
  whitelisted), but phase S2 should bind the identity to the session itself (for example,
  set the session token hash and let `current_account()` look it up).
- **Phase S2:** staff 2-step sign-in (authenticator codes), live-socket limits and Origin
  check, expired-session clean-up and "sign out everywhere", narrower row rules for staff
  reading accounts, photo metadata removal and orphan clean-up, longer staff passwords and
  a common-password list, 1-year retention of resolved chats, alerts for IT.
- **Phase S3 (before going live):** container hardening (pinned images, no extra
  privileges, read-only file system, secrets from files), Google Workspace sign-in after
  BUSD agrees, an outside review and BUSD's privacy review. Bell Space does not claim
  compliance with any student-privacy law; that review is the district's.
