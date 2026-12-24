// A message that waits on the phone is sent once at the next good connection, however many attempts failed before the greeting.
import {MockWebSocket, authenticate, connect, flush, image, origin, retain} from '../helpers/outboxTransport';
import {getAssistantStreamId} from '../../src/config/local';

type Journey = Awaited<ReturnType<typeof connect>>;
type Frame = Record<string, any>;
const words = 'Made-up waiting words';
const chat = 'hosta:chat';
const ordinary = {stream_id:chat, host:'hosta', session_name:'chat', provider:'codex', online:true, session_generation:'chat-generation-1'};
const home = {...origin, stream_id:getAssistantStreamId(), capabilities:{home_direct_reply_v1:true}};
const sessions = [ordinary, home];
const latest = () => MockWebSocket.instances.at(-1)!;
const isText = (frame: Frame) => frame.type === 'send' && (frame.text ?? frame.message) === words;
const isType = (type: string) => (frame: Frame) => frame.type === type;
const row = (j: Journey) => Object.values(j.stream.getPentacleStreamState().optimisticSends ?? {})[0];

async function lose(socket = latest()) { socket.close(); await flush(); }
async function nextAttempt() {
  const before = MockWebSocket.instances.length;
  for (let waited = 0; waited < 60_000 && MockWebSocket.instances.length === before; waited += 500) await jest.advanceTimersByTimeAsync(500);
  expect(MockWebSocket.instances).toHaveLength(before + 1);
  return latest();
}
async function goodConnection(opened?: MockWebSocket) {
  const socket = opened ?? await nextAttempt();
  authenticate(socket);
  await flush();
  socket.message({type:'snapshot', sessions, events:[], capabilities:{outbound_commit_v1:false}});
  await flush();
  await jest.advanceTimersByTimeAsync(1000);
  await flush();
  return socket;
}
function write(j: Journey, reply?: {replyToMessageId: string}, streamId = chat) {
  const id = j.stream.sendTurn(streamId, words, undefined, reply)!;
  expect(id).toBeTruthy();
  void j.stream.sendPentacleMessage({streamId, text:words, optimisticId:id, ...reply}).catch(() => undefined);
}

