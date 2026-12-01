# Bell Space app

The phone app for students and guides: Expo SDK 58, React Native 0.88. It has
been tested on an iPhone with Expo Go.

* What the project is and how the parts fit: [../README.md](../README.md) and
  [../docs/architecture.md](../docs/architecture.md)
* The map: [src/map/README.md](src/map/README.md) and
  [../docs/campus-map.md](../docs/campus-map.md)
* Languages: [../docs/translations.md](../docs/translations.md)
* Rules for AI agents: [../AGENTS.md](../AGENTS.md)

## What the app has

Five tabs, in this order (`src/ui/TabBar.tsx`). The app opens on Navigation.

| Tab | Screen | What it does |
| --- | --- | --- |
| Announcements | `UpdatesScreen.tsx` | School announcements posted by staff on the website |
| Navigation | `NavigationScreen.tsx` | Campus map with three floors, search and directions over checked routes |
| Chat | `SupportChatScreen.tsx` | Staff-supervised support chat with student guides |
| Q&A | `QAScreen.tsx` | Answers to common questions (sample content for now) |
| Settings | `SettingsScreen.tsx` | Language, account, and hidden developer tools (map review, live location test) |

The app is in English, Spanish, Armenian and Russian (`src/i18n/`). The choice
is saved on the phone.

Each tab mounts the first time it opens and then stays mounted, so going back
keeps its place (`App.js`). Chat and Announcements pause while hidden or while
the app is in the background.

## Run it

```bash
npm install
cp .env.example .env.local     # then set the values below
npx expo start --clear
```

Open Expo Go on a phone on the same Wi-Fi as this computer and scan the QR code.

`.env.local` (not committed):

| Setting | Meaning |
| --- | --- |
| `EXPO_PUBLIC_BACKEND` | `server` (the default) or `supabase` (the earlier pilot) |
| `EXPO_PUBLIC_SERVER_URL` | The Bell Space server. On a phone, use this computer's Wi-Fi address, not `localhost`, and start the server with `HOST=0.0.0.0` |
| `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_KEY` | Only for the Supabase pilot |

* With no backend configured, the app runs with the map only.
* Release builds accept only an `https://` server address. Development may use
  `http://` (`src/backend/mode.ts`).
* Every `EXPO_PUBLIC_` value ships inside the app. Never put a secret there.

Use `--clear` after changing `.env.local`, `svg-transformer.cjs` or the map
adapters (`src/map/prepare*.cjs`, `src/map/sourceAnnotations.cjs`). Expo inlines
the settings at build time, and Metro may otherwise reuse an old map.

For quick checks in a browser, run `npm run web`. The phone is still the real
test.

## Folders

`src/`:

| Folder | What it holds |
| --- | --- |
| `backend/` | Backend choice (`mode.ts`), the Supabase pilot (`client.ts`, `auth.tsx`, `api.ts`), and rules that need no network (`chatLogic.ts`, `supportLogic.ts`, `updatesLogic.ts`) |
| `backend/server/` | The Bell Space server: `/v1/` calls (`api.ts`, `client.ts`), sign-in (`auth.tsx`), the sign-in token (`tokenStore.ts`) and the `/v1/live` WebSocket (`live.ts`) |
| `content/` | Q&A content (`qa.ts`) |
| `i18n/` | The four languages, the translator and `useI18n()` |
| `map/` | The interactive campus map: floors, rendering, gestures, labels, level of detail |
| `navigation/` | Route network, routing in open areas, directions rules and the route drawing; `data/` holds the Building 1 route data |
| `positioning/` | The iPhone live-location experiment ([../docs/positioning-experiment.md](../docs/positioning-experiment.md)) |
| `screens/` | One screen per tab, plus `ChatScreen.tsx` for the Supabase pilot |
| `ui/` | Tab bar, icons, theme, shared controls, loading placeholders, error boundary, keyboard and foreground hooks |

Other files:

| File | What it is |
| --- | --- |
| `App.js` | The app shell: header, tabs, backend choice, developer tool state |
| `index.js` | Registers `App` as the root component |
| `app.json` | Expo config: name, icons, and permission texts for location, motion and photos |
| `metro.config.js` | Watches `../maps` and `../shared`, and loads SVGs through `svg-transformer.cjs` |
| `svg-transformer.cjs` | Turns the campus SVGs into map geometry at bundle time; rejects any other SVG |
| `supabase/` | The Supabase pilot's database migration with its access rules |
| `tools/pilot/` | Scripts for the Supabase pilot's test accounts (`npm run pilot:accounts`, `npm run pilot:check-signin`) |
| `assets/photos/README.md` | Where the bundled event photos come from and where they are used |

## Checks

```bash
npm test
npx expo lint
npx tsc --noEmit
```

`npm test` runs these files with `node --test` (see `package.json`):

| File | What it covers |
| --- | --- |
| `tests/map.test.cjs` | Map geometry and SVG adapters, labels, level of detail, gestures and physics, route data, routing, directions rules, and the live-position accuracy gate |
| `tests/pilot-app.test.cjs` | App-side rules for the Supabase pilot's Chat and Announcements, and the Q&A content |
| `tests/pilot-rules.test.mjs` | The Supabase pilot's access rules, run against real Postgres (PGlite) with the pilot migration |
| `tests/support-app.test.cjs` | App-side rules for Chat on the Bell Space server. The access rules are tested in `server/tests/rules.test.ts` |
| `tests/i18n.test.cjs` | Every language is complete, keeps names in English, and translates the sentences other code builds |

## Notes

* **Supabase pilot**: kept as a fallback, chosen with
  `EXPO_PUBLIC_BACKEND=supabase`. Keep it working, but build new features on
  the server. Details: [../docs/supabase-pilot.md](../docs/supabase-pilot.md).
* **Expo Go**: it cannot load custom native modules. Features such as push
  notifications need a development build.
* **Sign-in token**: kept in the phone's secure storage (`expo-secure-store`:
  iOS Keychain, Android Keystore) by `src/backend/server/tokenStore.ts`. The
  web preview has no secure storage and uses AsyncStorage.
* **PDFs and links**: an announcement's PDFs open inside the app
  (`src/ui/PdfViewer.tsx`, `react-native-webview`): iPhone shows them itself;
  Android loads the server's pdf.js page (`web/pdf-viewer.html`). Links open in a
  browser sheet over the app (`expo-web-browser`), except links that usually need a
  sign-in (Google Forms, Docs, Drive, Classroom, Microsoft, short links), which
  open in the phone's browser (`opensInBrowser` in `src/backend/updatesLogic.ts`).
* **Shared types**: API shapes and labels come from
  [../shared/api.ts](../shared/README.md), imported by relative path.
* **Dependencies**: add them with `npx expo install <package>` so the version
  matches Expo SDK 58.
