// A message from a thread names the thread and the agent it was written for, so the service can refuse it for another one.
import {MockWebSocket, authenticate, connect, flush, image, mockDisk, origin, scope} from './helpers/outboxTransport';

type Journey = Awaited<ReturnType<typeof connect>>;
type Frame = Record<string, any>;
const show = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json').show;
const lead = {stream_id:'host:original', generation:'registered-generation'};
const binding = {threadId:show.thread_id, streamId:lead.stream_id, generation:lead.generation};
const session = {stream_id:lead.stream_id, host:'host', session_name:'original', provider:'codex',
  session_generation:lead.generation, online:true, bootstrap_state:'ready'};
const ordinary = {...session, stream_id:'host:ordinary', session_name:'ordinary', session_generation:'ordinary-generation'};
const sessions = [session, ordinary, origin];
const expected_chat = {thread_id:binding.threadId, generation:binding.generation};
const read = 'thread_ledger.thread.show';
const changed = 'The thread’s agent changed.';
const words = 'Made-up words';

const latest = () => MockWebSocket.instances.at(-1)!;
const sends = () => MockWebSocket.instances.flatMap(socket => socket.sends());
const bare = ({expected_chat: _named, ...frame}: Frame) => frame;
const outbox = () => (require('../src/services/outboxStore') as typeof import('../src/services/outboxStore')).outboxStore;
const disk = () => [...mockDisk.values()].map(bytes => bytes.toString()).join('\n');
async function settle() { for (let i = 0; i < 10; i++) await flush(); }
/** The service's session list, with or without the signal. */
async function snapshot(named: boolean, socket = latest()) {
  socket.message({type:'snapshot', sessions, events:[], capabilities:{outbound_commit_v1:true, ...(named ? {expected_chat_v1:true} : {})}});
  await settle();
}
async function lose() { latest().close(); await settle(); }
async function opened(before = MockWebSocket.instances.length) {
  for (let waited = 0; waited < 60_000 && MockWebSocket.instances.length === before; waited += 500) await jest.advanceTimersByTimeAsync(500);
  expect(MockWebSocket.instances).toHaveLength(before + 1);
  latest().serverSend = true;
  authenticate(latest());
  await flush();
  return latest();
}
async function reconnect(named: boolean) { await lose(); await opened(); await snapshot(named); }
async function begin(named: boolean) {
  const j = await connect(sessions, true);
  await snapshot(named);
  return j;
}
/** The phone's own check asks once and is told which agent holds the thread, the same one or a new one. */
async function confirm(holds = lead) {
  const request = latest().frames(read).at(-1);
  expect(request).toMatchObject({thread_id:binding.threadId});
  latest().message({...show, lead:holds, chat:holds, lead_qualifies:true, request_id:request!.request_id});
  await settle();
}
/** The next connection has shown its session list, but not yet its snapshot. */
async function listed() {
  await lose();
  (await opened()).message({type:'session.inventory', sessions});
  await settle();
}
/** Before the snapshot the phone may ask who holds the thread, or not. */
async function early() { if (latest().frames(read).length) await confirm(); }
/** The connection answers for longer than a send waits, but its snapshot never comes. */
async function silent() {
  const before = MockWebSocket.instances.length;
  for (let seconds = 0; seconds < 31; seconds++) {
    await jest.advanceTimersByTimeAsync(1000);
    latest().message({type:'pong'});
    await flush();
  }
  await settle();
  expect(MockWebSocket.instances).toHaveLength(before);
}
/** The phone dies here. The next start finds the files as they are now. */
async function die(j: Journey) {
  const files = new Map(mockDisk);
  j.cleanup();
  await settle();
  mockDisk.clear();
  files.forEach((bytes, key) => mockDisk.set(key, bytes));
}
async function answer(frame: Frame, fields: Frame) {
  latest().message({type:'send.result', request_id:frame.request_id, to_stream_id:frame.stream_id ?? `${frame.host}:${frame.session_name}`, ...fields});
  await settle();
}
const landed = {delivery:'landed', submission_confirmed:true};
function wav() {
  const data = 8000 * 2, bytes = Buffer.alloc(44 + data, 7);
  bytes.write('RIFF'); bytes.writeUInt32LE(36 + data, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(16000, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(data, 40);
  return bytes;
}
/** Records for a chat and taps Send. */
async function record(j: Journey, chat: {streamId: string; generation: string; label: string; registration?: typeof binding}) {
  const take = await j.store.create({scope, origin:chat});
  const uri = `file:///cache/${take.recordingId}.wav`;
  mockDisk.set(uri, wav());
  await j.voiceDelivery.accept({streamId:chat.streamId, recordingId:take.recordingId, uri, mime:'audio/wav', durationS:1, levels:[], interrupted:false});
  void j.voiceDelivery.send(take.recordingId);
  await settle();
  return take.recordingId;
}

/** What the failed sends told the person who tapped. */
let said: string[] = [];
beforeEach(() => { said = []; });
const tell = (error: Error) => { said.push(error.message); };
const row = (j: Journey, id: string) => j.stream.getPentacleStreamState().optimisticSends?.[id];
const entry = (id: string) => outbox().snapshot().entries.find((e: any) => e.frame?.optimistic_id === id) as any;
type Kind = {
  /** Taps Send. Nothing leaves before the phone's own check is answered. */
  start: (j: Journey) => Promise<string>;
  /** What the phone keeps for this frame, as it goes out without the field. */
  kept: (j: Journey, id: string, wire: Frame) => Frame;
  failure: (j: Journey, id: string) => {status?: string; reason?: string};
  retry: (j: Journey, id: string) => Promise<unknown>;
  gone: (j: Journey, id: string) => void;
};
const written = {
  failure: (j: Journey, id: string) => ({status:row(j, id)?.status, reason:row(j, id)?.failure_reason}),
  retry: (j: Journey, id: string) => j.stream.retryOptimisticSend(id),
  gone: (j: Journey, id: string) => { expect(row(j, id)?.status).toBe('acked'); expect(entry(id)).toBeUndefined(); },
};
const kinds: Record<string, Kind> = {
  text: {...written,
    start: async j => {
      const id = j.stream.sendTurn(binding.streamId, words, undefined, undefined, binding)!;
      void j.stream.sendPentacleMessage({streamId:binding.streamId, optimisticId:id, text:words}).catch(tell);
      await settle();
      return id;
    },
    kept: (_j, id) => entry(id).frame,
  },
  photo: {...written,
    start: async j => {
      const id = j.stream.sendTurn(binding.streamId, words, [{key:'local', mime:'image/jpeg'}], undefined, binding)!;
      void j.stream.sendPhotoOutbox(id, [image]).catch(tell);
      await settle();
      return id;
    },
    kept: (_j, id, wire) => ({...entry(id).frame, attachments:wire.attachments}),
  },
  voice: {
    start: j => record(j, {streamId:binding.streamId, generation:binding.generation, label:'Made-up thread', registration:binding}),
    kept: (j, id) => j.store.get(id)!.dispatchIntent!.payload,
    failure: (j, id) => { const take = j.voiceDelivery.snapshot().takes.find(t => t.recordingId === id); return {status:take?.status, reason:take?.error}; },
    retry: (j, id) => j.voiceDelivery.retry(id),
    gone: (j, id) => expect(j.store.get(id)).toBeUndefined(),
  },
};
const every = Object.keys(kinds);

/** The service's refusals, and whether each leaves a receipt that nothing landed. */
const refusals: [string, boolean, Frame][] = [
  ['an error', false, {type:'send.error', error_code:'thread_chat_stale', error:'The registered Chat assignment changed'}],
  ['an answer that nothing landed', true, {delivery:'not_landed', submission_confirmed:false, reason:'thread_chat_stale', phase:'not_started'}],
];

describe.each(every)('a %s from a thread', name => {
  const kind = kinds[name];

  test('names the thread and its agent when the service shows that it reads them', async () => {
    const j = await begin(true);
    const id = await kind.start(j);
    expect(sends()).toEqual([]);
    await confirm();
    expect(sends()).toHaveLength(1);
    const [frame] = sends();
    expect(frame.expected_chat).toEqual(expected_chat);
    // Only the wire has it. What the phone keeps can go to a service that does not know it.
    expect(JSON.stringify(bare(frame))).toBe(JSON.stringify(kind.kept(j, id, frame)));
    expect(disk()).not.toContain('expected_chat');
    // The phone sends it itself: the service holds no order for it that nobody could check.
    expect(latest().frames('outbound.commit')).toEqual([]);
    for (const init of latest().frames('upload_blob_init')) expect(init).not.toHaveProperty('send_mandate');
    await answer(frame, landed);
    kind.gone(j, id);
    j.cleanup();
  });

  test('is written as before for a service without the signal', async () => {
    const j = await begin(false);
    const id = await kind.start(j);
    await confirm();
    expect(sends()).toHaveLength(1);
    const [frame] = sends();
    expect(JSON.stringify(frame)).toBe(JSON.stringify(kind.kept(j, id, frame)));
    expect(latest().frames('outbound.commit')).toEqual([]);
    for (const init of latest().frames('upload_blob_init')) expect(init).not.toHaveProperty('send_mandate');
    await answer(frame, landed);
    kind.gone(j, id);
    j.cleanup();
  });

  test.each([true, false])('goes by what the service shows at the write, not at the tap (%s)', async named => {
    const j = await begin(!named);
    await kind.start(j);
    expect(sends()).toEqual([]);
    await snapshot(named);
    await confirm();
    expect(sends()).toHaveLength(1);
    expect(sends()[0].expected_chat).toEqual(named ? expected_chat : undefined);
    j.cleanup();
  });

  test.each(refusals)('is kept with the reason when the service refuses it: %s', async (_form, receipt, refusal) => {
    const j = await begin(true);
    const id = await kind.start(j);
    await confirm();
    await answer(sends()[0], refusal);
    // A recording shows the sentence in its row. The others say it at once and keep what Retry has to know.
    const refused = () => name === 'voice' ? {status:receipt ? 'not_landed' : 'failed', reason:changed}
      : {status:'failed', reason:receipt ? 'not_landed' : changed};
    expect(kind.failure(j, id)).toEqual(refused());
    expect(said).toEqual(name === 'voice' ? [] : [changed]);
    // It waits for Retry on the next connection and after a restart.
    await reconnect(true);
    expect(kind.failure(j, id)).toEqual(refused());
    expect(latest().frames(read)).toEqual([]);
    j.cleanup();
    const fresh = await begin(true);
    await settle();
    expect(kind.failure(fresh, id)).toEqual(refused());
    expect(latest().frames(read)).toEqual([]);
    expect(sends()).toHaveLength(1);
    const again = kind.retry(fresh, id);
    await settle();
    expect(sends()).toHaveLength(1);
    await confirm();
    expect(sends()).toHaveLength(2);
    expect(sends()[1]).toMatchObject({expected_chat, optimistic_id:sends()[0].optimistic_id});
    // A receipt that nothing landed ends the old request here. Without one Retry repeats it: the service takes it again after a refusal.
    expect(sends()[1].request_id === sends()[0].request_id).toBe(!receipt);
    await answer(sends()[1], landed);
    await again;
    kind.gone(fresh, id);
    expect(sends()).toHaveLength(2);
    fresh.cleanup();
  });

  test('refused once goes out on Retry to a service that lost the signal, as before', async () => {
    const j = await begin(true);
    const id = await kind.start(j);
    await confirm();
    await answer(sends()[0], {type:'send.error', error_code:'thread_chat_stale'});
    await reconnect(false);
    const again = kind.retry(j, id);
    await settle();
    await confirm();
    expect(sends()).toHaveLength(2);
    expect(JSON.stringify(sends()[1])).toBe(JSON.stringify(kind.kept(j, id, sends()[1])));
    await answer(sends()[1], landed);
    await again;
    kind.gone(j, id);
    j.cleanup();
  });

  test.each(['thread_chat_unauthorized', 'bad_request'])('refused with %s is kept, seen and sent again only by a tap', async code => {
    const j = await begin(true);
    const id = await kind.start(j);
    await confirm();
    await answer(sends()[0], {type:'send.error', error_code:code});
    await reconnect(true);
    expect(sends()).toHaveLength(1);
    let again: Promise<unknown>;
    if (name === 'voice') {
      // As for every other refusal: the lookup finds no receipt, and the row offers to send it again.
      expect(j.voiceDelivery.snapshot().takes).toMatchObject([{recordingId:id, status:'checking', receiptAbsent:true}]);
      again = j.voiceDelivery.sendAgain(id);
    } else {
      expect(kind.failure(j, id)).toEqual({status:'failed', reason:code});
      again = kind.retry(j, id);
    }
    await settle();
    await confirm();
    expect(sends()).toHaveLength(2);
    // Nothing proved what became of a refused recording, so it stays the same request.
    if (name === 'voice') expect(sends()[1]).toEqual(sends()[0]);
    await answer(sends()[1], landed);
    await again;
    kind.gone(j, id);
    j.cleanup();
  });

  test('goes out as a new request on Retry when the receipt says that nothing landed', async () => {
    const j = await begin(true);
    const id = await kind.start(j);
    await confirm();
    await reconnect(true);
    const [first] = sends();
    latest().message({type:'send.receipt.get.ok', found:true, receipts:[
      {request_id:first.request_id, to_stream_id:binding.streamId, state:'not_landed', delivery:'not_landed', reason:'thread_chat_stale'}]});
    await settle();
    // A photo was being checked again on this connection. The receipt ends that.
    if (name === 'photo') await confirm();
    expect(kind.failure(j, id)).toEqual(name === 'voice' ? {status:'not_landed', reason:changed} : {status:'failed', reason:'not_landed'});
    expect(sends()).toHaveLength(1);
    const again = kind.retry(j, id);
    await settle();
    await confirm();
    expect(sends()).toHaveLength(2);
    expect(sends()[1]).toMatchObject({expected_chat, optimistic_id:first.optimistic_id});
    expect(sends()[1].request_id).not.toBe(first.request_id);
    await answer(sends()[1], landed);
    await again;
    kind.gone(j, id);
    j.cleanup();
  });
});

test.each(['text', 'photo'])('a %s whose answer was lost keeps its request on Retry: the phone\'s own check proves nothing about it', async name => {
  const kind = kinds[name], j = await begin(true);
  const id = await kind.start(j);
  await confirm();
  await die(j);
  const fresh = await begin(true);
  await confirm({stream_id:'host:next', generation:'next-generation'});
  expect(kind.failure(fresh, id)).toEqual({status:'failed', reason:changed});
  expect(sends()).toHaveLength(1);
  const again = kind.retry(fresh, id);
  await settle();
  await confirm();
  expect(sends()).toHaveLength(2);
  expect(sends()[1]).toEqual(sends()[0]);
  await answer(sends()[1], {...landed, coalesced:true, do_not_resubmit:true});
  await again;
  kind.gone(fresh, id);
  fresh.cleanup();
});

test.each([...refusals.map(([form, receipt, refusal]) => [form, refusal, receipt ? 'not_landed' : changed] as const),
  ['bad_request', {type:'send.error', error_code:'bad_request'}, 'bad_request'] as const,
])('a photo refused while another session list came in waits for a tap: %s', async (_form, refusal, reason) => {
  const j = await begin(true);
  const id = await kinds.photo.start(j);
  await confirm();
  await snapshot(true);
  await answer(sends()[0], refusal);
  expect(kinds.photo.failure(j, id)).toEqual({status:'failed', reason});
  expect(latest().frames(read)).toHaveLength(1);
  expect(sends()).toHaveLength(1);
  j.cleanup();
});

test('a photo refused while nothing can be saved waits for a tap, and Retry knows that nothing landed', async () => {
  const j = await begin(true);
  const id = await kinds.photo.start(j);
  await confirm();
  const full = jest.spyOn(outbox(), 'update').mockRejectedValue(new Error('storage_full'));
  await answer(sends()[0], refusals[1][2]);
  expect(full).toHaveBeenCalled();
  await snapshot(true);
  await snapshot(true);
  expect(kinds.photo.failure(j, id)).toEqual({status:'failed', reason:'not_landed'});
  expect(latest().frames(read)).toHaveLength(1);
  full.mockRestore();
  const again = kinds.photo.retry(j, id);
  await settle();
  await confirm();
  expect(sends()).toHaveLength(2);
  expect(sends()[1].request_id).not.toBe(sends()[0].request_id);
  await answer(sends()[1], landed);
  await again;
  kinds.photo.gone(j, id);
  j.cleanup();
});

test.each([true, false])('a photo sent again after a lost answer is the same request and settles with its first receipt (signal %s)', async named => {
  const j = await begin(true);
  const id = await kinds.photo.start(j);
  await confirm();
  await reconnect(named);
  await confirm();
  const [first, second] = sends();
  expect(JSON.stringify(second)).toBe(JSON.stringify(named ? first : bare(first)));
  // The first one can still be on its way to the agent. That is no refusal.
  await answer(second, {delivery:'accepted', submission_confirmed:false, coalesced:true, do_not_resubmit:true});
  expect(kinds.photo.failure(j, id).status).not.toBe('failed');
  await answer(second, {...landed, coalesced:true, do_not_resubmit:true});
  kinds.photo.gone(j, id);
  expect(sends()).toHaveLength(2);
  j.cleanup();
});

test.each([true, false])('a text sent again after a restart is the same request and settles with its first receipt (signal %s)', async named => {
  const j = await begin(true);
  const id = await kinds.text.start(j);
  await confirm();
  const [first] = sends();
  await die(j);
  const fresh = await begin(named);
  await confirm();
  expect(sends()).toHaveLength(2);
  expect(JSON.stringify(sends()[1])).toBe(JSON.stringify(named ? first : bare(first)));
  await answer(sends()[1], {...landed, coalesced:true, do_not_resubmit:true});
  kinds.text.gone(fresh, id);
  expect(sends()).toHaveLength(2);
  fresh.cleanup();
});

test('nothing leaves for a thread before the connection has shown what its service reads', async () => {
  const j = await begin(true);
  const id = await kinds.photo.start(j);
  await confirm();
  await answer(sends()[0], {type:'send.error', error_code:'thread_chat_stale'});
  await listed();
  const again = j.stream.retryOptimisticSend(id);
  await settle();
  await early();
  expect(sends()).toHaveLength(1);
  expect(kinds.photo.failure(j, id).status).not.toBe('failed');
  await snapshot(true);
  await confirm();
  expect(sends()).toHaveLength(2);
  expect(sends()[1].expected_chat).toEqual(expected_chat);
  await answer(sends()[1], landed);
  await again;
  j.cleanup();
});

test.each(every)('a %s sent between the session list and the snapshot of a connection waits for the snapshot', async name => {
  const kind = kinds[name], j = await begin(true);
  await listed();
  const id = await kind.start(j);
  await early();
  expect(sends()).toEqual([]);
  expect(kind.failure(j, id).status).not.toBe('failed');
  await snapshot(true);
  await confirm();
  expect(sends()).toHaveLength(1);
  expect(sends()[0].expected_chat).toEqual(expected_chat);
  await answer(sends()[0], landed);
  kind.gone(j, id);
  expect(sends()).toHaveLength(1);
  j.cleanup();
});

test('a photo that waits for the snapshot of a connection that ends goes out on the next one', async () => {
  const j = await begin(true);
  await listed();
  const id = await kinds.photo.start(j);
  await early();
  await reconnect(true);
  await confirm();
  expect(sends()).toHaveLength(1);
  expect(sends()[0].expected_chat).toEqual(expected_chat);
  await answer(sends()[0], landed);
  kinds.photo.gone(j, id);
  j.cleanup();
});

test('a recording whose connection shows no snapshot lets the next one go, and goes out once on Send again', async () => {
  const j = await begin(true);
  await listed();
  const id = await kinds.voice.start(j);
  const next = await record(j, {streamId:ordinary.stream_id, generation:ordinary.session_generation, label:'Made-up chat'});
  await early();
  expect(sends()).toEqual([]);
  await silent();
  // The service holds the order for the ordinary chat.
  expect(j.store.get(next)?.delivery.phase).toBe('server_owned');
  await snapshot(true);
  expect(sends()).toEqual([]);
  expect(j.voiceDelivery.snapshot().takes.find(take => take.recordingId === id)).toMatchObject({status:'checking', receiptAbsent:true});
  const again = j.voiceDelivery.sendAgain(id);
  await settle();
  await confirm();
  expect(sends()).toHaveLength(1);
  expect(sends()[0].expected_chat).toEqual(expected_chat);
  await answer(sends()[0], landed);
  await again;
  kinds.voice.gone(j, id);
  expect(sends()).toHaveLength(1);
  j.cleanup();
});

test.each([false, true])('a photo whose connection shows no snapshot is kept and goes out once (shown as failed: %s)', async shown => {
  const j = await begin(true);
  await listed();
  const id = await kinds.photo.start(j);
  await early();
  expect(sends()).toEqual([]);
  await silent();
  expect(said).toEqual(['Pentacle stream is not connected']);
  // The composer shows the failure of the first tap, then only Retry sends it. Otherwise it stays queued and goes by itself.
  if (shown) j.stream.markOptimisticFailed(id, said[0]);
  await settle();
  await snapshot(true);
  expect(latest().frames(read)).toHaveLength(shown ? 0 : 1);
  const again = shown ? kinds.photo.retry(j, id) : undefined;
  await settle();
  await confirm();
  expect(sends()).toHaveLength(1);
  expect(sends()[0].expected_chat).toEqual(expected_chat);
  await answer(sends()[0], landed);
  await again;
  kinds.photo.gone(j, id);
  expect(sends()).toHaveLength(1);
  j.cleanup();
});

test('a photo that waits for a snapshot ends with the last screen that lets go, and its time limit with it', async () => {
  const j = await begin(true);
  await listed();
  const set = jest.spyOn(global, 'setTimeout'), clear = jest.spyOn(global, 'clearTimeout');
  await kinds.photo.start(j);
  await early();
  expect(sends()).toEqual([]);
  j.cleanup();
  await settle();
  expect(said).toEqual(['Pentacle stream is not connected']);
  const limits = set.mock.results.filter((_timer, call) => set.mock.calls[call][1] === 30_000).map(timer => timer.value);
  expect(limits.filter(timer => !clear.mock.calls.some(([cleared]) => cleared === timer))).toHaveLength(0);
  set.mockRestore();
  clear.mockRestore();
});

test('a late second tap on Retry shares the first one, also when that one is refused', async () => {
  const j = await begin(true);
  const id = await kinds.photo.start(j);
  await confirm();
  await answer(sends()[0], refusals[0][2]);
  expect(kinds.photo.failure(j, id)).toEqual({status:'failed', reason:changed});
  // The save of the second tap ends after the first one has started, that of the refusal later still.
  const store = outbox(), update = store.update.bind(store);
  let saving = Promise.resolve(), saved = () => {};
  const hold = () => { saving = new Promise<void>(resolve => { saved = resolve; }); };
  const slow = jest.spyOn(store, 'update').mockImplementation(async (...change) => { await saving; return update(...change); });
  const taps = [kinds.photo.retry(j, id).catch(tell)];
  hold();
  taps.push(kinds.photo.retry(j, id).catch(tell));
  await settle();
  saved();
  await settle();
  await confirm();
  expect(sends()).toHaveLength(2);
  hold();
  await answer(sends()[1], refusals[0][2]);
  expect(kinds.photo.failure(j, id).status).toBe('failed');
  saved();
  await Promise.all(taps);
  await settle();
  slow.mockRestore();
  expect(said).toEqual([changed, changed, changed]);
  expect(latest().frames(read)).toHaveLength(2);
  expect(sends()).toHaveLength(2);
  // The next tap is a new Retry.
  const again = kinds.photo.retry(j, id);
  await settle();
  await confirm();
  expect(sends()).toHaveLength(3);
  await answer(sends()[2], landed);
  await again;
  kinds.photo.gone(j, id);
  j.cleanup();
});

test('Retry sends a photo whose last worker is still ending, and two taps send it once', async () => {
  const j = await begin(true);
  const id = await kinds.photo.start(j);
  await confirm();
  await reconnect(true);
  const [first] = sends();
  latest().message({type:'send.receipt.get.ok', found:true, receipts:[
    {request_id:first.request_id, to_stream_id:binding.streamId, state:'not_landed', delivery:'not_landed', reason:'thread_chat_stale'}]});
  await settle();
  expect(kinds.photo.failure(j, id)).toEqual({status:'failed', reason:'not_landed'});
  const taps = [1, 2].map(() => kinds.photo.retry(j, id).catch(tell));
  await settle();
  // The check of the last worker, then the one of its successor.
  await confirm();
  await confirm();
  expect(sends()).toHaveLength(2);
  expect(sends()[1]).toMatchObject({expected_chat, optimistic_id:first.optimistic_id});
  expect(sends()[1].request_id).not.toBe(first.request_id);
  await answer(sends()[1], landed);
  await Promise.all(taps);
  kinds.photo.gone(j, id);
  expect(sends()).toHaveLength(2);
  j.cleanup();
});

test('another account goes by its own service', async () => {
  const j = await begin(true);
  const before = MockWebSocket.instances.length;
  j.stream.setPentacleAuthToken('pentacle-auth-v2:' + Buffer.from(JSON.stringify({client_kind:'pentacle-mobile',
    credential_id:'223e4567-e89b-12d3-a456-426614174000', proof_key:Buffer.alloc(32, 7).toString('base64url'), version:2})).toString('base64url'));
  await opened(before);
  await snapshot(false);
  await kinds.text.start(j);
  await confirm();
  expect(sends()).toHaveLength(1);
  expect(sends()[0]).not.toHaveProperty('expected_chat');
  j.cleanup();
});

test.each([ordinary, origin])('a message to an ordinary chat or the front desk names no thread and fails as before ($stream_id)', async chat => {
  const j = await begin(true);
  const id = j.stream.sendTurn(chat.stream_id, words)!;
  const work = j.stream.sendPentacleMessage({streamId:chat.stream_id, optimisticId:id, text:words});
  const refused = expect(work).rejects.toMatchObject({errorCode:'thread_chat_stale'});
  await settle();
  expect(sends()).toHaveLength(1);
  expect(sends()[0]).not.toHaveProperty('expected_chat');
  await answer(sends()[0], {type:'send.error', error_code:'thread_chat_stale'});
  await refused;
  expect(row(j, id)).toMatchObject({status:'failed', failure_reason:'thread_chat_stale'});
  expect(latest().frames(read)).toEqual([]);
  j.cleanup();
});
