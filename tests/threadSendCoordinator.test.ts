import { ThreadSendCoordinator, type ThreadAdmission, type ThreadReadStatus } from '../src/services/threadSendCoordinator';
import type { OutboxStore, ThreadIntentEntry, ThreadOutboxIntent } from '../src/services/outboxStore';

const intent = { threadId: 'thread-a', requestId: 'send-a', input: 'First line\n second', expectedLead: { stream_id: 'fixture:lead', generation: 'generation-a' } } satisfies ThreadOutboxIntent;
function harness() {
  let scope = 'scope-a';
  let claimed = false;
  let current: ThreadIntentEntry = { kind: 'thread_intent', id: 'thread-intent-send-a', scopeHash: scope, createdAt: 1, intent };
  const outbox = {
    scopeHash: () => scope,
    snapshot: () => ({ threadIntents: [current] }),
    prepareThreadIntent: jest.fn(async () => current),
    beginThreadDispatch: jest.fn(async () => { if (claimed) return null; claimed = true; current = { ...current, transportStarted: true }; return current; }),
    recordThreadDelivery: jest.fn(async (_request: string, _thread: string, state: ThreadIntentEntry['state'] | 'unknown', dispatchId: string | null) => { if (state !== 'unknown') current = { ...current, state, dispatchId: dispatchId ?? undefined }; return current; }),
    hasCancelledClaim: () => false,
    cancelThreadClaim: jest.fn(async () => undefined),
    prepareThreadRetry: jest.fn(async (_original: string, requestId: string) => { claimed = false; current = { ...current, intent: { ...intent, requestId, retryOf: intent.requestId }, transportStarted: false, state: undefined, dispatchId: undefined }; return current; }),
  };
  const transport = jest.fn(async (frame: Record<string, unknown>, _options: { requestId: string }): Promise<unknown> => frame.type === 'thread_ledger.thread.append.status'
    ? { threadId: 'thread-a', originalRequestId: 'send-a', readRequestId: frame.request_id, state: 'unknown', dispatchId: null }
    : { threadId: 'thread-a', requestId: frame.request_id, state: 'admitted', dispatchId: 'route-a' });
  let counter = 0;
  const target = jest.fn(() => true);
  const engine = new ThreadSendCoordinator({
    outbox: outbox as unknown as OutboxStore,
    transport,
    isScopeAuthorized: (value) => value === 'scope-a',
    isTargetCurrent: target,
    newReadRequestId: () => `read-${++counter}`,
    decodeAdmission: (raw) => raw as ThreadAdmission,
    decodeStatus: (raw) => raw as ThreadReadStatus,
  });
  return { engine, outbox, transport, target, changeScope: () => { scope = 'scope-b'; } };
}

test('durable one-shot claim precedes the actual append frame and the ID option is pinned', async () => {
  const h = harness();
  await h.engine.send(intent);
  expect(h.outbox.prepareThreadIntent).toHaveBeenCalledWith(intent);
  expect(h.outbox.beginThreadDispatch).toHaveBeenCalledWith('send-a', 'thread-a');
  expect(h.outbox.beginThreadDispatch.mock.invocationCallOrder[0]).toBeLessThan(h.transport.mock.invocationCallOrder[0]);
  expect(h.transport).toHaveBeenCalledWith(expect.objectContaining({ type: 'thread_ledger.thread.append.v1', request_id: 'send-a', thread_id: 'thread-a', input: intent.input }), { requestId: 'send-a' });
  expect((await h.engine.send(intent)).kind).toBe('existing');
  expect(h.transport).toHaveBeenCalledTimes(1);
});

test('lost receipt remains pending and repeated status reads do not append or reuse a correlation', async () => {
  const h = harness();
  h.transport.mockRejectedValueOnce(new Error('disconnected'));
  await expect(h.engine.send(intent)).rejects.toThrow('disconnected');
  expect((await h.engine.status(intent)).state).toBe('unknown');
  expect((await h.engine.status(intent)).state).toBe('unknown');
  expect(h.transport.mock.calls.map(([frame]) => frame.type)).toEqual(['thread_ledger.thread.append.v1', 'thread_ledger.thread.append.status', 'thread_ledger.thread.append.status']);
  expect(h.transport.mock.calls[1][1]).toEqual({ requestId: 'read-1' });
  expect(h.transport.mock.calls[2][1]).toEqual({ requestId: 'read-2' });
});

test('a stale target and a scope change before dispatch never call transport', async () => {
  const stale = harness();
  stale.target.mockReturnValue(false);
  await expect(stale.engine.send(intent)).rejects.toThrow('Thread destination unavailable');
  expect(stale.transport).not.toHaveBeenCalled();
  const changed = harness();
  changed.outbox.beginThreadDispatch.mockImplementationOnce(async () => { changed.changeScope(); return { kind: 'thread_intent', id: 'thread-intent-send-a', scopeHash: 'scope-a', createdAt: 1, intent, transportStarted: true }; });
  await expect(changed.engine.send(intent)).rejects.toThrow('Thread authorization changed');
  expect(changed.transport).not.toHaveBeenCalled();
});

