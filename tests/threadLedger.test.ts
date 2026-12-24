import { threadLaneLabel, threadListStatusFacts, threadMarks, threadOverviewViews } from '../src/services/threadViewModels';
import { decodeThreadList, decodeThreadShow, decodeThreadTimeline, decodeThreadAppend, decodeThreadAppendStatus, hasThreadAppendTarget, mergeThreadTimelinePages, resolveThreadLane, threadListRequest, threadShowRequest, threadTimelineRequest } from '../src/services/threadLedger';
import { withDeviceZone } from './helpers/deviceZone';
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
    { ...base, thread_id: 'a', canonical_thread_id: 'a', merged_into: null, filing: { home_lane: 'lane-a', color_key: 'gray' } },
    { ...base, thread_id: 'b', canonical_thread_id: 'b', merged_into: null, filing: { home_lane: null, color_key: 'gray' } },
    { ...base, thread_id: 'c', canonical_thread_id: 'c', merged_into: null, filing: undefined },
  ];
  const inventory = { lanes: [{ lane_id: 'lane-a', title: 'Projects' }] };
  const decorate = () => ({ color: '#aaa', lightColor: '#777' });
  const views = threadOverviewViews(overviews, inventory, true, decorate);
  expect(views.find((item) => item.id === 'a')?.lane).toBe('Projects');
  expect(views.find((item) => item.id === 'b')?.lane).toBeNull();
  expect(views.find((item) => item.id === 'c')?.lane).toBe('Lane unavailable');
  expect(['a', 'b', 'c'].map(id => views.find(item => item.id === id)?.laneTitle)).toEqual(['Projects', undefined, undefined]);
  expect(threadLaneLabel(overviews[0], inventory, false)).toBe('Lane unavailable');
  expect(threadLaneLabel(overviews[0], { lanes: [] }, true)).toBe('Lane unavailable');
});

test('chat links preserve exact text and mark the URL without trailing punctuation', () => {
  const { messageLinkNodes } = require('../src/services/messageLinks');
  const text = 'See https://example.test/a?q=1,\nthen (https://example.test/b).';
  const nodes = messageLinkNodes(text);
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

test('overview preserves the row while treating malformed attention and progress as unknown', () => {
  const row = wire.list.threads[0];
  const decoded = decodeThreadList({ ...wire.list, threads: [
    { ...row, waiting: true, status_preview: 'Newest progress' },
    { ...row, thread_id: 'older', canonical_thread_id: 'older', merged_into: null, waiting: null, status_preview: { text: 'Bad' } },
    { ...row, thread_id: 'invalid', canonical_thread_id: 'invalid', merged_into: null, waiting: 'true', status_preview: ' ' },
  ] })!;
  expect(decoded.threads).toHaveLength(3);
  const views = threadOverviewViews(decoded.threads, null, false, () => ({color: 'gray', lightColor: 'gray'}));
  expect(views.find(x => x.id === row.thread_id)).toMatchObject({ waiting: true, preview: 'Newest progress' });
  expect(views.find(x => x.id === 'older')).toMatchObject({ waiting: null, preview: '' });
  expect(views.find(x => x.id === 'invalid')).toMatchObject({ waiting: null, preview: '' });
});

test('a preview shows a full UTC time in the device zone and leaves a bare clock or an undated row as written', () => {
  const preview = (status_preview: string, last_visible_at: unknown = '2026-12-23T23:45:00Z') =>
    threadListStatusFacts({ ...wire.list.threads[0], status_preview, last_visible_at }).preview;
  const full = "Tonight's build lands at 2026-12-24T04:00Z";
  withDeviceZone('America/Chicago', () => {
    expect(preview(full)).toBe("Tonight's build lands at Wed, Dec 23, 10:00 PM CST");
    expect(preview('Build lands at 04:00 UTC')).toBe('Build lands at 04:00 UTC');
    for (const missing of [null, 'not a time']) expect(preview(full, missing)).toBe(full);
  });
  withDeviceZone('Asia/Kolkata', () => expect(preview(full)).toBe("Tonight's build lands at Thu, Dec 24, 9:30 AM GMT+5:30"));
});

test.each(['default', 'open-attention', 'unknown-attention', 'older-service', 'malformed-client-input'])('projects service fixture %s without losing authorized rows', fixture => {
  const raw = require(`./fixtures/thread-list/${fixture}.json`);
  const list = decodeThreadList(raw)!;
  expect(list.threads).toHaveLength(raw.threads.length);
  const inventory = { lanes: [{ lane_id: 'wl-a', title: 'Same name' }, { lane_id: 'wl-b', title: 'Same name' }] };
  const views = threadOverviewViews(list.threads, inventory, true, () => ({ color: 'gray', lightColor: 'gray' }));
  expect(views).toHaveLength(raw.threads.length);
  if (fixture === 'unknown-attention') expect(views.every(row => row.waiting === null)).toBe(true);
  if (fixture === 'older-service' || fixture === 'malformed-client-input') expect(views.every(row => row.preview === '')).toBe(true);
  if (fixture === 'open-attention') {
    expect(views.filter(row => row.waiting === true)).toHaveLength(1);
    expect(views.find(row => row.id.endsWith('a'.repeat(32)))?.preview).toBe(raw.threads[0].status_preview);
    expect(views.filter(row => row.lane === 'Same name').map(row => row.laneId)).toEqual(expect.arrayContaining(['wl-a', 'wl-b']));
  }
});


test('selectable browse omits merged identities without changing legacy inventory', () => {
  const rows = decodeThreadList(wire.list)!.threads;
  const decorate = () => ({color: 'gray', lightColor: 'gray'});
  expect(threadOverviewViews(rows, null, false, decorate)).toHaveLength(2);
  expect(threadOverviewViews(rows, null, false, decorate, true)).toHaveLength(1);
});

test('malformed optional activity cannot remove an authorized list row or become a fabricated clock', () => {
  const source = wire.list.threads[0];
  const raw = [17, 'not-a-date', null, '2026-12-23T06:00:00Z'].map((last_visible_at, index) => ({
    ...source, thread_id: `activity-${index}`, canonical_thread_id: `activity-${index}`, merged_into: null, last_visible_at,
  }));
  const decoded = decodeThreadList({ ...wire.list, threads: raw })!;
  expect(decoded.threads).toHaveLength(4);
  expect(decoded.threads.map(row => row.last_visible_at)).toEqual([undefined, undefined, null, '2026-12-23T06:00:00Z']);
  const views = threadOverviewViews(decoded.threads, null, false, () => ({ color: 'gray', lightColor: 'gray' }));
  expect(views.find(row => row.id === 'activity-0')?.activity).toBe('');
  expect(views.find(row => row.id === 'activity-1')?.activity).toBe('');
  expect(views.find(row => row.id === 'activity-3')?.activity).toBe('2026-12-23T06:00:00Z');
});
