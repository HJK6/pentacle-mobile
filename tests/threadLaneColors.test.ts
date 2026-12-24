import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ThreadFilingReads, filingSequence, laneHue } from '../src/services/threadLaneColors';
import palette from '../src/services/lane_hues.json';
import type { ThreadOverview } from '../src/services/threadLedger';

const row = (sequence: unknown, home_lane: string | null = 'lane-a', color_key = 'cyan'): ThreadOverview => ({
  thread_id: 'thread-a', title: 'Conversation', canonical_thread_id: 'thread-a', merged_into: null, state: 'open',
  filing: { sequence, home_lane, color_key },
});
const inventory = { lanes: [{ lane_id: 'lane-a', title: 'Projects' }, { lane_id: 'lane-b', title: 'Projects' }] };

test('bundled palette bytes match the reviewed canonical public resource', () => {
  const bytes = readFileSync(require.resolve('../src/services/lane_hues.json'));
  expect(createHash('sha256').update(bytes).digest('hex')).toBe('ddb7671dd5e6b16592dfa63a359adc23b0a7d1dfa0a26c04ffbaa485eaa78ca5');
  expect(palette.version).toBe(1);
  expect(new Set(palette.palette.map(entry => entry.key)).size).toBe(16);
  for (const {key, hex} of palette.palette) expect(laneHue(row(1, 'lane-a', key).filing, inventory, true)).toBe(hex);
});

test('neutral resolution requires exact current lane identity and a valid filing', () => {
  expect(laneHue(undefined, inventory, true)).toBeUndefined();
  expect(laneHue(row(0, null, 'cyan').filing, inventory, true)).toBeUndefined();
  expect(laneHue(row(1, 'lane-b', 'chartreuse').filing, inventory, true)).toBe('#a4e444');
  expect(laneHue(row(1, 'lane-b').filing, {lanes: [inventory.lanes[0]]}, true)).toBeUndefined();
  expect(laneHue(row(1).filing, null, true)).toBeUndefined();
  expect(laneHue(row(1).filing, inventory, false)).toBeUndefined();
  expect(laneHue(row(1).filing, {lanes: [inventory.lanes[0], inventory.lanes[0]]}, true)).toBeUndefined();
  expect(filingSequence(row(0, null).filing)).toBe(0);
  expect(filingSequence(row(0).filing)).toBeUndefined();
  expect(filingSequence(row(1, ' ').filing)).toBeUndefined();
});

test('equal-sequence hue follows request order in both completion orders', () => {
  const reads = new ThreadFilingReads();
  const old = reads.beginList();
  const newer = reads.beginShow();
  reads.acceptShow('thread-a', newer, row(1, 'lane-a', 'chartreuse'));
  reads.acceptList(old, [row(1)]);
  expect(reads.filing('thread-a', 'show')?.color_key).toBe('chartreuse');
  const oldShow = reads.beginShow();
  const newList = reads.beginList();
  reads.acceptList(newList, [row(1, 'lane-a', 'mint')]);
  reads.acceptShow('thread-a', oldShow, row(1, 'lane-a', 'cyan'));
  expect(reads.filing('thread-a', 'show')?.color_key).toBe('mint');
  expect(reads.filing('thread-a', 'list')?.color_key).toBe('mint');
  const superseded = reads.beginList();
  const current = reads.beginList();
  expect(reads.acceptList(current, [row(1, 'lane-a', 'rose')])).toBe(true);
  expect(reads.acceptList(superseded, [row(2)])).toBe(false);
  expect(reads.filing('thread-a', 'show')?.color_key).toBe('rose');
  reads.acceptList(reads.beginList(), []);
  expect(reads.filing('thread-a', 'show')?.color_key).toBe('rose');
});

test('invalid or missing reads cannot erase a sequence bound or settle a same-sequence conflict', () => {
  const reads = new ThreadFilingReads();
  reads.acceptList(reads.beginList(), [row(4, 'lane-b')]);
  reads.acceptShow('thread-a', reads.beginShow(), row(4, 'lane-a'));
  expect(reads.filing('thread-a', 'show')).toBeUndefined();
  reads.acceptList(reads.beginList(), []);
  expect(reads.filing('thread-a', 'show')).toBeUndefined();
  reads.acceptList(reads.beginList(), [row('4', 'lane-a')]);
  expect(reads.filing('thread-a', 'show')).toBeUndefined();
  reads.acceptShow('thread-a', reads.beginShow(), row(3));
  expect(reads.filing('thread-a', 'show')).toBeUndefined();
  reads.acceptShow('thread-a', reads.beginShow(), row(4, 'lane-b'));
  reads.acceptList(reads.beginList(), [row(4, 'lane-b')]);
  expect(reads.filing('thread-a', 'show')).toBeUndefined();
  reads.acceptShow('thread-a', reads.beginShow(), row(5, 'lane-b'));
  reads.acceptList(reads.beginList(), [row(5, 'lane-b')]);
  expect(reads.filing('thread-a', 'show')?.home_lane).toBe('lane-b');
  reads.acceptList(reads.beginList(), [row(6, null, 'gray')]);
  expect(reads.filing('thread-a', 'show')).toBeUndefined();
  reads.invalidateShow('thread-a');
  reads.acceptShow('thread-a', reads.beginShow(), row(5, 'lane-b'));
  expect(reads.filing('thread-a', 'show')).toBeUndefined();
  reads.acceptShow('thread-a', reads.beginShow(), row(6, null, 'gray'));
  expect(reads.filing('thread-a', 'show')?.home_lane).toBeNull();
});