test('retry is explicit and only follows correlated not-delivered status', async () => {
  const h = harness();
  await h.engine.send(intent);
  const unknown = await h.engine.status(intent);
  await expect(h.engine.retry(intent, 'retry-a', unknown)).rejects.toThrow();
  const proof: ThreadReadStatus = { threadId: 'thread-a', originalRequestId: 'send-a', readRequestId: 'read-2', state: 'not_delivered', dispatchId: 'route-a' };
  await h.engine.retry(intent, 'retry-a', proof);
  expect(h.transport).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'thread_ledger.thread.append.v1', request_id: 'retry-a', retry_of: 'send-a', thread_id: 'thread-a', input: intent.input }), { requestId: 'retry-a' });
});


test('status mismatch is rejected before recording any recovery result', async () => {
  const h = harness();
  await h.engine.send(intent);
  h.transport.mockResolvedValueOnce({ threadId: 'thread-b', originalRequestId: 'send-a', readRequestId: 'read-1', state: 'not_delivered', dispatchId: 'route-a' });
  await expect(h.engine.status(intent)).rejects.toThrow('Invalid thread status');
  expect(h.outbox.recordThreadDelivery).toHaveBeenCalledTimes(1);
  expect(h.outbox.prepareThreadRetry).not.toHaveBeenCalled();
});

test('missing or conflicting dispatch evidence does not advance a pinned intent', async () => {
  const h = harness();
  await h.engine.send(intent);
  const writeCount = h.outbox.recordThreadDelivery.mock.calls.length;
  h.transport.mockResolvedValueOnce({ threadId: 'thread-a', originalRequestId: 'send-a', readRequestId: 'read-1', state: 'delivered', dispatchId: null });
  await expect(h.engine.status(intent)).rejects.toThrow('Invalid thread status');
  h.transport.mockResolvedValueOnce({ threadId: 'thread-a', originalRequestId: 'send-a', readRequestId: 'read-2', state: 'not_delivered', dispatchId: 'route-b' });
  await expect(h.engine.status(intent)).rejects.toThrow('Invalid thread status');
  expect(h.outbox.recordThreadDelivery).toHaveBeenCalledTimes(writeCount);
  expect(h.outbox.prepareThreadRetry).not.toHaveBeenCalled();
});

test('an authorization change while an append reply is in flight never advances the saved intent', async () => {
  const h = harness();
  let resolve!: (value: unknown) => void;
  h.transport.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const pending = h.engine.send(intent);
  while (!resolve) await Promise.resolve();
  h.changeScope();
  resolve({ threadId: 'thread-a', requestId: 'send-a', state: 'admitted', dispatchId: 'route-a' });
  await expect(pending).rejects.toThrow('Thread authorization changed');
  expect(h.outbox.recordThreadDelivery).not.toHaveBeenCalled();
});

test('an authorization change during a status read does not record or retry', async () => {
  const h = harness();
  await h.engine.send(intent);
  let resolve!: (value: unknown) => void;
  h.transport.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const pending = h.engine.status(intent);
  while (!resolve) await Promise.resolve();
  h.changeScope();
  resolve({ threadId: 'thread-a', originalRequestId: 'send-a', readRequestId: 'read-1', state: 'not_delivered', dispatchId: 'route-a' });
  await expect(pending).rejects.toThrow('Thread authorization changed');
  expect(h.outbox.recordThreadDelivery).toHaveBeenCalledTimes(1);
  expect(h.outbox.prepareThreadRetry).not.toHaveBeenCalled();
});

test('a first response that has already reached answered records that authoritative state', async () => {
  const h = harness();
  h.transport.mockResolvedValueOnce({ threadId: 'thread-a', requestId: 'send-a', state: 'answered', dispatchId: 'route-a' });
  await expect(h.engine.send(intent)).resolves.toMatchObject({ kind: 'admitted' });
  expect(h.outbox.recordThreadDelivery).toHaveBeenCalledWith('send-a', 'thread-a', 'answered', 'route-a');
});

test('a not-delivered append response retains the request for fenced retry', async () => {
  const h = harness();
  h.transport.mockResolvedValueOnce({ threadId: 'thread-a', requestId: 'send-a', state: 'not_delivered', dispatchId: 'route-a' });
  await expect(h.engine.send(intent)).resolves.toMatchObject({ kind: 'not_delivered' });
  expect(h.outbox.recordThreadDelivery).toHaveBeenCalledWith('send-a', 'thread-a', 'not_delivered', 'route-a');
});

test('an unstarted original intent resumes only on explicit action and keeps its ID and lead', async () => {
  const h = harness();
  expect(h.transport).not.toHaveBeenCalled();
  await h.engine.resumeUnstarted(intent);
  expect(h.transport).toHaveBeenCalledTimes(1);
  expect(h.transport).toHaveBeenCalledWith(expect.objectContaining({ type: 'thread_ledger.thread.append.v1', request_id: intent.requestId, thread_id: intent.threadId, expected_lead: intent.expectedLead, input: intent.input }), { requestId: intent.requestId });
});

test('an unstarted intent is not retargeted when its original lead is unavailable', async () => {
  const h = harness(); h.target.mockReturnValue(false);
  await expect(h.engine.resumeUnstarted(intent)).rejects.toThrow('Thread destination unavailable');
  expect(h.transport).not.toHaveBeenCalled();
});