// Each leaves one message waiting on the phone with the link down. Nothing of it was written.
const waiting: Record<string, {leave: (j: Journey) => Promise<void>; sent: (frame: Frame) => boolean; status?: string}> = {
  'a text written offline': {status:'dispatched', sent:isText, leave: async j => {
    await lose(); write(j); await flush();
  }},
  'a text tapped on a connection that ended before it was saved': {status:'dispatched', sent:isText, leave: async j => {
    write(j); await lose();
  }},
  'a text queued behind a running turn on a connection that ended before it was saved': {status:'dispatched', sent:isText, leave: async j => {
    const id = j.stream.enqueueTurn(chat, words)!;
    j.stream.dispatchQueuedSendsByOptimisticId(chat, id);
    await lose();
  }},
  'an offline text taken up by a connection that ended before it was written': {status:'dispatched', sent:isText, leave: async j => {
    await lose(); write(j); await flush();
    authenticate(await nextAttempt());
    await lose();
  }},
  'a text tapped while an attempt is open but not greeted': {status:'dispatched', sent:isText, leave: async j => {
    await lose();
    const socket = await nextAttempt();
    socket.open();
    await flush();
    write(j);
    await lose(socket);
  }},
  'an offline reply to an assistant line held for the session list': {status:'dispatched', sent:isText, leave: async j => {
    await lose(); write(j, {replyToMessageId:'assistant-line-1'}, home.stream_id); await flush();
    authenticate(await nextAttempt());
    await flush();
    await lose();
  }},
  'a card answer given offline': {status:undefined, sent:isType('prompt.answer'), leave: async j => {
    await lose(); await j.stream.answerDaemonPrompt({questionId:'question-1', text:words}); await flush();
  }},
  'a card answer tapped on a connection that ended before it was saved': {status:undefined, sent:isType('prompt.answer'), leave: async j => {
    void j.stream.answerDaemonPrompt({questionId:'question-1', text:words}).catch(() => undefined); await lose();
  }},
  'a card decision given offline': {status:undefined, sent:isType('notification.resolve'), leave: async j => {
    await lose();
    void j.stream.resolveNotification({notification_id:'card-1', action_kind:'yes_no', action_id:'a0', choice:true} as any).catch(() => undefined);
    await flush();
  }},
  'an older card answer given offline': {status:'dispatched', sent:isText, leave: async j => {
    await lose();
    const id = j.stream.beginOptimisticQuestionAnswer({streamId:chat, text:words});
    const saved = await j.stream.persistLegacyAnswer({streamId:chat, optimisticId:id, host:'hosta', sessionName:'chat', questionKey:'key-1', text:words});
    await saved!.dispatch().catch(() => undefined);
    await flush();
  }},
  'a photo sent offline': {status:'dispatched', sent:isText, leave: async j => {
    await lose();
    const id = j.stream.sendTurn(chat, words, [{key:'local', mime:'image/jpeg'}])!;
    await j.stream.sendPhotoOutbox(id, [image]).catch(() => undefined);
    await flush();
  }},
  'a photo tapped on a connection that ended before it was saved': {status:'dispatched', sent:isText, leave: async j => {
    const id = j.stream.sendTurn(chat, words, [{key:'local', mime:'image/jpeg'}])!;
    void j.stream.sendPhotoOutbox(id, [image]).catch(() => undefined);
    await lose();
  }},
  'a voice message sent offline': {status:'dispatched', sent:isType('send'), leave: async j => {
    const take = await retain(j, {streamId:chat, originGeneration:ordinary.session_generation});
    await lose();
    void j.voiceDelivery.send(take.recordingId).catch(() => undefined);
    await flush();
  }},
};
const failing: Record<string, () => Promise<void>> = {
  'never opened': async () => {
    const socket = await nextAttempt();
    await jest.advanceTimersByTimeAsync(10_000);
    expect(socket.readyState).toBe(MockWebSocket.CLOSED);
  },
  'closed before it opened': async () => { (await nextAttempt()).close(); await flush(); },
  'closed before the greeting': async () => { const socket = await nextAttempt(); socket.open(); await flush(); await lose(socket); },
  'no greeting in time': async () => {
    const socket = await nextAttempt();
    socket.open();
    await jest.advanceTimersByTimeAsync(5000);
    expect(socket.readyState).toBe(MockWebSocket.CLOSED);
  },
};

describe.each(Object.keys(waiting))('%s', kind => {
  const {leave, sent, status} = waiting[kind];
  const count = () => MockWebSocket.instances.map(socket => socket.sent.filter(sent).length);
  async function check(between: (j: Journey) => Promise<MockWebSocket | void>) {
    const j = await connect(sessions);
    await leave(j);
    expect(count().every(n => n === 0)).toBe(true);
    const good = await goodConnection(await between(j) ?? undefined);
    expect({sent:good.sent.filter(sent).length, status:row(j)?.status}).toEqual({sent:1, status});
    // A later drop does not send it again.
    good.message({type:'send.result', request_id:good.sent.find(sent)!.request_id, delivery:'landed'});
    await lose();
    await goodConnection();
    expect(count().reduce((a, b) => a + b, 0)).toBe(1);
    j.cleanup();
  }
  test('is sent once with no failed attempt', () => check(async () => undefined));
  test.each(Object.keys(failing).flatMap(how => [1, 3].map(times => ({how, times}))))('is sent once after $times attempts: $how', ({how, times}) =>
    check(async () => { for (let i = 0; i < times; i++) await failing[how](); }));
  test('is sent once after a refresh while the link is down', () => check(async j => { j.stream.reconnectPentacleStream(); return latest(); }));
});

test.each([0, 1, 3])('a text that was written before the drop is asked about, never sent again (%s failed attempts)', async times => {
  const j = await connect(sessions);
  write(j);
  await flush();
  expect(j.socket.sent.filter(isText)).toHaveLength(1);
  await lose();
  for (let i = 0; i < times; i++) await failing['no greeting in time']();
  const good = await goodConnection();
  expect(good.sent.filter(isText)).toHaveLength(0);
  expect(good.frames('send.receipt.get').map(frame => frame.request_id)).toContain(j.socket.sent.find(isText)!.request_id);
  j.cleanup();
});

