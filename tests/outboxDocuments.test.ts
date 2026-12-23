// The durable outbox entry of a message that carries a document (wave 2 of
// spec_pentacle_mobile__chat_file_attachments_2026_12). Synthetic disk, made-up files.
import { OutboxStore, OUTBOX_MAX_BYTES, OUTBOX_MAX_ENTRY_BYTES, type OutboxPhoto } from '../src/services/outboxStore';
import { documentEntryProblem } from '../src/services/documentAttachments';
import type { ProcessedAsset } from '../src/services/imageCapture';
import { disk } from './helpers/threadDisk';

const scope = { serverIdentity: 'wss://synthetic.invalid/ws', credentialId: 'operator-a' };
const MiB = 1024 * 1024;
const input: Omit<OutboxPhoto, 'scopeHash'> = {
  kind: 'photo', id: 'photo-1', createdAt: 1000, streamId: 'hostb:other', originGeneration: 'generation-1',
  frame: { type: 'send', request_id: 'photo-1', optimistic_id: 'opt-1', text: 'Please read' },
  operationId: 'op-1', committed: false, uploaded: [], attachments: [],
};
const pdf: ProcessedAsset = { uri: 'file:///cache/composer-documents/a/plan.pdf', fileName: 'Fixture plan.pdf', mimeType: 'application/pdf', width: null, height: null, bytes: 13, document: true };
const photo: ProcessedAsset = { uri: 'file:///cache/ImageManipulator/p.jpg', fileName: 'p.jpg', mimeType: 'image/jpeg', width: 2, height: 2, bytes: 5 };
const csv: ProcessedAsset = { uri: 'file:///cache/composer-documents/b/parts.csv', fileName: 'parts list.csv', mimeType: 'text/csv', width: null, height: null, bytes: 9, document: true };

function filesFor(f: ReturnType<typeof disk>) {
  f.files.set(pdf.uri, '%PDF-plan.');
  f.files.set(photo.uri, 'jpeg!');
  f.files.set(csv.uri, 'a,b\n1,2\n.');
}

test('the entry keeps each file\'s name, size and place in the message and survives a kill', async () => {
  const f = disk(), s = new OutboxStore(f.io);
  await s.setScope(scope);
  filesFor(f);
  const saved = await s.putPhoto(input, [pdf, photo, csv]);
  expect(saved.documents).toBe(true);
  expect(saved.attachments.map((a) => [a.filename, a.mime, a.bytes])).toEqual([
    ['Fixture plan.pdf', 'application/pdf', '%PDF-plan.'.length],
    [undefined, 'image/jpeg', 'jpeg!'.length],
    ['parts list.csv', 'text/csv', 'a,b\n1,2\n.'.length],
  ]);
  expect(saved.attachments.map((a) => a.staged_path.split('/').pop())).toEqual(['file-0.asset', 'image-1.asset', 'file-2.asset']);
  // Original bytes, copied into the outbox's own folder.
  expect(f.files.get(saved.attachments[0].staged_path)).toBe('%PDF-plan.');
  const fresh = new OutboxStore(f.io);
  await fresh.setScope(scope);
  expect(fresh.get('photo-1')).toEqual(saved);
});

test('an image-only entry is staged exactly as before', async () => {
  const f = disk(), s = new OutboxStore(f.io);
  await s.setScope(scope);
  filesFor(f);
  const saved = await s.putPhoto(input, [photo]);
  expect(saved.documents).toBeUndefined();
  expect(saved.attachments).toEqual([{ staged_path: expect.stringMatching(/image-0\.asset$/), sha256: 'a'.repeat(64), bytes: 5, mime: 'image/jpeg', width: 2, height: 2 }]);
});

test('a document is not held to the 4 MiB photo limit, but a photo still is', async () => {
  const f = disk(), s = new OutboxStore(f.io);
  await s.setScope(scope);
  filesFor(f);
  const stat = f.io.stat;
  f.io.stat = async (p) => p === pdf.uri ? { exists: true, size: 6 * MiB } : p === photo.uri ? { exists: true, size: 4 * MiB + 1 } : stat(p);
  await expect(s.putPhoto({ ...input, id: 'photo-2' }, [photo])).rejects.toMatchObject({ code: 'storage_full' });
  f.io.stat = async (p) => p === pdf.uri ? { exists: true, size: 6 * MiB } : stat(p);
  const inspect = f.io.inspect;
  f.io.inspect = async (p) => p.endsWith('file-0.asset') ? { bytes: 6 * MiB, sha256: 'b'.repeat(64) } : inspect(p);
  await expect(s.putPhoto({ ...input, id: 'photo-3' }, [pdf])).resolves.toMatchObject({ documents: true });
});

