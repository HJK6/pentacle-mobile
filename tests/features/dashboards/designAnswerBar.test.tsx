import React from 'react';
import { StyleSheet, View } from 'react-native';
import DashboardScreen from '../../../app/pentacle/dashboard/[dashboardId]';
import QuestionDeckCard from '../../../src/components/questions/QuestionDeckCard';
import DesignAnswerBar from '../../../src/features/dashboards/DesignAnswerBar';
import { designDashboardHref } from '../../../src/features/dashboards/designEmbed';
import { createDesignGlanceReader, resetDesignGlanceForTests } from '../../../src/features/dashboards/designGlance';
import { reviewDesignHref, reviewTilesFromDeck } from '../../../src/features/dashboards/reviewTiles';
import { selectQuestionDeck } from '../../../src/components/questions/questionSelectors';
import { ASSISTANT_STREAM_ID } from '../../../src/services/assistantIdentity';
import { baseState, session, SESSION_B } from '../../questions/fixtures';
import { act, fireEvent, fixtureCard, flush, harness, notificationFor, notify, press, render, resetHarness, screen } from '../../questions/typedHarness';
import { resetReviewIndexForTests } from '../../../src/components/questions/typed/ReviewCard';

let mockParams: Record<string, string> = {};
let mockFocused = true;
let mockPolicy: unknown;
const mockVerify = jest.fn();
const mockDenied = new Set<(id:string) => void>();
const mockTransport = {scopeGeneration: 1, socketGeneration: 1, ready: true};
jest.mock('expo-constants', () => require('../../helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => ({
  useRouter: () => require('../../questions/typedHarness').harness.router,
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('react-native-webview', () => ({ WebView: require('react-native').View }));
jest.mock('../../../src/services/chatOpenNavigation', () => ({ performChatOpenNavigation: jest.fn() }));
jest.mock('../../../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../../../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('../../../src/components/Starfield', () => () => null);
jest.mock('../../../src/services/pentacleStream', () => {
  const h = () => require('../../questions/typedHarness').harness;
  return {
    ...jest.requireActual('../../../src/services/pentacleStream'),
    getHostedDashboardPolicy: () => mockPolicy,
    subscribeHostedDashboardPolicy: () => () => {},
    verifyThreadQuestion: (binding: unknown) => mockVerify(binding),
    subscribeChatDenial(listener: (id:string) => void) {
      mockDenied.add(listener);
      return () => mockDenied.delete(listener);
    },
    voiceTransportSnapshot: () => mockTransport,
    subscribeVoiceTransport: () => () => {},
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

const ORIGIN = 'https://chat.example.ts.net';
const LISTING = `${ORIGIN}/api/designs`;
const ASKED = '2026-10-06T12:00:00.000Z';
const LATER = '2026-10-07T09:00:00.000Z';
const EARLIER = '2026-10-01T09:00:00.000Z';
const SET: string = fixtureCard('review').card.design.screens.map((item: any) => item.view_id).join(',');
const REVISION = fixtureCard('review').card.design.revision_id;
const REVISION_URL = `${LISTING}/altum/${REVISION}`;
const revisionManifest = { project_id: 'altum', revision_id: REVISION, complete: true,
  views: SET.split(',').map(id => ({ id })),
  designs: [{ id: 'govcon', nodes: SET.split(',').map(view => ({ type: 'screen', view })) }] };
const revisionFetch = jest.fn();
const router = harness.router as any;

type Reply = { status: number; changedAt?: string; etag?: string } | 'never';
let replies: Reply[];
const fetchMock = jest.fn((_url: string, _init?: any) => {
  const reply = replies.shift() ?? { status: 503 };
  if (reply === 'never') return new Promise(() => undefined);
  const body = { projects: [{ id: 'altum', revision_id: null, manifest: { views: [] }, designs: reply.changedAt ? [{ id: 'govcon', changed_at: reply.changedAt }] : [{ id: 'other', changed_at: LATER }] }] };
  return Promise.resolve({
    ok: reply.status >= 200 && reply.status < 300, status: reply.status,
    headers: { get: (name: string) => name.toLowerCase() === 'etag' ? reply.etag ?? null : null },
    json: async () => body,
  });
});

function review(id: string, patch: (source: any) => void = () => undefined, streamId = SESSION_B) {
  const source = fixtureCard('review');
  patch(source);
  const notification = notificationFor(source);
  return { ...notification, notification_id: id, dedup_key: id, answer_to_stream_id: streamId, created_at: ASKED, question: { ...notification.question, question_id: `q-${id}`, producer_stream_id: streamId } };
}
function seed(notifications: any[], extra: Record<string, unknown> = {}) {
  harness.state = { ...baseState({ sessions: [session(SESSION_B, 'Review')], notifications }), ...extra };
  notify();
}
const stale = (source: any) => { source.card.design.current = false; };
const answers = () => harness.actions.answerPrompt.mock.calls.map(([args]: any[]) => args);
const text = (id: string) => { const out: string[] = []; const walk = (n: any) => { if (typeof n === 'string') out.push(n); else n?.children?.forEach(walk); }; walk(screen.getByTestId(id)); return out.join(''); };
function finishDesignLoad() {
  const viewer = screen.getByTestId('design-webview', { includeHiddenElements: true });
  fireEvent(viewer, 'load', { nativeEvent: { url: viewer.props.source.uri } });
}
function openDesign(key = 'n-one:0', extra: Record<string, string> = {}, load = true) {
  mockParams = { dashboardId: 'design', projectId: 'altum', designId: 'govcon', viewIds: SET, revisionId: REVISION, reviewKey: key, ...extra };
  const view = render(<DashboardScreen />);
  if (load) finishDesignLoad();
  return view;
}
const settle = () => act(async () => { await flush(); });
const disabled = (id: string) => screen.getByTestId(id).props.accessibilityState?.disabled === true;

beforeEach(() => {
  resetHarness();
  resetReviewIndexForTests();
  resetDesignGlanceForTests();
  mockFocused = true;
  mockVerify.mockReset().mockResolvedValue(true);
  mockPolicy = { pentacleOrigin: ORIGIN, tailnetSuffix: 'example.ts.net' };
  replies = [{ status: 200, changedAt: EARLIER, etag: '"e1"' }];
  fetchMock.mockClear();
  revisionFetch.mockReset().mockResolvedValue({ ok: true, status: 200, json: async () => revisionManifest });
  (globalThis as any).fetch = (url: string, init?: any) => url === LISTING ? fetchMock(url, init) : revisionFetch(url, init);
  router.back = jest.fn();
  router.replace = jest.fn();
  router.canGoBack = jest.fn(() => true);
  seed([review('n-one')]);
});
afterEach(() => { jest.useRealTimers(); delete (globalThis as any).__PENTACLE_EXPO_CONFIG__; });

describe('U1 the route', () => {
  it('writes the key only together with a set', () => {
    const target = { project_id: 'altum', design_id: 'govcon' };
    expect(designDashboardHref({ ...target, view_ids: ['a', 'b'] }, 'n-one:0').params).toEqual({ dashboardId: 'design', projectId: 'altum', designId: 'govcon', viewIds: 'a,b', reviewKey: 'n-one:0' });
    expect(designDashboardHref({ ...target, view_id: 'a' }, 'n-one:0').params).toEqual({ dashboardId: 'design', projectId: 'altum', designId: 'govcon', viewId: 'a' });
    expect(designDashboardHref(target, 'n-one:0').params).not.toHaveProperty('reviewKey');
    // A set the builder refuses is left out, and the key with it.
    expect(designDashboardHref({ ...target, view_ids: ['BAD ID'] }, 'n-one:0').params).not.toHaveProperty('reviewKey');
  });
  it('shows the bar for an open design review with that key, carried by the route', async () => {
    openDesign();
    await settle();
    expect(screen.getByTestId('design-answer')).toBeTruthy();
  });
  it('waits for both the archived manifest and successful page load before an approval', async () => {
    openDesign('n-one:0', {}, false);
    await settle();
    expect(revisionFetch).toHaveBeenCalledWith(REVISION_URL, expect.objectContaining({ signal: expect.anything() }));
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
    expect(screen.getByTestId('design-review-unavailable')).toHaveTextContent('Waiting for the saved review to load…');
    finishDesignLoad();
    await settle();
    expect(screen.getByTestId('design-answer-approve')).toBeTruthy();
  });
  it('keeps review actions unavailable when the target has no recorded revision', async () => {
    mockParams = { dashboardId: 'design', projectId: 'altum', designId: 'govcon', viewIds: SET, reviewKey: 'n-one:0' };
    render(<DashboardScreen />);
    finishDesignLoad();
    await settle();
    expect(revisionFetch).not.toHaveBeenCalled();
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
    expect(screen.getByTestId('design-review-unavailable')).toHaveTextContent('The review has no recorded revision.');
  });
  it('keeps review actions unavailable when the archived revision is missing despite a loaded viewer', async () => {
    revisionFetch.mockResolvedValueOnce({ ok: false, status: 404 });
    openDesign();
    await settle();
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
    expect(screen.getByTestId('design-review-unavailable')).toHaveTextContent('The saved review revision or screens are unavailable.');
    expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
  });
  it('keeps actions unavailable for a partial archived set', async () => {
    revisionFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ...revisionManifest, views: revisionManifest.views.slice(1) }) });
    openDesign();
    await settle();
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
    expect(screen.getByTestId('design-review-unavailable')).toHaveTextContent('The saved review revision or screens are unavailable.');
  });
  it('withdraws review actions when the viewer opens the named current board', async () => {
    openDesign();
    await settle();
    expect(screen.getByTestId('design-answer-approve')).toBeTruthy();
    fireEvent(screen.getByTestId('design-webview'), 'navigationStateChange', { url: `${ORIGIN}/next/embed/design/altum/govcon`, loading: false });
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
    expect(screen.getByTestId('design-review-unavailable')).toHaveTextContent('The saved review revision and screens are no longer on screen.');
    expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
  });
  it('waits for the pinned return to finish after requesting navigation from the current board', async () => {
    openDesign();
    await settle();
    const viewer = screen.getByTestId('design-webview');
    const url = viewer.props.source.uri;
    expect(screen.getByTestId('design-answer-approve')).toBeTruthy();
    fireEvent(viewer, 'navigationStateChange', { url: `${ORIGIN}/next/embed/design/altum/govcon`, loading: false });
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
    fireEvent(viewer, 'shouldStartLoadWithRequest', { url, isTopFrame: true, hasTargetFrame: true });
    await settle();
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
    expect(screen.getByTestId('design-review-unavailable')).toHaveTextContent('Waiting for the saved review to load…');
    fireEvent(viewer, 'loadStart', { nativeEvent: { url, loading: true } });
    fireEvent(viewer, 'navigationStateChange', { url, loading: true });
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
    fireEvent(viewer, 'navigationStateChange', { url, loading: false });
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
    fireEvent(viewer, 'load', { nativeEvent: { url, loading: false } });
    fireEvent(viewer, 'navigationStateChange', { url, loading: false });
    await settle();
    expect(screen.getByTestId('design-answer-approve')).toBeTruthy();
    await press('design-answer-approve');
    expect(answers()).toEqual([{ notificationId: 'n-one', optimisticId: 'optimistic', questionId: 'q-n-one', selections: ['approve'] }]);
  });
  it('keeps review actions available when the reader steps inside the exact pinned review set', async () => {
    openDesign();
    await settle();
    const uri = screen.getByTestId('design-webview').props.source.uri;
    const [board, query] = uri.split('?');
    const url = `${board}/${SET.split(',')[1]}?${query}`;
    const viewer = screen.getByTestId('design-webview');
    // The iOS History API callback emits onLoad before navigationStateChange.
    fireEvent(viewer, 'load', { nativeEvent: { url, loading: false } });
    fireEvent(viewer, 'navigationStateChange', { url, loading: false });
    expect(screen.getByTestId('design-answer-approve')).toBeTruthy();
    await press('design-answer-approve');
    expect(answers()).toEqual([{ notificationId: 'n-one', optimisticId: 'optimistic', questionId: 'q-n-one', selections: ['approve'] }]);
  });
  it('withdraws review actions when the exact revision page returns 404', async () => {
    openDesign('n-one:0', { revisionId: fixtureCard('review').card.design.revision_id });
    await settle();
    const viewer = screen.getByTestId('design-webview', { includeHiddenElements: true });
    fireEvent(viewer, 'httpError', { nativeEvent: { url: viewer.props.source.uri, statusCode: 404 } });
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
    expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
  });
  it('does not attach review actions to a different recorded revision', async () => {
    openDesign('n-one:0', { revisionId: '0'.repeat(64) });
    await settle();
    expect(screen.queryByTestId('design-answer')).toBeNull();
  });
  it('ignores the key when the deck has no such review, when it is another kind, and without a set', async () => {
    const view = openDesign('n-missing:0');
    await settle();
    expect(screen.queryByTestId('design-answer')).toBeNull();
    view.unmount();
    seed([{ ...notificationFor(fixtureCard('spend')), notification_id: 'n-one' }]);
    const other = openDesign();
    await settle();
    expect(screen.queryByTestId('design-answer')).toBeNull();
    other.unmount();
    seed([review('n-one')]);
    mockParams = { dashboardId: 'design', projectId: 'altum', designId: 'govcon', reviewKey: 'n-one:0' };
    render(<DashboardScreen />);
    await settle();
    expect(screen.queryByTestId('design-answer')).toBeNull();
    expect(screen.getByTestId('design-webview')).toBeTruthy();
  });
});

describe('U2 the bar at rest', () => {
  it('reads "<source> asks · <label>" and offers Give feedback and the approval option by its own label', async () => {
    openDesign();
    await settle();
    expect(text('design-answer-line')).toMatch(/^.+ · Review asks · revision 3$/);
    expect(text('design-answer-feedback')).toBe('Give feedback');
    expect(text('design-answer-approve')).toBe('Approve all 8 screens');
  });
  it('reads "Review · <label>" without a source', async () => {
    seed([review('n-one', undefined, ASSISTANT_STREAM_ID)], {});
    openDesign();
    await settle();
    expect(text('design-answer-line')).toBe('Review · revision 3');
  });
  it('shares the width between the two buttons, under the web view, which ends above the bar', async () => {
    openDesign();
    await settle();
    const feedback = StyleSheet.flatten(screen.getByTestId('design-answer-feedback').props.style);
    const approve = StyleSheet.flatten(screen.getByTestId('design-answer-approve').props.style);
    expect(feedback.flex).toBe(1);
    expect(approve.flex).toBe(1);
    expect(StyleSheet.flatten(screen.getByTestId('design-answer-buttons').props.style).flexDirection).toBe('row');
    // At the iPhone's 393 points the bar's padding and the row's gap leave each button 180 points, with no
    // fixed width on either to push the row wider.
    const barStyle = StyleSheet.flatten(screen.getByTestId('design-answer').props.style);
    const row = StyleSheet.flatten(screen.getByTestId('design-answer-buttons').props.style);
    for (const button of [feedback, approve]) {
      expect(button.width ?? button.minWidth ?? button.flexBasis).toBeUndefined();
    }
    const inner = 393 - (barStyle.paddingLeft ?? barStyle.paddingHorizontal ?? 0) - (barStyle.paddingRight ?? barStyle.paddingHorizontal ?? 0);
    expect((inner - row.gap) / 2).toBe(180);
    // The web view and the bar are siblings in one column: the web view takes the space left above the bar.
    let column: any = screen.getByTestId('design-webview');
    while (column && !column.findAll((node: any) => node.props?.testID === 'design-answer').length) column = column.parent;
    const order = column.children.map((child: any) => child.findAll?.((node: any) => node.props?.testID === 'design-webview' || node.props?.testID === 'design-answer')[0]?.props.testID);
    expect(order.indexOf('design-webview')).toBeLessThan(order.indexOf('design-answer'));
    expect(StyleSheet.flatten(screen.getByTestId('design-webview').props.style).flex).toBe(1);
  });
});

// What the question card's own footer sends for the same question.
async function cardSends(action: (card: () => void) => Promise<void>) {
  const view = render(<QuestionDeckCard embedded />);
  await action(() => undefined);
  const sent = answers();
  view.unmount();
  resetHarness();
  router.back = jest.fn(); router.canGoBack = jest.fn(() => true);
  replies = [{ status: 200, changedAt: EARLIER }];
  return sent;
}

describe('review from a thread', () => {
  const design = fixtureCard('review').card.design;
  const link = (revision = design.revision_id) => ({threadId: 'thread-a', questionId: 'q-n-one', notificationId: 'n-one',
    design: JSON.stringify([design.project_id, design.design_id, revision, SET.split(',')])});
  const card = (revision?: string) => <QuestionDeckCard threadQuestion={link(revision)} notificationId="n-one" exactQuestionId="q-n-one" />;
  it.each(['card choice', 'card feedback', 'dashboard choice', 'dashboard feedback'])('%s sends one bound answer', async mode => {
    const view = render(card());
    await press('questions-review-next');
    const dashboard = mode.startsWith('dashboard');
    if (dashboard) {
      await press('questions-review-picture');
      expect(router.push).toHaveBeenCalledTimes(1);
      mockParams = router.push.mock.calls[0][0].params;
      expect(mockParams).toMatchObject({viewId: SET.split(',')[1], viewIds: SET, revisionId: design.revision_id,
        reviewKey: 'n-one:0', reviewThread: 'thread-a', reviewQuestion: 'q-n-one', reviewNotification: 'n-one'});
      view.unmount();
      render(<DashboardScreen />);
      await settle();
      finishDesignLoad();
      await settle();
      expect(mockVerify).toHaveBeenCalledWith(link());
      const viewer = screen.getByTestId('design-webview');
      const url = viewer.props.source.uri.replace('/' + SET.split(',')[1] + '?', '/' + SET.split(',')[2] + '?');
      fireEvent(viewer, 'loadStart', {nativeEvent: {url, loading:true}});
      expect(screen.queryByTestId('design-answer-approve')).toBeNull();
      fireEvent(viewer, 'load', {nativeEvent: {url, loading:false}});
      fireEvent(viewer, 'navigationStateChange', {url, loading:false});
      await settle();
    }
    const feedback = mode.endsWith('feedback');
    if (feedback) {
      await press(dashboard ? 'design-answer-feedback' : 'questions-feedback-open');
      fireEvent.changeText(screen.getByTestId(dashboard ? 'design-answer-feedback-input' : 'questions-feedback-input'), ' Please enlarge this. ');
      await press(dashboard ? 'design-answer-send' : 'questions-feedback-send');
    } else await press(dashboard ? 'design-answer-approve' : 'questions-review-approve');
    expect(answers()).toEqual([{notificationId: 'n-one', optimisticId: 'optimistic', questionId: 'q-n-one', thread: {...link(), viewId: SET.split(',')[dashboard ? 2 : 1]}, ...(feedback
      ? {text:'Please enlarge this.'} : {selections: expect.any(Array)})}]);
    expect(harness.actions.sendMessage).not.toHaveBeenCalled();
  });

  it('keeps the selected view on return, separate from an identical set in a new revision', async () => {
    const first = render(card());
    await press('questions-review-next');
    await press('questions-review-picture');
    first.unmount();
    const returned = render(card());
    expect(screen.getByTestId('questions-review-thumb-1').props.accessibilityState.selected).toBe(true);
    const next = 'c'.repeat(64);
    await act(async () => seed([review('n-one', source => { source.card.design.revision_id = next; })]));
    expect(screen.queryByTestId('questions-review-approve')).toBeNull();
    returned.rerender(card(next));
    expect(screen.getByTestId('questions-review-thumb-0').props.accessibilityState.selected).toBe(true);
    expect(answers()).toEqual([]);
  });

  it('does not show a thread board for a partial binding', async () => {
    openDesign('n-one:0', {reviewThread:'thread-a', reviewNotification:'n-one'}, false);
    await settle();
    expect(screen.queryByTestId('design-webview')).toBeNull();
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
  });

  it.each(['changed', 'denied', 'browse'])('retires the board on an exact mismatch or thread denial (%s)', async mode => {
    const { invalidateThreadReview } = require('../../../src/services/threadStatusContext');
    openDesign('n-one:0', {reviewThread:'thread-a', reviewQuestion:'q-n-one', reviewNotification:'n-one'}, false);
    await settle();
    finishDesignLoad();
    await settle();
    const other = link('c'.repeat(64));
    act(() => invalidateThreadReview(other, false));
    act(() => invalidateThreadReview({...link(), threadId:'another'}, true));
    expect(screen.getByTestId('design-answer-approve')).toBeTruthy();
    act(() => mockDenied.forEach(fn => fn('another')));
    expect(screen.getByTestId('design-answer-approve')).toBeTruthy();
    if (mode === 'browse') act(() => mockDenied.forEach(fn => fn('thread-a')));
    else act(() => invalidateThreadReview(mode === 'denied' ? other : link(), mode === 'denied'));
    expect(screen.getByText('Review unavailable')).toBeTruthy();
    expect(screen.queryByTestId('design-webview', {includeHiddenElements:true})).toBeNull();
    expect(screen.queryByTestId('design-answer-approve', {includeHiddenElements:true})).toBeNull();
  });

  it('withdraws both the board and answer actions if membership changed before Design opened', async () => {
    mockVerify.mockResolvedValue(false);
    openDesign('n-one:0', {revisionId: design.revision_id, reviewThread: 'thread-a',
      reviewQuestion: 'q-n-one', reviewNotification: 'n-one'}, false);
    await settle();
    expect(screen.getByText('Review unavailable')).toBeTruthy();
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
    expect(answers()).toEqual([]);
  });
});

describe('U3 answers', () => {
  it('Approve sends exactly what the card footer sends: the option alone', async () => {
    const expected = await cardSends(async () => { await press('questions-review-approve'); });
    seed([review('n-one')]);
    openDesign();
    await settle();
    await press('design-answer-approve');
    expect(answers()).toHaveLength(1);
    const { notificationId: _cardId, ...card } = expected[0];
    const { notificationId: _barId, ...bar } = answers()[0];
    expect(bar).toEqual(card);
  });
  it('Send feedback sends exactly what the card footer sends: the text with no selection', async () => {
    const expected = await cardSends(async () => {
      await press('questions-feedback-open');
      fireEvent.changeText(screen.getByTestId('questions-feedback-input'), '  Hide Price to beat.  ');
      await press('questions-feedback-send');
    });
    seed([review('n-one')]);
    openDesign();
    await settle();
    await press('design-answer-feedback');
    fireEvent.changeText(screen.getByTestId('design-answer-feedback-input'), '  Hide Price to beat.  ');
    await press('design-answer-send');
    const { notificationId: _a, ...card } = expected[0];
    const { notificationId: _b, ...bar } = answers()[0];
    expect(bar).toEqual(card);
  });
  it('says Sending… with no buttons while in flight', async () => {
    let finish!: () => void;
    harness.actions.answerPrompt.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    openDesign();
    await settle();
    await press('design-answer-approve');
    expect(text('design-answer-result')).toBe('Sending…');
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
    expect(screen.queryByTestId('design-answer-feedback')).toBeNull();
    await act(async () => { finish(); await flush(); });
  });
  it('a second tap before the bar re-renders sends nothing more', async () => {
    let finish!: () => void;
    harness.actions.answerPrompt.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    openDesign();
    await settle();
    const approve = screen.getByTestId('design-answer-approve');
    await act(async () => { fireEvent.press(approve); fireEvent.press(approve); await flush(); });
    expect(harness.actions.answerPrompt).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); await flush(); });
  });
  it('a queued answer shows the queued line', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    openDesign();
    await settle();
    act(() => { harness.state = { ...harness.state, connected: false }; notify(); });
    await press('design-answer-approve');
    expect(text('design-answer-result')).toMatch(/Approved.* · Review will be told when you are back online\.$/);
    await act(async () => { jest.advanceTimersByTime(2000); await flush(); });
  });
  it('a failed send brings the buttons back with the deck\'s error text', async () => {
    harness.actions.answerPrompt.mockRejectedValue(new Error('Daemon refused the answer.'));
    // The failed send puts the question back, as the store does when an optimistic answer is discarded.
    harness.actions.beginOptimisticQuestionAnswer = jest.fn(() => 'optimistic');
    openDesign();
    await settle();
    await press('design-answer-approve');
    expect(screen.queryByTestId('design-answer-result')).toBeNull();
    expect(text('design-answer-error')).toBe('Daemon refused the answer.');
    expect(disabled('design-answer-approve')).toBe(false);
    expect(router.back).not.toHaveBeenCalled();
  });
});

