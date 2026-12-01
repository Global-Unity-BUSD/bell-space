# Shared API types

`shared/api.ts` is the one definition of the API's shapes, labels and limits.
The app (`apps/`), the server (`server/`) and the staff website (`web/`) all use
it, so a field or a limit is written once and the three cannot drift apart.

## Rules

* **No imports and no dependencies.** It is plain TypeScript, so each part
  imports it by relative path (for example `../../shared/api.ts`) with no build
  step and no package to install. Metro watches this folder
  (`apps/metro.config.js`).
* **Stay backward compatible.** Older app versions keep calling `/v1/` while
  students update. Only add fields, make new fields optional (`?`), and never
  rename or remove one. See [../docs/architecture.md](../docs/architecture.md#compatibility).
* **Naming.** The app and website say "Announcements"; the code, API and
  permission say `updates` (`Update`, `UpdateKind`, `/v1/updates`).

## What is in `api.ts`

| Topic | Contents |
| --- | --- |
| Accounts | `AccountKind`, `StaffPermission`, `GuideProfile`, `Me` (the signed-in account), `AccountRow`, `AuditEntry` |
| Chat | `Topic`, `RequestStatus`, `SupervisionMode`, `SupportRequest`, `RequestMessage`, `RequestEvent`, `Report`, `Guide` |
| Topics and sections | `TOPICS`, `TOPIC_IDS`, `topicLabel`, `SECTION_TOPICS` (the four sections only their staff see), `isSection` |
| Announcements | `Update`, `UpdateFile`, `UpdateLink`, `UpdateKind` and `UPDATE_KINDS`, `GRADES`, `UPDATE_LIMITS` (photos, files, links, sizes) |
| Announcement languages | `UpdateLang`, `UPDATE_LANGUAGES`, `UpdateText`, `UpdateTranslations` |
| Live updates | `LiveHint`, the hints sent over `/v1/live` (ids only) |
| Labels | `STATUS_LABEL`, `PERMISSION_LABEL`, `STAFF_TYPES` and `staffTypeLabel` (the two website staff types), `LANGUAGES` and `languageLabel` (chat languages) |
| Limits | `LIMITS`: maximum lengths for messages, questions, reasons, notes, titles, locations, text, names and links |

Helpers:

| Function | What it does |
| --- | --- |
| `gradesLabel` | A short label for a list of grades ("Grades 11-12"), or null for everyone |
| `cleanTranslations` | Keeps only filled-in, trimmed translation parts |
| `updateIn` | An announcement's title, location and text in one language, each falling back to English |
| `linkProblem` | Why a link cannot be used (https only, real host name), or null |
| `linkDomain` | The host name shown before a link is opened ("forms.gle") |
| `splitLinks` | Splits text into plain parts and tappable web links |
| `checkText` | Null when typed text is fine, otherwise a short message (empty or too long) |

The app and website use these to warn the person typing. The server and the
database check the announcement limits and the link rule again (migration 012).
