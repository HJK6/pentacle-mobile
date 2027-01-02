// What is on the phone after a restart, and what removes it. Real stream, token hook, caches and rules.
import { agent, entry, envelope, FILE, home, homeSession, mockKeychain, mockKeyFailures, mockNative, onDisk, open, OWED, page, phone, row, said, saidAtHome, threadId, TOKEN, WS_URL } from './helpers/savedThreadsPhone';
import { flush, mockDisk } from './helpers/outboxTransport';

const a = threadId('a'), b = threadId('b'), c = threadId('c');
const chat = { stream_id: 'hosta:lead', generation: 'one' };
type App = Awaited<ReturnType<typeof open>>;
let app: App;
const original = global.WebSocket;
const again = async (...args: Parameters<typeof open>) => { app.end(); return app = await open(...args); };

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-28T14:05:00Z') });
  mockDisk.clear(); mockKeychain.clear(); mockKeyFailures.clear();
  Object.assign(mockNative, { protects: true, opens: true, deletes: true, blanks: true, notes: true, keys: true });
  mockKeychain.set(TOKEN, envelope());
  phone.state = 'active';
});
afterEach(() => { app?.end(); jest.useRealTimers(); global.WebSocket = original; });

/** Signed in, the list read, one agent chat and one thread record opened, then the app left the front. */
async function used() {
  app = await open([homeSession(), agent()], [saidAtHome(1, 'Hello from Home'), said(2, 'An answer of the lead')]);
  await app.listed([row(a), row(b), row(c)]);
  app.saved.hold(a, { chat });
  app.saved.hold(b, { pages: [page(entry(b, 'A record row'))] });
  app.turn('background');
  app.turn('active');
}
const texts = (of?: { rows: readonly { text: string }[] }) => of?.rows.map(item => item.text);
const nothing = () => {
  expect(onDisk()).toBe('');
  expect([app.saved.home(), app.saved.chat(a), app.saved.chat(b), app.list.snapshot().saved]).toEqual([undefined, undefined, undefined, null]);
};

test('after a restart without a connection the list, the threads and Home are there, and the stream holds none of it', async () => {
  await used();
  await again();
  expect(app.list.snapshot().saved?.rows.map(item => item.title)).toEqual(['Thread a', 'Thread b', 'Thread c']);
  expect(app.list.snapshot().live).toBeNull();
  expect([texts(app.saved.home()), texts(app.saved.chat(a)), texts(app.saved.chat(b))])
    .toEqual([['Hello from Home'], ['An answer of the lead'], ['A record row']]);
  expect(app.stream.getPentacleStreamState().sessions).toEqual([]);
  expect(app.stream.getPentacleStreamState().events).toEqual([]);
});

test('a change is on the disk half a minute later without leaving the app', async () => {
  app = await open([homeSession()], [saidAtHome(1, 'First')]);
  jest.advanceTimersByTime(30_000);
  expect(onDisk()).toContain('First');
  app.socket.message({ type: 'chat.event', event: saidAtHome(2, 'Second') });
  jest.advanceTimersByTime(31_000);
  expect(onDisk()).toContain('Second');
});

test('the front desk chat is saved from the newest part that a first start reads, and only once that is complete', async () => {
  app = await open([homeSession()]);
  const reading = app.stream.requestStreamEvents(home, 300, { purpose: 'focused-refetch' } as never);
  await flush();
  const { request_id, session_generation } = app.socket.frames('request_stream_events').filter(frame => frame.stream_id === home).at(-1)!;
  const answer = (type: string, events: unknown[], complete: boolean) => app.socket.message({ type: `request_stream_events.${type}`, request_id, stream_id: home, session_generation, events, complete });
  answer('chunk', [saidAtHome(2, 'The end')], false);
  app.turn('background');
  expect(app.saved.home()).toBeUndefined();
  app.turn('active');
  answer('ok', [saidAtHome(1, 'The start'), saidAtHome(2, 'The end')], true);
  await reading;
  app.turn('background');
  expect(texts(app.saved.home())).toEqual(['The start', 'The end']);
  // On the next connection it has to be given again.
  app.turn('active');
  app.socket.close();
  await app.accept([homeSession()]);
  const at = app.saved.home()!.at;
  jest.advanceTimersByTime(60_000);
  app.turn('background');
  expect(app.saved.home()!.at).toBe(at);
});

test.each([['the front desk', home], ['an agent', 'hosta:lead']])('the newest part of the chat of %s, complete and empty, removes the saved messages, and a refused one saves nothing', async (_name, streamId) => {
  await used();
  await again();
  await app.accept([homeSession(), agent()]);
  const kept = () => streamId === home ? app.saved.home() : app.saved.chat(a);
  if (streamId !== home) app.saved.hold(a, { chat });
  const held = kept()!;
  const ask = async (answer: object) => {
    const reading = app.stream.requestStreamEvents(streamId, 300, { purpose: 'focused-refetch', force: true } as never).catch(() => undefined);
    await flush();
    const { request_id, session_generation } = app.socket.frames('request_stream_events').filter(frame => frame.stream_id === streamId).at(-1)!;
    app.socket.message({ request_id, stream_id: streamId, session_generation, ...answer });
    await reading;
  };
  jest.advanceTimersByTime(60_000);
  await ask({ type: 'request_stream_events.error', error_code: 'history_unavailable', error: 'history_unavailable' });
  app.turn('background'); app.turn('active');
  expect(kept()).toEqual(held);
  await ask({ type: 'request_stream_events.ok', events: [], complete: true });
  expect(kept()).toBeUndefined();
});

