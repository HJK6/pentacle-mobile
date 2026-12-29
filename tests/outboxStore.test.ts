import { OutboxStore, type OutboxEntry, type ThreadIntentEntry, type ThreadOutboxIntent } from '../src/services/outboxStore';
import { disk } from './helpers/threadDisk';
import { ThreadSendCoordinator, type ThreadReadStatus, type ThreadAdmission } from '../src/services/threadSendCoordinator';
const scope = {
  serverIdentity: 'wss://synthetic.invalid/ws',
  credentialId: 'operator-a',
};
const text = {
  kind: 'text' as const,
  id: 'send-1',
  createdAt: 1000,
  streamId: 'hosta:chat',
  frame: {
    type: 'send',
    request_id: 'send-1',
    optimistic_id: 'opt-1',
    host: 'hosta',
    session_name: 'chat',
    text: 'Synthetic message',
  },
};

test('an interrupted retry resumes after restart with a fresh predecessor proof and the original successor frame', async () => {
  const f = disk(), original = { threadId: 'thread-a', requestId: 'original', input: 'Saved input', expectedLead: { stream_id: 'fixture:lead', generation: 'g1' } };
  const initial = new OutboxStore(f.io); await initial.setScope(scope);
  await initial.prepareThreadIntent(original); await initial.beginThreadDispatch('original', 'thread-a');
  await initial.recordThreadDelivery('original', 'thread-a', 'not_delivered', 'route-a');
  const proof = { threadId: 'thread-a', originalRequestId: 'original', readRequestId: 'old-read', state: 'not_delivered', dispatchId: 'route-a' };
  const successor = await initial.prepareThreadRetry('original', 'successor', proof);
  const restarted = new OutboxStore(f.io); await restarted.setScope(scope);
  await restarted.restoreThreadIntentDraft('thread-a', 'successor', 'resume-revision');
  const frames: Record<string, unknown>[] = [];
  const transport = jest.fn(async (frame: Record<string, unknown>) => { frames.push(frame); return frame.type === 'thread_ledger.thread.append.status' ? { ...proof, readRequestId: frame.request_id } : { threadId: 'thread-a', requestId: 'successor', state: 'admitted', dispatchId: 'route-b' }; });
  const engine = new ThreadSendCoordinator({ outbox: restarted, transport, isScopeAuthorized: () => true, isTargetCurrent: () => true, newReadRequestId: () => 'fresh-read', decodeStatus: (raw) => raw as ThreadReadStatus, decodeAdmission: (raw) => raw as ThreadAdmission });
  const consume = jest.fn(async () => {
    expect(frames).toHaveLength(1);
    expect(restarted.snapshot().threadIntents.find((item) => item.intent.requestId === 'successor')?.transportStarted).toBeFalsy();
    return restarted.clearThreadDraftIfRevision('thread-a', 'resume-revision', 'successor');
  });
  await engine.resumeUnstarted(successor.intent, undefined, consume);
  expect(consume).toHaveBeenCalledTimes(1);
  expect(restarted.snapshot().threadDrafts['thread-a']).toBe('');
  expect(frames).toHaveLength(2);
  expect(frames[0]).toMatchObject({ type: 'thread_ledger.thread.append.status', original_request_id: 'original', request_id: 'fresh-read' });
  expect(frames[1]).toMatchObject({ type: 'thread_ledger.thread.append.v1', thread_id: 'thread-a', request_id: 'successor', retry_of: 'original', input: 'Saved input', expected_lead: original.expectedLead });
});

test.each(['unknown', 'changed-revision', 'stale-target'] as const)('interrupted retry with %s preserves draft and successor claim', async (condition) => {
  const f = disk(), original = { threadId: 'thread-a', requestId: 'original', input: 'Saved input', expectedLead: { stream_id: 'fixture:lead', generation: 'g1' } };
  const first = new OutboxStore(f.io); await first.setScope(scope);
  await first.prepareThreadIntent(original); await first.beginThreadDispatch('original', 'thread-a');
  await first.recordThreadDelivery('original', 'thread-a', 'not_delivered', 'route-a');
  const proof = { threadId: 'thread-a', originalRequestId: 'original', readRequestId: 'old-read', state: 'not_delivered', dispatchId: 'route-a' };
  const successor = await first.prepareThreadRetry('original', 'successor', proof);
  const store = new OutboxStore(f.io); await store.setScope(scope);
  await store.restoreThreadIntentDraft('thread-a', 'successor', 'resume-revision');
  let targetCurrent = true;
  const transport = jest.fn(async (frame: Record<string, unknown>) => {
    if (condition === 'stale-target') targetCurrent = false;
    if (condition === 'changed-revision') await store.setThreadDraft('thread-a', 'Newer edit', 'newer-revision');
    return { ...proof, readRequestId: frame.request_id, ...(condition === 'unknown' ? { state: 'unknown', dispatchId: null } : {}) };
  });
  const engine = new ThreadSendCoordinator({ outbox: store, transport, isScopeAuthorized: () => true, isTargetCurrent: () => targetCurrent, newReadRequestId: () => 'fresh-read', decodeStatus: (raw) => raw as ThreadReadStatus, decodeAdmission: (raw) => raw as ThreadAdmission });
  const consume = jest.fn(() => store.clearThreadDraftIfRevision('thread-a', 'resume-revision', 'successor'));
  await expect(engine.resumeUnstarted(successor.intent, undefined, consume)).rejects.toThrow();
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0][0]).toMatchObject({ type: 'thread_ledger.thread.append.status', original_request_id: 'original' });
  expect(store.snapshot().threadIntents.find((item) => item.intent.requestId === 'successor')?.transportStarted).toBeFalsy();
  expect(store.snapshot().threadDrafts['thread-a']).toBe(condition === 'changed-revision' ? 'Newer edit' : 'Saved input');
  if (condition !== 'changed-revision') expect(consume).not.toHaveBeenCalled();
});
test('U9 atomic outbox write restores exact identities and drafts after process death', async () => {
  const f = disk(),
    s = new OutboxStore(f.io);
  await s.setScope(scope);
  await s.put(text);
  await s.setDraft('hosta:chat', 'Synthetic draft');
  const fresh = new OutboxStore(f.io);
  await fresh.setScope(scope);
  expect(fresh.snapshot().entries).toEqual([expect.objectContaining(text)]);
  expect(fresh.snapshot().drafts['hosta:chat']).toBe('Synthetic draft');
  await fresh.remove(text.id);
  const again = new OutboxStore(f.io);
  await again.setScope(scope);
  expect(again.snapshot().entries).toEqual([]);
});
test('U9 authority switches hide and retain entries and drafts; discard held deletes only the selected scope', async () => {
  const f = disk(),
    s = new OutboxStore(f.io);
  await s.setScope(scope);
  await s.put(text);
  await s.setDraft('hosta:chat', 'draft');
  await s.setScope({ ...scope, credentialId: 'operator-b' });
  expect(s.snapshot()).toMatchObject({ entries: [], drafts: {}, heldCount: 2 });
  await s.setScope({ ...scope, serverIdentity: 'wss://other.invalid/ws' });
  expect(s.snapshot().entries).toEqual([]);
  await s.setScope(scope);
  expect(s.snapshot().entries).toHaveLength(1);
  await s.setScope(null);
  await s.discardHeld();
  await s.setScope(scope);
  expect(s.snapshot().entries).toEqual([]);
});
test('U12 photo copies are owned and removed only after a durable tombstone', async () => {
  const f = disk(),
    s = new OutboxStore(f.io);
  await s.setScope(scope);
  f.files.set('file:///picker/image.jpg', 'bytes');
  const p = await s.putPhoto(
    {
      ...text,
      kind: 'photo',
      id: 'photo-1',
      operationId: '123e4567-e89b-42d3-a456-000000000001',
      originGeneration: 'generation-1',
      committed: false,
      uploaded: [],
      attachments: [],
    },
    [
      {
        uri: 'file:///picker/image.jpg',
        bytes: 5,
        mimeType: 'image/jpeg',
        fileName: 'image.jpg',
        width: 2,
        height: 2,
      },
    ],
  );
  expect(f.files.get(p.attachments[0].staged_path)).toBe('bytes');
  f.files.delete('file:///picker/image.jpg');
  const fresh = new OutboxStore(f.io);
  await fresh.setScope(scope);
  expect(fresh.get(p.id)).toEqual(p);
  await fresh.remove(p.id);
  expect(f.files.has(p.attachments[0].staged_path)).toBe(false);
});
test('U9 cap refusal preserves draft, source assets and all unlanded entries before any wire attempt', async () => {
  const f = disk(),
    s = new OutboxStore(f.io);
  await s.setScope(scope);
  await s.setDraft('hosta:chat', 'keep');
  f.files.set('file:///picker/image.jpg', 'bytes');
  const stat = f.io.stat;
  f.io.stat = async (p) =>
    p.endsWith('image.jpg')
      ? { exists: true, size: 4 * 1024 * 1024 }
      : p.endsWith('.asset')
        ? { exists: true, size: 60 * 1024 * 1024 }
        : stat(p);
  // Count retained orphan bytes too: interrupted staging cannot bypass the cap.
  await f.io.mkdir(f.io.root + 'orphan/');
  f.files.set(f.io.root + 'orphan/image.asset', 'retained');
  await expect(
    s.putPhoto(
      {
        ...text,
        kind: 'photo',
        id: 'photo-1',
        operationId: 'op',
        originGeneration: 'g',
        committed: false,
        uploaded: [],
        attachments: [],
      },
      Array.from({ length: 5 }, () => ({
        uri: 'file:///picker/image.jpg',
        bytes: 4 * 1024 * 1024,
        mimeType: 'image/jpeg',
        fileName: 'image.jpg',
        width: 2,
        height: 2,
      })),
    ),
  ).rejects.toMatchObject({ code: 'storage_full' });
  expect(s.snapshot().drafts['hosta:chat']).toBe('keep');
  expect(f.files.get('file:///picker/image.jpg')).toBe('bytes');
});

