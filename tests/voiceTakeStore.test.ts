import { OutboxStore } from '../src/services/outboxStore';
import { disk } from './helpers/threadDisk';
import { registeredDraftKey } from '../src/services/threadSendProtocol';
import { Platform } from 'react-native';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import {
  VoiceTakeStore,
  voiceScopeHash,
  VOICE_MAX_AUDIO_BYTES,
  type VoiceTakeIO,
} from '../src/services/voiceTakeStore';

const scope = {
  serverIdentity: 'wss://synthetic.invalid/stream',
  credentialId: 'operator-a',
};
const origin = {
  streamId: 'hosta:chat',
  generation: 'generation-1',
  label: 'Synthetic',
};
let counter = 0;
function fixture(drafts?: OutboxStore) {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const calls: string[] = [];
  const io: VoiceTakeIO = {
    root: 'file:///documents/voice-takes-v1/',
    cacheRoot: 'file:///cache/',
    now: () => 1000,
    uuid: () => `123e4567-e89b-42d3-a456-${String(++counter).padStart(12, '0')}`,
    stat: async (uri) => ({
      exists: files.has(uri) || dirs.has(uri),
      size: files.get(uri)?.length ?? 0,
      directory: dirs.has(uri),
    }),
    list: async (uri) => [
      ...new Set(
        [...files.keys(), ...dirs]
          .filter((k) => k.startsWith(uri) && k !== uri)
          .map((k) => k.slice(uri.length).split('/')[0]),
      ),
    ],
    mkdir: async (uri) => {
      for (let i = 8; i < uri.length; i++) if (uri[i] === '/') dirs.add(uri.slice(0, i + 1));
      dirs.add(uri);
    },
    read: async (uri) => {
      if (!files.has(uri)) throw Error('ENOENT');
      return files.get(uri)!;
    },
    write: async (uri, text) => {
      calls.push('write:' + uri);
      files.set(uri, text);
    },
    move: async (from, to) => {
      calls.push('move:' + from + ':' + to);
      if (!files.has(from)) throw Error('ENOENT');
      files.set(to, files.get(from)!);
      files.delete(from);
    },
    copy: async (from, to) => {
      if (!files.has(from)) throw Error('ENOENT');
      files.set(to, files.get(from)!);
    },
    remove: async (uri) => {
      calls.push('remove:' + uri);
      for (const p of [...files.keys()])
        if (p === uri || p.startsWith(uri.endsWith('/') ? uri : uri + '/')) files.delete(p);
      for (const p of [...dirs]) if (p === uri || p.startsWith(uri)) dirs.delete(p);
    },
    free: async () => 1024 * 1024 * 1024,
    inspect: async (uri) => {
      const text = files.get(uri);
      if (!text) throw Error('bad_audio');
      return {
        bytes: text.length,
        sha256: bytesToHex(sha256(utf8ToBytes(text))),
      };
    },
  };
  const store = new VoiceTakeStore(io, drafts);
  const create = async () => {
    await store.setScope(scope);
    return store.create({ scope, origin });
  };
  const finish = async (id: string) => {
    files.set('file:///cache/take.m4a', 'audio-bytes');
    return store.adoptFinalized(id, {
      uri: 'file:///cache/take.m4a',
      mime: 'audio/mp4',
      capturedAudioMs: 4000,
    });
  };
  return { store, io, files, dirs, calls, create, finish };
}
beforeEach(() => {
  counter = 0;
});
const threadId = 'thr-' + 'a'.repeat(32);
const registration = { threadId, streamId: origin.streamId, generation: origin.generation };
describe('draft ownership at a recording write', () => {
  const addressed = { ...registration, addressed: true } as const;
  const key = registeredDraftKey(addressed);
  async function start() {
    const d = disk(), drafts = new OutboxStore(d.io), f = fixture(drafts);
    await drafts.setScope(scope);
    await f.store.setScope(scope);
    await drafts.setDraft(origin.streamId, 'Unrelated chat');
    await drafts.setDraft(key, 'Prefix');
    const revision = drafts.draftRevision(key)!;
    const capture = () => f.store.create({scope, origin:{...origin, registration:addressed},
      draft:{textPrefix:'Prefix', revision, images:[]}});
    const restart = async () => {
      const box = new OutboxStore(d.io), takes = new VoiceTakeStore(f.io, box);
      await box.setScope(scope);
      await takes.setScope(scope);
      expect(box.snapshot().drafts[origin.streamId]).toBe('Unrelated chat');
      return {box, takes};
    };
    return {d, drafts, f, capture, restart};
  }

  test.each([false, true])('restart between saving the take and clearing the addressed draft, refused clear=%s', async refused => {
    const {d, f, capture} = await start();
    const saved = fixture(), outbox = disk();
    const write = d.io.write;
    d.io.write = async (path, value) => {
      if (!saved.files.size) {
        for (const [file, contents] of f.files) saved.files.set(file, contents);
        for (const dir of f.dirs) saved.dirs.add(dir);
        for (const [file, contents] of d.files) outbox.files.set(file, contents);
        for (const dir of d.dirs) outbox.dirs.add(dir);
      }
      await write(path, value);
    };
    const take = await capture();
    const box = new OutboxStore(outbox.io), takes = new VoiceTakeStore(saved.io, box);
    await box.setScope(scope);
    expect(box.snapshot().drafts[key]).toBe('Prefix');
    const original = box.draftRevision(key);
    const writeDraft = outbox.io.write;
    if (refused) outbox.io.write = async () => { throw Error('storage full'); };
    await takes.setScope(scope);
    if (refused) {
      outbox.io.write = writeDraft;
      outbox.io.uuid = () => 'different-edit';
      expect(box.snapshot().drafts[key]).toBe('Prefix');
      await box.setDraft(key, 'Prefix edited');
      expect(box.draftRevision(key)).not.toBe(original);
      await takes.discard(take.recordingId);
      expect(box.snapshot().drafts[key]).toBe('Prefix edited');
      return;
    }
    expect(box.snapshot().drafts[key]).toBe('');
    expect(takes.get(take.recordingId)?.draft.textPrefix).toBe('Prefix');
    await takes.discard(take.recordingId);
    expect(box.snapshot().drafts[key]).toBe('Prefix');
    expect(takes.get(take.recordingId)).toBeUndefined();
  });

  test('a refused move before native capture leaves only the original words', async () => {
    const {d, drafts, f, capture, restart} = await start();
    const write = d.io.write;
    d.io.write = async () => { throw Error('storage full'); };
    await expect(capture()).rejects.toThrow('storage full');
    d.io.write = write;
    expect(drafts.snapshot().drafts[key]).toBe('Prefix');
    expect(f.store.snapshot().takes).toHaveLength(0);
    const cold = await restart();
    expect(cold.box.snapshot().drafts[key]).toBe('Prefix');
    expect(cold.takes.snapshot().takes).toHaveLength(0);
  });

  test('discard before the native checkpoint returns to the original reply, including an identical retype', async () => {
    const {drafts, f, capture, restart} = await start();
    const take = await capture();
    expect(drafts.snapshot().drafts[key]).toBe('');
    await drafts.setDraft(key,'Prefix');
    await f.store.discard(take.recordingId);
    expect(drafts.snapshot().drafts[key]).toBe('Prefix\n\nPrefix');
    const cold = await restart();
    expect(cold.box.snapshot().drafts[key]).toBe('Prefix\n\nPrefix');
    expect(cold.takes.get(take.recordingId)).toBeUndefined();
  });

  test.each(['discard','silence'])('restart after the draft write but before %s is saved does not return words twice', async mode => {
    const {drafts, f, capture, restart} = await start();
    const take = await capture();
    const id = take.recordingId;
    await f.finish(id);
    await f.store.requestSend(id);
    await drafts.setDraft(key, 'Later');
    const write = f.io.write;
    f.io.write = async () => { throw Error('storage full'); };
    await expect(mode === 'discard' ? f.store.discard(id) :
      f.store.setDelivery(id,{phase:'failed',error:'no_speech'})).rejects.toThrow();
    expect(drafts.snapshot().drafts[key]).toBe('Prefix\n\nLater');
    expect(f.store.get(id)?.draft.textPrefix ?? '').toBe('');
    await drafts.setDraft(key, 'Prefix\n\nLater edit');
    f.io.write = write;
    const cold = await restart();
    if (mode === 'discard') expect(cold.takes.get(id)).toBeUndefined();
    else expect(cold.takes.get(id)).toMatchObject({draft:{textPrefix:''}, delivery:{phase:'failed',error:'no_speech'}});
    expect(cold.box.snapshot().drafts[key]).toBe('Prefix\n\nLater edit');
    await cold.takes.discard(id);
    expect(cold.box.snapshot().drafts[key]).toBe('Prefix\n\nLater edit');
  });

  test('a refused draft return leaves the prefix with the failed take until discard succeeds', async () => {
    const {d, drafts, f, capture} = await start();
    const {recordingId:id} = await capture();
    await f.finish(id);
    await f.store.requestSend(id);
    await drafts.setDraft(key, 'New edit');
    const write = d.io.write;
    d.io.write = async () => { throw Error('storage full'); };
    await f.store.setDelivery(id,{phase:'failed',error:'no_speech'});
    await expect(f.store.discard(id)).rejects.toThrow();
    expect(f.store.get(id)).toMatchObject({draft:{textPrefix:'Prefix'},delivery:{phase:'failed'}});
    expect(drafts.snapshot().drafts[key]).toBe('New edit');
    d.io.write = write;
    await f.store.setDelivery(id, {phase:'queued', retryAt:null});
    await f.store.discard(id);
    expect(drafts.snapshot().drafts[key]).toBe('Prefix\n\nNew edit');
  });

  test('an edit during the return cannot give a saved prefix back to Retry if the edit write fails', async () => {
    const {d, drafts, f, capture, restart} = await start();
    const {recordingId:id} = await capture();
    await f.finish(id);
    await f.store.requestSend(id);
    const write = d.io.write;
    let edit: Promise<void> | undefined;
    d.io.write = async (path, raw) => {
      if (!edit) edit = drafts.setDraft(key, 'Typed during save').catch(() => undefined);
      if (JSON.parse(raw).text.includes('Typed during save')) throw Error('storage full');
      await write(path, raw);
    };
    await f.store.setDelivery(id, {phase:'failed', error:'no_speech'});
    await edit;
    expect(f.store.get(id)?.draft.textPrefix).toBe('');
    d.io.write = write;
    await drafts.saveDrafts();
    const cold = await restart();
    expect(cold.box.snapshot().drafts[key]).toBe('Prefix\n\nTyped during save');
    expect(cold.takes.get(id)?.draft.textPrefix).toBe('');
  });

  test('local-only removal never returns the prefix to another account', async () => {
    const {drafts, f, capture, restart} = await start();
    const take = await capture();
    await drafts.setScope({...scope, credentialId:'other'});
    await drafts.setDraft(key, 'Other account');
    await f.store.discard(take.recordingId, {removeLocalCopy:true});
    expect(drafts.snapshot().drafts[key]).toBe('Other account');
    const cold = await restart();
    expect(cold.box.snapshot().drafts[key]).toBe('');
    expect(cold.takes.get(take.recordingId)?.draft.textPrefix).toBe('Prefix');
  });

  test('a held take keeps the original account and survives a refused return across restart', async () => {
    const {d, drafts, f, capture, restart} = await start();
    const {recordingId:id} = await capture();
    const other = {...scope, credentialId:'other'};
    await drafts.setScope(other);
    await drafts.setDraft(key, 'Other account');
    await f.store.setScope(other);
    const write = d.io.write;
    d.io.write = async () => { throw Error('storage full'); };
    await expect(f.store.discardHeld()).rejects.toThrow('storage full');
    expect(f.store.snapshot().heldCount).toBe(1);
    expect(drafts.snapshot().drafts[key]).toBe('Other account');
    d.io.write = write;
    const cold = await restart();
    expect(cold.takes.get(id)).toMatchObject({draft:{textPrefix:'Prefix'}, delivery:{phase:'failed'}});
    await cold.takes.discard(id);
    expect(cold.box.snapshot().drafts[key]).toBe('Prefix');
    expect(cold.takes.get(id)).toBeUndefined();
  });

  test('a damaged take with typed words cannot be deleted as an empty fragment', async () => {
    const {f, capture, restart} = await start();
    const take = await capture();
    const path = f.store.ownedUri(take, 'manifest.json');
    const damaged = JSON.stringify({...take, version: 99});
    f.files.set(path, damaged);
    const {takes} = await restart();
    await expect(takes.removeRecoveryFailure(take.recordingId)).rejects.toThrow('recovery_failed');
    expect(f.files.get(path)).toBe(damaged);
    expect(takes.snapshot().recoveryFailures).toHaveLength(1);
  });
});

