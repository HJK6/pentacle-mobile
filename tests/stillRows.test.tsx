// A row of a saved chat is drawn by the row of the live chat, so every kind looks in the picture as it will live.
// The picture is at full strength at once, and it asks the stream nothing and reports nothing.
import React from 'react';
import { act, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { PentacleTranscriptItem } from 'pentacle-chat-core';
import type { TranscriptRowKind } from '../src/components/chat/Chat';
import type { SavedItem } from '../src/services/savedParts';

jest.mock('expo-notifications', () => ({}));
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('../src/config/pentacle', () => ({ getDefaultPentacleWsUrl: () => 'ws://default.example/ws' }));
jest.mock('../modules/pentacle-message-text', () => ({ __esModule: true, default: 'MessageTextNativeBoundary', selectionHostView: () => 'SelectionHostBoundary' }));
/** Every question a row put to the stream: whether it was switched on. */
const mockAsked: boolean[] = [];
jest.mock('../src/services/pentacleStream', () => {
  const actual = jest.requireActual('../src/services/pentacleStream');
  return { ...actual, usePentacleStreamSelectorWhen: (enabled: boolean, ...rest: unknown[]) => { mockAsked.push(enabled); return actual.usePentacleStreamSelectorWhen(enabled, ...rest); } };
});
const mockReported = jest.fn();
jest.mock('pentacle-chat-core', () => ({ ...jest.requireActual('pentacle-chat-core'), logTelemetry: (...told: unknown[]) => mockReported(...told) }));

type Item = PentacleTranscriptItem;
type Tree = { type: string; props: Record<string, any>; children: Tree[] | null } | string;
const chat = () => require('../src/components/chat/Chat') as typeof import('../src/components/chat/Chat');
const fields = () => (require('../src/services/savedParts') as typeof import('../src/services/savedParts')).SAVED_ITEM_FIELDS;

const base = { id: '7', label: '', provider: 'codex', source: '', timestamp: '2026-12-28T14:00:00Z', timestampLabel: '', eventCase: '', text: 'Some words', isUser: false };
/** One row of each kind the chat draws. A new kind without a case fails the type check. */
const ROWS = {
  user: { kind: 'USER', tone: 'user', isUser: true, displayRule: 'bubble:user', attachments: [{ key: 'one', mime: 'image/jpeg', filename: 'shelf.jpg' }] },
  assistant: { kind: 'ASSIST_TEXT', tone: 'assistant', displayRule: 'bubble:assistant', dashboardLink: { dashboard: 'design', title: 'The shelf', target: { kind: 'board', id: 'b1' } } },
  'lane-update': { kind: 'ASSIST_TEXT', tone: 'assistant', displayRule: 'bubble:assistant', laneUpdate: { update_id: 'one', lane_id: 'lane', kind: 'lane_started', summary: 'Some words' } },
  agent: { kind: 'ASSIST_TEXT', tone: 'agent', displayRule: 'bubble:assistant', label: 'Reader', disclosure: { mode: 'collapsed-preview', expandable: true, previewText: 'Some', expandedText: 'Some words' } },
  divider: { kind: 'SYSTEM', tone: 'system', displayRule: 'terminal:divider' },
  'turn-summary': { kind: 'SYSTEM', tone: 'system', displayRule: 'activity:turn-summary' },
  compacted: { kind: 'SYSTEM', tone: 'system', displayRule: 'system:compacted' },
  'tool-preview': { kind: 'TOOL_RESULT', tone: 'tool', displayRule: 'activity:tool-output', disclosure: { mode: 'collapsed-preview' } },
  'tool-result': { kind: 'TOOL_RESULT', tone: 'tool', displayRule: 'activity:tool-output' },
  'code-row': { kind: 'ASSIST_TEXT', tone: 'tool', displayRule: 'activity:code-block' },
  'tool-batch': { kind: 'TOOL_CALL', tone: 'tool', displayRule: 'activity:tool-batch' },
  'tool-card': { kind: 'TOOL_CALL', tone: 'tool', displayRule: 'activity:command', provider: 'claude', text: 'Bash(npm test)' },
  activity: { kind: 'SYSTEM', tone: 'system', displayRule: 'activity:thinking' },
} satisfies Record<Exclude<TranscriptRowKind, 'hidden'>, Record<string, unknown>>;
const KINDS = Object.keys(ROWS) as (keyof typeof ROWS)[];
const live = (kind: keyof typeof ROWS) => ({ ...base, ...ROWS[kind], eventKey: 'stream:7', daemonSeq: 7, messageId: 'm7' }) as unknown as Item;
/** What the saved copy holds of a row: the named fields and nothing else. */
const kept = (item: Item) => Object.fromEntries(fields().flatMap(name => name in item ? [[name, item[name]]] : [])) as SavedItem;

/** The parts of a drawn row: what stands where and what it says. Not how strong it is drawn, which the live row changes while it comes in. */
function parts(tree: Tree | Tree[] | null): unknown {
  if (!tree) return null;
  if (Array.isArray(tree)) return tree.map(parts);
  if (typeof tree === 'string') return tree;
  const { opacity: _opacity, transform: _transform, ...look } = (StyleSheet.flatten(tree.props.style) ?? {}) as Record<string, unknown>;
  return { type: tree.type, id: tree.props.testID, look, runs: tree.props.runs, children: parts(tree.children) };
}
const chrome = () => chat().hostChrome('hosta');
const fetched = (files: Item['attachments']) => (require('../src/services/attachmentFetch') as typeof import('../src/services/attachmentFetch')).renderAttachmentsFromCache(files);

beforeEach(() => { jest.useFakeTimers({ now: new Date('2026-12-28T14:05:00Z') }); mockAsked.length = 0; mockReported.mockClear(); });
afterEach(() => { jest.useRealTimers(); });

test('the saved fields are enough to tell every kind of row', () => {
  const { TRANSCRIPT_ROW_KINDS, transcriptRowKind } = chat();
  expect([...KINDS, 'hidden'].sort()).toEqual([...TRANSCRIPT_ROW_KINDS].sort());
  for (const kind of KINDS) expect([kind, transcriptRowKind(kept(live(kind)) as Item)]).toEqual([kind, kind]);
});

test.each(KINDS)('a saved %s row has the parts of the live one', async kind => {
  const { TranscriptRow, StillRow } = chat();
  const item = live(kind);
  // The chat gives its rows a way to open a Design link, and only then they draw its card.
  // The chat gives its rows their photos once they are fetched.
  const drawn = render(<TranscriptRow item={item} chrome={chrome()} onOpenDesign={jest.fn()} attachments={fetched(item.attachments)} />);
  // The live row has come in.
  await act(async () => { jest.advanceTimersByTime(400); });
  const still = render(<StillRow item={kept(item)} chrome={chrome()} />);
  expect(parts(still.toJSON() as Tree)).toEqual(parts(drawn.toJSON() as Tree));
  expect(still.toJSON()).not.toBeNull();
});

test.each(KINDS)('a saved %s row stands at once, asks the stream nothing and reports nothing', kind => {
  const { StillRow } = chat();
  mockAsked.length = 0; mockReported.mockClear();
  const still = render(<StillRow item={kept(live(kind))} chrome={chrome()} />);
  const { opacity, transform } = StyleSheet.flatten((still.toJSON() as Exclude<Tree, string>).props.style) as { opacity?: number; transform?: { translateY?: number }[] };
  expect(opacity ?? 1).toBe(1);
  expect(transform?.[0]?.translateY ?? 0).toBe(0);
  expect(mockAsked.filter(Boolean)).toEqual([]);
  expect(mockReported).not.toHaveBeenCalled();
});

test('the live row does ask and report, so the two checks above can fail', () => {
  const { TranscriptRow } = chat();
  const item = { ...live('user'), id: 'not drawn before', ledgerKey: ['input', 'm7', 'thread:one', 'hosta:assistant'] } as Item;
  const drawn = render(<TranscriptRow item={item} chrome={chrome()} />);
  expect((StyleSheet.flatten((drawn.toJSON() as Exclude<Tree, string>).props.style) as { opacity: number }).opacity).toBe(0);
  expect(mockAsked.filter(Boolean).length).toBeGreaterThan(0);
  expect(mockReported).toHaveBeenCalled();
});
