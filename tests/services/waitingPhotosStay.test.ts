// A photo or file that waits stays on the phone when a list comes without its chat, and goes out once when the chat is back.
import {MockWebSocket, authenticate, connect, flush, image, mockDisk} from '../helpers/outboxTransport';
import type {ProcessedAsset} from '../../src/services/imageCapture';

type Journey = Awaited<ReturnType<typeof connect>>;
type Stream = Journey['stream'];
const words = 'Made-up caption';
const chat = 'hosta:chat';
const listed = {stream_id:chat, host:'hosta', session_name:'chat', provider:'codex', online:true, session_generation:'chat-generation-1'};
const other = {...listed, stream_id:'hosta:other-chat', session_name:'other-chat', session_generation:'other-generation-1'};
const both = [listed, other];
const PDF = Buffer.from('%PDF-1.4\nmade-up plan\n');
const pdf: ProcessedAsset = {uri:'file:///cache/composer-documents/k1-ab12.pdf', fileName:'Made-up plan.pdf', mimeType:'application/pdf',
  width:null, height:null, bytes:PDF.length, document:true};
const kinds: Record<string, ProcessedAsset> = {photo:image as ProcessedAsset, file:pdf};
const latest = () => MockWebSocket.instances.at(-1)!;
const sends = () => MockWebSocket.instances.flatMap(socket => socket.sends());
const commits = () => MockWebSocket.instances.flatMap(socket => socket.frames('outbound.commit'));
const rows = (stream: Stream) => Object.values(stream.getPentacleStreamState().optimisticSends ?? {});
const outbox = () => (require('../../src/services/outboxStore') as typeof import('../../src/services/outboxStore')).outboxStore;
const saved = () => outbox().snapshot().entries;
const copies = () => [...mockDisk.keys()].filter(uri => uri.endsWith('.asset'));
const minutes = (n: number) => jest.setSystemTime(Date.now() + n * 60_000);
const credential = (id: string) => 'pentacle-auth-v2:' + Buffer.from(JSON.stringify({client_kind:'pentacle-mobile',
  credential_id:id, proof_key:Buffer.alloc(32, 7).toString('base64url'), version:2})).toString('base64url');
beforeEach(() => mockDisk.set(pdf.uri, PDF));

// The synthetic service gives a managed upload its own ID.
function withUploadIds(socket: MockWebSocket) {
  const message = socket.message.bind(socket);
  socket.message = (payload: any) => message(payload?.type === 'upload_blob.ok' && /-file-\d+$/.test(String(payload.request_id))
    ? {...payload, upload_id:`up-${payload.request_id}`} : payload);
}
/** The next call of one step waits until the returned function is called. */
function holdOnce(target: any, name: string) {
  const original = target[name].bind(target);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  target[name] = async (...args: unknown[]) => { target[name] = original; await held; return original(...args); };
  return async () => { release(); await settle(); };
}
const uploads = () => MockWebSocket.instances.flatMap(socket => socket.sent.filter(frame => String(frame.type).startsWith('upload_blob')));
/** A connected phone whose service takes documents. */
async function connected() {
  const j = await connect(both);
  latest().message({type:'snapshot', sessions:both, events:[], capabilities:{operator_documents_v1:true}});
  withUploadIds(latest());
  return j;
}
async function settle() { for (let i = 0; i < 20; i++) await flush(); }
async function lose() { latest().close(); await flush(); }
async function goodConnection(sessions: unknown[], socket?: MockWebSocket, serverOwned = false) {
  const before = MockWebSocket.instances.length;
  for (let waited = 0; !socket && waited < 60_000 && MockWebSocket.instances.length === before; waited += 500) await jest.advanceTimersByTimeAsync(500);
  withUploadIds(latest());
  authenticate(latest()); await flush();
  latest().message({type:'snapshot', sessions, events:[], capabilities:{outbound_commit_v1:serverOwned, operator_documents_v1:true}});
  await settle();
}
const list = async (sessions: unknown[]) => { latest().message({type:'session.inventory', sessions}); await settle(); };
async function restart(before: {cleanup: () => void}, sessions: unknown[]) {
  await lose();
  before.cleanup();
  jest.resetModules();
  MockWebSocket.instances = [];
  const stream = require('../../src/services/pentacleStream') as Stream;
  stream.setPentacleAuthToken(credential('123e4567-e89b-12d3-a456-426614174000'));
  const cleanup = stream.subscribePentacleStream(jest.fn());
  await jest.advanceTimersByTimeAsync(0); await flush();
  await goodConnection(sessions, latest());
  return {stream, cleanup};
}
function send(stream: Stream, asset: ProcessedAsset) {
  const id = stream.sendTurn(chat, words, [{key:'local', mime:asset.mimeType}])!;
  expect(id).toBeTruthy();
  void stream.sendPhotoOutbox(id, [asset]).catch(() => undefined);
  return id;
}
/** Sent without a connection two minutes ago. */
async function waiting(asset: ProcessedAsset) {
  const j = await connect(both);
  await lose();
  send(j.stream, asset); await settle();
  expect(saved()).toHaveLength(1);
  minutes(2);
  return j;
}
/** On the phone with its file, not written, and nobody was told that it failed. */
function stays() {
  expect(sends()).toEqual([]);
  expect(saved()).toMatchObject([{kind:'photo', streamId:chat}]);
  expect(saved()[0]).not.toHaveProperty('error');
  expect(copies()).toHaveLength(1);
}
/** Written once, delivered, gone from the phone, and never written again. */
async function goesOutOnce(sessions = both) {
  expect(sends()).toHaveLength(1);
  const [{request_id}] = sends();
  latest().message({type:'send.result', request_id, to_stream_id:chat, delivery:'landed'}); await settle();
  expect([saved(), copies()]).toEqual([[], []]);
  await list(sessions);
  await lose(); await goodConnection(sessions);
  expect(sends()).toHaveLength(1);
}

