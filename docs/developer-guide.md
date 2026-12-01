# Developer guide

For a new developer joining Bell Space. Read these first; this guide does not
repeat them:

* [../README.md](../README.md): what the app does, how to run each part.
* [../AGENTS.md](../AGENTS.md): the project rules (scope, map, backend, checks).
* [architecture.md](architecture.md): how the app, server, website and database fit together.
* [backend-plan.md](backend-plan.md): decisions, permissions and the CLEAR 2.0 chat flow.
* [../server/README.md](../server/README.md): running the server, environment, API summary.
* [../apps/src/map/README.md](../apps/src/map/README.md): map rendering and level-of-detail.

## Code tour

### The app (`apps/`)

| Path | What it does |
| --- | --- |
| [`App.js`](../apps/App.js) | The app shell: header, five tabs and the tab bar. See "How the tabs mount" below. |
| `svg-transformer.cjs`, `metro.config.js` | Turn the map SVGs into geometry at bundle time. Any SVG without an adapter is rejected. |
| `src/backend/mode.ts` | Picks the backend from `EXPO_PUBLIC_BACKEND`: `server` (default), `supabase` (the pilot) or `none` (map only). |
| `src/backend/server/client.ts` | `call()`: HTTP to `/v1/` with the bearer token. A 401 signs the app out. |
| `src/backend/server/api.ts` | The `/v1/` calls the app makes (students and guides). Staff use the website. |
| `src/backend/server/auth.tsx` | Sign-in with the server; `ServerAuthProvider` and `useServerAuth()`. |
| `src/backend/server/live.ts` | One WebSocket to `/v1/live` while a screen listens; `useLive(enabled, onHint)`. Sends `{ t: 'resync' }` after a reconnect. |
| `src/backend/server/tokenStore.ts` | Keeps the token in secure storage (Keychain or Keystore); AsyncStorage on web. |
| `src/backend/supportLogic.ts` | Chat rules for the server flow that need no network (tested in `tests/support-app.test.cjs`). |
| `src/backend/updatesLogic.ts` | Announcement rules that need no network: dates, feed order, filters, validation. |
| `src/backend/{client,auth,api}.ts`, `chatLogic.ts` | The Supabase pilot (fallback). Keep working, do not extend. |
| `src/content/qa.ts` | Q&A content in English. `confirm` marks claims the school must confirm; never shown. |
| `src/i18n/` | Languages. `en.ts` is the source; `es.ts`, `hy.ts`, `ru.ts` translate it; `core.ts` has no React; `index.tsx` has `LanguageProvider` and `useI18n()`. |
| `src/map/` | Interactive map: `floors.tsx` registers the levels, `InteractiveMap.tsx` draws and handles gestures, `mapMath.ts` the camera math and physics, `labelPlan.ts` and `MapLabels.tsx` the native labels. |
| `src/navigation/` | Routing: `routing.ts` (door network types and search), `areaRouting.ts` (open walkable space), `campusNetwork.ts` (merges the buildings), `directions.ts` (what students may be offered), `RouteOverlay.tsx`. |
| `src/navigation/data/` | Route data, separate from the SVGs: `building1.ts` (doors) and `building1Walkable.ts` (open space). |
| `src/positioning/` | The iPhone live-location experiment: `tracker.ts`, `positionGate.ts`, `calibration.ts`, `referencePoints.ts` (empty until measured), `useLiveTracking.ts`, `LiveTestPanel.tsx`. |
| `src/screens/` | One file per tab: `NavigationScreen`, `UpdatesScreen` (Announcements), `SupportChatScreen` (Chat on the server), `ChatScreen` (Chat on the pilot), `QAScreen`, `SettingsScreen`. |
| `src/ui/` | Shared controls (`controls.tsx`), `theme.ts`, `Icon.tsx`, `TabBar.tsx`, `ErrorBoundary.tsx`, `Placeholder.tsx`, `useAppActive.ts`, `useKeyboardInset.ts`. |
| `tests/` | `map.test.cjs`, `i18n.test.cjs`, `support-app.test.cjs`, `pilot-app.test.cjs`, `pilot-rules.test.mjs` (pilot database rules in PGlite). |
| `supabase/` | The pilot's migration. |

#### How the tabs mount

* Each tab's screen mounts the first time its tab opens (`TabPanel` in `App.js`),
  then stays mounted and hidden, so going back keeps its state.
