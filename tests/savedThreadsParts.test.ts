// What the saved copy keeps besides plain messages: rows of other kinds, the lines and cards at a message, and the block
// below the newest one. Real stream, token hook, caches and rules, as in savedThreads.test.ts.
import { agent, entry, envelope, FILE, home, homeSession, mockKeychain, mockKeyFailures, mockNative, onDisk, open, page, phone, row, said, saidAtHome, threadId, TOKEN } from './helpers/savedThreadsPhone';
import { mockDisk } from './helpers/outboxTransport';
import type { PentacleTranscriptItem } from 'pentacle-chat-core';
import type { SavedItem, SavedQuestionCard } from '../src/services/savedParts';
import type { SavedMessage } from '../src/services/savedThreads';

const a = threadId('a'), b = threadId('b'), c = threadId('c');
const chat = { stream_id: 'hosta:lead', generation: 'one' };
type App = Awaited<ReturnType<typeof open>>;
let app: App;
const original = global.WebSocket;
const again = async (...args: Parameters<typeof open>) => { app.end(); return app = await open(...args); };
const leave = () => { app.turn('background'); app.turn('active'); };
const sha = (letter: string) => letter.repeat(64);

beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-28T14:05:00Z') });
  mockDisk.clear(); mockKeychain.clear(); mockKeyFailures.clear();
  Object.assign(mockNative, { protects: true, opens: true, deletes: true, blanks: true, notes: true, keys: true });
  mockKeychain.set(TOKEN, envelope());
  phone.state = 'active';
});
afterEach(() => { app?.end(); jest.useRealTimers(); global.WebSocket = original; });

const prefer = (showToolActions: boolean) =>
  (require('../src/services/userPreferences') as typeof import('../src/services/userPreferences')).setUserPreference('showToolActions', showToolActions);
const words = (message: SavedMessage) => message.row ? message.row.text : message.text;
const texts = (of?: { rows: readonly SavedMessage[] }) => of?.rows.map(words);
const rowsOf = (of?: { rows: readonly SavedMessage[] }) => (of?.rows ?? []).flatMap(message => message.row ?? []) as SavedItem[];
const made = 'a1B2'.repeat(9);
const secret = 'ghp_' + made;

const card = (over: Partial<SavedQuestionCard> = {}): SavedQuestionCard => ({ count: 2, from: 'hosta:lead', source: 'Host A · lead', title: 'Which colour?',
  words: 'Pick the colour of the door.', options: [{ label: 'Red', description: 'As before' }, { label: 'Blue' }], field: true, later: true, skip: true,
  lane: 'anchor', kind: { kind: 'decision', subkind: 'choice' }, ...over });
const update = { update_id: 'update-1', lane_id: 'lane-1', kind: 'milestone', summary: 'The door stands', source: { type: 'spec', id: 'spec-canary' },
  state: 'in_progress', prior_state: null, owner_kind: null, title: 'House', ts: '2026-12-28T14:00:00Z' };
const photo = { key: sha('a'), mime: 'image/png', width: 640, height: 480, upload_id: 'upload-canary', uri: 'file:///canary.png', token: 'canary' };
/** One row of every kind that the service sends, in the chat of an agent. */
const everyKind = () => [
  said(1, 'An answer'),
  said(2, '[from hosta:helper]\nThe helper is done', { kind: 'USER' }),
  said(3, 'npm test', { kind: 'TOOL_CALL', raw: { source: 'structured', tool_name: 'Bash' } }),
  said(4, 'Tests: 5 passed\nTime: 2 s', { kind: 'TOOL_RESULT', raw: { source: 'structured' } }),
  said(5, '', { kind: 'USER', attachments: [photo] }),
];

/** An agent's chat, a record and Home, each with lines, filings, a notice and a card. */
async function full() {
  app = await open([homeSession(), agent()], [saidAtHome(1, 'Hello from Home'), said(2, 'An answer of the lead')]);
  await app.listed([row(a), row(b), row(c)]);
  app.saved.hold(a, { chat });
  app.saved.hold(b, { pages: [page(entry(b, 'A record row'))] });
  const parts = (id: string, name: string) => ({ lines: new Map([[id, [{ key: '7', kind: 'objective', label: 'Objective', title: 'Line of ' + name }]]]),
    filings: new Map([[id, { below: [{ items: [{ label: 'Goal', name: 'Filing of ' + name, opens: true as const }] }] }]]), notices: new Map([[id, 'Overdue']]),
    below: { question: card({ words: 'Question in ' + name }), recap: 'Recap of ' + name } });
  app.saved.holdLanes(new Map([[a, 'Lane of the list']]));
  app.saved.holdParts('home', parts('1', 'Home'));
  app.saved.holdParts(a, parts('2', 'the lead'), chat);
  app.saved.holdParts(b, parts(JSON.stringify(['operator_message', 'A record row', 'thread:' + b]), 'the record'));
  leave();
}
const PARTS = ['Home', 'the lead', 'the record'].flatMap(name => ['Line of ', 'Filing of ', 'Question in ', 'Recap of '].map(part => part + name)).concat('Lane of the list');

