import { AppState, type AppStateStatus } from 'react-native';
import { nativeSecretRevealSigner, type SecretRevealSigner } from '../../../modules/pentacle-consent';
import { isSecretViewConnectionCurrent, secretViewConnection, sendSecretViewCommand } from '../pentacleStream';
import { readSecretRevealKey } from './approvalKey';
import { checkSecretRevealChallenge, isSecretViewCard, type SecretViewCard } from './challenge';
import { displayNow } from './displayClock';
import type { SecretViewFrame } from './replies';
import { decodePaddedSecretView } from './value';

export type { SecretViewCard } from './challenge';

const WIRE_REFUSALS = [
  'secret_view_disabled', 'secret_view_unauthorized', 'secret_view_phone_required', 'secret_view_connection_refused',
  'secret_view_no_key', 'secret_view_closed', 'secret_view_expired', 'secret_view_challenge_invalid',
  'secret_view_signature_invalid', 'secret_view_request_invalid', 'secret_view_failed',
] as const;
type WireRefusal = typeof WIRE_REFUSALS[number];
const wireRefusals: ReadonlySet<unknown> = new Set(WIRE_REFUSALS);

export type SecretViewRefusal = WireRefusal | 'cancelled' | 'reconnect' | 'busy';
type Refused = { kind: 'refused'; code: SecretViewRefusal };
type Aborted = { kind: 'aborted' };
// expiresAt is a displayNow() reading, 60 seconds after the reply arrived.
export type SecretViewResult = { kind: 'shown'; value: string; expiresAt: number; guardId: string } | Refused | Aborted;

const SHOW_MS = 60_000;
const ABORTED: Aborted = { kind: 'aborted' };
let revealInProgress = false;
let presentation: { id: string; signer: SecretRevealSigner } | undefined;

export function isSecretViewGuardVisible(guardId: string): boolean {
  if (presentation?.id !== guardId) return false;
  try {
    return presentation.signer.isSecretViewGuardVisible(guardId);
  } catch {
    return false;
  }
}

// Call after the card has cleared the value from the screen, or when discarding an unrendered result.
export function releaseSecretViewGuard(guardId: string): void {
  if (presentation?.id !== guardId) return;
  try {
    presentation.signer.releaseSecretViewGuard(guardId);
    presentation = undefined;
  } catch {
    // Keep the current guard if the native module could not release it.
  }
}

function refused(code: SecretViewRefusal): Refused {
  return { kind: 'refused', code };
}

function replyRefusal(reply: SecretViewFrame, fallback: WireRefusal): Refused {
  const code = reply.error_code;
  return refused(wireRefusals.has(code) ? (code as WireRefusal) : fallback);
}

// Once per tap. The caller owns the only displayed copy and aborts when its card loses visibility.
// The Face ID sheet may temporarily make iOS inactive. No signed request
// may leave the phone until it is active again, on the original gesture.
function waitForForeground(signal: AbortSignal, deadline: number): Promise<boolean> {
  if (signal.aborted || Date.now() >= deadline) return Promise.resolve(false);
  if (AppState.currentState !== 'inactive') return Promise.resolve(AppState.currentState === 'active');
  return new Promise<boolean>((resolve) => {
    const finish = (ready: boolean) => {
      subscription.remove();
      signal.removeEventListener('abort', cancel);
      clearTimeout(timer);
      resolve(ready);
    };
    const cancel = () => finish(false);
    const onState = (state: AppStateStatus) => {
      if (state !== 'inactive') finish(state === 'active');
    };
    const timer = setTimeout(cancel, Math.max(0, deadline - Date.now()));
    const subscription = AppState.addEventListener('change', onState);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    else onState(AppState.currentState);
  });
}