test('U9 a fully typed draft survives kill 500ms later without draining obsolete keystroke writes', async () => {
  jest.useFakeTimers();
  const f = disk(), store = new OutboxStore(f.io);
  await store.setScope(scope);
  const write = f.io.write;
  let killed = false;
  f.io.write = async (path, value) => {
    // Only the filesystem boundary is delayed. Every keystroke reaches the real store.
    await new Promise(resolve => setTimeout(resolve, 12));
    if (killed) throw new Error('process killed');
    await write(path, value);
  };
  const complete = 'TEST P2 T2 retained draft ACKdrop';
  const pending: Promise<unknown>[] = [];
  try {
    for (let end = 1; end <= complete.length; end++) {
      pending.push(store.setDraft('hosta:chat', complete.slice(0, end)).catch(() => undefined));
    }
    // Same bounded post-typing interval as the configured RED. No flush/await of saves.
    await jest.advanceTimersByTimeAsync(500);
    killed = true;
    const persisted = new Map(f.files), directories = new Set(f.dirs);
    await jest.runAllTimersAsync();
    await Promise.all(pending);
    const relaunched = disk();
    persisted.forEach((value, path) => relaunched.files.set(path, value));
    directories.forEach(path => relaunched.dirs.add(path));
    const recovered = new OutboxStore(relaunched.io);
    await recovered.setScope(scope);
    expect(recovered.snapshot().drafts['hosta:chat']).toBe(complete);
  } finally {
    jest.useRealTimers();
  }
});

test.each(['The latest edit', ''])('U9 an edit during an in-flight save retains the latest value %j', async latest => {
  const f = disk(), store = new OutboxStore(f.io);
  await store.setScope(scope);
  const write = f.io.write;
  let release!: () => void, entered!: () => void;
  const held = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  let first = true;
  f.io.write = async (path, value) => {
    if (first) { first = false; entered(); await gate; }
    await write(path, value);
  };
  const saving = store.setDraft('hosta:chat', 'Obsolete prefix');
  await held;
  const editing = store.setDraft('hosta:chat', latest);
  release();
  await Promise.all([saving, editing]);
  const recovered = new OutboxStore(f.io);
  await recovered.setScope(scope);
  expect(recovered.snapshot().drafts['hosta:chat']).toBe(latest);
});

test('U9 pending edits never cross the credential scope while an older save completes', async () => {
  const f = disk(), store = new OutboxStore(f.io);
  await store.setScope(scope);
  const write = f.io.write;
  let release!: () => void, entered!: () => void;
  const held = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  let first = true;
  f.io.write = async (path, value) => {
    if (first) { first = false; entered(); await gate; }
    await write(path, value);
  };
  const saving = store.setDraft('hosta:chat', 'Old account');
  await held;
  const editing = store.setDraft('hosta:chat', 'Old account tail').catch(() => undefined);
  const other = { ...scope, credentialId: 'operator-b' };
  await store.setScope(other);
  await store.setDraft('hosta:chat', 'Other account');
  release();
  await Promise.all([saving, editing]);
  const recovered = new OutboxStore(f.io);
  await recovered.setScope(other);
  expect(recovered.snapshot().drafts['hosta:chat']).toBe('Other account');
  await recovered.setScope(scope);
  expect(recovered.snapshot().drafts['hosta:chat']).toBe('Old account');
});

test('thread drafts and immutable intents restore only under the original credential and thread', async () => {
  const f = disk(), store = new OutboxStore(f.io);
  const intent = { threadId: 'thread-a', requestId: 'intent-a', input: 'First line\n  second', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } };
  await store.setScope(scope);
  await store.setThreadDraft('thread-a', 'Draft A');
  await store.setThreadDraft('thread-b', 'Draft B');
  await store.prepareThreadIntent(intent);
  const reopened = new OutboxStore(f.io);
  await reopened.setScope(scope);
  expect(reopened.snapshot().threadDrafts).toEqual({ 'thread-a': 'Draft A', 'thread-b': 'Draft B' });
  expect(reopened.snapshot().threadIntents).toEqual([expect.objectContaining({ intent })]);
  expect(reopened.snapshot().entries).toEqual([]);
  expect(reopened.snapshot().drafts).toEqual({});
  await reopened.setScope({ ...scope, credentialId: 'operator-b' });
  expect(reopened.snapshot().threadDrafts).toEqual({});
  expect(reopened.snapshot().threadIntents).toEqual([]);
  expect(reopened.snapshot().heldCount).toBe(0);
  await reopened.discardHeld();
  await reopened.setScope(scope);
  expect(reopened.snapshot().threadDrafts['thread-a']).toBe('Draft A');
  expect(reopened.snapshot().threadIntents).toHaveLength(1);
  await reopened.setScope(null);
  expect(reopened.snapshot().threadDrafts).toEqual({});
});