describe('rows of every kind', () => {
  test('a helper message, a tool row and a message that is only a photo are saved with the fields that are drawn, and no others', async () => {
    app = await open([homeSession(), agent()], everyKind());
    await prefer(true);
    await app.listed([row(a)]);
    app.saved.hold(a, { chat });
    leave();
    await again();
    const rows = app.saved.chat(a)!.rows;
    expect(rows[0]).toMatchObject({ mine: false, text: 'An answer' });
    expect(rows[0].row).toBeUndefined();
    const kept = rowsOf(app.saved.chat(a));
    expect(kept.find(item => item.text.includes('The helper is done'))).toMatchObject({ displayRule: 'bubble:agent', tone: 'agent' });
    expect(kept.some(item => item.text.includes('Tests: 5 passed'))).toBe(true);
    const picture = rows.at(-1)!;
    expect(picture).toMatchObject({ mine: true, text: '' });
    expect(picture.row!.attachments).toEqual([{ key: sha('a'), mime: 'image/png', width: 640, height: 480 }]);
    const { SAVED_ITEM_FIELDS } = require('../src/services/savedParts') as typeof import('../src/services/savedParts');
    for (const item of kept) expect(Object.keys(JSON.parse(JSON.stringify(item))).filter(key => !(SAVED_ITEM_FIELDS as readonly string[]).includes(key))).toEqual([]);
    expect(onDisk()).not.toContain('canary');
  });

  test('tool rows follow the setting of the chat', async () => {
    app = await open([homeSession(), agent()], everyKind());
    await prefer(false);
    await app.listed([row(a)]);
    app.saved.hold(a, { chat });
    leave();
    expect(onDisk()).toContain('The helper is done');
    expect(onDisk()).not.toContain('Tests: 5 passed');
  });

  test('turn times follow the setting of the chat, also beside tool rows', async () => {
    app = await open();
    const { savedRow } = require('../src/services/savedThreads') as typeof import('../src/services/savedThreads');
    for (const displayRule of ['terminal:divider', 'activity:turn-summary']) {
      const item = { id: '9', timestampLabel: '', label: '', tone: 'system', provider: '', source: '', text: 'Worked', kind: 'SYSTEM', isUser: false, eventCase: 'unknown', displayRule } as PentacleTranscriptItem;
      expect([!!savedRow(item), !!savedRow(item, false)]).toEqual([true, false]);
    }
  });

  test('a lane card keeps its words, and not where it came from', async () => {
    app = await open([homeSession()], [saidAtHome(1, 'The door stands', { publish_kind: 'lane_update', raw: { assistant_composite: true, lane_update: update } })]);
    leave();
    await again();
    expect(rowsOf(app.saved.home())[0].laneUpdate).toMatchObject({ kind: 'milestone', title: 'House', summary: 'The door stands', ts: '2026-12-28T14:00:00.000Z' });
    expect(onDisk()).not.toContain('spec-canary');
  });

  // The service names an update after its lane and its source, which can have 200 characters.
  test('a lane card with an ID as the service writes it does not cost the copy at the next start', async () => {
    const id = 'lane-update:wl-0123456789abcdef:' + 'spec_house__build_the_whole_front_door_2026_12/milestone#2';
    app = await open([homeSession(), agent()], [saidAtHome(1, 'The door stands', { publish_kind: 'lane_update', raw: { assistant_composite: true, lane_update: { ...update, update_id: id } } }), said(2, 'An answer')]);
    await app.listed([row(a)]);
    app.saved.hold(a, { chat });
    leave();
    expect(app.saved.home()!.rows).toHaveLength(1);
    await again();
    expect(rowsOf(app.saved.home())[0]?.laneUpdate).toMatchObject({ title: 'House', summary: 'The door stands' });
    expect(app.saved.chat(a)?.rows).toHaveLength(1);
    expect(onDisk()).not.toContain('lane-update:');
  });

  test('dividers, turn summaries and the compacted note are saved as the chat names them', () => {
    const { savedRow } = require('../src/services/savedThreads') as typeof import('../src/services/savedThreads');
    const item = (displayRule: string, text: string) => ({ id: '9', timestampLabel: '', label: '', tone: 'system', provider: 'codex', source: '', text,
      kind: 'SYSTEM', isUser: false, eventCase: 'unknown', displayRule, daemonSeq: 9, eventKey: 'key-canary' }) as PentacleTranscriptItem;
    for (const [rule, text] of [['terminal:divider', ''], ['activity:turn-summary', 'Worked for 2m'], ['system:compacted', 'Context compacted'], ['activity:code-block', 'a = 1'],
      ['activity:tool-batch', 'Ran 3 commands'], ['activity:thinking', 'Thinking']]) {
      const saved = savedRow(item(rule, text))!;
      expect(saved.row).toMatchObject({ displayRule: rule, text });
      expect(JSON.stringify(saved)).not.toContain('canary');
    }
    // A tool row can have the rule of a message.
    expect(savedRow({ ...item('bubble:assistant', 'ok'), tone: 'tool', kind: 'TOOL_RESULT' })!.row!.text).toBe('ok');
    for (const rule of ['hidden:noise', 'hidden:status', 'draft:composer']) expect(savedRow(item(rule, 'x'))).toBeUndefined();
    expect(savedRow(item('activity:system', ' '))).toBeUndefined();
    for (const waiting of [{ pending: true }, { sendState: 'failed' }, { queuedWhileWorking: true }, { id: 'fallback:1' }, { optimisticId: 'o', daemonSeq: undefined }])
      expect(savedRow({ ...item('bubble:agent', 'x'), ...waiting } as PentacleTranscriptItem)).toBeUndefined();
  });

  test('a credential in any word of a row takes all words of that row that could show a part of it', () => {
    const { savedRow } = require('../src/services/savedThreads') as typeof import('../src/services/savedThreads');
    const item = { id: '9', timestampLabel: '', label: secret, tone: 'tool', provider: 'codex', source: secret, text: 'see ' + secret, kind: 'TOOL_RESULT', isUser: false, eventCase: 'unknown',
      displayRule: 'activity:tool-output', daemonSeq: 9, disclosure: { mode: 'collapsed-preview', previewText: 'see ghp_a1B2', previewTail: '+ghp_a1', expandable: true, expandedText: 'see ' + secret },
      laneUpdate: undefined, dashboardLink: { dashboard: 'board-one', title: secret, subtitle: secret }, attachments: [{ key: sha('a'), mime: 'application/pdf', filename: secret, size: 5 }] } as unknown as PentacleTranscriptItem;
    const saved = savedRow(item)!;
    expect(JSON.stringify(saved)).not.toContain('ghp_');
    expect(saved.row!.text).toBe('Not saved on this phone.');
    expect(JSON.stringify(savedRow({ ...item, laneUpdate: { ...update, title: secret, summary: secret } } as unknown as PentacleTranscriptItem))).not.toContain('ghp_');
  });

  test('the words behind a collapsed row are not in the file', () => {
    const { savedRow } = require('../src/services/savedThreads') as typeof import('../src/services/savedThreads');
    const saved = savedRow({ id: '9', timestampLabel: '', label: '', tone: 'tool', provider: '', source: '', text: 'first\n' + 'x'.repeat(5_000) + 'end', kind: 'TOOL_RESULT', isUser: false,
      eventCase: 'unknown', displayRule: 'activity:tool-output', daemonSeq: 9, disclosure: { mode: 'collapsed-preview', previewText: 'first', previewTail: '+1 line', expandable: true, expandedText: 'x'.repeat(5_000) } } as PentacleTranscriptItem)!;
    expect(saved.row!.disclosure).toEqual({ mode: 'collapsed-preview', previewText: 'first', previewTail: '+1 line', expandable: true, expandedText: '' });
    expect(saved.row!.text.length).toBeLessThanOrEqual(500);
  });

  test('a film keeps what its bubble needs, and a link preview its words', () => {
    const { savedRow } = require('../src/services/savedThreads') as typeof import('../src/services/savedThreads');
    const film = { key: sha('b'), mime: 'video/mp4', size: 10, filename: 'door.mp4', upload_id: 'vid-' + 'c'.repeat(32), duration_ms: 1000, width: 10, height: 20,
      still: { key: sha('d'), mime: 'image/jpeg', bytes: 5, width: 10, height: 20 } };
    const saved = savedRow({ id: '9', timestampLabel: '', label: '', tone: 'assistant', provider: '', source: '', text: 'See this', kind: 'ASSIST_TEXT', isUser: false, eventCase: 'assistant-message',
      displayRule: 'bubble:assistant', daemonSeq: 9, attachments: [film], dashboardLink: { dashboard: 'design', target: { project_id: 'p', design_id: 'd' }, title: 'Door' } } as PentacleTranscriptItem)!;
    expect(saved.row!.attachments).toEqual([film]);
    expect(saved.row!.dashboardLink).toEqual({ dashboard: 'design', target: { project_id: 'p', design_id: 'd' }, title: 'Door' });
  });

  test('a record keeps its activity rows as the chat words them, and a missing source gives no words', async () => {
    app = await open([homeSession()]);
    await app.listed([row(b)]);
    const event = (id: string, detail: string, over = {}) => entry(b, id, { subject_kind: 'thread_event', entry_kind: 'thread_event', detail, pointer: { thread_id: b }, ...over });
    // The service gives the newest first.
    app.saved.hold(b, { pages: [page(event('e5', 'renamed', { source_missing: true, text: 'old-canary', opening_words: 'old-canary' }), event('e4', 'renamed', { text: 'Door' }),
      event('e3', 'lead_cleared'), event('e2', 'lead_set'), event('e1', 'lead_set', { text: 'first-canary' }), event('e0', 'opened', { text: 'opened-canary' }), event('d9', 'noted', { text: 'Filed under House' }), event('d8', 'noted', { text: '--' }), entry(b, 'A record row'))] });
    leave();
    await again();
    expect(texts(app.saved.chat(b))).toEqual(['A record row', 'Filed under House', 'Thread lead changed', 'Thread lead removed', 'Renamed to Door', 'Thread renamed']);
    expect(rowsOf(app.saved.chat(b))[0]).toMatchObject({ displayRule: 'activity:system', tone: 'system', source: 'thread-timeline', isUser: false });
    expect(onDisk()).not.toContain('canary');
  });

  test('a part finds the message of a record by its request, unless two entries have the same one', async () => {
    app = await open([homeSession()]);
    await app.listed([row(b)]);
    app.saved.hold(b, { pages: [page(entry(b, 'Third', { request_id: 'twice' }), entry(b, 'Second', { request_id: 'twice' }), entry(b, 'First', { request_id: 'once' }))] });
    const line = (label: string) => [{ key: '1', kind: 'objective', label }];
    app.saved.holdParts(b, { lines: new Map([['thread-input-once', line('By request')], ['thread-input-twice', line('By neither')],
      [JSON.stringify(['operator_message', 'Second', 'thread:' + b]), line('By entry')]]) });
    leave();
    expect(app.saved.chat(b)!.rows.map(({ text, lines }) => [text, lines?.[0].label])).toEqual([['First', 'By request'], ['Second', 'By entry'], ['Third', undefined]]);
  });

  test('a photo in a record is saved with its message', async () => {
    app = await open([homeSession()]);
    await app.listed([row(b)]);
    app.saved.hold(b, { pages: [page(entry(b, 'r1', { text: '', opening_words: '', attachments: [photo] }))] });
    leave();
    await again();
    expect(app.saved.chat(b)!.rows[0].row!.attachments).toEqual([{ key: sha('a'), mime: 'image/png', width: 640, height: 480 }]);
  });
});

