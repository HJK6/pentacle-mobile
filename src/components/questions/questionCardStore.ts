import { useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { futureQuestionSnooze, type PentacleNotification } from 'pentacle-chat-core';

type CardStorage = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };
const SEEN_LIMIT = 500;

/** Process-local state. Hiding or recycling the transcript host never discards a draft or send.
 * With a storage key, the shown flag and seen question keys also survive an app relaunch: a card
 * he closed stays closed, and only a question he has not seen reopens it. No deck decision is made
 * until the stored state has loaded. */
export function createQuestionCardStore(storageKey?: string, storage: CardStorage = AsyncStorage) {
  let snapshot = { shown: false, pageKey: null as string | null };
  const seen = new Set<string>();
  const fields = new Map<string, unknown>();
  const listeners = new Set<() => void>();
  const toggles = new Set<(shown: boolean) => void>();
  let hydrated = !storageKey;
  let touched = false;
  let discardStored = false;
  let pendingDeck: readonly string[] | null = null;
  let pendingKeepPage: string | undefined;
  // Keys on screen when he toggled or closed during loading count as seen, so only a later arrival reopens.
  const acknowledged = new Set<string>();
  const forgottenWhileLoading = new Set<string>();
  let liveKeys: readonly string[] = [];
  const emit = () => listeners.forEach((listener) => listener());
  const persist = () => {
    if (!storageKey || !hydrated) return;
    // The cap bounds settled history only; every question still pending is always kept.
    const live = new Set(liveKeys);
    const settled = [...seen].filter((key) => !live.has(key)).slice(-SEEN_LIMIT);
    const record = { shown: snapshot.shown, seen: [...settled, ...liveKeys.filter((key) => seen.has(key))] };
    storage.setItem(storageKey, JSON.stringify(record)).catch(() => undefined);
  };
  const setShown = (shown: boolean) => {
    touched = true;
    if (!hydrated) pendingDeck?.forEach((key) => acknowledged.add(key));
    snapshot = { ...snapshot, shown }; emit(); persist();
  };
  const notificationIdFor = (pageKey: string) => pageKey.slice(0, pageKey.lastIndexOf(':'));
  const store = {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => snapshot,
    show() { if (!snapshot.shown) setShown(true); },
    hide() { if (snapshot.shown) setShown(false); },
    // Arrival, hydration and returning to this screen are not taps.
    onToggle(listener: (shown: boolean) => void) {
      toggles.add(listener);
      return () => { toggles.delete(listener); };
    },
    toggle(count: number) {
      if (count <= 0) return;
      setShown(!snapshot.shown);
      toggles.forEach(listener => listener(snapshot.shown));
    },
    observeDeck(keys: readonly string[], keepPage?: string) {
      if (!hydrated) { pendingDeck = keys; pendingKeepPage = keepPage; return; }
      const first = keys.find((key) => !seen.has(key));
      liveKeys = keys;
      keys.forEach((key) => seen.add(key));
      if (first === undefined) return;
      // Count arrivals as seen even while editing. A later blur must not replay the page change.
      if (!snapshot.shown || !keepPage || snapshot.pageKey !== keepPage || !keys.includes(keepPage)) {
        snapshot = { shown: true, pageKey: first };
        emit();
      }
      persist();
    },
    forgetNotifications(ids: ReadonlySet<string>) {
      if (!hydrated) {
        ids.forEach(id => forgottenWhileLoading.add(id));
        pendingDeck = pendingDeck?.filter(key => !ids.has(notificationIdFor(key))) ?? null;
        for (const key of acknowledged) if (ids.has(notificationIdFor(key))) acknowledged.delete(key);
        return;
      }
      let changed = false;
      for (const key of seen) {
        if (ids.has(notificationIdFor(key))) changed = seen.delete(key) || changed;
      }
      if (changed) persist();
    },
    setPageKey(pageKey: string | null) {
      if (snapshot.pageKey !== pageKey) { snapshot = { ...snapshot, pageKey }; emit(); }
    },
    field<T>(name: string, initial: T | (() => T)): T {
      if (!fields.has(name)) fields.set(name, typeof initial === 'function' ? (initial as () => T)() : initial);
      return fields.get(name) as T;
    },
    setField<T>(name: string, next: SetStateAction<T>) {
      const previous = fields.get(name) as T;
      const value = typeof next === 'function' ? (next as (prev: T) => T)(previous) : next;
      if (!Object.is(previous, value)) { fields.set(name, value); emit(); }
    },
    reset() {
      fields.clear(); seen.clear(); snapshot = { shown: false, pageKey: null };
      if (!hydrated) { touched = true; discardStored = true; pendingDeck = null; pendingKeepPage = undefined; acknowledged.clear(); forgottenWhileLoading.clear(); }
      emit(); persist();
    },
  };
  if (storageKey) {
    const finish = (raw: string | null) => {
      try {
        const record = raw && !discardStored ? JSON.parse(raw) as { shown?: unknown; seen?: unknown } : null;
        if (Array.isArray(record?.seen)) record.seen.forEach((key) => {
          if (typeof key === 'string' && !forgottenWhileLoading.has(notificationIdFor(key))) seen.add(key);
        });
        if (!touched && typeof record?.shown === 'boolean') snapshot = { ...snapshot, shown: record.shown };
      } catch { /* an unreadable record counts as none */ }
      acknowledged.forEach((key) => { seen.delete(key); seen.add(key); });
      hydrated = true;
      const keys = pendingDeck;
      pendingDeck = null;
      liveKeys = keys ?? liveKeys;
      emit();
      // A toggle, close or reset made while loading was never written; store what is in effect now.
      if (touched || forgottenWhileLoading.size) persist();
      forgottenWhileLoading.clear();
      if (keys) store.observeDeck(keys, pendingKeepPage);
      pendingKeepPage = undefined;
    };
    storage.getItem(storageKey).then(finish, () => finish(null));
  }
  return store;
}

