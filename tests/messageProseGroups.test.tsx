// Prose groups: consecutive paragraphs, headings and list items of one assistant
// row are drawn by one native text view, so a selection can cross them.
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Dimensions, Platform, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { parseInline } from 'pentacle-chat-core';

import { assistantProseRuns, assistantRenderUnits, FormattedAssistantText, TranscriptRow } from '../app/pentacle/session/[streamId]';
import MessageSelectableText, { MessageTextRow, MessageTextStill, proseGroupRuns } from '../src/components/MessageSelectableText';
import { CROSS_BLOCK_SELECTION_TEXT } from '../src/harness/screenshotFixtures';
import * as finishedThreads from '../src/services/finishedThreads';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

// The UIKit boundary as a host component, so the runs it receives can be read.
jest.mock('../modules/pentacle-message-text', () => ({ __esModule: true, default: 'MessageTextNativeBoundary' }));
jest.mock('pentacle-chat-core', () => {
  const actual = jest.requireActual('pentacle-chat-core');
  const paragraph = (value: string) => ({ type: 'paragraph', children: [{ type: 'text', value }] });
  return { ...actual, parseMarkdown: (text: string) => text === '__QUOTE_TOKEN_FIXTURE__'
    ? [paragraph('Alpha'), { type: 'blockquote', children: [{ type: 'text', value: 'quoted' }] }, paragraph('Omega')]
    : actual.parseMarkdown(text) };
});

const kinds = (text: string) => assistantRenderUnits(text).map(unit => unit.type);
const prose = (text: string) => {
  const units = assistantRenderUnits(text).filter(unit => unit.type === 'prose');
  expect(units).toHaveLength(1);
  return units[0] as Extract<ReturnType<typeof assistantRenderUnits>[number], { type: 'prose' }>;
};
const runsOf = (text: string, fontScale = 1) => assistantProseRuns(prose(text).blocks, fontScale);
const plain = (text: string) => runsOf(text).map(run => run.text).join('');
// Paragraphs of a run list: [text, attributes of its runs] with the attributes of its first run.
const paragraphs = (runs: ReturnType<typeof runsOf>) => {
  const out: { text: string; run: (typeof runs)[number]; runs: typeof runs }[] = [];
  let current: (typeof out)[number] | undefined;
  for (const run of runs) {
    for (const piece of run.text.split(/(?<=\n)/)) {
      if (!current) { current = { text: '', run, runs: [] }; out.push(current); }
      current.text += piece;
      current.runs.push(run);
      if (piece.endsWith('\n')) current = undefined;
    }
  }
  return out;
};

