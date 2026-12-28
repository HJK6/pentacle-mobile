import { AppState, type AppStateStatus } from 'react-native';
import { isSecretViewName } from '../src/services/secretView/name';
import names from '../pentacle-chat-core/tests/fixtures/secret_view_names_v1.json';
import { fromByteArray } from 'base64-js';
import { nativeSecretRevealSigner } from '../modules/pentacle-consent';
import { isSecretViewConnectionCurrent, secretViewConnection, sendSecretViewCommand } from '../src/services/pentacleStream';
import { readSecretRevealKey } from '../src/services/secretView/approvalKey';
import {
  checkSecretRevealChallenge, frameSecretReveal, type SecretRevealFields, type SecretViewCard,
} from '../src/services/secretView/challenge';
import { revealSecretView, releaseSecretViewGuard as releaseGuard } from '../src/services/secretView/reveal';
import { decodePaddedSecretView } from '../src/services/secretView/value';

jest.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: jest.fn() },
}));
jest.mock('../modules/pentacle-consent', () => ({ nativeSecretRevealSigner: jest.fn() }));
jest.mock('../src/services/pentacleStream', () => ({
  isSecretViewConnectionCurrent: jest.fn(),
  secretViewConnection: jest.fn(),
  sendSecretViewCommand: jest.fn(),
}));
jest.mock('../src/services/secretView/approvalKey', () => ({ readSecretRevealKey: jest.fn() }));

const NOW = 1_800_000_000;
const CARD: SecretViewCard = {
  request_id: 'card-1', store: 'ssm', name: '/example/path-one',
  asker_stream_id: 'example:agent-1', asker_generation: 'seat-1', expires_at: NOW + 600,
};
const CONNECTION = { scope: 'example-scope', host_id: 'example-host', credential_id: 'phone-1', generation: 1 };
const KEY = { keyTag: 'pentacle-consent-test-tag', fingerprint: 'b'.repeat(64) };
const PHONE = { credential_id: CONNECTION.credential_id, key_fingerprint: KEY.fingerprint };
const FIELDS: SecretRevealFields = {
  ...CARD, ...PHONE, challenge_id: 'challenge-1', expires_at: NOW + 120,
  nonce: fromByteArray(new Uint8Array(32)),
};
const CHALLENGE = { ...FIELDS, challenge_bytes: frameSecretReveal(FIELDS) };
const opened = (challenge: unknown = CHALLENGE) => ({
  frame: { type: 'secret.reveal_open.ok', ok: true, challenge }, receivedAt: Date.now(),
});
const signSecretReveal = jest.fn<Promise<string>, [string, string, string, number]>();
const armSecretViewGuard = jest.fn(() => 'guard-1');
const releaseSecretViewGuard = jest.fn();
const send = jest.mocked(sendSecretViewCommand);

beforeEach(() => {
  jest.useFakeTimers();
  Object.assign(AppState, { currentState: 'active' });
  jest.setSystemTime(NOW * 1000);
  signSecretReveal.mockReset();
  send.mockReset();
  jest.mocked(nativeSecretRevealSigner).mockReturnValue({
    publicKey: jest.fn(), signSecretReveal, armSecretViewGuard, releaseSecretViewGuard,
    isSecretViewGuardVisible: jest.fn(() => true),
  });
  jest.mocked(secretViewConnection).mockReturnValue(CONNECTION);
  jest.mocked(isSecretViewConnectionCurrent).mockReturnValue(true);
  jest.mocked(readSecretRevealKey).mockResolvedValue(KEY);
});

