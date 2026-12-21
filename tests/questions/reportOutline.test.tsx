import React from 'react';
import { within } from '@testing-library/react-native';
import { listThemes, setActiveTheme } from '../../constants/themes';
import QuestionDeckCard from '../../src/components/questions/QuestionDeckCard';
import { cards } from '../fixtures/typed_cards_report_v1.json';
import {
  act, deckOf, fireEvent, flush, harness, joined, inOrder, checked, notify, press, render, resetHarness, screen,
} from './typedHarness';

import { Alert, ScrollView, StyleSheet } from 'react-native';
import { Text as SvgText, Line } from 'react-native-svg';
import { readFileSync, readdirSync } from 'fs';
import path from 'path';
import ReportViewerModal from '../../src/components/ReportViewerModal';
import {
  __resetPentacleAssetsForTests, getSessionReports, harnessSeedReports, enableReportViewerHarnessMode,
  reportRunText, type ReportBody,
} from '../../src/services/pentacleAssets';
import type { Review, ReportDocument, Thread } from '../../src/services/reportV2';
import legacyList from '../fixtures/report_comments_list_v2.json';
import { body, read } from '../fixtures/report_v2.json';

jest.mock('expo-constants', () => require('../helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => ({ useRouter: () => require('./typedHarness').harness.router }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../src/services/chatOpenNavigation', () => ({ performChatOpenNavigation: jest.fn() }));
jest.mock('../../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(async () => 'ZX-9942') }));
jest.mock('../../src/services/pentacleStream', () => {
  // typedHarness is still loading when this factory first runs: read it at call time.
  const h = () => require('./typedHarness').harness;
  return {
    ...jest.requireActual('../../src/services/pentacleStream'),
    sendPentacleAssetCommand: (msg: any) => mockCommand(msg),
    subscribePentacleAssetFrames: (fn: any) => {
      (globalThis as any).reportListeners ??= new Set();
      (globalThis as any).reportListeners.add(fn);
      return () => (globalThis as any).reportListeners.delete(fn);
    },
    fetchBlobBase64: (...args: unknown[]) => h().blobs(...args),
    usePentacleStreamActions: () => h().actions,
    usePentacleStreamSelector: (selector: (state: any) => unknown) => {
      const ReactActual = require('react');
      const [, update] = ReactActual.useReducer((n: number) => n + 1, 0);
      ReactActual.useEffect(() => { h().listeners.add(update); return () => { h().listeners.delete(update); }; }, []);
      return selector(h().state);
    },
    usePentacleStreamSelectorWhen: (_enabled: boolean, selector: (state: any) => unknown) => selector(h().state),
  };
});

jest.mock('../../src/services/questionDictation', () => ({
  productionDictation: () => mockMic, dictationMessage: () => 'Try recording again',
}));
const mockMic = { start: jest.fn(), stop: jest.fn(), cancel: jest.fn(async () => {}),
  poll: () => ({ level: 0.5 }), elapsedMs: () => 1000 };
const mockCommand = jest.fn();

const fixture = { ...cards[0], title: 'Review capacity', body: 'Check each pool.',
  card: { ...cards[0].card, report: { asset_id: read.asset.asset_id, stream_id: read.asset.stream_id, revision: 3, title: body.title } } };
const ref = fixture.card.report;
const row = { stream_id: ref.stream_id, asset_id: ref.asset_id };
const published = () => ({ ...ref, revision: review.revision, content_type: 'report', producer: 'Planner',
  updated_at: '2026-01-01T10:00:00Z', body: JSON.stringify(document) });
let document: ReportDocument | ReportBody;
let review: Review;
let write: (msg: any) => void;
let submitDelivery: string | undefined;
const messages = (type: string) => mockCommand.mock.calls.map(([msg]) => msg).filter(msg => msg.type === type);
const field = () => screen.getByTestId('report-review-field');
const hold = (id: string) => fireEvent(screen.getByTestId(id), 'longPress');
const send = async (text: string) => { fireEvent.changeText(field(), text); await press('report-review-send'); };
const folder = path.resolve(__dirname, '../fixtures/reports');
const examples = readdirSync(folder).filter(f => f.endsWith('.v1.json')).map(f => f.replace('.v1.json', ''));
const example = (name: string, version: number) => JSON.parse(readFileSync(path.join(folder, name + '.v' + version + '.json'), 'utf8'));
const thread = read.review.comments[0] as Thread;

beforeEach(() => {
  resetHarness();
  __resetPentacleAssetsForTests();
  document = JSON.parse(JSON.stringify(body));
  review = { revision: 3, accepts: [], comments: [], unsent: { accepts: 0, entries: 0 },
    asked: [{ section_id: 'pool', state: 'open' }], left: 1 };
  write = () => {};
  submitDelivery = undefined;
  mockMic.start.mockReset().mockResolvedValue(undefined);
  mockMic.stop.mockReset().mockResolvedValue('Spoken comment');
  mockMic.cancel.mockClear();
  mockCommand.mockReset().mockImplementation(async msg => {
    const asset = published();
    switch (msg.type) {
      case 'asset.get': return document.schema_version === 2 ? { ...read, asset, review } : { asset, body_projected: true };
      case 'asset.list': return { assets: [asset] };
      case 'asset.read.set': return {};
      case 'asset.comments.list': return { asset, comments: [] };
      case 'asset.review.submit': {
        const { accepts: accepted, entries: comments } = review.unsent;
        write(msg);
        return { type: msg.type + '.ok', submit_id: msg.submit_id, revision: review.revision, accepted, comments,
          left: review.left, outcome: review.left ? 'partial' : 'accept', delivery_status: submitDelivery };
      }
      default: write(msg); return { type: msg.type + '.ok' };
    }
  });
});

afterEach(() => {
  act(() => { setActiveTheme('cosmic'); });
  jest.restoreAllMocks();
  delete (globalThis as any).__PENTACLE_EXPO_CONFIG__;
});

async function card(lane = false) {
  deckOf([fixture]);
  harness.state.connected = true;
  render(<QuestionDeckCard embedded {...(lane ? { laneId: 'lane', laneQuestionIds: ['q-review-report'] } : {})} />);
  await act(flush);
}
async function open(lane = false) {
  await card(lane);
  await press('report-open');
}
async function update() {
  await act(async () => {
    for (const listener of (globalThis as any).reportListeners) listener({ type: 'asset.update', ...row });
    await flush();
  });
}

it.each([true, false])('22–25, 32, 36: shares one outline and one set of decisions (lane=%s)', async lane => {
  document.sections.push({ id: 'extra', title: 'Details', blocks: [] });
  await open(lane);
  expect(screen.queryByTestId('report-reject')).toBeNull();
  expect(screen.queryByTestId('report-accept')).toBeNull();
  expect(screen.getByTestId('report-bar-submit')).toBeDisabled();
  expect(screen.getByTestId('dot-pool')).toBeTruthy();
  expect(screen.queryByTestId('dot-extra')).toBeNull();
  inOrder([ref.stream_id, 'revision', '42', 'Jobs', 'Accept the rest', 'Fleet', 'Workers', 'Plan', 'This week', 'Details']);
  expect(joined()).not.toMatch(/Raise the limit|Queue|Reference/);
  await press('row-pool');
  expect(joined()).toContain('Queue');
  await press('row-extra');
  expect(joined()).not.toContain('Queue');
  await press('row-extra');
  expect(screen.getByTestId('row-extra').props.accessibilityState.expanded).toBe(false);
  write = msg => {
    review = { ...review, accepts: msg.accepted ? [{ section_id: 'extra', sent: false }] : [],
      unsent: { accepts: Number(msg.accepted), entries: 0 } };
  };
  await press('accept-extra');
  expect(checked('accept-extra')).toBe(true);
  expect(screen.getByTestId('report-bar-submit')).toHaveTextContent('Submit · 1 accepted');
  await press('accept-extra');
  expect(checked('accept-extra')).toBe(false);
  expect(messages('asset.section.accept')).toEqual([true, false].map(accepted =>
    ({ type: 'asset.section.accept', ...row, section_id: 'extra', expected_revision: 3, accepted })));
  review = { ...review, accepts: [{ section_id: 'extra', sent: true }] };
  await update();
  expect(screen.getByTestId('accept-extra')).toBeDisabled();
  expect(checked('accept-extra')).toBe(true);
}, 30000);

it.each(examples)('B2 projects %s through both legacy surfaces', async name => {
  const projection: ReportBody = example(name, 1);
  document = projection;
  const assertDocument = () => {
    expect(joined()).not.toMatch(/unsupported|placeholder/i);
    for (const section of projection.sections) {
      expect(screen.getByTestId('report-section-' + section.id)).toHaveTextContent(section.title, { exact: false });
      for (const block of section.blocks) {
        const rendered = screen.getByTestId('report-block-' + block.id);
        expect(['para', 'list', 'callout', 'table']).toContain(block.type);
        if (block.type === 'table') {
          const table = screen.getByTestId('report-table-content-' + block.id);
          const columns = block.columns!.length;
          expect(table).toHaveStyle({ width: Math.max(430, columns * 143) });
          const renderedRows = table.findAll(n => typeof n.type === 'string'
            && String(n.type) === 'View' && StyleSheet.flatten(n.props.style)?.flexDirection === 'row');
          expect(renderedRows.length).toBe(block.rows!.length + 1);
          renderedRows.forEach((r, i) => {
            expect(r.children.length).toBe(columns);
            if (i > 0) for (const cell of block.rows![i - 1]) for (const run of cell)
              expect(r).toHaveTextContent(reportRunText(run), { exact: false });
          });
        } else {
          for (const run of block.runs ?? block.items?.flat() ?? []) expect(rendered).toHaveTextContent(reportRunText(run).trim(), { exact: false });
        }
      }
    }
  };
  await open();
  expect(screen.getByTestId('report-bar-reject')).toBeEnabled();
  assertDocument();
  screen.unmount();
  render(<ReportViewerModal visible streamId={ref.stream_id} onClose={jest.fn()} />);
  await act(flush);
  assertDocument();
  expect(messages('asset.get').at(-1)).toEqual({ type: 'asset.get', ...row });
});

it('B2 draws a projected report with the daemon’s flat list of whole, section, block, part and reply comments', async () => {
  // Unmodified asset.comments.list from the schema 2 daemon at 714fe56e, after Submit and a seat reply.
  const projection: ReportBody = example('all-options', 1);
  const { asset } = legacyList;
  mockCommand.mockImplementation(async msg => {
    switch (msg.type) {
      case 'asset.list': return { assets: [asset] };
      case 'asset.get': return { asset: { ...asset, body: JSON.stringify(projection) }, body_projected: true };
      case 'asset.comments.list': return legacyList;
      case 'asset.read.set': return {};
      default: throw new Error(msg.type);
    }
  });
  render(<ReportViewerModal visible streamId={asset.stream_id} onClose={jest.fn()} />);
  await act(flush);
  expect(messages('asset.comments.list')).toHaveLength(1);
  for (const section of projection.sections) {
    expect(screen.getByTestId('report-section-' + section.id)).toHaveTextContent(section.title, { exact: false });
    for (const block of section.blocks) expect(screen.getByTestId('report-block-' + block.id)).toBeTruthy();
  }
  expect(joined()).not.toMatch(/undefined|null|unsupported|placeholder|NaN|could not/i);
  // The installed viewer only has block threads. Neither null anchor belongs on a block.
  expect(screen.getByTestId('report-table-comment-totals')).toHaveTextContent('COMMENT');
  expect(screen.getByTestId('report-table-comment-trend')).toHaveTextContent('COMMENTS 1');
  expect(screen.getByTestId('report-table-comment-rates')).toHaveTextContent('COMMENTS 2');
  await press('report-table-comment-trend');
  expect(screen.getByTestId('report-comment-list')).toHaveTextContent('note block', { exact: false });
  expect(joined()).not.toMatch(/note whole|note section|note part|undefined|null|NaN/);
  await act(async () => { fireEvent.press(within(screen.getByTestId('report-comment-sheet')).getByText('✕')); await flush(); });
  await press('report-table-comment-rates');
  const list = screen.getByTestId('report-comment-list');
  for (const text of ['note part', 'fixture:mate', 'answer']) expect(list).toHaveTextContent(text, { exact: false });
  expect(joined()).not.toMatch(/note whole|note section|note block|undefined|null|NaN/);
});

it('B2 shows the old viewer refusal, rolls back the optimistic comment and keeps the draft', async () => {
  document = example('para', 1);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  write = () => { throw new Error('report_needs_new_client'); };
  render(<ReportViewerModal visible streamId={ref.stream_id} onClose={jest.fn()} />);
  await act(flush);
  await press('report-block-p');
  fireEvent.changeText(screen.getByTestId('report-comment-input'), 'Please clarify');
  await press('report-comment-send');
  expect(alert).toHaveBeenCalledWith('Comment not sent', 'report_needs_new_client');
  expect(screen.getByTestId('report-comment-input').props.value).toBe('Please clarify');
  expect(screen.queryByText('Please clarify')).toBeNull();
  expect(messages('asset.comment.add')[0]).not.toHaveProperty('expected_revision');
});

it.each(examples)('renders the stored v2 %s with every block reachable', async name => {
  const stored: ReportDocument = example(name, 2);
  document = stored;
  if (!stored.sections[0]?.needs_decision) review = { ...review, asked: [], left: 0 };
  await open();
  for (const block of stored.intro ?? []) expect(screen.getByTestId('block-' + block.id)).toBeTruthy();
  for (const section of stored.sections) {
    await press('row-' + section.id);
    for (const block of section.blocks) expect(screen.getByTestId('block-' + block.id)).toBeTruthy();
  }
  expect(messages('asset.comments.list')).toHaveLength(0);
});

it('25–27: points at title, intro, section, block and published list and facts parts. Motion cancels a hold', async () => {
  document.sections[0].blocks.push(...example('list', 2).sections[0].blocks);
  await open();
  hold('report-title');
  fireEvent(field(), 'keyPress', { nativeEvent: { key: 'Escape' } });
  expect(screen.queryByTestId('report-review-field')).toBeNull();
  hold('report-title');
  await send('Report');
  hold('hold-totals');
  await send('Totals');
  await press('comment-pool');
  await send('Whole section');
  const part = screen.getByTestId('part-l-1');
  fireEvent(part, 'touchStart', { nativeEvent: { pageX: 10, pageY: 20 } });
  fireEvent(part, 'touchMove', { nativeEvent: { pageX: 10, pageY: 40 } });
  hold('part-l-1');
  expect(screen.queryByTestId('report-review-field')).toBeNull();
  fireEvent(part, 'touchStart', { nativeEvent: { pageX: 10, pageY: 20 } });
  hold('part-l-1');
  expect(part).toHaveStyle({ backgroundColor: listThemes()[0].palette.partner + '22' });
  fireEvent(screen.getByTestId('report-outline'), 'touchStart');
  expect(screen.queryByTestId('report-review-field')).toBeNull();
  hold('part-l-1');
  await send('List');
  hold('part-notes-0');
  await send('Fact');
  hold('hold-limit');
  await send('Change');
  expect(messages('asset.comment.add')).toEqual([
    { section_id: 'intro', body: 'Report' }, { section_id: 'intro', block_id: 'totals', body: 'Totals' },
    { section_id: 'pool', body: 'Whole section' }, { section_id: 'pool', block_id: 'l', part: 1, body: 'List' },
    { section_id: 'pool', block_id: 'notes', part: 0, body: 'Fact' },
    { section_id: 'pool', block_id: 'limit', body: 'Change' },
  ].map(x => ({ ...x, type: 'asset.comment.add', ...row, expected_revision: 3 })));
});

it('25, 27, 30: counts staged entries across anchors, edits and deletes a draft, dims sent threads', async () => {
  const draft = { ...thread, comment_id: 'top', sent_revision: null, replies: [], waits_on: 'author' as const };
  const reply = { ...thread.replies[0], comment_id: 'mine', author: 'operator', text: 'Follow up', sent_revision: null };
  const fact = { ...thread, block_id: 'notes', part: 0, waits_on: 'author' as const, replies: [...thread.replies, reply] };
  review = { ...review, comments: [draft, fact, { ...draft, comment_id: 'two', text: 'Second' }],
    unsent: { accepts: 0, entries: 3 }, left: 0, asked: [{ section_id: 'pool', state: 'commented' }] };
  await open();
  expect(screen.getByTestId('comment-pool')).toHaveTextContent('3');
  expect(screen.getByTestId('report-bar-submit')).toHaveTextContent('Submit · 3 comments');
  await press('row-pool');
  inOrder(['Why?', 'Second', 'Queue', 'Build team', 'Why?', 'Peak load', 'Follow up']);
  expect(screen.queryByTestId('delete-c1')).toBeNull();
  await press('edit-mine');
  expect(field().props.value).toBe('Follow up');
  await send('Clarify');
  expect(messages('asset.comment.edit')[0]).toMatchObject({ comment_id: 'mine', expected_revision: 3, body: 'Clarify' });
  await press('delete-top');
  expect(messages('asset.comment.delete')[0]).toMatchObject({ comment_id: 'top', expected_revision: 3 });
  review = { ...review, comments: [{ ...fact, replies: [], sent_revision: 3 }], unsent: { accepts: 0, entries: 0 } };
  await update();
  expect(screen.getByTestId('comment-pool')).toHaveTextContent('1');
  expect(screen.getByTestId('comment-pool')).toHaveStyle({ opacity: 0.55 });
});

it('27–28: records, cancels, recovers inline from transcription failure, sends without preview and drops a late take', async () => {
  document = example('para', 2);
  review.comments = [{ ...thread, section_id: 'intro' }];
  await open();
  inOrder([ref.stream_id, 'Why?', 'Peak load', 'Workers']);
  await press('comment-pool');
  await press('report-review-mic');
  await press('voice-recording-strip-discard');
  expect(mockMic.cancel).toHaveBeenCalled();
  await press('report-review-mic');
  mockMic.stop.mockRejectedValueOnce(new Error('no speech'));
  await press('report-review-send');
  expect(joined()).toContain('Try recording again');
  expect(field().props.value).toBe('');
  expect(messages('asset.comment.add')).toHaveLength(0);
  await press('report-review-mic');
  await press('report-review-send');
  expect(messages('asset.comment.add')[0]).toMatchObject({ expected_revision: 3, section_id: 'pool', body: 'Spoken comment' });
  expect(joined()).not.toContain('Spoken comment');
  let finish!: (text: string) => void;
  mockMic.stop.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await press('comment-pool');
  await press('report-review-mic');
  await press('report-review-send');
  review = { ...review, revision: 4 };
  await update();
  await act(async () => { finish('Late'); await flush(); });
  expect(messages('asset.comment.add')).toHaveLength(1);
});

it('29: keeps the horizontal progress layout inside the sticky child whose style React Native replaces', async () => {
  await open();
  const scroll = screen.UNSAFE_getAllByType(ScrollView).find(view => view.props.stickyHeaderIndices?.length)!;
  const [index] = scroll.props.stickyHeaderIndices;
  const sticky = React.Children.toArray(scroll.props.children)[index] as React.ReactElement<{ children: React.ReactNode }>;
  const row = React.Children.only(sticky.props.children) as React.ReactElement<{ testID: string }>;
  expect(row.props.testID).toBe('review-progress');
  expect(screen.getByTestId('review-progress')).toHaveStyle({ flexDirection: 'row', alignItems: 'center' });
  expect(screen.getByTestId('review-advance')).toHaveStyle({ marginLeft: 'auto' });
  inOrder(['0', 'of', '1', 'Accept the rest']);
});

it('29: draws daemon states and accepts only open sections', async () => {
  document.sections.push(...['a', 'b', 'c', 'd'].map(id => ({ id, title: id, blocks: [] })));
  review = { ...review, asked: [{ section_id: 'pool', state: 'open' }, { section_id: 'a', state: 'accepted' },
    { section_id: 'b', state: 'commented' }, { section_id: 'c', state: 'done' }, { section_id: 'd', state: 'open' }], left: 2 };
  await open();
  const palette = listThemes()[0].palette;
  expect(screen.getByTestId('review-progress')).toHaveTextContent(/3 of 5/);
  for (const [id, color] of Object.entries({ pool: palette.lineStrong, a: palette.green, b: palette.partner, c: palette.partner })) {
    expect(screen.getByTestId('segment-' + id)).toHaveStyle({ backgroundColor: color });
  }
  await press('review-advance');
  expect(messages('asset.section.accept').map(m => m.section_id)).toEqual(['pool', 'd']);
});

it('29–30: Next cycles open sections, highlights the answer and offers Reply and Resolve', async () => {
  document.sections.push({ id: 'last', title: 'Last', blocks: [] });
  review = { ...review, comments: [thread], asked: [...review.asked, { section_id: 'last', state: 'open' }], left: 2 };
  await open();
  expect(screen.getByTestId('review-advance')).toHaveTextContent(/Next/);
  await press('review-advance');
  inOrder(['Why?', 'host:seat', 'Peak load', 'Resolve', 'Reply']);
  expect(screen.getByText('host:seat')).toHaveStyle({ color: listThemes()[0].palette.amber });
  await press('review-advance');
  expect(screen.getByTestId('row-last').props.accessibilityState.expanded).toBe(true);
  await press('review-advance');
  expect(messages('asset.section.accept')).toHaveLength(0);
  await press('reply-c1');
  await send('Agreed');
  expect(messages('asset.comment.add')).toEqual([{ type: 'asset.comment.add', ...row,
    parent_comment_id: 'c1', body: 'Agreed', expected_revision: 3 }]);
  write = () => { review = { ...review, comments: [] }; };
  await press('resolve-c1');
  expect(messages('asset.comment.resolve')[0]).toMatchObject({ comment_id: 'c1', resolved: true, expected_revision: 3 });
  expect(joined()).not.toContain('Peak load');
});

it('31–32: partial Submit stays, Done closes and never uses the old answer path', async () => {
  review = { ...read.review } as Review;
  await open();
  write = () => { review = { ...review, accepts: [{ section_id: 'pool', sent: true }], unsent: { accepts: 0, entries: 0 } }; };
  await press('report-bar-submit');
  expect(messages('asset.review.submit')[0]).toEqual({ type: 'asset.review.submit', ...row,
    expected_revision: 3, question_id: 'q-review-report', submit_id: expect.any(String) });
  expect(joined()).toContain('Sent to host:seat · 1 accepted');
  expect(screen.getByTestId('report-bar-submit')).toBeDisabled();
  review = { ...review, left: 0, asked: [{ section_id: 'pool', state: 'accepted' }], comments: [] };
  await update();
  expect(screen.getByTestId('report-bar-submit')).toHaveTextContent('Done');
  await press('report-bar-submit');
  expect(screen.queryByTestId('report-outline')).toBeNull();
  const submits = messages('asset.review.submit');
  expect(submits).toHaveLength(2);
  expect(submits[0].submit_id).not.toBe(submits[1].submit_id);
  expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
});

it('32: retries an unacknowledged submission with the same id across reconnect', async () => {
  review = { ...read.review } as Review;
  await card();
  write = () => { throw new Error('Link lost'); };
  await press('report-submit');
  expect(joined()).toContain('The review could not be saved. Try again.');
  for (const connected of [false, true]) {
    await act(async () => { harness.state.connected = connected; notify(); await flush(); });
  }
  write = () => {};
  await press('report-submit');
  const submits = messages('asset.review.submit');
  expect(submits).toHaveLength(2);
  expect(submits[1].submit_id).toBe(submits[0].submit_id);
  expect(joined()).toContain('Sent to host:seat');
});

it('keeps a pending final receipt and retries the same Submit after a refresh', async () => {
  review = { ...review, left: 0, asked: [{ section_id: 'pool', state: 'accepted' }],
    accepts: [{ section_id: 'pool', sent: false }], unsent: { accepts: 1, entries: 0 } };
  await open();
  submitDelivery = 'pending';
  write = () => { review = { ...review, accepts: [{ section_id: 'pool', sent: true }], unsent: { accepts: 0, entries: 0 } }; };
  await press('report-bar-submit');
  expect(joined()).toContain('Delivery pending');
  expect(joined()).not.toContain('Sent to host:seat');
  expect(screen.getByTestId('report-bar-submit')).toBeEnabled();

  submitDelivery = 'superseded';
  await press('report-bar-submit');
  expect(joined()).toContain('Submission superseded');
  expect(screen.getByTestId('report-bar-submit')).toBeDisabled();
  const submits = messages('asset.review.submit');
  expect(submits).toHaveLength(2);
  expect(submits[1].submit_id).toBe(submits[0].submit_id);
  expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
});

it('retries the saved final with its original id when its response is lost', async () => {
  review = { ...review, left: 0, asked: [{ section_id: 'pool', state: 'accepted' }],
    accepts: [{ section_id: 'pool', sent: false }], unsent: { accepts: 1, entries: 0 } };
  await open();
  submitDelivery = 'pending';
  write = () => {
    review = { ...review, accepts: [{ section_id: 'pool', sent: true }], unsent: { accepts: 0, entries: 0 } };
    throw new Error('Submit response lost after commit');
  };
  await press('report-bar-submit');
  expect(screen.getByTestId('report-bar-submit')).toBeEnabled();
  expect(screen.getByTestId('report-bar-submit')).toHaveTextContent('Done');
  submitDelivery = 'superseded';
  write = () => {};
  await press('report-bar-submit');
  const submits = messages('asset.review.submit');
  expect(submits).toHaveLength(2);
  expect(submits[1].submit_id).toBe(submits[0].submit_id);
  expect(joined()).toContain('Submission superseded');
});

it('32: fresh drafts from another client use a new submission after a lost response', async () => {
  review = read.review as Review;
  await card();
  write = () => { throw new Error('Disconnected'); };
  await press('report-submit');
  review = { ...review, accepts: [], unsent: { accepts: 0, entries: 1 },
    comments: [{ ...thread, comment_id: 'other', waits_on: 'author', replies: [], sent_revision: null }] };
  await update();
  write = () => {};
  expect(screen.getByTestId('report-submit')).toHaveTextContent('Submit · 1 comment');
  await press('report-submit');
  const submits = messages('asset.review.submit');
  expect(submits[1].submit_id).not.toBe(submits[0].submit_id);
});

it('33: names the failed read, offers Retry and refuses to submit until both reads are sound', async () => {
  mockCommand.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ asset: published() });
  await card();
  expect(screen.queryByTestId('report-reject')).toBeNull();
  expect(screen.getByTestId('report-accept')).toBeDisabled();
  expect(joined()).toContain('Could not load the report.');
  await press('report-retry');
  expect(joined()).toContain('Could not load the report review.');
  expect(screen.getByTestId('report-accept')).toBeDisabled();
  review = read.review as Review;
  await press('report-retry');
  expect(screen.getByTestId('report-submit')).toBeEnabled();
});