describe('grouping', () => {
  test('paragraph, list, paragraph is one group', () => {
    expect(kinds('Alpha para\n\n- one\n- two\n\nOmega para')).toEqual(['prose']);
    expect(prose('Alpha para\n\n- one\n- two\n\nOmega para').blocks.map(block => block.kind)).toEqual(['paragraph', 'item', 'item', 'paragraph']);
  });

  test('a code block, table, divider, preformatted paragraph and block quote each end a group', () => {
    expect(kinds('Alpha\n\n```\ncode\n```\n\nOmega')).toEqual(['prose', 'text-block', 'prose']);
    expect(kinds('Alpha\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nOmega')).toEqual(['prose', 'md-block', 'prose']);
    expect(kinds('Alpha\n\n------\n\nOmega')).toEqual(['prose', 'text-block', 'prose']);
    expect(kinds('Alpha\n\n┌──┐\n│x │\n└──┘\n\nOmega')).toEqual(['prose', 'text-block', 'prose']);
    // The shared parser draws "> " literally today; a quote token, when parsed, ends the group.
    expect(kinds('Alpha\n\n> quoted words\n\nOmega')).toEqual(['prose']);
    expect(kinds('__QUOTE_TOKEN_FIXTURE__')).toEqual(['prose', 'md-block', 'prose']);
  });

  test('headings around a table in a preformatted chunk are prose and the table ends the group', () => {
    const units = assistantRenderUnits('## Before\n| a | b |\n| --- | --- |\n| 1 | 2 |');
    expect(units.map(unit => unit.type)).toEqual(['prose', 'md-block']);
  });

  test('a heading joins the group', () => {
    expect(prose('## Head\n\nAlpha').blocks.map(block => block.kind)).toEqual(['heading', 'paragraph']);
  });

  test('consecutive chunks of one row join one group; edit and command cards end it', () => {
    expect(kinds('Alpha\n\n- one\n- two')).toEqual(['prose']);
    expect(kinds('Alpha\n\nEdited foo.ts (+1 -1)\n1 -old\n1 +new\n\nOmega')).toEqual(['prose', 'edit', 'prose']);
    expect(kinds('Alpha\n\nRan ls -la\n└ total 0\n\nOmega')).toEqual(['prose', 'command', 'prose']);
  });

  test('group identity is the first chunk and block and stays while text is appended', () => {
    const before = assistantRenderUnits('Quartz paragraph keeps jasper selected.');
    const after = assistantRenderUnits('Quartz paragraph keeps jasper selected. More words arrive.\n\n- Appended bullet');
    expect(before[0]).toMatchObject({ type: 'prose', blockId: 'text-0:group-0-0' });
    expect(after[0]).toMatchObject({ type: 'prose', blockId: 'text-0:group-0-0' });
    expect(assistantRenderUnits('Alpha\n\n```\ncode\n```\n\nOmega')[2]).toMatchObject({ blockId: 'text-2:group-0-0' });
  });
});

describe('group text', () => {
  test('the seeded cross-block message copies with line breaks, markers and tabs', () => {
    expect(plain(CROSS_BLOCK_SELECTION_TEXT)).toBe(
      'Garnet paragraph opens with cobalt words before the list.\n◦\tFirst bullet keeps plain words\n◦\tSecond bullet holds topaz detail');
  });

  test('ordered and bullet markers are in the text with a tab after them', () => {
    expect(plain('1. one\n2. two\n\n- three')).toBe('1.\tone\n2.\ttwo\n◦\tthree');
    expect(plain('## Head\n\n1. one\n2. two')).toBe('Head\n1.\tone\n2.\ttwo');
  });

  test('a message with one paragraph produces the same runs as today', () => {
    const text = 'Alpha **bold** and `code` with [link](http://127.0.0.1:17889/x).';
    const today = render(<FormattedAssistantText text={text} />).UNSAFE_getByType('MessageTextNativeBoundary' as any).props.runs;
    expect(today.map((run: { text: string }) => run.text).join('')).toBe('Alpha bold and code with link.');
    expect(runsOf(text, Dimensions.get('window').fontScale)).toEqual(today);
  });
});

