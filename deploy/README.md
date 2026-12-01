# Installing Bell Space on the school server

Bell Space runs as two Docker containers on one machine: PostgreSQL 17 (`db`) and
the Bell Space server (`server`), which serves the `/v1/` API, live hints at
`/v1/live` and the staff website. HTTPS comes from a reverse proxy in front
(BUSD's). How the parts fit together: [../docs/architecture.md](../docs/architecture.md).
Security design: [../docs/security.md](../docs/security.md).

| File | What it is |
| --- | --- |
| `docker-compose.yml` | The two services, their settings and volumes |
| `.env.example` | The settings to copy into `.env` (never committed) |
| `server.Dockerfile` | Builds the staff website, then the server image that serves it |
| `backup.sh` | Encrypted backup of the database and the uploaded files |

## Install

You need Docker with Compose and a copy of this repository on the server.

1. Go to this folder and create the settings file:

   ```bash
   cd deploy
   cp .env.example .env
   ```

2. In `.env`, set the three passwords to long random values. `.env.example`
   shows how to generate one:

   ```bash
   node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
   ```

   | Setting | Login it is for |
   | --- | --- |
   | `POSTGRES_PASSWORD` | `bellspace`, the database owner (migrations only) |
   | `APP_DB_PASSWORD` | `bellspace_app`, everyday server work |
   | `AUTH_DB_PASSWORD` | `bellspace_auth`, sign-in only |

3. Check the network settings in `.env`:

   | Setting | Default | Meaning |
   | --- | --- | --- |
   | `PORT` | `8787` | Port on the host that the HTTPS proxy forwards to |
   | `BIND_ADDRESS` | `127.0.0.1` | Where that port listens: `127.0.0.1` when the proxy runs on this machine, the proxy-facing address otherwise. `0.0.0.0` only for local testing. |
   | `TRUST_PROXY` | `true` | Which proxy to believe for client addresses: `true` = exactly one proxy, a hop count, or the proxy's address(es), for example `10.0.0.5`. Never trust every hop, or clients could fake their address. |
   | `COOKIE_SECURE` | `true` | The website cookie is sent over HTTPS only. Keep `true` in production. |

4. Build and start:

   ```bash
   docker compose up -d --build
   ```

   At start-up the server runs the database migrations as the owner, creates or
   updates the two restricted logins, then closes the owner connection.

5. Check that it answers:

   ```bash
   curl http://127.0.0.1:8787/v1/health      # {"ok":true}  (use your PORT if you changed it)
   ```

6. Create the first staff account. It asks for the password twice at a hidden
   prompt (at least 8 characters):

   ```bash
   docker compose exec server npm run create-staff -- --email you@school.org --name "Your Name" --all
   ```

   `--all` makes it a Chats + Announcements account (Chats, Announcements and
   Accounts). Without `--all` the account can only manage accounts. Running the
   command again for the same email repairs that account. Everyone else is
   created on the website, on the Accounts page.

7. Put the HTTPS reverse proxy in front, forwarding to `PORT`. It must also
   forward WebSocket connections, which the app and the website use for
   `/v1/live`. Then set `TRUST_PROXY` to match it.

## The three database logins

| Login | Used for |
| --- | --- |
| owner (`bellspace`, `MIGRATE_DATABASE_URL`) | Migrations at start-up and admin scripts such as `create-staff`; closed after start-up |
| `bellspace_app` (`DATABASE_URL`) | Everything at runtime, as the `app_user` role |
| `bellspace_auth` (`AUTH_DATABASE_URL`) | Sign-in only, as the `auth_user` role |

`docker-compose.yml` builds the three connection strings from the passwords in
`.env`, and `DB_SETUP_ROLES=true` makes the server create or update the two
restricted logins at start-up (`server/src/dbRoles.ts`), so no manual SQL is
needed. What each login can and cannot do: [../docs/security.md](../docs/security.md).

## Data volumes

| Volume | Mounted at | Holds |
| --- | --- | --- |
| `db-data` | `/var/lib/postgresql/data` in `db` | The database |
| `server-data` | `/data` in `server` | Uploaded announcement photos and PDFs (`/data/photos`) |

Both survive `docker compose up -d --build` and restarts. The backup below copies
both off the machine.

## Updating to a new version

```bash
cd deploy
git pull
docker compose up -d --build
```

Migrations run when the server starts, so the database is updated with it. The
website is rebuilt inside the image. Check the logs afterwards (below).

## Backups

`backup.sh` writes the database (`pg_dump`) and the uploaded files (`/data/photos`,
photos and PDFs) into `deploy/backups/`. Backups hold student chats, so they must
be encrypted to a public key whose private key BUSD IT keeps off this server. The
script refuses to run without one.

1. Set one of these in `deploy/.env`:

   | Setting | Tool |
   | --- | --- |
   | `BACKUP_AGE_RECIPIENT=age1...` | `age` (create a key pair with `age-keygen -o key.txt`) |
   | `BACKUP_GPG_RECIPIENT=<key id or email>` | `gpg` (the public key imported on this server) |

   Optional: `BACKUP_COPY_DIR=/mnt/backup-share` also copies each backup to another
   machine or share.

2. Run it from this folder to test it:

   ```bash
   cd deploy
   ./backup.sh
   ```

3. Run it every night with cron, for example at 2:30:

   ```text
   30 2 * * * cd /path/to/bell-space/deploy && ./backup.sh
   ```

The script keeps 30 days of files in `deploy/backups/` and deletes older ones
there (not in `BACKUP_COPY_DIR`). A failed or empty backup is removed and the
script exits with an error. `BACKUP_ALLOW_PLAINTEXT=1` skips encryption and is
for local testing only.

### Restore

1. Decrypt the database file with the private key:

   ```bash
   age -d -i key.txt db_<stamp>.dump.age > db.dump
   # or: gpg -d db_<stamp>.dump.gpg > db.dump
   ```

2. Create a database, then restore into it:

   ```bash
   pg_restore -U bellspace -d <db> --no-owner < db.dump
   ```

The photos archive (`photos_<stamp>.tgz.age` or `.gpg`) holds the `photos` folder
from `/data`. Test a restore every month ([../docs/security.md](../docs/security.md)).

## Logs

```bash
docker compose logs server
docker compose logs -f server     # follow new lines
```

Failed and blocked sign-ins are logged with the address and a short hash of the
email, never the password.

## Server size

The stack itself is small: one Node server and one PostgreSQL database. No load
measurements have been made yet, so there are no tested numbers for CPU, memory
or the number of users. Uploaded photos and PDFs (up to 10 MB each) and the
backups are what grow over time.
