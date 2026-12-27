import { toByteArray } from 'base64-js';

const PADDED_BYTES = 4096;
const PADDED_BASE64_LENGTH = Math.ceil(PADDED_BYTES / 3) * 4;

// Accept only Unicode scalar values in their shortest UTF-8 encoding.
function decodeUtf8(bytes: Uint8Array): string | null {
  let decoded = '';
  for (let i = 0; i < bytes.length;) {
    const lead = bytes[i];
    const [extra, first] = lead < 0x80 ? [0, lead] : lead >= 0xc2 && lead <= 0xdf ? [1, lead & 0x1f]
      : lead >= 0xe0 && lead <= 0xef ? [2, lead & 0x0f] : lead >= 0xf0 && lead <= 0xf4 ? [3, lead & 7] : [-1, 0];
    if (extra < 0 || i + extra >= bytes.length) return null;
    let point = first;
    for (let k = 1; k <= extra; k += 1) {
      const next = bytes[i + k];
      if ((next & 0xc0) !== 0x80) return null;
      point = (point << 6) | (next & 0x3f);
    }
    if ((extra === 2 && (point < 0x800 || (point >= 0xd800 && point <= 0xdfff))) ||
        (extra === 3 && (point < 0x10000 || point > 0x10ffff))) return null;
    decoded += String.fromCodePoint(point);
    i += extra + 1;
  }
  return decoded;
}

export function decodePaddedSecretView(padded: unknown): string | null {
  // 4096 bytes leaves one byte in the final base64 quartet. Its last digit has four zero bits.
  if (typeof padded !== 'string' || padded.length !== PADDED_BASE64_LENGTH ||
      !/^[A-Za-z0-9+/]*[AQgw]==$/.test(padded)) return null;
  const bytes = toByteArray(padded);
  try {
    const cut = bytes.indexOf(0);
    if (cut === 0 || (cut !== -1 && bytes.subarray(cut).some((byte) => byte !== 0))) return null;
    return decodeUtf8(cut === -1 ? bytes : bytes.subarray(0, cut));
  } finally {
    bytes.fill(0);
  }
}