test.each([
  { kind: 'ordinary', version: 1, target: {} },
  { kind: 'saved', version: 2, target: {} },
  { kind: 'registered', version: 2, target: {registration} },
  { kind: 'opening', version: 2, target: {opening: {linkedFrom: threadId}} },
])('retained $kind recording keeps the destination-specific format from capture through restore', async ({kind, version:expectedVersion, target}) => {
  const { store, io, files, finish } = fixture();
  await store.setScope(scope);
  const threadDestination = kind === 'saved' ? {threadId} : undefined;
  const take = await store.create({ scope, origin: {...origin, ...target}, threadDestination });
  const manifest = `${io.root}${take.scopeHash}/${take.recordingId}/manifest.json`;
  expect(JSON.parse(files.get(manifest)!)).toMatchObject({ version: expectedVersion, recordingId: take.recordingId });
  expect(take.threadDestination).toEqual(threadDestination);
  const finalized = await finish(take.recordingId);
  await store.requestSend(take.recordingId);
  await store.setDelivery(take.recordingId, { phase: 'uploading' });
  const persisted = JSON.parse(files.get(manifest)!);
  expect(persisted).toMatchObject({ version: expectedVersion, delivery: { phase: 'uploading' }, audio: finalized.audio });
  expect(persisted.threadDestination).toEqual(threadDestination);
  const reopened = new VoiceTakeStore(io);
  await reopened.setScope(scope);
  const recovered = reopened.get(take.recordingId)!;
  expect(recovered).toMatchObject({ version: expectedVersion, audio: finalized.audio, delivery: { phase: 'queued' } });
  expect(recovered.threadDestination).toEqual(threadDestination);
  expect(recovered.origin).toEqual({...origin, ...target});
  expect(files.get(reopened.audioUri(recovered))).toBe('audio-bytes');
});

