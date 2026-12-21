import { threadLaneLabel, threadMarks, threadOverviewViews } from '../src/services/threadViewModels';
import { decodeThreadList, decodeThreadShow, decodeThreadTimeline, decodeThreadAppend, decodeThreadAppendStatus, hasThreadAppendTarget, mergeThreadTimelinePages, resolveThreadLane, threadListRequest, threadShowRequest, threadTimelineRequest } from '../src/services/threadLedger';
const wire = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');

test('shared decoder preserves original IDs, state, merge link and stale write guard', () => {
  const list = decodeThreadList(wire.list)!;
  expect(list.threads).toHaveLength(2);
  expect(list.threads[1]).toMatchObject({ thread_id: wire.list.threads[1].thread_id, canonical_thread_id: wire.list.threads[0].thread_id, merged_into: wire.list.threads[0].thread_id, state: 'finished' });
  const show = decodeThreadShow(wire.show, wire.show.thread_id)!;
  expect(hasThreadAppendTarget(show, show.thread_id, true)).toBe(true);
  expect(hasThreadAppendTarget(decodeThreadShow(wire.stale_show, show.thread_id), show.thread_id, true)).toBe(false);
  expect(hasThreadAppendTarget(show, show.thread_id, false)).toBe(false);
  expect(decodeThreadShow({ type: 'thread_ledger.thread.show.ok', thread_id: show.thread_id, state: 'unregistered' }, show.thread_id)).toBeNull();
});

test('shared timeline retains six rows, source pointers, author, full text and raw last-row cursor', () => {
  const page = decodeThreadTimeline(wire.timeline)!;
  expect(page.entries).toHaveLength(6);
  expect(page.entries[0]).toMatchObject({ author: wire.timeline.entries[0].author, pointer: wire.timeline.entries[0].pointer, request_id: wire.timeline.entries[0].request_id, text: wire.timeline.entries[0].text });
  expect(page.entries[1].text).toBe('Please follow up\nwith both checks.');
  expect(page.next_key).toEqual(wire.timeline.next_key);
  expect(mergeThreadTimelinePages([page])[0]).toEqual(page.entries[5]);
  expect(decodeThreadTimeline({ ...wire.timeline, next_key: ['wrong'] })).toBeNull();
});

test('shared v1 decoder verifies both correlation IDs and pinned dispatch', () => {
  const id = wire.append_request.thread_id, original = wire.append_request.request_id;
  expect(decodeThreadAppend(wire.append, id, original)?.state).toBe('admitted');
  expect(decodeThreadAppendStatus(wire.status, id, wire.status.request_id, original, wire.status.dispatch_id)?.state).toBe('answered');
  expect(decodeThreadAppendStatus({ ...wire.status, dispatch_id: 'other' }, id, wire.status.request_id, original, wire.status.dispatch_id)).toBeNull();
});

test('read requests name the selected thread and request batched overview', () => {
  expect(threadListRequest()).toEqual({ type: 'thread_ledger.thread.list', include_context: true, overview: true });
  expect(threadShowRequest('thread-a')).toEqual({ type: 'thread_ledger.thread.show', thread_id: 'thread-a', include_context: true, append_protocol: 'composite_v2' });
  expect(threadTimelineRequest('thread-a', ['cursor'])).toEqual({ type: 'thread_ledger.timeline', thread: 'thread-a', full: true, after_key: ['cursor'] });
  expect(() => threadTimelineRequest('')).toThrow();
});

test('lane inventory distinguishes no filing from missing or stale data', () => {
  const inventory = { lanes: [{ lane_id: 'lane-a', title: 'Projects' }] };
  expect(resolveThreadLane(null, null, false)).toEqual({ kind: 'none' });
  expect(resolveThreadLane('lane-a', inventory, true)).toEqual({ kind: 'resolved', laneId: 'lane-a', title: 'Projects' });
  expect(resolveThreadLane('lane-a', inventory, false)).toEqual({ kind: 'unavailable', laneId: 'lane-a' });
  expect(resolveThreadLane('lane-other', inventory, true)).toEqual({ kind: 'unavailable', laneId: 'lane-other' });
});


test('overview list resolves only current authorized lane titles and keeps missing filing unknown', () => {
  const list = decodeThreadList(wire.list)!;
  const base = list.threads[0];
  const overviews = [
    { ...base, thread_id: 'a', filing: { home_lane: 'lane-a', color_key: 'gray' } },
    { ...base, thread_id: 'b', filing: { home_lane: null, color_key: 'gray' } },
    { ...base, thread_id: 'c', filing: undefined },
  ];
  const inventory = { lanes: [{ lane_id: 'lane-a', title: 'Projects' }] };
  const decorate = () => ({ color: '#aaa', lightColor: '#777' });
  const views = threadOverviewViews(overviews, inventory, true, decorate);
  expect(views.find((item) => item.id === 'a')?.lane).toBe('Projects');
  expect(views.find((item) => item.id === 'b')?.lane).toBeNull();
  expect(views.find((item) => item.id === 'c')?.lane).toBe('Lane unavailable');
  expect(threadLaneLabel(overviews[0], inventory, false)).toBe('Lane unavailable');
  expect(threadLaneLabel(overviews[0], { lanes: [] }, true)).toBe('Lane unavailable');
});

test('literal thread links preserve exact text and mark the URL without trailing punctuation', () => {
  const { threadLiteralLinkNodes } = require('../src/services/threadLiteralLinks');
  const text = 'See https://example.test/a?q=1,\nthen (https://example.test/b).';
  const nodes = threadLiteralLinkNodes(text);
  const flat = nodes.map((node: any) => node.type === 'link' ? node.children.map((part: any) => part.value).join('') : node.value).join('');
  expect(flat).toBe(text);
  expect(nodes.filter((node: any) => node.type === 'link').map((node: any) => node.href)).toEqual(['https://example.test/a?q=1', 'https://example.test/b']);
});


test('thread marks stay distinct through collisions and activity reordering', () => {
  const ids = Array.from({ length: 128 }, (_, i) => 'thread-' + i);
  const marks = threadMarks(ids);
  expect(new Set(marks.values()).size).toBe(ids.length);
  expect(threadMarks([...ids].reverse())).toEqual(marks);
});
