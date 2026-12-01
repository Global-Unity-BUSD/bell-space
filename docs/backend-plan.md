# Bell Space backend, staff website and support chat

Plan for moving Updates and Chat off Supabase to a self-hosted server on a
BUSD-managed machine, and adding a staff website. Decided 2026-11-22.

## Decisions

* **One repository.** The Expo app stays at the root. Next to it:
  ```text
  server/   Node + TypeScript backend (Fastify, PostgreSQL), migrations, tests
  web/      staff website (React + Vite), built and served by the server
  shared/   types and validation used by the app, the server and the website
  deploy/   docker-compose (PostgreSQL + server), environment example, backups
  ```
  `server/` and `web/` each have their own `package.json`; `shared/` is plain
  TypeScript imported by relative path (no build step, no workspace tooling).
* **One service plus PostgreSQL.** No microservices until there is a measured need.
  The server runs `.ts` files directly with Node's type stripping (Node 22.18+).
* **Access rules stay in the database.** Row-level security and checked
  functions, as in the pilot. The server signs the caller in, then runs each
  request in a transaction as the `app_user` role with `app.account_id` set.
  Rules are tested against real Postgres (PGlite) in `server/tests/`.
* **Real-time updates are hints.** Triggers call `pg_notify` with ids only. The
  server forwards a hint over WebSocket to each connected account allowed to see
  the row; clients then fetch through the API. Message text never goes over the socket.
* **Sign-in:** email + password (scrypt, Node built-in) until BUSD chooses its
  identity system; `accounts.external_id` is reserved for district sign-on.
  Sessions are random tokens stored hashed in Postgres: a cookie for the website,
  a bearer token for the app.
* **API versioning:** everything is under `/v1/` and only grows, so older app
  versions keep working while students update.
* **Development without Docker:** with no `DATABASE_URL`, the server uses an
  embedded PGlite database in `server/data/`. Production uses PostgreSQL.

## Accounts and permissions

| Account | Who | Uses |
| --- | --- | --- |
| `student` | Any student | App |
| `student` + guide profile | A trained student guide (topics, languages, active) | App; can also ask questions |
| `staff` | Staff, with any mix of the permissions below | Website |

| Staff permission | Allows |
| --- | --- |
| `updates` | Create, edit, publish, unpublish and delete Announcements (named Updates in the code); upload photos and PDFs |
| `support` | Review requests, assign guides, keep sensitive requests, supervise, follow up, resolve, handle reports |
| `manage_accounts` | Create and disable accounts, set passwords, grant permissions, manage guide profiles, change the supervision setting |

Test accounts (`npm run seed:test` in `server/`, refused in production):
2 students, 2 guides, and staff with `updates` only, `support` only, and
`manage_accounts`.

## Support chat (CLEAR 2.0 flow)

```text
submitted ──(staff assigns)──→ with_guide ──(student or guide ends it)──→ follow_up ──→ resolved
    │  ↑                           │
    │  └────(guide declines)───────┘
    ├──(staff keeps it: sensitive)──→ with_staff ──────────────────────→ resolved
    └──(staff messages during review)──→ with_staff (not sensitive) ──(staff assigns)──→ with_guide
```

* **Sections** (migration 007): Classes & Academic Planning, College & Career,
  Sports, and Clubs & School Events. The student picks one (or a general topic:
  Navigation, New student help, Other). Only staff assigned to that section
  (`staff_sections`, set on the Accounts page) see, receive and answer it;
  staff with no section get only the general topics. This is enforced in the
  database rules (`staff_covers`), not only in the website. Staff can forward a
  request still in To review to another section; they then lose access to it.
* **Updates by section** (migration 008): an update belongs to a section or is
  school-wide. Section staff post, edit and delete only their sections' updates
  (the Updates page appears for them); staff with the Updates permission manage
  all of them, including school-wide. Students see every published update.
* A student submits a question (topic, optional language). At most 2 open requests.
  A student may withdraw a request while it is still `submitted`.
* Support staff review it and either assign a guide (no automatic matching) or
  keep it with staff for counseling, safety and private matters.
