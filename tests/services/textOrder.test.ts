// Texts sent one after the other to one chat are written in that order. The service answers no text here.
import {MockWebSocket, authenticate, connect, flush, mockDisk, origin} from '../helpers/outboxTransport';
import {getAssistantStreamId} from '../../src/config/local';

type Journey = Awaited<ReturnType<typeof connect>>;
type Stream = Journey['stream'];
type Frame = Record<string, any>;
const [first, second, third] = ['first made-up text', 'second made-up text', 'third made-up text'];
const chat = 'hosta:chat', otherChat = 'hosta:other-chat', threadChat = 'hosta:thread-chat';
const listed = (stream_id: string) => ({stream_id, host:'hosta', session_name:stream_id.split(':')[1], provider:'codex', online:true,
  session_generation:'chat-generation-1', bootstrap_state:'ready'});
const home = {...origin, stream_id:getAssistantStreamId(), capabilities:{home_direct_reply_v1:true}};
const sessions = [listed(chat), listed(otherChat), listed(threadChat), home];
const show = require('../../pentacle-chat-core/tests/fixtures/thread-wire-v1.json').show;
const lead = {stream_id:threadChat, generation:'chat-generation-1'};
const binding = {threadId:show.thread_id, streamId:threadChat, generation:lead.generation};
const account = '123e4567-e89b-12d3-a456-426614174000', other = '223e4567-e89b-12d3-a456-426614174000';
const credential = (id: string) => 'pentacle-auth-v2:' + Buffer.from(JSON.stringify({
  client_kind:'pentacle-mobile', credential_id:id, proof_key:Buffer.alloc(32, 7).toString('base64url'), version:2,
})).toString('base64url');
const latest = () => MockWebSocket.instances.at(-1)!;
const written = () => MockWebSocket.instances.flatMap(socket => socket.sends());
const order = () => written().map(frame => frame.text ?? frame.message);
const rows = (stream: Stream) => Object.values(stream.getPentacleStreamState().optimisticSends ?? {});
const outbox = () => (require('../../src/services/outboxStore') as typeof import('../../src/services/outboxStore')).outboxStore;
const words = (entry: Frame) => entry.frame?.text ?? entry.frame?.message;
const savedWords = () => outbox().snapshot().entries.map(words).sort();

/** One tap on Send. During a running turn, as after a first text, the composer queues the row and sends it at once. */
function tap(stream: Stream, text: string, streamId = chat, options: Frame = {}) {
  const {registration, replyToMessageId, onSaved} = options;
  const reply = replyToMessageId ? {replyToMessageId} : undefined;
  const id = stream.sendTurn(streamId, text, undefined, reply, registration)
    || stream.enqueueTurn(streamId, text, undefined, reply, {registration});
  expect(id).toBeTruthy();
  if (onSaved) stream.onComposerSaved(id, onSaved);
  void stream.sendPentacleMessage({streamId, text, optimisticId:id, ...reply}).catch(() => undefined);
  return id;
}
/** From now on the save of `text` waits until the returned function is called. Every other one is immediate. */
function holdSave(text: string) {
  const store = outbox() as any, commit = store.commit.bind(store);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  store.commit = async (entry: Frame) => { if (entry.kind === 'text' && words(entry) === text) await held; return commit(entry); };
  return async () => { release(); await flush(); };
}
function refuseSave(text: string) {
  const store = outbox() as any, commit = store.commit.bind(store);
  store.commit = async (entry: Frame) => { if (entry.kind === 'text' && words(entry) === text) throw new Error('ENOSPC'); return commit(entry); };
}
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 5000) {
    await jest.advanceTimersByTimeAsync(Math.min(left, 5000));
    if (latest().readyState === MockWebSocket.OPEN) latest().message({type:'pong'});
  }
  await flush();
}
async function lose() { latest().close(); await flush(); }
async function goodConnection(socket?: MockWebSocket) {
  const before = MockWebSocket.instances.length;
  for (let waited = 0; !socket && waited < 60_000 && MockWebSocket.instances.length === before; waited += 500) await jest.advanceTimersByTimeAsync(500);
  authenticate(socket ?? latest()); await flush();
  latest().message({type:'snapshot', sessions, events:[], capabilities:{outbound_commit_v1:false}}); await flush();
}
/** The app starts again with what is on disk. No connection has been greeted yet. */
async function restart(before: {cleanup: () => void}, beforeConnecting?: () => void) {
  await lose();
  before.cleanup();
  jest.resetModules();
  MockWebSocket.instances = [];
  const stream = require('../../src/services/pentacleStream') as Stream;
  beforeConnecting?.();
  stream.setPentacleAuthToken(credential(account));
  const cleanup = stream.subscribePentacleStream(jest.fn());
  await jest.advanceTimersByTimeAsync(0); await flush();
  return {stream, cleanup};
}
/** Nothing more goes out later, with a new connection either. */
async function staysAt(expected: string[]) {
  expect(order()).toEqual(expected);
  await pass(15_000);
  await lose(); await goodConnection(); await pass(15_000);
  expect(order()).toEqual(expected);
}