describe.each(Object.keys(kinds))('a waiting %s', kind => {
  test('a list without its chat, then one with it', async () => {
    const j = await waiting(kinds[kind]);
    const [{id}] = saved();
    await goodConnection([other]);
    stays();
    await list([other]);
    stays();
    // No row stands for a chat that is not there.
    expect(rows(j.stream)).toEqual([]);
    await list(both);
    expect(rows(j.stream)).toMatchObject([{text:words, request_id:id}]);
    expect(sends()).toMatchObject([{request_id:id}]);
    await goesOutOnce();
    j.cleanup();
  });
  test('the app starts again while the chat is missing', async () => {
    const j = await waiting(kinds[kind]);
    await goodConnection([other]);
    const again = await restart(j, [other]);
    stays();
    const third = await restart(again, both);
    expect(rows(third.stream)).toMatchObject([{text:words}]);
    await goesOutOnce();
    third.cleanup();
  });
  test.each(['save', 'write'])('the chat goes away during the %s: nothing goes up or out until it is back', async step => {
    const j = await connected();
    const release = holdOnce(outbox(), step === 'save' ? 'put' : 'settled');
    send(j.stream, kinds[kind]); await settle();
    minutes(2);
    await list([other]);
    const before = uploads().length;
    expect(before > 0).toBe(step === 'write');
    await release();
    stays();
    expect(uploads()).toHaveLength(before);
    expect(rows(j.stream)).toEqual([]);
    await list(both);
    expect(rows(j.stream)).toMatchObject([{text:words}]);
    await goesOutOnce();
    j.cleanup();
  });
  test('the chat is away only while the message is being saved', async () => {
    const j = await connected();
    const release = holdOnce(outbox(), 'put');
    send(j.stream, kinds[kind]); await settle();
    minutes(2);
    await list([other]);
    await list(both);
    await release();
    expect(rows(j.stream)).toMatchObject([{text:words}]);
    await goesOutOnce();
    j.cleanup();
  });
  test('its file is still being read for the last connection when the chat is back on a new one', async () => {
    const j = await connected();
    const files = jest.requireMock('expo-file-system/legacy') as any;
    const read = files.readAsStringAsync.getMockImplementation();
    let release!: () => void, held = false;
    const gate = new Promise<void>(resolve => { release = resolve; });
    files.readAsStringAsync.mockImplementation(async (uri: string, options: unknown) => {
      // The copy is inspected in the save already. Only the reading for the upload waits.
      if (uri.endsWith('.asset') && !held && saved().length) { held = true; await gate; }
      return read(uri, options);
    });
    send(j.stream, kinds[kind]); await settle();
    expect(held).toBe(true);
    await lose();
    minutes(2);
    await goodConnection([other]);
    await list(both);
    expect(sends()).toEqual([]);
    release(); await settle();
    // Without another list.
    await goesOutOnce();
    files.readAsStringAsync.mockImplementation(read);
    j.cleanup();
  });
  test.each(['result', 'receipt'])('delivered while the chat is missing (%s): not kept, not written again', async proof => {
    const j = await connected();
    send(j.stream, kinds[kind]); await settle();
    const [{request_id}] = sends();
    minutes(2);
    await list([other]);
    expect(saved()).toHaveLength(1);
    if (proof === 'result') latest().message({type:'send.result', request_id, to_stream_id:chat, delivery:'landed'});
    else latest().message({type:'send.receipt.get.ok', request_id, found:true, receipts:[{request_id, to_stream_id:chat, state:'landed'}]});
    await settle();
    expect([saved(), copies()]).toEqual([[], []]);
    await list(both);
    expect([sends().length, rows(j.stream)]).toEqual([1, []]);
    j.cleanup();
  });
  test('written, not answered, then the chat goes away: again only under the same request ID', async () => {
    const j = await connected();
    send(j.stream, kinds[kind]); await settle();
    const [{request_id}] = sends();
    await lose();
    minutes(2);
    await goodConnection([other]);
    expect(saved()).toHaveLength(1);
    await list(both);
    expect(new Set(sends().map(frame => frame.request_id))).toEqual(new Set([request_id]));
    latest().message({type:'send.result', request_id, to_stream_id:chat, delivery:'landed'}); await settle();
    expect([saved(), copies()]).toEqual([[], []]);
    j.cleanup();
  });
  test('the chat is back with another agent: nothing is written and the row says so', async () => {
    const j = await waiting(kinds[kind]);
    await goodConnection([other]);
    await list([{...listed, session_generation:'chat-generation-2'}, other]);
    expect(rows(j.stream)).toMatchObject([{status:'failed', failure_reason:'Originating chat is unavailable or has been replaced.'}]);
    stays();
    j.cleanup();
  });
  test('discarded, it does not come back', async () => {
    const j = await waiting(kinds[kind]);
    await goodConnection([other]);
    await lose();
    minutes(1);
    await goodConnection([{...listed, session_generation:'chat-generation-2'}, other]);
    const [{optimistic_id}] = rows(j.stream);
    await expect(j.stream.discardFailedOptimisticSend(optimistic_id)).resolves.toBe(true); await settle();
    expect([saved(), copies(), sends()]).toEqual([[], [], []]);
    await list(both);
    expect(rows(j.stream)).toEqual([]);
    j.cleanup();
  });
});