function fakeDictation() {
  let release!: (words: string) => void;
  let fail: Error | null = null;
  const dictation = {
    start: jest.fn(async () => undefined),
    stop: jest.fn(() => fail ? Promise.reject(fail) : new Promise<string>((resolve) => { release = resolve; })),
    cancel: jest.fn(async () => undefined),
    elapsedMs: () => 0,
    poll: jest.fn(() => ({ level: 0.2, durationMs: 0 })),
  };
  return { dictation: dictation as any, say: (words: string) => release(words), failWith: (error: Error) => { fail = error; } };
}
function bar(dictation?: any) {
  return render(<DesignAnswerBar reviewKey="n-one:0" target={{ projectId: 'altum', designId: 'govcon', viewIds: SET }} goBack={() => router.back()} dictation={dictation} />);
}

describe('U4 feedback', () => {
  it('shows live waveform levels and stops sampling when feedback is cancelled', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    const { dictation } = fakeDictation();
    bar(dictation);
    await settle();
    await press('design-answer-feedback');
    await press('design-answer-feedback-mic');
    act(() => { jest.advanceTimersByTime(80); });
    const before = screen.getByTestId('design-answer-feedback-wave-bar-0').props.style.height;
    dictation.poll.mockReturnValue({ level: 0.9, durationMs: 160 });
    act(() => { jest.advanceTimersByTime(80); });
    expect(screen.getByTestId('design-answer-feedback-wave-bar-1').props.style.height).toBeGreaterThan(before);
    await press('design-answer-cancel');
    expect(screen.queryByTestId('design-answer-feedback-wave')).toBeNull();
    const count = dictation.poll.mock.calls.length;
    act(() => { jest.advanceTimersByTime(400); });
    expect(dictation.poll).toHaveBeenCalledTimes(count);
    expect(dictation.cancel).toHaveBeenCalled();
  });
  it('Send feedback is disabled while the field is empty and enabled while recording', async () => {
    const { dictation, say } = fakeDictation();
    bar(dictation);
    await settle();
    await press('design-answer-feedback');
    expect(disabled('design-answer-send')).toBe(true);
    await press('design-answer-feedback-mic');
    expect(disabled('design-answer-send')).toBe(false);
    // Send while recording stops the take and sends its words.
    await act(async () => { fireEvent.press(screen.getByTestId('design-answer-send')); await flush(); });
    expect(dictation.stop).toHaveBeenCalledTimes(1);
    await act(async () => { say('Move the totals up.'); await flush(); });
    expect(answers()[0]).toMatchObject({ text: 'Move the totals up.' });
    expect(answers()[0]).not.toHaveProperty('selectedOptionIndex');
  });
  it('joins dictated words to typed text as the card does', async () => {
    const { dictation, say } = fakeDictation();
    bar(dictation);
    await settle();
    await press('design-answer-feedback');
    fireEvent.changeText(screen.getByTestId('design-answer-feedback-input'), 'Tighten the header.  ');
    await press('design-answer-feedback-mic');
    await press('design-answer-feedback-mic');
    await act(async () => { say('And the footer.'); await flush(); });
    expect(screen.getByTestId('design-answer-feedback-input').props.value).toBe('Tighten the header. And the footer.');
  });
  it('shows a dictation error and sends nothing', async () => {
    const { dictation, failWith } = fakeDictation();
    failWith(Object.assign(new Error('microphone_permission_denied')));
    bar(dictation);
    await settle();
    await press('design-answer-feedback');
    await press('design-answer-feedback-mic');
    await press('design-answer-send');
    expect(text('design-answer-feedback-error')).toContain('Microphone access is off');
    expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
  });
  it('Cancel brings the buttons back and keeps the text; the card\'s own draft is untouched', async () => {
    const view = bar();
    await settle();
    await press('design-answer-feedback');
    fireEvent.changeText(screen.getByTestId('design-answer-feedback-input'), 'Keep me.');
    await press('design-answer-cancel');
    expect(screen.getByTestId('design-answer-approve')).toBeTruthy();
    await press('design-answer-feedback');
    expect(screen.getByTestId('design-answer-feedback-input').props.value).toBe('Keep me.');
    view.unmount();
    render(<QuestionDeckCard embedded />);
    await press('questions-feedback-open');
    expect(screen.getByTestId('questions-feedback-input').props.value).toBe('');
  });
});