it('33: stale write reads a fresh revision read-only until the old card clears', async () => {
  await open();
  write = () => {
    document = { ...document, title: 'New publication' };
    review = { ...review, revision: 4 };
    throw new Error('report_stale');
  };
  await press('accept-pool');
  expect(joined()).toContain('New publication');
  expect(screen.getByTestId('accept-pool')).toBeDisabled();
  expect(screen.getByTestId('report-bar-submit')).toBeDisabled();
  expect(messages('asset.get')).toHaveLength(2);
  await act(async () => { harness.state.notifications = []; notify(); await flush(); });
  expect(screen.queryByTestId('report-outline')).toBeNull();
});

it.each(listThemes())('34–35: draws numbers, charts, facts, change and a sortable typed table in $name with no network', async theme => {
  setActiveTheme(theme.name);
  const request = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network request'));
  const stored: ReportDocument = example('all-options', 2);
  document = stored;
  const blocks = stored.sections[0].blocks;
  blocks.push({ id: 'zero', type: 'chart', kind: 'bar', title: 'Empty', show_percent: true,
    rows: [{ label: 'Idle', value: 0 }] });
  blocks.push({ id: 'second', type: 'chart', title: 'Variation', kind: 'line', labels: ['A', 'B'],
    series: [{ name: 'One', values: [-0.5, 1] }, { name: 'Two', values: [1, 1] }] });
  const line = blocks[0];
  if (line.type === 'chart' && line.kind === 'line') line.series[0].values = [-1234.567, 1.2];
  await open();
  await press('row-pool');
  expect(screen.getByTestId('report-outline')).toHaveStyle({ backgroundColor: theme.palette.ink });
  expect(screen.getByTestId('block-totals')).toHaveTextContent(/42.*\+2.*Jobs/);
  const trend = screen.getByTestId('block-trend');
  expect(trend).toHaveTextContent(/Queue.*Median/);
  expect(trend.findAllByType(SvgText).map(n => n.props.children)).toEqual(['Release', '-1,234.57s', '1.2s', 'Mon', 'Tue']);
  expect(trend.findAllByType(Line).filter(n => n.props.strokeDasharray).length).toBe(1);
  expect(screen.getByTestId('block-load')).toHaveTextContent(/Load.*Build.*12.*100%/);
  expect(screen.getByTestId('block-zero')).not.toHaveTextContent(/%|NaN/);
  const split = screen.getByTestId('block-mix');
  expect(split).toHaveTextContent(/Mix.*Build.*12.*Test.*30/);
  const widths = split.findAll(n => typeof n.type === 'string' && !!StyleSheet.flatten(n.props.style)?.width)
    .map(n => parseFloat(StyleSheet.flatten(n.props.style).width));
  expect(widths).toHaveLength(2);
  expect(widths[0]).toBeCloseTo(12 / 42 * 100);
  expect(widths[1]).toBeCloseTo(30 / 42 * 100);
  expect(screen.getByTestId('block-limit')).toHaveTextContent(/Workers.*4.*→.*6/);
  expect(screen.getByText('4')).toHaveStyle({ textDecorationLine: 'line-through' });
  expect(screen.getByTestId('part-notes-0')).toHaveTextContent(/Owner.*Build team/);
  expect(screen.getByTestId('table-rates').props.horizontal).toBe(true);
  expect(screen.getByText('Busy')).toHaveStyle({ color: theme.palette.amber });
  await press('sort-rates-1');
  expect(request).not.toHaveBeenCalled();
  expect(harness.blobs).not.toHaveBeenCalled();
  expect(mockCommand.mock.calls.map(([m]) => m.type)).toEqual(['asset.get']);
});