const STORAGE_PREFIX = 'pentacle-mobile:question-card:v1:';
export const questionCardStore = createQuestionCardStore(`${STORAGE_PREFIX}assistant`);
const laneStores = new Map<string, ReturnType<typeof createQuestionCardStore>>();
export function laneQuestionCardStore(laneId: string) {
  if (!laneStores.has(laneId)) laneStores.set(laneId, createQuestionCardStore(`${STORAGE_PREFIX}lane:${laneId}`));
  return laneStores.get(laneId)!;
}
// A snooze may arrive while none of the question cards is mounted. Clear the
// persisted presentation for that notification on both assistant and lane cards.
let heldSnoozes = new Set<string>();
export function observeSnoozedQuestionCards(notifications: readonly PentacleNotification[]) {
  const next = new Set(notifications.filter(record =>
    record.producer === 'agent_question.v1' && record.state === 'open' && record.question?.state === 'open'
    && futureQuestionSnooze(record.question),
  ).map(record => record.notification_id));
  const newlySnoozed = new Set([...next].filter(id => !heldSnoozes.has(id)));
  heldSnoozes = next;
  if (!newlySnoozed.size) return;
  questionCardStore.forgetNotifications(newlySnoozed);
  for (const store of laneStores.values()) store.forgetNotifications(newlySnoozed);

  const lanePrefix = `${STORAGE_PREFIX}lane:`;
  void AsyncStorage.getAllKeys?.().then(keys => {
    for (const key of keys) {
      if (!key.startsWith(lanePrefix)) continue;
      const laneId = key.slice(lanePrefix.length);
      if (!laneStores.has(laneId)) laneQuestionCardStore(laneId).forgetNotifications(newlySnoozed);
    }
  }).catch(() => undefined);
}

export const useQuestionCardVisibility = (store = questionCardStore) => useSyncExternalStore(store.subscribe, store.getSnapshot);

/** Overlay retains its local lifecycle; the embedded controller uses process-owned fields. */
export function useQuestionCardField<T>(name: string, initial: T | (() => T), persistent: boolean, store = questionCardStore): [T, Dispatch<SetStateAction<T>>] {
  const local = useState(initial);
  const value = useSyncExternalStore(store.subscribe, () => store.field(name, initial));
  return persistent ? [value, (next) => store.setField(name, next)] : local;
}