* Navigation is open at start, so the map is mounted from the start.
* Settings is the exception: it is mounted only while its tab is open.
* Chat and Announcements get an `active` prop: true only when their tab is shown
  and the app is in the foreground (`useAppActive()`, which treats only
  `background` as away). While `active` is false they stop their timers and
  the live connection, and they refresh when it turns true again.
* Chat and Announcements are wrapped in `ErrorBoundary`, so a failure there
  never takes down the map.

### The server (`server/`)

| Path | What it does |
| --- | --- |
| `src/main.ts` | Start-up: config, database, migrations (unless `MIGRATE_ON_START=false`), login roles, then listen. |
| `src/app.ts` | `buildApp()`: Fastify plugins, the error handler, the routes, and the built website at `/`. |
| `src/config.ts` | Reads the environment; `openDb()` opens PostgreSQL, or PGlite in `server/data/dev-db` when `DATABASE_URL` is unset. |
| `src/db.ts` | One interface over PostgreSQL and PGlite. `db.as(accountId, fn)`: a transaction as `app_user` with `app.account_id` set (null = signed out). `db.auth(fn)`: as `auth_user`, sign-in functions only. `db.owner(fn)`: migrations and scripts only. Also `listen()` for NOTIFY. |
| `src/dbRoles.ts` | Creates or updates the two runtime logins from their URLs (`DB_SETUP_ROLES=true`). |
| `src/auth.ts` | Passwords (scrypt), sessions, the `onRequest` hook that sets `req.me`, sign-in and sign-out, `need()` and `needPermission()`. |
| `src/limits.ts` | In-memory rate limits: failed sign-ins, and per account `message`, `request`, `report`, `upload`, `pin`. Over the limit answers 429. |
| `src/errors.ts` | `HttpError`, and `describeError()`, which maps database errors to safe replies (a rule error `P0001` = 409). |
| `src/live.ts` | `/v1/live`: listens on the `bell` channel and forwards hints to connections allowed to see the row. |
| `src/migrate.ts` | Applies each `migrations/NNN_name.sql` not yet in `schema_migrations`, in name order. |
| `src/seed.ts` | Owner-level account setup for scripts and tests; the test account list (`TEST_ACCOUNTS`). |
| `src/routes/support.ts` | The support chat. Each change calls one checked database function. |
| `src/routes/updates.ts` | Announcements: list, create, edit, delete, photo and PDF upload and download. |
| `src/routes/admin.ts` | Accounts, audit log and the supervision setting (`manage_accounts`). |
| `migrations/` | The schema and every access rule: row-level security and checked functions (001 to 012 so far). |
| `scripts/` | `migrate.ts`, `seed-test.ts`, `create-staff.ts`, and `prompt.ts` (hidden password prompt). |
| `tests/rules.test.ts` | The database rules, run against the real migrations in PGlite. |
| `tests/api.test.ts` | The HTTP API end to end (Fastify inject): sign-in, the cookie guard, Announcements, the chat flow, accounts. |
| `tests/live.test.ts` | Live hints over a real WebSocket: who receives which hint. |
| `tests/helpers.ts` | `testDb()`: a fresh in-memory database with fixture accounts (`sam`, `riley`, `gina`, `omar`, `uma`, `sofia`, `max`). |

### The website, shared code and the rest

| Path | What it does |
| --- | --- |
| `web/src/App.tsx` | Sign-in and the page list, shown by permission. |
| `web/src/SupportPage.tsx` | Chats: review, assign, keep, messages, reports, unread and pins. |
| `web/src/UpdatesPage.tsx` | The Announcements editor, with translations, photos, PDFs and links. |
| `web/src/AccountsPage.tsx` | Staff accounts (two types), guides, audit log, supervision setting. |
| `web/src/api.ts` | `api()` with the session cookie and `X-Bell-Client: web`; `useLive()`; date helpers. |
| [`shared/api.ts`](../shared/api.ts) | Types, labels and limits for all three parts. No imports; used by relative path. Fields are only added. |
| `deploy/` | `docker-compose.yml`, `server.Dockerfile`, `backup.sh`. |
| `tools/campus-trace/` | Python that generates the SVGs in `maps/` (`campus.py`). |
| `tools/route-review/generate.cjs` | Generates [route-review.md](route-review.md) from the route data. |

## How one request flows

Example: a student sends a chat message.

1. `SupportChatScreen.tsx` calls `sendMessage()` in
   [`apps/src/backend/server/api.ts`](../apps/src/backend/server/api.ts).
2. `call()` in [`client.ts`](../apps/src/backend/server/client.ts) sends
   `POST /v1/support/requests/:id/messages` with `Authorization: Bearer <token>`.
   (The website sends its httpOnly cookie and `X-Bell-Client: web` instead.)