it('35: sorts every type in both directions with stable ties, empty cells last and published comment anchors', async () => {
  const stored: ReportDocument = example('typed-table', 2);
  document = stored;
  const table = stored.sections[0].blocks[0];
  if (table.type !== 'table') throw new Error('Expected table');
  table.rows = [
    [['zed'], 11, 20, { text: 'Beta' }], [[{ type: 'code', text: 'alpha' }], 2, 10, { text: 'alpha' }],
    [['Beta'], 2, 0, { text: 'ALPHA' }], [['Other'], null, null, null],
    [[], null, null, null], [[''], null, null, null],
    [['ALPHA'], 11, 20, { text: 'Beta' }],
  ];
  await open();
  await press('row-pool');
  const parts = () => screen.getAllByTestId(/^part-rates-/).map(r => r.props.testID.slice(-1)).join('');
  expect(parts()).toBe('0123456');
  for (const [col, first, second] of [
    [0, '1623045', '0321645'], // Text, including an empty runs array and an empty string.
    [1, '1206345', '0612345'], // Number
    [2, '2106345', '0612345'], // Bar, including zero
    [3, '1206345', '0612345'], // Status
  ]) {
    await press('sort-rates-' + col);
    expect(parts()).toBe(first);
    await press('sort-rates-' + col);
    expect(parts()).toBe(second);
  }
  expect(screen.getByTestId('part-rates-1').findAll(n => typeof n.type === 'string'
    && StyleSheet.flatten(n.props.style)?.width === '50%').length).toBe(1);
  await press('sort-rates-1');
  hold('part-rates-1');
  write = () => {
    review = { ...review, comments: [{ ...thread, text: 'This pool', block_id: 'rates', part: 1 }] };
  };
  await send('This pool');
  expect(messages('asset.comment.add')[0]).toMatchObject({ section_id: 'pool', block_id: 'rates', part: 1, expected_revision: 3 });
  inOrder(['alpha', 'This pool', 'Beta', 'zed']);
  await press('sort-rates-1');
  inOrder(['zed', 'alpha', 'This pool', 'Beta', 'Other']);
});