test('duplicate thread intent must preserve the exact request, body, thread and lead', async () => {
  const f = disk(), store = new OutboxStore(f.io);
  const intent = { threadId: 'thread-a', requestId: 'intent-a', input: 'Original\n body', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } };
  await store.setScope(scope);
  const first = await store.prepareThreadIntent(intent);
  expect(await store.prepareThreadIntent({ ...intent, expectedLead: { ...intent.expectedLead } })).toEqual(first);
  for (const changed of [
    { ...intent, input: 'Changed' }, { ...intent, threadId: 'thread-b' },
    { ...intent, expectedLead: { ...intent.expectedLead, generation: 'generation-b' } },
  ]) await expect(store.prepareThreadIntent(changed)).rejects.toThrow('Thread intent conflict');
  expect(store.snapshot().threadIntents).toHaveLength(1);
  expect(store.snapshot().threadIntents[0].intent).toEqual(intent);
});

test('failed durable intent write retains the original draft and never restores an intent', async () => {
  const f = disk(), store = new OutboxStore(f.io);
  const intent = { threadId: 'thread-a', requestId: 'intent-a', input: 'Keep draft', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } };
  await store.setScope(scope);
  await store.setThreadDraft('thread-a', 'Keep draft');
  const write = f.io.write;
  f.io.write = async (path, value) => { if (path.includes('thread-intent-') && path.endsWith('/manifest.tmp.json')) throw new Error('disk unavailable'); return write(path, value); };
  await expect(store.prepareThreadIntent(intent)).rejects.toThrow();
  expect(store.snapshot().threadDrafts['thread-a']).toBe('Keep draft');
  expect(store.snapshot().threadIntents).toEqual([]);
  const reopened = new OutboxStore(f.io);
  await reopened.setScope(scope);
  expect(reopened.snapshot().threadDrafts['thread-a']).toBe('Keep draft');
  expect(reopened.snapshot().threadIntents).toEqual([]);
});

test('only explicit confirmed non-delivery permits one scoped immutable successor', async () => {
  const f = disk(), store = new OutboxStore(f.io);
  const intent = { threadId: 'thread-a', requestId: 'intent-a', input: 'Original\n body', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } };
  await store.setScope(scope);
  await store.prepareThreadIntent(intent);
  const proof = { threadId: 'thread-a', originalRequestId: 'intent-a', readRequestId: 'read-a', state: 'not_delivered', dispatchId: 'route-a' };
  await expect(store.prepareThreadRetry('intent-a', 'retry-a', { ...proof, state: 'unknown' })).rejects.toThrow();
  await expect(store.prepareThreadRetry('intent-a', 'retry-a', { ...proof, threadId: 'thread-b' })).rejects.toThrow();
  await expect(store.prepareThreadIntent({ ...intent, requestId: 'retry-direct', retryOf: 'intent-a' })).rejects.toThrow();
  await expect(store.prepareThreadRetry('intent-a', 'retry-a', proof)).rejects.toThrow();
  await store.beginThreadDispatch('intent-a', 'thread-a');
  await store.recordThreadDelivery('intent-a', 'thread-a', 'not_delivered', 'route-a');
  const [first, second] = await Promise.all([store.prepareThreadRetry('intent-a', 'retry-a', proof), store.prepareThreadRetry('intent-a', 'retry-b', proof)]);
  expect(second).toEqual(first);
  expect(first.intent).toEqual({ ...intent, requestId: 'retry-a', retryOf: 'intent-a' });
  const claims = await Promise.all([store.beginThreadDispatch(first.intent.requestId, 'thread-a'), store.beginThreadDispatch(second.intent.requestId, 'thread-a')]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  const reopened = new OutboxStore(f.io);
  await reopened.setScope(scope);
  expect(reopened.snapshot().threadIntents).toHaveLength(2);
  expect(reopened.snapshot().threadIntents.find((entry) => entry.intent.retryOf === 'intent-a')?.intent).toEqual(first.intent);
});

test('scope loss during intent persistence blocks the caller and hides the old scope', async () => {
  const f = disk(), store = new OutboxStore(f.io);
  const intent = { threadId: 'thread-a', requestId: 'intent-a', input: 'Private input', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } };
  await store.setScope(scope);
  const write = f.io.write;
  let release!: () => void, started!: () => void;
  const paused = new Promise<void>((resolve) => { release = resolve; });
  const entered = new Promise<void>((resolve) => { started = resolve; });
  f.io.write = async (path, value) => { if (path.includes('thread-intent-') && path.endsWith('/manifest.tmp.json')) { started(); await paused; } return write(path, value); };
  const pending = store.prepareThreadIntent(intent);
  await entered;
  await store.setScope({ ...scope, credentialId: 'operator-b' });
  release();
  await expect(pending).rejects.toMatchObject({ code: 'auth_needed' });
  expect(store.snapshot().threadIntents).toEqual([]);
  await store.setScope(scope);
  expect(store.snapshot().threadIntents[0].intent).toEqual(intent);
});


test('unknown stays pending and delivery evidence cannot regress or cross a thread', async () => {
  const f = disk(), store = new OutboxStore(f.io);
  const intent = { threadId: 'thread-a', requestId: 'intent-a', input: 'Original', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } };
  await store.setScope(scope);
  await store.prepareThreadIntent(intent);
  expect((await store.recordThreadDelivery('intent-a', 'thread-a', 'unknown', null)).state).toBeUndefined();
  await expect(store.recordThreadDelivery('intent-a', 'thread-b', 'admitted', 'route-a')).rejects.toThrow();
  await store.beginThreadDispatch('intent-a', 'thread-a');
  await store.recordThreadDelivery('intent-a', 'thread-a', 'admitted', 'route-a');
  await store.recordThreadDelivery('intent-a', 'thread-a', 'delivered', 'route-a');
  expect((await store.recordThreadDelivery('intent-a', 'thread-a', 'admitted', 'route-a')).state).toBe('delivered');
  await expect(store.recordThreadDelivery('intent-a', 'thread-a', 'not_delivered', 'route-a')).rejects.toThrow();
  await expect(store.recordThreadDelivery('intent-a', 'thread-a', 'answered', 'route-b')).rejects.toThrow();
  await store.recordThreadDelivery('intent-a', 'thread-a', 'answered', 'route-a');
  const reopened = new OutboxStore(f.io);
  await reopened.setScope(scope);
  expect(reopened.snapshot().threadIntents[0]).toMatchObject({ state: 'answered', dispatchId: 'route-a', intent });
});

test('racing uses of one request ID cannot overwrite an admitted thread intent', async () => {
  const f = disk(), store = new OutboxStore(f.io);
  const intent = { threadId: 'thread-a', requestId: 'intent-a', input: 'First body', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } };
  await store.setScope(scope);
  const [first, second] = await Promise.allSettled([store.prepareThreadIntent(intent), store.prepareThreadIntent({ ...intent, input: 'Changed body' })]);
  expect(first.status).toBe('fulfilled');
  expect(second.status).toBe('rejected');
  expect(store.snapshot().threadIntents).toHaveLength(1);
  expect(store.snapshot().threadIntents[0].intent).toEqual(intent);
});


