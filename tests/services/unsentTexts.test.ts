// A text never stays unsent without a word: it goes out once, or its row says it did not and Retry sends it.
import {MockWebSocket, authenticate, connect, flush, image, mockDisk, origin} from '../helpers/outboxTransport';
import {getAssistantStreamId} from '../../src/config/local';

type Journey = Awaited<ReturnType<typeof connect>>;
type Stream = Journey['stream'];
type Frame = Record<string, any>;
const words = 'Made-up unsent words';
const unconfirmed = 'Delivery unconfirmed. Try again.';
const chat = 'hosta:chat';
const ordinary = {stream_id:chat, host:'hosta', session_name:'chat', provider:'codex', online:true, session_generation:'chat-generation-1'};
const home = {...origin, stream_id:getAssistantStreamId(), capabilities:{home_direct_reply_v1:true}};
const sessions = [ordinary, home];
const account = '123e4567-e89b-12d3-a456-426614174000';
const latest = () => MockWebSocket.instances.at(-1)!;
const isText = (frame: Frame) => frame.type === 'send' && (frame.text ?? frame.message) === words;
const texts = () => MockWebSocket.instances.flatMap(socket => socket.sent.filter(isText));
const dismissals = () => MockWebSocket.instances.flatMap(socket => socket.frames('question.dismiss'));
const rows = (stream: Stream) => Object.values(stream.getPentacleStreamState().optimisticSends ?? {});
const outbox = () => (require('../../src/services/outboxStore') as typeof import('../../src/services/outboxStore')).outboxStore;
const saved = () => outbox().snapshot().entries;
// The clock moves on without a timer, as on a suspended phone.
const minutes = (n: number) => jest.setSystemTime(Date.now() + n * 60_000);
const credential = (id: string) => 'pentacle-auth-v2:' + Buffer.from(JSON.stringify({
  client_kind:'pentacle-mobile', credential_id:id, proof_key:Buffer.alloc(32, 7).toString('base64url'), version:2,
})).toString('base64url');
const landed = (request_id: string) => latest().message({type:'send.result', request_id, delivery:'landed'});

async function lose(socket = latest()) { socket.close(); await flush(); }
async function nextAttempt() {
  const before = MockWebSocket.instances.length;
  for (let waited = 0; waited < 60_000 && MockWebSocket.instances.length === before; waited += 500) await jest.advanceTimersByTimeAsync(500);
  return latest();
}
const list = (listed: unknown[] = sessions) => latest().message({type:'session.inventory', sessions:listed});
async function goodConnection(listed: unknown[] | undefined = sessions, opened?: MockWebSocket) {
  const socket = opened ?? await nextAttempt();
  authenticate(socket);
  await flush();
  socket.message({type:'snapshot', ...(listed && {sessions:listed}), events:[], capabilities:{outbound_commit_v1:false}});
  await flush();
  await jest.advanceTimersByTimeAsync(1000);
  await flush();
  return socket;
}
async function restart(before: {cleanup: () => void}, listed: unknown[] = sessions, online = true) {
  await lose();
  before.cleanup();
  jest.resetModules();
  MockWebSocket.instances = [];
  const stream = require('../../src/services/pentacleStream') as Stream;
  stream.setPentacleAuthToken(credential(account));
  const cleanup = stream.subscribePentacleStream(jest.fn());
  if (online) await goodConnection(listed);
  else { await jest.advanceTimersByTimeAsync(0); await flush(); }
  return {stream, cleanup};
}
function write(j: {stream: Stream}, options: {replyToMessageId?: string; originGeneration?: string} = {}, streamId = chat) {
  const {originGeneration, ...reply} = options;
  const id = j.stream.sendTurn(streamId, words, undefined, reply)!;
  expect(id).toBeTruthy();
  void j.stream.sendPentacleMessage({streamId, text:words, optimisticId:id, ...options}).catch(() => undefined);
  return id;
}
/** Holds every save from now on until the returned function is called. */
function slowDisk() {
  const store = outbox() as any, commit = store.commit.bind(store);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  store.commit = async (entry: unknown) => { await held; return commit(entry); };
  return () => { store.commit = commit; release(); };
}
/** Refuses every save of an outgoing record from now on until the returned function is called. */
function fullDisk() {
  const store = outbox() as any, commit = store.commit.bind(store);
  store.commit = async (entry: Frame) => { if (entry.kind === 'text') throw new Error('ENOSPC'); return commit(entry); };
  return () => { store.commit = commit; };
}
async function idle(n: number, healthy = false) {
  for (let i = 0; i < n * 12; i++) {
    await jest.advanceTimersByTimeAsync(5000);
    if (healthy) latest().message({type:'pong'});
  }
}
/** The one row says it was not confirmed, nothing was written, and one tap sends it once under the same request ID. */
async function asksThenRetrySendsOnce(stream: Stream) {
  expect(texts()).toHaveLength(0);
  expect(rows(stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed, text:words}]);
  const {optimistic_id, request_id} = rows(stream)[0];
  const retried = stream.retryOptimisticSend(optimistic_id);
  await flush();
  expect(texts().map(frame => frame.request_id)).toEqual([request_id]);
  landed(request_id);
  await expect(retried).resolves.toBe(true);
  await flush();
  await lose();
  await goodConnection();
  expect(texts()).toHaveLength(1);
  expect(saved()).toEqual([]);
}