it('35: limits rows to twenty until Show all and preserves order of ties across the boundary', async () => {
  const stored: ReportDocument = example('table', 2);
  const table = stored.sections[0].blocks[0];
  if (table.type !== 'table') throw new Error('Expected table');
  table.rows = Array.from({ length: 21 }, () => [['Same']]);
  document = stored;
  await open();
  await press('row-pool');
  expect(screen.getAllByTestId(/^part-t-/)).toHaveLength(20);
  await press('sort-t-0');
  await press('all-t');
  expect(screen.getAllByTestId(/^part-t-/)[20].props.testID).toBe('part-t-20');
});

function drift(id: string, dx: number, dy: number) {
  const target = screen.getByTestId(id);
  const point = (x: number, y: number) => ({ nativeEvent: { pageX: x, pageY: y } });
  fireEvent(target, 'touchStart', point(80, 200));
  fireEvent(target, 'touchMove', point(83, 200));
  fireEvent(target, 'touchMove', point(80 + dx, 200 + dy));
  fireEvent(target, 'longPress');
}

it.each(['part-notes-0', 'report-title'])('F1 holds %s within ten points and cancels beyond the radius', async id => {
  await open();
  await press('row-pool');
  drift(id, 0, -40);
  expect(screen.queryByTestId('report-review-field')).toBeNull();
  drift(id, 7, 8);
  expect(screen.queryByTestId('report-review-field')).toBeNull();
  drift(id, 6, 8);
  expect(field()).toBeTruthy();
  fireEvent(screen.getByTestId('report-outline'), 'touchStart');
  drift(id, 3, 0);
  expect(field()).toBeTruthy();
});