test('only one durable transport claim is possible across concurrent calls and restart', async () => {
  const f = disk(), store = new OutboxStore(f.io);
  const intent = { threadId: 'thread-a', requestId: 'intent-a', input: 'Once', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } };
  await store.setScope(scope);
  await store.prepareThreadIntent(intent);
  const claims = await Promise.all([store.beginThreadDispatch('intent-a', 'thread-a'), store.beginThreadDispatch('intent-a', 'thread-a')]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  const reopened = new OutboxStore(f.io);
  await reopened.setScope(scope);
  expect(reopened.snapshot().threadIntents[0].transportStarted).toBe(true);
  expect(await reopened.beginThreadDispatch('intent-a', 'thread-a')).toBeNull();
  await expect(reopened.beginThreadDispatch('intent-a', 'thread-b')).rejects.toThrow();
});

test('one automatic resubmit per request after a revision race survives a restart', async () => {
  const f = disk(), store = new OutboxStore(f.io);
  const intent: ThreadOutboxIntent = { protocol: 'composite_v2', threadId: 'thread-a', requestId: 'intent-a', input: 'Race',
    closedDecision: { route: 'reopen', expected_revision: 'rev' } };
  const automatic = (revision?: string) => ({ resumeRefused: true, automatic: true, stillCurrent: () => true,
    decision: revision ? { route: 'reopen' as const, expected_revision: revision } : undefined });
  await store.setScope(scope);
  await store.prepareThreadIntent(intent);
  await store.beginThreadDispatch('intent-a', 'thread-a');
  await store.recordThreadRefusal('intent-a', 'thread-a', 'thread_revision_conflict');
  const claim = await store.beginThreadDispatch('intent-a', 'thread-a', automatic('rev2'));
  expect(claim).toMatchObject({ transportStarted: true, autoResubmitted: true,
    intent: { ...intent, closedDecision: { route: 'reopen', expected_revision: 'rev2' } } });
  expect(claim?.refusalCode).toBeUndefined();
  await store.recordThreadRefusal('intent-a', 'thread-a', 'thread_revision_conflict');
  const reopened = new OutboxStore(f.io); await reopened.setScope(scope);
  expect(reopened.snapshot().threadIntents[0]).toMatchObject({ autoResubmitted: true, refusalCode: 'thread_revision_conflict' });
  expect(await reopened.beginThreadDispatch('intent-a', 'thread-a', automatic())).toBeNull();
  // The author's own Resume still claims it again, and the spent resubmit stays spent.
  const resumed = await reopened.beginThreadDispatch('intent-a', 'thread-a', { ...automatic(), automatic: false });
  expect(resumed).toMatchObject({ autoResubmitted: true, intent: { requestId: 'intent-a', input: 'Race' } });
  expect(resumed?.intent.closedDecision).toBeUndefined();
});

test.each(['thread_evolution_disabled', 'thread_transition_invalid'])('no automatic resubmit follows %s', async code => {
  const f = disk(), store = new OutboxStore(f.io);
  await store.setScope(scope);
  await store.prepareThreadIntent({ protocol: 'composite_v2', threadId: 'thread-a', requestId: 'intent-a', input: 'Refused',
    closedDecision: { route: 'reopen', expected_revision: 'rev' } });
  await store.beginThreadDispatch('intent-a', 'thread-a');
  await store.recordThreadRefusal('intent-a', 'thread-a', code as 'thread_evolution_disabled');
  expect(await store.beginThreadDispatch('intent-a', 'thread-a', { resumeRefused: true, automatic: true, stillCurrent: () => true,
    decision: { route: 'reopen', expected_revision: 'rev2' } })).toBeNull();
  expect(store.snapshot().threadIntents[0]).toMatchObject({ refusalCode: code, intent: { closedDecision: { expected_revision: 'rev' } } });
});

test('two explicit sends keep independent durable IDs and exact bodies', async () => {
  const f = disk(), store = new OutboxStore(f.io);
  const first = { threadId: 'thread-a', requestId: 'intent-a', input: 'One', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } };
  const second = { ...first, requestId: 'intent-b', input: 'Two\n lines' };
  await store.setScope(scope);
  await Promise.all([store.prepareThreadIntent(first), store.prepareThreadIntent(second)]);
  expect((await store.beginThreadDispatch('intent-a', 'thread-a'))?.intent).toEqual(first);
  expect((await store.beginThreadDispatch('intent-b', 'thread-a'))?.intent).toEqual(second);
  expect(store.snapshot().threadIntents.map((entry) => entry.intent.requestId).sort()).toEqual(['intent-a', 'intent-b']);
});


test('a delivered terminal failure is never eligible for an unsent retry', async () => {
  const f = disk(), store = new OutboxStore(f.io);
  const intent = { threadId: 'thread-a', requestId: 'intent-a', input: 'Original', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } };
  await store.setScope(scope);
  await store.prepareThreadIntent(intent);
  await store.beginThreadDispatch('intent-a', 'thread-a');
  await store.recordThreadDelivery('intent-a', 'thread-a', 'failed_after_delivery', 'route-a');
  await expect(store.prepareThreadRetry('intent-a', 'retry-a', { threadId: 'thread-a', originalRequestId: 'intent-a', readRequestId: 'read-a', state: 'not_delivered', dispatchId: 'route-a' })).rejects.toThrow();
  expect(store.snapshot().threadIntents).toHaveLength(1);
});

test('racing different dispatch IDs pin only the first confirmed route', async () => {
  const f = disk(), store = new OutboxStore(f.io);
  const intent = { threadId: 'thread-a', requestId: 'intent-a', input: 'Original', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } };
  await store.setScope(scope);
  await store.prepareThreadIntent(intent);
  await store.beginThreadDispatch('intent-a', 'thread-a');
  const [first, second] = await Promise.allSettled([
    store.recordThreadDelivery('intent-a', 'thread-a', 'admitted', 'route-a'),
    store.recordThreadDelivery('intent-a', 'thread-a', 'delivered', 'route-b'),
  ]);
  expect(first.status).toBe('fulfilled');
  expect(second.status).toBe('rejected');
  await expect(store.recordThreadDelivery('intent-a', 'thread-a', 'unknown', 'route-b')).rejects.toThrow();
  const reopened = new OutboxStore(f.io);
  await reopened.setScope(scope);
  expect(reopened.snapshot().threadIntents[0]).toMatchObject({ state: 'admitted', dispatchId: 'route-a' });
});

test('submitted draft revisions survive restart and never clear a newer identical edit', async () => {
  const f = disk(), store = new OutboxStore(f.io);
  await store.setScope(scope);
  await store.setThreadDraft('thread-a', 'Same text', 'revision-a');
  await store.prepareThreadIntent({ threadId: 'thread-a', requestId: 'intent-revision', input: 'Same text', draftRevision: 'revision-a', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } });
  await store.setThreadDraft('thread-a', 'Same text', 'revision-b');
  expect(await store.clearThreadDraftIfRevision('thread-a', 'revision-a')).toBe(false);
  const reopened = new OutboxStore(f.io); await reopened.setScope(scope);
  expect(reopened.snapshot().threadDrafts['thread-a']).toBe('Same text');
  expect(reopened.snapshot().threadDraftRevisions['thread-a']).toBe('revision-b');
  expect(reopened.snapshot().threadIntents[0].intent.draftRevision).toBe('revision-a');
});

