// Selection across messages (spec rule 1 and rule 6): the blocks of a row that take part,
// and the plain text a copy of an extended selection gives.
import React from 'react';
import { render } from '@testing-library/react-native';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { buildPentacleQuestionAnswerText, interpretPentacleEvent, type PentacleEvent } from 'pentacle-chat-core';

import { rowSelectionBlocks, TranscriptRow, transcriptRowKind, transcriptSelectionRows } from '../app/pentacle/session/[streamId]';
import { TranscriptSelectionHost } from '../src/components/MessageSelectableText';
import { composeSelectionCopy, type SelectionRow } from '../src/utils/selectionCopyText';

// The UIKit boundary as a host component, so the mounted native text views can be read.
jest.mock('../modules/pentacle-message-text', () => ({ __esModule: true, default: 'MessageTextNativeBoundary', selectionHostView: () => 'SelectionHostBoundary' }));
jest.mock('pentacle-chat-core', () => {
  const actual = jest.requireActual('pentacle-chat-core');
  const paragraph = (value: string) => ({ type: 'paragraph', children: [{ type: 'text', value }] });
  return { ...actual, parseMarkdown: (text: string) => text === '__QUOTE_TOKEN_FIXTURE__'
    ? [paragraph('Alpha'), { type: 'blockquote', children: [{ type: 'text', value: 'quoted' }] }, paragraph('Omega')]
    : actual.parseMarkdown(text) };
});

const chrome = { header: '#102a4a', accent: '#4da3ff', surface: '#0c1827', border: '#2f6ca5', title: 'Host' };
const assistant = (text: string, extra: object = {}) => ({ id: '8', timestampLabel: '', label: 'Claude', tone: 'assistant', provider: 'claude',
  source: 'claude-jsonl', text, kind: 'ASSIST', isUser: false, eventCase: 'assistant-message', displayRule: 'bubble:assistant', ...extra }) as any;
const user = (text: string, extra: object = {}) => ({ id: '7', timestampLabel: '', label: 'You', tone: 'user', provider: 'claude',
  text, kind: 'USER', isUser: true, eventCase: 'user-message', displayRule: 'bubble:user', ...extra }) as any;

// Native text views with an explicit block id, in mount order: [blockId, text].
function mounted(item: any): [string, string][] {
  const view = render(<TranscriptRow item={item} chrome={chrome} />);
  return view.UNSAFE_queryAllByType('MessageTextNativeBoundary' as any)
    .map(node => [String(node.props.contentIdentity).slice(item.id.length + 1), node.props.runs.map((run: { text: string }) => run.text).join('')] as [string, string])
    // useId gives generated ids («r1» or :r1:) to views without a block id.
    .filter(([blockId]) => !/[«»]|^:r/.test(blockId));
}
const listed = (item: any) => rowSelectionBlocks(item).map(block => [block.blockId, block.text]);

const RICH = 'Alpha para\n\n- one\n- two\n\n```text\nline one\n```\n\n```\n```\n\n| a | b | c |\n| --- | --- | --- |\n| 1 |  | 3 |\n\nOmega para';
const ANSWER = buildPentacleQuestionAnswerText({
  question: { header: 'Deploy', prompt: 'Choose a deployment target:', options: [{ index: 1, label: 'hostc' }, { index: 2, label: 'hosta' }] },
  answers: [{ selectedOptionLabel: 'hostc', note: 'Use the controller.' }],
});

