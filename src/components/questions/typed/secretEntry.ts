import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import type { PentacleQuestionCardSecret, ReadQuestionCard } from '../../../services/typedQuestionCard';

// What is typed on a secret entry card (spec_pentacle__secure_input_question_card_2026_12 items 14 to 16).
// Kept only here, in the card's own state and never in the shared question draft, so it is in no
// snapshot, storage, log or answer; forgotten when the card is saved, left, closed or answered.
// `values` and `shown` are a Map and a Set, so no field id reads as already typed or shown.

export type SecretEntry = {
  key: string | null;
  values: ReadonlyMap<string, string>;
  shown: ReadonlySet<string>;
  // This card's own save is in flight.
  saving: boolean;
  // A save of this question is in flight, from this card or one left or closed since.
  held: boolean;
  error: string;
  saved: boolean;
};

export type SecretPut = (args: { question_id: string; values: Record<string, string> }) => Promise<{ ok?: boolean; error_code?: string } | null | undefined>;

// What the card says when Save does not go through: fixed words per daemon rule (the web's words),
// never a reply's or an error's own text.
const NO_REPLY = 'No reply came back, so it may or may not be saved. If the card stays open, try again.';
const SECRET_ERRORS: ReadonlyMap<string, string> = new Map([
  ['secret_unauthorized', 'Saving a secret needs the operator’s own connection.'],
  ['secret_disabled', 'Secret cards are not turned on yet.'],
  ['secret_question_unknown', 'This card is no longer known.'],
  ['secret_not_secret_card', 'This card is no longer known.'],
  ['secret_question_closed', 'This card is no longer open.'],
  ['secret_values_invalid', 'Each field needs one line of text, up to 4096 bytes.'],
  ['secret_write_failed', 'The secret store did not take it. Nothing was saved; try again.'],
  ['secret_record_failed', 'It was saved but the card could not be answered. Try again.'],
]);
export const secretErrorWords = (code: unknown) => (typeof code === 'string' && SECRET_ERRORS.get(code)) || NO_REPLY;

export const secretCardOf = (card: ReadQuestionCard | null | undefined) =>
  card?.kind === 'input' && card.subkind === 'secret' && card.secret ? card as ReadQuestionCard & { secret: PentacleQuestionCardSecret } : null;

// The values to send, one per field, or null while any field is empty. The object inherits nothing.
export function secretValues(secret: PentacleQuestionCardSecret, values: ReadonlyMap<string, string>): Record<string, string> | null {
  const out: Record<string, string> = Object.create(null);
  for (const field of secret.fields) {
    const value = values.get(field.id) ?? '';
    if (!value.trim()) return null;
    out[field.id] = value;
  }
  return out;
}

// The question ids whose secret.put has not settled: ids only, no value. Kept outside any card, so a page
// change, a closed and reopened deck or another surface cannot start a second save or answer the question
// (Skip, the decline, Later) while one is in flight.
const busy = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
const changed = () => { version += 1; listeners.forEach((listener) => listener()); };
export const secretSaves = {
  has: (questionId: string | null | undefined) => !!questionId && busy.has(questionId),
  begin(questionId: string) { busy.add(questionId); changed(); },
  end(questionId: string) { if (busy.delete(questionId)) changed(); },
  reset() { if (busy.size) { busy.clear(); changed(); } },
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
};
const savesVersion = () => version;
// Whether any of these questions has a save in flight.
export function useSecretSaving(...questionIds: (string | null | undefined)[]) {
  useSyncExternalStore(secretSaves.subscribe, savesVersion);
  return questionIds.some(secretSaves.has);
}

// The app's state, for the card on screen: covered while not in front (the app switcher's picture),
// forgotten once in the background.
export function useAppState(): AppStateStatus {
  const [state, setState] = useState<AppStateStatus>(() => AppState.currentState ?? 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', setState);
    return () => sub?.remove?.();
  }, []);
  return state;
}

const empty = (key: string | null): SecretEntry => ({ key, values: new Map(), shown: new Set(), saving: false, held: false, error: '', saved: false });

type SecretReply = Awaited<ReturnType<SecretPut>>;
// Sends the values once. The send is all that sees them: nothing waiting on the reply holds them.
function sendValues(put: SecretPut, questionId: string, values: Record<string, string>): Promise<SecretReply> {
  try { return put({ question_id: questionId, values }).catch(() => null); } catch { return Promise.resolve(null); }
}
// What a reply does to the card that sent it. Made outside the card's render, so it holds only the question
// id, the card's key and the save's value-free token; a reply to a card since left or forgotten does nothing.
function onReply(questionId: string, key: string | null, mine: object, pending: { current: object | null },
  live: { current: SecretEntry }, set: (next: SecretEntry) => void) {
  return (reply: SecretReply) => {
    secretSaves.end(questionId);
    if (pending.current !== mine) return;
    pending.current = null;
    const next = reply?.ok === true ? { ...empty(key), saved: true } : { ...live.current, saving: false, error: secretErrorWords(reply?.error_code) };
    live.current = next;
    set(next);
  };
}

// The entry of the secret card on screen. `key` is that card's deck key (null when none is shown);
// a new key or `open` false forgets what was typed, and a reply that comes back after that is dropped.
export function useSecretEntry(key: string | null, questionId: string | null | undefined, open: boolean) {
  const [state, setState] = useState<SecretEntry>(() => empty(key));
  const live = useRef(state);
  // The save this card is waiting on: a value-free token, dropped when the card is left or forgotten.
  const pending = useRef<object | null>(null);
  const update = (next: SecretEntry) => { live.current = next; setState(next); };
  const held = useSecretSaving(key ? questionId : null);
  const stale = state.key !== key || !open;
  useEffect(() => { if (stale) { pending.current = null; update(empty(open ? key : null)); } }, [stale, key, open]); // eslint-disable-line react-hooks/exhaustive-deps
  // Unmounted with no render that forgets (the host recycled): drop the values a late reply could reach.
  // The value-free save marker stays until the reply.
  useEffect(() => () => { pending.current = null; live.current = empty(null); }, []);
  const entry = { ...(stale ? empty(key) : state), held };

  return {
    entry,
    setValue(id: string, value: string) {
      if (entry.saving || entry.held || entry.saved) return;
      update({ ...entry, values: new Map(entry.values).set(id, value) });
    },
    toggleShown(id: string) {
      if (entry.saving || entry.held || entry.saved) return;
      const shown = new Set(entry.shown);
      if (!shown.delete(id)) shown.add(id);
      update({ ...entry, shown });
    },
    forget() { pending.current = null; update(empty(key)); },
    // The card was answered or taken away while its save is in flight: what was typed and shown goes at
    // once; the save and its receipt still follow the reply.
    dropValues() {
      if (!entry.values.size && !entry.shown.size) return;
      update({ ...live.current, values: new Map(), shown: new Set() });
    },
    // Save: the values go to the store with secret.put, never as an answer. The daemon answers the card
    // itself once every value is written; a refusal keeps the card and its values.
    save(secret: PentacleQuestionCardSecret, questionId: string, put: SecretPut) {
      if (entry.saving || entry.saved || secretSaves.has(questionId)) return;
      const values = secretValues(secret, entry.values);
      if (!values) return;
      const mine = {};
      pending.current = mine;
      secretSaves.begin(questionId);
      update({ ...entry, saving: true, error: '' });
      void sendValues(put, questionId, values).then(onReply(questionId, key, mine, pending, live, setState));
    },
  };
}

export type SecretEntryControls = ReturnType<typeof useSecretEntry>;