test('correlated pre-admission refusal is durable and never becomes a delivery receipt', async () => {
  const f = disk(), store = new OutboxStore(f.io); await store.setScope(scope);
  const intent = { threadId: 'thread-a', requestId: 'refused-a', input: 'Original', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } };
  await store.prepareThreadIntent(intent); await store.beginThreadDispatch(intent.requestId, intent.threadId);
  await store.recordThreadRefusal(intent.requestId, intent.threadId, 'thread_public_append_stale_lead');
  await expect(store.recordThreadDelivery(intent.requestId, intent.threadId, 'admitted', 'dispatch-a')).rejects.toThrow();
  const reopened = new OutboxStore(f.io); await reopened.setScope(scope);
  expect(reopened.snapshot().threadIntents[0]).toMatchObject({ refusalCode: 'thread_public_append_stale_lead', intent });
  expect(await reopened.beginThreadDispatch(intent.requestId, intent.threadId)).toBeNull();
});

test('a final recorded before the admission receipt is never regressed by the later receipt', async () => {
  const f = disk(), store = new OutboxStore(f.io); await store.setScope(scope);
  const intent = { threadId: 'thread-a', requestId: 'final-first', input: 'Original', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } };
  await store.prepareThreadIntent(intent); await store.beginThreadDispatch(intent.requestId, intent.threadId);
  await store.recordThreadDelivery(intent.requestId, intent.threadId, 'answered', 'dispatch-a');
  const receipt = await store.recordThreadDelivery(intent.requestId, intent.threadId, 'admitted', 'dispatch-a');
  expect(receipt.state).toBe('answered');
  expect(store.snapshot().threadIntents[0].state).toBe('answered');
});

test('a newer edit racing an in-flight revision clear remains durable', async () => {
  const f = disk(), store = new OutboxStore(f.io); await store.setScope(scope);
  await store.setThreadDraft('thread-a', 'Original', 'revision-a');
  const write = f.io.write;
  let release!: () => void, entered!: () => void;
  const held = new Promise<void>((resolve) => { entered = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let first = true;
  f.io.write = async (path, value) => {
    if (first && path.endsWith('/manifest.tmp.json') && JSON.parse(value).revision === 'cleared-revision-a') { first = false; entered(); await gate; }
    await write(path, value);
  };
  const clearing = store.clearThreadDraftIfRevision('thread-a', 'revision-a');
  await held;
  const editing = store.setThreadDraft('thread-a', 'Original', 'revision-b');
  release(); await Promise.all([clearing, editing]);
  const reopened = new OutboxStore(f.io); await reopened.setScope(scope);
  expect(reopened.snapshot().threadDrafts['thread-a']).toBe('Original');
  expect(reopened.snapshot().threadDraftRevisions['thread-a']).toBe('revision-b');
});

test('Resume restores a saved unstarted turn locally and preserves the association across restart', async () => {
  const f = disk(), store = new OutboxStore(f.io); await store.setScope(scope);
  const intent = { threadId: 'thread-a', requestId: 'resume-a', input: 'Exact\n original', draftRevision: 'revision-a', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } };
  await store.setThreadDraft(intent.threadId, intent.input, intent.draftRevision);
  await store.prepareThreadIntent(intent);
  expect(await store.clearThreadDraftIfRevision(intent.threadId, intent.draftRevision)).toBe(true);
  expect(await store.restoreThreadIntentDraft(intent.threadId, intent.requestId, 'revision-resumed')).toBe(true);
  expect(await store.clearThreadDraftIfRevision(intent.threadId, 'revision-resumed')).toBe(false);
  const reopened = new OutboxStore(f.io); await reopened.setScope(scope);
  expect(reopened.snapshot().threadDrafts['thread-a']).toBe(intent.input);
  expect(reopened.snapshot().threadDraftResumeIds['thread-a']).toBe(intent.requestId);
  expect(reopened.snapshot().threadIntents[0].transportStarted).toBeUndefined();
  expect(await reopened.clearThreadDraftIfRevision(intent.threadId, 'revision-resumed', intent.requestId)).toBe(true);
  expect(reopened.snapshot().threadIntents[0].intent).toEqual(intent);
});

test('Resume does not replace a newer draft, including an intentional empty edit', async () => {
  const f = disk(), store = new OutboxStore(f.io); await store.setScope(scope);
  const intent = { threadId: 'thread-a', requestId: 'resume-newer', input: 'Original', draftRevision: 'revision-a', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } };
  await store.prepareThreadIntent(intent);
  await store.setThreadDraft(intent.threadId, 'Newer text', 'revision-b');
  expect(await store.restoreThreadIntentDraft(intent.threadId, intent.requestId, 'restore-a')).toBe(false);
  await store.setThreadDraft(intent.threadId, '', 'revision-c');
  expect(await store.restoreThreadIntentDraft(intent.threadId, intent.requestId, 'restore-b')).toBe(false);
  expect(store.snapshot().threadDraftRevisions[intent.threadId]).toBe('revision-c');
});

test('a durable V2 request cannot change its body, thread, protocol or dispatch after restart', async () => {
  const { io } = disk();
  const first = new OutboxStore(io);
  await first.setScope(scope);
  const intent = { protocol: 'composite_v2' as const, threadId: 'thread-a', requestId: 'fixed-id', input: 'Exact\n  text' };
  await first.prepareThreadIntent(intent);
  await first.beginThreadDispatch(intent.requestId, intent.threadId);
  await first.recordThreadDelivery(intent.requestId, intent.threadId, 'saved', 'route');
  const next = new OutboxStore(io);
  await next.setScope(scope);
  await expect(next.prepareThreadIntent({ ...intent, input: 'Edited' })).rejects.toThrow('intent conflict');
  await expect(next.prepareThreadIntent({ ...intent, threadId: 'thread-b' })).rejects.toThrow('intent conflict');
  await expect(next.prepareThreadIntent({ ...intent, protocol: undefined, expectedLead: { stream_id: 'lead', generation: 'g1' } })).rejects.toThrow('intent conflict');
  await expect(next.recordThreadDelivery('fixed-id', 'thread-a', 'not_delivered', 'route')).rejects.toThrow('Invalid thread status');
  await expect(next.recordThreadDelivery('fixed-id', 'thread-a', 'answered', 'other')).rejects.toThrow('dispatch conflict');
  expect(await next.beginThreadDispatch('fixed-id', 'thread-a')).toBeNull();
  expect(next.snapshot().threadIntents).toEqual([expect.objectContaining({ intent, state: 'saved', dispatchId: 'route' })]);
  expect(next.snapshot().entries).toHaveLength(0);
});

test('a sent message of an earlier version clears the words it left under the agent', async () => {
  const {io} = disk();
  const store = new OutboxStore(io);
  await store.setScope(scope);
  const registration = {threadId:'thread-a', streamId:text.streamId, generation:'agent-1'};
  await store.setDraft(text.streamId, text.frame.text);
  await store.put({...text, registration, originGeneration:registration.generation, draftRevision:store.draftRevision(text.streamId)});
  const restart = new OutboxStore(io);
  await restart.setScope(scope);
  expect(restart.snapshot().drafts[text.streamId]).toBe('');
});