// Each holds a text for 29 minutes and lets it go two minutes later.
const gates: Record<string, (j: Journey) => Promise<void>> = {
  'the session list': async j => {
    await lose(); write(j, {originGeneration:ordinary.session_generation}); await flush();
    minutes(29);
    const socket = await nextAttempt();
    authenticate(socket); await flush();
    expect(rows(j.stream)[0].status).toBe('queued');
    minutes(2);
    socket.message({type:'snapshot', sessions, events:[], capabilities:{}}); await flush();
  },
  'the reply gate': async j => {
    await lose(); write(j, {replyToMessageId:'assistant-line-1'}, home.stream_id); await flush();
    minutes(29);
    const socket = await nextAttempt();
    authenticate(socket); await flush();
    expect(rows(j.stream)[0].status).toBe('queued');
    minutes(2);
    socket.message({type:'snapshot', sessions, events:[], capabilities:{}}); await flush();
  },
  'a connection greeted but not yet accepted': async j => {
    await lose();
    const socket = await nextAttempt();
    authenticate(socket); await flush();
    write(j); await flush();
    minutes(31);
    socket.message({type:'snapshot', sessions, events:[], capabilities:{}}); await flush();
  },
  'a running turn': async j => {
    const id = j.stream.enqueueTurn(chat, words)!;
    minutes(31);
    j.stream.dispatchQueuedSendsByOptimisticId(chat, id); await flush();
  },
  'a slow save': async j => {
    const release = slowDisk();
    write(j); await flush();
    minutes(31);
    release(); await flush();
  },
};
describe('older than 30 minutes at the write itself', () => {
  test.each(Object.keys(gates))('held by %s: not written, it asks, Retry sends it once', async gate => {
    const j = await connect(sessions);
    await gates[gate](j);
    expect(saved()).toMatchObject([{kind:'text', error:unconfirmed}]);
    await asksThenRetrySendsOnce(j.stream);
    j.cleanup();
  });
  test('a save that ends at 29 minutes is written', async () => {
    const j = await connect(sessions);
    const release = slowDisk();
    write(j); await flush();
    minutes(29);
    release(); await flush();
    expect(texts()).toHaveLength(1);
    j.cleanup();
  });
  test('Retry of an old text whose message ID the service refuses goes out under the new one', async () => {
    const j = await connect(sessions);
    await gates['a running turn'](j);
    void j.stream.retryOptimisticSend(rows(j.stream)[0].optimistic_id).catch(() => undefined);
    await flush();
    latest().message({type:'send.error', request_id:texts()[0].request_id, error_code:'optimistic_id_conflict'});
    await flush();
    expect(texts()).toHaveLength(2);
    expect(rows(j.stream)).toMatchObject([{status:'dispatched', request_id:texts()[1].request_id}]);
    j.cleanup();
  });
});

describe('seen in time', () => {
  test('offline with the app open: it asks without a new connection', async () => {
    const j = await connect(sessions);
    await lose(); write(j); await flush();
    await idle(29);
    expect(rows(j.stream)).toMatchObject([{status:'queued'}]);
    await idle(2);
    expect(MockWebSocket.instances.slice(1).every(socket => socket.sent.length === 0)).toBe(true);
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed}]);
    expect(saved()).toMatchObject([{error:unconfirmed}]);
    j.cleanup();
  });
  test('two texts ask each at its own time', async () => {
    const j = await connect(sessions);
    await lose(); write(j); await flush();
    await idle(20);
    write(j, undefined, home.stream_id); await flush();
    await idle(11);
    expect(rows(j.stream).map(row => row.status).sort()).toEqual(['failed', 'queued']);
    await idle(20);
    expect(rows(j.stream).map(row => row.status)).toEqual(['failed', 'failed']);
    j.cleanup();
  });
  test('connected and held behind a running turn', async () => {
    const j = await connect(sessions);
    j.stream.enqueueTurn(chat, words);
    await idle(31, true);
    expect(MockWebSocket.instances).toEqual([j.socket]);
    await asksThenRetrySendsOnce(j.stream);
    j.cleanup();
  });
  test('the app comes to the front after 31 minutes', async () => {
    const j = await connect(sessions);
    await lose(); write(j); await flush();
    j.stream.__handlePentacleAppStateChangeForTests('background');
    minutes(31);
    j.stream.__handlePentacleAppStateChangeForTests('active');
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed}]);
    j.cleanup();
  });
  test('accepted without a proof it says so after 30 minutes, and a Retry sends the same request ID', async () => {
    const j = await connect(sessions);
    const id = write(j); await flush();
    const {request_id} = texts()[0];
    latest().message({type:'send.result', request_id, to_stream_id:chat, delivery:'accepted', coalesced:true, submission_confirmed:false});
    await flush();
    await idle(29, true);
    expect(rows(j.stream)).toMatchObject([{status:'indeterminate'}]);
    await idle(2, true);
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed}]);
    const retried = j.stream.retryOptimisticSend(id);
    await flush();
    expect(texts().map(frame => frame.request_id)).toEqual([request_id, request_id]);
    landed(request_id);
    await expect(retried).resolves.toBe(true);
    expect(rows(j.stream)).toMatchObject([{status:'acked'}]);
    j.cleanup();
  });
  test('written and never answered, with another chat open: it asks 30 minutes after its last write', async () => {
    const j = await connect(sessions);
    write(j); await flush();
    await lose(); await goodConnection();
    await idle(29, true);
    expect(rows(j.stream)).toMatchObject([{status:'dispatched'}]);
    await idle(2, true);
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed}]);
    expect(texts()).toHaveLength(1);
    const {optimistic_id, request_id} = rows(j.stream)[0];
    await lose(); await goodConnection();
    void j.stream.retryOptimisticSend(optimistic_id); await flush();
    expect(texts().map(frame => frame.request_id)).toEqual([request_id, request_id]);
    j.cleanup();
  });
  test('a text the agent has queued, or that an approval prompt holds, keeps what it says', async () => {
    const j = await connect(sessions);
    write(j); await flush();
    latest().message({type:'send.result', request_id:texts()[0].request_id, to_stream_id:chat, delivery:'landed', provider_queued:true});
    write(j, {}, home.stream_id); await flush();
    latest().message({type:'send.result', request_id:texts()[1].request_id, to_stream_id:home.stream_id, delivery:'committed_pending_proof',
      submission_confirmed:false, reason:'provider_prompt_waiting'});
    await flush();
    const before = rows(j.stream).map(row => row.status);
    await idle(31, true);
    expect(rows(j.stream).map(row => row.status)).toEqual(before);
    expect(before).toEqual(['acked', 'indeterminate']);
    j.cleanup();
  });
  test('a text seen in the agent\'s queue without proof reads Queued and still asks after 30 minutes', async () => {
    const j = await connect(sessions);
    write(j); await flush();
    const {request_id} = texts()[0];
    const pending = {request_id, to_stream_id:chat, state:'accepted', delivery:'committed_pending_proof', reason:'submit_unconfirmed',
      submission_confirmed:false, action_committed:true, confirmation_pending:true};
    latest().message({type:'send.result', ...pending, provider_queued:true}); await flush();
    latest().message({type:'send.receipt.get.ok', found:true, receipts:[pending]}); await flush();
    await idle(29, true);
    expect(rows(j.stream)).toMatchObject([{status:'indeterminate', provider_queue_seen:true}]);
    expect(rows(j.stream)[0].provider_queued).toBeUndefined();
    await idle(2, true);
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed}]);
    expect(texts()).toHaveLength(1);
    void j.stream.retryOptimisticSend(rows(j.stream)[0].optimistic_id); await flush();
    expect(rows(j.stream)[0].provider_queue_seen).toBeUndefined();
    j.cleanup();
  });
  test('a photo and an answer that travels as its own frame are left alone', async () => {
    const j = await connect(sessions);
    await lose();
    const photo = j.stream.sendTurn(chat, words, [{key:'local', mime:'image/jpeg'}])!;
    await j.stream.sendPhotoOutbox(photo, [image]).catch(() => undefined);
    const answer = j.stream.beginOptimisticQuestionAnswer({streamId:chat, text:'Made-up answer', questionId:'question-1'});
    await j.stream.answerDaemonPrompt({questionId:'question-1', text:'Made-up answer'});
    j.stream.queueOptimisticQuestionAnswer(answer);
    await idle(31);
    expect(rows(j.stream).map(row => row.status)).not.toContain('failed');
    j.cleanup();
  });
});