describe('U5 after an answer', () => {
  it.each([
    ['approve', 'Approved'],
    ['feedback', 'Feedback sent'],
  ])('%s: the result line for the hold, then one router.back()', async (how, title) => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    openDesign();
    await settle();
    if (how === 'approve') await press('design-answer-approve');
    else {
      await press('design-answer-feedback');
      fireEvent.changeText(screen.getByTestId('design-answer-feedback-input'), 'Change it.');
      await press('design-answer-send');
    }
    expect(text('design-answer-result')).toMatch(new RegExp(`^${title}.+ · Review has been told\\.$`));
    await act(async () => { jest.advanceTimersByTime(1499); await flush(); });
    expect(router.back).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(1); await flush(); });
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
  });
  it('makes no navigation when the screen is left during the hold', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    const view = openDesign();
    await settle();
    await press('design-answer-approve');
    expect(text('design-answer-result')).toContain('Approved');
    view.unmount();
    await act(async () => { jest.advanceTimersByTime(5000); await flush(); });
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe('U6 the changed board', () => {
  it('reads the listing on opening, with the ETag, and holds the approval until it returns', async () => {
    let answer!: (value: any) => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const view = openDesign();
    await settle();
    expect(fetchMock).toHaveBeenCalledWith(LISTING, {});
    expect(disabled('design-answer-approve')).toBe(true);
    expect(disabled('design-answer-feedback')).toBe(false);
    await act(async () => {
      answer({ ok: true, status: 200, headers: { get: () => '"e1"' }, json: async () => ({ projects: [{ id: 'altum', manifest: { views: [] }, designs: [{ id: 'govcon', changed_at: EARLIER }] }] }) });
      await flush();
    });
    expect(disabled('design-answer-approve')).toBe(false);
    view.unmount();
    // The next opening sends the ETag it stored; a 304 reuses the listing it has.
    replies = [{ status: 304 }];
    openDesign();
    await settle();
    expect(fetchMock).toHaveBeenLastCalledWith(LISTING, { headers: { 'If-None-Match': '"e1"' } });
    expect(disabled('design-answer-approve')).toBe(false);
  });
  it('a later changed_at shows the line and Open question, which opens the questions screen on that review', async () => {
    replies = [{ status: 200, changedAt: LATER }];
    openDesign();
    await settle();
    expect(text('design-answer-line')).toBe('This board changed after the review was asked.');
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
    expect(screen.getByTestId('design-answer-feedback')).toBeTruthy();
    await press('design-answer-open-question');
    expect(router.push).toHaveBeenCalledWith({ pathname: '/pentacle/questions', params: { notificationId: 'n-one', item: '0' } });
  });
  it('an older stored listing does not decide: the fresh read with a later date does', async () => {
    replies = [{ status: 200, changedAt: EARLIER, etag: '"old"' }];
    await createDesignGlanceReader(fetchMock as any).read(ORIGIN);
    replies = [{ status: 200, changedAt: LATER, etag: '"new"' }];
    openDesign();
    await settle();
    expect(fetchMock).toHaveBeenLastCalledWith(LISTING, { headers: { 'If-None-Match': '"old"' } });
    expect(text('design-answer-line')).toBe('This board changed after the review was asked.');
  });
  it('a failed read with current false shows it', async () => {
    seed([review('n-one', stale)]);
    replies = [{ status: 500 }];
    openDesign();
    await settle();
    expect(text('design-answer-line')).toBe('This board changed after the review was asked.');
  });
  it('a read still out after 10 seconds counts as failed', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    seed([review('n-one', stale)]);
    replies = ['never'];
    openDesign();
    await settle();
    expect(disabled('design-answer-approve')).toBe(true);
    await act(async () => { jest.advanceTimersByTime(9_999); await flush(); });
    expect(disabled('design-answer-approve')).toBe(true);
    await act(async () => { jest.advanceTimersByTime(1); await flush(); });
    expect(text('design-answer-line')).toBe('This board changed after the review was asked.');
  });
  it('a board missing from the listing falls back to current; current true then approves', async () => {
    replies = [{ status: 200 }];
    openDesign();
    await settle();
    expect(disabled('design-answer-approve')).toBe(false);
  });
  it('the read\'s result is what the Dashboards tab then holds', async () => {
    replies = [{ status: 200, changedAt: LATER, etag: '"e2"' }];
    openDesign();
    await settle();
    expect(createDesignGlanceReader(fetchMock as any).last()?.changedAt['altum/govcon']).toBe(Date.parse(LATER));
  });
  it('current false with a fresh date that is not later changes nothing in the bar', async () => {
    seed([review('n-one', stale)]);
    replies = [{ status: 200, changedAt: EARLIER }];
    openDesign();
    await settle();
    expect(text('design-answer-line')).toMatch(/asks · revision 3$/);
    expect(disabled('design-answer-approve')).toBe(false);
  });
});

