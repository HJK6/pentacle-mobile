import { fromByteArray, toByteArray } from 'base64-js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { SecretRevealSigner } from '../../../modules/pentacle-consent';
import type { ConsentConnection } from '../pentacleStream';
import { localApprovalKeys } from '../privilegedConsent';

const P256_SPKI_BYTES = 91;

export async function readSecretRevealKey(
  connection: ConsentConnection, signer: SecretRevealSigner,
): Promise<{ keyTag: string; fingerprint: string } | null> {
  try {
    const keys = await localApprovalKeys();
    const key = keys.filter((key) => key.state === 'active' && key.scope === connection.scope).at(-1);
    if (!key) return null;
    const encoded = await signer.publicKey(key.keyTag);
    const spki = toByteArray(encoded);
    if (spki.length !== P256_SPKI_BYTES || fromByteArray(spki) !== encoded) return null;
    return { keyTag: key.keyTag, fingerprint: bytesToHex(sha256(spki)) };
  } catch {
    return null;
  }
}