test('a Retry without a connection still says that the text may have arrived', async () => {
  const j = await connect(sessions);
  write(j); await flush();
  const {request_id} = texts()[0];
  await lose();
  await idle(31);
  const {optimistic_id} = rows(j.stream)[0];
  for (let tap = 0; tap < 2; tap++) {
    const retried = j.stream.retryOptimisticSend(optimistic_id);
    await jest.advanceTimersByTimeAsync(20_000);
    await expect(retried).resolves.toBe(false);
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed, request_id}]);
  }
  expect(texts()).toHaveLength(1);
  j.cleanup();
});

describe('the row fails while its save still runs', () => {
  test('Retry meets the save that is still running: written once', async () => {
    const j = await connect(sessions);
    const release = slowDisk();
    const id = write(j); await flush();
    await idle(31, true);
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed}]);
    const retried = j.stream.retryOptimisticSend(id);
    await flush();
    release(); await flush();
    expect(texts().map(frame => frame.request_id)).toEqual([rows(j.stream)[0].request_id]);
    landed(texts()[0].request_id);
    await expect(retried).resolves.toBe(true);
    j.cleanup();
  });
  test('the link is lost during the save of a Retry: it still asks, the next Retry keeps the request ID', async () => {
    const j = await connect(sessions);
    write(j); await flush();
    const {request_id} = texts()[0];
    minutes(31);
    const again = await restart(j);
    const {optimistic_id} = rows(again.stream)[0];
    const release = slowDisk();
    const retried = again.stream.retryOptimisticSend(optimistic_id);
    await flush();
    await lose();
    release(); await flush();
    await expect(retried).resolves.toBe(false);
    expect(texts()).toHaveLength(0);
    expect(rows(again.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed, request_id}]);
    await goodConnection();
    void again.stream.retryOptimisticSend(optimistic_id); await flush();
    expect(texts().map(frame => frame.request_id)).toEqual([request_id]);
    again.cleanup();
  });
  test('nothing is written afterwards, the saved entry carries the failure, a restart shows one row', async () => {
    const j = await connect(sessions);
    const release = slowDisk();
    write(j); await flush();
    await idle(31, true);
    expect(rows(j.stream)).toMatchObject([{status:'failed'}]);
    release(); await flush();
    expect(texts()).toHaveLength(0);
    expect(saved()).toMatchObject([{kind:'text', error:unconfirmed}]);
    const again = await restart(j);
    await asksThenRetrySendsOnce(again.stream);
    again.cleanup();
  });
  test('discarded: nothing is written and nothing comes back', async () => {
    const j = await connect(sessions);
    const release = slowDisk();
    const id = write(j); await flush();
    await idle(31, true);
    await expect(j.stream.discardFailedOptimisticSend(id)).resolves.toBe(true);
    release(); await flush();
    await jest.advanceTimersByTimeAsync(1000);
    expect([texts(), saved(), rows(j.stream)]).toEqual([[], [], []]);
    const again = await restart(j);
    expect([texts(), rows(again.stream)]).toEqual([[], []]);
    again.cleanup();
  });
});

