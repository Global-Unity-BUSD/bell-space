import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

const subscribe = (onChange: () => void) => {
  const sub = AppState.addEventListener('change', onChange);
  return () => sub.remove();
};
// 'inactive' (iOS: the app switcher or a call banner) is brief; only 'background' pauses.
const foreground = () => AppState.currentState !== 'background';

/**
 * Whether the app is in the foreground. Screens pass it on to their timers and the
 * live connection, so nothing polls or stays connected while the phone is locked or
 * another app is open; they refresh when the app comes back. (React re-reads the state
 * after subscribing, so a change right at start-up is not missed.)
 */
export function useAppActive() {
  return useSyncExternalStore(subscribe, foreground, () => true);
}