describe('U7 when the review goes', () => {
  it('leaves when its question leaves the deck, and Design stays on the same address', async () => {
    openDesign();
    await settle();
    const before = screen.getByTestId('design-webview');
    const uri = before.props.source.uri;
    act(() => { seed([]); });
    await settle();
    expect(screen.queryByTestId('design-answer')).toBeNull();
    expect(screen.getByTestId('design-webview')).toBe(before);
    expect(screen.getByTestId('design-webview').props.source.uri).toBe(uri);
  });
  it('its own send keeps the bar through Sending…, the result and the hold although the entry left the deck', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    let finish!: () => void;
    harness.actions.answerPrompt.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    openDesign();
    await settle();
    await press('design-answer-approve');
    expect(selectQuestionDeck(harness.state)).toHaveLength(0);
    expect(text('design-answer-result')).toBe('Sending…');
    await act(async () => { finish(); await flush(); });
    expect(text('design-answer-result')).toContain('Approved');
    await act(async () => { jest.advanceTimersByTime(1000); await flush(); });
    expect(screen.getByTestId('design-answer-result')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(500); await flush(); });
    expect(router.back).toHaveBeenCalledTimes(1);
  });
  it('after a failed send the buttons return when the entry is back, and the bar leaves when it is not', async () => {
    harness.actions.answerPrompt.mockRejectedValue(new Error('offline'));
    openDesign();
    await settle();
    // The store drops the question for good here (it was answered elsewhere meanwhile).
    await press('design-answer-approve');
    expect(screen.queryByTestId('design-answer')).toBeNull();
    act(() => { seed([review('n-one')]); });
    await settle();
    expect(screen.getByTestId('design-answer-approve')).toBeTruthy();
  });
});