test('frames every field in order with four-byte big-endian lengths', () => {
  const fields = [
    'pentacle-secret-reveal-v2', 'challenge-1', 'card-1', 'ssm', '/example/path-one', 'phone-1', 'b'.repeat(64),
    'example:agent-1', 'seat-1', FIELDS.nonce, String(NOW + 120),
  ];
  const expected = fields.flatMap((text) => {
    const bytes = Buffer.from(text, 'utf8');
    const size = Buffer.alloc(4);
    size.writeUInt32BE(bytes.length);
    return [size, bytes];
  });
  expect(frameSecretReveal(FIELDS)).toBe(Buffer.concat(expected).toString('base64'));
  expect(checkSecretRevealChallenge(CHALLENGE, CARD, PHONE, NOW)).toEqual(CHALLENGE);
});

test.each(Object.keys(FIELDS) as (keyof SecretRevealFields)[])('rejects a modified signed field %s', (field) => {
  const changes: Record<keyof SecretRevealFields, unknown> = {
    request_id: 'card-other', store: 'other', name: '/example/path-other', asker_stream_id: 'example:agent-2',
    asker_generation: 'seat-2', challenge_id: 'challenge-2', credential_id: 'phone-2', key_fingerprint: 'c'.repeat(64),
    expires_at: NOW + 119, nonce: fromByteArray(new Uint8Array(32).fill(1)),
  };
  expect(checkSecretRevealChallenge({ ...CHALLENGE, [field]: changes[field] }, CARD, PHONE, NOW)).toBeNull();
});

test('rejects correctly framed bytes for another source before Face ID', async () => {
  const other = { ...FIELDS, name: '/example/other' };
  send.mockResolvedValueOnce(opened({ ...other, challenge_bytes: frameSecretReveal(other) }));
  const result = await revealSecretView(CARD, new AbortController().signal);
  expect(result).toEqual({ kind: 'refused', code: 'secret_view_challenge_invalid' });
  expect(signSecretReveal).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(1);
});

test.each([-2, 2])('accepts a fresh daemon challenge with phone offset %i seconds', (offset) => {
  jest.setSystemTime((NOW + offset) * 1000);
  expect(checkSecretRevealChallenge(CHALLENGE, CARD, PHONE)).toEqual(CHALLENGE);
});

test('rejects a stale, overlong or noncanonical challenge before Face ID', async () => {
  const variants = [
    { ...FIELDS, expires_at: NOW }, { ...FIELDS, expires_at: NOW + 181 },
    { ...FIELDS, nonce: FIELDS.nonce.slice(0, -2) + 'B=' },
  ];
  for (const fields of variants) {
    send.mockResolvedValueOnce(opened({ ...fields, challenge_bytes: frameSecretReveal(fields) }));
    await expect(revealSecretView(CARD, new AbortController().signal))
      .resolves.toEqual({ kind: 'refused', code: 'secret_view_challenge_invalid' });
  }
  expect(signSecretReveal).not.toHaveBeenCalled();
});

test('rejects a canonical challenge whose deadline exceeds the displayed card deadline', () => {
  expect(checkSecretRevealChallenge(CHALLENGE, { ...CARD, expires_at: NOW + 119 }, PHONE, NOW)).toBeNull();
});

test.each(['abort', 'disconnect', 'expiry'] as const)('discards a Face ID completion after %s', async (interrupt) => {
  const controller = new AbortController();
  let promptStarted!: () => void;
  const prompted = new Promise<void>((resolve) => { promptStarted = resolve; });
  let finishSigning!: () => void;
  signSecretReveal.mockImplementationOnce(() => new Promise<string>((resolve) => {
    finishSigning = () => resolve('mock-native-proof');
    promptStarted();
  }));
  send.mockResolvedValueOnce(opened());

  const pending = revealSecretView(CARD, controller.signal);
  await prompted;
  if (interrupt === 'abort') controller.abort();
  if (interrupt === 'disconnect') jest.mocked(isSecretViewConnectionCurrent).mockReturnValue(false);
  if (interrupt === 'expiry') jest.setSystemTime(FIELDS.expires_at * 1000);
  finishSigning();

  const result = await pending;
  expect(result).toEqual(interrupt === 'abort'
    ? { kind: 'aborted' }
    : { kind: 'refused', code: interrupt === 'disconnect' ? 'reconnect' : 'secret_view_expired' });
  expect(signSecretReveal).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
});