it('F11 ignores title taps and holds to comment on the entire report', async () => {
  await open();
  await press('report-title');
  expect(screen.queryByTestId('report-review-field')).toBeNull();
  hold('report-title');
  await send('Whole');
  expect(messages('asset.comment.add')[0]).toEqual({ type: 'asset.comment.add', ...row,
    section_id: 'intro', body: 'Whole', expected_revision: 3 });
});

it.each(['asset.removed', 'disconnect', 'asset.update'])('F2 retains disabled legacy decisions after %s', async reason => {
  document = example('table', 1);
  await card();
  expect(screen.getByTestId('report-reject')).toBeEnabled();
  await act(async () => {
    if (reason === 'disconnect') {
      harness.state.connected = false;
      notify();
    } else {
      mockCommand.mockRejectedValueOnce(new Error('asset_not_found'));
      for (const listener of (globalThis as any).reportListeners) listener({ type: reason, ...row });
    }
    await flush();
  });
  for (const name of ['Accept', 'Reject']) {
    const button = screen.getByTestId('report-' + name.toLowerCase());
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent(name);
  }
});

it.each([0, 7])('F3 leaves readable schema %i on the legacy card and viewer', async schema_version => {
  document = { ...example('table', 1), schema_version };
  await open();
  expect(screen.getByTestId('report-bar-reject')).toBeEnabled();
  expect(screen.getByTestId('report-block-t')).toHaveTextContent(/West/);
});