test.each([{registration}, {opening: {}}])('rejects mixed thread and contextual targets %o', async context => {
  const {store} = fixture();
  await store.setScope(scope);
  await expect(store.create({scope, origin:{...origin, ...context}, threadDestination:{threadId}})).rejects.toThrow('invalid_manifest');
  expect(store.snapshot().takes).toEqual([]);
});

test('a reply to an assistant line keeps its link through restore, and a recording saved before has none', async () => {
  const { store, io, files, finish } = fixture();
  await store.setScope(scope);
  const reply = await store.create({ scope, origin, replyToMessageId: 'publication:11' });
  await finish(reply.recordingId);
  const older = await store.create({ scope, origin });
  await finish(older.recordingId);
  expect(files.get(`${io.root}${older.scopeHash}/${older.recordingId}/manifest.json`)).not.toContain('replyToMessageId');
  const reopened = new VoiceTakeStore(io);
  await reopened.setScope(scope);
  expect(reopened.get(reply.recordingId)).toMatchObject({ version: 1, replyToMessageId: 'publication:11' });
  expect(reopened.get(older.recordingId)).toMatchObject({ version: 1, storage: 'finalized' });
  expect(reopened.get(older.recordingId)).not.toHaveProperty('replyToMessageId');
  expect(reopened.snapshot().recoveryFailures).toEqual([]);
});

test.each([
  ['an empty link', { replyToMessageId: '' }],
  ['a link that is not text', { replyToMessageId: 11 as unknown as string }],
  ['a link beside a saved thread', { replyToMessageId: 'publication:11', threadDestination: { threadId } }],
  ['a link beside a registered chat', { replyToMessageId: 'publication:11', origin: { ...origin, registration } }],
  ['a link beside a new thread', { replyToMessageId: 'publication:11', origin: { ...origin, opening: {} } }],
  ['a link on answers', { replyToMessageId: 'publication:11', operationKind: 'voice_answer' as const }],
])('refuses %s', async (_case, fields) => {
  const { store } = fixture();
  await store.setScope(scope);
  await expect(store.create({ scope, origin, ...fields })).rejects.toThrow('invalid_manifest');
  expect(store.snapshot().takes).toEqual([]);
});

test.each([{thread: true, version: 1}, {thread: false, version: 2}, {thread: true, version: 3}])('rejects incompatible destination/version pair without removing audio (%o)', async ({thread, version}) => {
  const { store, io, files, finish } = fixture();
  await store.setScope(scope);
  const take = await store.create({ scope, origin, ...(thread ? { threadDestination: { threadId: 'thr-' + 'b'.repeat(32) } } : {}) });
  const finalized = await finish(take.recordingId);
  const manifest = `${io.root}${take.scopeHash}/${take.recordingId}/manifest.json`;
  files.set(manifest, JSON.stringify({ ...finalized, version }));
  const before = new Map(files);
  const reopened = new VoiceTakeStore(io);
  await reopened.setScope(scope);
  expect(reopened.get(take.recordingId)).toBeUndefined();
  expect(reopened.snapshot().recoveryFailures).toEqual([expect.objectContaining({ id: take.recordingId, error: 'recovery_failed' })]);
  expect(files).toEqual(before);
});