3. The `onRequest` hook in [`server/src/auth.ts`](../server/src/auth.ts) hashes
   the token and calls `loadMe()`, which resolves the session with the
   `session_resolve` database function and sets `req.me`.
4. The route in [`routes/support.ts`](../server/src/routes/support.ts) checks the
   body shape (JSON schema), calls `need(req)` (401 when signed out) and
   `limits.action('message', me.id)` (429 when too often).
5. It runs `db.as(me.id, tx => tx.query('select * from send_message($1, $2)', ...))`.
   [`db.ts`](../server/src/db.ts) opens a transaction, runs `set local role app_user`
   and sets `app.account_id` to the account id.
6. In the database, `send_message` (latest version in
   `migrations/011_end_and_pins.sql`) reads the caller with `current_account()`
   and checks that this account may write in this thread. Row-level security
   applies to every table read inside the transaction.
7. A rule failure raises an error that `describeError()` turns into 409 (or 403);
   success commits and the route returns JSON (`{ message }`).

Live hints:

1. A trigger in `migrations/001_init.sql` calls `pg_notify('bell', ...)` with ids
   only: `{ t: 'request', id }`, `{ t: 'message', request, id }` or `{ t: 'updates' }`.
   Deleting test requests sends `{ t: 'resync' }` (migration 006).
2. [`server/src/live.ts`](../server/src/live.ts) receives it and, for each signed-in
   account, asks the database as that account (`can_see_request` or
   `can_read_thread`). Only allowed connections get the hint; `updates` goes to everyone.
3. The app's [`live.ts`](../apps/src/backend/server/live.ts) passes the hint to
   screens using `useLive()`. The screen refetches through the API, so message
   text never travels over the socket.

Announcements are slightly different: `routes/updates.ts` writes to the `updates`
table directly inside `db.as()`, and row-level security decides which rows each
account may insert, change or delete.

## Naming notes

* **Announcements** in the app and website is **`updates`** in the code, the API
  (`/v1/updates`), the table, the permission and the app's tab id (`tabs.updates`).
* The staff type **Chats** is the **`support`** permission. **Chats + Announcements**
  is `support`, `updates` and `manage_accounts` together.
* Chat request statuses (`RequestStatus` in `shared/api.ts`): `submitted` (waiting
  for staff review), `with_guide`, `with_staff`, `follow_up` (staff follow-up after
  it ends), `resolved`. Labels are in `STATUS_LABEL`.
* Chat sections are the topics `academics`, `college_career`, `sports` and
  `clubs_events` (migration 007). Only staff assigned to a section see its requests.
* `ChatScreen.tsx` is the Supabase pilot; `SupportChatScreen.tsx` is the server chat.

## How-to recipes

### Add a database change

1. Add a new file in `server/migrations/` with the next number, for example
   `013_short_name.sql` (lower case, digits and underscores only).
2. Never edit an applied migration. `migrate.ts` records names only, so an
   edit is silently skipped on every database that already ran it. Use
   `create or replace function` or `alter table` in the new file instead.
3. Put access rules there: row-level security policies or checked functions
   that read `current_account()`.
4. Add tests to `server/tests/rules.test.ts` using `testDb()` from `helpers.ts`;
   test both what is allowed and what is refused.
5. Run `npm test` in `server/`. Restart the dev server to apply it to `server/data/dev-db`.

### Add an API route

1. Add it under `/v1/` in the matching file in `server/src/routes/` (or a new
   file registered in `app.ts`). Never change or remove an existing route or
   field: older app versions must keep working.
2. Give it a JSON schema with `additionalProperties: false`.
3. Call `need(req)` or `needPermission(req, ...)`, then do the work inside
   `db.as(me.id, ...)`, ideally by calling one checked database function.
4. If it writes, add a rate limit: `limits.action(...)`, adding a new key in
   `createLimits()` in `src/limits.ts` when none fits.
5. Add the request and reply shapes to `shared/api.ts`.
6. Add a test in `server/tests/api.test.ts` and update the API table in
   `server/README.md`.

### Add or change a translated app text

1. Read [translations.md](translations.md).
2. Add or change the English in `apps/src/i18n/en.ts` (`ui`, `phrases`, `words`
   or `places`). Screens use `t('key')` from `useI18n()`.
3. Add the same key to `es.ts`, `hy.ts` and `ru.ts`. Keep names (rooms, Bell
   Space, Burbank High School, ASB) in English.
