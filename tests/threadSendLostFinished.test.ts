import { OutboxStore, type ThreadIntentEntry, type ThreadOutboxIntent } from '../src/services/outboxStore';
import { ThreadSendCoordinator } from '../src/services/threadSendCoordinator';
import { threadTargetMatches } from '../src/services/threadSendProtocol';
import { threadIntentStatus } from '../src/services/threadTurnPresentation';
import { disk } from './helpers/threadDisk';

// A message to a finished thread whose answer was lost while the thread moved on.
const scope = { serverIdentity: 'wss://synthetic.invalid/ws', credentialId: 'operator-a' };
const decision = (revision: string) => ({ route: 'reopen' as const, expected_revision: revision });
const text = { protocol: 'composite_v2', threadId: 'thread-a', requestId: 'send-a', input: 'Made-up words', closedDecision: decision('rev-1') } satisfies ThreadOutboxIntent;
const photo = { ...text, input: 'Made-up caption', attachments: [{ key: 'a'.repeat(64), mime: 'image/jpeg', width: 4, height: 3 }] } satisfies ThreadOutboxIntent;
const voice = { ...text, input: 'Made-up spoken words', voice: { duration_s: 2.5 } } satisfies ThreadOutboxIntent;
const finished = (revision: string) => ({ thread_id: 'thread-a', canonical_thread_id: 'thread-a', merged_into: null, state: 'finished',
  closed_protocol: 'composite_v2', media_protocol: 'thread_media_v1', revision });
const due = () => true;
const lostAnswer = () => Promise.reject(new Error('Pentacle command timed out'));
const refusal = (code: string) => Object.assign(new Error(code), { code, definitive: true });
type Frame = Record<string, unknown>;
type Answer = (frame: Frame) => unknown;

async function world() {
  const f = disk(), store = new OutboxStore(f.io);
  await store.setScope(scope);
  let shown: unknown = finished('rev-1'), cached: unknown = shown, reads = 0;
  const unknown: Answer = (frame) => ({ type: frame.type + '.ok', thread_id: frame.thread_id, request_id: frame.request_id, original_request_id: frame.original_request_id, state: 'unknown' });
  const saved: Answer = (frame) => ({ type: frame.type + '.ok', thread_id: frame.thread_id, request_id: frame.request_id,
    ...(frame.original_request_id ? { original_request_id: frame.original_request_id } : {}), state: 'saved', dispatch_id: 'dispatch-a', destination_thread_id: 'thread-a' });
  const log: string[] = [], appends: Frame[] = [], lookups: Answer[] = [], answers: Answer[] = [], inFlight = new Set<string>();
  // Like the socket, one request ID can wait for only one answer at a time.
  const transport = jest.fn(async (frame: Frame, { requestId }: { requestId: string }) => {
    if (inFlight.has(requestId)) throw new Error('Thread request ID already in use');
    inFlight.add(requestId);
    try {
      if (frame.type === 'thread_ledger.thread.append.status.v2') {
        log.push(`lookup:${frame.original_request_id}`);
        return await (lookups.shift() ?? unknown)(frame);
      }
      appends.push(frame);
      log.push(`append:${frame.request_id}:${(frame.closed_decision as { expected_revision?: string } | undefined)?.expected_revision}`);
      return await (answers.shift() ?? saved)(frame);
    } finally { inFlight.delete(requestId); }
  });
  const w = {
    store, log, appends, lookups, answers, unknown, saved, authorized: true, showFails: false,
    beforeShow: () => undefined as void,
    /** Both the service and the phone's last read see the new revision. */
    moveTo(revision: string) { shown = cached = finished(revision); },
    /** Only the service has moved on; the phone sees it on its next read. */
    serviceMovesTo(revision: string) { shown = finished(revision); },
    showNow(value: unknown) { shown = cached = value; },
    restarted: async () => { const again = new OutboxStore(f.io); await again.setScope(scope); return again; },
    row: () => store.snapshot().threadIntents.find((item) => item.intent.requestId === 'send-a') as ThreadIntentEntry,
    engine: undefined as unknown as ThreadSendCoordinator,
  };
  w.engine = new ThreadSendCoordinator({
    outbox: store, transport,
    isScopeAuthorized: (value) => w.authorized && value === store.scopeHash(),
    isTargetCurrent: (intent) => threadTargetMatches(intent, cached as never, true),
    newReadRequestId: () => `read-${++reads}`,
    canReadRecords: () => true,
    rereadShow: async () => {
      log.push('show');
      w.beforeShow();
      if (w.showFails) throw new Error('Pentacle command timed out');
      cached = shown;
      return shown as never;
    },
    decodeAdmission: () => { throw new Error('V1 admission in a V2 test'); },
    decodeStatus: () => { throw new Error('V1 status in a V2 test'); },
  });
  return w;
}

