import { useEffect, useRef, useState } from 'react';
import type { PentacleQuestionCardSecret, ReadQuestionCard } from '../../../services/typedQuestionCard';

// What is typed on a secret entry card (spec_pentacle__secure_input_question_card_2026_12 items 14 to 16).
// Kept only here, in the card's own state and never in the shared question draft, so it is in no
// snapshot, storage, log or answer; forgotten when the card is saved, left, closed or answered.
// `values` and `shown` are a Map and a Set, so no field id reads as already typed or shown.

export type SecretEntry = {
  key: string | null;
  values: ReadonlyMap<string, string>;
  shown: ReadonlySet<string>;
  saving: boolean;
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

const empty = (key: string | null): SecretEntry => ({ key, values: new Map(), shown: new Set(), saving: false, error: '', saved: false });

// The entry of the secret card on screen. `key` is that card's deck key (null when none is shown);
// a new key or `open` false forgets what was typed, and a reply that comes back after that is dropped.
export function useSecretEntry(key: string | null, open: boolean) {
  const [state, setState] = useState<SecretEntry>(() => empty(key));
  const live = useRef(state);
  const update = (next: SecretEntry) => { live.current = next; setState(next); };
  const stale = state.key !== key || !open;
  useEffect(() => { if (stale) update(empty(open ? key : null)); }, [stale, key, open]); // eslint-disable-line react-hooks/exhaustive-deps
  const entry = stale ? empty(key) : state;

  return {
    entry,
    setValue(id: string, value: string) {
      if (entry.saving || entry.saved) return;
      update({ ...entry, values: new Map(entry.values).set(id, value) });
    },
    toggleShown(id: string) {
      if (entry.saving || entry.saved) return;
      const shown = new Set(entry.shown);
      if (!shown.delete(id)) shown.add(id);
      update({ ...entry, shown });
    },
    forget() { update(empty(key)); },
    // Save: the values go to the store with secret.put, never as an answer. The daemon answers the card
    // itself once every value is written; a refusal keeps the card and its values.
    async save(secret: PentacleQuestionCardSecret, questionId: string, put: SecretPut) {
      if (entry.saving || entry.saved) return;
      const values = secretValues(secret, entry.values);
      if (!values) return;
      const started = { ...entry, saving: true, error: '' };
      update(started);
      let reply: Awaited<ReturnType<SecretPut>> = null;
      try { reply = await put({ question_id: questionId, values }); } catch { reply = null; }
      if (live.current !== started) return;
      if (reply?.ok !== true) { update({ ...started, saving: false, error: secretErrorWords(reply?.error_code) }); return; }
      update({ ...empty(key), saved: true });
    },
  };
}

export type SecretEntryControls = ReturnType<typeof useSecretEntry>;
