# Bell Space

Student app for Burbank High School: indoor campus maps and directions, school
Announcements, a staff-supervised support Chat, and Q&A. Staff manage Announcements and
Chat on a website. Everything runs on one school-managed server.

* Scope and status: [docs/project.md](docs/project.md) and [TODO.md](TODO.md)
* How the parts fit together: [docs/architecture.md](docs/architecture.md)
* New to the code: [docs/developer-guide.md](docs/developer-guide.md)
* What changed recently: [docs/changelog.md](docs/changelog.md)
* All documentation: [docs/README.md](docs/README.md)
* Rules for AI agents working here: [AGENTS.md](AGENTS.md)

## What it does

| Part | For | Status |
| --- | --- | --- |
| **Navigation** | Students | Campus map with three floors, search, pan and pinch with smooth physics, directions over checked routes only. Live location is an iPhone experiment. |
| **Announcements** | Students read, staff post | Types, dates and sign-up deadlines, grades, photos, PDFs and links. Newest or Upcoming, filtered by section, type and grade. Staff can write versions in Spanish, Armenian and Russian. |
| **Chat** | Students and guides, supervised by staff | Staff review each question and assign a trained student guide, or keep it with staff. Either side can end the conversation, report it, or pin up to 5 conversations. |
| **Q&A** | Students | Searchable answers to common questions (sample content for now). |
| **Staff website** | Staff | Chats (by section), Announcements editor with drag and drop, Accounts. |

The app is in English, Spanish, Armenian and Russian. It has been tested on an
iPhone with Expo Go; Chat and Announcements are not in use with real students yet
(it needs the school's approval and sign-in system).

## Folders

| Folder | What it is |
| --- | --- |
| [`apps/`](apps) | The phone app (Expo SDK 58 / React Native 0.88) |
| [`server/`](server) | Backend: `/v1/` API, live updates, PostgreSQL migrations with the access rules |
| [`web/`](web) | Staff website (React + Vite), served by the server |
| [`shared/`](shared) | API types and labels used by the app, server and website |
| [`deploy/`](deploy) | Docker Compose (PostgreSQL 17 + the server) and the encrypted backup script |
| [`maps/`](maps) | Floor-plan SVGs, the source of truth for the campus map |
| [`tools/`](tools) | `campus-trace` (generates `maps/`), `route-review` (generates `docs/route-review.md`), `translation-test` (machine-translation test) |
| [`reference/`](reference) | Traced overlays and review images |
| [`docs/`](docs) | Documentation |

## Run it

Each part has its own dependencies: run `npm install` once inside `apps/`,
`server/` and `web/`. The server needs Node 22.18 or newer.

**Server and staff website for development** (details: [server/README.md](server/README.md)).
With no `DATABASE_URL`, the server uses a built-in database in `server/data/`:

```bash
cd server
npm run seed:test        # test accounts, one shared password (stop the server first)
npm run dev              # http://127.0.0.1:8787
cd ../web && npm run build   # the server then serves the website at /
```

**Phone app** (Expo Go, same Wi-Fi as this computer):

```bash
cd apps
npx expo start --clear
```

Scan the QR code with the phone camera. `apps/.env.local` chooses the backend
(copy `apps/.env.example`). For a phone, start the server with `HOST=0.0.0.0` and
set `EXPO_PUBLIC_SERVER_URL` to this computer's Wi-Fi address. Use `--clear`
after changing `.env.local`, `svg-transformer.cjs` or the map adapters.

**With Docker** (PostgreSQL, as on the school server):

```bash
cd deploy
cp .env.example .env     # then set the three passwords
docker compose up -d --build
docker compose exec server npm run create-staff -- --email you@school.org --name "Your Name" --all
```

The server listens on this machine only (port 8787); in production BUSD's HTTPS
proxy sits in front. Backups: `deploy/backup.sh` (encrypted; see
[docs/security.md](docs/security.md)).

## Security

Access rules live in the database (row-level security and checked functions,
tested in `server/tests/`), with separate database logins for everyday work and
sign-in, rate limits and encrypted backups. What is in place and what comes next:
[docs/security.md](docs/security.md). Never commit `.env` files; the app's
`EXPO_PUBLIC_` settings ship inside the app, so they never hold secrets.

## Checks

```bash
cd apps   && npm test && npx expo lint && npx tsc --noEmit
cd server && npm test && npx tsc --noEmit
cd web    && npx tsc --noEmit && npm run build
```