describe('what the screen hands over', () => {
  test('lines, filings, a notice and the card are there after a restart, in every kind of chat', async () => {
    await full();
    await again();
    for (const part of PARTS) expect(onDisk()).toContain(part);
    expect(app.saved.home()!.rows[0]).toMatchObject({ id: '1', text: 'Hello from Home', lines: [{ key: '7', kind: 'objective', label: 'Objective', title: 'Line of Home' }],
      filings: { below: [{ items: [{ label: 'Goal', name: 'Filing of Home', opens: true }] }] }, notice: 'Overdue' });
    expect(app.saved.chat(a)!.rows[0].lines![0].title).toBe('Line of the lead');
    expect(app.saved.chat(b)!.rows[0].lines![0].title).toBe('Line of the record');
    expect(app.saved.home()!.below).toEqual({ question: card({ words: 'Question in Home' }), recap: 'Recap of Home' });
    // A picture only.
    expect(app.stream.getPentacleStreamState().events).toEqual([]);
    expect(app.stream.getPentacleStreamState().notifications ?? []).toEqual([]);
  });

  test('nothing is sent when parts are handed over or read back', async () => {
    await full();
    const sent = app.socket.sent.length;
    app.saved.holdParts('home', { below: { question: card() } });
    leave();
    app.saved.home(); app.saved.chat(a);
    expect(app.socket.sent.length).toBe(sent);
  });

  test('a change of a card or a line alone is saved within half a minute', async () => {
    app = await open([homeSession()], [saidAtHome(1, 'Hello from Home')]);
    jest.advanceTimersByTime(31_000);
    app.saved.holdParts('home', { below: { question: card({ title: 'First card' }) } });
    jest.advanceTimersByTime(31_000);
    expect(onDisk()).toContain('First card');
    app.saved.holdParts('home', { lines: new Map([['1', [{ key: 'check-1', kind: 'check', label: 'A later line', met: true }]]]), below: {} });
    jest.advanceTimersByTime(31_000);
    expect(onDisk()).toContain('A later line');
    expect(onDisk()).not.toContain('First card');
  });

  test('what is not known yet stays as it was saved, and an empty answer removes it', async () => {
    await full();
    await again();
    await app.accept([homeSession(), agent()], [saidAtHome(1, 'Hello from Home'), saidAtHome(3, 'Newer')]);
    app.saved.holdParts('home', { notices: new Map() });
    leave();
    expect(texts(app.saved.home())).toEqual(['Hello from Home', 'Newer']);
    expect(app.saved.home()!.rows[0]).toMatchObject({ lines: [{ title: 'Line of Home' }], filings: { below: [{ items: [{ name: 'Filing of Home' }] }] } });
    expect(app.saved.home()!.rows[0].notice).toBeUndefined();
    expect(app.saved.home()!.below!.recap).toBe('Recap of Home');
    app.saved.holdParts('home', { lines: new Map(), filings: new Map(), notices: new Map(), below: {} });
    leave();
    for (const part of PARTS.filter(part => part.endsWith('Home'))) expect(onDisk()).not.toContain(part);
  });

  test('a chat with a card and no row is saved, and goes when the card goes', async () => {
    app = await open([homeSession(), agent()]);
    await app.listed([row(a)]);
    await app.loaded(home, []);
    await app.loaded('hosta:lead', []);
    app.saved.hold(a, { chat });
    app.saved.holdParts('home', { below: { question: card() } });
    app.saved.holdParts(a, { below: { question: card() } }, chat);
    leave();
    // News for another chat does not take it again.
    app.socket.message({ type: 'chat.event', event: said(8, 'Elsewhere', { stream_id: 'hosta:other', session_id: 'hosta:other' }) });
    await again();
    expect([app.saved.home()!.rows, app.saved.home()!.below!.question!.title, app.saved.chat(a)!.below!.question!.title]).toEqual([[], 'Which colour?', 'Which colour?']);
    await app.accept([homeSession(), agent()]);
    await app.loaded(home, []);
    app.saved.holdParts('home', { below: {} });
    leave();
    expect(app.saved.home()).toBeUndefined();
  });

  test('parts of another agent or generation are not taken, in either order of the two calls', async () => {
    app = await open([homeSession(), agent()], [said(2, 'An answer of the lead')]);
    await app.listed([row(a)]);
    const mine = { lines: new Map([['2', [{ key: '1', kind: 'objective', label: 'Right line' }]]]) };
    app.saved.holdParts(a, { lines: new Map([['2', [{ key: '1', kind: 'objective', label: 'Wrong line' }]]]) }, { ...chat, generation: 'zero' });
    app.saved.hold(a, { chat });
    leave();
    expect(onDisk()).not.toContain('Wrong line');
    app.saved.holdParts(a, mine, chat);
    app.saved.hold(a, { chat });
    leave();
    expect(onDisk()).toContain('Right line');
  });

  test('an answered question is kept as the chat shows it, in its place, once it is answered and not private', async () => {
    app = await open([homeSession(), agent()], [said(1, 'Before'), said(9_000, 'After')]);
    await app.listed([row(a)]);
    app.saved.hold(a, { chat });
    const note = (id: string, over = {}) => ({ notification_id: id, state: 'answered', question: { question_id: 'q-' + id, options: [] }, ...over });
    for (const notification of [note('n1'), note('n2', { question: { question_id: 'q-n2', card: { subkind: 'secret' } } }), note('n3', { state: 'pending' }),
      note('n4', { client_resolution_pending: true })]) app.socket.message({ type: 'notification', notification });
    expect(app.stream.getPentacleStreamState().notifications).toHaveLength(4);
    const answer = (id: string, over = {}) => ({ id: 'session-question-answer-durable:' + id, notificationId: id, timestamp: new Date(Date.now() + 5_000).toISOString(), timestampLabel: '', label: 'Question',
      tone: 'system', provider: '', source: 'question-answer', text: 'Answer ' + id, kind: 'USER', isUser: false, eventCase: 'agent-question-answer', displayRule: 'activity:question', ...over }) as PentacleTranscriptItem;
    app.saved.holdParts(a, { added: [answer('n1'), answer('n2'), answer('n3'), answer('n4'), answer('unknown'), answer('n1', { id: 'x', pending: true, text: 'Answer waiting' }),
      answer('', { id: 'voice:1', source: 'voice', eventCase: 'user-message', notificationId: undefined, text: 'A local take' })] }, chat);
    leave();
    expect(texts(app.saved.chat(a))).toEqual(['Before', 'Answer n1', 'After']);
    // Until the chat hands them over again they stay.
    app.socket.message({ type: 'chat.event', event: said(9_001, 'Later') });
    await again();
    expect(texts(app.saved.chat(a))).toEqual(['Before', 'Answer n1', 'After']);
    await app.accept([homeSession(), agent()], [said(1, 'Before'), said(9_000, 'After'), said(9_001, 'Later')]);
    app.saved.hold(a, { chat });
    leave();
    expect(texts(app.saved.chat(a))).toEqual(['Before', 'Answer n1', 'After', 'Later']);
  });

  test('an answered question keeps its closed card, and none with a credential or of a private question', async () => {
    app = await open([homeSession()], [saidAtHome(1, 'Hello from Home')]);
    const ask = (id: string, over = {}) => ({ question_id: 'q-' + id, header: 'Which colour? ' + id, prompt: 'Pick one.', options: [{ index: 1, label: 'Red' }, { index: 2, label: 'Blue' }], typed_card: { kind: 'decision', subkind: 'choice', blocks: 'block-canary' }, ...over });
    const done = (id: string, answer = {}, over = {}) => ({ id: 'session-question-answer-durable:' + id, notificationId: id, timestamp: '2026-12-28T14:10:00Z', timestampLabel: '', label: 'Host A · lead', tone: 'system', provider: '',
      source: 'question-answer', text: 'Answered ' + id, kind: 'USER', isUser: false, eventCase: 'agent-question-answer', displayRule: 'activity:question',
      completed: { streamId: 'hosta:lead', question: ask(id, over), answer: { selectedIndices: [2], text: '', note: 'note-canary', ...answer } } }) as unknown as PentacleTranscriptItem;
    for (const [id, card] of [['n1', null], ['n2', null], ['n3', { input: { type: 'code' } }]] as const)
      app.socket.message({ type: 'notification', notification: { notification_id: id, state: 'answered', question: { question_id: 'q-' + id, options: [], card } } });
    app.saved.holdParts('home', { added: [done('n1'), done('n2', { text: 'it is ' + secret }), done('n3', { text: 'code-canary' })] });
    leave();
    await again();
    expect(app.saved.home()!.rows.flatMap(message => message.answered ?? [])).toEqual([{ from: 'hosta:lead', source: 'Hosta', header: 'Which colour? n1', kind: { kind: 'decision', subkind: 'choice' }, selected: ['Blue'] }]);
    for (const left of ['n2', 'n3', 'ghp_', 'canary']) expect(onDisk()).not.toContain(left);
  });

  test('the list keeps the lane name it showed for each thread, and none that it did not know or that holds a credential', async () => {
    app = await open([homeSession()], [saidAtHome(1, 'Hello from Home')]);
    await app.listed([row(a), row(b), row(c)]);
    app.saved.holdLanes(new Map<string, string | null>([[a, 'House'], [b, null]]));
    leave();
    await again([homeSession()], [saidAtHome(1, 'Hello from Home')]);
    expect([...app.saved.lanes()]).toEqual([[a, 'House'], [b, null]]);
    // The next answer of the list keeps them until the screen names them anew. A name that it no longer knows goes.
    await app.listed([row(a), row(b), row(c)]);
    expect([...app.saved.lanes()]).toEqual([[a, 'House'], [b, null]]);
    app.saved.holdLanes(new Map<string, string | null>([[b, secret]]));
    leave();
    expect([...app.saved.lanes()]).toEqual([]);
    for (const left of ['ghp_', 'House']) expect(onDisk()).not.toContain(left);
  });

  test('the echo of an answer alone is not saved', async () => {
    app = await open([homeSession()], [saidAtHome(1, 'Hello from Home'),
      saidAtHome(2, JSON.stringify({ type: 'notification.answer', notification_id: 'n1', answer: { action_kind: 'answered', text: 'echo-canary' } }), { kind: 'USER' })]);
    leave();
    expect(onDisk()).toContain('Hello from Home');
    expect(onDisk()).not.toContain('echo-canary');
  });

  test('a credential in a line, a filing, a notice, a card or the recap is not saved', async () => {
    app = await open([homeSession()], [saidAtHome(1, 'Hello from Home')]);
    const key = (words: string) => new Map([['1', words]] as const);
    app.saved.holdParts('home', { lines: new Map([['1', [{ kind: 'objective', label: secret, title: secret, aside: secret, key: secret }]]]), filings: new Map([['1', { above: [{ items: [{ label: secret, name: secret }] }] }]]),
      notices: key(secret), below: { recap: secret, question: card({ source: secret, title: secret, words: secret, options: [{ label: secret, description: secret }], lane: secret, kind: { kind: secret, subkind: secret } }) } });
    leave();
    expect(app.saved.home()!.below!.question!.title).toBe('Not saved on this phone.');
    expect(onDisk()).not.toContain('ghp_');
  });

  test('a typed card keeps its body field by field, in the file and read back, and nothing unknown', async () => {
    app = await open([homeSession()], [saidAtHome(1, 'Hello from Home')]);
    const typed = { prompt: 'Buy the second hook?', header: 'Second hook', multi: true as const, deadline: 'Today', recommended: 0,
      blocks: [{ type: 'amount' as const, value: '3 coins', caption: 'once' }, { type: 'facts' as const, rows: [{ label: 'Seller', value: 'The corner shop' }] },
        { type: 'text' as const, text: 'It holds the lamp.', label: 'Why' }, { type: 'flag' as const, text: 'New seller' }, { type: 'meter' as const, value: 80, cap: 90, proposed: 85, caption: 'of the places' },
        { type: 'steps' as const, items: ['Take the lamp'] }, { type: 'list' as const, style: 'check' as const, label: 'Before', items: ['It is full'] }, { type: 'link' as const, label: 'Preview the hook' },
        { type: 'preview' as const, title: 'Bell', body: 'The bell of the door.', meta: 'Noon', label: 'Sound' }],
      after: [{ type: 'text' as const, text: 'The old hook stays.' }], input: { type: 'number' as const, units: ['cm', 'in'], placeholder: 'Width' },
      options: [{ label: 'Approve', description: 'Once', group: 'Buy', chip: 'Once' }, { label: 'Another number', entry: { unit: '', min: 10, max: 20, step: 1, initial: 12 } }] };
    const unknown = { ...typed, answer: 'answer-canary', blocks: [...typed.blocks.map(block => block.type === 'link' ? { ...block, url: 'https://canary.example' } : block)],
      options: typed.options.map(option => ({ ...option, value: 'value-canary', image: { blob: { sha: 'sha-canary' } } })), input: { ...typed.input, secret: 'input-canary' } };
    app.saved.holdParts('home', { below: { question: { ...card({ words: undefined, options: undefined, field: undefined, typed: unknown as never }) } } });
    leave();
    expect(onDisk()).not.toContain('canary');
    expect(app.saved.home()!.below!.question!.typed).toEqual(typed);
  });

  test.each([
    ['a block of a kind the copy does not know', { blocks: [{ type: 'image', blob: { sha: 'one' }, alt: 'A picture' }] }],
    ['a field for a code', { input: { type: 'code' } }],
    ['a choice without a label', { options: [{ description: 'Only this' }] }],
  ])('a typed card with %s is not saved', async (_name, wrong) => {
    app = await open([homeSession()], [saidAtHome(1, 'Hello from Home')]);
    app.saved.holdParts('home', { below: { question: card({ title: 'card-canary', typed: { prompt: 'Buy the second hook?', options: [{ label: 'Approve' }], ...wrong } as never }) } });
    leave();
    expect(app.saved.home()?.below?.question).toBeUndefined();
    expect(onDisk()).not.toContain('card-canary');
  });

  test('a card that keeps its title only has no words and no choices in the file, and nothing unknown', async () => {
    app = await open([homeSession()], [saidAtHome(1, 'Hello from Home')]);
    app.saved.holdParts('home', { below: { question: { ...card({ titleOnly: true, words: 'body-canary', options: [{ label: 'option-canary' }], typed: { prompt: 'typed-canary', options: [{ label: 'typed-option-canary' }] } }), action: 'action-canary', draft: 'draft-canary' } as never } });
    leave();
    expect(app.saved.home()!.below!.question).toMatchObject({ title: 'Which colour?', titleOnly: true, count: 2 });
    expect(onDisk()).not.toContain('canary');
  });
});