test('Face ID cancellation stays local', async () => {
  send.mockResolvedValueOnce(opened());
  signSecretReveal.mockRejectedValueOnce(new Error('cancelled'));
  await expect(revealSecretView(CARD, new AbortController().signal))
    .resolves.toEqual({ kind: 'refused', code: 'cancelled' });
  expect(send).toHaveBeenCalledTimes(1);
  expect(armSecretViewGuard).not.toHaveBeenCalled();
});

test('returns a fixed failure code for an unrecognized refusal', async () => {
  send.mockResolvedValueOnce({
    frame: { type: 'secret.reveal_open.error', ok: false, error_code: 'unexpected-error' },
    receivedAt: Date.now(),
  });
  await expect(revealSecretView(CARD, new AbortController().signal))
    .resolves.toEqual({ kind: 'refused', code: 'secret_view_challenge_invalid' });
  expect(signSecretReveal).not.toHaveBeenCalled();
});

test('sends one signature and returns a fixed refusal for a malformed release', async () => {
  const signal = new AbortController().signal;
  send.mockResolvedValueOnce(opened())
    .mockResolvedValueOnce({ frame: { type: 'secret.reveal.ok', ok: true }, receivedAt: Date.now() });
  signSecretReveal.mockResolvedValueOnce('mock-native-proof');
  await expect(revealSecretView(CARD, signal)).resolves.toEqual({ kind: 'refused', code: 'secret_view_failed' });
  expect(signSecretReveal).toHaveBeenCalledTimes(1);
  expect(signSecretReveal).toHaveBeenCalledWith(KEY.keyTag, KEY.fingerprint, CHALLENGE.challenge_bytes, FIELDS.expires_at);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenNthCalledWith(2, {
    type: 'secret.reveal', question_id: CARD.request_id, challenge_id: FIELDS.challenge_id, signature: 'mock-native-proof',
  }, CONNECTION, signal, FIELDS.expires_at * 1000);
  expect(armSecretViewGuard).toHaveBeenCalledTimes(1);
  expect(releaseSecretViewGuard).toHaveBeenCalledWith('guard-1');
});

test('refuses empty padding and noncanonical base64 without any value fixture', () => {
  const emptyPadding = fromByteArray(new Uint8Array(4096));
  expect(decodePaddedSecretView(emptyPadding)).toBeNull();
  expect(decodePaddedSecretView(emptyPadding.slice(0, -3) + 'B==')).toBeNull();
  expect(decodePaddedSecretView(null)).toBeNull();
});

test('matches the service parameter name fixture', () => {
  for (const name of names.accepted) expect(isSecretViewName(name)).toBe(true);
  for (const name of names.refused) expect(isSecretViewName(name)).toBe(false);
});

test.each(['active', 'background', 'abort', 'expiry'] as const)(
  'Face ID completion while inactive waits for foreground or ends on %s', async (event) => {
    const controller = new AbortController();
    let subscribed!: () => void;
    const waiting = new Promise<void>((resolve) => { subscribed = resolve; });
    let receive!: (state: AppStateStatus) => void;
    const remove = jest.fn();
    (AppState.addEventListener as jest.Mock).mockImplementationOnce((_: string, callback: typeof receive) => {
      receive = callback;
      subscribed();
      return { remove };
    });
    send.mockResolvedValueOnce(opened()).mockResolvedValueOnce(null);
    signSecretReveal.mockImplementationOnce(async () => {
      Object.assign(AppState, { currentState: 'inactive' });
      return 'mock-native-proof';
    });
    const pending = revealSecretView(CARD, controller.signal);
    await waiting;
    expect(send).toHaveBeenCalledTimes(1);
    if (event === 'abort') controller.abort();
    else if (event === 'expiry') jest.advanceTimersByTime(120_000);
    else {
      Object.assign(AppState, { currentState: event });
      receive(event);
    }
    const result = await pending;
    expect(result.kind).not.toBe('shown');
    expect(send).toHaveBeenCalledTimes(event === 'active' ? 2 : 1);
    expect(remove).toHaveBeenCalledTimes(1);
  },
);