test('while a reader keeps newer messages waiting the saved chat is not confirmed', async () => {
  app = await open([homeSession()], [saidAtHome(1, 'Read long ago')]);
  app.turn('background'); app.turn('active');
  const { at } = app.saved.home()!;
  app.stream.registerFocusedPentacleStream(home);
  app.stream.holdPentacleChatRows(home);
  app.socket.close();
  jest.advanceTimersByTime(1_000);
  await app.accept([homeSession()]);
  const reading = app.stream.requestStreamEvents(home, 300, { purpose: 'focused-refetch', force: true } as never).catch(() => undefined);
  await flush();
  const { request_id, session_generation } = app.socket.frames('request_stream_events').filter(frame => frame.stream_id === home).at(-1)!;
  app.socket.message({ type: 'request_stream_events.ok', request_id, stream_id: home, session_generation, complete: true, has_more: true,
    events: Array.from({ length: 300 }, (_, i) => saidAtHome(1000 + i, 'New ' + i)) });
  await reading;
  app.turn('background');
  expect(app.saved.home()).toEqual({ at, rows: [expect.objectContaining({ text: 'Read long ago' })] });
});

test('a late row that arrives before the history does not replace the saved messages', async () => {
  await used();
  await again();
  await app.accept([homeSession(), agent()]);
  app.socket.message({ type: 'chat.event', event: saidAtHome(7, 'Alone') });
  jest.advanceTimersByTime(31_000);
  app.turn('background');
  expect(texts(app.saved.home())).toEqual(['Hello from Home']);
  app.turn('active');
  await app.loaded(home, [saidAtHome(1, 'Hello from Home'), saidAtHome(7, 'Alone')]);
  app.turn('background');
  expect(texts(app.saved.home())).toEqual(['Hello from Home', 'Alone']);
});

const events: Record<string, () => unknown> = {
  'sign-out': () => { app.list.clear(); app.saved.signOut(); },
  'hello.error': () => app.socket.message({ type: 'hello.error', error_code: 'operator_auth_invalid' }),
  'close 1008': () => Reflect.apply(app.socket.onclose!, app.socket, [{ code: 1008, reason: 'operator_credential_revoked' }]),
  'auth.error': () => app.socket.message({ type: 'auth.error', error: 'revoked' }),
  'a history answer': () => app.socket.message({ type: 'request_stream_events.error', request_id: 'any', error_code: 'operator_credential_revoked' }),
};
test.each(Object.entries(events))('%s removes everything in the same step, and nothing writes it again', async (_name, happen) => {
  await used();
  expect(onDisk()).toContain('Hello from Home');
  happen();
  nothing();
  app.turn('background'); app.turn('active');
  jest.advanceTimersByTime(60_000);
  expect(onDisk()).toBe('');
  await again();
  nothing();
});

test('the refusal of a phone that was offline comes with its first connection', async () => {
  await used();
  await again();
  expect(texts(app.saved.home())).toEqual(['Hello from Home']);
  await app.accept();
  app.socket.message({ type: 'hello.error', error_code: 'operator_auth_invalid' });
  nothing();
});

test('after a refusal only what the service confirms on a new connection is saved', async () => {
  await used();
  app.socket.message({ type: 'hello.error', error_code: 'operator_auth_invalid' });
  await app.accept([homeSession(), agent()], [saidAtHome(3, 'Allowed again')]);
  app.turn('background');
  expect(onDisk()).toContain('Allowed again');
  // Nobody has opened the thread since.
  expect(onDisk()).not.toContain('An answer of the lead');
});

test('a start without a credential, or with another account or server, deletes it', async () => {
  for (const change of [() => mockKeychain.delete(TOKEN), () => mockKeychain.set(TOKEN, envelope('223e4567-e89b-12d3-a456-426614174000')),
    () => mockKeychain.set(WS_URL, 'ws://other.example/ws')]) {
    mockKeychain.clear(); mockKeychain.set(TOKEN, envelope());
    await used();
    change();
    await again();
    nothing();
  }
});

test('another person who pairs before any list was on screen finds none of the titles in memory', async () => {
  await used();
  await again();
  expect(app.list.snapshot().saved?.rows.length).toBeGreaterThan(0);
  mockKeychain.set(TOKEN, envelope('223e4567-e89b-12d3-a456-426614174000'));
  await app.hook.reloadPentacleToken();
  await flush();
  expect(app.list.snapshot().saved).toBeNull();
  nothing();
});

test.each([TOKEN, WS_URL])('while %s cannot be read the copy is hidden and stays', async key => {
  await used();
  mockKeyFailures.add(key);
  await again();
  expect(app.saved.home()).toBeUndefined();
  expect(onDisk()).not.toBe('');
  mockKeyFailures.clear();
  await again();
  expect(texts(app.saved.home())).toEqual(['Hello from Home']);
});

test('a phone that is locked at the start opens the copy when the app comes to the front', async () => {
  await used();
  mockNative.opens = false;
  phone.state = 'background';
  await again();
  expect(app.saved.home()).toBeUndefined();
  expect(onDisk()).not.toBe('');
  mockNative.opens = true;
  app.turn('active');
  expect(texts(app.saved.home())).toEqual(['Hello from Home']);
});

