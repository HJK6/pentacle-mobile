// Chat times follow the device zone (spec_pentacle__mobile_chat_time_zone_2026_12):
// UTC times in message prose are shown in the zone of the phone, clocks and relative
// labels follow that zone, and code, links, quotes, tables and copy payloads keep the
// original text. withDeviceZone stands in for the phone's zone (see tests/helpers/deviceZone.ts).
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { applyPentacleEvent, applyPentacleSessionSummary, initialPentacleStreamState, localizeUtcInText, selectChatList, selectSessionDetail, type MdInline, type PentacleStreamState } from 'pentacle-chat-core';

import { __handlePentacleAppStateChangeForTests as appStateChange } from '../src/services/pentacleStream';
import { durableQuestionCardModel } from '../src/services/agentQuestionNotifications';
import { rowSelectionBlocks, rowShownText, sessionQuestionProjectionItem, TranscriptRow } from '../app/pentacle/session/[streamId]';
import { formatClock as unifiedClock } from '../app/(tabs)/unified';
import { formatRelativeTime } from '../src/components/NotificationCard';
import { conversationSelectionText } from '../src/utils/conversationSelectionText';
import { localizeInlineNodes } from '../src/utils/localizeInlineNodes';
import { formatInZone, withDeviceZone as inZone } from './helpers/deviceZone';

jest.mock('../modules/pentacle-message-text', () => ({ __esModule: true, default: 'MessageTextNativeBoundary', selectionHostView: () => 'SelectionHostBoundary' }));

const CHICAGO = 'America/Chicago';
const KOLKATA = 'Asia/Kolkata';
const AT = '2026-12-14T20:00:00Z';

const chrome = { header: '#102a4a', accent: '#4da3ff', surface: '#0c1827', border: '#2f6ca5', title: 'Host' };
const assistant = (text: string, extra: object = {}) => ({ id: '8', timestampLabel: '', label: 'Claude', tone: 'assistant', provider: 'claude',
  source: 'claude-jsonl', text, kind: 'ASSIST', isUser: false, eventCase: 'assistant-message', displayRule: 'bubble:assistant', timestamp: AT, ...extra }) as any;
const user = (text: string, extra: object = {}) => ({ id: '7', timestampLabel: '', label: 'You', tone: 'user', provider: 'claude',
  text, kind: 'USER', isUser: true, eventCase: 'user-message', displayRule: 'bubble:user', timestamp: AT, ...extra }) as any;

function mounted(item: any): [string, string][] {
  const view = render(<TranscriptRow item={item} chrome={chrome} />);
  return view.UNSAFE_queryAllByType('MessageTextNativeBoundary' as any)
    .map(node => [String(node.props.contentIdentity).slice(item.id.length + 1), node.props.runs.map((run: { text: string }) => run.text).join('')] as [string, string])
    .filter(([blockId]) => !/[«»]|^:r/.test(blockId));
}
const listed = (item: any) => rowSelectionBlocks(item).map(block => [block.blockId, block.text]);

describe('localizeInlineNodes', () => {
  const nodes: MdInline[] = [
    { type: 'text', value: 'Deploy at 18:30 UTC, ' },
    { type: 'strong', children: [{ type: 'em', children: [{ type: 'text', value: 'by 18:30 UTC' }] }] },
    { type: 'code', value: '18:30 UTC' },
    { type: 'link', href: 'https://example.test/18:30Z', children: [{ type: 'text', value: '18:30 UTC' }] },
    { type: 'break' },
  ];

  test('text inside strong and em converts; code, link label and target and breaks do not', () => {
    expect(localizeInlineNodes(nodes, AT, CHICAGO)).toEqual([
      { type: 'text', value: 'Deploy at 12:30 PM CST, ' },
      { type: 'strong', children: [{ type: 'em', children: [{ type: 'text', value: 'by 12:30 PM CST' }] }] },
      nodes[2], nodes[3], nodes[4],
    ]);
  });

  test('a missing or invalid context returns the same array', () => {
    expect(localizeInlineNodes(nodes, undefined, CHICAGO)).toBe(nodes);
    expect(localizeInlineNodes(nodes, 'not a time', CHICAGO)).toBe(nodes);
  });

  // A time split from its date by markup is never converted against the message date. The
  // joined text converts the whole date phrase; the split one keeps the date's node, so it
  // stays as written rather than pair the written day with a shifted clock.
  test.each([
    ['Dec 15 at ', '02:00 UTC'],
    ['Tue ', 'Dec 15 at 02:00 UTC'],
  ])('%s**%s** stays as written', (before, time) => {
    const split: MdInline[] = [{ type: 'text', value: before }, { type: 'strong', children: [{ type: 'text', value: time }] }];
    for (const zone of [CHICAGO, KOLKATA]) expect(localizeInlineNodes(split, AT, zone)).toEqual(split);
  });

  test.each([
    ['On 2026-12-15 at ', '02:00 UTC'],
    ['Window ', '18:30 UTC'],
  ])('%s**%s** converts as the plain text does', (before, time) => {
    const split: MdInline[] = [{ type: 'text', value: before }, { type: 'strong', children: [{ type: 'text', value: time }] }];
    const plain = (items: MdInline[]): string => items.map(n => n.type === 'text' || n.type === 'code' ? n.value : n.type === 'break' ? '\n' : plain(n.children)).join('');
    for (const zone of [CHICAGO, KOLKATA]) {
      expect(plain(localizeInlineNodes(split, AT, zone))).toBe(localizeUtcInText(before + time, AT, zone));
    }
  });

  test('ambiguous times stay as written', () => {
    const plain: MdInline[] = [{ type: 'text', value: 'at 18:30 and 1:15 PM CT' }];
    expect(localizeInlineNodes(plain, AT, CHICAGO)).toEqual(plain);
  });
});