test('the simulator without enrollment reaches authenticated open but never signs', async () => {
  send.mockResolvedValueOnce({
    frame: { type: 'secret.reveal_open.error', ok: false, error_code: 'secret_view_no_key' },
    receivedAt: Date.now(),
  });
  jest.mocked(nativeSecretRevealSigner).mockReturnValue(null);
  await expect(revealSecretView(CARD, new AbortController().signal))
    .resolves.toEqual({ kind: 'refused', code: 'secret_view_no_key' });
  expect(send).toHaveBeenCalledTimes(1);
  expect(signSecretReveal).not.toHaveBeenCalled();
});


test('an accepted response in transit past the signing deadline uses the receipt clock', async () => {
  const bytes = Uint8Array.from({ length: 4096 }, () => 65 + Math.floor(Math.random() * 26));
  let receivedAt = NaN;
  signSecretReveal.mockResolvedValueOnce('mock-native-proof');
  send.mockResolvedValueOnce(opened()).mockImplementationOnce(async () => {
    jest.setSystemTime((FIELDS.expires_at + 1) * 1000);
    receivedAt = globalThis.performance.now();
    return { frame: { type: 'secret.reveal.ok', ok: true, padded_value: fromByteArray(bytes) }, receivedAt };
  });
  const result = await revealSecretView(CARD, new AbortController().signal);
  try {
    expect(result.kind).toBe('shown');
    if (result.kind === 'shown') {
      expect(result.expiresAt).toBe(receivedAt + 60_000);
      expect(result.value.length).toBe(4096);
    }
  } finally {
    if (result.kind === 'shown') releaseGuard(result.guardId);
  }
});

test('invalid UTF-8 and data after the padding boundary are refused', () => {
  for (const prefix of [[0xc0, 0xaf], [0xed, 0xa0, 0x80], [0x61, 0, 0x62]]) {
    const bytes = new Uint8Array(4096);
    bytes.set(prefix);
    expect(decodePaddedSecretView(fromByteArray(bytes)) === null).toBe(true);
  }
});

test.each(['back', 'forward'] as const)(
  'a wall clock step %s after receipt cannot move the 60 second display bound', async (step) => {
    const bytes = Uint8Array.from({ length: 4096 }, () => 65 + Math.floor(Math.random() * 26));
    const hour = step === 'back' ? -3_600_000 : 3_600_000;
    const armed = armSecretViewGuard.mock.calls.length;
    for (const elapsed of [59_999, 60_000]) {
      let receivedAt = NaN;
      signSecretReveal.mockResolvedValueOnce('mock-native-proof');
      send.mockResolvedValueOnce(opened()).mockImplementationOnce(async () => {
        receivedAt = globalThis.performance.now();
        jest.setSystemTime(Date.now() + hour);
        jest.advanceTimersByTime(elapsed);
        return { frame: { type: 'secret.reveal.ok', ok: true, padded_value: fromByteArray(bytes) }, receivedAt };
      });
      const result = await revealSecretView(CARD, new AbortController().signal);
      try {
        expect(result.kind === 'shown').toBe(elapsed < 60_000);
        if (result.kind === 'shown') expect(result.expiresAt).toBe(receivedAt + 60_000);
        else expect(result).toEqual({ kind: 'refused', code: 'secret_view_expired' });
      } finally {
        if (result.kind === 'shown') releaseGuard(result.guardId);
      }
      jest.setSystemTime(NOW * 1000);
    }
    expect(armSecretViewGuard.mock.calls.length - armed).toBe(1);
  },
);