describe('every new part is deleted', () => {
  const gone = () => { for (const part of PARTS) expect(onDisk()).not.toContain(part); };
  const all: [string, () => unknown][] = [
    ['sign-out', () => { app.list.clear(); app.saved.signOut(); }],
    ['a refusal of the phone', () => app.socket.message({ type: 'hello.error', error_code: 'operator_auth_invalid' })],
    ['a refused list', () => app.listed([], false, 'thread_ledger_unauthorized')],
  ];
  test.each(all)('by %s, and nothing writes it again', async (_name, happen) => {
    await full();
    for (const part of PARTS) expect(onDisk()).toContain(part);
    await happen();
    expect(onDisk()).toBe('');
    expect([app.saved.home(), app.saved.chat(a), app.saved.chat(b)]).toEqual([undefined, undefined, undefined]);
    app.saved.holdParts('home', { below: { question: card({ words: 'Question in Home' }) } });
    leave();
    jest.advanceTimersByTime(60_000);
    expect(onDisk()).toBe('');
    await again();
    expect(app.saved.home()).toBeUndefined();
  });
  test('by another account', async () => {
    await full();
    mockKeychain.set(TOKEN, envelope('223e4567-e89b-12d3-a456-426614174000'));
    await again();
    expect(onDisk()).toBe('');
    expect(app.saved.home()).toBeUndefined();
  });
  test('by another account in the same run', async () => {
    await full();
    mockKeychain.set(TOKEN, envelope('223e4567-e89b-12d3-a456-426614174000'));
    await app.hook.reloadPentacleToken();
    gone();
    expect(app.saved.home()).toBeUndefined();
  });
  test('a refused thread takes its own parts, and the question of its agent from every copy', async () => {
    await full();
    app.saved.drop(a);
    for (const part of PARTS.filter(part => part.endsWith('the lead'))) expect(onDisk()).not.toContain(part);
    expect(onDisk()).not.toContain('Question in ');
    expect(onDisk()).toContain('Line of Home');
    // What the screens had handed over before does not bring it back.
    leave();
    expect(onDisk()).not.toContain('Question in ');
    expect(onDisk()).toContain('Recap of Home');
  });
  test('a thread that is refused before it was ever saved takes the question of its agent, too', async () => {
    app = await open([homeSession(), agent()], [saidAtHome(1, 'Hello from Home')]);
    await app.listed([row(b)]);
    app.saved.hold(a, { chat });
    app.saved.holdParts('home', { below: { question: card() } });
    leave();
    expect(onDisk()).toContain('Which colour?');
    app.saved.drop(a);
    expect(onDisk()).not.toContain('Which colour?');
    leave();
    expect(onDisk()).not.toContain('Which colour?');
  });

  const refused = () => {
    for (const part of ['Question in Home', 'Question in the lead', 'Question in the record', 'Line of the lead', 'Filing of the lead', 'Recap of the lead']) expect(onDisk()).not.toContain(part);
    for (const part of ['Line of Home', 'Recap of Home', 'Line of the record']) expect(onDisk()).toContain(part);
  };
  test('the refused history of an agent takes its question from every copy, and it is not taken again', async () => {
    await full();
    await app.loaded('hosta:lead', [], 'permission_denied');
    refused();
    leave();
    app.saved.holdParts('home', { below: { question: card({ words: 'Question in Home' }), recap: 'Recap of Home' } });
    leave();
    jest.advanceTimersByTime(60_000);
    refused();
  });
  test('refused while the phone is locked, the question goes before the file is shown', async () => {
    await full();
    mockNative.opens = false;
    phone.state = 'background';
    await again([homeSession(), agent()]);
    await app.loaded('hosta:lead', [], 'permission_denied');
    await again();
    mockNative.opens = true;
    app.turn('active');
    refused();
    expect(app.saved.home()!.below).toEqual({ recap: 'Recap of Home' });
  });
  test('refused while the address cannot be read, the question goes from the file', async () => {
    await full();
    mockKeyFailures.add('pentacle-stream-ws-url');
    await again([homeSession(), agent()]);
    await app.loaded('hosta:lead', [], 'permission_denied');
    refused();
  });
  test('a chat that had only the card of a refused agent goes with it', async () => {
    app = await open([homeSession()]);
    await app.loaded(home, []);
    app.saved.holdParts('home', { below: { question: card() } });
    leave();
    expect(onDisk()).toContain('Which colour?');
    await app.loaded('hosta:lead', [], 'permission_denied').catch(() => undefined);
    app.stream.getPentacleStreamState();
    await again([homeSession(), agent()]);
    await app.loaded('hosta:lead', [], 'permission_denied');
    expect(app.saved.home()).toBeUndefined();
    expect(onDisk()).not.toContain('Which colour?');
  });
});