test('a photo the service sends itself is handed over once', async () => {
  const j = await connect(both, true);
  latest().holdImageUploads = true;
  send(j.stream, image as ProcessedAsset); await settle();
  expect(commits()).toHaveLength(1);
  await lose();
  minutes(2);
  await goodConnection([other], undefined, true);
  expect(saved()).toMatchObject([{kind:'photo', committed:true}]);
  await list(both);
  expect(commits()).toHaveLength(1);
  expect(sends()).toEqual([]);
  expect(latest().frames('upload_blob_init')).toHaveLength(1);
  j.cleanup();
});
test('a photo the service would send itself is not handed over while its chat is missing', async () => {
  const j = await waiting(image as ProcessedAsset);
  await goodConnection([other], undefined, true);
  stays();
  expect(commits()).toEqual([]);
  await list(both);
  expect(commits()).toHaveLength(1);
  expect(sends()).toEqual([]);
  j.cleanup();
});
test.each(['scope', 'save'])('the account changes during the %s: nothing is kept or shown under the other one', async step => {
  const j = await connected();
  const release = holdOnce(outbox(), step === 'scope' ? 'setScope' : 'put');
  send(j.stream, image as ProcessedAsset); await flush();
  j.stream.setPentacleAuthToken(credential('223e4567-e89b-12d3-a456-426614174000'));
  await settle();
  await release();
  expect([saved(), sends()]).toEqual([[], []]);
  expect(rows(j.stream)).toEqual([]);
  j.cleanup();
});