describe('the row changed while its text was being saved', () => {
  async function savingRetry() {
    const j = await connect(sessions);
    write(j); await flush();
    minutes(31);
    const again = await restart(j);
    const {optimistic_id, request_id} = rows(again.stream)[0];
    return {again, optimistic_id, request_id};
  }
  test('delivered: a Retry is not written, reports no error and leaves nothing saved', async () => {
    const {again, optimistic_id, request_id} = await savingRetry();
    const release = slowDisk();
    const retried = again.stream.retryOptimisticSend(optimistic_id); await flush();
    landed(request_id); await flush();
    release();
    await expect(retried).resolves.toBe(true);
    await flush();
    expect([texts(), saved()]).toEqual([[], []]);
    expect(rows(again.stream)).toMatchObject([{status:'acked'}]);
    again.cleanup();
  });
  test('delivered while a Retry waits for the connection: no error, not written again', async () => {
    const j = await connect(sessions);
    write(j); await flush();
    await lose();
    await idle(31);
    const {optimistic_id, request_id} = rows(j.stream)[0];
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed}]);
    const retried = j.stream.retryOptimisticSend(optimistic_id); await flush();
    expect(rows(j.stream)).toMatchObject([{status:'dispatched'}]);
    authenticate(latest()); await flush();
    landed(request_id); await flush();
    await expect(retried).resolves.toBe(true);
    expect(texts()).toHaveLength(1);
    j.cleanup();
  });
  test('delivered, then the disk is full: not called failed', async () => {
    const {again, optimistic_id, request_id} = await savingRetry();
    fullDisk();
    const release = slowDisk();
    const retried = again.stream.retryOptimisticSend(optimistic_id); await flush();
    landed(request_id); await flush();
    release();
    await expect(retried).resolves.toBe(true);
    expect(rows(again.stream)).toMatchObject([{status:'acked'}]);
    expect(texts()).toHaveLength(0);
    again.cleanup();
  });
  test('refused and sent again under a new request ID: only the new one is written', async () => {
    const {again, optimistic_id, request_id} = await savingRetry();
    const release = slowDisk();
    const first = again.stream.retryOptimisticSend(optimistic_id); await flush();
    latest().message({type:'send.receipt.get.ok', request_id, found:true, receipts:[{request_id, to_stream_id:chat, state:'not_landed'}]});
    void again.stream.retryOptimisticSend(optimistic_id); await flush();
    const next = rows(again.stream)[0].request_id;
    expect(next).not.toBe(request_id);
    release(); await flush();
    await expect(first).resolves.toBe(true);
    expect(texts().map(frame => frame.request_id)).toEqual([next]);
    expect(rows(again.stream)).toMatchObject([{status:'dispatched', request_id:next}]);
    expect(saved()).toMatchObject([{frame:{request_id:next}}]);
    again.cleanup();
  });
});

test.each([29, 31])('a restart %s minutes after a write without an answer: again only under the same request ID', async waited => {
  const j = await connect(sessions);
  write(j); await flush();
  const {request_id} = texts()[0];
  minutes(waited);
  const again = await restart(j);
  expect(texts().map(frame => frame.request_id)).toEqual(waited === 29 ? [request_id] : []);
  expect(rows(again.stream)).toMatchObject([waited === 29 ? {status:'dispatched', request_id} : {status:'failed', failure_reason:unconfirmed, request_id}]);
  again.cleanup();
});

describe('the answer to a question card in a chat', () => {
  const dismiss = (j: Journey) => j.stream.dismissQuestion({host:'hosta', sessionName:'chat', questionKey:'key-1'} as any);
  const answer = (j: Journey, optimisticId: string) => j.stream.sendPentacleMessage({host:'hosta', sessionName:'chat', text:words, optimisticId});
  test('the link is lost between the dismissal and the text: it asks, Retry sends it once', async () => {
    const j = await connect(sessions);
    const id = j.stream.beginOptimisticQuestionAnswer({streamId:chat, text:words});
    await dismiss(j);
    await lose();
    await expect(answer(j, id)).rejects.toThrow();
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed}]);
    await goodConnection();
    await asksThenRetrySendsOnce(j.stream);
    j.cleanup();
  });
  test('the link is lost while the text is being saved', async () => {
    const j = await connect(sessions);
    const id = j.stream.beginOptimisticQuestionAnswer({streamId:chat, text:words});
    await dismiss(j);
    const release = slowDisk();
    const sent = Promise.resolve(answer(j, id)).catch(() => 'refused'); await flush();
    await lose();
    release();
    await expect(sent).resolves.toBe('refused');
    await flush();
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed}]);
    await goodConnection();
    await asksThenRetrySendsOnce(j.stream);
    j.cleanup();
  });
  test('the link is lost after the text was written: not written again, not called unsent', async () => {
    const j = await connect(sessions);
    const id = j.stream.beginOptimisticQuestionAnswer({streamId:chat, text:words});
    await dismiss(j);
    const sent = Promise.resolve(answer(j, id)).catch(() => 'cut'); await flush();
    expect(texts()).toHaveLength(1);
    await lose();
    await expect(sent).resolves.toBe('cut');
    expect(rows(j.stream)).toMatchObject([{status:'dispatched'}]);
    await goodConnection();
    expect(texts()).toHaveLength(1);
    j.cleanup();
  });
});

