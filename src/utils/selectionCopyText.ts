// Plain text of a selection across transcript rows (spec rule 6). Rows are in transcript
// order, oldest first, each with the blocks rowSelectionBlocks gives it; offsets are UTF-16.

export type SelectionBlock = { blockId: string; text: string; joinBefore: string };
export type SelectionRow = { rowId: string; blocks: SelectionBlock[] };
export type SelectionEndRef = { rowId: string; blockId: string; offset: number };
export type SelectionCopy = { text: string; rows: number; blocks: number };

type Flat = SelectionBlock & { rowId: string };

export function composeSelectionCopy(rows: SelectionRow[], start: SelectionEndRef, end: SelectionEndRef): SelectionCopy | null {
  const flat: Flat[] = rows.flatMap((row) => row.blocks.map((block) => ({ ...block, rowId: row.rowId })));
  const find = (ref: SelectionEndRef) => flat.findIndex((block) => block.rowId === ref.rowId && block.blockId === ref.blockId);
  let first = find(start);
  let last = find(end);
  if (first < 0 || last < 0) return null;
  let from = Math.max(0, Math.min(start.offset, flat[first].text.length));
  let to = Math.max(0, Math.min(end.offset, flat[last].text.length));
  // A start at the end of a block is the start of the next one; an end at offset 0 is the
  // end of the previous one.
  while (first < last && from >= flat[first].text.length) { first += 1; from = 0; }
  while (last > first && to === 0) { last -= 1; to = flat[last].text.length; }
  if (first > last || (first === last && from >= to)) return null;

  const part = (index: number) => flat[index].text.slice(index === first ? from : 0, index === last ? to : undefined);
  // An empty cell between two selected cells of one table row keeps its tab.
  const keepsTab = (index: number, previous: number) => {
    if (previous < 0 || flat[index].joinBefore !== '\t') return false;
    for (let at = previous + 1; at <= index; at += 1) if (flat[at].joinBefore !== '\t') return false;
    for (let at = index + 1; at <= last && flat[at].joinBefore === '\t'; at += 1) if (part(at)) return true;
    return false;
  };

  let text = '';
  let previous = -1;
  let blocks = 0;
  const rowIds = new Set<string>();
  for (let index = first; index <= last; index += 1) {
    const selected = part(index);
    if (!selected) {
      if (keepsTab(index, previous)) text += '\t';
      continue;
    }
    if (previous >= 0) text += flat[index].joinBefore;
    text += selected;
    previous = index;
    blocks += 1;
    rowIds.add(flat[index].rowId);
  }
  return { text, rows: rowIds.size, blocks };
}
