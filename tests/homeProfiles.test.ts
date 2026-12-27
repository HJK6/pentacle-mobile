// Exercise the real snapshot and transcript selectors, without a running daemon.
jest.mock('expo-notifications', () => ({}));
jest.mock('../src/config/pentacle', () => ({ getDefaultPentacleWsUrl: () => 'ws://default.example/ws' }));
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));

import {
  __handlePentacleStreamMessageForTests as receive, __resetPentacleStreamForTests as reset,
  getPentacleStreamState, registerFocusedPentacleStream, selectStreamSlice,
} from '../src/services/pentacleStream';
import { ASSISTANT_STREAM_ID as home } from '../src/services/assistantIdentity';

const session = {
  stream_id: home, session_kind: 'assistant_composite', provider: 'composite',
  host: 'home', session_name: 'assistant', session_generation: 'generation', online: true, bootstrap_state: 'ready',
};
const timestamp = (seq: number) => new Date(Date.UTC(2026, 11, 22, 0, 0, seq)).toISOString();
function row(seq: number, kind: string, text: string, raw: object = {}, parents: string[] = []) {
  return {
    ...session, session_id: home, kind, text, daemon_seq: seq, message_id: 'm' + seq,
    timestamp: timestamp(seq), raw: { assistant_composite: true, ...raw },
    ...(parents.length ? { reply_to_message_id: parents[0], reply_to_message_ids: parents } : {}),
  };
}
const events = [
  row(1, 'USER', 'old request'),
  row(2, 'ASSIST_TEXT', 'old answer', {}, ['m1']),
  row(3, 'USER', 'first question', { home_sender: 'River' }),
  row(4, 'USER', 'second question', { home_sender: 'Brook' }),
  row(5, 'ASSIST_TEXT', 'linked answer', {
    home_people: ['Brook'], thread_origin: { direction: 'from', thread_id: 'thr-' + '1'.repeat(32) },
  }, ['m4']),
  row(6, 'ASSIST_TEXT', 'first answer', { home_people: ['River'] }, ['m3']),
  row(7, 'ASSIST_TEXT', 'joint answer', { home_people: ['River', 'Brook'] }, ['m3', 'm4']),
  row(8, 'ASSIST_TEXT', 'news'),
  row(9, 'ASSIST_TEXT', 'addressed update', { home_people: ['Brook'] }),
];
function card(id: string, people?: string[]) {
  return {
    notification_id: id, created_at: timestamp(10), updated_at: timestamp(10), severity: 'info',
    title: id, body: 'Question', producer: 'agent_question.v1', state: 'open', actions: [{ kind: 'yes_no' }],
    surfaced_to_stream_id: home, question: {
      question_id: 'q-' + id, producer_stream_id: home, assistant_home: true, state: 'open',
      response_mode: 'free_text', options: [], answer: null,
    },
    ...(people ? { home_people: people } : {}),
  };
}
function load(name?: string, rows = events) {
  receive({
    type: 'snapshot', sessions: [session], events: rows,
    notifications: [card('default'), card('target', ['Brook']), card('shared', ['River', 'Brook'])],
    ...(name ? { home_profile: { name, primary: name === 'River', hidden_boards: [] } } : {}),
  });
}
function shown() {
  const slice = selectStreamSlice(getPentacleStreamState(), home, { visibleCount: 'all' });
  return slice.detail?.transcriptItems.map(item => item.text);
}

beforeEach(() => { jest.useFakeTimers(); reset(); });
afterEach(() => { reset(); jest.useRealTimers(); });

test('no profile keeps the complete shared conversation', () => {
  load();
  expect(shown()).toEqual(events.map(e => e.text));
});

test('each named view follows exact parents and shows a mixed reply only once', () => {
  load('Brook');
  expect(shown()).toEqual(['second question', 'linked answer', 'joint answer', 'addressed update']);
  expect(getPentacleStreamState().events).toHaveLength(events.length);
  reset();
  load('River');
  expect(shown()).toEqual(['old request', 'old answer', 'first question', 'first answer', 'joint answer', 'news']);
});

test('a new page needs no loaded parent, and a live reply follows the same rule', () => {
  load('Brook', events.slice(4));
  receive({ type: 'chat.event', event: row(10, 'ASSIST_TEXT', 'other', { home_people: ['River'] }, ['m3']) });
  receive({ type: 'chat.event', event: row(11, 'ASSIST_TEXT', 'mine', { home_people: ['Brook'] }, ['m4']) });
  // Focus drains coalesced live events in sequence, as it does when opening the tab.
  const leave = registerFocusedPentacleStream(home);
  try {
    expect(shown()).toEqual(['linked answer', 'joint answer', 'addressed update', 'mine']);
  } finally {
    leave();
  }
});

test.each([
  ['River', ['default', 'shared']],
  ['Brook', ['shared', 'target']],
  [undefined, ['default', 'shared', 'target']],
] as const)('only matching Home cards appear for %s', (name, ids) => {
  load(name);
  expect(getPentacleStreamState().notifications?.map(n => n.notification_id).sort()).toEqual(ids);
});

test('an empty Home page never reuses the shared preview and a shared thread is untouched', () => {
  const thread = 'thread:thread-sample';
  receive({
    type: 'snapshot',
    sessions: [{ ...session, last_text: 'shared preview', last_kind: 'ASSIST_TEXT', last_event_at: timestamp(3) },
      { ...session, stream_id: thread, session_id: thread }],
    events: [...events.slice(0, 3), { ...events[2], stream_id: thread, session_id: thread }],
    home_profile: { name: 'Brook', primary: false, hidden_boards: [], first_seq: 4 },
  });
  expect(shown()).toEqual([]);
  const state = getPentacleStreamState();
  expect(state.eventBucketsByStream?.[thread].events.map(item => item.text)).toEqual(['first question']);
  expect(state.events).toHaveLength(4);
});

test('profile cutoff and server names beat optimistic flags, even with the same text', () => {
  receive({
    type: 'snapshot', sessions: [session],
    events: [row(1, 'ASSIST_TEXT', 'before start', { home_people: ['Brook'] }),
      row(2, 'USER', 'blue', { home_sender: 'Brook' }),
      { ...row(3, 'USER', 'blue', { home_sender: 'River' }), client_origin: true },
      row(4, 'ASSIST_TEXT', 'unaddressed', { home_people: [] })],
    home_profile: { name: 'Brook', primary: false, hidden_boards: [], first_seq: 2 },
  });
  expect(shown()).toEqual(['blue']);
  expect(getPentacleStreamState().eventBucketsByStream?.[home].events[0].daemon_seq).toBe(2);
});

test('replacing a snapshot updates the view, including cards, without duplicating a mixed answer', () => {
  load('Brook');
  const first = getPentacleStreamState();
  expect(getPentacleStreamState()).toBe(first);
  load('River');
  expect(shown()).toEqual(['old request', 'old answer', 'first question', 'first answer', 'joint answer', 'news']);
  expect(getPentacleStreamState().notifications.map(item => item.title).sort()).toEqual(['default', 'shared']);
  load();
  expect(shown()).toEqual(events.map(e => e.text));
});