/** The first answer is lost, then something else lands and the thread moves to rev-2. */
async function lostThenMoved(intent: ThreadOutboxIntent) {
  const w = await world();
  w.answers.push(lostAnswer);
  await expect(w.engine.send(intent)).rejects.toThrow('timed out');
  w.moveTo('rev-2');
  return w;
}

function expectUntouched(w: Awaited<ReturnType<typeof world>>, intent: ThreadOutboxIntent) {
  const row = w.row();
  expect(row).toMatchObject({ transportStarted: true, intent });
  expect(row.refusalCode).toBeUndefined();
  expect(row.state).toBeUndefined();
  expect(threadIntentStatus(row)).toBe('Sending');
}

describe.each([['text', text], ['photo', photo], ['voice', voice]] as [string, ThreadOutboxIntent][])('a lost %s in a finished thread', (_kind, intent) => {
  test('reads the thread first, looks it up again, and only then comes back with Resume under the same ID', async () => {
    const w = await lostThenMoved(intent);
    await w.engine.recover(intent, due);
    expect(w.log).toEqual(['append:send-a:rev-1', 'lookup:send-a', 'show', 'lookup:send-a']);
    const row = w.row();
    expect(row.intent).toEqual(intent);
    expect(row.state).toBeUndefined();
    // The existing mark: the thread has another revision and nothing was saved. Nothing is sent by itself.
    expect(row.refusalCode).toBe('thread_revision_conflict');
    expect(row.autoResubmitted).toBeUndefined();
    expect(w.appends).toHaveLength(1);
    expect(threadIntentStatus(row)).toBe('Draft');
    // It survives a restart as the same row with Resume.
    const again = (await w.restarted()).snapshot().threadIntents;
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ refusalCode: row.refusalCode, intent });
  });

  test('Resume sends the same ID once more with its media and the thread\'s present revision', async () => {
    const w = await lostThenMoved(intent);
    await w.engine.recover(intent, due);
    if (!intent.voice) {
      expect(await w.store.restoreThreadIntentDraft('thread-a', 'send-a', 'resume-1')).toBe(true);
      expect(w.store.snapshot().threadDrafts['thread-a']).toBe(intent.input);
      expect(w.store.snapshot().threadDraftMedia?.['thread-a']).toEqual(intent.attachments ? { attachments: intent.attachments } : undefined);
    }
    const consume = intent.voice ? async () => true : () => w.store.clearThreadDraftIfRevision('thread-a', 'resume-1', 'send-a');
    await w.engine.resumeUnstarted(w.row().intent, undefined, consume, decision('rev-2'));
    expect(w.log.slice(4)).toEqual(['append:send-a:rev-2']);
    const sent = w.appends[1];
    expect(sent).toMatchObject({ request_id: 'send-a', input: intent.input, closed_decision: decision('rev-2') });
    expect(sent.attachments).toEqual(intent.attachments);
    expect(sent.voice).toEqual(intent.voice);
    expect(w.row()).toMatchObject({ state: 'saved', intent: { requestId: 'send-a', closedDecision: decision('rev-2') } });
    expect(threadIntentStatus(w.row())).toBe('Sent');
  });
});

test('a message that lands between the two reads ends as sent and nothing is sent again', async () => {
  const w = await lostThenMoved(text);
  w.lookups.push(w.unknown, w.saved);
  await expect(w.engine.recover(text, due)).resolves.toMatchObject({ state: 'saved', dispatchId: 'dispatch-a' });
  expect(w.log).toEqual(['append:send-a:rev-1', 'lookup:send-a', 'show', 'lookup:send-a']);
  expect(w.row()).toMatchObject({ state: 'saved', dispatchId: 'dispatch-a', intent: text });
  expect(w.row().refusalCode).toBeUndefined();
  expect(threadIntentStatus(w.row())).toBe('Sent');
});