test('U1 ownership copies images and publishes only after the iOS atomic text replacement', async () => {
  const { store, io, files, calls } = fixture();
  await store.setScope(scope);
  files.set('file:///picker/photo.jpg', 'photo');
  let published = 0;
  store.subscribe(() => published++);
  const t = await store.create({
    scope,
    origin,
    draft: {
      textPrefix: 'text',
      images: [
        {
          uri: 'file:///picker/photo.jpg',
          fileName: 'photo.jpg',
          mimeType: 'image/jpeg',
          width: 1,
          height: 1,
          bytes: 999,
        },
      ],
    },
  });
  expect(published).toBe(1);
  expect(t.draft.images[0].bytes).toBe(5);
  expect(files.get(store.images(t)[0].uri)).toBe('photo');
  expect(files.has('file:///picker/photo.jpg')).toBe(true);
  expect(calls.some((call) => call.startsWith('write:') && call.endsWith('/manifest.json'))).toBe(
    true,
  );
  expect(calls.some((call) => call.startsWith('move:') && call.includes('manifest.tmp.json'))).toBe(
    false,
  );
  expect(calls.at(-1)).toContain('remove:');
  expect(t.operation).toMatchObject({
    operation_id: t.recordingId,
    origin_generation: origin.generation,
    operation_kind: 'voice_chat',
  });
  await store.discard(t.recordingId);
  expect(files.has('file:///picker/photo.jpg')).toBe(true);
});
test('U1 failed ownership write keeps original draft and publishes no safe transfer', async () => {
  const { store, io, files } = fixture();
  await store.setScope(scope);
  files.set('file:///picker/photo.jpg', 'image');
  io.write = async () => {
    throw Error('disk full');
  };
  await expect(
    store.create({
      scope,
      origin,
      draft: {
        textPrefix: 'text',
        images: [
          {
            uri: 'file:///picker/photo.jpg',
            fileName: 'photo',
            mimeType: 'image/jpeg',
            width: 1,
            height: 1,
            bytes: 5,
          },
        ],
      },
    }),
  ).rejects.toThrow('disk full');
  expect(store.snapshot().takes).toHaveLength(0);
  expect(files.get('file:///picker/photo.jpg')).toBe('image');
});
test('U1 finalized audio moves to owned documents and remains unsent after restart', async () => {
  const f = fixture();
  const t = await f.create();
  const final = await f.finish(t.recordingId);
  expect(final.storage).toBe('finalized');
  expect(final.sendRequestedAt).toBeNull();
  expect(f.files.has('file:///cache/take.m4a')).toBe(false);
  const restored = new VoiceTakeStore(f.io);
  await restored.setScope(scope);
  expect(restored.snapshot().takes[0]).toMatchObject({
    recordingId: t.recordingId,
    storage: 'finalized',
    sendRequestedAt: null,
  });
  expect(f.files.get(restored.audioUri(restored.get(t.recordingId)!))).toBe('audio-bytes');
});
test('U1 persisted Send and successful transcript survive restart without rerunning capture', async () => {
  const f = fixture();
  const t = await f.create();
  const done = await f.finish(t.recordingId);
  await f.store.requestSend(t.recordingId);
  await f.store.checkpointUpload(t.recordingId, {
    nextOffset: done.audio!.bytes,
    complete: true,
    blobSha: done.audio!.sha256,
  });
  await f.store.saveTranscription(t.recordingId, {
    blobSha: done.audio!.sha256,
    requestId: `transcribe-${t.recordingId}`,
    result: { text: 'hello' },
  });
  const restored = new VoiceTakeStore(f.io);
  await restored.setScope(scope);
  expect(restored.get(t.recordingId)).toMatchObject({
    sendRequestedAt: 1000,
    transcription: { result: { text: 'hello' } },
    delivery: { phase: 'queued' },
  });
});
test('U1 orphan temp JSON ignored, corrupt manifest visible and never automatically uploaded', async () => {
  const f = fixture();
  const t = await f.create();
  await f.finish(t.recordingId);
  const manifest = [...f.files.keys()].find((p) => p.endsWith('manifest.json'))!;
  f.files.set(manifest.replace('manifest.json', 'manifest.tmp.json'), '{');
  let recovered = new VoiceTakeStore(f.io);
  await recovered.setScope(scope);
  expect(recovered.snapshot().takes).toHaveLength(1);
  f.files.set(manifest, '{');
  recovered = new VoiceTakeStore(f.io);
  await recovered.setScope(scope);
  expect(recovered.snapshot().takes).toHaveLength(0);
  expect(recovered.snapshot().recoveryFailures).toHaveLength(1);
  expect(f.files.has(manifest)).toBe(true);
});
test('U1 active native recovery is interrupted unsent and cannot resume after process death', async () => {
  const f = fixture();
  const t = await f.create();
  f.files.set('file:///cache/active.m4a', 'valid-synthetic-container');
  await f.store.noteCapture(t.recordingId, {
    nativeUri: 'file:///cache/active.m4a',
    capturedAudioMs: 2000,
    phase: 'paused',
  });
  const restored = new VoiceTakeStore(f.io);
  await restored.setScope(scope);
  expect(restored.get(t.recordingId)).toMatchObject({
    storage: 'interrupted',
    sendRequestedAt: null,
    capturedAudioMs: 2000,
  });
});
test('U1 missing interrupted audio remains actionable without invented bytes', async () => {
  const f = fixture();
  const t = await f.create();
  await f.store.noteCapture(t.recordingId, {
    nativeUri: 'file:///cache/missing.m4a',
    capturedAudioMs: 2000,
    phase: 'paused',
  });
  const restored = new VoiceTakeStore(f.io);
  await restored.setScope(scope);
  expect(restored.get(t.recordingId)).toMatchObject({
    storage: 'failed',
    sendRequestedAt: null,
    delivery: { error: 'interrupted_recording' },
  });
});
test('U1 quotas reserve audio plus actual images and never evict old work', async () => {
  const f = fixture();
  await f.store.setScope(scope);
  f.io.free = async () => VOICE_MAX_AUDIO_BYTES - 1;
  await expect(f.store.create({ scope, origin })).rejects.toMatchObject({
    code: 'storage_full',
  });
  f.io.free = async () => 1024 * 1024 * 1024;
  for (let i = 0; i < 8; i++) await f.store.create({ scope, origin });
  await expect(f.store.create({ scope, origin })).rejects.toMatchObject({
    code: 'storage_full',
  });
  expect(f.store.snapshot().takes).toHaveLength(8);
});
test('U1 ten-take limit is global across identities and scope projection hides old labels', async () => {
  const f = fixture();
  for (let i = 0; i < 10; i++) {
    const t = await f.create();
    await f.finish(t.recordingId);
  }
  const other = { ...scope, credentialId: 'operator-b' };
  await f.store.setScope(other);
  expect(f.store.snapshot()).toMatchObject({ takes: [], heldCount: 10 });
  await expect(f.store.create({ scope: other, origin })).rejects.toMatchObject({
    code: 'take_limit',
  });
  await f.store.setScope(scope);
  expect(f.store.snapshot().takes).toHaveLength(10);
});
test('U1 tombstone precedes cleanup, cleanup retries after crash and never sends', async () => {
  const f = fixture();
  const t = await f.create();
  const done = await f.finish(t.recordingId);
  const remove = f.io.remove;
  f.io.remove = async () => {
    throw Error('delete interrupted');
  };
  await expect(f.store.landed(t.recordingId)).rejects.toThrow('delete interrupted');
  expect(f.store.snapshot().takes).toHaveLength(0);
  const persisted = JSON.parse(
    f.files.get([...f.files.keys()].find((p) => p.endsWith('manifest.json'))!)!,
  );
  expect(persisted.storage).toBe('landed');
  f.io.remove = remove;
  const restored = new VoiceTakeStore(f.io);
  await restored.setScope(scope);
  expect(restored.snapshot().takes).toHaveLength(0);
  expect(f.files.has(f.store.audioUri(done))).toBe(false);
});
test('U1 commit failure publishes prior state and repeated ACK can reconcile server truth', async () => {
  const f = fixture();
  const t = await f.create();
  await f.finish(t.recordingId);
  const prior = f.store.get(t.recordingId);
  const write = f.io.write;
  f.io.write = async () => {
    throw Error('disk full');
  };
  await expect(
    f.store.checkpointUpload(t.recordingId, { nextOffset: 3, complete: false }),
  ).rejects.toThrow('disk full');
  expect(f.store.get(t.recordingId)).toBe(prior);
  f.io.write = write;
  await f.store.checkpointUpload(t.recordingId, {
    nextOffset: 3,
    complete: false,
  });
  expect(f.store.get(t.recordingId)?.upload?.nextOffset).toBe(3);
});
test('U1 path traversal and forged ACK reject without deleting unrelated assets', async () => {
  const f = fixture();
  const t = await f.create();
  await f.finish(t.recordingId);
  expect(() => f.store.ownedUri(t, '../secret')).toThrow('invalid_owned_path');
  await expect(
    f.store.noteCapture(t.recordingId, {
      nativeUri: 'file:///documents/secret',
      capturedAudioMs: 0,
      phase: 'paused',
    }),
  ).rejects.toThrow('invalid_native_path');
  await expect(
    f.store.checkpointUpload(t.recordingId, {
      nextOffset: 99999,
      complete: true,
      blobSha: 'fake',
    }),
  ).rejects.toThrow('invalid_manifest');
});
test('U1 cancellation epoch fences a pending adoption before it can publish finalized audio', async () => {
  const f = fixture();
  const t = await f.create();
  f.files.set('file:///cache/take.m4a', 'bytes');
  const original = f.io.inspect;
  let resolve!: () => void;
  const wait = new Promise<void>((r) => (resolve = r));
  f.io.inspect = async (uri) => {
    await wait;
    return original(uri);
  };
  const adopting = f.store.adoptFinalized(t.recordingId, {
    uri: 'file:///cache/take.m4a',
    mime: 'audio/mp4',
    capturedAudioMs: 1000,
  });
  await Promise.resolve();
  const discard = f.store.discard(t.recordingId);
  resolve();
  await expect(adopting).rejects.toThrow('voice_cancelled');
  await discard;
  expect(f.store.snapshot().takes).toHaveLength(0);
});
test('U1 finalizing journal recovers both sides of the native-file move crash', async () => {
  const f = fixture();
  const t = await f.create();
  f.files.set('file:///cache/take.m4a', 'audio-bytes');
  const move = f.io.move;
  f.io.move = async (from, to) => {
    if (from === 'file:///cache/take.m4a') throw Error('crash before move');
    return move(from, to);
  };
  await expect(
    f.store.adoptFinalized(t.recordingId, {
      uri: 'file:///cache/take.m4a',
      mime: 'audio/mp4',
      capturedAudioMs: 1000,
    }),
  ).rejects.toThrow('crash before move');
  f.io.move = move;
  const restored = new VoiceTakeStore(f.io);
  await restored.setScope(scope);
  expect(restored.get(t.recordingId)).toMatchObject({
    storage: 'interrupted',
    sendRequestedAt: null,
  });
  expect(f.files.has('file:///cache/take.m4a')).toBe(false);
});
test('U1 an invalid active container stays interrupted failure rather than invented audio', async () => {
  const f = fixture();
  const t = await f.create();
  f.files.set('file:///cache/incomplete.m4a', 'incomplete');
  await f.store.noteCapture(t.recordingId, {
    nativeUri: 'file:///cache/incomplete.m4a',
    capturedAudioMs: 2000,
    phase: 'paused',
  });
  f.io.inspect = async () => {
    throw Error('interrupted_recording');
  };
  const restored = new VoiceTakeStore(f.io);
  await restored.setScope(scope);
  expect(restored.get(t.recordingId)).toMatchObject({
    storage: 'failed',
    sendRequestedAt: null,
    delivery: { error: 'interrupted_recording' },
  });
  expect(f.files.get('file:///cache/incomplete.m4a')).toBe('incomplete');
});
test('U1 old composite constant is never accepted as canonical generation', async () => {
  const f = fixture();
  await f.store.setScope(scope);
  await expect(
    f.store.create({
      scope,
      origin: { ...origin, generation: 'assistant-composite-v1' },
    }),
  ).rejects.toThrow('origin_unverifiable');
});
test('U1 capped question binding is durably frozen before explicit Send and survives restart', async () => {
  const f = fixture();
  await f.store.setScope(scope);
  const t = await f.store.create({
    scope,
    origin,
    operationKind: 'voice_answer',
  });
  f.files.set('file:///cache/take.m4a', 'audio-bytes');
  const frozen = [
    {
      key: 'n:0',
      question_id: 'q',
      notification_id: 'n',
      producer_stream_id: 'hostb:asker',
      surface_stream_id: origin.streamId,
      prompt: 'Proceed?',
      segment: { start_s: 0, end_s: 2 },
    },
  ];
  await f.store.adoptFinalized(t.recordingId, {
    uri: 'file:///cache/take.m4a',
    mime: 'audio/mp4',
    capturedAudioMs: 2000,
    frozenAnswers: frozen,
  });
  const restored = new VoiceTakeStore(f.io);
  await restored.setScope(scope);
  expect(restored.get(t.recordingId)).toMatchObject({
    sendRequestedAt: null,
    frozenAnswers: frozen,
  });
  await restored.requestSend(t.recordingId);
  expect(restored.get(t.recordingId)?.sendRequestedAt).toBe(1000);
});
test('U1 discard stops a pending manifest checkpoint before its rename', async () => {
  const f = fixture();
  const t = await f.create();
  await f.finish(t.recordingId);
  const write = f.io.write;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let blocked = false;
  f.io.write = async (uri, text) => {
    if (!blocked) {
      blocked = true;
      await gate;
    }
    return write(uri, text);
  };
  const saving = f.store.setDelivery(t.recordingId, { phase: 'uploading' });
  await Promise.resolve();
  await Promise.resolve();
  const cancelled = f.store.discard(t.recordingId);
  release();
  await expect(saving).rejects.toThrow('voice_cancelled');
  await cancelled;
  expect(f.store.snapshot().takes).toHaveLength(0);
  expect([...f.files.keys()].some((p) => p.endsWith('manifest.json'))).toBe(false);
});
test('U1 retry after native move and failed final manifest uses retained owned bytes', async () => {
  const f = fixture();
  const t = await f.create();
  f.files.set('file:///cache/take.m4a', 'audio-bytes');
  const write = f.io.write;
  f.io.write = async (uri, text) => {
    if (JSON.parse(text).storage === 'finalized') throw Error('final write failed');
    return write(uri, text);
  };
  await expect(
    f.store.adoptFinalized(t.recordingId, {
      uri: 'file:///cache/take.m4a',
      mime: 'audio/mp4',
      capturedAudioMs: 1000,
    }),
  ).rejects.toThrow('final write failed');
  expect(f.files.has('file:///cache/take.m4a')).toBe(false);
  f.io.write = write;
  await f.store.adoptFinalized(t.recordingId, {
    uri: 'file:///cache/take.m4a',
    mime: 'audio/mp4',
    capturedAudioMs: 1000,
  });
  expect(f.store.get(t.recordingId)?.storage).toBe('finalized');
});
test.each(['corrupt', 'terminal'])(
  'U1 owned quota includes %s retained assets when manifests cannot count them',
  async (kind) => {
    const f = fixture();
    const t = await f.create();
    await f.finish(t.recordingId);
    const manifest = [...f.files.keys()].find((p) => p.endsWith('manifest.json'))!;
    const originalStat = f.io.stat;
    f.io.stat = async (uri) =>
      uri.endsWith('audio.m4a') ? { exists: true, size: 120 * 1024 * 1024 } : originalStat(uri);
    if (kind === 'corrupt') f.files.set(manifest, '{');
    else {
      const value = JSON.parse(f.files.get(manifest)!);
      value.storage = 'landed';
      f.files.set(manifest, JSON.stringify(value));
      f.io.remove = async () => {
        throw Error('cleanup interrupted');
      };
    }
    const restored = new VoiceTakeStore(f.io);
    await restored.setScope(scope);
    await expect(restored.create({ scope, origin })).rejects.toMatchObject({
      code: 'storage_full',
    });
  },
);