describe('rowSelectionBlocks equals the mounted native text views', () => {
  const fence = ['```', 'sort jars --by colour', '```'].join('\n');
  test.each([fence, 'Please run this:\n\n' + fence + '\n\nThen tell me how it went.'])(
    'sent code scrolls sideways without growing the bubble vertically (%#)', text => {
      const view = render(<TranscriptRow item={user(text)} chrome={chrome} />);
      const scroll = view.UNSAFE_getByType(ScrollView);
      expect(scroll.props.horizontal).toBe(true);
      expect(StyleSheet.flatten(scroll.props.style)?.flexGrow).toBe(0);
    },
  );

  test.each(['ASSIST', 'USER'])('%s retains fenced code in its own selectable block', kind => {
    const code = '  <b>literal</b>\n\n  Working (3s)\n| a | b |\n|---|---|\n| longer | value |';
    const text = ['Sample', '```html', code, '```', 'End'].join('\n');
    const message = interpretPentacleEvent({ kind, text, provider: 'codex' } as PentacleEvent);
    const item = kind === 'USER' ? user(message.text) : assistant(message.text, { source: '' });
    expect(mounted(item).map(([, value]) => value)).toEqual(['Sample', code, 'End']);
    expect(listed(item)).toEqual(mounted(item));
  });

  test.each([
    ['user message', user('Ruby question ends with orchid words')],
    ['assistant prose, list, code, empty code, table with an empty cell', assistant(RICH)],
    ['assistant block quote', assistant('__QUOTE_TOKEN_FIXTURE__')],
  ])('%s', (_, item) => {
    expect(listed(item).length).toBeGreaterThan(0);
    expect(listed(item)).toEqual(mounted(item));
  });

  test.each([
    ['answered-question user row', user(ANSWER)],
    ['photo-only user row', user('', { attachments: [{ key: 'k', mime: 'image/png' }] })],
    ['agent bubble', assistant('Peer note text', { displayRule: 'bubble:agent', tone: 'agent' })],
    ['edit card', assistant('Edited src/app.ts (+2 -1)\n--- a\n+++ b')],
    ['tool row', assistant('tool output text', { kind: 'TOOL_RESULT', displayRule: 'activity:tool-output', tone: 'tool' })],
  ])('%s gives an empty list', (_, item) => {
    expect(rowSelectionBlocks(item)).toEqual([]);
    expect(mounted(item)).toEqual([]);
  });

  test('the assistant blocks keep reading order, the code text and the join of each block', () => {
    const blocks = rowSelectionBlocks(assistant(RICH));
    expect(blocks.map(block => [block.text, block.joinBefore])).toEqual([
      ['Alpha para\n◦\tone\n◦\ttwo', '\n\n'],
      ['line one', '\n'],
      [' ', '\n'],
      ['a', '\n'], ['b', '\t'], ['c', '\t'],
      ['1', '\n'], ['', '\t'], ['3', '\t'],
      ['Omega para', '\n'],
    ]);
  });

  test('the row kind names every branch TranscriptRow draws', () => {
    expect(transcriptRowKind(user('x'))).toBe('user');
    expect(transcriptRowKind(assistant('x'))).toBe('assistant');
    expect(transcriptRowKind(assistant('x', { displayRule: 'bubble:agent' }))).toBe('agent');
    expect(transcriptRowKind(assistant('x', { laneUpdate: {} }))).toBe('lane-update');
    expect(transcriptRowKind(assistant('x', { displayRule: 'terminal:divider' }))).toBe('divider');
    expect(transcriptRowKind(assistant('x', { displayRule: 'terminal:divider' }), false)).toBe('hidden');
    expect(transcriptRowKind(assistant('x', { displayRule: 'activity:turn-summary' }))).toBe('turn-summary');
    expect(transcriptRowKind(assistant('x', { displayRule: 'system:compacted' }))).toBe('compacted');
    expect(transcriptRowKind(assistant('x', { disclosure: { mode: 'collapsed-preview' }, tone: 'tool' }))).toBe('tool-preview');
    expect(transcriptRowKind(assistant('x', { kind: 'TOOL_RESULT' }))).toBe('tool-result');
    expect(transcriptRowKind(assistant('x', { displayRule: 'activity:code-block' }))).toBe('code-row');
    expect(transcriptRowKind(assistant('x', { displayRule: 'activity:tool-batch' }))).toBe('tool-batch');
    expect(transcriptRowKind(assistant('x', { displayRule: 'activity:thinking' }))).toBe('activity');
  });
});

describe('composeSelectionCopy', () => {
  const rows: SelectionRow[] = [
    { rowId: 'u', blocks: [{ blockId: 'user-body', text: 'Ruby question ends with orchid words', joinBefore: '\n\n' }] },
    { rowId: 'card', blocks: [] },
    { rowId: 'a', blocks: [
      { blockId: 'p', text: 'Alpha para\n◦\tone', joinBefore: '\n\n' },
      { blockId: 'code', text: 'line one', joinBefore: '\n' },
      { blockId: 'c0', text: 'a', joinBefore: '\n' }, { blockId: 'c1', text: '', joinBefore: '\t' }, { blockId: 'c2', text: 'c', joinBefore: '\t' },
    ] },
    { rowId: 't', blocks: [{ blockId: 'tail', text: 'Tail reply', joinBefore: '\n\n' }] },
  ];
  const at = (rowId: string, blockId: string, offset: number) => ({ rowId, blockId, offset });

  test('one block', () => {
    expect(composeSelectionCopy(rows, at('u', 'user-body', 24), at('u', 'user-body', 30))).toEqual({ text: 'orchid', rows: 1, blocks: 1 });
  });

  test('two blocks of one message join with a newline', () => {
    expect(composeSelectionCopy(rows, at('a', 'p', 6), at('a', 'code', 4))?.text).toBe('para\n◦\tone\nline');
  });

  test('two messages join with a blank line, across a row without blocks', () => {
    expect(composeSelectionCopy(rows, at('u', 'user-body', 24), at('a', 'p', 5))).toEqual({ text: 'orchid words\n\nAlpha', rows: 2, blocks: 2 });
  });

  test('a table row keeps the tab of an empty cell between selected cells', () => {
    expect(composeSelectionCopy(rows, at('a', 'c0', 0), at('a', 'c2', 1))?.text).toBe('a\t\tc');
    expect(composeSelectionCopy(rows, at('a', 'code', 5), at('a', 'c2', 1))?.text).toBe('one\na\t\tc');
  });

  test('an empty cell at an end adds nothing', () => {
    expect(composeSelectionCopy(rows, at('a', 'c0', 0), at('a', 'c1', 0))?.text).toBe('a');
  });

  test('an end at offset 0 is the end of the previous block', () => {
    expect(composeSelectionCopy(rows, at('a', 'code', 5), at('t', 'tail', 0))).toEqual({ text: 'one\na\t\tc', rows: 1, blocks: 3 });
  });

  test('a start at the end of a block is the start of the next one', () => {
    expect(composeSelectionCopy(rows, at('u', 'user-body', 36), at('a', 'p', 5))).toEqual({ text: 'Alpha', rows: 1, blocks: 1 });
  });

  test('a range across skipped rows copies every block between whole', () => {
    expect(composeSelectionCopy(rows, at('u', 'user-body', 31), at('t', 'tail', 4))?.text)
      .toBe('words\n\nAlpha para\n◦\tone\nline one\na\t\tc\n\nTail');
  });

  test('the first block is read as it is at copy time, so appended text is included', () => {
    const grown = rows.map(row => row.rowId === 'u' ? { ...row, blocks: [{ ...row.blocks[0], text: `${row.blocks[0].text} and more` }] } : row);
    expect(composeSelectionCopy(grown, at('u', 'user-body', 31), at('a', 'p', 5))?.text).toBe('words and more\n\nAlpha');
  });

  test('an unknown end or an empty range gives nothing', () => {
    expect(composeSelectionCopy(rows, at('gone', 'user-body', 0), at('a', 'p', 5))).toBeNull();
    expect(composeSelectionCopy(rows, at('u', 'user-body', 4), at('u', 'user-body', 4))).toBeNull();
  });
});