it.each(['hold-limit', 'row-pool', 'row-extra', 'comment-extra', 'review-advance'])(
  'F4 keeps words on the original part through %s', async target => {
    document.sections.push({ id: 'extra', title: 'Other', blocks: [] });
    review = { ...review, comments: [thread], asked: [...review.asked, { section_id: 'extra', state: 'open' }], left: 2 };
    await open();
    await press('row-pool');
    hold('part-notes-0');
    fireEvent.changeText(field(), 'Keep this');
    if (target === 'hold-limit') hold(target);
    else await press(target);
    expect(field().props.value).toBe('Keep this');
    await press('report-review-send');
    expect(messages('asset.comment.add')).toEqual([{ type: 'asset.comment.add', ...row, section_id: 'pool',
      block_id: 'notes', part: 0, expected_revision: 3, body: 'Keep this' }]);
    expect(screen.queryByTestId('report-review-field')).toBeNull();
  });

it.each(['sort', 'Next', 'update'])('F5 reveals a thread beyond the first twenty rows after %s', async action => {
  const stored: ReportDocument = example('table', 2);
  const table = stored.sections[0].blocks[0];
  if (table.type !== 'table') throw new Error('Expected table');
  table.rows = Array.from({ length: 23 }, (_, i) => [[String(99 - i)]]);
  document = stored;
  const note = { ...thread, block_id: 't', part: action === 'sort' ? 0 : 21 };
  if (action !== 'update') review.comments = [note];
  await open();
  await press(action === 'Next' ? 'review-advance' : 'row-pool');
  if (action !== 'Next') expect(screen.getAllByTestId(/^part-t-/)).toHaveLength(20);
  if (action === 'sort') await press('sort-t-0');
  if (action === 'update') { review.comments = [note]; await update(); }
  expect(screen.getAllByTestId(/^part-t-/)).toHaveLength(23);
  expect(screen.getByTestId('thread-c1')).toHaveTextContent(/Peak load/);
  expect(screen.queryByTestId('all-t')).toBeNull();
});