describe('U8 the ways in', () => {
  it('a tile pushes Design with the set, no screen and the key, also for a review whose current is false', () => {
    seed([review('n-one', stale)]);
    const [tile] = reviewTilesFromDeck(selectQuestionDeck(harness.state));
    expect(reviewDesignHref(tile)).toEqual({ pathname: '/pentacle/dashboard/[dashboardId]', params: { dashboardId: 'design', projectId: 'altum', designId: 'govcon', viewIds: SET, reviewKey: 'n-one:0', revisionId: fixtureCard('review').card.design.revision_id } });
  });
});

describe('U9 from the deck', () => {
  // The questions screen with Design pushed over it; Back pops Design and the screen regains focus.
  async function openFromDeck() {
    const view = render(<View><QuestionDeckCard /></View>);
    await settle();
    await press('questions-review-picture');
    const href = router.push.mock.calls.at(-1)[0];
    expect(href.params.reviewKey).toBeDefined();
    mockParams = href.params;
    mockFocused = false;
    view.rerender(<View><QuestionDeckCard /><DashboardScreen /></View>);
    finishDesignLoad();
    await settle();
    return view;
  }
  async function approveAndReturn(view: ReturnType<typeof render>) {
    // The questions screen is a modal under Design here, so its siblings count as hidden to the default queries.
    await act(async () => { fireEvent.press(screen.UNSAFE_getByProps({ testID: 'design-answer-approve' })); await flush(); });
    await act(async () => { jest.advanceTimersByTime(1500); await flush(); });
    expect(router.back).toHaveBeenCalledTimes(1);
    mockFocused = true;
    view.rerender(<View><QuestionDeckCard /></View>);
    await settle();
  }
  it('approving the first of two returns once to the deck, which shows the second', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    // Only the answered question leaves the store.
    harness.actions.beginOptimisticQuestionAnswer = jest.fn(({ text: answer }: { text: string }) => {
      harness.state = { ...harness.state, notifications: harness.state.notifications.filter((item: any) => !answer.includes(`"${item.notification_id}"`)) };
      notify();
      return 'optimistic';
    });
    seed([review('n-one'), review('n-two', (source) => { source.card.design.screens[0].title = 'QA second'; })]);
    const view = await openFromDeck();
    await approveAndReturn(view);
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('questions-overlay')).toBeTruthy();
    // The deck shows the second review's own card (QA boundary check, cycle 1).
    expect(text('questions-review-name')).toContain('QA SECOND');
    expect(selectQuestionDeck(harness.state).map((entry) => entry.key)).toEqual(['n-two:0']);
    expect(screen.queryByTestId('questions-empty')).toBeNull();
  });
  it('with one review only, the return also closes the questions screen', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    const view = await openFromDeck();
    await approveAndReturn(view);
    expect(router.back).toHaveBeenCalledTimes(2);
  });
});

