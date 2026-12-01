# App languages

The student app can be used in English, Spanish (Español), Armenian (Հայերեն,
Eastern Armenian) and Russian (Русский). Students choose one in
**Settings → Language**. The choice is saved on the phone, not on the account,
so it also works before signing in. Until someone chooses, the app uses the
phone's own language if it is one of these four, otherwise English.

The staff website is English only for now.

## What is translated and what is not

Translated:

* every screen, button and message in the app;
* the Q&A questions and answers;
* turn-by-turn directions, the reasons a route is not available, and map
  search subtitles ("Building 1 · Floor 2");
* **place names**: the labels drawn on the map, and the names in search, the
  place card, directions and Q&A (Library → Biblioteca, Gymnasium (3-101) →
  Gimnasio (3-101), Room 1155 → Salón 1155). School signs are in English, so
  search results and the place card show the English name under the
  translated one, and search finds a place by either name;
* messages from the server shown to students ("That email or password is not
  right.", "You already have two open requests…").

Not translated, on purpose:

* street names (Harvard Road, Third Street), room numbers, and short codes on
  the map (T, WR, OFF, ELEC, Comp, ELEV. M.);
* Bell Space, Burbank High School, ASB, Global Unity and people's names. A test
  (`apps/tests/i18n.test.cjs`) fails if a translation changes one;
* chat messages: they stay in the language they were written in;
* announcements are not translated automatically. Staff can write them in other
  languages themselves (see below). Link labels, the audience note and PDF file
  names stay as staff typed them;
* the hidden developer tools in Settings (live location, positioning readings,
  proposed routes) and the Supabase fallback's editor and sign-in.

## Announcements in other languages

Staff write an update in English on the staff website, and can also write it in
Español, Հայերեն and Русский with the language tabs above the title in the
editor. Each translated part (title, location, text) is optional: a student
who chose that language in the app sees the translated parts and the English
for anything left blank. Date, time and photo are shared by all languages. The
list of updates shows "Also in …" for the languages an update has.

Nothing is translated by a machine: what students see is what staff wrote.
Use the same place names as the app shows in that language (Biblioteca,
Gimnasio…); keep people's names, ASB and street names as they are.

Stored in `updates.translations` (`server/migrations/003_update_translations.sql`),
checked by the API (`server/src/routes/updates.ts`) and the database, and shown
by the app with `updateIn()` in `shared/api.ts`.

## Files

| File | Holds |
| --- | --- |
| `apps/src/i18n/en.ts` | English source text: screen text (`ui`), sentences built by other code (`phrases`), words placed in them (`words`), and place names (`places`; `
` sets the line break on the map) |
| `apps/src/i18n/es.ts`, `hy.ts`, `ru.ts` | The translations, with the same keys |
| `apps/src/i18n/core.ts` | The language list and the translator (no React) |
| `apps/src/i18n/index.tsx` | `LanguageProvider` and `useI18n()` for screens |
| `apps/src/content/qa.ts` | Q&A in English; translations are under `qa` in each language file, by entry id |

`phrases` are matched by their exact English wording. If you change a
sentence in the navigation code or a server message, change its key in
`en.ts` and every language file too, or that sentence falls back to English.
`npx tsc --noEmit` reports a missing key, and `npm test` reports a missing Q&A
entry, a changed `{placeholder}` or a directions sentence that no longer
matches.

## Review before release

The Spanish, Armenian and Russian text is a **draft**. Before Bell Space ships
to students, a native speaker at school (a teacher, staff member or trusted
student) should read each language file and correct it. Points to check:

* **Tone**: Spanish uses informal *tú*; Russian and Armenian use the polite
  plural (*вы*, *դուք*). Change this if the school prefers otherwise.
* **Place names on the map**: a label appears once it fits inside its room, so a
  longer word shows one zoom step later than the English. Library (Biblioteca,
  Библиотека, Գրադարան) does; Spanish uses Zona de alumnos and Dirección so
  that Student Area and Admin Offices show at the first zoom, like the English.
  Check that the names (especially Quad, Senior Hill, Lunch Shelter and Career
  Center, which are school names more than descriptions) are what students say.
* **Short tab names**: the tab bar has about 75 px per tab. The Armenian
  Settings tab uses Ընտրանքներ (shorter than the screen title Կարգավորումներ),
  and phones shrink a label slightly if it is still too long.
* **Western Armenian**: many Burbank families speak Western Armenian. The
  draft is Eastern Armenian; ask the school which one students expect.
* **Q&A content that no longer matches Chat**: the English Q&A (and so every
  translation) still says students can stay anonymous to a guide (`qa.askText`,
  the `ask-anonymously` entry). Chat no longer has anonymity: guides and staff
  see the student's name. Fix the English wording first, then the translations.

## Machine translation test (2026-12-01)

Not built. Students and staff do not have machine translation yet; staff write
announcement translations by hand. A test checked whether a translator could run
on the school server next to the website and database (planned size: 4 cores,
4 GB memory, 25 to 40 GB disk):

* **Model:** Opus-MT (University of Helsinki), six one-direction models
  (English to and from Spanish, Russian and Armenian), compressed to int8 with
  CTranslate2. Other pairs go through English.
* **Setup:** Docker on a laptop; the database, server and translator shared 4
  cores, and the translator was limited to 2 cores and 1 GB.
* **Size and speed:** about 600 MB of memory with all six models loaded, about
  1.3 GB of disk, ready 2 s after start. A short chat line took 0.1 to 0.3 s;
  through English (for example Spanish to Armenian) 0.4 to 0.9 s; a 230-character
  announcement 0.6 to 0.9 s.
* **Website while translating:** the median response stayed under 10 ms (6 ms
  idle, 7.5 ms busy) and the slowest stayed under 50 ms, with no errors.
* **Quality:** Spanish was good. Russian was usable but made mistakes (UCLA came
  out as a made-up acronym; "seniors" as a military rank). **Armenian was not
  usable:** sentences were often wrong in meaning, and sometimes it invented
  unrelated text. The models only write Eastern Armenian.

Full results (every direction, example translations): [translation-test-2026-12-01.md](translation-test-2026-12-01.md);
scripts to run it again: [../tools/translation-test/](../tools/translation-test/README.md).

So the server can afford a small translator, but Opus-MT is not good enough for
Armenian. Before building translation, test a model with better Armenian that
fits in about 1 GB (for example NLLB-200 600M, whose license is non-commercial,
or M2M-100), or plan for more memory (8 GB allows larger models such as
MADLAD-400 or TranslateGemma 4B). Every machine translation should be shown with
its original and checked by staff before an announcement is published.