test('a refusal that arrives while the phone is locked is not undone by the unlock', async () => {
  await used();
  mockNative.opens = false;
  phone.state = 'background';
  await again([homeSession(), agent()]);
  app.socket.message({ type: 'hello.error', error_code: 'operator_auth_invalid' });
  mockNative.opens = true;
  app.turn('active');
  nothing();
});

test.each([['Home becomes protected', true, 0], ['the protection is the same', false, 1]])('%s', async (_name, protectedHome, left) => {
  await used();
  await again();
  await app.accept([homeSession({ capabilities: { protected_home_v1: protectedHome } }), agent()]);
  expect(texts(app.saved.chat(b)) ?? []).toHaveLength(left);
});
test('a slow greeting and a session list without Home change nothing', async () => {
  await used();
  await again();
  jest.advanceTimersByTime(20_000);
  expect(texts(app.saved.home())).toEqual(['Hello from Home']);
  await app.accept([agent()]);
  expect(texts(app.saved.home())).toEqual(['Hello from Home']);
});

describe('one thread', () => {
  const left = () => [a, b, c].filter(id => onDisk().includes(id));
  test('refused, it leaves the file at once', async () => {
    await used();
    app.saved.drop(a);
    expect(left()).toEqual([b, c]);
    expect(onDisk()).not.toContain('An answer of the lead');
    app.turn('background');
    expect(left()).toEqual([b, c]);
  });
  test('missing from the whole list it goes, missing from a filtered list it stays', async () => {
    await used();
    await app.listed([row(b)], true);
    expect(texts(app.saved.chat(a))).toEqual(['An answer of the lead']);
    await app.listed([row(b)]);
    expect(app.saved.chat(a)).toBeUndefined();
    app.turn('background');
    expect(left()).toEqual([b]);
  });
  test('closed or combined it goes, also from a filtered list', async () => {
    await used();
    await app.listed([row(a, { state: 'finished' }), row(b, { merged_into: c, canonical_thread_id: c }), row(c)], true);
    expect(left()).toEqual([c]);
  });
  test('with another agent, another generation or no agent its messages go', async () => {
    for (const next of [{ chat: { ...chat, stream_id: 'hosta:new' } }, { chat: { ...chat, generation: 'two' } }, { pages: [] }]) {
      await used();
      app.saved.hold(a, next);
      expect(onDisk()).not.toContain('An answer of the lead');
      app.end();
    }
    app = await open();
  });
  test('refused while the phone is locked, it does not come back', async () => {
    await used();
    mockNative.opens = false;
    phone.state = 'background';
    await again([homeSession(), agent()]);
    app.saved.drop(a);
    mockNative.opens = true;
    app.turn('active');
    expect(app.saved.chat(a)).toBeUndefined();
  });
});

test('seven days after the last answer it is gone, at the start and while the app runs', async () => {
  await used();
  const kept = onDisk();
  const day = 24 * 60 * 60_000;
  jest.setSystemTime(Date.now() + 7 * day);
  await again();
  nothing();
  jest.setSystemTime(Date.now() - 7 * day);
  mockDisk.set(FILE, Buffer.from(kept));
  await again();
  expect(texts(app.saved.home())).toEqual(['Hello from Home']);
  jest.advanceTimersByTime(7 * day + 1);
  expect(onDisk()).toBe('');
  // A clock set back.
  mockDisk.set(FILE, Buffer.from(kept));
  jest.setSystemTime(Date.parse('2026-12-01T00:00:00Z'));
  await again();
  nothing();
});

test('a file with one wrong part is deleted as a whole', async () => {
  await used();
  const good = JSON.parse(onDisk());
  for (const bad of ['', '[null]', onDisk().slice(0, -20), JSON.stringify({ ...good, v: 5 }), JSON.stringify({ ...good, chats: [null] }),
    JSON.stringify({ ...good, home: { at: Date.now(), rows: [{ mine: true, text: 5 }] } }),
    JSON.stringify({ ...good, home: { at: Date.now(), rows: [{ mine: true, text: 'x'.repeat(8_001) }] } }),
    JSON.stringify({ ...good, home: { at: Date.now(), rows: [{ mine: true, text: 'x', points: 5 }] } }),
    JSON.stringify({ ...good, list: { ...good.list, rows: [{ id: '../x', title: 'x' }] } })]) {
    mockDisk.set(FILE, Buffer.from(bad));
    await again();
    nothing();
    expect(mockDisk.has(FILE)).toBe(false);
  }
});

test('a file that cannot be replaced after a removal goes as a whole', async () => {
  await used();
  mockNative.protects = false;
  app.saved.drop(a);
  expect(onDisk()).toBe('');
});

test('without the protection of iOS nothing is saved', async () => {
  mockNative.protects = false;
  await used();
  expect(onDisk()).toBe('');
});

