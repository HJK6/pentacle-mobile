import { decodeThreadAppend, decodeThreadList, decodeThreadShow, decodeThreadTimeline } from '../src/services/threadLedger';

const pageEnvelope = { type: 'thread_ledger.timeline.ok', paused: false, reached: {}, text: '' };
const entryEnvelope = { entry_kind: 'message', author: '', detail: '', opening_words: '', source_missing: false, pointer: {} };

const intent = { thread_id: 'thread-a', request_id: 'request-a', input: 'Follow up', expected_lead: { stream_id: 'example:lead', generation: 'generation-a' } };

test('show only exposes a target explicitly returned for the selected thread', () => {
  expect(decodeThreadShow({ type: 'thread_ledger.thread.show.ok', state: 'open', thread_id: 'thread-a', title: 'Example', lead: intent.expected_lead }, 'thread-a').appendTarget).toBeNull();
  expect(decodeThreadShow({ type: 'thread_ledger.thread.show.ok', state: 'open', thread_id: 'thread-a', title: 'Example', filing: { home_lane: 'lane-a' }, append_target: intent.expected_lead }, 'thread-a')).toMatchObject({ lane: 'lane-a', appendTarget: intent.expected_lead });
  expect(() => decodeThreadShow({ type: 'thread_ledger.thread.show.ok', state: 'open', thread_id: 'thread-b', title: 'Other', append_target: intent.expected_lead }, 'thread-a')).toThrow();
  expect(decodeThreadList({ type: 'thread_ledger.thread.list.ok', threads: [{ thread_id: 'thread-a', title: 'Example', state: 'open' }] })[0].id).toBe('thread-a');
});

test('timeline retains full text and whitespace only for confirmed full direct entries', () => {
  const body = 'First line\n  indented line\n' + 'x'.repeat(200);
  const nextKey = ['2026-01-01T00:00:00Z', 'publication-a', 'publication', ''];
  const page = decodeThreadTimeline({ ...pageEnvelope, entries: [
    { ...entryEnvelope, happened_at: '2026-01-01T00:00:00Z', subject_stream: '', subject_kind: 'direct_message', subject_id: 'message-a', text: body, full_text: true, opening_words: 'First line' },
    { ...entryEnvelope, happened_at: '2026-01-01T00:00:00Z', subject_stream: '', subject_kind: 'direct_reply', subject_id: 'reply-a', text: 'hidden body', full_text: true, opening_words: 'Preview only', source_missing: true },
    { ...entryEnvelope, happened_at: '2026-01-01T00:00:00Z', subject_stream: '', subject_kind: 'publication', subject_id: 'publication-a', entry_kind: 'publication', text: 'unverified', full_text: true, opening_words: 'Published preview' },
  ], next_key: nextKey });
  expect(page.entries[0]).toEqual({ id: '[\"direct_message\",\"message-a\",\"\"]', kind: 'direct_message', entryKind: 'message', happenedAt: '2026-01-01T00:00:00Z', text: body, fullText: true, sourceMissing: false });
  expect(page.entries[1]).toMatchObject({ text: 'Preview only', fullText: false, sourceMissing: true });
  expect(page.entries[2]).toMatchObject({ text: 'unverified', fullText: true });
  expect(page.nextKey).toEqual(nextKey);
});

test('only the response bound to the original request and thread can report its reply', () => {
  const response = { thread_id: 'thread-a', request_id: 'request-a', state: 'landed', reply: { stream_id: 'example:lead', event_id: 4, source_missing: true } };
  expect(decodeThreadAppend(response, intent)).toEqual({ threadId: 'thread-a', requestId: 'request-a', state: 'landed', reply: { streamId: 'example:lead', eventId: '4', sourceMissing: true } });
  expect(() => decodeThreadAppend({ ...response, thread_id: 'thread-b' }, intent)).toThrow();
  expect(() => decodeThreadAppend({ ...response, request_id: 'request-b' }, intent)).toThrow();
  expect(() => decodeThreadAppend({ ...response, reply: { event_id: 4 } }, intent)).toThrow();
  expect(decodeThreadAppend({ thread_id: 'thread-a', request_id: 'request-a', state: 'unresolved' }, intent).reply).toBeNull();
});

test('history pagination retains stable subjects once in chronological display order', () => {
  const { mergeThreadTimelinePages } = require('../src/services/threadLedger') as typeof import('../src/services/threadLedger');
  const row = (id: string) => ({ id, kind: 'direct_reply', entryKind: 'direct_reply', happenedAt: '2026-01-01T00:00:00Z', text: id, fullText: true, sourceMissing: false });
  expect(mergeThreadTimelinePages([
    { entries: [row('new'), row('middle')], nextKey: ['cursor'] },
    { entries: [row('middle'), row('old')], nextKey: null },
  ]).map((entry) => entry.id)).toEqual(['old', 'middle', 'new']);
});