describe('message rows show UTC times in the device zone', () => {
  const TEXT = 'Deploy at 18:30 UTC.\n\n- window `18:30 UTC` ends [18:30 UTC](https://example.test/x)\n\n```\nrun 18:30 UTC\n```\n\n> quoted 18:30 UTC';

  test.each([
    [CHICAGO, '12:30 PM CST'],
    [KOLKATA, '12:00 AM GMT+5:30'],
  ])('assistant prose in %s', (zone, local) => inZone(zone, () => {
    const item = assistant(TEXT);
    const views = mounted(item);
    expect(views[0][1]).toBe(`Deploy at ${local}.\n◦\twindow 18:30 UTC ends 18:30 UTC`);
    // Code keeps what was written; a quote line is drawn as prose and converts with it.
    expect(views.slice(1).map(([, text]) => text)).toEqual(['run 18:30 UTC', `> quoted ${local}`]);
    // A copy across messages reads these texts with offsets from the native views.
    expect(listed(item)).toEqual(views);
  }));

  test.each([
    [CHICAGO, '12:30 PM CST'],
    [KOLKATA, '12:00 AM GMT+5:30'],
  ])('user bubble in %s', (zone, local) => inZone(zone, () => {
    const item = user('Ping me at 2026-12-14T18:30:00Z');
    expect(mounted(item)).toEqual([['user-body', `Ping me at ${local}`]]);
    expect(listed(item)).toEqual(mounted(item));
  }));

  test('a full time near a day word converts in agent prose and stays as written in the user bubble', () => {
    const near = 'Tomorrow the build starts at 2026-12-24T04:00Z.', written = '2026-12-23T23:45:00Z';
    for (const [zone, local] of [[CHICAGO, 'Wed, Dec 23, 10:00 PM CST'], [KOLKATA, 'Thu, Dec 24, 9:30 AM GMT+5:30']]) inZone(zone, () => {
      for (const text of [near, near.replace('Tomorrow', '**Tomorrow**')]) {
        const item = assistant(text, { timestamp: written });
        expect(mounted(item)[0][1]).toBe(`Tomorrow the build starts at ${local}.`);
        expect(listed(item)).toEqual(mounted(item));
      }
      for (const text of [near, 'tomorrow at 2026-12-24T22:00Z', 'We ship Thursday, window opens Dec 24 at 22:00 UTC']) {
        const item = user(text, { timestamp: written });
        expect(mounted(item)).toEqual([['user-body', text]]);
        expect(listed(item)).toEqual(mounted(item));
      }
    });
  });

  test('chat renders prose colons following UTC times, including bold and ranges', () => inZone(CHICAGO, () => {
    for (const [text, expected] of [
      ['about 2026-12-23T07:05Z: the list', 'about Dec 23, 1:05 AM CST: the list'],
      ['about **2026-12-23T07:05Z: the list**', 'about Dec 23, 1:05 AM CST: the list'],
      ['window 07:05Z–08:05Z: the list', 'window 1:05 AM CST–2:05 AM CST: the list'],
    ]) {
      const item = assistant(text);
      expect(mounted(item)[0][1]).toBe(expected);
      expect(listed(item)).toEqual(mounted(item));
    }
  }));

  test('a bold time after a written date stays as written; a whole bold date phrase converts', () => inZone(KOLKATA, () => {
    const split = assistant('Freeze Dec 15 at **02:00 UTC**, deploy at **18:30 UTC**.');
    expect(mounted(split)[0][1]).toBe('Freeze Dec 15 at 02:00 UTC, deploy at 18:30 UTC.');
    expect(listed(split)).toEqual(mounted(split));
    const whole = assistant('Freeze **Dec 15 at 02:00 UTC**.');
    expect(mounted(whole)[0][1]).toBe('Freeze Dec 15, 7:30 AM GMT+5:30.');
    expect(listed(whole)).toEqual(mounted(whole));
  }));

  test('a written date and UTC clock in prose convert as one instant under each device zone', () => {
    inZone(CHICAGO, () => expect(mounted(assistant('Freeze Dec 15 at 02:00 UTC.'))[0][1]).toBe('Freeze Dec 14, 8:00 PM CST.'));
    inZone(KOLKATA, () => expect(mounted(assistant('Freeze Dec 15 at 02:00 UTC.'))[0][1]).toBe('Freeze Dec 15, 7:30 AM GMT+5:30.'));
  });

  // The operator's own forms: an undated range whose last end is marked, with the zone shown.
  test.each([
    ['no heavy work 15:00–16:00Z today', 'no heavy work 9:00 AM CST–10:00 AM CST today', 'no heavy work Dec 14, 8:30 PM GMT+5:30–9:30 PM GMT+5:30 today'],
    ['drill window 16:25-17:45Z', 'drill window 10:25 AM CST-11:45 AM CST', 'drill window Dec 14, 9:55 PM GMT+5:30-11:15 PM GMT+5:30'],
    ['drill window 16:25–17:45 UTC', 'drill window 10:25 AM CST–11:45 AM CST', 'drill window Dec 14, 9:55 PM GMT+5:30–11:15 PM GMT+5:30'],
    ['from 15:00 to 16:00 UTC', 'from 9:00 AM CST to 10:00 AM CST', 'from Dec 14, 8:30 PM GMT+5:30 to 9:30 PM GMT+5:30'],
    ['15:00Z-16:00Z today', '9:00 AM CST-10:00 AM CST today', 'Dec 14, 8:30 PM GMT+5:30-9:30 PM GMT+5:30 today'],
    ['reset at 16:00Z', 'reset at 10:00 AM CST', 'reset at Dec 14, 9:30 PM GMT+5:30'],
    ['reset at 16:00 UTC', 'reset at 10:00 AM CST', 'reset at Dec 14, 9:30 PM GMT+5:30'],
    ['15:00–16:00Z', '9:00 AM CST–10:00 AM CST', 'Dec 14, 8:30 PM GMT+5:30–9:30 PM GMT+5:30'],
    // A marked clock before a number that is not a clock is a single time, as before; one before a bare clock is a range left as written.
    ['12:00Z – 79%, 13:00Z – 81%', '6:00 AM CST – 79%, 7:00 AM CST – 81%', 'Dec 14, 5:30 PM GMT+5:30 – 79%, Dec 14, 6:30 PM GMT+5:30 – 81%'],
    ['15:00Z – 16:00', '15:00Z – 16:00', '15:00Z – 16:00'],
  ])('chat prose %j converts an undated marked range in the device zone', (text, chicago, kolkata) => {
    inZone(CHICAGO, () => expect(mounted(assistant(text))[0][1]).toBe(chicago));
    inZone(KOLKATA, () => expect(mounted(assistant(text))[0][1]).toBe(kolkata));
  });

  // Cards use the chat converter and nothing else: the same words must read the same in a chat
  // message and on every text a question card draws, in every zone.
  test('a question card draws the same words as chat for the same text, in two zones', () => {
    const texts = [
      'around 13:30 UTC', 'around 08:30Z', 'no heavy work 15:00–16:00Z today', 'drill window 16:25-17:45Z', 'drill window 16:25Z-17:45Z',
      'from 15:00 to 16:00 UTC', 'Dec 15 at 16:25–17:45 UTC', 'Dec 15 at 02:00 UTC', 'restart at 2026-12-15T12:20Z',
      'between 15:00 and 16:00 UTC', 'tomorrow 02:00 UTC', 'Tue 02:00 UTC', 'ends 23:00–01:00Z', 'plain words',
    ];
    for (const zone of [CHICAGO, KOLKATA]) for (const text of texts) {
      const chat = inZone(zone, () => mounted(assistant(text))[0][1]);
      inZone(zone, () => {
        const model = durableQuestionCardModel({
          notification_id: 'n', created_at: AT, updated_at: AT, producer: 'agent_question.v1', answer_to_stream_id: 'h:c:s', severity: 'info',
          title: text, body: text, dedup_key: 'q', state: 'open', actions: [], resolution: null, ttl_seconds: 3600, expires_at: AT, resolved_at: null,
          question: {
            question_id: 'q', producer_stream_id: 'h:c:s', response_mode: 'single_choice', state: 'open', answer: null,
            options: [{ label: text, value: 'v', description: text }],
            card: { v: 1, kind: 'decision', deadline: text, blocks: [{ type: 'text', text }, { type: 'facts', rows: [{ label: 'When', value: text }] }], blocks_after: [{ type: 'text', text }] },
          },
        } as any)!;
        const question = model.question as any;
        const card = question.typed_card;
        for (const drawn of [question.header, question.prompt, question.options[0].label, question.options[0].description,
          card.deadline, card.blocks[0].text, card.blocks[1].rows[0].value, card.blocks_after[0].text]) expect(drawn).toBe(chat);
        expect(model.optionValues.get(1)).toBe('v');
      });
    }
  });

  test('table cells keep what was written', () => inZone(KOLKATA, () => {
    const item = assistant('| Date | Time |\n| --- | --- |\n| Dec 15 | 02:00 UTC |\n| today | 18:30 UTC |');
    const cells = mounted(item).map(([, text]) => text);
    expect(cells).toEqual(expect.arrayContaining(['02:00 UTC', '18:30 UTC']));
    expect(listed(item)).toEqual(mounted(item));
  }));

  test.each([
    [CHICAGO, '12:30 PM CST'],
    [KOLKATA, '12:00 AM GMT+5:30'],
  ])('Select text gives a message the words its chat row shows in %s', (zone, local) => inZone(zone, () => {
    const table = '| Build | Time |\n| --- | --- |\n| phone | 18:30 UTC |';
    const rows = [assistant(TEXT), assistant(table), assistant('**Deploy** at 18:30 UTC.', { timestamp: undefined }), user('Ping me at 18:30 UTC')];
    for (const item of rows) expect(rowShownText(item).split(/[\n\t]/)).toEqual(mounted(item).flatMap(([, text]) => text.split(/[\n\t]/)));
    expect(conversationSelectionText(rows, rowShownText)).toBe([
      `Claude: Deploy at ${local}.\n◦\twindow 18:30 UTC ends 18:30 UTC\nrun 18:30 UTC\n> quoted ${local}`,
      'Claude: Build\tTime\nphone\t18:30 UTC', 'Claude: Deploy at 18:30 UTC.', `You: Ping me at ${local}`,
    ].join('\n\n'));
    // An answered question draws a card, not text blocks, and keeps its text.
    const answer = user('Answering your question:\n\nQ1 (When): at 18:30 UTC');
    expect(rowSelectionBlocks(answer)).toEqual([]);
    expect(conversationSelectionText([answer], rowShownText)).toBe(`You: ${answer.text}`);
  }));

  test('a row without a timestamp is shown as written', () => inZone(CHICAGO, () => {
    const item = assistant('Deploy at 18:30 UTC.', { timestamp: undefined });
    expect(mounted(item)[0][1]).toBe('Deploy at 18:30 UTC.');
    expect(listed(item)).toEqual(mounted(item));
  }));

  test('whole-message copy keeps the original UTC text', () => inZone(CHICAGO, () => {
    const os = Platform.OS;
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' });
    try {
      const onCopy = jest.fn();
      const view = render(<TranscriptRow item={assistant('Deploy at 18:30 UTC.')} chrome={chrome} onCopy={onCopy} />);
      fireEvent(view.getByTestId('message-card-8'), 'longPress');
      expect(onCopy).toHaveBeenCalledWith(expect.objectContaining({ text: 'Deploy at 18:30 UTC.' }));
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
    }
  }));
});