test('when the deletion fails the file is emptied, and when that fails too the next start tries again first', async () => {
  await used();
  mockNative.deletes = false;
  app.saved.signOut();
  expect(onDisk()).toBe('');

  mockNative.deletes = true;
  await again();
  await used();
  mockNative.deletes = mockNative.blanks = false;
  app.socket.message({ type: 'hello.error', error_code: 'operator_auth_invalid' });
  expect(onDisk()).not.toBe('');
  await again();
  expect(app.saved.home()).toBeUndefined();
  await app.accept([homeSession()], [saidAtHome(9, 'Not written either')]);
  app.turn('background');
  expect(onDisk()).not.toContain('Not written either');
  mockNative.deletes = true;
  phone.state = 'active';
  await again();
  nothing();
  await app.accept([homeSession()], [saidAtHome(9, 'Now it is')]);
  app.turn('background');
  expect(onDisk()).toContain('Now it is');
});

describe('what a row has to be', () => {
  test('waiting and failed rows and the rows of other threads stay out', async () => {
    await used();
    const waiting = app.stream.sendTurn(home, 'Still on its way');
    app.stream.markOptimisticFailed(app.stream.sendTurn(home, 'It failed'));
    expect(waiting).toBeTruthy();
    app.saved.hold(b, { pages: [page(entry(b, 'Mine'), entry(c, 'Of another thread'),
      entry(b, 'Without an owner', { subject_stream: 'hosta:lead' }), entry(b, 'Named by its pointer', { subject_stream: 'hosta:lead', pointer: { thread_id: b } }),
      entry(b, 'Source gone', { source_missing: true }), entry(c, 'An event of another', { subject_kind: 'thread_event', entry_kind: 'thread_event' }))] });
    app.turn('background');
    for (const text of ['Still on its way', 'It failed', 'Of another thread', 'Without an owner', 'Source gone', 'An event of another']) expect(onDisk()).not.toContain(text);
    expect(texts(app.saved.chat(b))?.sort()).toEqual(['Mine', 'Named by its pointer']);
  });
  test('a thread the service has not confirmed on this connection is not taken', async () => {
    await used();
    await again();
    app.saved.hold(c, { pages: [page(entry(c, 'Old page'))] });
    await app.accept([homeSession(), agent()]);
    app.turn('background');
    expect(onDisk()).not.toContain('Old page');
  });
  test('on a new connection only what is confirmed there gets a new time', async () => {
    await used();
    const before = app.saved.chat(a)!.at;
    app.socket.close();
    jest.advanceTimersByTime(60_000);
    await app.accept([homeSession(), agent()], [saidAtHome(1, 'Hello from Home')]);
    app.turn('background');
    expect(app.saved.chat(a)!.at).toBe(before);
    expect(app.saved.home()!.at).toBeGreaterThan(before);
  });
  test('the points of a message are saved with it, and a secret in them is not', async () => {
    const summary = (text: string) => ({ kind: 'USER', summary: { text, revision: 1 } });
    app = await open([homeSession()], [saidAtHome(1, 'Long words', summary('Short')), saidAtHome(2, 'Other words', summary(secrets[1])),
      saidAtHome(3, 'Key ' + secrets[2], summary('A key')), saidAtHome(4, 'Answer')]);
    app.turn('background');
    expect(app.saved.home()!.rows.map(({ text, points }: any) => [text, points])).toEqual([['Long words', 'Short'], ['Other words', undefined], ['Not saved on this phone.', undefined], ['Answer', undefined]]);
    expect(onDisk()).not.toContain(secrets[1]);
  });
  test('no field but the named ones is in the file', async () => {
    await used();
    const file = JSON.parse(onDisk());
    expect(Object.keys(file).sort()).toEqual(['chats', 'home', 'homeName', 'list', 'protectedHome', 'scope', 'v']);
    expect(Object.keys(file.list.rows[0]).sort()).toEqual(['at', 'id', 'title']);
    expect([...new Set([...file.chats, file.home].flatMap(part => part.rows.flatMap(Object.keys)))].sort()).toEqual(['at', 'mine', 'text']);
  });
});

// Put together here, so that no scanner takes them for real ones.
const made = 'a1B2'.repeat(9);
const secrets = ['-----BEGIN OPENSSH ' + 'PRIVATE KEY-----', 'use sk-' + 'ant-' + made, 'ghp_' + made, 'AKIA' + 'ABCDEFGHIJKLMNOP',
  'eyJ' + made + '.eyJ' + made + '.sig', 'Authorization: Bearer ' + made, 'password: hunter22', 'DB_PASSWORD=hunter22', 'the pin is 4711',
  'https://user:' + 'geheim@host.example/x', 'pentacle://enroll?code=abcdefgh1234', envelope()];
test.each(secrets)('a text with a credential is left out as a whole: %#', async secret => {
  app = await open([homeSession(), agent()], [saidAtHome(1, `${'x'.repeat(8_100)} ${secret}`)]);
  await app.listed([row(a, { title: secret, status_preview: secret })]);
  app.turn('background');
  expect(texts(app.saved.home())).toEqual(['Not saved on this phone.']);
  const [listed] = JSON.parse(onDisk()).list.rows;
  // The list reader already drops a preview that is not one short line.
  expect([listed.title, listed.preview ?? 'Not saved on this phone.']).toEqual(Array(2).fill('Not saved on this phone.'));
  expect(onDisk()).not.toContain(JSON.stringify(secret).slice(1, -1));
});
test.each(['The token is expired.', 'I will rotate the key tomorrow.', 'Der Pin ist rot, spin: fast', 'Passwords are hard'])('ordinary words stay: %s', text => {
  const { looksSecret } = require('../src/services/savedThreads') as typeof import('../src/services/savedThreads');
  expect(looksSecret(text)).toBe(false);
});