const minutes = (n: number) => jest.setSystemTime(Date.now() + n * 60_000);
const forgotten = ['a text tapped on a connection that ended before it was saved',
  'an offline text taken up by a connection that ended before it was written',
  'an offline reply to an assistant line held for the session list'];
const between: Record<string, (j: Journey) => Promise<MockWebSocket | void>> = {
  'no failed attempt': async () => undefined,
  ...failing,
  'a refresh': async j => { j.stream.reconnectPentacleStream(); return latest(); },
  'a socket that could not be made': async () => {
    let thrown = false;
    global.WebSocket = class extends MockWebSocket {
      constructor(url: string) {
        if (!thrown) { thrown = true; throw new Error('no socket'); }
        super(url);
      }
    } as unknown as typeof WebSocket;
  },
  'the last subscriber gone and back': async j => {
    j.cleanup();
    expect(j.stream.__getPentacleStreamSubscriberCountForTests()).toBe(0);
    j.stream.subscribePentacleStream(jest.fn());
    await jest.advanceTimersByTimeAsync(0);
    return latest();
  },
};
const unconfirmed = 'Delivery unconfirmed. Try again.';
const landed = (request_id: string) => latest().message({type:'send.result', request_id, delivery:'landed'});
const texts = () => MockWebSocket.instances.flatMap(socket => socket.sent.filter(isText));
const saved = () => (require('../../src/services/outboxStore') as typeof import('../../src/services/outboxStore'))
  .outboxStore.snapshot().entries.filter(entry => entry.kind === 'text');