test('a contextual show cannot supply the filing of a different thread', () => {
  const reads = new ThreadFilingReads();
  reads.acceptShow('thread-b', reads.beginShow(), row(1));
  expect(reads.filing('thread-b', 'show')).toBeUndefined();
});


test('a filtered omission after failed authority cannot revive a previously painted detail', () => {
  const reads = new ThreadFilingReads();
  reads.acceptList(reads.beginList(), [row(1)]);
  reads.acceptShow('thread-a', reads.beginShow(), row(1));
  expect(reads.filing('thread-a', 'show')).toBeDefined();
  reads.failList(reads.beginList());
  expect(reads.filing('thread-a', 'show')).toBeUndefined();
  reads.acceptList(reads.beginList(), []);
  expect(reads.filing('thread-a', 'show')).toBeUndefined();
  reads.acceptShow('thread-a', reads.beginShow(), row(1));
  expect(reads.filing('thread-a', 'show')).toBeDefined();
});


test.each(['list', 'show'] as const)('same-source %s lane identity conflict stays neutral until a greater sequence', source => {
  const reads = new ThreadFilingReads();
  const accept = (value: ThreadOverview) => {
    if (source === 'list') reads.acceptList(reads.beginList(), [value]);
    else reads.acceptShow('thread-a', reads.beginShow(), value);
  };
  accept(row(1));
  accept(row(1, 'lane-a', 'rose'));
  expect(reads.filing('thread-a', source)?.color_key).toBe('rose');
  accept(row(1, 'lane-b', 'chartreuse'));
  expect(reads.filing('thread-a', source)).toBeUndefined();
  accept(row('1', 'lane-b'));
  accept(row(1, 'lane-a', 'mint'));
  expect(reads.filing('thread-a', source)).toBeUndefined();
  accept(row(2, 'lane-b', 'chartreuse'));
  expect(reads.filing('thread-a', source)?.color_key).toBe('chartreuse');
});

test('a kept filing holds until a read on this connection contradicts it', () => {
  const reads = new ThreadFilingReads();
  const kept = row(4).filing;
  expect(reads.supersedes('thread-a', kept)).toBe(false);
  expect(reads.supersedes('thread-a', row(undefined).filing)).toBe(true);
  expect(reads.supersedes('thread-a', undefined)).toBe(true);
  reads.acceptShow('thread-a', reads.beginShow(), row(3));
  expect(reads.supersedes('thread-a', kept)).toBe(false);
  reads.acceptShow('thread-a', reads.beginShow(), row(4));
  expect(reads.supersedes('thread-a', kept)).toBe(false);
  expect(reads.supersedes('thread-a', row(4, 'lane-b').filing)).toBe(true);
  reads.acceptShow('thread-a', reads.beginShow(), row(5));
  expect(reads.supersedes('thread-a', kept)).toBe(true);
});

test('a listed row settles on the verified filing with the highest sequence, or on none in a conflict', () => {
  const reads = new ThreadFilingReads();
  const own = row(4).filing;
  expect(reads.settled('thread-a', own)).toBe(own);
  expect(reads.settled('thread-a', undefined)).toBeUndefined();
  reads.acceptList(reads.beginList(), [row(5, 'lane-b', 'chartreuse')]);
  reads.acceptList(reads.beginList(), [row(4)]);
  expect(reads.settled('thread-a', own)).toMatchObject({ home_lane: 'lane-b', color_key: 'chartreuse', sequence: 5 });
  reads.acceptShow('thread-a', reads.beginShow(), row(6));
  expect(reads.settled('thread-a', own)).toMatchObject({ home_lane: 'lane-a', sequence: 6 });
  // A selection that must prove its show again does not take the lane from the row.
  reads.invalidateShow('thread-a');
  expect(reads.settled('thread-a', row(6).filing)).toEqual(row(6).filing);
  reads.acceptList(reads.beginList(), [row(6, 'lane-b')]);
  expect(reads.settled('thread-a', row(6).filing)).toBeUndefined();
});