describe('the save of the first text takes longer', () => {
  test.each([false, true])('two quick taps, held: %s', async held => {
    const j = await connect(sessions);
    const release = held ? holdSave(first) : flush;
    tap(j.stream, first); tap(j.stream, second); await flush();
    await release();
    await staysAt([first, second]);
    j.cleanup();
  });
  test.each([false, true])('two texts that waited for a connection, held: %s', async held => {
    const j = await connect(sessions);
    await lose();
    tap(j.stream, first); await jest.advanceTimersByTimeAsync(5); tap(j.stream, second); await flush();
    const release = held ? holdSave(first) : flush;
    await goodConnection();
    await release();
    await staysAt([first, second]);
    j.cleanup();
  });
  test('the second cannot be saved: the third still waits for the first', async () => {
    const j = await connect(sessions);
    const release = holdSave(first);
    refuseSave(second);
    tap(j.stream, first); const failed = tap(j.stream, second); tap(j.stream, third); await flush();
    expect(order()).toEqual([]);
    expect(rows(j.stream).find(row => row.optimistic_id === failed)?.status).toBe('failed');
    await release();
    expect(order()).toEqual([first, third]);
    j.cleanup();
  });
  test('the second is safe on the phone and leaves its box before its turn comes', async () => {
    const j = await connect(sessions);
    const release = holdSave(first), onSaved = jest.fn();
    tap(j.stream, first, home.stream_id, {replyToMessageId:'assistant-line-1'});
    tap(j.stream, second, home.stream_id, {replyToMessageId:'assistant-line-1', onSaved}); await flush();
    expect([order(), savedWords(), onSaved.mock.calls.length]).toEqual([[], [second], 1]);
    await release();
    expect(order()).toEqual([first, second]);
    j.cleanup();
  });
});

test('two texts in a thread chat, the check of the first answered later', async () => {
  const j = await connect(sessions);
  const checks = () => latest().frames('thread_ledger.thread.show');
  tap(j.stream, first, threadChat, {registration:binding}); tap(j.stream, second, threadChat, {registration:binding}); await flush();
  const answered = new Set<string>();
  for (let open = checks(); open.length; open = checks().filter(frame => !answered.has(frame.request_id))) {
    const {request_id} = open.at(-1)!;
    answered.add(request_id);
    latest().message({...show, lead, chat:lead, lead_qualifies:true, request_id}); await flush();
  }
  expect(order()).toEqual([first, second]);
  // The second was checked at its turn, so its check could not grow old behind the first.
  const sent = latest().sent.filter(frame => ['send', 'thread_ledger.thread.show'].includes(frame.type)).map(frame => frame.type);
  expect(sent).toEqual(['thread_ledger.thread.show', 'send', 'thread_ledger.thread.show', 'send']);
  j.cleanup();
});

