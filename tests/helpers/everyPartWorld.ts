// A world in which every part of a chat is on the screen: an agent's chat (thread a), the front desk, and a thread that is
// a record (thread b). Its rows are events and pages of the service, read by the real stream, ledger and screens. One run of
// the app sees everything and saves it. A cold start then gets the answers of the service one by one.
import { agent, entry, envelope, home, homeSession, mockDisk, mockKeychain, mockKeyFailures, mockNative, open, page, phone, row, said, saidAtHome, threadId, TOKEN } from './savedThreadsPhone';
import { flush } from './outboxTransport';
import React from 'react';
// Without its own cleanup, which waits on timers that the suites replace.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native/pure';
import type { TranscriptRowKind } from '../../src/components/chat/Chat';

// Nothing is measured here, so a list would stop at its first few rows. On a phone they all fit the window that it draws.
jest.mock('react-native/Libraries/Lists/FlatList', () => {
  const React = require('react');
  const List = jest.requireActual('react-native/Libraries/Lists/FlatList').default;
  return { __esModule: true, default: React.forwardRef((props: object, ref: unknown) => React.createElement(List, { ...props, initialNumToRender: 100, ref })) };
});

const wire = require('../../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');

/** The front desk, the chat of an agent and a thread that is a record. */
export type Part = 'home' | 'a' | 'b';
/** What stands below the newest message of thread a. The two shut each other out. */
export type Variant = 'question' | 'recap';
export type App = Awaited<ReturnType<typeof open>>;
type Frame = Record<string, any>;

/** Row kinds that no event of the service makes, each with the rule that says so. */
export const NOT_FROM_EVENTS: Partial<Record<TranscriptRowKind, string>> = {
  'code-row': 'interpretStructuredEvent (pentacleEventInterpreter.ts) gives activity:code-block only to a TOOL_RESULT of Read, and transcriptRowKind (Chat.tsx) takes every TOOL_RESULT as tool-result before it looks for a code block. That row then draws nothing.',
};

const A = threadId('a'), B = threadId('b');
export const THREADS = { a: { id: A, title: 'Agent thread' }, b: { id: B, title: 'Record thread' } } as const;
const LEAD = { stream_id: 'hosta:lead', generation: 'one' };
const PHOTO = { key: 'a'.repeat(64), mime: 'image/png', width: 640, height: 480 };
const PROMISE = 'thread-post:' + A + ':paint';
// As the service names an update: after its lane and its source, which is longer than most IDs.
const UPDATE = 'lane-update:wl-0123456789abcdef:spec_house__close_the_roof_before_the_winter_2026_12/milestone#1';

export type World = ReturnType<typeof everyPartWorld>;

