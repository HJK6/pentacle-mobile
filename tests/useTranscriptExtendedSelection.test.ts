// The JavaScript side of a selection across messages: the ends the native host reports, the
// clear request on data changes (rule 7) and composer focus, copy (rule 6) and telemetry.
import { act, renderHook } from '@testing-library/react-native';

import { useTranscriptExtendedSelection } from '../src/hooks/useTranscriptExtendedSelection';
import type { SelectionRow } from '../src/utils/selectionCopyText';

const mockSetStringAsync = jest.fn((_text: string) => Promise.resolve(true));
const mockLogTelemetry = jest.fn();
jest.mock('expo-clipboard', () => ({ setStringAsync: (text: string) => mockSetStringAsync(text) }));
jest.mock('pentacle-chat-core', () => ({ ...jest.requireActual('pentacle-chat-core'), logTelemetry: (...args: unknown[]) => mockLogTelemetry(...args) }));

const rows: SelectionRow[] = [
  { rowId: '11', blocks: [{ blockId: 'user-body', text: 'Ruby question ends with orchid words', joinBefore: '\n\n' }] },
  { rowId: '12', blocks: [{ blockId: 'text-0:group-0-0', text: 'Sapphire answer begins with lilac words.', joinBefore: '\n\n' }] },
];
const ends = { start_row_id: '11', start_block_id: 'user-body', start_offset: 24, end_row_id: '12', end_block_id: 'text-0:group-0-0', end_offset: 33 };
const extended = { active: true as const, phase: 'takeover_end', ...ends, start_mounted: true, end_mounted: false };
const event = <T,>(nativeEvent: T) => ({ nativeEvent }) as any;
const logged = (name: string) => mockLogTelemetry.mock.calls.filter(([eventName]) => eventName === name).map(([, data]) => data);

beforeEach(() => {
  mockSetStringAsync.mockClear();
  mockLogTelemetry.mockClear();
});

test('an extended selection is logged with its ends and mounted flags', () => {
  const { result } = renderHook(() => useTranscriptExtendedSelection(rows));
  act(() => result.current.onExtendedSelection(event(extended)));
  expect(logged('chat:message_selection_extended')).toEqual([expect.objectContaining({ ...ends, active: true, start_mounted: true, end_mounted: false })]);
  act(() => result.current.onExtendedSelection(event({ active: false })));
  expect(logged('chat:message_selection_extended')[1]).toEqual(expect.objectContaining({ active: false }));
});

test('copy composes the text from the transcript data, writes it and logs rows, blocks and length', async () => {
  const { result } = renderHook(() => useTranscriptExtendedSelection(rows));
  await act(async () => result.current.onExtendedSelectionCopy(event(ends)));
  const text = 'orchid words\n\nSapphire answer begins with lilac';
  expect(mockSetStringAsync).toHaveBeenCalledWith(text);
  expect(logged('chat:message_selection_copied')).toEqual([expect.objectContaining({ rows: 2, blocks: 2, length: text.length })]);
});

test('copy of ends that are no longer in the data writes nothing', async () => {
  const { result } = renderHook(() => useTranscriptExtendedSelection(rows));
  await act(async () => result.current.onExtendedSelectionCopy(event({ ...ends, start_row_id: 'gone' })));
  expect(mockSetStringAsync).not.toHaveBeenCalled();
});

test('a data change that moves an end asks the host to clear; an append keeps it', () => {
  const { result, rerender } = renderHook<ReturnType<typeof useTranscriptExtendedSelection>, { data: SelectionRow[] }>(
    ({ data }) => useTranscriptExtendedSelection(data), { initialProps: { data: rows } });
  act(() => result.current.onExtendedSelection(event(extended)));
  rerender({ data: [...rows, { rowId: '13', blocks: [{ blockId: 'user-body', text: 'Newer', joinBefore: '\n\n' }] }] });
  expect(result.current.clearRequest).toBe(0);
  rerender({ data: [{ rowId: '10', blocks: [] }, ...rows] });
  expect(result.current.clearRequest).toBe(1);
  // Cleared once; later changes ask nothing more.
  rerender({ data: rows });
  expect(result.current.clearRequest).toBe(1);
});

test('composer focus clears an extended selection, and only when there is one', () => {
  const { result } = renderHook(() => useTranscriptExtendedSelection(rows));
  act(() => result.current.clear());
  expect(result.current.clearRequest).toBe(0);
  act(() => result.current.onExtendedSelection(event(extended)));
  act(() => result.current.clear());
  expect(result.current.clearRequest).toBe(1);
});

test('a changed local clock invalidates old offsets before a queued copy can use them', async () => {
  const localized = (text: string) => [{ rowId: '11', blocks: [{ blockId: 'user-body', text, joinBefore: '' }] }];
  const { result, rerender } = renderHook(({ text }: { text: string }) => useTranscriptExtendedSelection(localized(text)),
    { initialProps: { text: 'At 10:00 PM CST today' } });
  const range = { ...extended, start_offset: 3, end_row_id: '11', end_block_id: 'user-body', end_offset: 15 };
  act(() => result.current.onExtendedSelection(event(range)));
  rerender({ text: 'At 8:00 PM PST today' });
  expect(result.current.clearRequest).toBe(1);
  await act(async () => result.current.onExtendedSelectionCopy(event(range)));
  expect(mockSetStringAsync).not.toHaveBeenCalled();
  const next = { ...range, end_offset: 14 };
  act(() => result.current.onExtendedSelection(event(next)));
  await act(async () => result.current.onExtendedSelectionCopy(event(next)));
  expect(mockSetStringAsync).toHaveBeenCalledWith('8:00 PM PST');
});