describe('clocks and relative labels follow the device zone', () => {
  const both = <T,>(fn: () => T) => [inZone(CHICAGO, fn), inZone(KOLKATA, fn)];
  const expected = (date: string, options: Intl.DateTimeFormatOptions, method?: 'toLocaleDateString' | 'toLocaleTimeString') =>
    [formatInZone(CHICAGO, date, options, method), formatInZone(KOLKATA, date, options, method)];
  const CLOCK = { hour: '2-digit', minute: '2-digit' } as const;
  const EARLY = '2026-12-01T03:00:00Z';

  test('the two zones give different clocks and dates', () => {
    const [chicago, kolkata] = expected(AT, CLOCK, 'toLocaleTimeString');
    expect(chicago).not.toBe(kolkata);
  });

  test('message clock', () => {
    const label = () => {
      const base = applyPentacleSessionSummary({ ...initialPentacleStreamState, connected: true, hasHydrated: true }, {
        stream_id: 'h:s', host: 'h', provider: 'claude', session_name: 's', last_event_at: AT, last_text: '', last_kind: '',
        draft: '', pending: false, working: false, online: true } as any);
      const state = applyPentacleEvent(base, { daemon_seq: 1, host: 'h', provider: 'claude', session_id: 'h:s', session_name: 's',
        stream_id: 'h:s', timestamp: AT, kind: 'ASSIST', text: 'hi' } as any);
      return selectSessionDetail(state, 'h:s', { visibleCount: 'all' })?.transcriptItems.find(item => item.text === 'hi')?.timestampLabel;
    };
    expect(both(label)).toEqual(expected(AT, CLOCK, 'toLocaleTimeString'));
  });

  test('answer clock', () => {
    const label = () => sessionQuestionProjectionItem({ key: 'q', text: 'Answering your question(s):', pending: false, answeredAt: AT }).timestampLabel;
    expect(both(label)).toEqual(expected(AT, CLOCK, 'toLocaleTimeString'));
  });

  test('unified feed clock', () => {
    expect(both(() => unifiedClock(AT))).toEqual(expected(AT, CLOCK, 'toLocaleTimeString'));
  });

  test('chat list relative date', () => {
    const state = { ...initialPentacleStreamState, sessions: [{ stream_id: 'h:s', host: 'h', provider: 'claude', session_name: 's',
      last_event_at: EARLY, last_text: '', last_kind: '', draft: '', pending: false, working: false, online: true }] } as unknown as PentacleStreamState;
    const label = () => selectChatList(state, 'all').find(chat => chat.streamId === 'h:s')?.updatedLabel;
    expect(both(label)).toEqual(expected(EARLY, { month: 'short', day: 'numeric' }));
  });

  test('notification date', () => {
    expect(both(() => formatRelativeTime(EARLY))).toEqual(expected(EARLY, {}, 'toLocaleDateString'));
  });
});