/** Made once and used for both starts, so the service says the same in each. */
export function everyPartWorld(variant: Variant = 'question') {
  const first = Date.now() - 60 * 60_000;
  /** A moment in the hour before the app opens. */
  const at = (minute: number, second = 0) => new Date(first + minute * 60_000 + second * 1000).toISOString();
  const structured = (over = {}) => ({ raw: { source: 'structured', ...over } });

  // The chat of the agent. Without a `source` a row is one that was read from the agent's terminal.
  const lead = (seq: number, text: string, over = {}) => said(seq, text, { provider: 'claude', timestamp: at(seq), ...structured(), ...over });
  const leadRows: [TranscriptRowKind, string, Record<string, unknown>][] = [
    ['user', 'Please build the front door', lead(1, 'Please build the front door', { kind: 'USER', request_id: 'ask-door' })],
    ['agent', 'The hinges are ordered', lead(2, '[from hosta:helper]\nThe hinges are ordered', { kind: 'USER', raw: {} })],
    ['assistant', 'The door is measured', lead(3, 'The door is measured')],
    ['activity', 'Weighing two hinges', lead(4, 'Weighing two hinges', { kind: 'THINKING' })],
    ['tool-preview', 'npm run measure', lead(5, 'npm run measure', { kind: 'TOOL_USE', ...structured({ tool_name: 'Bash' }) })],
    ['tool-result', 'Width is 92 cm', lead(6, 'Width is 92 cm', { kind: 'TOOL_RESULT', raw: {} })],
    ['tool-batch', 'Ran 3 shell commands', lead(7, 'Ran 3 shell commands', { kind: 'TOOL_BATCH_SUMMARY' })],
    ['tool-card', 'npm run saw', lead(8, 'Bash(npm run saw)', { kind: 'ASSIST', raw: {} })],
    ['turn-summary', 'Worked for 2m 3s', lead(9, 'Worked for 2m 3s · 8 msgs', { kind: 'SYSTEM', ...structured({ subtype: 'turn-summary' }) })],
    ['compacted', 'Context compacted', lead(10, 'Context compacted', { kind: 'SYSTEM', raw: {} })],
    ['divider', 'Worked for 4m 10s', lead(11, '─ Worked for 4m 10s ─', { raw: {} })],
    ['assistant', 'The door is painted green', lead(12, 'The door is painted green')],
  ];
  /** A promise that the lead wrote in the thread and not in its own chat. The thread brings it as a receipt. */
  const receipt = { thread_id: A, publication_key: PROMISE, timestamp: at(13), author: 'hosta:lead', text: 'The handle follows' };

  const desk = (seq: number, text: string, over: Record<string, unknown> = {}) => saidAtHome(seq, text, { timestamp: at(seq), ...over, raw: { assistant_composite: true, ...over.raw as object } });
  const homeRows: [TranscriptRowKind, string | undefined, Record<string, unknown>][] = [
    ['user', 'How is the house', desk(1, 'How is the house', { kind: 'USER' })],
    ['assistant', 'The walls stand', desk(2, 'The walls stand')],
    ['lane-update', 'The roof is closed', desk(3, 'The roof is closed', { publish_kind: 'lane_update', raw: { lane_update: { update_id: UPDATE, lane_id: 'lane-house', kind: 'milestone',
      summary: 'The roof is closed', source: { type: 'spec', id: 'spec-roof' }, state: 'in_progress', prior_state: null, owner_kind: null, title: 'House', ts: at(3) } } })],
    ['agent', 'The windows arrived', desk(4, '[from hosta:helper]\nThe windows arrived', { kind: 'USER' })],
    // Only a photo.
    ['user', undefined, desk(5, '', { kind: 'USER', attachments: [PHOTO] })],
    ['assistant', 'Plan of the garden', desk(6, 'Here is the plan', { raw: { dashboard_link: { dashboard: 'design', target: { project_id: 'house', design_id: 'garden' }, title: 'Plan of the garden' } } })],
  ];

  const notification = (id: string, title: string, over: Record<string, unknown>, question: Record<string, unknown>) => ({ notification_id: id, producer: 'agent_question.v1', state: 'open', title, body: '', severity: 'info',
    created_at: at(7), updated_at: at(7), dedup_key: id, actions: [{ kind: 'yes_no' }], answer_to_stream_id: LEAD.stream_id, surfaced_to_stream_id: home, resolution: null, ttl_seconds: 0, expires_at: '', resolved_at: null, ...over,
    question: { question_id: 'q-' + id, producer_stream_id: LEAD.stream_id, title, response_mode: 'single_choice', allow_custom: true, state: 'open', answer: null, ...question } });
  const choices = (...labels: string[]) => labels.map(label => ({ label, value: label.toLowerCase() }));
  const asked = notification('colour', 'Which colour for the fence', { body: 'Pick one for the front.' }, { body: 'Pick one for the front.', options: choices('Red', 'Blue') });
  // The lead asked it an hour ago. It is read again on every start, and that is no sign of life of the lead.
  const answered = notification('lamp', 'Which lamp for the hall', { state: 'answered', resolved_at: at(5, 30), resolution: { action_kind: 'answered', at: at(5, 30) } },
    { body: 'Pick a lamp.', options: choices('Brass', 'Glass'), state: 'answered', answer: { selections: ['glass'] } });
  const openQuestions = variant === 'question' ? [asked] : [];
  /** An open question as the list and its status name it. */
  const listed = (of: typeof asked) => { const { question_id, producer_stream_id, title, options, response_mode, allow_custom } = of.question as Frame;
    return { question_id, notification_id: of.notification_id, state: 'open', producer_stream_id, answer: null, current_thread_id: A,
      envelope: { question_id, producer_stream_id, title, body: of.body, options, response_mode, allow_custom, answer: null } }; };

  // The record, newest first as the service gives it.
  const record = (id: string, text: string, minute: number, over = {}) => entry(B, text, { subject_id: id, happened_at: at(minute), ...over });
  const recordEntries = [
    record('renamed', 'Small shed', 3, { subject_kind: 'thread_event', entry_kind: 'thread_event', detail: 'renamed', author: 'operator', pointer: { thread_id: B } }),
    record('post-shed', 'The shed has a floor', 2, { subject_kind: 'publication', entry_kind: 'publication', author: LEAD.stream_id }),
    record('ask-shed', 'Please build a shed', 1),
  ];
  const recordId = (index: number) => { const { subject_kind, subject_id, subject_stream } = recordEntries[index]; return JSON.stringify([subject_kind, subject_id, subject_stream]); };

  // What was saved about thread a, each at the message that it came from.
  const source = (subject_kind: string, subject_id: string, seq: number) => ({ subject_kind, subject_id, subject_stream: LEAD.stream_id, happened_at: at(seq) });
  const objective = { sequence: 1, kind: 'objective', saved_at: at(1, 20), source: source('direct_message', 'ask-door', 1), text: 'A door that closes' };
  const check = { sequence: 2, kind: 'check', saved_at: at(3, 20), source: source('direct_reply', '3', 3), check_id: 'measured', text: 'The frame is square', state: 'met' };
  const decision = { sequence: 3, kind: 'decision', saved_at: at(12, 20), source: source('direct_reply', '12', 12), choice: 'Green on both sides', active: true };
  const facts = { current: { objective, checks: [check], decisions: [decision], progress: null },
    freshness: { objective_present: true, last_visible_save_at: decision.saved_at, progress_at: null, operator_messages_since_save: 0 }, events: [decision, check, objective], next_before: null,
    filings: [{ saved_at: at(3, 30), order: 1, items: [{ kind: 'spec', id: 'spec-door', name: 'Spec of the door', created: true, lane_id: 'lane-house' }] }] };
  const noFacts = { current: { objective: null, checks: [], decisions: [], progress: null },
    freshness: { objective_present: false, last_visible_save_at: null, progress_at: null, operator_messages_since_save: null }, events: [], next_before: null };
  const recap = { revision: 'one', summary: 'The door is ready to hang', owner: 'Lead', next: 'Order the handle', sources: [source('direct_reply', '12', 12)] };

  const show = (id: string) => ({ ...wire.show, thread_id: id, canonical_thread_id: id, merged_into: null, state: 'open', waiting: false, title: id === A ? THREADS.a.title : THREADS.b.title,
    ...(id === A ? { chat: LEAD, lead: LEAD, append_target: LEAD, lead_qualifies: true, promise_receipts: [receipt], rolling: variant === 'recap' ? { recap, question_ids: [] } : null }
      : { lead: null, append_target: null, lead_qualifies: false }) });
  const rowsByKind = (rows: readonly (readonly [TranscriptRowKind, string])[]) => {
    const ids: Partial<Record<TranscriptRowKind, string[]>> = {};
    for (const [kind, id] of rows) (ids[kind] ??= []).push(id);
    return ids;
  };
  const seqOf = ([kind, , event]: [TranscriptRowKind, unknown, Record<string, unknown>]) => [kind, String(event.daemon_seq)] as const;
  const overdueRow = 'thread-receipt:' + PROMISE, answeredRow = 'session-question-answer-durable:lamp:q-lamp';
  // The card of a question with a body shows the body.
  const question = asked.body;

  return {
    variant,
    sessions: [homeSession(), agent({ provider: 'claude', title: 'Lead' })],
    events: { home: homeRows.map(([, , event]) => event), lead: leadRows.map(([, , event]) => event) },
    pages: [page(...recordEntries)],
    list: [row(A, { title: THREADS.a.title, last_visible_at: at(13) }), row(B, { title: THREADS.b.title, last_visible_at: at(3) })],
    show,
    status: (id: string) => id === A ? facts : noFacts,
    /** The open questions, as the list names them. */
    questions: openQuestions.map(listed),
    /** The open ones come with the greeting, the answered one is read. */
    notifications: { open: openQuestions, answered: [answered] },
    /** Whether the service says that a chat has rows older than those it gave. */
    more: false as boolean,
    checkins: (id: string) => id === A ? [{ publication_key: PROMISE, due_at: at(30), overdue: true }] : [],
    /** For each chat the ids of its live rows, as in the test id `transcript-row-<id>`, and words that a reader finds for each of its parts. */
    parts: {
      home: { rowsByKind: rowsByKind([...homeRows.map(seqOf), ['activity', answeredRow]]),
        words: [...homeRows.flatMap(([, words]) => words ?? []), answered.title, 'Answer sent', THREADS.a.title, THREADS.b.title, ...(variant === 'question' ? [question] : [])] },
      a: { rowsByKind: rowsByKind([...leadRows.map(seqOf), ['assistant', overdueRow]]),
        words: [...leadRows.map(([, words]) => words), receipt.text, 'Overdue', objective.text, check.text, decision.choice, 'Spec of the door', ...(variant === 'question' ? [question] : [recap.summary])] },
      b: { rowsByKind: rowsByKind([['user', recordId(2)], ['assistant', recordId(1)], ['activity', recordId(0)]]),
        words: ['Please build a shed', 'The shed has a floor', 'Renamed to Small shed'] },
    } satisfies Record<Part, { rowsByKind: Partial<Record<TranscriptRowKind, string[]>>; words: string[] }>,
    /** Where the parts stand that have no row of their own. */
    at: { overdueRow, answeredRow, objective: '1', check: '3', decision: '12', filing: '3', photo: '5', preview: '6' },
  };
}