test('limits: rows of the list, messages, text, threads and bytes, the oldest first', async () => {
  app = await open([homeSession()], Array.from({ length: 60 }, (_, i) => saidAtHome(i + 1, `Home ${i + 1} ` + 'ж'.repeat(9_000))));
  await app.listed(Array.from({ length: 230 }, (_, i) => row('thr-' + String(i).padStart(32, '0'))));
  const opened = Array.from({ length: 25 }, (_, i) => 'thr-' + String(i).padStart(32, '0'));
  for (const id of opened) app.saved.hold(id, { pages: [page(...Array.from({ length: 4 }, (_, i) => entry(id, `${i} ` + 'ж'.repeat(5_000))))] });
  app.turn('background');
  await flush();
  const file = JSON.parse(onDisk());
  expect(Buffer.byteLength(onDisk())).toBeLessThanOrEqual(1024 * 1024);
  expect(file.list.rows).toHaveLength(200);
  expect(file.home.rows).toHaveLength(50);
  expect(file.home.rows.at(-1).text).toHaveLength(8_000);
  expect(file.home.rows.at(-1).text).toMatch(/^Home 60 /);
  // The one opened last is there, and none that was opened before a missing one.
  const kept = file.chats.map((held: { thread: string }) => held.thread);
  expect(kept.length).toBeGreaterThan(0);
  expect(kept).toEqual([...opened].reverse().slice(0, kept.length));
});