describe('after a restart', () => {
  async function waiting(texts: string[]) {
    const j = await connect(sessions);
    await lose();
    for (const text of texts) { tap(j.stream, text); await jest.advanceTimersByTimeAsync(5); }
    await flush();
    return j;
  }
  test('three waiting texts whose folders lie in another order', async () => {
    const j = await waiting([first, second, third]);
    const files = [...mockDisk].reverse();
    mockDisk.clear();
    for (const [path, bytes] of files) mockDisk.set(path, bytes);
    const again = await restart(j);
    await goodConnection(latest());
    await staysAt([first, second, third]);
    again.cleanup();
  });
  test('a new text written before the saved ones are read', async () => {
    const j = await waiting([first, second]);
    let read!: () => void;
    const again = await restart(j, () => {
      const store = outbox() as any, recover = store.recover.bind(store), held = new Promise<void>(resolve => { read = resolve; });
      store.recover = async () => { await held; return recover(); };
    });
    await goodConnection(latest());
    await lose();
    tap(again.stream, third); await flush();
    read(); await flush();
    await goodConnection();
    await staysAt([first, second, third]);
    again.cleanup();
  });
  test('two new texts on a good connection, before the saved one is read', async () => {
    const j = await waiting([first]);
    let read!: () => void;
    const again = await restart(j, () => {
      const store = outbox() as any, recover = store.recover.bind(store), held = new Promise<void>(resolve => { read = resolve; });
      store.recover = async () => { await held; return recover(); };
    });
    await goodConnection(latest());
    tap(again.stream, second); tap(again.stream, third); await flush();
    expect(order()).toEqual([]);
    read(); await flush();
    await staysAt([first, second, third]);
    again.cleanup();
  });
  test('two new texts, then a new connection, before the saved one is read', async () => {
    const j = await waiting([first]);
    let read!: () => void;
    const again = await restart(j, () => {
      const store = outbox() as any, recover = store.recover.bind(store), held = new Promise<void>(resolve => { read = resolve; });
      store.recover = async () => { await held; return recover(); };
    });
    await goodConnection(latest());
    tap(again.stream, second); tap(again.stream, third); await flush();
    expect(order()).toEqual([]);
    await lose(); await goodConnection();
    read(); await flush();
    await staysAt([first, second, third]);
    again.cleanup();
  });
});

describe('the first text does not go out in its turn', () => {
  test('discarded during its save: the second goes out once, the first never', async () => {
    const j = await connect(sessions);
    const release = holdSave(first);
    const id = tap(j.stream, first); await flush();
    await pass(31 * 60_000);
    await expect(j.stream.discardFailedOptimisticSend(id)).resolves.toBe(true);
    tap(j.stream, second); await flush();
    await release();
    await staysAt([second]);
    expect(savedWords()).toEqual([second]);
    j.cleanup();
  });
  test.each(['after', 'before'])('the connection ends during its save, which ends %s the next one: each goes out once, in order', async when => {
    const j = await connect(sessions);
    const release = holdSave(first);
    tap(j.stream, first); tap(j.stream, second); await flush();
    await lose();
    if (when === 'before') await release();
    await goodConnection();
    expect(order()).toEqual(when === 'before' ? [first, second] : []);
    await release();
    await staysAt([first, second]);
    j.cleanup();
  });
  test('its save takes more than ten seconds: the second goes out then, the first once when it is saved', async () => {
    const j = await connect(sessions);
    const release = holdSave(first);
    tap(j.stream, first); tap(j.stream, second); await flush();
    await pass(9900);
    expect(order()).toEqual([]);
    await pass(200);
    expect(order()).toEqual([second]);
    await pass(5000);
    await release();
    await staysAt([second, first]);
    j.cleanup();
  });
  test('a save that hangs is waited for once: the texts after it keep their own order', async () => {
    const j = await connect(sessions);
    holdSave('hanging'); tap(j.stream, 'hanging'); tap(j.stream, first); await flush();
    await pass(11_000);
    expect(order()).toEqual([first]);
    const release = holdSave(second);
    tap(j.stream, second); tap(j.stream, third); await flush();
    expect(order()).toEqual([first]);
    // Longer than the hanging one could still hold them, shorter than their own ten seconds.
    await pass(9000);
    expect(order()).toEqual([first]);
    await release();
    expect(order()).toEqual([first, second, third]);
    tap(j.stream, 'a last one'); await flush();
    expect(order()).toEqual([first, second, third, 'a last one']);
    j.cleanup();
  });
  test('a text in a thread chat waits, then its connection is replaced: it says so, Retry sends it once', async () => {
    const j = await connect(sessions);
    const release = holdSave(first);
    tap(j.stream, first, threadChat); const id = tap(j.stream, second, threadChat, {registration:binding}); await flush();
    await lose(); await goodConnection();
    await release();
    const row = () => rows(j.stream).find(item => item.optimistic_id === id);
    expect([order(), row()?.status]).toEqual([[first], 'failed']);
    void j.stream.retryOptimisticSend(id).catch(() => undefined); await flush();
    const {request_id} = latest().frames('thread_ledger.thread.show').at(-1)!;
    latest().message({...show, lead, chat:lead, lead_qualifies:true, request_id}); await flush();
    await staysAt([first, second]);
    j.cleanup();
  });
});

