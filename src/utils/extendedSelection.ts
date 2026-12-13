// Ends of a selection across messages (spec rule 2) and what keeps or clears it when the
// transcript data changes (rule 7). Rows are in transcript order, oldest loaded row first,
// each with the blocks rowSelectionBlocks gives it; offsets are UTF-16.
import type { SelectionRow } from './selectionCopyText';

// The text before the offset is kept so a change to it can be told from an append.
export type SelectionEnd = { rowId: string; blockId: string; offset: number; rowPosition: number; blockPosition: number; textBefore: string };
export type ExtendedSelection = { start: SelectionEnd; end: SelectionEnd };
export type SelectionClearReason = 'row_removed' | 'row_moved' | 'block_changed' | 'text_changed';

export function selectionEnd(rows: SelectionRow[], rowId: string, blockId: string, offset: number): SelectionEnd | null {
  const rowPosition = rows.findIndex((row) => row.rowId === rowId);
  if (rowPosition < 0) return null;
  const blockPosition = rows[rowPosition].blocks.findIndex((block) => block.blockId === blockId);
  if (blockPosition < 0) return null;
  const text = rows[rowPosition].blocks[blockPosition].text;
  if (!Number.isInteger(offset) || offset < 0 || offset > text.length) return null;
  return { rowId, blockId, offset, rowPosition, blockPosition, textBefore: text.slice(0, offset) };
}

// Order by row position, block position and offset; neither end's view needs to be mounted.
export function compareSelectionEnds(a: SelectionEnd, b: SelectionEnd): number {
  return a.rowPosition - b.rowPosition || a.blockPosition - b.blockPosition || a.offset - b.offset;
}

// The two ends in reading order, or null when they meet (nothing selected).
export function extendedSelection(a: SelectionEnd, b: SelectionEnd): ExtendedSelection | null {
  const order = compareSelectionEnds(a, b);
  if (order === 0) return null;
  return order < 0 ? { start: a, end: b } : { start: b, end: a };
}

function endChange(rows: SelectionRow[], end: SelectionEnd): SelectionClearReason | null {
  const rowPosition = rows.findIndex((row) => row.rowId === end.rowId);
  if (rowPosition < 0) return 'row_removed';
  if (rowPosition !== end.rowPosition) return 'row_moved';
  const block = rows[rowPosition].blocks[end.blockPosition];
  if (!block || block.blockId !== end.blockId) return 'block_changed';
  if (block.text.slice(0, end.offset) !== end.textBefore) return 'text_changed';
  return null;
}

// Why new transcript data clears the selection, or null when it is kept: appended text,
// new rows after the oldest, a reload with the same rows, and changes that touch no data
// (scrolling, a row leaving the render window, theme, font size, keyboard) all keep it.
export function selectionClearReason(selection: ExtendedSelection, rows: SelectionRow[]): SelectionClearReason | null {
  return endChange(rows, selection.start) ?? endChange(rows, selection.end);
}
