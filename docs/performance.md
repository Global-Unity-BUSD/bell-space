# App performance

Targets: a steady 60 fps (120 on ProMotion iPhones) while panning and zooming, on a
budget Android phone and an iPhone; the first map frame under 2 s from a cold start; a
chat opens in under 300 ms; no memory growth over a 10-minute session.

Measure in a release-like build (Expo Go in development mode is slower), with the Perf
Monitor (JS and UI fps; shake the phone, then "Perf Monitor") and the React DevTools
Profiler. Record each measurement below with the date, phone and build.

## How the app stays smooth

- **Map.** All gesture and physics work (pan, pinch, glide, springs) is arithmetic on the
  UI thread (Reanimated shared values), so a busy JavaScript thread never stutters the
  map. The vector map is drawn larger than the screen and redrawn only when the camera
  comes to rest, or once during a long glide that would leave the drawn margin
  (`apps/src/map/README.md`). Labels: panning moves one container; zoom
  updates label positions with arithmetic, and hidden labels return early.
- **Tabs.** Each tab mounts the first time it opens and then stays mounted (hidden), so
  switching back is instant.
- **Background (2026-11-30).** Chat and Announcements pause while the app is in the background
  (`apps/src/ui/useAppActive.ts`): no refresh timers, and the live connection closes when
  nothing listens. They refresh when the app comes back.
- **Chat typing (2026-11-30).** The message list is its own memoized component, so
  typing re-renders the composer only, not every bubble of a long conversation.

## Checked and left alone

- **Viewport-only labels.** Drawing only labels near the screen was in the plan. The
  label worklets already skip hidden labels and do not subscribe to panning, so this is
  kept for when device numbers show label work on a pinch frame.
- **Virtualized chat list.** Conversations are short (one question, a few dozen
  messages); a FlatList is worth it only if measurements show long threads open slowly.
- **Supabase fallback client.** It is created only when `EXPO_PUBLIC_BACKEND=supabase`.
- **`expo-image`.** A new dependency; consider it with the photo work (security S2.13)
  if feed photos measure slow.

## Measurements

Not yet measured on phones. Needed: a budget Android phone and an iPhone (see
`docs/backend-plan.md`, needs from the school).

| Date | Phone | Build | Map pan/pinch fps (UI / JS) | Cold start to map | Chat open |
| --- | --- | --- | --- | --- | --- |