describe('what the independent review found', () => {
  const day = 24 * 60 * 60_000;
  test('a refused list deletes everything, and the history held before writes nothing again on this connection', async () => {
    await used();
    await app.listed([], false, 'thread_ledger_unauthorized');
    nothing();
    app.turn('background'); app.turn('active');
    jest.advanceTimersByTime(60_000);
    app.saved.hold(b, { pages: [page(entry(b, 'A record row'))] });
    app.turn('background');
    expect(onDisk()).toBe('');
    phone.state = 'active';
    await again();
    nothing();
    await app.accept([homeSession()], [saidAtHome(9, 'Allowed again')]);
    app.turn('background');
    expect(onDisk()).toContain('Allowed again');
  });

  test.each([['no agent', undefined], ['another agent', { ...chat, stream_id: 'hosta:new' }], ['another generation', { ...chat, generation: 'two' }]])(
    'when the service names %s the earlier messages go before the new ones are read, and the row stays', async (_name, now) => {
      await used();
      app.shown(a, now);
      expect(onDisk()).not.toContain('An answer of the lead');
      app.turn('background');
      await again();
      expect(app.saved.chat(a)).toBeUndefined();
      expect(onDisk()).toContain('Thread a');
    });
  test('the same agent, and a list row without one, leave them; a row that names another one does not', async () => {
    await used();
    app.shown(a, chat);
    await app.listed([row(a), row(b), row(c)]);
    expect(texts(app.saved.chat(a))).toEqual(['An answer of the lead']);
    await app.listed([row(a, { qualified_lead: { stream_id: 'hosta:new', generation: 'one' } }), row(b), row(c)]);
    expect(onDisk()).not.toContain('An answer of the lead');
    expect(texts(app.saved.chat(b))).toEqual(['A record row']);
  });

  test.each(['CVV: 123', 'cvc 123', 'the security code is 987', 'pin 4711', 'password: abc', '4111 1111 1111 1111'])('a short value with its name is left out: %s', async secret => {
    app = await open([homeSession()], [saidAtHome(1, `Card ends, ${secret}`)]);
    await app.listed([row(a, { title: secret })]);
    app.turn('background');
    expect(onDisk()).not.toContain(secret);
    expect(texts(app.saved.home())).toEqual(['Not saved on this phone.']);
  });
  test('no other text gets in through a time, an ID or an agent, and a value of a secret card never does', async () => {
    const canary = 'canary-' + 'q'.repeat(12);
    app = await open([homeSession(), agent()], [saidAtHome(1, 'Hello from Home')]);
    await app.listed([row(a, { last_visible_at: canary }), row(b)]);
    app.saved.hold(a, { chat: { stream_id: 'hosta:lead', generation: `one ${canary}` } });
    app.saved.hold(b, { pages: [page(entry(b, 'A record row', { happened_at: canary }))] });
    const pending = app.stream.secretPut({ question_id: 'q-secret', values: { token: canary } });
    const [frame] = app.socket.frames('secret.put');
    app.turn('background');
    app.socket.message({ type: 'secret.put.ok', request_id: frame.request_id, ok: true, name: 'example/token' });
    await pending;
    app.turn('active'); app.turn('background');
    expect(texts(app.saved.chat(b))).toEqual(['A record row']);
    expect([...mockDisk.values()].some(held => held.toString('utf8').includes(canary))).toBe(false);
  });

  test('a failed deletion is remembered in the key store when Documents takes no note', async () => {
    await used();
    Object.assign(mockNative, { deletes: false, blanks: false, notes: false });
    app.socket.message({ type: 'hello.error', error_code: 'operator_auth_invalid' });
    expect([mockDisk.has(OWED), onDisk() !== '']).toEqual([false, true]);
    await again();
    expect([app.saved.home(), app.list.snapshot().saved]).toEqual([undefined, null]);
    Object.assign(mockNative, { deletes: true, blanks: true, notes: true });
    await again();
    nothing();
    await used();
    await again();
    expect(texts(app.saved.home())).toEqual(['Hello from Home']);
  });
  test('a file that a cut write left behind is emptied with the other one, and goes at the next start', async () => {
    await used();
    mockDisk.set(FILE + '.new', Buffer.from('cut words'));
    mockNative.deletes = false;
    app.saved.signOut();
    expect([onDisk(), mockDisk.get(FILE + '.new')!.toString()]).toEqual(['', '']);
    mockNative.deletes = true;
    await again();
    await used();
    mockDisk.set(FILE + '.new', Buffer.from('cut words'));
    await again();
    expect([mockDisk.has(FILE + '.new'), texts(app.saved.home())]).toEqual([false, ['Hello from Home']]);
  });

  test('an answer that holds nothing any more removes the earlier messages at once', async () => {
    await used();
    app.saved.hold(b, { pages: [page(entry(b, 'A record row', { source_missing: true }))] });
    expect(onDisk()).not.toContain('A record row');
    await again();
    await app.accept([homeSession(), agent()], [said(2, 'An answer of the lead')]);
    app.saved.hold(a, { chat });
    expect(onDisk()).toContain('Hello from Home');
    await app.loaded(home, []);
    expect(onDisk()).not.toContain('Hello from Home');
    expect(texts(app.saved.chat(a))).toEqual(['An answer of the lead']);
  });

  test('after seven days the restored list leaves the screen, too, and one answered in this run stays', async () => {
    await used();
    await again();
    expect(app.list.snapshot().saved).not.toBeNull();
    jest.advanceTimersByTime(7 * day + 1);
    nothing();
    app.turn('background'); app.turn('active');
    nothing();
  });
  test('leaving gives no new time to pages that were not read again, and old ones are not taken', async () => {
    await used();
    const { at } = app.saved.chat(b)!;
    jest.advanceTimersByTime(60_000);
    app.turn('background'); app.turn('active');
    expect(app.saved.chat(b)!.at).toBe(at);
    app.saved.hold(b, { pages: [page(entry(b, 'A record row'))] });
    app.turn('background'); app.turn('active');
    expect(app.saved.chat(b)!.at).toBe(at + 60_000);
    jest.setSystemTime(Date.now() + 7 * day);
    app.turn('background'); app.turn('active');
    expect(app.saved.chat(b)).toBeUndefined();
    expect(onDisk()).not.toContain('A record row');
  });

  test.each([['a thread', () => app.saved.drop(a)], ['the history of its agent', () => app.loaded('hosta:lead', [], 'permission_denied')]])(
    'refusing %s while the phone is locked takes that one only, also when the app ends before the unlock', async (_name, refuse) => {
      await used();
      mockNative.opens = false;
      phone.state = 'background';
      await again([homeSession(), agent()]);
      await refuse();
      await again();
      mockNative.opens = true;
      app.turn('active');
      expect([app.saved.chat(a), texts(app.saved.chat(b)), texts(app.saved.home())]).toEqual([undefined, ['A record row'], ['Hello from Home']]);
      expect(onDisk()).not.toContain('An answer of the lead');
      expect(mockDisk.has(OWED)).toBe(false);
    });

  test('an address that could not be read is read again in front, and a refusal by the default server deletes nothing', async () => {
    mockKeychain.set(WS_URL, 'ws://own.example/ws');
    await used();
    mockKeyFailures.add(WS_URL);
    await again();
    await app.accept();
    app.socket.message({ type: 'hello.error', error_code: 'operator_auth_invalid' });
    expect(onDisk()).toContain('Hello from Home');
    mockKeyFailures.clear();
    const Hook = app.hook.default, React = require('react');
    const { render, act } = require('@testing-library/react-native/pure');
    const Consumer = () => { Hook(); return null; };
    const { AppState } = require('react-native');
    const listeners: ((state: string) => void)[] = [];
    const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, listener: (state: string) => void) => { listeners.push(listener); return { remove() {} }; }) as never);
    const view = render(React.createElement(Consumer));
    await act(async () => { for (const state of ['background', 'active']) listeners.forEach(listener => listener(state)); await flush(); });
    expect(app.stream.getPentacleWsUrl()).toBe('ws://own.example/ws');
    expect(texts(app.saved.home())).toEqual(['Hello from Home']);
    view.unmount(); spy.mockRestore();
  });

  test('the thread opened last is kept before one saved for the first time in the same moment', async () => {
    await used();
    const d = threadId('d');
    await app.listed([row(a), row(b), row(c), row(d)]);
    app.saved.hold(d, { pages: [page(entry(d, 'New here'))] });
    app.saved.hold(b, { pages: [page(entry(b, 'A record row'))] });
    app.turn('background');
    expect(JSON.parse(onDisk()).chats.map((held: { thread: string }) => held.thread)).toEqual([b, d, a]);
  });

  test('a refused history takes its messages, and what the app still holds of them is not saved again', async () => {
    await used();
    await app.loaded(home, [], 'permission_denied');
    expect(onDisk()).not.toContain('Hello from Home');
    expect(texts(app.saved.chat(a))).toEqual(['An answer of the lead']);
    app.turn('background'); app.turn('active');
    jest.advanceTimersByTime(60_000);
    expect(onDisk()).not.toContain('Hello from Home');
  });
});

