import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

// Where the sign-in token lives (security audit S1.6): the phone's secure storage
// (iOS Keychain, Android Keystore), readable only by this app. The web preview has
// no secure storage, so it keeps using AsyncStorage (browser storage).
// Tokens saved by older versions in AsyncStorage are moved over once and removed.

const KEY = 'bellspace.server.token';
const secure = Platform.OS !== 'web';

export async function loadToken(): Promise<string | null> {
  if (!secure) return AsyncStorage.getItem(KEY).catch(() => null);
  const saved = await SecureStore.getItemAsync(KEY).catch(() => null);
  if (saved) return saved;
  // One-time move from the old, unencrypted place.
  const old = await AsyncStorage.getItem(KEY).catch(() => null);
  if (old) {
    await SecureStore.setItemAsync(KEY, old).catch(() => {});
    await AsyncStorage.removeItem(KEY).catch(() => {});
  }
  return old;
}

export async function saveToken(token: string) {
  if (!secure) { await AsyncStorage.setItem(KEY, token).catch(() => {}); return; }
  await SecureStore.setItemAsync(KEY, token).catch(() => {});
}

export async function clearToken() {
  await AsyncStorage.removeItem(KEY).catch(() => {});
  if (secure) await SecureStore.deleteItemAsync(KEY).catch(() => {});
}