test.each([[false,false],[false,true],[true,false],[true,true]])('registered restart consumes only its exact revision (retyped %s, addressed %s)', async (retyped,addressed) => {
  const {io} = disk();
  const store = new OutboxStore(io);
  await store.setScope(scope);
  const registration = {threadId:'thread-a', streamId:text.streamId, generation:'agent-1', ...(addressed && {addressed:true as const})};
  const key = require('../src/services/threadSendProtocol').registeredDraftKey(registration);
  if (addressed) await store.setDraft(text.streamId,'Independent thread draft');
  await store.setDraft(key, text.frame.text);
  await store.put({...text, registration, originGeneration:registration.generation, draftRevision:store.draftRevision(key)});
  if (retyped) await store.setDraft(key, text.frame.text);
  const restart = new OutboxStore(io);
  await restart.setScope(scope);
  expect(restart.snapshot().entries).toMatchObject([{id:text.id, registration}]);
  expect(restart.snapshot().drafts[key]).toBe(retyped ? text.frame.text : '');
  await restart.remove(text.id);
  const settled = new OutboxStore(io);
  await settled.setScope(scope);
  expect(settled.snapshot().drafts[key]).toBe(retyped ? text.frame.text : '');
  if (addressed) expect(settled.snapshot().drafts[text.streamId]).toBe('Independent thread draft');
});

describe('submitted words stay beside the draft until the outgoing record is durable', () => {
  // A cold start reads a copy, so its own recovery writes never reach the running store's disk.
  const restart = async (f: ReturnType<typeof disk>, as = scope) => {
    const copy = disk();
    f.files.forEach((value, path) => copy.files.set(path, value));
    f.dirs.forEach(path => copy.dirs.add(path));
    const cold = new OutboxStore(copy.io);
    await cold.setScope(as);
    return cold.snapshot();
  };
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));
  const send = (store: OutboxStore, id: string, body: string, draftRevision?: string) =>
    store.put({...text, id, frame: {...text.frame, request_id: id, optimistic_id: id, text: body}, draftRevision});

  test('a draft writer queued before Send writes the submission with the newest edit', async () => {
    const f = disk(), store = new OutboxStore(f.io);
    await store.setScope(scope);
    const write = f.io.write;
    let release!: () => void, entered!: () => void;
    const held = new Promise<void>(resolve => { entered = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    let first = true;
    f.io.write = async (path, value) => {
      if (first) { first = false; entered(); await gate; }
      await write(path, value);
    };
    const saving = store.setDraft('hosta:chat', 'Original');
    await held;
    const queued = store.setDraft('hosta:chat', 'Original words');
    const revision = store.submitDraft('hosta:chat', 'Original words')!;
    const editing = store.setDraft('hosta:chat', 'New words');
    release();
    await Promise.all([saving, queued, editing]);
    expect((await restart(f)).drafts['hosta:chat']).toBe('Original words\n\nNew words');
    await send(store, 'send-a', 'Original words', revision);
    await flush();
    expect(await restart(f)).toMatchObject({drafts: {'hosta:chat': 'New words'}, entries: [{id: 'send-a'}]});
  });

  test('two sends before either is durable return in order ahead of the draft, and only the unsaved one', async () => {
    const f = disk(), store = new OutboxStore(f.io);
    await store.setScope(scope);
    await store.setDraft('hosta:chat', 'First');
    const a = store.submitDraft('hosta:chat', 'First')!;
    await store.setDraft('hosta:chat', 'Second');
    const b = store.submitDraft('hosta:chat', 'Second')!;
    await store.setDraft('hosta:chat', 'Third');
    expect((await restart(f)).drafts['hosta:chat']).toBe('First\n\nSecond\n\nThird');
    await send(store, 'send-b', 'Second', b);
    await flush();
    expect((await restart(f)).drafts['hosta:chat']).toBe('First\n\nThird');
    expect(store.settleSubmitted(b)).toBeUndefined();
    expect(store.settleSubmitted(a)).toEqual({text: 'First\n\nThird', revision: expect.any(String)});
    expect(store.snapshot().draftReturns).toEqual({'hosta:chat': 'First\n\nThird'});
    await flush();
    expect(await restart(f)).toMatchObject({drafts: {'hosta:chat': 'First\n\nThird'}, entries: [{id: 'send-b'}]});
    // A settled submission never comes back and later saves work.
    await store.setDraft('hosta:chat', 'Later');
    expect((await restart(f)).drafts['hosta:chat']).toBe('Later');
  });

  test('a refused first send and a saved second restore only the first across the draft write', async () => {
    const f = disk(), store = new OutboxStore(f.io);
    await store.setScope(scope);
    const key = 'hosta:chat';
    await store.setDraft(key, 'First');
    const first = store.submitDraft(key, 'First')!;
    await store.setDraft(key, 'Second');
    const second = store.submitDraft(key, 'Second')!;
    await store.saveDrafts();
    store.settleSubmitted(first);
    expect((await restart(f)).drafts[key]).toBe('First\n\nSecond');
    const write = f.io.write;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    f.io.write = async (path, value) => {
      if (JSON.parse(value).kind === 'draft') await gate;
      await write(path, value);
    };
    try {
      await send(store, 'send-b', 'Second', second);
      expect((await restart(f)).drafts[key]).toBe('First');
    } finally { release(); }
    await store.saveDrafts();
    expect(await restart(f)).toMatchObject({drafts: {[key]: 'First'}, entries: [{id:'send-b'}]});
  });

  test('an unchanged draft is returned once, and an identical retype after a durable send survives', async () => {
    const f = disk(), store = new OutboxStore(f.io);
    await store.setScope(scope);
    await store.setDraft('hosta:chat', 'Same words');
    const refused = store.submitDraft('hosta:chat', 'Same words')!;
    expect(store.settleSubmitted(refused)).toEqual({text: 'Same words', revision: refused});
    await flush();
    expect((await restart(f)).drafts['hosta:chat']).toBe('Same words');
    const sent = store.submitDraft('hosta:chat', 'Same words')!;
    await send(store, 'send-c', 'Same words', sent);
    await store.setDraft('hosta:chat', '');
    await store.setDraft('hosta:chat', 'Same words');
    expect(await restart(f)).toMatchObject({drafts: {'hosta:chat': 'Same words'}, entries: [{id: 'send-c'}]});
  });

  test('a cold start before the clear drops the copy and clears exactly the consumed ordinary revision', async () => {
    const f = disk(), store = new OutboxStore(f.io);
    await store.setScope(scope);
    await store.setDraft('hosta:chat', 'Only words');
    const revision = store.submitDraft('hosta:chat', 'Only words')!;
    await flush();
    const write = f.io.write;
    let outgoing = false;
    f.io.write = async (path, value) => {
      if (outgoing && JSON.parse(value).kind === 'draft') throw new Error('killed');
      await write(path, value);
      if (JSON.parse(value).kind === 'text' && path.endsWith('/manifest.json')) outgoing = true;
    };
    await send(store, 'send-d', 'Only words', revision);
    await flush();
    expect(JSON.parse([...f.files].find(([p]) => p.includes('/draft-') && p.endsWith('/manifest.json'))![1]).submitted).toHaveLength(1);
    f.io.write = write;
    expect(await restart(f)).toMatchObject({drafts: {'hosta:chat': ''}, entries: [{id: 'send-d'}]});
  });

  test('the outgoing record stays until its drop is saved', async () => {
    const f = disk(), store = new OutboxStore(f.io);
    await store.setScope(scope);
    await store.setDraft('hosta:chat', 'Kept words');
    const revision = store.submitDraft('hosta:chat', 'Kept words')!;
    await flush();
    const write = f.io.write;
    let release!: () => void, outgoing = false;
    const gate = new Promise<void>(resolve => { release = resolve; });
    f.io.write = async (path, value) => {
      if (outgoing && JSON.parse(value).kind === 'draft') await gate;
      await write(path, value);
      if (JSON.parse(value).kind === 'text' && path.endsWith('/manifest.json')) outgoing = true;
    };
    await send(store, 'send-e', 'Kept words', revision);
    const removing = store.remove('send-e');
    await flush();
    expect((await restart(f)).entries).toHaveLength(1);
    release();
    await removing;
    // The draft still held exactly the sent words, so the drop cleared it too.
    expect(await restart(f)).toMatchObject({drafts: {'hosta:chat': ''}, entries: []});
  });

  test('an account change writes nothing under the new account and the old record keeps its words', async () => {
    const f = disk(), store = new OutboxStore(f.io);
    await store.setScope(scope);
    await store.setDraft('hosta:chat', 'Old account words');
    const revision = store.submitDraft('hosta:chat', 'Old account words')!;
    await store.setDraft('hosta:chat', '');
    const other = {...scope, credentialId: 'operator-b'};
    await store.setScope(other);
    expect(store.settleSubmitted(revision)).toBeUndefined();
    await flush();
    expect(await restart(f, other)).toMatchObject({drafts: {}, entries: []});
    expect((await restart(f)).drafts['hosta:chat']).toBe('Old account words');
  });

  test('a thread intent drops its copy before dispatch, and an existing identical intent drops it too', async () => {
    const f = disk(), store = new OutboxStore(f.io);
    await store.setScope(scope);
    const intent = {threadId: 'thread-a', requestId: 'thread-1', input: 'Thread words', draftRevision: 'rev-1', protocol: 'composite_v2' as const};
    await store.setThreadDraft('thread-a', 'Thread words', 'rev-1');
    store.submitThreadDraft('thread-a', 'Thread words', 'rev-1');
    await store.setThreadDraft('thread-a', 'Newer', 'rev-2');
    expect((await restart(f)).threadDrafts['thread-a']).toBe('Thread words\n\nNewer');
    await store.prepareThreadIntent(intent);
    expect(await restart(f)).toMatchObject({threadDrafts: {'thread-a': 'Newer'}, threadIntents: [{intent}]});
    store.submitThreadDraft('thread-a', 'Thread words', 'rev-1');
    await store.prepareThreadIntent(intent);
    expect(store.settleSubmitted('rev-1')).toBeUndefined();
    expect(await restart(f)).toMatchObject({threadDrafts: {'thread-a': 'Newer'}});
  });
});