describe('order of mounted blocks (rule 2)', () => {
  const order = (item: any, selectionRowPosition?: number) => render(<TranscriptRow item={item} chrome={chrome} selectionRowPosition={selectionRowPosition} />)
    .UNSAFE_queryAllByType('MessageTextNativeBoundary' as any)
    .map(node => [String(node.props.contentIdentity).slice(item.id.length + 1), node.props.selectionRowId, node.props.selectionRowPosition, node.props.selectionBlockPosition]);

  test('each block view gets its row id, row position and block position', () => {
    const blocks = rowSelectionBlocks(assistant(RICH));
    expect(order(assistant(RICH), 5)).toEqual(blocks.map((block, index) => [block.blockId, '8', 5, index]));
    expect(order(user('Ruby question ends with orchid words'), 0)).toEqual([['user-body', '7', 0, 0]]);
  });

  test('views that are not blocks, and rows without a position, carry no order', () => {
    // The answer bubble's native text views have no block id.
    const answer = order(user(ANSWER), 3);
    expect(answer.length).toBeGreaterThan(0);
    expect(answer.every(([, rowId, rowPosition, blockPosition]) => rowId === undefined && rowPosition === undefined && blockPosition === undefined)).toBe(true);
    expect(order(assistant(RICH)).every(([, rowId, rowPosition, blockPosition]) => rowId === undefined && rowPosition === undefined && blockPosition === undefined)).toBe(true);
  });

  test('selection rows run oldest first while the list data runs newest first', () => {
    const rows = transcriptSelectionRows([assistant(RICH), user('Ruby question ends with orchid words')]);
    expect(rows.map(row => row.rowId)).toEqual(['7', '8']);
    expect(rows[1].blocks).toEqual(rowSelectionBlocks(assistant(RICH)));
  });

  test('an unchanged assistant text is not parsed again; a changed one is', () => {
    const first = rowSelectionBlocks(assistant(RICH));
    expect(rowSelectionBlocks(assistant(RICH, { id: '9' }))).toBe(first);
    const appended = rowSelectionBlocks(assistant(`${RICH}\n\nAppended words`));
    expect(appended).not.toBe(first);
    expect(appended[appended.length - 1].text).toMatch(/Appended words$/);
  });
});

describe('transcript selection host', () => {
  test('on iOS the native host wraps its children with the given style', () => {
    const view = render(<TranscriptSelectionHost style={{ flex: 1 }}><Text>row</Text></TranscriptSelectionHost>);
    const host = view.UNSAFE_getByType('SelectionHostBoundary' as any);
    expect(host.props.style).toEqual({ flex: 1 });
    expect(view.getByText('row')).toBeTruthy();
  });

  test.each(['android', 'web'] as const)('on %s it adds no view around its children', (os) => {
    const platform = jest.replaceProperty(Platform, 'OS', os);
    try {
      const view = render(<TranscriptSelectionHost style={{ flex: 1 }}><Text>row</Text></TranscriptSelectionHost>);
      expect(view.UNSAFE_queryAllByType('SelectionHostBoundary' as any)).toHaveLength(0);
      expect(view.UNSAFE_queryAllByType(View)).toHaveLength(0);
      expect(view.toJSON()).toMatchObject({ type: 'Text' });
    } finally {
      platform.restore();
    }
  });
});