async function waitedFor(kind: string, waited: number, then: string) {
  const j = await connect(sessions);
  await waiting[kind].leave(j);
  minutes(waited);
  await goodConnection(await between[then](j) ?? undefined);
  return j;
}
describe.each(forgotten)('age: %s', kind => {
  test.each(Object.keys(between))('29 minutes and %s: sent once', async then => {
    const j = await waitedFor(kind, 29, then);
    expect(row(j)?.status).toBe('dispatched');
    await lose();
    await goodConnection();
    expect(texts()).toHaveLength(1);
    j.cleanup();
  });
  test.each(Object.keys(between))('31 minutes and %s: failed, and sent only by Retry', async then => {
    const j = await waitedFor(kind, 31, then);
    const {optimistic_id, request_id} = row(j);
    expect(texts()).toHaveLength(0);
    expect(row(j)).toMatchObject({status:'failed', failure_reason:unconfirmed});
    expect(saved()).toMatchObject([{error:unconfirmed, frame:{request_id}}]);
    const retried = j.stream.retryOptimisticSend(optimistic_id);
    await flush();
    expect(texts().map(frame => frame.request_id)).toEqual([request_id]);
    landed(request_id);
    await expect(retried).resolves.toBe(true);
    expect(row(j)?.status).toBe('acked');
    await lose();
    await goodConnection();
    expect(texts()).toHaveLength(1);
    j.cleanup();
  });
  test('31 minutes: a restart shows one failed row with the same words', async () => {
    const before = await waitedFor(kind, 31, 'closed before the greeting');
    await lose();
    before.cleanup();
    jest.resetModules();
    MockWebSocket.instances = [];
    const stream = require('../../src/services/pentacleStream') as Journey['stream'];
    stream.setPentacleAuthToken(credential(account));
    const unsubscribe = stream.subscribePentacleStream(jest.fn());
    await goodConnection();
    await lose();
    await goodConnection();
    expect(texts()).toHaveLength(0);
    const rows = () => Object.values(stream.getPentacleStreamState().optimisticSends ?? {});
    expect(rows()).toMatchObject([{status:'failed', failure_reason:unconfirmed, text:words}]);
    const {optimistic_id, request_id} = rows()[0];
    const retried = stream.retryOptimisticSend(optimistic_id);
    await flush();
    expect(texts().map(frame => frame.request_id)).toEqual([request_id]);
    landed(request_id);
    await expect(retried).resolves.toBe(true);
    unsubscribe();
  });
});
test.each([0, 1])('a written text older than 30 minutes is not written again, its receipt is asked for (%s failed attempts)', async times => {
  const j = await connect(sessions);
  write(j);
  await flush();
  const request_id = j.socket.sent.find(isText)!.request_id;
  await lose();
  minutes(31);
  for (let i = 0; i < times; i++) await failing['closed before the greeting']();
  const good = await goodConnection();
  expect(texts()).toHaveLength(1);
  expect(good.frames('send.receipt.get').map(frame => frame.request_id)).toContain(request_id);
  expect(row(j)).toMatchObject({status:'failed', failure_reason:unconfirmed});
  j.cleanup();
});
// The service knows the request ID: it answers for the message it already has and does not paste it again.
const repeats: Record<string, {frame: Frame; status: string}> = {
  'landed': {status:'acked', frame:{delivery:'landed', submission_confirmed:true}},
  'held without proof yet': {status:'indeterminate', frame:{state:'accepted', delivery:'committed_pending_proof', submission_confirmed:false}},
  'still being sent': {status:'indeterminate', frame:{delivery:'accepted', submission_confirmed:false}},
};
test.each(Object.keys(repeats))('a written text retried after a restart, the service answers "%s": one request ID, no second text', async answer => {
  const before = await connect(sessions);
  write(before);
  await flush();
  const {request_id} = row(before);
  await lose();
  before.cleanup();
  minutes(31);
  const written = texts().map(frame => frame.request_id);
  jest.resetModules();
  MockWebSocket.instances = [];
  const stream = require('../../src/services/pentacleStream') as Journey['stream'];
  stream.setPentacleAuthToken(credential(account));
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  await goodConnection();
  const rows = () => Object.values(stream.getPentacleStreamState().optimisticSends ?? {});
  expect(rows()).toMatchObject([{status:'failed', failure_reason:unconfirmed}]);
  const {optimistic_id} = rows()[0];
  const retried = stream.retryOptimisticSend(optimistic_id);
  await flush();
  latest().message({type:'send.result', request_id, to_stream_id:chat, coalesced:true, do_not_resubmit:true, ...repeats[answer].frame});
  await expect(retried).resolves.toBe(true);
  expect(rows()).toMatchObject([{status:repeats[answer].status, request_id}]);
  await expect(stream.retryOptimisticSend(optimistic_id)).resolves.toBe(false);
  await lose();
  await goodConnection();
  expect([...written, ...texts().map(frame => frame.request_id)]).toEqual([request_id, request_id]);
  unsubscribe();
});
// After a restart the first Retry fails on the phone alone. That says nothing about the text written before.
const threadShow = require('../../pentacle-chat-core/tests/fixtures/thread-wire-v1.json').show;
const lead = {stream_id:chat, generation:ordinary.session_generation};
const binding = {threadId:threadShow.thread_id, streamId:chat, generation:ordinary.session_generation};
const bound = [{...ordinary, bootstrap_state:'ready'}, home];
async function answerThreadRead(fields: Frame = {}) {
  const request = latest().sent.filter(isType('thread_ledger.thread.show')).at(-1)!;
  latest().message({...threadShow, lead, chat:lead, lead_qualifies:true, request_id:request.request_id, ...fields});
  await flush();
}
async function sessionList(list: Frame[]) {
  latest().message({type:'snapshot', sessions:list, events:[], capabilities:{outbound_commit_v1:false}});
  await flush();
}
const unsentRetries: Record<string, {registration?: typeof binding; reason: string; before: () => Promise<void>; fail: () => Promise<void>; after: () => Promise<void>}> = {
  'the session list does not arrive': {
    reason:'Pentacle stream is not connected',
    before: async () => undefined,
    fail: async () => { await jest.advanceTimersByTimeAsync(16_000); },
    after: async () => { if (latest().readyState === MockWebSocket.OPEN) await lose(); await goodConnection(); },
  },
  'the thread cannot be read': {
    registration:binding,
    reason:'Couldn’t verify the thread’s agent. Your draft is saved.',
    before: () => sessionList(bound),
    fail: () => answerThreadRead({type:'thread_ledger.thread.show.error', error_code:'thread_ledger_unavailable'}),
    after: async () => undefined,
  },
};
test.each(Object.keys(unsentRetries))('a written text, the first Retry fails because %s: the next Retry keeps the request ID', async why => {
  const {registration, reason, before: arrive, fail, after} = unsentRetries[why];
  const before = await connect(registration ? bound : sessions);
  const id = before.stream.sendTurn(chat, words, undefined, undefined, registration)!;
  void before.stream.sendPentacleMessage({streamId:chat, text:words, optimisticId:id}).catch(() => undefined);
  await flush();
  if (registration) await answerThreadRead();
  const {request_id} = row(before);
  expect(texts().map(frame => frame.request_id)).toEqual([request_id]);
  await lose();
  before.cleanup();
  minutes(31);
  jest.resetModules();
  MockWebSocket.instances = [];
  const stream = require('../../src/services/pentacleStream') as Journey['stream'];
  stream.setPentacleAuthToken(credential(account));
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  await goodConnection();
  await lose();
  authenticate(await nextAttempt());
  await flush();
  await arrive();
  const failed = () => Object.values(stream.getPentacleStreamState().optimisticSends ?? {})[0];
  expect(failed()).toMatchObject({status:'failed', failure_reason:unconfirmed, request_id});
  const first = stream.retryOptimisticSend(id).catch(() => false);
  await flush();
  await fail();
  await expect(first).resolves.toBe(false);
  expect(failed()).toMatchObject({status:'failed', failure_reason:reason});
  expect(texts()).toHaveLength(0);
  await after();
  const second = stream.retryOptimisticSend(id);
  await flush();
  if (registration) await answerThreadRead();
  expect(texts().map(frame => frame.request_id)).toEqual([request_id]);
  landed(request_id);
  await expect(second).resolves.toBe(true);
  unsubscribe();
});
test('a text the service refused gets a new request ID at the next Retry', async () => {
  const j = await connect(sessions);
  write(j);
  await flush();
  const {optimistic_id, request_id} = row(j);
  latest().message({type:'send.result', request_id, to_stream_id:chat, delivery:'not_landed'});
  await flush();
  expect(row(j)?.status).toBe('failed');
  void j.stream.retryOptimisticSend(optimistic_id).catch(() => undefined);
  await flush();
  const sent = texts().map(frame => frame.request_id);
  expect(sent).toHaveLength(2);
  expect(sent[1]).not.toBe(request_id);
  j.cleanup();
});
test('a text whose receipt says it was not delivered gets a new request ID at the next Retry', async () => {
  const j = await connect(sessions);
  write(j);
  await flush();
  const {optimistic_id, request_id} = row(j);
  await lose();
  const next = await nextAttempt();
  next.receiptState = 'not_landed';
  await goodConnection(next);
  await flush();
  expect(row(j)).toMatchObject({status:'failed', request_id});
  void j.stream.retryOptimisticSend(optimistic_id).catch(() => undefined);
  await flush();
  expect(texts()).toHaveLength(2);
  expect(texts()[1].request_id).not.toBe(request_id);
  j.cleanup();
});
test('a text refused before a restart: the first Retry repeats the ID, refused again the next Retry takes a new one', async () => {
  const before = await connect(sessions);
  write(before);
  await flush();
  const {optimistic_id, request_id} = row(before);
  const refuse = () => latest().message({type:'send.result', request_id, to_stream_id:chat, delivery:'not_landed', reason:'account_unavailable'});
  refuse();
  await flush();
  await lose();
  before.cleanup();
  jest.resetModules();
  MockWebSocket.instances = [];
  const stream = require('../../src/services/pentacleStream') as Journey['stream'];
  stream.setPentacleAuthToken(credential(account));
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  await goodConnection();
  expect(texts()).toHaveLength(0);
  void stream.retryOptimisticSend(optimistic_id).catch(() => undefined);
  await flush();
  expect(texts().map(frame => frame.request_id)).toEqual([request_id]);
  refuse();
  await flush();
  expect(Object.values(stream.getPentacleStreamState().optimisticSends ?? {})).toMatchObject([{status:'failed'}]);
  void stream.retryOptimisticSend(optimistic_id).catch(() => undefined);
  await flush();
  expect(texts()).toHaveLength(2);
  expect(texts()[1].request_id).not.toBe(request_id);
  unsubscribe();
});
test('a Retry that finds no connection, then another Retry: the same request ID', async () => {
  const j = await waitedFor(forgotten[0], 31, 'no failed attempt');
  const {optimistic_id, request_id} = row(j);
  await lose();
  const offline = j.stream.retryOptimisticSend(optimistic_id);
  await jest.advanceTimersByTimeAsync(16_000);
  await expect(offline).resolves.toBe(false);
  expect(row(j)).toMatchObject({status:'failed', failure_reason:'Pentacle stream is not connected', request_id});
  expect(texts()).toHaveLength(0);
  const again = j.stream.retryOptimisticSend(optimistic_id);
  await jest.advanceTimersByTimeAsync(0);
  for (let waited = 0; waited < 60_000 && latest().readyState !== MockWebSocket.CONNECTING; waited += 500) await jest.advanceTimersByTimeAsync(500);
  await goodConnection(latest());
  expect(texts().map(frame => frame.request_id)).toEqual([request_id]);
  landed(request_id);
  await expect(again).resolves.toBe(true);
  j.cleanup();
});
test('after a refusal by the service, Retry uses a new request ID and it goes out', async () => {
  const j = await waitedFor(forgotten[0], 31, 'no failed attempt');
  const {optimistic_id, request_id} = row(j);
  const refused = j.stream.retryOptimisticSend(optimistic_id).catch(() => false);
  await flush();
  latest().message({type:'send.error', request_id, error_code:'pane_unavailable'});
  await refused;
  expect(row(j)).toMatchObject({status:'failed', failure_reason:'pane_unavailable'});
  void j.stream.retryOptimisticSend(optimistic_id);
  await flush();
  const written = texts().map(frame => frame.request_id);
  expect(written).toHaveLength(2);
  expect(written[1]).not.toBe(request_id);
  j.cleanup();
});
// The answer travels as its own frame. Its row must never become a text that Retry can send.
test.each([29, 31])('a card answer saved offline and shown as waiting for %s minutes is delivered as an answer only', async waited => {
  const j = await connect(sessions);
  const id = j.stream.beginOptimisticQuestionAnswer({streamId:chat, text:words, questionId:'question-1'});
  await lose();
  await j.stream.answerDaemonPrompt({questionId:'question-1', text:words});
  j.stream.queueOptimisticQuestionAnswer(id);
  minutes(waited);
  await goodConnection();
  expect(row(j)?.status).toBe('queued');
  expect(texts()).toHaveLength(0);
  expect(MockWebSocket.instances.flatMap(socket => socket.sent.filter(isType('prompt.answer')))).toHaveLength(1);
  j.cleanup();
});
test('after a failed attempt the younger of two waiting texts is sent, the one older than 30 minutes is not', async () => {
  const j = await connect(sessions);
  await lose();
  write(j);
  await flush();
  minutes(20);
  write(j, undefined, home.stream_id);
  await flush();
  authenticate(await nextAttempt());
  await lose();
  minutes(15);
  await failing['closed before the greeting']();
  const good = await goodConnection();
  const [older, younger] = Object.values(j.stream.getPentacleStreamState().optimisticSends ?? {}).sort((x, y) => x.created_at - y.created_at);
  expect([older.status, younger.status]).toEqual(['failed', 'dispatched']);
  expect(good.sent.filter(isText).map(frame => frame.request_id)).toEqual([younger.request_id]);
  j.cleanup();
});
test('30 minutes pass between the greeting and the session list: the waiting text asks', async () => {
  const j = await connect(sessions);
  await lose();
  write(j);
  await flush();
  minutes(29);
  const socket = await nextAttempt();
  authenticate(socket);
  await flush();
  expect(row(j)?.status).toBe('queued');
  minutes(2);
  await sessionList(sessions);
  expect(texts()).toHaveLength(0);
  expect(row(j)).toMatchObject({status:'failed', failure_reason:unconfirmed});
  const {optimistic_id, request_id} = row(j);
  const retried = j.stream.retryOptimisticSend(optimistic_id);
  await flush();
  expect(texts().map(frame => frame.request_id)).toEqual([request_id]);
  landed(request_id);
  await expect(retried).resolves.toBe(true);
  j.cleanup();
});
test('a text that waited 31 minutes behind a running turn on a live connection asks, and Retry sends it once', async () => {
  const j = await connect(sessions);
  const id = j.stream.enqueueTurn(chat, words)!;
  for (let i = 0; i < 31 * 12; i++) {
    await jest.advanceTimersByTimeAsync(5000);
    j.socket.message({type:'pong'});
  }
  expect(MockWebSocket.instances).toEqual([j.socket]);
  expect(j.socket.sent.filter(isText)).toHaveLength(0);
  j.stream.dispatchQueuedSendsByOptimisticId(chat, id);
  await flush();
  j.socket.message({type:'session.inventory', sessions});
  await flush();
  expect(j.socket.sent.filter(isText)).toHaveLength(0);
  expect(row(j)).toMatchObject({status:'failed', failure_reason:unconfirmed});
  void j.stream.retryOptimisticSend(id);
  await flush();
  expect(j.socket.sent.filter(isText)).toHaveLength(1);
  j.cleanup();
});