describe('the file', () => {
  test('is version 4, and one of version 3 is read as it is', async () => {
    await full();
    const file = JSON.parse(onDisk());
    expect(file.v).toBe(4);
    const plain = ({ below, ...of }: any) => ({ ...of, rows: of.rows.map(({ mine, at, text }: any) => ({ mine, at, text })) });
    mockDisk.set(FILE, Buffer.from(JSON.stringify({ ...file, v: 3, home: plain(file.home), chats: file.chats.map(plain) })));
    await again();
    expect([texts(app.saved.home()), texts(app.saved.chat(a)), texts(app.saved.chat(b))]).toEqual([['Hello from Home'], ['An answer of the lead'], ['A record row']]);
  });

  const item = { id: '1', timestampLabel: '', label: 'helper', tone: 'agent', provider: '', source: '', text: 'x', kind: 'USER', isUser: false, eventCase: 'peer-agent-message', displayRule: 'bubble:agent' };
  const long = 'x'.repeat(8_001);
  const row4 = (over: object) => ({ rows: [{ mine: false, text: '', ...over }] });
  const wrong: [string, object][] = [
    ['a row that is no record', row4({ row: [] })], ['a row without words', row4({ row: { ...item, text: undefined } })], ['a row with long words', row4({ row: { ...item, text: long } })],
    ['an unknown rule', row4({ row: { ...item, displayRule: 'hidden:noise' } })], ['an unknown tone', row4({ row: { ...item, tone: 'loud' } })], ['a long kind', row4({ row: { ...item, kind: long } })],
    ['an open disclosure', row4({ row: { ...item, disclosure: { mode: 'open', previewText: '', previewTail: '', expandable: true, expandedText: '' } } })],
    ['a lane card of no kind', row4({ row: { ...item, laneUpdate: { ...update, kind: 'party' } } })], ['a wrong origin', row4({ row: { ...item, threadOrigin: { direction: 'from', threadId: '../x' } } })],
    ['a wrong link', row4({ row: { ...item, dashboardLink: { dashboard: '../x' } } })], ['a wrong attachment', row4({ row: { ...item, attachments: [{ key: '../x', mime: 'image/png' }] } })],
    ['a wrong mime', row4({ row: { ...item, attachments: [{ key: sha('a'), mime: 5 }] } })], ['a wrong size', row4({ row: { ...item, attachments: [{ key: sha('a'), mime: 'image/png', width: 'wide' }] } })],
    ['a wrong voice mark', row4({ row: { ...item, voice: { duration_s: 'x' } } })], ['a wrong summary', row4({ row: { ...item, summary: { text: 5, revision: 1 } } })],
    ['wrong lines', row4({ lines: 'x' })], ['a long line', row4({ lines: [{ kind: 'check', label: long, key: '1' }] })], ['too many lines', row4({ lines: Array(41).fill({ kind: 'check', label: 'x', key: '1' }) })],
    ['a line with a wrong state', row4({ lines: [{ kind: 'check', label: 'x', key: '1', met: 'yes' }] })], ['a line with a wrong title', row4({ lines: [{ kind: 'check', label: 'x', key: '1', title: 5 }] })],
    ['wrong filings', row4({ filings: { above: [{ items: [{ label: 5, name: 'x' }] }] } })], ['too many filings', row4({ filings: { above: [{ items: Array(41).fill({ label: 'x', name: 'x' }) }] } })],
    ...Object.entries({ source: 5, header: long, kind: 'x', words: 5, selected: Array(41).fill('x'), text: long, note: 5 })
      .map(([name, value]): [string, object] => ['an answered card with a wrong ' + name, row4({ row: item, answered: { source: 'x', header: 'x', selected: [], [name]: value } })]), ['a wrong notice', row4({ notice: 5 })], ['a wrong id', row4({ id: 5 })], ['a wrong mark', row4({ added: 'yes' })],
    ...Object.entries({ count: 'two', from: '../x', source: 5, title: 5, words: long, options: [{ label: 5 }], field: 'yes', later: 1, skip: 1, lane: long, kind: { kind: 5 }, titleOnly: 'x' })
      .map(([name, value]): [string, object] => ['a card with a wrong ' + name, { rows: [], below: { question: { ...card(), [name]: value } } }]),
    ['a choice with a long description', { rows: [], below: { question: card({ options: [{ label: 'x', description: long }] }) } }],
    ['a wrong recap', { rows: [], below: { recap: 5 } }], ['a wrong block', { rows: [], below: [] }],
  ];
  test('with one wrong new part it is deleted as a whole', async () => {
    await full();
    const good = JSON.parse(onDisk());
    for (const [name, part] of wrong) {
      mockDisk.set(FILE, Buffer.from(JSON.stringify({ ...good, home: { at: Date.now(), ...part } })));
      await again();
      expect([name, app.saved.home(), mockDisk.has(FILE)]).toEqual([name, undefined, false]);
    }
  }, 60_000);
  test('what it does not know in a new part is dropped', async () => {
    await full();
    const good = JSON.parse(onDisk());
    mockDisk.set(FILE, Buffer.from(JSON.stringify({ ...good, home: { at: Date.now(), ...row4({ row: { ...item, eventKey: 'canary' }, lines: [{ kind: 'check', label: 'x', key: '1', open: 'canary' }],
      filings: { below: [{ items: [{ label: 'x', name: 'x', target: 'canary' }], order: 'canary' }], left: 'canary' }, answered: { source: 'x', header: 'x', selected: [], question: 'canary' } }), below: { question: { ...card({ options: [{ label: 'x', value: 'canary' } as never] }), kind: { kind: 'input', card: 'canary' }, action: 'canary' }, more: 'canary' } } })));
    await again();
    expect(app.saved.home()!.rows[0].row!.text).toBe('x');
    expect(app.saved.home()!.below!.question!.options).toEqual([{ label: 'x' }]);
    expect(JSON.stringify(app.saved.home())).not.toContain('canary');
  });

  test('rows of every kind count against the same number', async () => {
    app = await open([homeSession(), agent()], Array.from({ length: 70 }, (_, i) => i % 2 ? said(i + 1, 'Answer ' + (i + 1)) : said(i + 1, '[from hosta:helper]\nHelper ' + (i + 1), { kind: 'USER' })));
    await app.listed([row(a)]);
    app.saved.hold(a, { chat });
    leave();
    expect(app.saved.chat(a)!.rows).toHaveLength(50);
    expect(words(app.saved.chat(a)!.rows.at(-1)!)).toBe('Answer 70');
  });

  test('too big, it first gives up the words of cards and tool rows, and then the oldest rows', async () => {
    const tools = (from: number, size: number) => Array.from({ length: 50 }, (_, i) => saidAtHome(from + i, `Tool ${i} ` + 'ж'.repeat(size), i < 25 ? { kind: 'TOOL_RESULT' } : {}));
    app = await open([homeSession(), agent()], tools(1, 7_000));
    await prefer(true);
    await app.listed([row(b), row(c)]);
    for (const id of [b, c]) app.saved.hold(id, { pages: [page(...Array.from({ length: 20 }, (_, i) => entry(id, `${id.at(-1)}${i} ` + 'ж'.repeat(5_000))))] });
    app.saved.holdParts('home', { below: { question: card({ words: 'long words '.repeat(500) }) } });
    leave();
    expect(Buffer.byteLength(onDisk())).toBeLessThanOrEqual(1024 * 1024);
    const saved = app.saved.home()!;
    expect(saved.below!.question).toMatchObject({ title: 'Which colour?', titleOnly: true });
    expect(saved.below!.question!.words).toBeUndefined();
    // Every message is still there.
    expect(saved.rows).toHaveLength(50);
    expect(words(saved.rows.at(-1)!).length).toBeGreaterThan(7_000);
    expect(words(saved.rows[0]).length).toBeLessThanOrEqual(200);
    expect([app.saved.chat(b)?.rows.length, app.saved.chat(c)?.rows.length]).toEqual([20, 20]);
  });
});