test('the 20 MiB entry cap, the 64 MiB total and an empty file keep the storage refusal', async () => {
  const f = disk(), s = new OutboxStore(f.io);
  await s.setScope(scope);
  filesFor(f);
  const stat = f.io.stat;
  f.io.stat = async (p) => p === pdf.uri ? { exists: true, size: OUTBOX_MAX_ENTRY_BYTES - 4 } : stat(p);
  await expect(s.putPhoto({ ...input, id: 'photo-4' }, [pdf, photo])).rejects.toMatchObject({ code: 'storage_full' });
  f.io.stat = async (p) => p === pdf.uri ? { exists: true, size: 0 } : stat(p);
  await expect(s.putPhoto({ ...input, id: 'photo-5' }, [pdf])).rejects.toMatchObject({ code: 'storage_full' });
  expect(s.snapshot().entries).toEqual([]);
  expect(f.files.get(pdf.uri)).toBe('%PDF-plan.');
});

function sized(f: ReturnType<typeof disk>, name: string, size: number, document = true): ProcessedAsset {
  const uri = `file:///cache/${document ? 'composer-documents' : 'ImageManipulator'}/fill/${name}`;
  f.files.set(uri, 'x'.repeat(size));
  return document ? { ...pdf, uri, fileName: name, bytes: size } : { ...photo, uri, fileName: name, bytes: size };
}

test('a filled 64 MiB outbox takes a document message up to its last byte and refuses one byte more', async () => {
  const f = disk(), s = new OutboxStore(f.io);
  await s.setScope(scope);
  for (const i of [0, 1, 2]) {
    await s.putPhoto({ ...input, id: `photo-fill-${i}` }, [sized(f, `fill-${i}.pdf`, OUTBOX_MAX_ENTRY_BYTES)]);
  }
  const rest = OUTBOX_MAX_BYTES - 3 * OUTBOX_MAX_ENTRY_BYTES;
  await expect(s.putPhoto({ ...input, id: 'photo-over' }, [sized(f, 'over.pdf', rest - 2), sized(f, 'over.jpg', 3, false)]))
    .rejects.toMatchObject({ code: 'storage_full' });
  await expect(s.putPhoto({ ...input, id: 'photo-last' }, [sized(f, 'last.pdf', rest - 3), sized(f, 'last.jpg', 3, false)]))
    .resolves.toMatchObject({ documents: true });
  expect(s.snapshot().entries.map((entry) => entry.id).sort()).toEqual(['photo-fill-0', 'photo-fill-1', 'photo-fill-2', 'photo-last']);
});

test('five mixed files make one entry; a sixth is refused and nothing is kept', async () => {
  const f = disk(), s = new OutboxStore(f.io);
  await s.setScope(scope);
  const five = [sized(f, 'a.pdf', 7), sized(f, 'b.jpg', 5, false), sized(f, 'c.csv', 9), sized(f, 'd.jpg', 6, false), sized(f, 'e.stl', 8)];
  await expect(s.putPhoto({ ...input, id: 'photo-six' }, [...five, sized(f, 'f.txt', 4)])).rejects.toMatchObject({ code: 'storage_full' });
  expect(s.snapshot().entries).toEqual([]);
  expect([...f.files.keys()].filter((key) => key.startsWith(f.io.root) && key.endsWith('.asset'))).toEqual([]);
  const saved = await s.putPhoto({ ...input, id: 'photo-five' }, five);
  expect(saved.attachments.map((a) => a.staged_path.split('/').pop()))
    .toEqual(['file-0.asset', 'image-1.asset', 'file-2.asset', 'image-3.asset', 'file-4.asset']);
});

test('a damaged documents field keeps the words and files and restores as failed', async () => {
  for (const damage of [{ documents: 'yes' }, { documents: undefined }]) {
    const f = disk(), s = new OutboxStore(f.io);
    await s.setScope(scope);
    filesFor(f);
    const saved = await s.putPhoto(input, [pdf, photo]);
    const manifest = [...f.files.keys()].find((k) => k.endsWith('/photo-1/manifest.json'))!;
    f.files.set(manifest, JSON.stringify({ ...JSON.parse(f.files.get(manifest)!), ...damage }));
    const fresh = new OutboxStore(f.io);
    await fresh.setScope(scope);
    const restored = fresh.get('photo-1') as OutboxPhoto;
    expect(restored).toMatchObject({ kind: 'photo', error: 'attachment_invalid', frame: { text: 'Please read' } });
    expect(restored.attachments).toHaveLength(2);
    expect(f.files.get(saved.attachments[0].staged_path)).toBe('%PDF-plan.');
  }
});