it('F6 explains refused writes in the box and bar and logs only the code', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  await open();
  await press('comment-pool');
  write = () => { throw new Error('comment_anchor_invalid'); };
  await send('Check again');
  expect(field().props.value).toBe('Check again');
  expect(joined()).toContain('This part of the report is no longer available.');
  write = () => { throw Object.assign(new Error('Internal details'), { errorCode: 'report_card_missing' }); };
  await press('accept-pool');
  expect(joined()).toContain('This card is no longer open.');
  expect(joined()).not.toMatch(/comment_anchor_invalid|report_card_missing|Internal details/);
  expect(warn.mock.calls.flat()).toEqual(expect.arrayContaining(['report_card_missing', 'comment_anchor_invalid']));
});

it('F7 uses live session names for title, answers, replies and receipt, falling back to stream ids', async () => {
  review = { ...read.review, comments: [{ ...thread, replies: [...thread.replies,
    { ...thread.replies[0], author: 'host:other', comment_id: 'r2', text: 'Also ready' }] }] } as Review;
  await open();
  await press('row-pool');
  expect(screen.getByTestId('report-title')).toHaveTextContent(/host:seat/);
  act(() => {
    harness.state.sessions = [...harness.state.sessions, { ...harness.state.sessions[0], stream_id: ref.stream_id, display_name: 'Astra' },
      { ...harness.state.sessions[0], stream_id: 'host:other', display_name: 'Sol' }];
    notify();
  });
  inOrder(['Astra', 'revision', 'Why?', 'Astra', 'Peak load', 'Sol', 'Also ready']);
  expect(mockCommand).toHaveBeenCalledTimes(1);
  await press('report-bar-submit');
  expect(joined()).toContain('Sent to Astra');
});

it('F8 refreshes the ordinary list with legacy reads only', async () => {
  await card();
  expect(getSessionReports(ref.stream_id)).toHaveLength(0);
  document = example('table', 1);
  await update();
  expect(getSessionReports(ref.stream_id)).toEqual([published()]);
});

it('F8 opens a seeded legacy report without a network request', async () => {
  document = example('table', 1);
  enableReportViewerHarnessMode();
  harnessSeedReports(ref.stream_id, [published()]);
  await open();
  expect(screen.getByTestId('report-block-t')).toHaveTextContent(/West/);
  expect(mockCommand).not.toHaveBeenCalled();
});