const credential = (id: string) => 'pentacle-auth-v2:' + Buffer.from(JSON.stringify({
  client_kind:'pentacle-mobile', credential_id:id, proof_key:Buffer.alloc(32, 7).toString('base64url'), version:2,
})).toString('base64url');
const account = '123e4567-e89b-12d3-a456-426614174000';
const change: Record<string, {away: (j: Journey) => void; back: (j: Journey) => void}> = {
  credential: {away: j => j.stream.setPentacleAuthToken(credential('223e4567-e89b-12d3-a456-426614174000')), back: j => j.stream.setPentacleAuthToken(credential(account))},
  endpoint: {away: j => j.stream.setPentacleWsUrl('ws://other.example/ws'), back: j => j.stream.setPentacleWsUrl('ws://default.example/ws')},
};
test.each(Object.keys(change).flatMap(what => [0, 1].flatMap(before => [0, 1].map(after => ({what, before, after})))))(
  'a waiting text never goes to another account: $what change, $before failed attempts before it and $after after it', async ({what, before, after}) => {
    const j = await connect(sessions);
    write(j);
    await lose();
    for (let i = 0; i < before; i++) await failing['closed before the greeting']();
    change[what].away(j);
    await flush();
    if (after) { latest().open(); await lose(); }
    await goodConnection(after ? undefined : latest());
    await lose();
    await goodConnection();
    expect(MockWebSocket.instances.flatMap(socket => socket.sent.filter(isText))).toEqual([]);
    expect(row(j)).toBeUndefined();
    // It still waits for its own account.
    change[what].back(j);
    await flush();
    expect((await goodConnection(latest())).sent.filter(isText)).toHaveLength(1);
    j.cleanup();
  });

test.each([0, 1, 3].flatMap(times => [false, true].map(saved => ({times, saved}))))(
  'an app start takes up only what was saved (saved text: $saved), $times failed attempts before the first greeting', async ({times, saved}) => {
    const before = await connect(sessions);
    if (saved) write(before);
    await lose();
    before.cleanup();
    jest.resetModules();
    MockWebSocket.instances = [];
    const stream = require('../../src/services/pentacleStream') as Journey['stream'];
    stream.setPentacleAuthToken(credential(account));
    const unsubscribe = stream.subscribePentacleStream(jest.fn());
    for (let i = 0; i < times; i++) await failing['closed before the greeting']();
    const good = await goodConnection();
    expect(good.sent.filter(isType('send'))).toHaveLength(saved ? 1 : 0);
    expect(Object.keys(stream.getPentacleStreamState().optimisticSends ?? {})).toHaveLength(saved ? 1 : 0);
    await lose();
    expect((await goodConnection()).sent.filter(isType('send'))).toHaveLength(0);
    unsubscribe();
  });