test('U1 voice lifecycle uses the exact channel envelope and only bounded safe fields', () => {
  const telemetry = require('pentacle-chat-core') as typeof import('pentacle-chat-core');
  const events: Array<import('pentacle-chat-core').TelemetryPayload> = [];
  telemetry.setTelemetrySink((event) => events.push(event));
  const { voiceLifecycle } =
    require('../src/services/voiceTakeStore') as typeof import('../src/services/voiceTakeStore');
  voiceLifecycle('123e4567-e89b-42d3-a456-426614174000', 'receipt', 'stalled', {
    error: 'voice_failed',
    retry_state: 2,
    byte_count: 65536,
    total_bytes: 100000,
  });
  expect(events).toEqual([
    {
      subsystem: 'voice_delivery',
      message: 'voice_delivery:lifecycle',
      bug_ref: 'continuous_voice',
      data: {
        subsystem: 'voice_delivery',
        bug_ref: 'continuous_voice',
        recording_id: '123e4567-e89b-42d3-a456-426614174000',
        operation_id: '123e4567-e89b-42d3-a456-426614174000',
        stage: 'receipt',
        state: 'stalled',
        error: 'voice_failed',
        retry_state: 2,
        byte_count: 65536,
        total_bytes: 100000,
      },
    },
  ]);
  telemetry.setTelemetrySink(null);
});