test('a damaged document entry restores as a failed row that can be discarded, never hidden and never sendable', async () => {
  const first = (m: any, change: Record<string, unknown>) => ({ ...m, attachments: [{ ...m.attachments[0], ...change }, ...m.attachments.slice(1)] });
  const cases: Array<[string, (m: any) => any]> = [
    ['no attachments field', ({ attachments: _a, ...m }) => m],
    ['a null item', (m) => ({ ...m, attachments: [null, ...m.attachments.slice(1)] })],
    ['no saved path', (m) => first(m, { staged_path: undefined })],
    ['a path outside the entry', (m) => first(m, { staged_path: 'file:///cache/elsewhere/file-0.asset' })],
    ['no hash', (m) => first(m, { sha256: undefined })],
    ['a size that is not a number', (m) => first(m, { bytes: 'big' })],
    ['an empty list', (m) => ({ ...m, attachments: [] })],
  ];
  for (const [label, damage] of cases) {
    const f = disk(), s = new OutboxStore(f.io);
    await s.setScope(scope);
    filesFor(f);
    const saved = await s.putPhoto(input, [pdf, photo]);
    const manifest = [...f.files.keys()].find((k) => k.endsWith('/photo-1/manifest.json'))!;
    f.files.set(manifest, JSON.stringify(damage(JSON.parse(f.files.get(manifest)!))));
    const fresh = new OutboxStore(f.io);
    await fresh.setScope(scope);
    const restored = fresh.get('photo-1') as OutboxPhoto;
    expect([label, restored]).toEqual([label, expect.objectContaining({
      kind: 'photo', documents: true, error: 'attachment_invalid', frame: expect.objectContaining({ text: 'Please read' }) })]);
    // Every field the row reads is safe to read, and the damage stays judged after Retry clears the error.
    for (const a of restored.attachments) {
      expect([label, typeof a.sha256, typeof a.mime, typeof a.staged_path, Number.isSafeInteger(a.bytes)]).toEqual([label, 'string', 'string', 'string', true]);
    }
    expect([label, documentEntryProblem({ ...restored, error: undefined })]).not.toEqual([label, undefined]);
    expect(f.files.get(saved.attachments[0].staged_path)).toBe('%PDF-plan.');
    await fresh.remove('photo-1');
    expect(fresh.get('photo-1')).toBeUndefined();
    for (const a of saved.attachments) expect(f.files.has(a.staged_path)).toBe(false);
  }
});

// Review finding 12: a file system failure never shows its path; a message with a document gets the fixed sentence.
test('a copy, stat or hash failure that names a path becomes the storage sentence for a message with a document', async () => {
  for (const step of ['copy', 'stat', 'inspect'] as const) {
    const f = disk(), s = new OutboxStore(f.io);
    await s.setScope(scope);
    filesFor(f);
    const real = f.io[step] as (...args: unknown[]) => Promise<unknown>;
    (f.io as Record<string, unknown>)[step] = async (...args: unknown[]) => {
      if (String(args[0]).includes('plan') || String(args[0]).endsWith('file-0.asset'))
        throw new Error(`${step} failed at file:///var/mobile/Containers/Data/Application/APP-0001/Library/Caches/composer-documents/a/plan.pdf`);
      return real(...args);
    };
    const refused = s.putPhoto({ ...input, id: `photo-${step}` }, [pdf]);
    await expect(refused).rejects.toMatchObject({ name: 'VoiceStorageError', message: 'Could not save the message. Free storage and retry.' });
    const error = (await refused.catch((e: Error) => e)) as Error;
    expect([step, JSON.stringify({ message: error.message, code: (error as { code?: string }).code })]).not.toEqual([step, expect.stringContaining('file:')]);
    expect(s.snapshot().entries).toEqual([]);
  }
});

test('discard removes the entry and its saved copies', async () => {
  const f = disk(), s = new OutboxStore(f.io);
  await s.setScope(scope);
  filesFor(f);
  const saved = await s.putPhoto(input, [pdf, csv]);
  await s.remove(saved.id);
  for (const a of saved.attachments) expect(f.files.has(a.staged_path)).toBe(false);
  const fresh = new OutboxStore(f.io);
  await fresh.setScope(scope);
  expect(fresh.get('photo-1')).toBeUndefined();
});
