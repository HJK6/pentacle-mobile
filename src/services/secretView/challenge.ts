import { isSecretViewName } from './name';
import { fromByteArray, toByteArray } from 'base64-js';
import { utf8ToBytes } from '@noble/hashes/utils.js';

export const SECRET_REVEAL_DOMAIN = 'pentacle-secret-reveal-v2';
const CHALLENGE_LIFETIME_SECONDS = 120;
// Only the upper sanity bound tolerates clock skew. Neither signed deadline moves.
const MAX_CLOCK_SKEW_SECONDS = 60;

export type SecretViewCard = {
  request_id: string;
  store: 'ssm';
  name: string;
  asker_stream_id: string;
  asker_generation: string;
  expires_at: number;
};

type ChallengeIdentity = { credential_id: string; key_fingerprint: string };

export type SecretRevealFields = Omit<SecretViewCard, 'expires_at'> & ChallengeIdentity & {
  challenge_id: string;
  nonce: string;
  expires_at: number;
};

export type SecretRevealChallenge = SecretRevealFields & { challenge_bytes: string };

const FIELDS = [
  'challenge_id', 'request_id', 'store', 'name', 'credential_id', 'key_fingerprint',
  'asker_stream_id', 'asker_generation', 'nonce', 'expires_at',
] as const satisfies readonly (keyof SecretRevealFields)[];

export function frameSecretReveal(fields: SecretRevealFields): string {
  const parts = [SECRET_REVEAL_DOMAIN, ...FIELDS.map((field) => String(fields[field]))].map(utf8ToBytes);
  const buffer = new Uint8Array(parts.reduce((size, part) => size + 4 + part.length, 0));
  const lengths = new DataView(buffer.buffer);
  let offset = 0;
  for (const part of parts) {
    lengths.setUint32(offset, part.length, false);
    buffer.set(part, offset + 4);
    offset += 4 + part.length;
  }
  return fromByteArray(buffer);
}

const present = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

export function isSecretViewCard(card: SecretViewCard): boolean {
  return card.store === 'ssm' && isSecretViewName(card.name) && present(card.request_id) &&
    present(card.asker_stream_id) && present(card.asker_generation) && Number.isSafeInteger(card.expires_at);
}

function isCanonicalNonce(nonce: unknown): nonce is string {
  return typeof nonce === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(nonce) &&
    fromByteArray(toByteArray(nonce)) === nonce;
}

export function checkSecretRevealChallenge(
  value: unknown, card: SecretViewCard, phone: ChallengeIdentity, now = Math.floor(Date.now() / 1000),
): SecretRevealChallenge | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const c = value as Record<string, unknown>;
  if (Object.keys(c).length !== FIELDS.length + 1 ||
      !FIELDS.every((field) => Object.hasOwn(c, field)) || !Object.hasOwn(c, 'challenge_bytes')) return null;
  if (c.request_id !== card.request_id || c.store !== card.store || c.name !== card.name ||
      c.asker_stream_id !== card.asker_stream_id || c.asker_generation !== card.asker_generation ||
      c.credential_id !== phone.credential_id || c.key_fingerprint !== phone.key_fingerprint ||
      !present(c.challenge_id) || !isCanonicalNonce(c.nonce) || !present(c.challenge_bytes) ||
      typeof c.expires_at !== 'number' || !Number.isSafeInteger(c.expires_at) ||
      c.expires_at <= now || c.expires_at > Math.min(card.expires_at, now + CHALLENGE_LIFETIME_SECONDS + MAX_CLOCK_SKEW_SECONDS)) {
    return null;
  }
  const fields: SecretRevealFields = {
    challenge_id: c.challenge_id,
    request_id: card.request_id,
    store: card.store,
    name: card.name,
    credential_id: phone.credential_id,
    key_fingerprint: phone.key_fingerprint,
    asker_stream_id: card.asker_stream_id,
    asker_generation: card.asker_generation,
    nonce: c.nonce,
    expires_at: c.expires_at,
  };
  const framed = frameSecretReveal(fields);
  return framed === c.challenge_bytes ? { ...fields, challenge_bytes: framed } : null;
}