describe('paragraph attributes', () => {
  test('list items carry head indent and tab stop 21; the marker keeps its own font and colour', () => {
    const items = paragraphs(runsOf('- one\n- two')).map(paragraph => paragraph.runs);
    for (const runs of items) {
      for (const run of runs) expect(run).toMatchObject({ headIndent: 21, tabStop: 21, lineHeight: 22 });
      expect(runs[0].text).toBe('◦\t');
      expect(runs[0].fontFamily).not.toBe(runs[1].fontFamily);
      expect(runs[0].firstLineHeadIndent ?? 0).toBe(0);
    }
  });

  test('an ordered marker wider than 17 points widens the indent; a narrower one keeps 21', () => {
    for (const run of runsOf('1. one\n2. two')) expect(run).toMatchObject({ headIndent: 21, tabStop: 21 });
    const wide = runsOf('9. nine\n10. ten');
    expect(wide[0].text).toBe('9.\t');
    // JetBrains Mono advances 0.6 em: "10." at 14 points is 25.2 wide, plus 4.
    for (const run of wide) {
      expect(run.headIndent).toBeCloseTo(29.2, 5);
      expect(run.tabStop).toBeCloseTo(29.2, 5);
    }
  });

  test('spacing matches today: 6 between blocks, 4 between items, 12 above and 7 below a heading, 0 at the edges', () => {
    const list = paragraphs(runsOf('## Head\n\nAlpha\n\n- one\n- two\n\n## Next\n\nOmega'));
    expect(list.map(paragraph => paragraph.text)).toEqual(['Head\n', 'Alpha\n', '◦\tone\n', '◦\ttwo\n', 'Next\n', 'Omega']);
    const gaps = list.slice(1).map((paragraph, index) => (list[index].run.spacingAfter ?? 0) + (paragraph.run.spacingBefore ?? 0));
    expect(gaps).toEqual([7, 6, 4, 12, 7]);
    expect(list[0].run.spacingBefore ?? 0).toBe(0);
    expect(list[list.length - 1].run.spacingAfter ?? 0).toBe(0);
  });

  test('every run of a block carries the block line height and paragraph attributes', () => {
    for (const paragraph of paragraphs(runsOf('## Head **bold**\n\nAlpha **bold** `code`\n\n- one **two**'))) {
      const first = paragraph.runs[0];
      for (const run of paragraph.runs) {
        expect(run.lineHeight).toBe(first.lineHeight);
        expect([run.spacingBefore, run.spacingAfter, run.headIndent, run.firstLineHeadIndent, run.tabStop])
          .toEqual([first.spacingBefore, first.spacingAfter, first.headIndent, first.firstLineHeadIndent, first.tabStop]);
      }
    }
    expect(paragraphs(runsOf('## Head\n\nAlpha'))[0].run.lineHeight).toBe(21);
  });

  test('a soft break and a list continuation line start a continuation paragraph', () => {
    const soft = paragraphs(runsOf('Alpha line\nsecond line\n\nOmega'));
    expect(soft.map(paragraph => paragraph.text)).toEqual(['Alpha line\n', 'second line\n', 'Omega']);
    expect(soft[1].run.spacingBefore ?? 0).toBe(0);
    expect(soft[1].run.firstLineHeadIndent ?? 0).toBe(soft[1].run.headIndent ?? 0);
    const item = paragraphs(runsOf('Alpha\n\n- one\n  continued\n- two'));
    expect(item.map(paragraph => paragraph.text)).toEqual(['Alpha\n', '◦\tone\n', 'continued\n', '◦\ttwo']);
    expect(item[2].run).toMatchObject({ firstLineHeadIndent: 21, headIndent: 21 });
    expect(item[2].run.spacingBefore ?? 0).toBe(0);
  });

  test('only the last paragraph of a block carries its spacing after', () => {
    const style = { fontSize: 14.5, lineHeight: 22, color: '#abcdef' };
    const runs = proseGroupRuns([
      { nodes: [{ type: 'text', value: 'one' }, { type: 'break' }, { type: 'text', value: 'two' }], style, spacingBefore: 0, spacingAfter: 3, headIndent: 0 },
      { nodes: [{ type: 'text', value: 'three' }], style, spacingBefore: 6, spacingAfter: 0, headIndent: 0 },
    ]);
    const list = paragraphs(runs);
    expect(list.map(paragraph => paragraph.text)).toEqual(['one\n', 'two\n', 'three']);
    expect([list[0].run.spacingAfter ?? 0, list[1].run.spacingAfter ?? 0, list[2].run.spacingBefore]).toEqual([0, 3, 6]);
  });

  test('spacing and indents do not follow the font scale; line height and marker size do', () => {
    const runs = runsOf('Alpha\n\n- one', 1.5);
    const item = paragraphs(runs)[1];
    expect(item.run).toMatchObject({ spacingBefore: 6, headIndent: expect.any(Number), lineHeight: 33 });
    expect(item.runs[0].fontSize).toBe(21);
    // "◦" at 21 points is 12.6 wide, so the indent stays 21.
    expect(item.run.headIndent).toBe(21);
  });
});