test('U1 lifecycle rejects unsafe identifiers/states and strips non-enum or injected payload fields', () => {
  const telemetry = require('pentacle-chat-core') as typeof import('pentacle-chat-core');
  const events: Array<import('pentacle-chat-core').TelemetryPayload> = [];
  telemetry.setTelemetrySink((event) => events.push(event));
  const { voiceLifecycle } =
    require('../src/services/voiceTakeStore') as typeof import('../src/services/voiceTakeStore');
  const id = '123e4567-e89b-42d3-a456-426614174000';
  voiceLifecycle('private-label', 'capture', 'started');
  voiceLifecycle(id, 'private-stage', 'started');
  voiceLifecycle(id, 'capture', 'private-state');
  voiceLifecycle(id, 'capture', 'failed', {
    error: 'transcript-shaped message',
    byte_count: -1,
    total_bytes: NaN,
    transcript: 'private text',
    token: 'private token',
  } as any);
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    subsystem: 'voice_delivery',
    bug_ref: 'continuous_voice',
    data: {
      recording_id: id,
      stage: 'capture',
      state: 'failed',
      error: 'voice_failed',
    },
  });
  expect(Object.keys(events[0].data!).sort()).toEqual([
    'bug_ref',
    'error',
    'operation_id',
    'recording_id',
    'stage',
    'state',
    'subsystem',
  ]);
  telemetry.setTelemetrySink(null);
});

test.each(['ios', 'android'] as const)(
  'MOB-01 %s uses its locked native atomic manifest primitive',
  async (platform) => {
    const original = Platform.OS;
    (Platform as any).OS = platform;
    try {
      const f = fixture();
      const t = await f.create();
      await f.finish(t.recordingId);
      f.calls.length = 0;
      await f.store.checkpointUpload(t.recordingId, { nextOffset: 1, complete: false });
      const staged = f.calls.findIndex(
        (call) => call.startsWith('write:') && call.endsWith('/manifest.tmp.json'),
      );
      const committed = f.calls.findIndex((call) =>
        platform === 'ios'
          ? call.startsWith('write:') && call.endsWith('/manifest.json')
          : call.startsWith('move:') && call.endsWith('/manifest.json'),
      );
      expect(staged).toBeGreaterThanOrEqual(0);
      expect(committed).toBeGreaterThan(staged);
      expect(f.store.get(t.recordingId)?.upload?.nextOffset).toBe(1);
      if (platform === 'ios') expect(f.calls.some((call) => call.startsWith('move:'))).toBe(false);
    } finally {
      (Platform as any).OS = original;
    }
  },
);

test('MOB-01 failed iOS final atomic write keeps old committed truth and unpublished progress', async () => {
  const f = fixture();
  const t = await f.create();
  await f.finish(t.recordingId);
  const manifest = [...f.files.keys()].find((p) => p.endsWith('/manifest.json'))!;
  const prior = f.files.get(manifest);
  const write = f.io.write;
  f.io.write = async (p, text) => {
    if (p === manifest) throw Error('atomic commit refused');
    await write(p, text);
  };
  await expect(
    f.store.checkpointUpload(t.recordingId, { nextOffset: 1, complete: false }),
  ).rejects.toThrow('atomic commit refused');
  expect(f.store.get(t.recordingId)?.upload).toBeUndefined();
  expect(f.files.get(manifest)).toBe(prior);
  expect(f.files.has(manifest.replace('manifest.json', 'manifest.tmp.json'))).toBe(true);
  f.io.write = write;
  const recovered = new VoiceTakeStore(f.io);
  await recovered.setScope(scope);
  expect(recovered.snapshot().recoveryFailures).toEqual([]);
  expect(recovered.get(t.recordingId)?.upload).toBeUndefined();
  await recovered.checkpointUpload(t.recordingId, { nextOffset: 2, complete: false });
  expect(recovered.get(t.recordingId)?.upload?.nextOffset).toBe(2);
});