test('a landed registered send clears its exact draft with the drop before the clear is saved', async () => {
  const f=disk(), store=new OutboxStore(f.io); await store.setScope(scope);
  const registration={threadId:'thread-a',streamId:text.streamId,generation:'agent-1'};
  const key=require('../src/services/threadSendProtocol').registeredDraftKey(registration);
  await store.setDraft(key,'Submitted once');
  const rev=store.submitDraft(key,'Submitted once')!;
  const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
  await flush();
  await store.put({...text,registration,originGeneration:registration.generation,draftRevision:rev,frame:{...text.frame,text:'Submitted once'}});
  await flush();
  const write=f.io.write;
  let held=false,release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  f.io.write=async(path,value)=>{
    const row=JSON.parse(value);
    if(row.kind==='draft'&&row.text===''&&path.endsWith('/manifest.tmp.json')){held=true;await gate;}
    await write(path,value);
  };
  const clear=store.setDraft(key,'');
  try {
    await flush(); expect(held).toBe(true);
    // An ack/echo may retire the outgoing record while the composer clear is still queued.
    void store.remove(text.id);
    await flush();
    const copy=disk();f.files.forEach((v,k)=>copy.files.set(k,v));f.dirs.forEach(k=>copy.dirs.add(k));
    const cold=new OutboxStore(copy.io);await cold.setScope(scope);
    expect(cold.snapshot().drafts[key]).toBe('');
  } finally {release(); await clear;}
});

// Two pre-admission failures have no outgoing row and no Retry owner.
test('two sends that end before any outgoing record return in tap order', async () => {
  const f=disk(), store=new OutboxStore(f.io);await store.setScope(scope);
  await store.setDraft('hosta:chat','First words');
  const first=store.submitDraft('hosta:chat','First words')!;
  await store.setDraft('hosta:chat','Second words');
  const second=store.submitDraft('hosta:chat','Second words')!;
  await store.setDraft('hosta:chat','Newest words');
  store.settleSubmitted(first);
  store.settleSubmitted(second);
  await new Promise(resolve=>setTimeout(resolve,0));
  const cold=new OutboxStore(f.io);await cold.setScope(scope);
  expect(cold.snapshot().drafts['hosta:chat']).toBe('First words\n\nSecond words\n\nNewest words');
});