describe('the older card kind, answered offline', () => {
  async function answered() {
    const j = await connect(sessions);
    await lose();
    const id = j.stream.beginOptimisticQuestionAnswer({streamId:chat, text:words});
    const kept = await j.stream.persistLegacyAnswer({streamId:chat, optimisticId:id, host:'hosta', sessionName:'chat', questionKey:'key-1', text:words});
    await kept!.dispatch().catch(() => undefined);
    await flush();
    return j;
  }
  test('a restart at 29 minutes sends the dismissal and the text once', async () => {
    const j = await answered();
    minutes(29);
    const again = await restart(j);
    expect([dismissals(), texts()]).toMatchObject([[{question_key:'key-1'}], [{text:words}]]);
    expect(rows(again.stream)).toMatchObject([{status:'dispatched'}]);
    landed(texts()[0].request_id); await flush();
    await lose(); await goodConnection();
    expect([dismissals().length, texts().length, saved().length]).toEqual([1, 1, 0]);
    again.cleanup();
  });
  test('a restart at 31 minutes sends neither: it asks, Retry sends the text', async () => {
    const j = await answered();
    minutes(31);
    const again = await restart(j);
    await asksThenRetrySendsOnce(again.stream);
    expect(dismissals()).toEqual([]);
    again.cleanup();
  });
  test('a restart at 31 minutes without a connection shows it at once', async () => {
    const j = await answered();
    minutes(31);
    const again = await restart(j, sessions, false);
    expect(rows(again.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed, text:words}]);
    await goodConnection(sessions, latest());
    await asksThenRetrySendsOnce(again.stream);
    expect(dismissals()).toEqual([]);
    again.cleanup();
  });
  test('the app ended between saving the failed text and removing the answer: the failed text counts', async () => {
    const j = await answered();
    const [parent] = saved() as any[];
    await outbox().put({...parent.send, error:unconfirmed});
    expect(saved()).toHaveLength(2);
    minutes(2);
    const again = await restart(j, sessions, false);
    const release = slowDisk();
    await goodConnection(sessions, latest());
    expect([dismissals(), texts()]).toEqual([[], []]);
    release(); await flush();
    expect(saved()).toMatchObject([{kind:'text', error:unconfirmed}]);
    await asksThenRetrySendsOnce(again.stream);
    again.cleanup();
  });
  /** Every change of a saved entry asked for from now on, with the account it was asked under. */
  function changes() {
    const store = outbox() as any, seen: unknown[] = [];
    for (const name of ['put', 'update', 'remove']) {
      const real = store[name].bind(store);
      store[name] = (...args: unknown[]) => { seen.push([name, store.scopeHash()]); return real(...args); };
    }
    return seen;
  }
  const other = '223e4567-e89b-12d3-a456-426614174000';
  test('the account changes while the failed text is being saved: nothing is removed under the other one', async () => {
    const j = await answered();
    const own = outbox().scopeHash();
    const release = slowDisk(), seen = changes();
    await idle(31);
    j.stream.setPentacleAuthToken(credential(other)); await flush();
    expect(outbox().scopeHash()).not.toBe(own);
    release(); await flush();
    expect(seen).toContainEqual(['put', own]);
    expect(seen.filter(([, scope]: any) => scope !== own)).toEqual([]);
    j.cleanup();
  });
  test('the account changes during the dismissal: nothing is written or removed under the other one', async () => {
    const j = await connect(sessions);
    const id = j.stream.beginOptimisticQuestionAnswer({streamId:chat, text:words});
    const kept = await j.stream.persistLegacyAnswer({streamId:chat, optimisticId:id, host:'hosta', sessionName:'chat', questionKey:'key-1', text:words});
    const own = outbox().scopeHash(), seen = changes();
    const work = kept!.dispatch();
    void outbox().setScope({serverIdentity:'ws://default.example/ws', credentialId:other});
    await flush();
    await work;
    expect(dismissals()).toHaveLength(1);
    expect(seen.filter(([, scope]: any) => scope !== own)).toEqual([]);
    expect(texts()).toEqual([]);
    j.cleanup();
  });
  test('with the app open it asks at 30 minutes, and neither goes out later', async () => {
    const j = await answered();
    await idle(31);
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed}]);
    await goodConnection();
    await asksThenRetrySendsOnce(j.stream);
    expect(dismissals()).toEqual([]);
    j.cleanup();
  });
  test('discarded after 30 minutes it does not come back', async () => {
    const j = await answered();
    await idle(31);
    await j.stream.discardFailedOptimisticSend(rows(j.stream)[0].optimistic_id);
    await flush();
    await goodConnection();
    const again = await restart(j);
    expect([dismissals(), texts(), rows(again.stream), saved()]).toEqual([[], [], [], []]);
    again.cleanup();
  });
});

describe('the last screen was gone and came back', () => {
  async function back(waited: number) {
    const j = await connect(sessions);
    write(j);
    j.cleanup();
    await flush();
    expect(j.stream.__getPentacleStreamSubscriberCountForTests()).toBe(0);
    minutes(waited);
    const unsubscribe = j.stream.subscribePentacleStream(jest.fn());
    await jest.advanceTimersByTimeAsync(0);
    await goodConnection(sessions, latest());
    return {stream:j.stream, unsubscribe};
  }
  test('a tapped text goes out once', async () => {
    const {stream, unsubscribe} = await back(1);
    expect(texts()).toHaveLength(1);
    expect(rows(stream)).toMatchObject([{status:'dispatched', reconnect_count:1}]);
    await lose(); await goodConnection();
    expect(texts()).toHaveLength(1);
    unsubscribe();
  });
  test('after 31 minutes it asks', async () => {
    const {stream, unsubscribe} = await back(31);
    await asksThenRetrySendsOnce(stream);
    unsubscribe();
  });
});