/** What the service says by itself on a new connection, and what the app reads. */
export type AnswerName = 'greeting' | 'sessions' | 'rows' | 'list' | 'show' | 'status' | 'questions' | 'checkins' | 'notifications' | 'milestones' | 'history' | 'photos';
export type Answer = { readonly name: AnswerName; /** Answers what waits for it, and from then on every repeat by itself. */ readonly give: () => Promise<void> };
export type Cold = { readonly app: App; readonly answers: readonly Answer[] };

/** The answers of each chat in the order in which it asks. The list of questions is also read once before a thread opens, and waits for the thread's own. */
const ORDER: Record<Part, readonly AnswerName[]> = {
  home: ['greeting', 'sessions', 'notifications', 'rows', 'questions', 'list'],
  a: ['greeting', 'sessions', 'list', 'show', 'history', 'checkins', 'notifications', 'rows', 'milestones', 'questions', 'status'],
  b: ['greeting', 'sessions', 'list', 'show', 'rows', 'status', 'checkins', 'milestones', 'questions'],
};

export function nameOf(frame: Frame): AnswerName | undefined {
  switch (frame.type) {
    case 'request_stream_events': return 'rows';
    case 'thread_ledger.thread.list': return 'list';
    case 'thread_ledger.thread.show': return 'show';
    case 'thread_ledger.thread.status': return 'status';
    // The history of a record is its rows. In an agent's chat it only brings what was said elsewhere.
    case 'thread_ledger.timeline': return frame.include_milestones ? 'milestones' : frame.thread === B ? 'rows' : 'history';
    case 'prompt.list': case 'prompt.status': return 'questions';
    case 'assistant.owed.checkins': return 'checkins';
    case 'notification.list': return 'notifications';
    case 'fetch_blob': return 'photos';
  }
}
function replyTo(world: World, frame: Frame): object {
  const ok = { type: frame.type + '.ok', request_id: frame.request_id };
  switch (frame.type) {
    case 'request_stream_events': return { ...ok, stream_id: frame.stream_id, session_generation: frame.session_generation, complete: true, ...(world.more && { has_more: true }),
      events: frame.stream_id === home ? world.events.home : frame.stream_id === LEAD.stream_id ? world.events.lead : [] };
    case 'thread_ledger.thread.list': return { ...ok, threads: world.list.map(item => ({ ...wire.list.threads[0], ...item })) };
    case 'thread_ledger.thread.show': return { ...world.show(frame.thread_id), ...ok };
    case 'thread_ledger.thread.status': return { ...world.status(frame.thread_id), ...ok, thread_id: frame.thread_id };
    case 'thread_ledger.timeline': return { ...(frame.include_milestones || frame.thread !== B ? page() : world.pages[0]), ...ok };
    case 'prompt.list': return { ...ok, ok: true, questions: world.questions };
    case 'prompt.status': return { ...ok, ok: true, question: world.questions.find(item => item.question_id === frame.question_id) };
    case 'assistant.owed.checkins': return { ...ok, as_of: new Date().toISOString(), checkins: world.checkins(frame.thread_id) };
    case 'notification.list': {
      const all: Frame[] = [...world.notifications.open, ...world.notifications.answered];
      return { ...ok, notifications: all.filter(item => frame.notification_ids ? frame.notification_ids.includes(item.notification_id) : !frame.states || frame.states.includes(item.state)) };
    }
    default: return { ...ok, blob_sha: PHOTO.key, size_bytes: 5, content_b64: Buffer.from('image').toString('base64') };
  }
}