describe('height', () => {
  const base = { fontSize: 14.5, lineHeight: 22, color: '#abcdef' };
  const runs = (text: string) => proseGroupRuns(text.split('\n\n').map((part, index) => ({
    nodes: parseInline(part), style: base, spacingBefore: index ? 6 : 0, spacingAfter: 0, headIndent: 0 })));
  /** The frame around the native text. It has the size, the text fills it. */
  const frame = (view: ReturnType<typeof render>) => {
    let node = view.getByTestId('group').parent!;
    while (typeof node.type !== 'string') node = node.parent!;
    return StyleSheet.flatten(node.props.style);
  };
  const height = (view: ReturnType<typeof render>) => frame(view).height;
  const unseen = (view: ReturnType<typeof render>) => view.UNSAFE_queryAllByType(View).filter(node => node.props.accessibilityElementsHidden);

  test('before the first measurement the same words as plain text hold the room, and nobody sees or hears them', () => {
    const view = render(<MessageTextRow.Provider value="row"><MessageSelectableText testID="group" blockId="g" runs={runs('one\n\ntwo\n\nthree')} style={base} /></MessageTextRow.Provider>);
    expect(height(view)).toBeUndefined();
    expect(unseen(view)).toHaveLength(1);
    expect(StyleSheet.flatten(unseen(view)[0].props.style).opacity).toBe(0);
    expect(unseen(view)[0].props.importantForAccessibility).toBe('no-hide-descendants');
    expect(unseen(view)[0].findAllByType(Text).map(({ props }) => typeof props.children === 'string' ? props.children : '').join(' ').split(/\s+/).filter(Boolean)).toEqual(['one', 'two', 'three']);
    act(() => { fireEvent(view.getByTestId('group'), 'contentSize', { nativeEvent: { width: 300, height: 78, naturalWidth: 100, contentIdentity: 'row:g' } }); });
    expect(unseen(view)).toHaveLength(0);
    expect(height(view)).toBe(78);
  });

  test('after a text change the last measured height stays until the new measurement; a larger estimate wins', () => {
    const view = render(<MessageTextRow.Provider value="row"><MessageSelectableText testID="group" blockId="g" runs={runs('one\n\ntwo')} style={base} /></MessageTextRow.Provider>);
    act(() => { fireEvent(view.getByTestId('group'), 'contentSize', { nativeEvent: { width: 300, height: 120, naturalWidth: 100, contentIdentity: 'row:g' } }); });
    expect(height(view)).toBe(120);
    view.rerender(<MessageTextRow.Provider value="row"><MessageSelectableText testID="group" blockId="g" runs={runs('one\n\ntwo more')} style={base} /></MessageTextRow.Provider>);
    expect(height(view)).toBe(120);
    const long = Array.from({ length: 8 }, (_, index) => `line ${index}`).join('\n\n');
    view.rerender(<MessageTextRow.Provider value="row"><MessageSelectableText testID="group" blockId="g" runs={runs(long)} style={base} /></MessageTextRow.Provider>);
    expect(height(view)).toBeGreaterThan(120);
    act(() => { fireEvent(view.getByTestId('group'), 'contentSize', { nativeEvent: { width: 300, height: 260, naturalWidth: 100, contentIdentity: 'row:g' } }); });
    expect(height(view)).toBe(260);
  });

  test('a provisional width gives a bubble its natural width without adding wrapped lines', () => {
    const view = render(<MessageTextRow.Provider value="row"><MessageSelectableText shrinkToFit testID="group"
      blockId="g" runs={runs('row 0373')} style={base} /></MessageTextRow.Provider>);
    const measure = (width: number, value: number) => act(() => {
      fireEvent(view.getByTestId('group'), 'contentSize', { nativeEvent: {
        width, height: value, naturalWidth: 80, contentIdentity: 'row:g',
      } });
    });
    measure(1, 154);
    expect(height(view)).toBe(22);
    expect(frame(view).width).toBe(80);
    const report = view.getByTestId('group').props.onContentSize;
    act(() => {
      report({ nativeEvent: { width: 48, height: 44, naturalWidth: 80, contentIdentity: 'row:g' } });
      report({ nativeEvent: { width: 1, height: 154, naturalWidth: 80, contentIdentity: 'row:g' } });
    });
    expect(height(view)).toBe(44);
    measure(1, 154);
    expect(height(view)).toBe(44);
  });

  test('a recycled row with another identity does not keep the old height', () => {
    const view = render(<MessageTextRow.Provider value="row-a"><MessageSelectableText testID="group" blockId="g" runs={runs('one')} style={base} /></MessageTextRow.Provider>);
    act(() => { fireEvent(view.getByTestId('group'), 'contentSize', { nativeEvent: { width: 300, height: 200, naturalWidth: 100, contentIdentity: 'row-a:g' } }); });
    view.rerender(<MessageTextRow.Provider value="row-b"><MessageSelectableText testID="group" blockId="g" runs={runs('one')} style={base} /></MessageTextRow.Provider>);
    const fresh = render(<MessageTextRow.Provider value="row-c"><MessageSelectableText testID="group" blockId="g" runs={runs('one')} style={base} /></MessageTextRow.Provider>);
    expect(height(view)).toBe(height(fresh));
    expect(height(view)).toBeUndefined();
  });
});