test('a saved answer to a notification is not written before the service has greeted', async () => {
  const j = await connect(sessions);
  await lose();
  void j.stream.resolveNotification({notification_id:'card', action_kind:'ack'}).catch(() => undefined); await flush();
  expect(saved()).toMatchObject([{kind:'notification_resolve'}]);
  j.cleanup();
  jest.resetModules();
  MockWebSocket.instances = [];
  const fs = require('expo-file-system/legacy'), read = fs.readDirectoryAsync.getMockImplementation();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  fs.readDirectoryAsync.mockImplementation(async (uri: string) => { await held; return read(uri); });
  const stream = require('../../src/services/pentacleStream') as Stream;
  stream.setPentacleAuthToken(credential(account));
  const cleanup = stream.subscribePentacleStream(jest.fn());
  await jest.advanceTimersByTimeAsync(0); await flush();
  const socket = latest(), answers = () => socket.frames('notification.resolve');
  socket.open();
  release(); await flush();
  expect(answers()).toEqual([]);
  await goodConnection(sessions, socket);
  expect(answers()).toHaveLength(1);
  cleanup();
});

test('a service restart keeps the unwritten text waiting and does not write the written one again', async () => {
  const j = await connect(sessions);
  write(j); await flush();
  const release = slowDisk();
  write(j, undefined, home.stream_id);
  (latest().onclose as any)({code:1012, reason:'service_restart'});
  release(); await flush();
  await goodConnection();
  expect(texts()).toHaveLength(2);
  expect(rows(j.stream).map(row => row.status).sort()).toEqual(['dispatched', 'indeterminate']);
  j.cleanup();
});

describe('the disk is full', () => {
  test('at a Retry of a text the service may have: the next Retry keeps its request ID', async () => {
    const j = await connect(sessions);
    write(j); await flush();
    const {request_id} = texts()[0];
    minutes(31);
    const again = await restart(j);
    const {optimistic_id} = rows(again.stream)[0];
    const free = fullDisk();
    await again.stream.retryOptimisticSend(optimistic_id).catch(() => undefined);
    expect(rows(again.stream)).toMatchObject([{status:'failed', failure_reason:full}]);
    free();
    void again.stream.retryOptimisticSend(optimistic_id); await flush();
    expect(texts().map(frame => frame.request_id)).toEqual([request_id]);
    again.cleanup();
  });
  const full = 'Could not save the message. Free storage and retry.';
  test('during a running turn: it says so, Retry sends it once', async () => {
    const j = await connect(sessions);
    const free = fullDisk();
    const id = j.stream.enqueueTurn(chat, words)!;
    j.stream.dispatchQueuedSendsByOptimisticId(chat, id); await flush();
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:full}]);
    expect(texts()).toHaveLength(0);
    free();
    const retried = j.stream.retryOptimisticSend(id);
    await flush();
    expect(texts()).toHaveLength(1);
    landed(texts()[0].request_id);
    await expect(retried).resolves.toBe(true);
    j.cleanup();
  });
});

describe('a written text the service has no receipt for', () => {
  async function history(j: {stream: Stream}, events: unknown[]) {
    const read = j.stream.requestStreamEvents(chat, 50, {purpose:'mount-fetch'}).catch(() => undefined);
    await flush();
    const {request_id} = latest().frames('request_stream_events').filter(frame => frame.stream_id === chat).at(-1)!;
    latest().message({type:'request_stream_events.ok', request_id, stream_id:chat, events, complete:true});
    await flush();
    await read;
  }
  const echo = (id: string) => ({event_id:'event-1', stream_id:chat, host:'hosta', session_name:'chat', provider:'codex', kind:'USER', text:words,
    timestamp:new Date(Date.now()).toISOString(), daemon_seq:5, optimistic_id:id});
  test('a landed text returned by Stop survives closing the app as a failed row', async () => {
    const j = await connect(sessions);
    const id = write(j); await flush();
    const {request_id} = texts()[0];
    landed(request_id); await flush();
    expect(saved()).toHaveLength(0);
    latest().message({type:'chat.event', event:{...echo(id), raw:{returned_to_prompt:true}}});
    await flush();
    expect(rows(j.stream)).toMatchObject([{status:'failed', text:words}]);
    expect(saved()).toMatchObject([{kind:'text', unsent:true, error:'not_landed'}]);
    const cold = await restart(j);
    expect(rows(cold.stream)).toMatchObject([{status:'failed', text:words}]);
    expect(texts()).toHaveLength(0);
    void cold.stream.retryOptimisticSend(id).catch(() => undefined);
    await flush();
    expect(texts()).toMatchObject([{text:words}]);
    expect(texts()[0].request_id).not.toBe(request_id);
    cold.cleanup();
  });
  test('and that is not in the history asks; a later line replaces its row', async () => {
    const j = await connect(sessions);
    const id = write(j); await flush();
    await lose(); await goodConnection();
    expect(rows(j.stream)).toMatchObject([{status:'dispatched'}]);
    await history(j, []);
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed}]);
    expect(texts()).toHaveLength(1);
    latest().message({type:'chat.event', event:echo(id)});
    await flush();
    await jest.advanceTimersByTimeAsync(1000);
    expect(rows(j.stream).filter(row => row.status === 'failed')).toEqual([]);
    j.cleanup();
  });
  test('and that a service restart cut asks as well', async () => {
    const j = await connect(sessions);
    write(j); await flush();
    (latest().onclose as any)({code:1012, reason:'service_restart'}); await flush();
    await goodConnection();
    expect(rows(j.stream)).toMatchObject([{status:'indeterminate'}]);
    await history(j, []);
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed}]);
    expect(texts()).toHaveLength(1);
    j.cleanup();
  });
  test('and that is in the history is delivered', async () => {
    const j = await connect(sessions);
    const id = write(j); await flush();
    await lose(); await goodConnection();
    await history(j, [echo(id)]);
    expect(rows(j.stream).filter(row => row.status === 'failed')).toEqual([]);
    expect(texts()).toHaveLength(1);
    j.cleanup();
  });
  test('the clock was set back since the write: it asks all the same', async () => {
    const j = await connect(sessions);
    write(j); await flush();
    minutes(-10);
    await lose(); await goodConnection();
    await history(j, []);
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed}]);
    j.cleanup();
  });
  test('the clock is set back between the greeting and the write: the text of this connection is left alone', async () => {
    const j = await connect(sessions);
    await lose(); write(j); await flush();
    const socket = await nextAttempt();
    authenticate(socket); await flush();
    minutes(-10);
    socket.message({type:'snapshot', sessions, events:[], capabilities:{}}); await flush();
    expect(texts()).toHaveLength(1);
    await history(j, []);
    expect(rows(j.stream)).toMatchObject([{status:'dispatched'}]);
    j.cleanup();
  });
  test('a Retry that is being saved is not ended by the older answer', async () => {
    const j = await connect(sessions);
    const id = write(j); await flush();
    await lose(); await goodConnection();
    await history(j, []);
    const release = slowDisk();
    void j.stream.retryOptimisticSend(id); await flush();
    await history(j, []);
    expect(rows(j.stream)).toMatchObject([{status:'dispatched'}]);
    release(); await flush();
    expect(texts()).toHaveLength(2);
    j.cleanup();
  });
  test('a Retry that waited for this connection is not ended by the older answer', async () => {
    const j = await connect(sessions);
    const id = write(j); await flush();
    await lose(); await goodConnection();
    await history(j, []);
    await lose();
    void j.stream.retryOptimisticSend(id); await flush();
    await lose();
    const release = slowDisk();
    await goodConnection();
    await history(j, []);
    expect(rows(j.stream)).toMatchObject([{status:'dispatched'}]);
    release(); await flush();
    expect(texts()).toHaveLength(2);
    j.cleanup();
  });
  test('a text written on this connection is not called unconfirmed by an older answer', async () => {
    const j = await connect(sessions);
    await lose(); write(j); await flush();
    await goodConnection();
    expect(texts()).toHaveLength(1);
    await history(j, []);
    expect(rows(j.stream)).toMatchObject([{status:'dispatched'}]);
    j.cleanup();
  });
});