export async function revealSecretView(card: SecretViewCard, signal: AbortSignal): Promise<SecretViewResult> {
  if (signal.aborted || AppState.currentState !== 'active') return ABORTED;
  if (revealInProgress || presentation) return refused('busy');
  const expected = { ...card };
  if (!isSecretViewCard(expected)) return refused('secret_view_request_invalid');
  const requestDeadline = expected.expires_at * 1000;
  if (Date.now() >= requestDeadline) return refused('secret_view_expired');
  const connection = secretViewConnection();
  if (!connection) return refused('reconnect');

  const stop = (deadline: number, now = Date.now()) => {
    if (signal.aborted) return ABORTED;
    if (now >= deadline) return refused('secret_view_expired');
    if (!isSecretViewConnectionCurrent(connection)) return refused('reconnect');
    return null;
  };

  revealInProgress = true;
  try {
    const question_id = expected.request_id;
    const opened = await sendSecretViewCommand({ type: 'secret.reveal_open', question_id }, connection, signal, requestDeadline);
    const afterOpen = stop(requestDeadline);
    if (afterOpen) return afterOpen;
    if (!opened) return refused('reconnect');
    if (opened.frame.type === 'secret.reveal_open.error' && opened.frame.ok === false) {
      return replyRefusal(opened.frame, 'secret_view_challenge_invalid');
    }
    const signer = nativeSecretRevealSigner();
    if (!signer) return refused('secret_view_phone_required');
    const key = await readSecretRevealKey(connection, signer);
    const afterKey = stop(requestDeadline);
    if (afterKey) return afterKey;
    if (!key) return refused('secret_view_no_key');

    const challenge = opened.frame.type === 'secret.reveal_open.ok' && opened.frame.ok === true &&
      checkSecretRevealChallenge(opened.frame.challenge, expected,
        { credential_id: connection.credential_id, key_fingerprint: key.fingerprint });
    if (!challenge) return refused('secret_view_challenge_invalid');

    const challengeDeadline = challenge.expires_at * 1000;
    let signature: string;
    try {
      signature = await signer.signSecretReveal(key.keyTag, key.fingerprint, challenge.challenge_bytes, challenge.expires_at);
    } catch (error) {
      const interrupted = stop(challengeDeadline);
      if (interrupted) return interrupted;
      const nativeCode = error instanceof Error ? error.message : '';
      if (/\bcancelled\b/.test(nativeCode)) return refused('cancelled');
      return refused('secret_view_signature_invalid');
    }
    const afterFaceID = stop(challengeDeadline);
    if (afterFaceID) return afterFaceID;
    if (typeof signature !== 'string' || !signature) return refused('secret_view_signature_invalid');

    if (!await waitForForeground(signal, challengeDeadline)) return stop(challengeDeadline) ?? ABORTED;
    const beforeRedeem = stop(challengeDeadline);
    if (beforeRedeem) return beforeRedeem;
    if (AppState.currentState !== 'active') return ABORTED;
    const redeemed = await sendSecretViewCommand({
      type: 'secret.reveal', question_id, challenge_id: challenge.challenge_id, signature,
    }, connection, signal, challengeDeadline);
    // The daemon checks the challenge deadline before committing Shown.
    // In transit the card can close. Keep the same tap, socket and receipt timer.
    if (signal.aborted) return ABORTED;
    if (!isSecretViewConnectionCurrent(connection)) return refused('reconnect');
    if (AppState.currentState !== 'active') return ABORTED;
    if (!redeemed) return refused('reconnect');
    if (redeemed.frame.type === 'secret.reveal.error' && redeemed.frame.ok === false) {
      return replyRefusal(redeemed.frame, 'secret_view_failed');
    }
    if (redeemed.frame.type !== 'secret.reveal.ok' || redeemed.frame.ok !== true) return refused('secret_view_failed');

    const expiresAt = redeemed.receivedAt + SHOW_MS;
    if (!(displayNow() < expiresAt)) return refused('secret_view_expired');
    const guardId = signer.armSecretViewGuard();
    if (!guardId) return ABORTED;
    presentation = { id: guardId, signer };
    // Native expiry also runs if JS is stalled. Drop only this lease on resume.
    setTimeout(() => { if (presentation?.id === guardId) presentation = undefined; }, 90_000);
    let shown = false;
    try {
      const value = decodePaddedSecretView(redeemed.frame.padded_value);
      if (value === null) return refused('secret_view_failed');
      const interrupted = stop(expiresAt, displayNow());
      if (interrupted) return interrupted;
      if (!isSecretViewGuardVisible(guardId)) return ABORTED;
      shown = true;
      return { kind: 'shown', value, expiresAt, guardId };
    } finally {
      if (!shown) releaseSecretViewGuard(guardId);
    }
  } catch {
    return stop(requestDeadline) ?? refused('secret_view_failed');
  } finally {
    revealInProgress = false;
  }
}