describe('rendered rows', () => {
  const item = (text: string) => ({ id: '8', timestampLabel: '', label: 'Claude', tone: 'assistant', provider: 'claude', source: 'claude-jsonl',
    text, kind: 'ASSIST', isUser: false, eventCase: 'assistant-message', displayRule: 'bubble:assistant' }) as any;
  const chrome = { header: '#102a4a', accent: '#4da3ff', surface: '#0c1827', border: '#2f6ca5', title: 'Host' };
  const bulletRows = (view: ReturnType<typeof render>) => view.UNSAFE_queryAllByType(View)
    .filter(node => { const style = StyleSheet.flatten(node.props.style); return style?.flexDirection === 'row' && style?.gap === 7; });
  const markers = (view: ReturnType<typeof render>) => view.UNSAFE_queryAllByType(Text)
    .filter(node => node.props.children === '◦' && node.props.selectable === false);

  test('text that takes no touch has the paragraphs, spacing, indents and scaled sizes of the native view', () => {
    const { fontScale } = Dimensions.get('window');
    expect(fontScale).toBeGreaterThan(1);
    const runs = runsOf('Intro one\nIntro two\n\n## Title\n\n- first item\n- second item\n\nEnd', fontScale);
    const view = render(<MessageTextStill.Provider value><MessageSelectableText testID="still" runs={runs} style={{ lineHeight: 22 }} /></MessageTextStill.Provider>);
    const shown = paragraphs(runs);
    const rows = React.Children.toArray(view.getByTestId('still').props.children) as React.ReactElement<any>[];
    expect(rows).toHaveLength(shown.length);
    rows.forEach((row, index) => {
      const { run } = shown[index], style = StyleSheet.flatten(row.props.style);
      const marker = run.tabStop && run.text.endsWith('\t');
      expect([style.marginTop ?? 0, style.marginBottom ?? 0, style.paddingLeft ?? 0])
        .toEqual([run.spacingBefore ?? 0, run.spacingAfter ?? 0, marker ? 0 : run.firstLineHeadIndent ?? 0]);
      const texts = view.UNSAFE_getAllByType(Text).filter(({ parent }) => { let node = parent; while (node && node.props !== row.props) node = node.parent; return !!node; });
      expect(texts.map(({ props }) => typeof props.children === 'string' ? props.children : '').join('')).toBe(shown[index].text.replace(/[\n\t]/g, ''));
      // The sizes hold the font scale already.
      for (const { props } of texts) {
        expect(props.allowFontScaling).toBe(false);
        expect(StyleSheet.flatten(props.style).lineHeight).toBe(run.lineHeight);
      }
    });
  });

  test('on iOS the paragraph and list are one native view whose identity keeps the message-text prefix', () => {
    const view = render(<TranscriptRow item={item(CROSS_BLOCK_SELECTION_TEXT)} chrome={chrome} />);
    const group = view.getByTestId('message-text-8:text-0:group-0-0');
    expect(group.props.runs.map((run: { text: string }) => run.text).join('')).toContain('cobalt words before the list.\n◦\tFirst bullet');
    expect(bulletRows(view)).toHaveLength(0);
    expect(markers(view)).toHaveLength(0);
  });

  const threadId = 'thr-0123456789abcdef0123456789abcdef';
  const threadLink = '/next/?thread=' + threadId;

  test.each(['ios', 'android'] as const)('a Home message opens its exact thread on %s', os => {
    const platform = jest.replaceProperty(Platform, 'OS', os);
    const open = jest.spyOn(require('react-native').Linking, 'openURL').mockResolvedValue(undefined);
    // The thread is not finished. That question has its own tests.
    const asked = jest.spyOn(finishedThreads, 'openUnlessFinished').mockImplementation((_id, go) => go());
    try {
      const view = render(<TranscriptRow item={item(`Planner [Open thread](${threadLink})`)} chrome={chrome} />);
      if (os === 'ios') {
        const group = view.getByTestId('message-text-8:text-0:group-0-0');
        const run = group.props.runs.find((part: { text: string }) => part.text === 'Open thread');
        expect(run.href).toBe(threadLink);
        fireEvent(group, 'linkPress', { nativeEvent: { href: threadLink.replace('0123', 'abcd') } });
        expect(router.push).not.toHaveBeenCalled();
        fireEvent(group, 'linkPress', { nativeEvent: { href: run.href } });
      } else {
        fireEvent.press(view.getByText('Open thread'));
      }
      expect(router.push).toHaveBeenCalledTimes(1);
      expect(router.push).toHaveBeenCalledWith({ pathname: '/pentacle/thread/[threadId]', params: { threadId } });
      expect(open).not.toHaveBeenCalled();
    } finally {
      platform.restore();
      asked.mockRestore();
      open.mockRestore();
    }
  });

  test.each([threadLink.slice(0, -1), threadLink + 'a', threadLink.toUpperCase(), threadLink + '&message=other',
    threadLink + '#anchor', 'https://example.org' + threadLink, '/other' + threadLink, threadLink.replace('-', '%2D')])(
    'leaves other links to the system (%s)', href => {
      const open = jest.spyOn(require('react-native').Linking, 'openURL').mockResolvedValue(undefined);
      try {
        const view = render(<TranscriptRow item={item(`[Open](${href})`)} chrome={chrome} />);
        fireEvent(view.getByTestId('message-text-8:text-0:group-0-0'), 'linkPress', { nativeEvent: { href } });
        expect(open).toHaveBeenCalledWith(href);
        expect(router.push).not.toHaveBeenCalled();
      } finally {
        open.mockRestore();
      }
    });

  test('a link inside a group still routes its press', () => {
    const open = jest.spyOn(require('react-native').Linking, 'openURL').mockResolvedValue(undefined);
    const view = render(<TranscriptRow item={item('Alpha [Kestrel](http://127.0.0.1:17889/look)\n\n- one')} chrome={chrome} />);
    fireEvent(view.getByTestId('message-text-8:text-0:group-0-0'), 'linkPress', { nativeEvent: { href: 'http://127.0.0.1:17889/look' } });
    expect(open).toHaveBeenCalledWith('http://127.0.0.1:17889/look');
    open.mockRestore();
  });

  test.each(['android', 'web'] as const)('on %s the row keeps the per-block tree', (os) => {
    const platform = jest.replaceProperty(Platform, 'OS', os);
    try {
      const view = render(<TranscriptRow item={item(CROSS_BLOCK_SELECTION_TEXT)} chrome={chrome} />);
      expect(bulletRows(view)).toHaveLength(2);
      expect(markers(view)).toHaveLength(2);
      expect(view.queryByTestId('message-text-8:text-0:group-0-0')).toBeNull();
    } finally {
      platform.restore();
    }
  });
});