test('read requests name the selected thread and never request a general session history', () => {
  const { threadListRequest, threadShowRequest, threadTimelineRequest } = require('../src/services/threadLedger') as typeof import('../src/services/threadLedger');
  expect(threadListRequest()).toEqual({ type: 'thread_ledger.thread.list', include_context: true });
  expect(threadShowRequest('thread-a')).toEqual({ type: 'thread_ledger.thread.show', thread_id: 'thread-a', include_context: true });
  expect(threadTimelineRequest('thread-a', ['cursor'])).toEqual({ type: 'thread_ledger.timeline', thread: 'thread-a', full: true, after_key: ['cursor'] });
  expect(() => threadTimelineRequest('')).toThrow();
});


test('the same subject ID on different streams stays distinct', () => {
  const page = decodeThreadTimeline({ ...pageEnvelope, entries: [
    { ...entryEnvelope, happened_at: '2026-01-01T00:00:00Z', subject_kind: 'publication', subject_id: 'same', subject_stream: 'example:a', opening_words: 'A' },
    { ...entryEnvelope, happened_at: '2026-01-01T00:00:00Z', subject_kind: 'publication', subject_id: 'same', subject_stream: 'example:b', opening_words: 'B' },
  ], next_key: ['2026-01-01T00:00:00Z', 'same', 'publication', 'example:b'] });
  expect(new Set(page.entries.map(entry => entry.id)).size).toBe(2);
});


test('cursor is the last raw source row, and an empty page ends pagination', () => {
  expect(decodeThreadTimeline({ ...pageEnvelope, entries: [], next_key: null }).nextKey).toBeNull();
  const entry = { ...entryEnvelope, happened_at: '2026-01-01T00:00:00Z', subject_id: 'one', subject_kind: 'publication', subject_stream: 'example:a' };
  expect(() => decodeThreadTimeline({ ...pageEnvelope, entries: [entry], next_key: ['wrong'] })).toThrow();
  expect(() => decodeThreadTimeline({ ...pageEnvelope, entries: [], next_key: ['stale'] })).toThrow();
});


test('list filing follows the returned context projection', () => {
  const thread = { thread_id: 'thread-a', title: 'Example', state: 'open' };
  expect(decodeThreadList({ type: 'thread_ledger.thread.list.ok', threads: [{ ...thread, filing: { home_lane: 'lane-synthetic' } }] })[0].lane).toBe('lane-synthetic');
  expect(decodeThreadList({ type: 'thread_ledger.thread.list.ok', threads: [thread] })[0].lane).toBeNull();
});

test('list and show reject unrelated response types even when fields resemble a thread', () => {
  expect(() => decodeThreadList({ type: 'thread_ledger.timeline.ok', threads: [] })).toThrow();
  expect(() => decodeThreadShow({ type: 'thread_ledger.thread.list.ok', thread_id: 'thread-a', title: 'Example' }, 'thread-a')).toThrow();
});


test('merged and unregistered show responses keep the original target and never authorize a retarget', () => {
  const merged = decodeThreadShow({ type: 'thread_ledger.thread.show.ok', thread_id: 'thread-a', title: 'Example', state: 'open', canonical_thread_id: 'thread-b', merged_into: 'thread-b', append_target: intent.expected_lead }, 'thread-a');
  expect(merged).toMatchObject({ id: 'thread-a', canonicalThreadId: 'thread-b', mergedInto: 'thread-b', appendTarget: null });
  const unregistered = decodeThreadShow({ type: 'thread_ledger.thread.show.ok', thread_id: 'thread-a', state: 'unregistered' }, 'thread-a');
  expect(unregistered).toMatchObject({ id: 'thread-a', state: 'unregistered', title: null, appendTarget: null });
});

test('lane inventory distinguishes no filing from missing or stale lane data', () => {
  const { resolveThreadLane } = require('../src/services/threadLedger') as typeof import('../src/services/threadLedger');
  const inventory = { lanes: [{ lane_id: 'lane-a', title: 'Projects' }] };
  expect(resolveThreadLane(null, null, false)).toEqual({ kind: 'none' });
  expect(resolveThreadLane('lane-a', inventory, true)).toEqual({ kind: 'resolved', laneId: 'lane-a', title: 'Projects' });
  expect(resolveThreadLane('lane-a', inventory, false)).toEqual({ kind: 'unavailable', laneId: 'lane-a' });
  expect(resolveThreadLane('lane-other', inventory, true)).toEqual({ kind: 'unavailable', laneId: 'lane-other' });
});

test('list retains the original and canonical identities without changing selection', () => {
  const rows = decodeThreadList({ type: 'thread_ledger.thread.list.ok', threads: [{ thread_id: 'thread-a', title: 'Example', state: 'open', canonical_thread_id: 'thread-b', merged_into: 'thread-b' }] });
  expect(rows[0]).toMatchObject({ id: 'thread-a', canonicalThreadId: 'thread-b', mergedInto: 'thread-b' });
});
