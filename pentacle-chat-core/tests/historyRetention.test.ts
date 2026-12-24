import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyFetchedStreamEvents,
  applyPentacleEvent,
  dedupeRecentEventsByStream,
  initialPentacleStreamState,
  mutatePentacleEventBuckets,
  PENTACLE_PER_STREAM_MAX_EVENTS,
  type PentacleEvent,
  type PentacleSessionSummary,
  type PentacleStreamState,
} from '../src/index';

const STREAM = 'hosta:worker';

function row(seq: number, kind = 'USER', text = `event ${seq}`, over: Partial<PentacleEvent> = {}): PentacleEvent {
  return {
    daemon_seq: seq, kind, text, stream_id: STREAM, host: 'hosta', provider: 'claude', session_name: 'worker',
    session_id: STREAM, timestamp: new Date(Date.UTC(2026, 11, 20, 12) + (Number.isFinite(seq) ? seq : 0) * 1000).toISOString(),
    ...over,
  };
}

function state(over: Partial<PentacleStreamState> = {}): PentacleStreamState {
  const session: PentacleSessionSummary = {
    stream_id: STREAM, host: 'hosta', provider: 'claude', session_name: 'worker',
    last_event_at: '2026-12-20T12:00:00.000Z', last_text: '', last_kind: '', draft: '',
    pending: false, working: false, online: true,
  };
  return { ...initialPentacleStreamState, connected: true, sessions: [session], ...over };
}

const page = (from: number, to: number) => (
  Array.from({ length: to - from + 1 }, (_, i) => row(from + i, (from + i) % 6 ? 'TOOL_RESULT' : 'USER'))
);
const fetched = (st: PentacleStreamState, from: number, to: number) => (
  applyFetchedStreamEvents(st, page(from, to), { requestedStreamId: STREAM, mode: 'fetch' })
);
const seqs = (st: PentacleStreamState) => st.events.map((event) => event.daemon_seq).sort((a, b) => a - b);

function paged(initial: PentacleStreamState) {
  let st = fetched(initial, 1976, 2000);
  for (let to = 1975; to > 700; to -= 48) st = fetched(st, to - 47, to);
  return st;
}

function assertNoHole(st: PentacleStreamState, newest: number) {
  const kept = seqs(st);
  assert.equal(kept.at(-1), newest);
  assert.equal(newest - kept[0] + 1, kept.length);
}

test('paging past the limit removes the oldest rows, never the newest', () => {
  const st = paged(state());
  assert.equal(seqs(st).length, PENTACLE_PER_STREAM_MAX_EVENTS);
  assertNoHole(st, 2000);
});

test('a stream whose history was paged keeps every row', () => {
  const st = paged(state({ historyExpandedStreamIds: [STREAM] }));
  assert.ok(seqs(st).length > PENTACLE_PER_STREAM_MAX_EVENTS);
  assertNoHole(applyPentacleEvent(st, row(2001, 'ASSIST_TEXT')), 2001);
});

test('a long live run after two older pages leaves no hole', () => {
  let st = fetched(fetched(fetched(state(), 1976, 2000), 1928, 1975), 1880, 1927);
  for (const event of page(2001, 3110)) st = applyPentacleEvent(st, event);
  assertNoHole(st, 3110);
});

test('both write paths drop the oldest sequence and keep unsent rows in their order', () => {
  const events = [
    row(30, 'USER', 'newer'),
    row(10, 'USER', 'oldest'),
    row(20, 'USER', 'older'),
    row(5, 'USER', 'unsent', { client_origin: true, optimistic_id: 'unsent' }),
  ];
  const arrival = row(40, 'ASSIST_TEXT', 'arrival');
  const retention = { perStreamMaxEvents: 4 };
  let st = mutatePentacleEventBuckets(initialPentacleStreamState, { type: 'append', events }, retention);
  st = mutatePentacleEventBuckets(st, { type: 'append', events: [arrival] }, retention);
  const expected = ['newer', 'older', 'unsent', 'arrival'];
  assert.deepEqual(st.eventBucketsByStream?.[STREAM]?.events.map((event) => event.text), expected);
  assert.deepEqual(dedupeRecentEventsByStream([...events, arrival], 4).map((event) => event.text), expected);
});