const step = (work: () => unknown) => act(async () => { await work(); await flush(); });
const pass = (ms: number) => step(() => { jest.advanceTimersByTime(ms); });

/** The service of one start of the app. It says nothing until it is told to. */
function service(app: App, world: World) {
  const { socket } = app, send = socket.send.bind(socket);
  const given = new Set<AnswerName>(), answered = new Set<string>();
  const answer = (frame: Frame) => {
    const name = nameOf(frame);
    if (!name || !given.has(name) || answered.has(frame.request_id)) return false;
    answered.add(frame.request_id);
    socket.message(replyTo(world, frame));
    return true;
  };
  socket.send = raw => { send(raw); const frame = socket.sent.at(-1)!; void Promise.resolve().then(() => answer(frame)); };
  const give = async (name: AnswerName) => {
    given.add(name);
    if (name === 'greeting') return step(() => app.accept());
    if (name === 'sessions') return step(() => socket.message({ type: 'snapshot', sessions: world.sessions, events: [], capabilities: {}, notifications: world.notifications.open }));
    const waiting = socket.sent.filter(frame => nameOf(frame) === name && !answered.has(frame.request_id));
    if (!waiting.length) throw new Error(`The app has not asked for ${name}`);
    await step(() => { for (const frame of waiting) answer(frame); });
  };
  return { give, all: () => { for (const name of ['rows', 'list', 'show', 'status', 'questions', 'checkins', 'notifications', 'milestones', 'history', 'photos'] as const) given.add(name); } };
}