it.each(['intro', 'pool', 'part'])('D1 recovers a reply after its %s thread is resolved elsewhere', async where => {
  const section_id = where === 'intro' ? 'intro' : 'pool';
  review.comments = [{ ...thread, section_id, ...(where === 'part' ? { block_id: 'notes', part: 0 } : {}) }];
  await open();
  if (where !== 'intro') await press('row-pool');
  await press('reply-c1');
  fireEvent.changeText(field(), 'Half a reply');
  review.comments = [];
  await update();
  expect(field().props.value).toBe('Half a reply');
  if (where === 'intro') inOrder(['Comment', 'Jobs', 'Workers']);
  else inOrder(['Workers', 'Comment', 'Queue']);
  await send('Half a reply, finished');
  expect(messages('asset.comment.add')).toEqual([{ type: 'asset.comment.add', ...row, expected_revision: 3,
    section_id, body: 'Half a reply, finished' }]);
  expect(screen.queryByTestId('report-review-field')).toBeNull();
  await press('report-close');
  expect(screen.queryByTestId('report-outline')).toBeNull();
});

it.each(['row', 'block'])('D1 keeps the words as a section comment when the table %s disappears', async removed => {
  const stored: ReportDocument = example('typed-table', 2);
  const blocks = stored.sections[0].blocks;
  const table = blocks[0];
  if (table.type !== 'table') throw new Error('Expected table');
  document = stored;
  await open();
  await press('row-pool');
  hold('part-rates-1');
  fireEvent.changeText(field(), 'Review West');
  if (removed === 'row') table.rows.pop();
  else blocks.pop();
  await update();
  expect(field().props.value).toBe('Review West');
  await press('report-review-send');
  expect(messages('asset.comment.add')).toEqual([{ type: 'asset.comment.add', ...row, expected_revision: 3,
    section_id: 'pool', body: 'Review West' }]);
});

it('D1b and D2 keep or discard unsaved words from either close path and block Submit while editing', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  review = read.review as Review;
  await open();
  expect(screen.getByTestId('report-bar-submit')).toBeEnabled();
  await press('comment-pool');
  fireEvent.changeText(field(), 'Still typing');
  expect(screen.getByTestId('report-bar-submit')).toBeDisabled();
  await press('report-bar-submit');
  expect(messages('asset.review.submit')).toHaveLength(0);
  await press('report-close');
  const [title, message, choices] = alert.mock.calls[0];
  expect(choices?.map(button => button.text)).toEqual(['Keep editing', 'Discard and close']);
  act(() => { choices![0].onPress?.(); });
  expect(field().props.value).toBe('Still typing');
  fireEvent(screen.getByTestId('report-outline'), 'requestClose');
  const [otherTitle, otherMessage, otherChoices] = alert.mock.calls[1];
  expect([otherTitle, otherMessage]).toEqual([title, message]);
  expect(otherChoices?.map(button => button.text)).toEqual(['Keep editing', 'Discard and close']);
  act(() => { otherChoices![1].onPress?.(); });
  expect(screen.queryByTestId('report-outline')).toBeNull();
  await press('report-open');
  expect(screen.getByTestId('report-bar-submit')).toBeEnabled();
  await press('comment-pool');
  expect(field().props.value).toBe('');
  expect(messages('asset.comment.add')).toHaveLength(0);
});

async function editSavedComment() {
  document.sections.push({ id: 'extra', title: 'Other', blocks: [] });
  const saved: Thread = { ...thread, comment_id: 'saved', text: 'Original', sent_revision: null,
    replies: [], waits_on: 'author' };
  review = { ...review, comments: [thread, saved], unsent: { accepts: 0, entries: 1 },
    asked: [...review.asked, { section_id: 'extra', state: 'open' }], left: 2 };
  await open();
  await press('row-pool');
  await press('edit-saved');
  expect(field().props.value).toBe('Original');
}

it('D3 treats an unchanged or reverted edit as empty for outside touch, Submit and close', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await editSavedComment();
  fireEvent(screen.getByTestId('report-outline'), 'touchStart');
  expect(screen.queryByTestId('report-review-field')).toBeNull();
  await press('edit-saved');
  expect(screen.getByTestId('report-bar-submit')).toBeEnabled();
  fireEvent.changeText(field(), 'Revised');
  expect(screen.getByTestId('report-bar-submit')).toBeDisabled();
  fireEvent.changeText(field(), 'Original');
  expect(screen.getByTestId('report-bar-submit')).toBeEnabled();
  await press('report-close');
  expect(alert).not.toHaveBeenCalled();
  expect(screen.queryByTestId('report-outline')).toBeNull();
  expect(messages('asset.comment.edit')).toHaveLength(0);
});

it.each(['row-pool', 'review-advance'])('D2 recording blocks %s until cancellation restores the unchanged edit', async id => {
  await editSavedComment();
  await press('report-review-mic');
  expect(screen.getByTestId('review-advance')).toHaveTextContent(/Next/);
  await press(id);
  expect(screen.getByTestId('row-pool').props.accessibilityState.expanded).toBe(true);
  expect(screen.getByTestId('row-extra').props.accessibilityState.expanded).toBe(false);
  expect(screen.getByTestId('report-bar-submit')).toBeDisabled();
  expect(mockMic.cancel).not.toHaveBeenCalled();
  await press('voice-recording-strip-discard');
  expect(field().props.value).toBe('Original');
  await press(id);
  expect(screen.getByTestId('row-pool').props.accessibilityState.expanded).toBe(false);
  expect(screen.getByTestId('row-extra').props.accessibilityState.expanded).toBe(id === 'review-advance');
  expect(screen.queryByTestId('report-review-field')).toBeNull();
  expect(screen.getByTestId('report-bar-submit')).toBeEnabled();
});