describe('what the second independent review found', () => {
  const start = () => again([homeSession(), agent()]);
  const refusals: [string, () => unknown][] = [
    ['hello.error', () => app.socket.message({ type: 'hello.error', error_code: 'operator_auth_invalid' })],
    ['close 1008', () => Reflect.apply(app.socket.onclose!, app.socket, [{ code: 1008, reason: 'operator_credential_revoked' }])],
    ['a refused list', () => app.listed([], false, 'thread_ledger_unauthorized')],
  ];
  /** The address cannot be read, so the phone talks to the default server. */
  const unread = async (locked: boolean) => {
    mockKeyFailures.add(WS_URL);
    if (locked) { mockNative.opens = false; phone.state = 'background'; }
    await start();
  };
  const readable = async () => { mockKeyFailures.clear(); mockNative.opens = true; phone.state = 'active'; await again(); };
  const cases = refusals.flatMap(([name, refuse]) => [false, true].map(locked => [name, locked, refuse] as const));
  test.each(cases)('%s of the default server while the address cannot be read deletes its own copy (locked: %s)', async (_name, locked, refuse) => {
    await used();
    await unread(locked);
    await refuse();
    if (!locked) expect(onDisk()).toBe('');
    await readable();
    nothing();
    expect(mockDisk.has(OWED)).toBe(false);
  });
  test.each(cases)('%s of the default server while the address cannot be read leaves the copy of another one (locked: %s)', async (_name, locked, refuse) => {
    mockKeychain.set(WS_URL, 'ws://own.example/ws');
    await used();
    await unread(locked);
    await refuse();
    expect(onDisk()).toContain('Hello from Home');
    await readable();
    expect([texts(app.saved.home()), texts(app.saved.chat(a)), texts(app.saved.chat(b))]).toEqual([['Hello from Home'], ['An answer of the lead'], ['A record row']]);
    expect(mockDisk.has(OWED)).toBe(false);
  });
  const parts = ([['a thread', () => app.saved.drop(b), ['Hello from Home'], ['An answer of the lead'], undefined],
    ['the history of an agent', () => app.loaded('hosta:lead', [], 'permission_denied'), ['Hello from Home'], undefined, ['A record row']],
    ['the history of Home', () => app.loaded(home, [], 'permission_denied'), undefined, ['An answer of the lead'], ['A record row']]] as const)
    .flatMap(([name, refuse, ...left]) => [false, true].map(locked => [name, locked, refuse, left] as const));
  test.each(parts)('refusing %s while the address cannot be read takes that one only, and nothing of another server (locked: %s)', async (_name, locked, refuse, left) => {
    await used();
    await unread(locked);
    await refuse();
    await readable();
    expect([app.saved.home(), app.saved.chat(a), app.saved.chat(b)].map(texts)).toEqual(left);
    expect(mockDisk.has(OWED)).toBe(false);
    mockKeychain.set(WS_URL, 'ws://own.example/ws');
    await again();
    await used();
    await unread(locked);
    await refuse();
    await readable();
    expect([app.saved.home(), app.saved.chat(a), app.saved.chat(b)].map(texts)).toEqual([['Hello from Home'], ['An answer of the lead'], ['A record row']]);
  });

  test.each([['a thread', () => app.saved.drop(threadId('d'))], ['the history of an agent', () => app.loaded('hosta:other', [], 'permission_denied')]])(
    'refusing %s that is not in the copy while the address cannot be read deletes nothing, also when the file cannot be written', async (_name, refuse) => {
      await used();
      const before = onDisk();
      mockKeyFailures.add(WS_URL);
      await again([homeSession(), agent(), agent({ stream_id: 'hosta:other', session_name: 'other' })]);
      mockNative.protects = false;
      await refuse();
      expect([onDisk(), mockDisk.has(OWED)]).toEqual([before, false]);
      mockNative.protects = true;
      await readable();
      expect([app.saved.home(), app.saved.chat(a), app.saved.chat(b)].map(texts)).toEqual([['Hello from Home'], ['An answer of the lead'], ['A record row']]);
    });
  test.each([['a thread', () => app.saved.drop(a)], ['the history of its agent', () => app.loaded('hosta:lead', [], 'permission_denied')]])(
    'when the file cannot be written, refusing %s while the address cannot be read is noted, and the next start takes that one only', async (_name, refuse) => {
      await used();
      await unread(false);
      mockNative.protects = false;
      await refuse();
      expect([onDisk() !== '', mockDisk.has(OWED)]).toEqual([true, true]);
      mockNative.protects = true;
      await readable();
      expect([app.saved.home(), app.saved.chat(a), app.saved.chat(b)].map(texts)).toEqual([['Hello from Home'], undefined, ['A record row']]);
      expect(onDisk()).not.toContain('An answer of the lead');
      expect(mockDisk.has(OWED)).toBe(false);
    });
  test('when neither the file nor the note can be written, that refusal deletes everything', async () => {
    await used();
    await unread(false);
    Object.assign(mockNative, { protects: false, notes: false, keys: false });
    app.saved.drop(a);
    expect(onDisk()).toBe('');
    Object.assign(mockNative, { protects: true, notes: true, keys: true });
    await readable();
    nothing();
  });

  test.each([false, true])('an agent that the list replaces before the first write is not saved (filtered: %s)', async filtered => {
    app = await open([homeSession(), agent()], [saidAtHome(1, 'Hello from Home'), said(2, 'An answer of the lead')]);
    await app.listed([row(a), row(b)]);
    app.saved.hold(a, { chat });
    app.saved.hold(b, { pages: [page(entry(b, 'A record row'))] });
    await app.listed([row(a, { qualified_lead: { stream_id: 'hosta:new', generation: 'one' } }), row(b)], filtered);
    app.turn('background');
    expect(onDisk()).not.toContain('An answer of the lead');
    await again();
    expect([app.saved.chat(a), texts(app.saved.chat(b))]).toEqual([undefined, ['A record row']]);
    expect(onDisk()).toContain('Thread a');
  });
  test('an agent that the list names again before the first write is saved', async () => {
    app = await open([homeSession(), agent()], [said(2, 'An answer of the lead')]);
    await app.listed([row(a)]);
    app.saved.hold(a, { chat });
    await app.listed([row(a, { qualified_lead: chat })]);
    app.turn('background');
    expect(texts(app.saved.chat(a))).toEqual(['An answer of the lead']);
  });

  test('an agent named after the list was read stays when the same list is drawn again', async () => {
    app = await open([homeSession(), agent()], [said(2, 'An answer of the lead')]);
    await app.listed([row(a, { qualified_lead: { stream_id: 'hosta:old', generation: 'one' } }), row(c)]);
    app.saved.hold(a, { chat });
    app.list.drop(c);
    app.turn('background');
    app.turn('active');
    app.list.drop(a.replace(/a$/, 'f'));
    expect(texts(app.saved.chat(a))).toEqual(['An answer of the lead']);
  });

  test.each([false, true])('an empty history takes the restored messages of its agent, although nobody opened the thread (locked: %s)', async locked => {
    await used();
    if (locked) { mockNative.opens = false; phone.state = 'background'; }
    await start();
    await app.loaded('hosta:lead', []);
    if (locked) { mockNative.opens = true; app.turn('active'); }
    expect(onDisk()).not.toContain('An answer of the lead');
    await again();
    expect([app.saved.chat(a), texts(app.saved.chat(b)), texts(app.saved.home())]).toEqual([undefined, ['A record row'], ['Hello from Home']]);
    expect(onDisk()).toContain('Thread a');
  });
  test.each([['of another generation', () => app.loaded('hosta:lead', []), agent({ session_generation: 'two' })],
    ['of another agent', () => app.loaded('hosta:new', []), agent({ stream_id: 'hosta:new', session_name: 'new' })],
    ['that failed', () => app.loaded('hosta:lead', [], 'internal_error'), agent()],
    ['that has rows', () => app.loaded('hosta:lead', [said(3, 'A later answer')]), agent()]])('an answer %s leaves the restored messages', async (_name, answer, session) => {
    await used();
    await again([homeSession(), agent(), session].slice(session.stream_id === 'hosta:new' ? 0 : 1).filter((item, index, all) => all.findLastIndex(other => other.stream_id === item.stream_id) === index));
    await answer();
    app.turn('background');
    await again();
    expect(texts(app.saved.chat(a))).toEqual(['An answer of the lead']);
  });

  /** Home is read once more for the colours of its threads. */
  const colours = (answer: Record<string, unknown>) => {
    app.socket.message({ type: 'assistant.thread_origins.changed', stream_id: home, refresh_only: true });
    const { request_id } = app.socket.frames('request_stream_events').at(-1)!;
    expect(request_id).toMatch(/^assistant-origins-/);
    app.socket.message({ type: 'request_stream_events.error', request_id, stream_id: home, session_generation: 'home-1', ...answer });
  };
  test.each([{}, { stream_id: undefined, session_generation: undefined }])('a history refused while the colours of Home are read takes the messages of Home: %j', async names => {
    await used();
    colours({ error_code: 'permission_denied', ...names });
    expect(onDisk()).not.toContain('Hello from Home');
    app.turn('background');
    await again();
    expect([app.saved.home(), texts(app.saved.chat(a)), texts(app.saved.chat(b))]).toEqual([undefined, ['An answer of the lead'], ['A record row']]);
  });
  test.each([{ error_code: 'internal_error' }, { error_code: 'permission_denied', session_generation: 'home-0' }, { error_code: 'permission_denied', stream_id: 'hosta:lead' }])(
    'an interrupted, an outdated and a foreign answer to that read leave them: %j', async answer => {
      await used();
      colours(answer);
      app.turn('background');
      await again();
      expect(texts(app.saved.home())).toEqual(['Hello from Home']);
      expect(texts(app.saved.chat(a))).toEqual(['An answer of the lead']);
    });
  test.each(['authentication_required', 'operator_auth_invalid'])('a history or a list answered with %s is a refusal of the phone', async error_code => {
    for (const ask of [() => app.loaded('hosta:lead', [], error_code), async () => {
      const reading = app.stream.readThreadLedger({ type: 'thread_ledger.thread.list' }, 'read-list').catch(() => undefined);
      app.socket.message({ type: 'thread_ledger.thread.list.error', request_id: 'read-list', error_code });
      await reading;
    }]) {
      phone.state = 'active';
      await used();
      await ask();
      nothing();
      app.turn('background');
      await again();
      nothing();
    }
  });
});