test('MOB-03 discard tombstones a not-yet-checkpointed native URI and retries failed cleanup', async () => {
  const f = fixture();
  const t = await f.create();
  const uri = 'file:///cache/new-native.m4a';
  f.files.set(uri, 'native audio');
  f.files.set('file:///cache/unrelated.m4a', 'unrelated');
  const remove = f.io.remove;
  f.io.remove = async (p) => {
    if (p === uri) throw Error('cleanup blocked');
    await remove(p);
  };
  await expect(f.store.discard(t.recordingId, { nativeUri: uri })).rejects.toThrow(
    'cleanup blocked',
  );
  const manifest = [...f.files.keys()].find((p) => p.endsWith('/manifest.json'))!;
  expect(JSON.parse(f.files.get(manifest)!)).toMatchObject({
    storage: 'discarded',
    nativeUri: uri,
  });
  expect(f.store.snapshot().takes).toEqual([]);
  expect(f.files.has(uri)).toBe(true);
  f.io.remove = remove;
  const recovered = new VoiceTakeStore(f.io);
  await recovered.setScope(scope);
  expect(f.files.has(uri)).toBe(false);
  expect(f.files.get('file:///cache/unrelated.m4a')).toBe('unrelated');
});

test('MOB-03 discard rejects an unrelated native URI and never deletes outside cache ownership', async () => {
  const f = fixture();
  const t = await f.create();
  await f.store.noteCapture(t.recordingId, {
    nativeUri: 'file:///cache/own.m4a',
    capturedAudioMs: 100,
    phase: 'paused',
  });
  await expect(
    f.store.discard(t.recordingId, { nativeUri: 'file:///cache/other.m4a' }),
  ).rejects.toThrow('invalid_native_path');
  await expect(
    f.store.discard(t.recordingId, { nativeUri: 'file:///picker/image.jpg' }),
  ).rejects.toThrow('invalid_native_path');
  expect(f.store.get(t.recordingId)).toBeDefined();
});

test.each(['manifest', 'cleanup'] as const)(
  'CAP-05 held terminal notifications respect a partial %s failure',
  async (failure) => {
    const f = fixture();
    const first = await f.create();
    const second = await f.create();
    await f.store.setScope({ ...scope, credentialId: 'operator-b' });
    const write = f.io.write,
      remove = f.io.remove;
    const notified: string[] = [];
    f.io.write = async (p, text) => {
      if (
        failure === 'manifest' &&
        p.includes(second.recordingId) &&
        JSON.parse(text).storage === 'discarded'
      )
        throw Error('terminal write blocked');
      await write(p, text);
    };
    f.io.remove = async (p) => {
      if (failure === 'cleanup' && p.includes(first.recordingId) && p.endsWith('/manifest.json'))
        throw Error('cleanup blocked');
      await remove(p);
    };
    await expect(f.store.discardHeld((id) => notified.push(id))).rejects.toThrow();
    expect(notified).toEqual(failure === 'cleanup' ? [first.recordingId, second.recordingId] : [first.recordingId]);
    await f.store.setScope(scope);
    expect(!!f.store.get(second.recordingId)).toBe(failure === 'manifest');
    f.io.write = write;
    f.io.remove = remove;
    await f.store.setScope({ ...scope, credentialId: 'operator-b' });
    await f.store.discardHeld((id) => notified.push(id));
    expect(notified).toContain(second.recordingId);
  },
);

test('CAP-05 terminal callback observes durable truth before a blocked cleanup', async () => {
  const f = fixture();
  const created = await f.create();
  const take = await f.finish(created.recordingId);
  await f.store.setScope({ ...scope, credentialId: 'operator-b' });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const remove = f.io.remove;
  let cleanupStarted = false;
  f.io.remove = async (path) => {
    if (path.endsWith('/audio.m4a')) {
      cleanupStarted = true;
      await pending;
    }
    await remove(path);
  };
  const observations: any[] = [];
  const work = f.store.discardHeld((id) => {
    const path = [...f.files.keys()].find((p) => p.endsWith('/manifest.json'))!;
    observations.push({
      id,
      storage: JSON.parse(f.files.get(path)!).storage,
      audioPresent: f.files.has(f.store.audioUri(take)),
      cleanupStarted,
    });
  });
  for (let i = 0; i < 100; i++) await Promise.resolve();
  expect(observations).toEqual([
    { id: take.recordingId, storage: 'discarded', audioPresent: true, cleanupStarted: false },
  ]);
  expect(cleanupStarted).toBe(true);
  release();
  await work;
});

test('MOB-04 held take deletion freezes selected IDs before cleanup and excludes later takes', async () => {
  const f = fixture();
  const first = await f.create(),
    second = await f.create();
  await f.finish(first.recordingId);
  const otherScope = { ...scope, credentialId: 'operator-b' };
  await f.store.setScope(otherScope);
  const originalCurrent = await f.store.create({ scope: otherScope, origin });
  const paths = new Map(
    [...f.files.keys()]
      .filter((p) => p.endsWith('/manifest.json'))
      .map((p) => [JSON.parse(f.files.get(p)!).recordingId, p]),
  );
  let release!: () => void,
    reached = false;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const remove = f.io.remove;
  f.io.remove = async (p) => {
    if (p.includes(first.recordingId) && p.endsWith('/audio.m4a')) {
      reached = true;
      await blocked;
    }
    await remove(p);
  };
  const notified: string[] = [];
  const work = f.store.discardHeld((id) => notified.push(id));
  for (let i = 0; i < 200; i++) await Promise.resolve();
  expect(reached).toBe(true);
  await f.store.setScope(scope);
  const addedAfterSelection = await f.store.create({ scope, origin });
  release();
  await work;
  expect(f.files.has(paths.get(originalCurrent.recordingId)!)).toBe(true);
  expect(f.files.has(paths.get(second.recordingId)!)).toBe(false);
  expect(f.store.get(addedAfterSelection.recordingId)).toBeDefined();
  expect(notified).toEqual([first.recordingId, second.recordingId]);
  await f.store.setScope(otherScope);
  expect(f.store.get(originalCurrent.recordingId)).toBeDefined();
});