describe('a cancelled claim stays an unsent reply when its restore write fails', () => {
  const lead = { stream_id: 'fixture:lead', generation: 'g1' };
  const intents = {
    V1: { threadId: 'thread-a', requestId: 'reply-v1', input: 'Original reply', draftRevision: 'rev-v1', expectedLead: lead },
    V2: { threadId: 'thread-a', requestId: 'reply-v2', input: 'Original reply', draftRevision: 'rev-v2', protocol: 'composite_v2' as const },
  };
  const other = { ...scope, credentialId: 'operator-b' };
  // The claim is cancelled at the claim-time check or at the check after the claim returns.
  async function cancelled(protocol: 'V1' | 'V2', point: 'claim' | 'after', failures: number, change: 'target' | 'account' = 'target') {
    const f = disk(), store = new OutboxStore(f.io), intent = intents[protocol];
    await store.setScope(scope);
    let current = true, claimed = false, failing = 0;
    const write = f.io.write;
    f.io.write = async (path, value) => {
      const row = JSON.parse(value);
      if (row.kind === 'thread_intent' && claimed && !row.transportStarted && failing > 0) {
        failing--;
        throw new Error('Storage full');
      }
      await write(path, value);
      if (row.kind === 'thread_intent' && row.transportStarted && path.endsWith('/manifest.json') && !claimed) {
        claimed = true;
        failing = failures;
        if (point === 'claim') change === 'target' ? current = false : void store.setScope(other);
      }
    };
    const frames: Record<string, unknown>[] = [];
    let reads = 0;
    const engine = (outbox: OutboxStore) => new ThreadSendCoordinator({
      outbox, isScopeAuthorized: (hash) => hash === outbox.scopeHash(), isTargetCurrent: () => current, canReadRecords: () => true,
      newReadRequestId: () => `read-${++reads}`, decodeStatus: (raw) => raw as ThreadReadStatus, decodeAdmission: (raw) => raw as ThreadAdmission,
      transport: jest.fn(async (frame: Record<string, unknown>) => {
        frames.push(frame);
        if (String(frame.type).includes('status')) return protocol === 'V2'
          ? { type: 'thread_ledger.thread.append.status.v2.ok', thread_id: 'thread-a', original_request_id: intent.requestId, request_id: frame.request_id, state: 'unknown' }
          : { threadId: 'thread-a', originalRequestId: intent.requestId, readRequestId: frame.request_id, state: 'unknown', dispatchId: null };
        return protocol === 'V2'
          ? { type: 'thread_ledger.thread.append.v2.ok', thread_id: 'thread-a', request_id: intent.requestId, dispatch_id: 'route-a', state: 'saved' }
          : { threadId: 'thread-a', requestId: intent.requestId, state: 'admitted', dispatchId: 'route-a' };
      }),
    });
    const live = engine(store);
    await store.setThreadDraft('thread-a', intent.input, intent.draftRevision);
    await expect(live.send(intent, (entry) => {
      if (point === 'after' && entry.transportStarted) change === 'target' ? current = false : void store.setScope(other);
    })).rejects.toThrow();
    expect(frames).toEqual([]);
    return { f, store, intent, live, engine, frames, write, setCurrent: (value: boolean) => { current = value; } };
  }
  const shown = (store: OutboxStore, requestId: string) => store.snapshot().threadIntents.find((e) => e.intent.requestId === requestId);
  // A restored reply is unsent: no transport flag, or a false one, and no refusal.
  const unsent = (entries: readonly ThreadIntentEntry[], intent: ThreadOutboxIntent) => {
    const entry = entries.find((e) => e.intent.requestId === intent.requestId);
    expect(entry).toMatchObject({ intent });
    expect(entry?.transportStarted ?? false).toBe(false);
    expect(entry?.refusalCode).toBeUndefined();
  };
  const appends = (frames: Record<string, unknown>[]) => frames.filter((frame) => String(frame.type).startsWith('thread_ledger.thread.append.v'));
  const cold = async (f: ReturnType<typeof disk>) => {
    const copy = disk();
    f.files.forEach((value, path) => copy.files.set(path, value));
    f.dirs.forEach((path) => copy.dirs.add(path));
    const store = new OutboxStore(copy.io);
    await store.setScope(scope);
    return store;
  };

  test.each((['V1', 'V2'] as const).flatMap((protocol) => (['claim', 'after'] as const).flatMap((point) => [0, 1, 2].map((failures) => [protocol, point, failures] as const))))(
    '%s cancelled at the %s check with %i failed restores shows the control and sends once on request', async (protocol, point, failures) => {
      // The lead-bound protocol checks only the account at claim time.
      const account = protocol === 'V1' && point === 'claim';
      const { f, store, intent, live, frames, setCurrent } = await cancelled(protocol, point, failures, account ? 'account' : 'target');
      if (account) await store.setScope(scope);
      // While the app runs the reply is unsent with its control, even before the restore commits.
      unsent(store.snapshot().threadIntents, intent);
      setCurrent(true);
      // While the restore is pending, two due lookups and a reconnect read and send nothing.
      const pending = store.hasCancelledClaim(intent.requestId);
      expect(pending).toBe(failures > (account ? 1 : 0));
      for (let i = 0; i < 2; i++) {
        await live.recover(intent, () => true).catch(() => undefined);
        await live.status(intent).catch(() => undefined);
      }
      if (pending) expect(frames).toEqual([]);
      await store.setScope(scope);
      expect(appends(frames)).toEqual([]);
      // A later successful write in the account retries the restore.
      for (let i = 0; i < failures; i++) await store.setThreadDraft('thread-other', `Other ${i}`, `other-${i}`);
      const restored = await cold(f);
      unsent(restored.snapshot().threadIntents, intent);
      // The durable intent consumed the draft. Its words are behind the control, in one place.
      expect(restored.snapshot().threadDrafts['thread-a']).toBe('');
      await live.resumeUnstarted(intent);
      expect(appends(frames)).toEqual([expect.objectContaining({ request_id: intent.requestId, thread_id: 'thread-a' })]);
      await live.resumeUnstarted(intent).catch(() => undefined);
      expect(appends(frames)).toHaveLength(1);
    });

  test.each(['V1', 'V2'] as const)('%s keeps a newer draft and waits for the restore before a new claim', async (protocol) => {
    const { store, intent, live, frames, setCurrent } = await cancelled(protocol, 'claim', 3);
    await store.setThreadDraft('thread-a', 'Newer words', 'rev-newer').catch(() => undefined);
    setCurrent(true);
    await expect(live.resumeUnstarted(intent)).rejects.toThrow();
    expect(frames).toEqual([]);
    await store.setThreadDraft('thread-a', 'Newer words', 'rev-newest');
    await live.resumeUnstarted(intent);
    expect(appends(frames)).toHaveLength(1);
    expect(store.snapshot().threadDrafts['thread-a']).toBe('Newer words');
  });

  test.each(['V1', 'V2'] as const)('%s cancelled by an account change restores only under the original account', async (protocol) => {
    const { f, store, intent, live, frames } = await cancelled(protocol, 'claim', 1, 'account');
    expect(store.snapshot().threadIntents).toEqual([]);
    await store.setScope(scope);
    unsent(store.snapshot().threadIntents, intent);
    await store.setThreadDraft('thread-other', 'Later', 'later');
    unsent((await cold(f)).snapshot().threadIntents, intent);
    const elsewhere = new OutboxStore(f.io);
    await elsewhere.setScope(other);
    expect(elsewhere.snapshot().threadIntents).toEqual([]);
    await live.resumeUnstarted(intent);
    expect(appends(frames)).toHaveLength(1);
  });

  test.each(['V1', 'V2'] as const)('%s killed before the restore is an uncertain send that reaches its target at most once', async (protocol) => {
    const { f, intent, engine, frames } = await cancelled(protocol, 'after', 5);
    const restarted = await cold(f);
    expect(restarted.snapshot().threadIntents).toMatchObject([{ intent, transportStarted: true }]);
    const recovery = engine(restarted);
    for (let i = 0; i < 3; i++) await recovery.recover(intent, () => true).catch(() => undefined);
    expect(appends(frames).length).toBeLessThanOrEqual(1);
    expect(appends(frames).every((frame) => frame.request_id === intent.requestId && frame.thread_id === 'thread-a')).toBe(true);
  });

  test('a transport attempt that may have reached the service is never reset', async () => {
    const f = disk(), store = new OutboxStore(f.io), intent = intents.V2;
    await store.setScope(scope);
    const engine = new ThreadSendCoordinator({
      outbox: store, isScopeAuthorized: () => true, isTargetCurrent: () => true, canReadRecords: () => true,
      newReadRequestId: () => 'read-1', decodeStatus: (raw) => raw as ThreadReadStatus, decodeAdmission: (raw) => raw as ThreadAdmission,
      transport: jest.fn(async () => { throw new Error('disconnected'); }),
    });
    await expect(engine.send(intent)).rejects.toThrow('disconnected');
    await store.setThreadDraft('thread-other', 'Later', 'later');
    expect(shown(store, intent.requestId)).toMatchObject({ transportStarted: true });
    expect((await cold(f)).snapshot().threadIntents).toMatchObject([{ transportStarted: true }]);
    await expect(engine.resumeUnstarted(intent)).rejects.toThrow('Thread intent already attempted');
  });
});