* Staff may also message the student while the request is still `submitted`
  (migration 004): the first staff message moves it to `with_staff`, handled by
  that staff member, not marked sensitive. Staff can still assign a guide from
  there; the guide then sees the whole thread. Sensitive requests are never
  assigned to a guide.
* A guide sees only requests assigned to them, and may decline (back to
  `submitted`, staff notified). A guide is never assigned their own request.
* Names are visible on both sides. There is no anonymous mode.
* Messages are allowed only inside an assigned, open request, from the student,
  the assigned guide or support staff. No other messaging exists.
* Staff follow-up happens in the same thread; staff messages are labeled.
* Unread indicators on the staff website (migration 005): a request shows a dot,
  and its tab and the Chats menu show a count, when a student or guide did
  something new (question, message, decline, done, report) since that staff
  member last opened it. Saved per account; staff actions never count; resolved
  requests are never unread. Indicators only, no pop-ups or alerts.
* Deleting (migration 006): staff who manage accounts can delete a request asked
  by a test account (`accounts.test_account`), with its messages, history and
  reports, from the website ("Delete test request"). Real students' requests
  cannot be deleted there. Every delete is in the audit log.
* Ending (migration 011): the student or the assigned guide can end a conversation
  ("End conversation", with an optional note for staff). It moves to `follow_up`
  for staff; the guide can no longer write. A student can also end a `with_staff`
  conversation. Older apps' "Mark done" still works.
* Reports: students and guides can report a request once it is assigned, until 7
  days after it is resolved (migration 011), with one open report per person per
  request (migration 010). The app shows when its report is still open.
* Pins (migration 011): each account can pin up to 5 conversations it can see to
  the top of its own lists, in the app and on the website. Pins are private and
  disappear when access ends.
* **Announcement details** (migration 012): a type (Event, College visit,
  Volunteer / service hours, Program or internship, Scholarship / financial aid,
  Job / work permit, Dual enrollment, Deadline / reminder), start, end and sign-up
  dates, grades (9-12) and a short audience note, up to 4 photos (the first is the
  card picture), 4 PDFs (10 MB each) and 4 labeled https links. The website editor
  takes files by drag and drop. The types come from what the College and Career
  Center posts.
* **Supervision setting** (`supervision_mode`, changed by `manage_accounts`, logged):
  * `all_requests` (default, matches the flow): support staff can read every thread.
  * `reported_only`: support staff read the question of every request (needed
    to assign it), but the messages only of reported requests and of requests
    staff are handling (`with_staff`, `follow_up`).
  * Every staff view of a thread is recorded in the request's history.

## Order of work

1. Server skeleton, schema, rules tests (PGlite).
2. Sign-in, sessions, test-account seed.
3. Updates API with photos (stored on the server's disk).
4. Support request API and WebSocket hints.
5. Staff website: sign-in, Updates editor, support queue and threads, accounts,
   supervision setting.
6. App: switch Updates and Chat to the server; new student and guide Chat screens.
   Done 2026-11-22. `EXPO_PUBLIC_BACKEND=server` is the default.
7. Supabase stays as a fallback (decided 2026-11-22): `EXPO_PUBLIC_BACKEND=supabase`
   brings back the pilot's sign-in, Chat and in-app Updates editor
   (`apps/src/backend/{client,auth,api}.ts`, `ChatScreen.tsx`, `apps/supabase/`). No data
   is moved between the two. Remove it only when it is no longer wanted.
8. Security phase S1 (2026-11-30): separate database logins, rate limits, a
   trusted-proxy setting, secure token storage in the app and encrypted backups
   ([security.md](security.md)). S2 and S3 come later.
9. Ending, reports and pins in chats; announcement details (2026-11-30).
10. Later: push notifications (needs a development build, an Apple Developer
   account and FCM credentials; see below).

## Open questions

For the client:
* Supervision: `all_requests` or `reported_only`.
* Retention: how long requests, messages and history are kept.
* Which staff get which permission; who trains and approves guides.

For BUSD IT:
* Server, network and HTTPS setup; whether students need access off campus.
* The district identity system for sign-in.
* Approved mobile distribution; backups and update procedure.
* Push notifications: Expo's push service, or direct to Apple (APNs) and Google
  (FCM). Remote push no longer works in Expo Go (SDK 53+), so it needs a
  development build.