test.each(['healthy-cleanup', 'failure-cleanup'] as const)(
  'MOB-04 quarantine selection is frozen before %s',
  async (boundary) => {
    const f = fixture();
    const healthy = boundary === 'healthy-cleanup' ? await f.create() : undefined;
    if (healthy) await f.finish(healthy.recordingId);
    const otherScope = { ...scope, credentialId: 'operator-b' };
    const failed = async (owner: typeof scope, serial: number) => {
      const id = `123e4567-e89b-42d3-a456-${String(900 + serial).padStart(12, '0')}`;
      const dir = `${f.io.root}${voiceScopeHash(owner)}/${id}/`;
      await f.io.mkdir(dir);
      f.files.set(dir + 'manifest.json', '{');
      f.files.set(dir + 'audio.m4a', 'retained unknown audio');
      return { id, dir };
    };
    const first = await failed(scope, 1),
      second = await failed(scope, 2),
      originalCurrent = await failed(otherScope, 3);
    const restored = new VoiceTakeStore(f.io);
    await restored.setScope(otherScope);
    let release!: () => void,
      reached = false;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const remove = f.io.remove;
    f.io.remove = async (p) => {
      if (healthy ? p.includes(healthy.recordingId) && p.endsWith('/audio.m4a') : p === first.dir) {
        reached = true;
        await blocked;
      }
      await remove(p);
    };
    const work = restored.discardHeld();
    for (let i = 0; i < 200; i++) await Promise.resolve();
    expect(reached).toBe(true);
    await restored.setScope(scope);
    release();
    await work;
    expect(f.files.get(originalCurrent.dir + 'audio.m4a')).toBe('retained unknown audio');
    expect(f.files.get(originalCurrent.dir + 'manifest.json')).toBe('{');
    expect(f.files.has(first.dir + 'manifest.json')).toBe(false);
    expect(f.files.has(second.dir + 'manifest.json')).toBe(false);
    expect(restored.snapshot()).toMatchObject({ takes: [], recoveryFailures: [], heldCount: 1 });
  },
);

test('context_v1 checkpoint survives interruption/restart and legacy manifests remain valid', async () => {
  const f = fixture(); const t = await f.create();
  const context_v1 = { visits: [
    { offset_ms: 0, page_id: 'personal', title: 'Personal' },
    { offset_ms: 2000, page_id: 'questions', title: 'Questions', question_id: 'q-example-1' },
  ] };
  f.files.set('file:///cache/context.m4a', 'audio-bytes');
  await f.store.noteCapture(t.recordingId, { nativeUri: 'file:///cache/context.m4a', capturedAudioMs: 2500, phase: 'paused', context_v1 });
  const restored = new VoiceTakeStore(f.io); await restored.setScope(scope);
  expect(restored.get(t.recordingId)).toMatchObject({ context_v1, storage: 'interrupted', sendRequestedAt: null });
  expect(Object.isFrozen(restored.get(t.recordingId)?.context_v1?.visits[0])).toBe(true);
  const queued = await restored.requestSend(t.recordingId);
  expect(JSON.stringify(queued.context_v1)).toBe(JSON.stringify(context_v1));
  const legacy = await restored.create({ scope, origin });
  expect(legacy.context_v1).toBeUndefined();
});

test('finalized context is clamped once and later capture checkpoints cannot alter immutable send metadata', async () => {
  const f = fixture(); const t = await f.create();
  const context_v1 = { visits: [
    { offset_ms: 0, page_id: 'personal', title: 'Personal' },
    { offset_ms: 5000, page_id: 'calendar', title: 'Calendar' },
  ] };
  f.files.set('file:///cache/context.m4a', 'audio-bytes');
  const finalized = await f.store.adoptFinalized(t.recordingId, { uri: 'file:///cache/context.m4a', mime: 'audio/mp4', capturedAudioMs: 4000, context_v1 });
  expect(finalized.context_v1?.visits.at(-1)?.offset_ms).toBe(4000);
  await f.store.requestSend(t.recordingId);
  await f.store.noteCapture(t.recordingId, { capturedAudioMs: 7000, phase: 'recording', context_v1: { visits: [{ offset_ms: 0, page_id: 'settings', title: 'Settings' }] } });
  expect(f.store.get(t.recordingId)?.context_v1).toEqual(finalized.context_v1);
  expect(f.store.get(t.recordingId)?.storage).toBe('finalized');
  const restored = new VoiceTakeStore(f.io); await restored.setScope(scope);
  expect(JSON.stringify(restored.get(t.recordingId)?.context_v1)).toBe(JSON.stringify(finalized.context_v1));
});

test('invalid or body-bearing context is never persisted and corruption becomes a recovery failure', async () => {
  const f = fixture(); const t = await f.create();
  await expect(f.store.noteCapture(t.recordingId, { capturedAudioMs: 100, phase: 'recording', context_v1: { visits: [{ offset_ms: 0, page_id: 'personal', title: '', body: 'must not leak' }] } as any })).rejects.toThrow('invalid_manifest');
  expect(f.store.get(t.recordingId)?.context_v1).toBeUndefined();
  await f.finish(t.recordingId);
  const path = [...f.files.keys()].find(p => p.endsWith('/manifest.json'))!;
  const raw = JSON.parse(f.files.get(path)!);
  raw.context_v1 = { visits: [{ offset_ms: 0, page_id: 'other', title: 'bad', entity_id: 'q/one' }] };
  f.files.set(path, JSON.stringify(raw));
  const restored = new VoiceTakeStore(f.io); await restored.setScope(scope);
  expect(restored.get(t.recordingId)).toBeUndefined();
  expect(restored.snapshot().recoveryFailures).toHaveLength(1);
});

test.each([false, true])('discard a damaged recording after returning any typed words (typed=%s)', async typed => {
  const drafts = new OutboxStore(disk().io), f = fixture(drafts);
  await drafts.setScope(scope);
  await f.store.setScope(scope);
  const take = await f.store.create({scope, origin, draft:{textPrefix:typed ? 'Typed' : '', images:[]}});
  await f.finish(take.recordingId);
  const audio = f.store.audioUri(f.store.get(take.recordingId)!);
  f.files.set(audio, 'damaged');
  const again = new VoiceTakeStore(f.io, drafts);
  await again.setScope(scope);
  if (typed) await again.discard(take.recordingId);
  else await again.removeRecoveryFailure(take.recordingId);
  expect(again.snapshot().recoveryFailures).toHaveLength(0);
  expect(again.get(take.recordingId)).toBeUndefined();
  expect(f.files.has(audio)).toBe(false);
  expect(drafts.snapshot().drafts[origin.streamId] ?? '').toBe(typed ? 'Typed' : '');
});

test('one unreadable damaged recording does not prevent discarding the next held recording', async () => {
  const f = fixture();
  const first = await f.create(), second = await f.create();
  f.files.set(f.store.ownedUri(first, 'manifest.json'), 'unreadable');
  await f.finish(second.recordingId);
  const audio = f.store.audioUri(f.store.get(second.recordingId)!);
  f.files.set(audio, 'damaged');
  const again = new VoiceTakeStore(f.io);
  await again.setScope({...scope, credentialId:'other'});
  await expect(again.discardHeld()).rejects.toThrow('recovery_failed');
  expect(again.snapshot().heldCount).toBe(1);
  expect(f.files.has(audio)).toBe(false);
});