4. `npx tsc --noEmit` reports a missing key; `npm test` runs
   `tests/i18n.test.cjs`, which checks completeness, names and placeholders.

### Add a field to announcements

1. Migration: add the column and its check to `updates` in a new file in
   `server/migrations/` (see migration 012 for the pattern), with rules tests.
2. `server/src/routes/updates.ts`: add the field to `FIELDS` (and `JSON_FIELDS`
   if it is JSON), to the `updateBody` schema, and to `COLUMNS` so it is returned.
3. `shared/api.ts`: add it to `Update` (and `UPDATE_LIMITS` if it has a limit).
4. `web/src/UpdatesPage.tsx`: the editor field.
5. The app: `apps/src/backend/updatesLogic.ts` (rules, filters) and
   `apps/src/screens/UpdatesScreen.tsx` (display), plus any new text in `i18n/`.
6. Add a test in `server/tests/api.test.ts`.

### Change the map

1. Read the map rules in [../AGENTS.md](../AGENTS.md) and [campus-map.md](campus-map.md).
2. Never edit SVG coordinates in `maps/`. Edit `tools/campus-trace/campus.py` and
   regenerate. Trace only what a supplied source shows; mark doubt with
   `data-status="uncertain"` and a `data-note`.
3. Routes come only from `apps/src/navigation/data/`. Students see only `checked`
   data; regenerate `docs/route-review.md` with `tools/route-review/generate.cjs`.
4. Keep per-frame work to arithmetic on the UI thread; the vector map redraws
   only when the camera settles.
5. Restart Expo with `npx expo start --clear` after changing the SVGs,
   `svg-transformer.cjs` or the map adapters. Run `tests/map.test.cjs` (part of `npm test`).

## Testing and checks

Run the checks for each part you changed (from [../AGENTS.md](../AGENTS.md)):

```bash
cd apps   && npx expo lint && npx tsc --noEmit && npm test
cd server && npx tsc --noEmit && npm test
cd web    && npx tsc --noEmit && npm run build
```

Server tests use in-memory PGlite and need no database. Native drawing speed
and gestures are not covered by tests; check them on a phone
([performance.md](performance.md)).

### Test accounts

1. Stop the dev server (the development database opens in one process only).
2. In `server/`, run `npm run seed:test`.
3. It asks for one shared password at a hidden prompt (twice, at least 8
   characters), or takes it from the `BELL_PASSWORD` environment variable. The
   script does not print or save the password: choose one and keep it yourself.
4. It prints the accounts it created. They end in `@bellspace.test`: `student1`,
   `student2`, `guide1`, `guide2`, `staff-chats`, `staff-admin`, and the section
   staff `staff-academics`, `staff-college`, `staff-sports`, `staff-clubs`.
   Students and guides sign in on the app; staff on the website.

It refuses to run when `BELL_ENV=production`.

### The app against a local server

1. Copy `apps/.env.example` to `apps/.env.local` and set
   `EXPO_PUBLIC_SERVER_URL` to this computer's Wi-Fi address with port 8787.
2. Start the server so the phone can reach it: `HOST=0.0.0.0` (PowerShell:
   `$env:HOST = '0.0.0.0'; npm run dev`).
3. Start Expo from `apps/` with `npx expo start --clear` (needed after any
   change to `.env.local`). The phone must be on the same Wi-Fi.

## Working rules

The full rules are in [../AGENTS.md](../AGENTS.md). In short:

* One service plus PostgreSQL. No other backends, databases or state libraries.
* Access rules live in the database (`server/migrations/`), tested in
  `server/tests/`. Route code checks input shape and calls the database.
* The API lives under `/v1/` and only grows.
* Unfinished features are labeled ("Coming soon"); no controls that pretend to work.
* Keep development notes out of student screens.
* The Supabase pilot stays working as a fallback (`EXPO_PUBLIC_BACKEND=supabase`),
  but new features go on the server.
* Never commit `.env` files. `EXPO_PUBLIC_` values ship inside the app, so they
  never hold secrets.
* Implement only the requested task; ask before changing architecture,
  dependencies or scope. Add Expo packages with `npx expo install`.

Commits: one commit per feature, with a subject line of the form
`Area: what changed`, for example:

```text
Chats: end a conversation, report for 7 days after it ends, and pin up to 5 conversations
Map physics: rubber bands, glides, springs and double-tap zoom; fix the slide after a pinch on phones
Docs: security, performance, chat ending and pins, announcement details, and the Announcements name
```