test('a stable mounted row follows the native signal and activation without a parent render', () => {
  const item = assistant('At 20:30 UTC');
  const remove = jest.fn();
  const addListener = jest.fn((_event: string, _listener: () => void) => ({ remove }));
  const modules = require('expo-modules-core');
  const original = modules.requireOptionalNativeModule;
  const lookup = jest.spyOn(modules, 'requireOptionalNativeModule').mockImplementation(name =>
    name === 'PentacleMessageText' ? { addListener } : original(name));
  jest.useFakeTimers();
  try {
    const view = inZone(CHICAGO, () => render(<TranscriptRow item={item} chrome={chrome} selectionRowPosition={0} />));
    const second = user('At 20:30 UTC');
    const userView = inZone(CHICAGO, () => render(<TranscriptRow item={second} chrome={chrome} selectionRowPosition={1} />));
    const native = () => view.UNSAFE_getByType('MessageTextNativeBoundary' as any);
    const text = () => native().props.runs.map((run: { text: string }) => run.text).join('');
    expect(text()).toBe('At 2:30 PM CST');
    expect(addListener).toHaveBeenCalledWith('onTimeZoneChange', expect.any(Function));
    const signal = addListener.mock.calls[0][1];
    const identity = native().props.contentIdentity;
    inZone('America/Los_Angeles', () => {
      act(signal);
      expect(text()).toBe('At 12:30 PM PST');
      expect(userView.UNSAFE_getByType('MessageTextNativeBoundary' as any).props.runs[0].text).toBe(text());
      expect(listed(item)[0][1]).toBe(text());
      const runs = native().props.runs;
      act(signal);
      expect(native().props.runs).toBe(runs);
      act(() => appStateChange('background'));
    });
    inZone(KOLKATA, () => {
      act(() => appStateChange('active'));
      expect(text()).toBe('At 2:00 AM GMT+5:30');
      expect(listed(item)[0][1]).toBe(text());
    });
    expect(native().props.contentIdentity).toBe(identity);
    expect(conversationSelectionText([item, second])).toBe('Claude: At 20:30 UTC\n\nYou: At 20:30 UTC');
    expect(addListener).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(remove).not.toHaveBeenCalled();
    userView.unmount();
    expect(remove).toHaveBeenCalledTimes(1);
  } finally {
    lookup.mockRestore();
    jest.useRealTimers();
  }
});
