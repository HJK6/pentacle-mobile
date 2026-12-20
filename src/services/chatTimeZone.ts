import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

type ZoneEvents = {
  addListener(event: 'onTimeZoneChange', listener: () => void): { remove(): void };
};

const readZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
let zone = Platform.OS === 'ios' ? readZone() : '';
const snapshot = () => zone;
const listeners = new Set<() => void>();
let subscription: { remove(): void } | undefined;

// Both the iOS notification and return to the foreground can report one change.
// Read a new formatter each time. Existing formatters retain the previous default.
export function refreshChatTimeZone() {
  if (Platform.OS !== 'ios') return;
  const next = readZone();
  if (next === zone) return;
  zone = next;
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  if (Platform.OS !== 'ios') return () => {};
  listeners.add(listener);
  if (listeners.size === 1) {
    const events = requireOptionalNativeModule<ZoneEvents>('PentacleMessageText');
    subscription = events?.addListener('onTimeZoneChange', refreshChatTimeZone);
    // Cover a change while no chat was mounted or between render and subscription.
    refreshChatTimeZone();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      subscription?.remove();
      subscription = undefined;
    }
  };
}

export function useChatTimeZone() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
