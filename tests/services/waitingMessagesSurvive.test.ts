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
const waiting: Record<string, {leave: (j: Journey) => Promise<void>; sent: (frame: Frame) => boolean}> = {
  'a text written offline': {sent:isText, leave: async j => {
    await lose(); write(j); await flush();
  }},
  'a text tapped on a connection that ended before it was saved': {sent:isText, leave: async j => {
    write(j); await lose();
  }},
  'a text queued behind a running turn on a connection that ended before it was saved': {sent:isText, leave: async j => {
    const id = j.stream.enqueueTurn(chat, words)!;
    j.stream.dispatchQueuedSendsByOptimisticId(chat, id);
    await lose();
  }},
  'an offline text taken up by a connection that ended before it was written': {sent:isText, leave: async j => {
    await lose(); write(j); await flush();
    authenticate(await nextAttempt());
    await lose();
  }},
  'a text tapped while an attempt is open but not greeted': {sent:isText, leave: async j => {
    await lose();
    const socket = await nextAttempt();
    socket.open();
    await flush();
    write(j);
    await lose(socket);
  }},
  'an offline reply to an assistant line held for the session list': {sent:isText, leave: async j => {
    await lose(); write(j, {replyToMessageId:'assistant-line-1'}, home.stream_id); await flush();
    authenticate(await nextAttempt());
    await flush();
    await lose();
  }},
  'a card answer given offline': {sent:isType('prompt.answer'), leave: async j => {
    await lose(); await j.stream.answerDaemonPrompt({questionId:'question-1', text:words}); await flush();
  }},
  'a card answer tapped on a connection that ended before it was saved': {sent:isType('prompt.answer'), leave: async j => {
    void j.stream.answerDaemonPrompt({questionId:'question-1', text:words}).catch(() => undefined); await lose();
  }},
  'a card decision given offline': {sent:isType('notification.resolve'), leave: async j => {
    await lose();
    void j.stream.resolveNotification({notification_id:'card-1', action_kind:'yes_no', action_id:'a0', choice:true} as any).catch(() => undefined);
    await flush();
  }},
  'an older card answer given offline': {sent:isText, leave: async j => {
    await lose();
    const id = j.stream.beginOptimisticQuestionAnswer({streamId:chat, text:words});
    const saved = await j.stream.persistLegacyAnswer({streamId:chat, optimisticId:id, host:'hosta', sessionName:'chat', questionKey:'key-1', text:words});
    await saved!.dispatch().catch(() => undefined);
    await flush();
  }},
  'a photo sent offline': {sent:isText, leave: async j => {
    await lose();
    const id = j.stream.sendTurn(chat, words, [{key:'local', mime:'image/jpeg'}])!;
    await j.stream.sendPhotoOutbox(id, [image]).catch(() => undefined);
    await flush();
  }},
  'a photo tapped on a connection that ended before it was saved': {sent:isText, leave: async j => {
    const id = j.stream.sendTurn(chat, words, [{key:'local', mime:'image/jpeg'}])!;
    void j.stream.sendPhotoOutbox(id, [image]).catch(() => undefined);
    await lose();
  }},
  'a voice message sent offline': {sent:isType('send'), leave: async j => {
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
  const {leave, sent} = waiting[kind];
  const count = () => MockWebSocket.instances.map(socket => socket.sent.filter(sent).length);
  async function check(between: (j: Journey) => Promise<MockWebSocket | void>) {
    const j = await connect(sessions);
    await leave(j);
    expect(count().every(n => n === 0)).toBe(true);
    const good = await goodConnection(await between(j) ?? undefined);
    expect({sent:good.sent.filter(sent).length, status:row(j)?.status}).toMatchObject({sent:1});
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
  ...failing,
  'a refresh': async j => { j.stream.reconnectPentacleStream(); return latest(); },
};
describe.each(forgotten)('age: %s', kind => {
  async function age(waited: number, then?: string) {
    const j = await connect(sessions);
    await waiting[kind].leave(j);
    minutes(waited);
    await goodConnection(then ? await between[then](j) ?? undefined : undefined);
    const status = row(j)?.status;
    await lose();
    await goodConnection();
    const sent = MockWebSocket.instances.flatMap(socket => socket.sent.filter(isText)).length;
    j.cleanup();
    return {sent, status};
  }
  test.each(Object.keys(between))('29 minutes and %s: sent once', async then => {
    expect(await age(29, then)).toEqual({sent:1, status:'dispatched'});
  });
  test.each(Object.keys(between))('31 minutes and %s: not sent by itself', async then => {
    expect(await age(31, then)).toEqual({sent:0, status:'queued'});
  });
  test('31 minutes and no failed attempt: sent once, as before', async () => {
    expect(await age(31)).toEqual({sent:1, status:'dispatched'});
  });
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
  expect([older.status, younger.status]).toEqual(['queued', 'dispatched']);
  expect(good.sent.filter(isText).map(frame => frame.request_id)).toEqual([younger.request_id]);
  j.cleanup();
});
test('a text that waited 31 minutes behind a running turn on a live connection is sent once, as before', async () => {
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