/** The next start of the app, before its first screen. The two settings that show tool rows and turn times are on. */
async function start(begun?: (app: App) => void) {
  const app = await open();
  const { setUserPreference } = require('../../src/services/userPreferences') as typeof import('../../src/services/userPreferences');
  await setUserPreference('showToolActions', true);
  await setUserPreference('showTurnDuration', true);
  begun?.(app);
  return app;
}
async function look(part: Part, wrap: (view: React.ReactElement) => React.ReactElement = view => view) {
  const Screen = (part === 'home' ? require('../../app/(tabs)/assistant') : require('../../app/(tabs)/threads')).default;
  // `screen` is there only after a first render. So whoever watches the commits can look at it in the first one of the chat.
  render(React.createElement('View'));
  screen.rerender(React.createElement('View', null, wrap(React.createElement(Screen))));
  await act(flush);
  if (part !== 'home') await step(() => fireEvent.press(screen.getByText(THREADS[part].title)));
}

/**
 * The run before: a fresh phone opens each chat, the service answers everything, the app saves it and is closed.
 * It loads the app anew. What has to be changed in the app of that run is changed in `begun`.
 */
export async function firstRun(world: World, parts: readonly Part[] = ['home', 'a', 'b'], begun?: (app: App) => void): Promise<void> {
  cleanup();
  mockDisk.clear(); mockKeychain.clear(); mockKeyFailures.clear();
  Object.assign(mockNative, { protects: true, opens: true, deletes: true, blanks: true, notes: true, keys: true });
  mockKeychain.set(TOKEN, envelope());
  phone.state = 'active';
  const app = await start(begun);
  const { give, all } = service(app, world);
  all();
  await give('greeting');
  await give('sessions');
  // A thread is opened from the list, which the front desk reads, too.
  const list = { type: 'thread_ledger.thread.list.ok', threads: world.list };
  await app.listed(list.threads);
  for (const part of parts) {
    await look(part);
    for (let waited = 0; waited < 10; waited++) await pass(250);
    await act(async () => { cleanup(); await flush(); });
  }
  app.turn('background');
  app.end();
  phone.state = 'active';
}

/** The app opens again on one chat. There is no connection yet, so only the saved copy is on the screen. */
export async function coldStart(world: World, part: Part, wrap?: (view: React.ReactElement) => React.ReactElement, also: readonly AnswerName[] = []): Promise<Cold> {
  const app = await start();
  const { give } = service(app, world);
  await look(part, wrap);
  // `also` names what a changed world makes the chat ask besides.
  return { app, answers: [...ORDER[part], ...also].map(name => ({ name, give: () => give(name) })) };
}

/** Lets the time pass until the picture has gone and the live chat rests. */
export async function settle(): Promise<void> {
  for (let waited = 0; screen.queryByTestId('saved-chat') && waited < 40; waited++) await pass(50);
  for (let waited = 0; waited < 8; waited++) await pass(250);
}