// QA cycle 2: one answer is one run from its tap. Blur, Back, or another screen covering Design at any phase
// marks it departed for good: a take still recording is dropped unsent, and the bar never navigates itself.
describe('departure from the tap onward', () => {
  type Phase = 'recording' | 'sending' | 'hold' | 'after hold';
  type Way = 'blur' | 'Back' | 'cover then refocus';
  const phases: Phase[] = ['recording', 'sending', 'hold', 'after hold'];
  const ways: Way[] = ['blur', 'Back', 'cover then refocus'];
  const cases = phases.flatMap((phase) => ways.map((way) => [phase, way] as const));

  it.each(cases)('%s, then %s', async (phase, way) => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    const { dictation, say } = fakeDictation();
    const engine = jest.spyOn(require('../../../src/services/questionDictation'), 'productionDictation').mockReturnValue(dictation);
    let stored!: () => void;
    if (phase === 'sending') harness.actions.answerPrompt.mockReturnValue(new Promise<void>((resolve) => { stored = resolve; }));
    const view = openDesign();
    await settle();
    if (phase === 'recording') {
      await press('design-answer-feedback');
      fireEvent.changeText(screen.getByTestId('design-answer-feedback-input'), 'Partial.');
      await press('design-answer-feedback-mic');
      await press('design-answer-send');
      expect(dictation.stop).toHaveBeenCalledTimes(1);
    } else {
      await press('design-answer-approve');
      if (phase === 'sending') expect(text('design-answer-result')).toBe('Sending…');
      if (phase === 'hold') await act(async () => { jest.advanceTimersByTime(700); await flush(); });
      if (phase === 'after hold') await act(async () => { jest.advanceTimersByTime(1500); await flush(); });
    }
    const popsBefore = router.back.mock.calls.length;
    let manual = 0;
    if (way === 'Back') { await press('dashboard-back'); manual = 1; }
    mockFocused = false;
    view.rerender(<DashboardScreen />);
    await settle();
    // What was under way finishes: the take's words arrive, the send resolves, the hold runs out.
    if (phase === 'recording') await act(async () => { say('Rest.'); await flush(); });
    if (phase === 'sending') await act(async () => { stored(); await flush(); });
    await act(async () => { jest.advanceTimersByTime(3000); await flush(); });
    if (way === 'cover then refocus') {
      mockFocused = true;
      view.rerender(<DashboardScreen />);
      await settle();
    }
    engine.mockRestore();

    expect(answers()).toHaveLength(phase === 'recording' ? 0 : 1);
    // The bar's own pops: one only when the hold ran out before the departure.
    expect(router.back.mock.calls.length - manual).toBe(phase === 'after hold' ? 1 : 0);
    expect(popsBefore).toBe(phase === 'after hold' ? 1 : 0);
    expect(screen.getByTestId('design-webview')).toBeTruthy();
    expect(screen.queryByTestId('design-answer-result')).toBeNull();
    if (phase === 'recording') {
      // The review is still open: the bar is back with the typed text and the take dropped.
      expect(dictation.cancel).toHaveBeenCalled();
      expect(screen.getByTestId('design-answer-feedback-input').props.value).toBe('Partial.');
    } else {
      // Answered: the entry has left the deck and the bar let go of it, so Design stays without a bar.
      expect(screen.queryByTestId('design-answer')).toBeNull();
    }
  });
});
