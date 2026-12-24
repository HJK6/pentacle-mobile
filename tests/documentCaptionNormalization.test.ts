import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { serverUserEchoMatchesAttachmentWrapper, type ChatAttachment } from 'pentacle-chat-core';

// Finding 16: the daemon's document sentence can carry the operator's caption in
// the other Unicode normal form (iOS text input often gives NFD). Web compares
// captions in NFC (16e8014b pentacleStreamReducer.ts:1172-1173); the phone's copy
// of the chat core must match the echo either way, so the optimistic row and the
// daemon's copy stay one row. Made-up caption, fixture sentence.
type SentenceCase = { name: string; documents: boolean; paths: string[]; caption: string; wire: string };
const fixture = JSON.parse(readFileSync(join(__dirname, '../pentacle-chat-core/tests/fixtures/operator_documents_v1.json'), 'utf8')) as {
  sentences: SentenceCase[];
};
const sentence = fixture.sentences.find((entry) => entry.name === 'document_one.caption')!;
const KEY = 'b'.repeat(64);
const ATTACHMENTS: ChatAttachment[] = [{ key: KEY, mime: 'application/pdf', filename: 'Fixture plan.pdf', size: 1 } as ChatAttachment];

const DECOMPOSED = 'Revue du café plan';
const COMPOSED = DECOMPOSED.normalize('NFC');

describe('document echo caption comparison', () => {
  it('the fixture sentence carries the caption it was built from', () => {
    expect(sentence.wire.endsWith(`: ${sentence.caption}`)).toBe(true);
    expect(serverUserEchoMatchesAttachmentWrapper(ATTACHMENTS, sentence.caption, sentence.wire)).toBe(true);
  });

  it.each([
    ['NFD caption, NFC echo', DECOMPOSED, COMPOSED],
    ['NFC caption, NFD echo', COMPOSED, DECOMPOSED],
  ])('%s matches', (_label, caption, echoed) => {
    expect(caption).not.toBe(echoed);
    const wire = sentence.wire.replace(sentence.caption, echoed);
    expect(serverUserEchoMatchesAttachmentWrapper(ATTACHMENTS, caption, wire)).toBe(true);
  });

  it('a different caption still does not match', () => {
    const wire = sentence.wire.replace(sentence.caption, COMPOSED);
    expect(serverUserEchoMatchesAttachmentWrapper(ATTACHMENTS, 'Revue du the plan', wire)).toBe(false);
  });
});