describe('something changes while the second waits', () => {
  test('another account signs in: nothing goes out under it, both go out once under their own', async () => {
    const j = await connect(sessions);
    const release = holdSave(first);
    tap(j.stream, first); tap(j.stream, second); await flush();
    j.stream.setPentacleAuthToken(credential(other)); await flush();
    await goodConnection();
    await release();
    await pass(15_000);
    expect(order()).toEqual([]);
    j.stream.setPentacleAuthToken(credential(account)); await flush();
    await goodConnection();
    // The save of the first was asked for under its own account and ended under the other one.
    await staysAt([first, second]);
    j.cleanup();
  });
  test('the saved texts are those of another account: the second is not written', async () => {
    const j = await connect(sessions);
    const release = holdSave(first);
    tap(j.stream, first); tap(j.stream, second); await flush();
    void outbox().setScope({serverIdentity:'ws://default.example/ws', credentialId:other}); await flush();
    await release();
    expect(order()).toEqual([]);
    j.cleanup();
  });
  test('the first gets a new request ID: each goes out once', async () => {
    const before = await connect(sessions);
    const id = tap(before.stream, first); await flush();
    const {request_id} = written()[0];
    jest.setSystemTime(Date.now() + 31 * 60_000);
    const j = await restart(before);
    await goodConnection(latest());
    expect([order(), rows(j.stream).map(row => row.status)]).toEqual([[], ['failed']]);
    const release = holdSave(first);
    void j.stream.retryOptimisticSend(id); await flush();
    tap(j.stream, second); await flush();
    latest().message({type:'send.receipt.get.ok', request_id, found:true, receipts:[{request_id, to_stream_id:chat, state:'not_landed'}]});
    void j.stream.retryOptimisticSend(id); await flush();
    const next = rows(j.stream).find(row => row.optimistic_id === id)!.request_id;
    expect(next).not.toBe(request_id);
    expect(order()).toEqual([]);
    await release();
    expect(order().sort()).toEqual([first, second]);
    expect(written().find(frame => frame.text === first)!.request_id).toBe(next);
    j.cleanup();
  });
});

test('another chat is not held back', async () => {
  const j = await connect(sessions);
  const release = holdSave(first);
  tap(j.stream, first); tap(j.stream, second, otherChat); await flush();
  expect(order()).toEqual([second]);
  await release();
  expect(order()).toEqual([second, first]);
  j.cleanup();
});
test('the same send started twice takes one turn', async () => {
  const j = await connect(sessions);
  const release = holdSave(first);
  const id = j.stream.enqueueTurn(chat, first)!;
  j.stream.dispatchQueuedSendsByOptimisticId(chat, id); j.stream.dispatchQueuedSendsByOptimisticId(chat, id);
  tap(j.stream, second); await flush();
  await release();
  // At once, not after ten seconds behind a turn that nobody ends.
  await staysAt([first, second]);
  j.cleanup();
});