test('a thread reopened meanwhile also gives the message back, since its finished revision is gone', async () => {
  const w = await lostThenMoved(text);
  w.showNow({ ...finished('rev-2'), state: 'open' });
  await w.engine.recover(text, due);
  expect(w.log).toEqual(['append:send-a:rev-1', 'lookup:send-a', 'show', 'lookup:send-a']);
  expect(w.row()).toMatchObject({ refusalCode: 'thread_revision_conflict', intent: text });
  expect(w.appends).toHaveLength(1);
});

test('a thread still finished at the same revision whose offer is withheld leaves the row as it is', async () => {
  const w = await lostThenMoved(text);
  w.showNow({ ...finished('rev-1'), closed_protocol: undefined });
  await w.engine.recover(text, due);
  expect(w.log).toEqual(['append:send-a:rev-1', 'lookup:send-a', 'show']);
  expectUntouched(w, text);
});

test.each([['no', undefined], ['an empty', ''], ['a numeric', 2]])('a fresh read with %s revision leaves the row as it is', async (_kind, revision) => {
  const w = await lostThenMoved(text);
  w.showNow({ ...finished('rev-2'), revision });
  await w.engine.recover(text, due);
  expect(w.log).toEqual(['append:send-a:rev-1', 'lookup:send-a', 'show']);
  expectUntouched(w, text);
});

test('a thread that has become a Chat leaves the row as it is', async () => {
  const w = await lostThenMoved(text);
  w.showNow({ ...finished('rev-2'), chat: { stream_id: 'chat-a' } });
  await w.engine.recover(text, due);
  expect(w.log).toEqual(['append:send-a:rev-1', 'lookup:send-a', 'show']);
  expectUntouched(w, text);
});

test('the one automatic repeat stays spent and nothing is sent by itself when its own answer is lost', async () => {
  const w = await world();
  // The first copy loses a revision race; the one automatic repeat goes out with rev-2 and its answer is lost.
  w.serviceMovesTo('rev-2');
  w.answers.push(() => Promise.reject(refusal('thread_revision_conflict')), lostAnswer);
  await expect(w.engine.send(text)).rejects.toThrow('timed out');
  const repeated = w.row();
  expect(repeated).toMatchObject({ autoResubmitted: true, transportStarted: true, intent: { closedDecision: decision('rev-2') } });
  w.moveTo('rev-3');
  await w.engine.recover(repeated.intent, due);
  expect(w.log).toEqual(['append:send-a:rev-1', 'show', 'append:send-a:rev-2', 'lookup:send-a', 'show', 'lookup:send-a']);
  expect(w.row()).toMatchObject({ autoResubmitted: true, refusalCode: 'thread_revision_conflict', intent: repeated.intent });
  expect(w.appends).toHaveLength(2);
  expect(threadIntentStatus(w.row())).toBe('Draft');
  await w.engine.resumeUnstarted(w.row().intent, undefined, async () => true, decision('rev-3'));
  expect(w.row()).toMatchObject({ autoResubmitted: true, state: 'saved' });
});

describe('the row stays as it is and is tried again later', () => {
  test('when the second lookup fails', async () => {
    const w = await lostThenMoved(text);
    w.lookups.push(w.unknown, lostAnswer);
    await expect(w.engine.recover(text, due)).rejects.toThrow('timed out');
    expect(w.log).toEqual(['append:send-a:rev-1', 'lookup:send-a', 'show', 'lookup:send-a']);
    expectUntouched(w, text);
    await w.engine.recover(text, due);
    expect(threadIntentStatus(w.row())).toBe('Draft');
  });

  test('when the second lookup answers another request', async () => {
    const w = await lostThenMoved(text);
    w.lookups.push(w.unknown, (frame) => ({ ...(w.unknown(frame) as object), original_request_id: 'send-other' }));
    await expect(w.engine.recover(text, due)).rejects.toThrow('Invalid record lookup');
    expectUntouched(w, text);
    w.lookups.push(w.unknown, (frame) => ({ ...(w.unknown(frame) as object), request_id: 'read-other' }));
    await expect(w.engine.recover(text, due)).rejects.toThrow('Invalid record lookup');
    expectUntouched(w, text);
  });

  test('when the account changes during the fresh read', async () => {
    const w = await lostThenMoved(text);
    w.beforeShow = () => { w.authorized = false; };
    await expect(w.engine.recover(text, due)).rejects.toThrow('Thread authorization changed');
    expect(w.log).toEqual(['append:send-a:rev-1', 'lookup:send-a', 'show']);
    w.authorized = true;
    expectUntouched(w, text);
  });

  test('when the account changes while the second lookup is answered', async () => {
    const w = await lostThenMoved(text);
    w.lookups.push(w.unknown, (frame) => { w.authorized = false; return w.unknown(frame); });
    await expect(w.engine.recover(text, due)).rejects.toThrow('Thread authorization changed');
    w.authorized = true;
    expectUntouched(w, text);
  });

  test('when the connection is lost during the second lookup', async () => {
    const w = await lostThenMoved(text);
    w.lookups.push(w.unknown, () => Promise.reject(new Error('Thread authorization changed')));
    await expect(w.engine.recover(text, due)).rejects.toThrow('Thread authorization changed');
    expectUntouched(w, text);
  });

  test('when the fresh read fails', async () => {
    const w = await lostThenMoved(text);
    w.showFails = true;
    await w.engine.recover(text, due).catch(() => undefined);
    expect(w.log).toEqual(['append:send-a:rev-1', 'lookup:send-a', 'show']);
    expectUntouched(w, text);
  });
});

