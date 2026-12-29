import { authenticate, connect, flush, MockWebSocket } from '../helpers/outboxTransport';

const chat = 'hosta:chat';
const sessions = [{ stream_id: chat, host: 'hosta', session_name: 'chat', provider: 'codex',
  online: true, session_generation: 'generation-1' }];
const words = 'A delayed answer';
const saved = () => (require('../../src/services/outboxStore') as typeof import('../../src/services/outboxStore'))
  .outboxStore.snapshot().entries;
const socket = () => MockWebSocket.instances.at(-1)!;
const writes = () => MockWebSocket.instances.flatMap(ws => ws.frames('send')).filter(f => f.text === words || f.message === words);

async function start(offline: boolean) {
  const j = await connect(sessions);
  if (offline) { j.socket.close(); await flush(); }
  const id = j.stream.sendTurn(chat, words)!;
  void j.stream.sendPentacleMessage({ streamId: chat, text: words, optimisticId: id }).catch(() => undefined);
  await flush();
  if (offline) {
    for (let i = 0; i < 120 && socket() === j.socket; i++) await jest.advanceTimersByTimeAsync(500);
    authenticate(socket());
    await flush();
    socket().message({ type: 'snapshot', sessions, events: [], capabilities: { outbound_commit_v1: false } });
    await flush();
  }
  expect(writes()).toHaveLength(1);
  const { request_id } = writes()[0];
  const frame = { request_id, to_stream_id: chat };
  const result = (delivery: string) => socket().message({ type: 'send.result', ...frame, delivery });
  const receipt = (state: string) => socket().message({ type: 'send.receipt.get.ok', request_id, found: true,
    receipts: [{ ...frame, state }] });
  if (offline) {
    expect(socket().frames('send.receipt.get')).toContainEqual(expect.objectContaining({ request_id }));
  } else {
    socket().message({ type: 'send.result', ...frame, delivery: 'accepted', coalesced: true, submission_confirmed: false });
    await flush();
    j.stream.__handlePentacleAppStateChangeForTests('background');
    jest.setSystemTime(Date.now() + 31 * 60_000);
    j.stream.__handlePentacleAppStateChangeForTests('active');
    await flush();
    expect(j.stream.getPentacleStreamState().optimisticSends?.[id]).toMatchObject({ status: 'failed',
      failure_reason: 'Delivery unconfirmed. Try again.' });
  }
  return { ...j, id, result, receipt, request_id };
}

type Stream = Awaited<ReturnType<typeof connect>>['stream'];
function expectSent(stream: Stream, id: string) {
  const state = stream.getPentacleStreamState();
  expect(state.optimisticSends?.[id]?.status).toBe('acked');
  const core = require('pentacle-chat-core') as typeof import('pentacle-chat-core');
  const detail = core.selectSessionDetail(state, chat, { visibleCount: 'all' });
  expect(detail?.transcriptItems.find(item => item.optimisticId === id)?.receiptCaption).toBe('sent');
  expect(saved()).toEqual([]);
}

test.each(['result', 'receipt'] as const)('late %s settles an unanswered text and its caption', async source => {
  const j = await start(false);
  j[source]('landed');
  await flush();
  expectSent(j.stream, j.id);
  j.cleanup();
});

test.each([
  ['timeout', 'receipt', 'result'], ['timeout', 'result', 'receipt'],
  ['reconnect', 'receipt', 'result'], ['reconnect', 'receipt', 'receipt'],
] as const)('%s: %s refusal wins over landed %s until Retry', async (mode, refusal, proof) => {
  const j = await start(mode === 'reconnect');
  j[refusal]('not_landed');
  j[proof]('landed');
  await flush();
  expect(j.stream.getPentacleStreamState().optimisticSends?.[j.id]?.status).toBe('failed');
  expect(saved()).toMatchObject([{ frame: { request_id: j.request_id } }]);
  const retry = j.stream.retryOptimisticSend(j.id);
  await flush();
  expect(writes()).toHaveLength(1);
  await expect(retry).resolves.toBe(true);
  expectSent(j.stream, j.id);
  j.cleanup();
});

test.each([true, false])('refusal survives restart, with proof before restart = %s', async early => {
  const j = await start(false);
  j.receipt('not_landed');
  if (early) j.result('landed');
  await flush();
  j.cleanup();
  const again = await connect(sessions);
  if (!early) j.receipt('landed');
  await flush();
  expect(again.stream.getPentacleStreamState().optimisticSends?.[j.id]?.status).toBe('failed');
  expect(saved()).toHaveLength(1);
  const retry = again.stream.retryOptimisticSend(j.id);
  await flush();
  expect(writes()).toHaveLength(1);
  await expect(retry).resolves.toBe(true);
  expectSent(again.stream, j.id);
  again.cleanup();
});

test('a late explicit error also keeps the text until Retry', async () => {
  const j = await start(false);
  socket().message({ type: 'send.error', request_id: j.request_id, error_code: 'pane_unavailable', phase: 'not_started' });
  j.receipt('landed');
  await flush();
  expect(j.stream.getPentacleStreamState().optimisticSends?.[j.id]?.status).toBe('failed');
  expect(saved()).toHaveLength(1);
  await expect(j.stream.retryOptimisticSend(j.id)).resolves.toBe(true);
  expect(writes()).toHaveLength(1);
  j.cleanup();
});

test('a pending write cannot undo a refusal with an ambiguous answer', async () => {
  const j = await start(true);
  j.receipt('not_landed');
  socket().message({ type: 'send.indeterminate', request_id: j.request_id });
  await flush();
  expect(j.stream.getPentacleStreamState().optimisticSends?.[j.id]?.status).toBe('failed');
  expect(saved()).toHaveLength(1);
  j.cleanup();
});

test('proof for another chat cannot settle the half-hour question', async () => {
  const j = await start(false);
  socket().message({ type: 'send.result', request_id: j.request_id, to_stream_id: 'hosta:other', delivery: 'landed' });
  await flush();
  expect(j.stream.getPentacleStreamState().optimisticSends?.[j.id]?.status).toBe('failed');
  expect(saved()).toHaveLength(1);
  j.cleanup();
});

test('an ambiguous reply for another generation settles the call without changing this send', async () => {
  const j = await connect(sessions);
  const id = j.stream.sendTurn(chat, words)!;
  const completed = jest.fn();
  void j.stream.sendPentacleMessage({ streamId: chat, text: words, optimisticId: id }).then(completed, completed);
  await flush();
  const { request_id } = writes()[0];
  const before = j.stream.getPentacleStreamState().optimisticSends?.[id];
  expect(completed).not.toHaveBeenCalled();
  socket().message({ type: 'send.indeterminate', request_id, session_generation: 'replacement' });
  await flush();
  expect(completed).toHaveBeenCalledTimes(1);
  expect(j.stream.getPentacleStreamState().optimisticSends?.[id]).toEqual(before);
  j.cleanup();
});
