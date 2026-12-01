# Bell Space staff website

The website where staff run Chats and Announcements and manage accounts. It is
React 19 + Vite. In production the Bell Space server serves the built files from
`web/dist`, so there is no second server and no cross-origin setup. How it fits
with the app and the server: [../docs/architecture.md](../docs/architecture.md).

## What staff do here

| Page | File | Shown to | What it is for |
| --- | --- | --- | --- |
| Chats | `src/SupportPage.tsx` | `support` permission | Review student questions, assign a guide or keep a question with staff, follow up, handle reports, pin up to 5 conversations. Tabs: To review, With guides, Follow-up, With staff, Reported, Resolved. |
| Announcements | `src/UpdatesPage.tsx` | `updates` permission, or staff with chat sections (only their sections' announcements) | Write, publish, edit and delete announcements, with dates, grades, photos and PDFs (drag and drop or the file picker), https links, and versions in Spanish, Armenian and Russian. Drafts are visible only here. |
| Accounts | `src/AccountsPage.tsx` | `manage_accounts` permission | Add staff accounts, change their type, sections or password, disable or enable them, set Chat supervision, and see recent changes. Student and guide accounts are listed but not edited (they are test accounts for now). |

The pages are listed in `PAGES` in `src/App.tsx`. A page appears only when the
signed-in account has its permission. An account with none of them, or a student
account, sees "No staff access".

Staff accounts are one of two types (`STAFF_TYPES` in `shared/api.ts`):

| Type | Permissions | Pages |
| --- | --- | --- |
| Chats | `support` | Chats (and Announcements for their sections, if they have sections) |
| Chats + Announcements | `support`, `updates`, `manage_accounts` | Chats, Announcements, Accounts |

The page, permission and API for Announcements keep the older name `updates`.
Accounts, sections and the support flow are described in
[../docs/backend-plan.md](../docs/backend-plan.md).

## Sign-in

1. The sign-in form sends `POST /v1/auth/sign-in` with `client: 'web'`.
2. The server answers with a `bell_session` cookie: httpOnly, SameSite=Strict, and
   Secure when `COOKIE_SECURE` is on (the default with `BELL_ENV=production`).
   The page never sees the token.
3. Every call in `src/api.ts` sends the header `X-Bell-Client: web`. The server
   (`server/src/auth.ts`) refuses any change made with the cookie that lacks it
   (403), so other sites cannot make changes for a signed-in staff member.
4. When the server answers 401, the website shows sign-in again.

Website sessions last 1 day by default (`WEB_SESSION_DAYS`). More on sign-in and
rate limits: [../docs/security.md](../docs/security.md).

## Live updates

`useLive` in `src/api.ts` opens one WebSocket to `/v1/live`, signed in with the same
cookie. The server sends only hints (ids, never message text); the pages then fetch
through the API. If the socket drops, it reconnects with a growing delay (up to 30
seconds) and tells the pages to reload everything they show.

## Development

The server must be running first ([../server/README.md](../server/README.md)):

```bash
cd server && npm run dev     # http://127.0.0.1:8787
```

Then, in another terminal:

```bash
cd web
npm install
npm run dev                  # http://localhost:5173
```

Vite (`vite.config.ts`) proxies `/v1` to the server on `127.0.0.1:8787`, WebSocket
included, so sign-in and live updates work as in production. Sign in with one of
the test accounts from `npm run seed:test` in `server/`.

## Production

```bash
cd web
npm run build                # type check, then build into web/dist
```

The server serves `web/dist` at `/` when `web/dist/index.html` exists. It looks up
files on each request, so a rebuild needs no server restart. With Docker,
`deploy/server.Dockerfile` builds the website itself; see
[../deploy/README.md](../deploy/README.md).

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page Vite builds from |
| `vite.config.ts` | Development port, the `/v1` proxy, and the two pages it builds |
| `pdf-viewer.html`, `src/pdfViewer.ts` | Not for staff: the app's PDF viewer on Android (pdf.js, at `/pdf-viewer.html?file=/v1/updates/files/<name>.pdf`). It shows announcement files only, and its fonts and image decoders are copied into `dist/pdfjs/` at build |
| `src/main.tsx` | Starts React |
| `src/App.tsx` | Sign-in, the sidebar, the page list (`PAGES`) and the theme choice |
| `src/api.ts` | API calls with the cookie and `X-Bell-Client`, live hints (`useLive`), date formatting |
| `src/SupportPage.tsx` | Chats |
| `src/UpdatesPage.tsx` | Announcements |
| `src/AccountsPage.tsx` | Accounts and Chat supervision |
| `src/styles.css` | All styles, light and dark |

API types and labels come from `shared/api.ts`.

## Checks

```bash
cd web
npx tsc --noEmit
npm run build
```