/** The first copy still waits for its answer when its row is given back. */
async function givenBackWhileWaiting() {
  const w = await world();
  let refuseFirst!: (error: unknown) => void;
  w.answers.push(() => new Promise((_resolve, reject) => { refuseFirst = reject; }));
  const first = w.engine.send(text);
  while (!refuseFirst) await Promise.resolve();
  w.moveTo('rev-2');
  await w.engine.recover(text, due);
  expect(w.row()).toMatchObject({ refusalCode: 'thread_revision_conflict', intent: text });
  first.catch(() => undefined);
  return { w, first, refuseFirst };
}

test('a late conflict of the first copy leaves the given-back row a draft and sends nothing', async () => {
  const { w, first, refuseFirst } = await givenBackWhileWaiting();
  const given = w.row();
  refuseFirst(refusal('thread_revision_conflict'));
  await expect(first).rejects.toThrow('thread_revision_conflict');
  expect(w.row()).toEqual(given);
  expect(w.row().autoResubmitted).toBeUndefined();
  expect(threadIntentStatus(w.row())).toBe('Draft');
  expect(w.appends).toHaveLength(1);
  expect(w.log).toEqual(['append:send-a:rev-1', 'lookup:send-a', 'show', 'lookup:send-a']);
});

test('a copy that went out again during the second lookup is not given back', async () => {
  const w = await world();
  let refuseFirst!: (error: unknown) => void;
  w.answers.push(() => new Promise((_resolve, reject) => { refuseFirst = reject; }), () => new Promise(() => undefined));
  void w.engine.send(text).catch(() => undefined);
  while (!refuseFirst) await Promise.resolve();
  w.moveTo('rev-2');
  // The first copy is refused while the second lookup waits; its one automatic repeat goes out with rev-2.
  w.lookups.push(w.unknown, async (frame) => {
    refuseFirst(refusal('thread_revision_conflict'));
    for (let i = 0; i < 50 && w.appends.length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    return w.unknown(frame);
  });
  // The lookup now answers for a record that has changed, so it fails and changes nothing.
  await expect(w.engine.recover(text, due)).rejects.toThrow('Thread intent not found');
  expect(w.log).toEqual(['append:send-a:rev-1', 'lookup:send-a', 'show', 'lookup:send-a', 'show', 'append:send-a:rev-2']);
  expect(w.row()).toMatchObject({ transportStarted: true, autoResubmitted: true, intent: { closedDecision: decision('rev-2') } });
  expect(w.row().refusalCode).toBeUndefined();
  expect(threadIntentStatus(w.row())).toBe('Sending');
});

test('a late refusal of the first copy does not touch the copy that Resume sent again', async () => {
  const { w, first, refuseFirst } = await givenBackWhileWaiting();
  // The first copy still waits, so the connection refuses the same ID once more; the new claim stays.
  await expect(w.engine.resumeUnstarted(w.row().intent, undefined, async () => true, decision('rev-2'))).rejects.toThrow('Thread request ID already in use');
  const claim = w.row();
  expect(claim).toMatchObject({ transportStarted: true, intent: { closedDecision: decision('rev-2') } });
  refuseFirst(refusal('thread_revision_conflict'));
  await expect(first).rejects.toThrow('thread_revision_conflict');
  expect(w.row()).toEqual(claim);
  expect(w.appends).toHaveLength(1);
  // The next lookup finds the new claim unsaved and current, and repeats it.
  await w.engine.recover(claim.intent, due);
  expect(w.log.slice(-2)).toEqual(['lookup:send-a', 'append:send-a:rev-2']);
  expect(w.row()).toMatchObject({ state: 'saved', intent: { closedDecision: decision('rev-2') } });
});

test('a refusal of the copy that was sent last still counts', async () => {
  const w = await lostThenMoved(text);
  await w.engine.recover(text, due);
  w.answers.push(() => Promise.reject(refusal('thread_transition_invalid')));
  await expect(w.engine.resumeUnstarted(w.row().intent, undefined, async () => true, decision('rev-2'))).rejects.toThrow('thread_transition_invalid');
  expect(w.row()).toMatchObject({ refusalCode: 'thread_transition_invalid', intent: { closedDecision: decision('rev-2') } });
  expect(threadIntentStatus(w.row())).toBe('Draft');
});

test('words the person has changed since stay when the row comes back', async () => {
  const w = await world();
  const typed = { ...text, draftRevision: 'draft-1' } satisfies ThreadOutboxIntent;
  await w.store.setThreadDraft('thread-a', typed.input, 'draft-1');
  w.answers.push(lostAnswer);
  await expect(w.engine.send(typed)).rejects.toThrow('timed out');
  expect(w.store.snapshot().threadDraftRevisions['thread-a']).toBe('cleared-draft-1');
  await w.store.setThreadDraft('thread-a', 'Newer made-up words', 'draft-2');
  w.moveTo('rev-2');
  await w.engine.recover(typed, due);
  expect(w.row()).toMatchObject({ refusalCode: 'thread_revision_conflict', intent: typed });
  // Neither the automatic nor the explicit way back replaces them.
  expect(await w.store.restoreThreadIntentDraft('thread-a', 'send-a', 'draft-1', true)).toBe(false);
  expect(await w.store.restoreThreadIntentDraft('thread-a', 'send-a', 'resume-1')).toBe(false);
  expect(w.store.snapshot().threadDrafts['thread-a']).toBe('Newer made-up words');
  expect(w.store.snapshot().threadDraftRevisions['thread-a']).toBe('draft-2');
});

test('a photo and a recording come back complete', async () => {
  const photos = { ...photo, attachments: [
    { key: 'b'.repeat(64), mime: 'image/jpeg', bytes: 1200, width: 4, height: 3 },
    { key: 'c'.repeat(64), mime: 'image/jpeg', bytes: 800, width: 3, height: 4 },
  ] } satisfies ThreadOutboxIntent;
  for (const intent of [photos, voice]) {
    const w = await lostThenMoved(intent);
    await w.engine.recover(intent, due);
    const again = (await w.restarted()).snapshot().threadIntents[0];
    expect(again.intent).toEqual(intent);
    await w.engine.resumeUnstarted(w.row().intent, undefined, async () => true, decision('rev-2'));
    expect(w.appends[1]).toEqual({ ...w.appends[0], closed_decision: decision('rev-2') });
  }
});

test('in a thread finished again, a message saved after all ends as sent through Resume with the same ID, never twice', async () => {
  const w = await lostThenMoved(text);
  await w.engine.recover(text, due);
  // The service holds this ID with the earlier decision and refuses a second one under it.
  w.answers.push(() => Promise.reject(refusal('thread_public_append_request_conflict')));
  await expect(w.engine.resumeUnstarted(w.row().intent, undefined, async () => true, decision('rev-2'))).rejects.toThrow('thread_public_append_request_conflict');
  expect(w.row()).toMatchObject({ transportStarted: true, intent: { closedDecision: decision('rev-2') } });
  expect(w.row().refusalCode).toBeUndefined();
  w.lookups.push(w.saved);
  await expect(w.engine.recover(w.row().intent, due)).resolves.toMatchObject({ state: 'saved', dispatchId: 'dispatch-a' });
  expect(w.row()).toMatchObject({ state: 'saved', dispatchId: 'dispatch-a' });
  expect(threadIntentStatus(w.row())).toBe('Sent');
  expect(w.appends.map((frame) => frame.request_id)).toEqual(['send-a', 'send-a']);
});
