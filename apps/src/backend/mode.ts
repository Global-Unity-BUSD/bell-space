// Which backend the app uses for Chat, Updates and sign-in (set in .env.local):
//   EXPO_PUBLIC_BACKEND=server    the Bell Space server (EXPO_PUBLIC_SERVER_URL), the default
//   EXPO_PUBLIC_BACKEND=supabase  the earlier Supabase pilot (EXPO_PUBLIC_SUPABASE_URL / _KEY), kept as a fallback
// With nothing configured the app runs with the map only. Expo inlines these
// values at build time, so restart `npx expo start --clear` after changing them.

export type BackendKind = 'server' | 'supabase' | 'none';

const choice = process.env.EXPO_PUBLIC_BACKEND;
const configuredUrl = process.env.EXPO_PUBLIC_SERVER_URL?.trim().replace(/\/+$/, '') || null;
/**
 * The server address. Release builds accept only https (security audit S1.6): sign-in
 * tokens and chats must never travel unencrypted. Development (Expo Go on the local
 * network) may use http.
 */
export const SERVER_URL = configuredUrl && (configuredUrl.startsWith('https://') || (__DEV__ && configuredUrl.startsWith('http://')))
  ? configuredUrl : null;
if (configuredUrl && !SERVER_URL) console.warn('EXPO_PUBLIC_SERVER_URL must use https in release builds; Chat and Updates are off.');
const supabaseReady = Boolean(process.env.EXPO_PUBLIC_SUPABASE_URL && process.env.EXPO_PUBLIC_SUPABASE_KEY);

export const BACKEND: BackendKind =
  choice === 'supabase' ? (supabaseReady ? 'supabase' : 'none')
    : choice === 'server' || SERVER_URL ? (SERVER_URL ? 'server' : 'none')
      : supabaseReady ? 'supabase' : 'none';