describe('the chat disappears from the list', () => {
  const without = [home];
  async function gone() {
    const j = await connect(sessions);
    await lose(); write(j); await flush();
    minutes(2);
    await goodConnection(without);
    return j;
  }
  test('the words stay saved after the grace time; with the chat back one row asks and Retry sends it once', async () => {
    const j = await gone();
    list(without); await flush();
    expect(texts()).toHaveLength(0);
    expect(rows(j.stream)).toEqual([]);
    expect(saved()).toMatchObject([{kind:'text', error:unconfirmed, frame:{text:words}}]);
    list(); await flush();
    await asksThenRetrySendsOnce(j.stream);
    j.cleanup();
  });
  test('restart, a list without the chat, restart again: still saved, never written', async () => {
    const j = await gone();
    const second = await restart(j, without);
    list(without); await flush();
    expect(saved()).toMatchObject([{error:unconfirmed}]);
    const third = await restart(second);
    await asksThenRetrySendsOnce(third.stream);
    third.cleanup();
  });
  test('the mark could not be written: still only by Retry', async () => {
    const j = await connect(sessions);
    await lose(); write(j); await flush();
    minutes(2);
    const free = fullDisk();
    await goodConnection(without);
    list(); await flush();
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:unconfirmed}]);
    free();
    await asksThenRetrySendsOnce(j.stream);
    j.cleanup();
  });
  test('while the text is still being saved: kept, not written', async () => {
    const j = await connect(sessions);
    const release = slowDisk();
    write(j); await flush();
    minutes(2);
    list(without); await flush();
    expect(rows(j.stream)).toEqual([]);
    release(); await flush();
    expect(texts()).toHaveLength(0);
    expect(saved()).toMatchObject([{kind:'text', error:unconfirmed}]);
    list(); await flush();
    await asksThenRetrySendsOnce(j.stream);
    j.cleanup();
  });
  test('and the chat is back before the first save ends: the words stay, the row asks', async () => {
    const j = await connect(sessions);
    const release = slowDisk();
    write(j); await flush();
    minutes(2);
    list(without); await flush();
    expect([rows(j.stream), saved()]).toEqual([[], []]);
    list(); await flush();
    release(); await flush();
    expect(saved()).toMatchObject([{kind:'text', error:unconfirmed}]);
    await asksThenRetrySendsOnce(j.stream);
    j.cleanup();
  });
  test('a kept text that is discarded while a Retry is being saved does not come back', async () => {
    const j = await gone();
    list(); await flush();
    const {optimistic_id} = rows(j.stream)[0];
    const release = slowDisk();
    void j.stream.retryOptimisticSend(optimistic_id); await flush();
    await idle(31, true);
    await expect(j.stream.discardFailedOptimisticSend(optimistic_id)).resolves.toBe(true);
    release(); await flush();
    list(); await flush();
    expect([texts(), saved(), rows(j.stream)]).toEqual([[], [], []]);
    j.cleanup();
  });
  test('words that were never saved as a message go back into the draft', async () => {
    const j = await connect(sessions);
    fullDisk();
    const revision = outbox().submitDraft(chat, words)!;
    await outbox().setDraft(chat, '');
    const id = j.stream.enqueueTurn(chat, words)!;
    j.stream.onTextAdmission(id, revision);
    j.stream.dispatchQueuedSendsByOptimisticId(chat, id); await flush();
    list(without); await flush();
    expect(rows(j.stream)).toEqual([]);
    expect(outbox().snapshot().drafts[chat]).toBe(words);
    j.cleanup();
  });
  test('a delivery still removes the saved words', async () => {
    const j = await gone();
    list(); await flush();
    await asksThenRetrySendsOnce(j.stream);
    const again = await restart(j);
    expect([saved(), rows(again.stream)]).toEqual([[], []]);
    again.cleanup();
  });
  test('a discard still removes the saved words', async () => {
    const j = await gone();
    list(); await flush();
    await j.stream.discardFailedOptimisticSend(rows(j.stream)[0].optimistic_id);
    await flush();
    expect(saved()).toEqual([]);
    list(); await flush();
    expect(rows(j.stream)).toEqual([]);
    j.cleanup();
  });
});

