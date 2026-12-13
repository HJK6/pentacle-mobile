// Selection across messages: ends by row, block and offset (spec rule 2) and what keeps or
// clears a selection when the transcript data changes (rule 7).
import { compareSelectionEnds, extendedSelection, selectionClearReason, selectionEnd, type ExtendedSelection } from '../src/utils/extendedSelection';
import type { SelectionRow } from '../src/utils/selectionCopyText';

const rows = (): SelectionRow[] => [
  { rowId: '11', blocks: [{ blockId: 'user-body', text: 'Ruby question ends with orchid words', joinBefore: '\n\n' }] },
  { rowId: 'card', blocks: [] },
  { rowId: '12', blocks: [
    { blockId: 'text-0:group-0-0', text: 'Sapphire answer begins with lilac words.', joinBefore: '\n\n' },
    { blockId: 'text-0:pre-1', text: 'middle code line', joinBefore: '\n' },
  ] },
];
const select = (data: SelectionRow[]): ExtendedSelection =>
  extendedSelection(selectionEnd(data, '12', 'text-0:group-0-0', 33)!, selectionEnd(data, '11', 'user-body', 24)!)!;
const withRow = (data: SelectionRow[], rowId: string, change: (row: SelectionRow) => SelectionRow) =>
  data.map((row) => row.rowId === rowId ? change(row) : row);

describe('ends', () => {
  test('an end keeps its row and block positions and the text before its offset', () => {
    expect(selectionEnd(rows(), '12', 'text-0:pre-1', 6)).toEqual({ rowId: '12', blockId: 'text-0:pre-1', offset: 6, rowPosition: 2, blockPosition: 1, textBefore: 'middle' });
  });

  test('an unknown row or block, or an offset outside the text, is not an end', () => {
    expect(selectionEnd(rows(), 'gone', 'user-body', 0)).toBeNull();
    expect(selectionEnd(rows(), '11', 'text-0:pre-1', 0)).toBeNull();
    expect(selectionEnd(rows(), '11', 'user-body', 37)).toBeNull();
    expect(selectionEnd(rows(), '11', 'user-body', -1)).toBeNull();
  });

  test('ends order by row position, block position and offset, whichever end was dragged', () => {
    const data = rows();
    const a = selectionEnd(data, '11', 'user-body', 30)!;
    const b = selectionEnd(data, '12', 'text-0:group-0-0', 2)!;
    const c = selectionEnd(data, '12', 'text-0:pre-1', 0)!;
    expect([c, b, a].sort(compareSelectionEnds)).toEqual([a, b, c]);
    expect(select(data).start.rowId).toBe('11');
    expect(select(data).end.rowId).toBe('12');
  });

  test('two ends at the same place select nothing', () => {
    const end = selectionEnd(rows(), '11', 'user-body', 4)!;
    expect(extendedSelection(end, { ...end })).toBeNull();
  });
});

describe('kept', () => {
  test('the same data, or a reload that keeps ids, positions and texts', () => {
    const selection = select(rows());
    expect(selectionClearReason(selection, rows())).toBeNull();
  });

  test('text appended to a selected block', () => {
    const selection = select(rows());
    const grown = withRow(rows(), '11', (row) => ({ ...row, blocks: [{ ...row.blocks[0], text: `${row.blocks[0].text} and more` }] }));
    expect(selectionClearReason(selection, grown)).toBeNull();
  });

  test('a new block appended to a selected message and new rows after the oldest', () => {
    const selection = select(rows());
    const appended = withRow(rows(), '12', (row) => ({ ...row, blocks: [...row.blocks, { blockId: 'text-1:group-0-0', text: 'More', joinBefore: '\n' }] }));
    expect(selectionClearReason(selection, [...appended, { rowId: '13', blocks: [{ blockId: 'user-body', text: 'Newer', joinBefore: '\n\n' }] }])).toBeNull();
  });
});

describe('cleared', () => {
  test('a replaced row id (an optimistic id replaced, or a deleted row)', () => {
    const selection = select(rows());
    expect(selectionClearReason(selection, withRow(rows(), '11', (row) => ({ ...row, rowId: 'server-11' })))).toBe('row_removed');
  });

  test('a moved row (older history loaded before it)', () => {
    const selection = select(rows());
    expect(selectionClearReason(selection, [{ rowId: '10', blocks: [] }, ...rows()])).toBe('row_moved');
  });

  test('a reparsed block (a streaming row whose block id or position changed)', () => {
    const selection = select(rows());
    const reparsed = withRow(rows(), '12', (row) => ({ ...row, blocks: [{ ...row.blocks[0], blockId: 'text-0:pre-0' }, row.blocks[1]] }));
    expect(selectionClearReason(selection, reparsed)).toBe('block_changed');
    const shifted = withRow(rows(), '12', (row) => ({ ...row, blocks: [{ blockId: 'text-0:pre-0', text: 'new code', joinBefore: '\n\n' }, ...row.blocks] }));
    expect(selectionClearReason(selection, shifted)).toBe('block_changed');
  });

  test('a change of the text before an offset', () => {
    const selection = select(rows());
    const edited = withRow(rows(), '12', (row) => ({ ...row, blocks: [{ ...row.blocks[0], text: 'Sapphire reply begins with lilac words.' }, row.blocks[1]] }));
    expect(selectionClearReason(selection, edited)).toBe('text_changed');
    const shortened = withRow(rows(), '12', (row) => ({ ...row, blocks: [{ ...row.blocks[0], text: 'Sapphire' }, row.blocks[1]] }));
    expect(selectionClearReason(selection, shortened)).toBe('text_changed');
  });
});