test('background draft flush cannot erase the only saved copy before outgoing admission', async () => {
  const j = await connect(sessions);
  try {
    const drafts = require('../../src/services/composerDrafts') as typeof import('../../src/services/composerDrafts');
    drafts.setDraft(chat, words);
    await outbox().saveDrafts();
    drafts.takeTypedDraft(chat);
    expect(drafts.draftText(chat)).toBe('');
    await outbox().saveDrafts();
    expect(outbox().snapshot().drafts[chat]).toBe(words);
  } finally { j.cleanup(); }
});

describe('a typed send accepted just before process death', () => {
  test.each(['before clear', 'after clear', 'newer draft', 'same words', 'after reconnect', 'aged without an answer'])(
    'checks the original receipt before any new write (%s)', async cut => {
      const j = await connect(sessions);
      const drafts = require('../../src/services/composerDrafts') as typeof import('../../src/services/composerDrafts');
      drafts.setDraft(chat, words);
      await outbox().saveDrafts();
      const revision = drafts.savedDraftRevision(chat)!;
      const id = j.stream.sendTurn(chat, words)!;
      drafts.takeTypedDraft(chat);
      j.stream.onTextAdmission(id, revision);
      const disk = mockDisk;
      let frozen: Map<string, Buffer> | undefined;
      const stop = outbox().subscribe(() => {
        if (!frozen && saved().some(e => e.id === id)) frozen = new Map(disk);
      });
      void j.stream.sendPentacleMessage({streamId:chat, text:words, optimisticId:id}).catch(() => undefined);
      await flush();
      stop();
      expect(texts()).toHaveLength(1);
      const [{request_id}] = texts();
      const newer = cut === 'before clear' || cut === 'after clear' ? '' : cut === 'same words' ? words : 'Fresh typing';
      if (newer) {
        drafts.setDraft(chat, newer);
        await outbox().saveDrafts();
      }
      if (cut !== 'before clear') frozen = new Map(disk);
      expect(frozen).toBeDefined();
      // Preserve the actual process-loss image, without cleanup writes.
      await lose(); j.cleanup(); await flush();
      disk.clear();
      frozen!.forEach((data, path) => disk.set(path, data));
      const aged = cut === 'aged without an answer';
      if (aged) minutes(31);
      const fresh = await connect(sessions, false, [], async () => {
        if (!aged) return;
        // Hold only the response to the lookup. An early Retry must not write.
        const socket = latest(), receive = socket.message.bind(socket);
        socket.message = frame => {
          if ((frame as Frame).type !== 'send.receipt.get.ok' || (frame as Frame).found) receive(frame);
        };
      });
      try {
        await flush();
        expect(texts().map(f => f.request_id)).toEqual([request_id]);
        expect(latest().frames('send.receipt.get')).toContainEqual(expect.objectContaining({request_id, to_stream_id:chat}));
        expect(outbox().snapshot().drafts[chat] ?? '').toBe(newer);
        expect(rows(fresh.stream)).toMatchObject([{optimistic_id:id, request_id, text:words}]);
        if (aged) {
          await jest.advanceTimersByTimeAsync(100);
          void fresh.stream.retryOptimisticSend(id);
          await flush();
          expect(texts().map(f => f.request_id)).toEqual([request_id]);
        }
        if (cut === 'after reconnect') {
          await lose();
          await goodConnection();
          expect(texts().map(f => f.request_id)).toEqual([request_id]);
          expect(latest().frames('send.receipt.get')).toContainEqual(expect.objectContaining({request_id, to_stream_id:chat}));
        }
        latest().message({type:'send.receipt.get.ok', request_id, found:true,
          receipts:[{request_id, to_stream_id:chat, state:'landed'}]});
        await flush();
        expect(saved()).toHaveLength(0);
        expect(outbox().snapshot().drafts[chat] ?? '').toBe(newer);
        expect(rows(fresh.stream)).toMatchObject([{status:'acked'}]);
        if (cut === 'newer draft') {
          await lose();
          await goodConnection();
          expect(texts().map(f => f.request_id)).toEqual([request_id]);
          expect(outbox().snapshot().drafts[chat]).toBe(newer);
        }
        if (newer === words) {
          const next = fresh.stream.enqueueTurn(chat, words);
          const revision = outbox().draftRevision(chat)!;
          outbox().takeDraft(chat);
          fresh.stream.onTextAdmission(next, revision);
          void fresh.stream.sendPentacleMessage({streamId:chat, text:words, optimisticId:next}).catch(() => undefined);
          await flush();
          expect(next).not.toBe(id);
          expect(new Set(texts().map(f => f.request_id)).size).toBe(2);
        }
      } finally { fresh.cleanup(); }
    });
});
