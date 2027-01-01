import React from 'react';
import { StyleSheet } from 'react-native';
import DashboardScreen from '../../../app/pentacle/dashboard/[dashboardId]';
import {
  commentCountText, commentTotal, designCommentFailure, designGroups, designStatusLine, panelHeight, readDesignReviewReply, tapPoint, type DesignReviewRef,
} from '../../../src/features/dashboards/designComments';
import { resetDesignGlanceForTests } from '../../../src/features/dashboards/designGlance';
import { resetReviewIndexForTests } from '../../../src/components/questions/typed/ReviewCard';
import { baseState, session, SESSION_B } from '../../questions/fixtures';
import { act, fireEvent, fixtureCard, flush, harness, notificationFor, notify, press, render, resetHarness, screen } from '../../questions/typedHarness';

// Comment mode on the phone's Design screen (docs/dashboard-gallery.md § Comments on a design review).

let mockParams: Record<string, string> = {};
let mockPolicy: unknown;
const mockVerify = jest.fn();
let mockTransport = { scopeGeneration: 1, socketGeneration: 1, ready: true };
const mockTransportListeners = new Set<() => void>();
const mockAsset = jest.fn();
const mockFrames = new Set<(message: Record<string, unknown>) => void>();
jest.mock('expo-constants', () => require('../../helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => ({
  useRouter: () => require('../../questions/typedHarness').harness.router,
  useLocalSearchParams: () => mockParams,
}));
// The screen's removal guard as React Navigation calls it: the latest condition and callback of each render.
const mockPreventRemove: { prevent: boolean; onRemove: () => void } = { prevent: false, onRemove: () => undefined };
jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => true,
  usePreventRemove: (prevent: boolean, onRemove: () => void) => { Object.assign(mockPreventRemove, { prevent, onRemove }); },
}));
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
    verifyThreadQuestion: (binding: unknown) => mockVerify(binding),
    subscribeChatDenial: () => () => {},
    voiceTransportSnapshot: () => mockTransport,
    subscribeVoiceTransport(listener: () => void) { mockTransportListeners?.add(listener); return () => mockTransportListeners?.delete(listener); },
    sendPentacleAssetCommand: (payload: Record<string, unknown>) => mockAsset(payload),
    subscribePentacleAssetFrames(listener: (message: Record<string, unknown>) => void) { mockFrames?.add(listener); return () => mockFrames?.delete(listener); },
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
// The service's contract fixture, copied unchanged from pentacle commit efe5a85e (sha256 ff524ee1…f7f8f9),
// services/chat-stream-v2/tests/fixtures/design_comments_v1.json: real daemon replies for one review.
const FIXTURE = require('../../fixtures/design_comments_v1.json');
const STEPS: Record<string, { request: Record<string, unknown>; reply: Record<string, any> }> = Object.fromEntries(FIXTURE.steps.map((step: any) => [step.name, step]));
const BLOB = fixtureCard('review').card.design.screens[0].blob;
const SCREENS = FIXTURE.screens.map((screen: any) => ({ ...screen, blob: BLOB }));
const SET: string = SCREENS.map((item: any) => item.view_id).join(',');
const [OVERVIEW, DETAIL] = SCREENS;
const REVISION: string = FIXTURE.revision_id;
const QUESTION: string = FIXTURE.question_id;
const ASSET: string = FIXTURE.asset_id;
const manifest = { project_id: 'altum', revision_id: REVISION, complete: true, views: SET.split(',').map(id => ({ id })),
  designs: [{ id: 'govcon', nodes: SET.split(',').map(view => ({ type: 'screen', view })) }] };
// A fixture request as the phone sends it: no request id (the stream adds it) and its own client_ref.
const sent = (name: string) => { const { request_id: _id, ...request } = STEPS[name].request; return 'client_ref' in request ? { ...request, client_ref: expect.any(String) } : request; };

// A daemon that answers in the fixture's shapes, starting from its final list: pins 1 to 3 and the whole design.
type Row = Record<string, any>;
let rows: Row[];
let proof: Record<string, unknown> | undefined;
let nextPin: number;
let failNext: string | null;
let hold: (() => void) | null;
// The service's durable receipt per client_ref: a repeat replays the first result and stores nothing.
let receipts: Map<string, Row>;

function daemon(payload: Record<string, unknown>) {
  if (failNext) { const code = failNext; failNext = null; return Promise.reject(Object.assign(new Error(code), { errorCode: code })); }
  if (payload.asset_id !== ASSET) return Promise.reject(Object.assign(new Error('design_review_unavailable'), { errorCode: 'design_review_unavailable' }));
  if (payload.type === 'asset.comments.list') {
    const { design_review: _proof, ...reply } = STEPS.list.reply;
    return Promise.resolve({ ...reply, comments: rows, ...(proof ? { design_review: proof } : {}) });
  }
  const template = STEPS['add-pin'].reply.comment;
  let comment: Row;
  if (payload.type === 'asset.comment.add' && receipts.has(String(payload.client_ref))) {
    return Promise.resolve({ type: 'asset.comment.add.ok', comment: receipts.get(String(payload.client_ref)) });
  }
  if (payload.type === 'asset.comment.add') {
    const id = `c${rows.length + 10}-${receipts.size}`;
    if (payload.block_id === 'new') {
      const anchor = payload.anchor as Row;
      const view = SCREENS.find((item: any) => item.view_id === anchor.view_id);
      comment = { ...template, comment_id: id, section_id: view.view_id, excerpt: view.title, block_id: `pin-${nextPin++}`, body: payload.body, anchor };
    } else if (payload.block_id === 'whole') comment = { ...STEPS['add-whole'].reply.comment, comment_id: id, body: payload.body };
    else comment = { ...rows.find(row => row.block_id === payload.block_id)!, comment_id: id, body: payload.body };
    rows = [...rows, comment];
    receipts.set(String(payload.client_ref), comment);
  } else if (payload.type === 'asset.comment.edit') {
    rows = rows.map(row => row.comment_id === payload.comment_id ? { ...row, body: payload.body } : row);
    comment = rows.find(row => row.comment_id === payload.comment_id)!;
  } else {
    comment = rows.find(row => row.comment_id === payload.comment_id)!;
    rows = rows.filter(row => row !== comment);
  }
  const reply = { type: `${payload.type}.ok`, comment };
  return hold ? new Promise(resolve => { hold = () => resolve(reply); }) : Promise.resolve(reply);
}

function review(id: string, patch: (source: any) => void = () => undefined) {
  const source = fixtureCard('review');
  source.card.design.revision_id = REVISION;
  source.card.design.screens = SCREENS;
  patch(source);
  const notification = notificationFor(source);
  return { ...notification, notification_id: id, dedup_key: id, answer_to_stream_id: SESSION_B, created_at: '2026-10-06T12:00:00.000Z',
    question: { ...notification.question, question_id: id === 'n-one' ? QUESTION : `q-${id}`, producer_stream_id: SESSION_B } };
}
function seed(notifications: any[], connected = true) {
  harness.state = { ...baseState({ sessions: [session(SESSION_B, 'Review')], notifications }), connected };
  notify();
}
const settle = () => act(async () => { await flush(); });
const lists = () => mockAsset.mock.calls.filter(([payload]) => payload.type === 'asset.comments.list').length;
const writes = () => mockAsset.mock.calls.map(([payload]) => payload).filter(payload => payload.type !== 'asset.comments.list');
const answers = () => harness.actions.answerPrompt.mock.calls.map(([args]: any[]) => args);
async function openDesign(extra: Record<string, string> = {}) {
  mockParams = { dashboardId: 'design', projectId: 'altum', designId: 'govcon', viewIds: SET, revisionId: REVISION, reviewKey: 'n-one:0', ...extra };
  const view = render(<DashboardScreen />);
  await settle();
  const viewer = screen.queryByTestId('design-webview', { includeHiddenElements: true });
  if (viewer) fireEvent(viewer, 'load', { nativeEvent: { url: viewer.props.source.uri } });
  await settle();
  return view;
}
// Lays out Comment mode: a 358 point wide picture of the 1440 × 900 screens (the stage pads 16 on each side).
async function comment(width = 390, area = 600) {
  await press('design-mode-comment');
  fireEvent(screen.getByTestId('design-comment-mode'), 'layout', { nativeEvent: { layout: { width, height: area } } });
  await lay(width);
}
// The current screen's picture laid out and decoded: only then are pins drawn and a tap placed.
async function lay(width = 390) {
  fireEvent(screen.getByTestId('design-comment-zoom'), 'layout', { nativeEvent: { layout: { width, height: 400 } } });
  await settle();
  const image = screen.queryByTestId('design-comment-image-image');
  if (image) await act(async () => { fireEvent(image, 'load'); await flush(); });
}
const W = 358, H = 358 * 900 / 1440;
const tap = (x: number, y: number) => press2('design-comment-picture', { nativeEvent: { locationX: x, locationY: y } });
async function press2(id: string, event: unknown) { await act(async () => { fireEvent.press(screen.getByTestId(id), event); await flush(); }); }
const type = (text: string) => fireEvent.changeText(screen.getByTestId('design-comment-field'), text);
const field = () => screen.getByTestId('design-comment-field');

const [PIN1A, PIN1B, PIN2, PIN3, WHOLE] = STEPS.list.reply.comments.map((comment: Row) => comment.comment_id);

beforeEach(() => {
  resetHarness();
  resetReviewIndexForTests();
  resetDesignGlanceForTests();
  mockVerify.mockReset().mockResolvedValue(true);
  mockTransport = { scopeGeneration: 1, socketGeneration: 1, ready: true };
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  mockPolicy = { pentacleOrigin: ORIGIN, tailnetSuffix: 'example.ts.net' };
  (globalThis as any).fetch = (url: string) => url === LISTING
    ? Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ projects: [{ id: 'altum', designs: [{ id: 'govcon', changed_at: '2026-10-01T09:00:00.000Z' }] }] }) })
    : Promise.resolve({ ok: true, status: 200, json: async () => manifest });
  Object.assign(harness.router, { back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) });
  rows = STEPS.list.reply.comments.map((comment: Row) => ({ ...comment }));
  proof = { ...STEPS.list.reply.design_review };
  // Pin 4 was made and deleted in the fixture: numbers are never reused.
  nextPin = 5;
  failNext = null;
  hold = null;
  receipts = new Map();
  mockAsset.mockReset().mockImplementation(daemon);
  mockFrames.clear();
  seed([review('n-one')]);
});
afterEach(() => { jest.restoreAllMocks(); delete (globalThis as any).__PENTACLE_EXPO_CONFIG__; });

describe('the comment module against the service fixture', () => {
  const ref: DesignReviewRef = { assetId: ASSET, questionId: QUESTION, revisionId: REVISION, screens: FIXTURE.screens };
  it('groups pins by number in order, whole design last, and counts what the daemon counts', () => {
    const read = readDesignReviewReply(STEPS.list.reply, ref)!;
    const groups = designGroups(read.comments, ref.screens);
    expect(groups.map(group => [group.key, group.number, group.title, group.anchored, group.comments.map(c => c.comment_id)])).toEqual([
      ['pin-1', 1, 'Overview', true, [PIN1A, PIN1B]], ['pin-2', 2, 'Overview', true, [PIN2]], ['pin-3', 3, 'Project detail', true, [PIN3]],
      ['whole', null, 'Whole design', true, [WHOLE]]]);
    expect(groups[0].anchor).toEqual({ v: 1, view_id: 'overview', x: 0.62, y: 0.18 });
    expect(designStatusLine(groups)).toBe('3 pins · Whole design');
    expect(commentCountText(commentTotal(groups))).toBe(FIXTURE.answer_recorded.custom_text);
    expect(commentCountText(1)).toBe('1 comment');
  });
  it('shows a pin whose screen this review cannot draw as unanchored with its saved screen title', () => {
    const lost = { ...STEPS['add-pin'].reply.comment, comment_id: 'lost', block_id: 'pin-9', section_id: 'settings', excerpt: 'Settings',
      anchor: { v: 1, view_id: 'settings', x: 0.1, y: 0.1 } };
    const groups = designGroups(readDesignReviewReply({ ...STEPS.list.reply, comments: [...STEPS.list.reply.comments, lost] }, ref)!.comments, ref.screens);
    expect(groups.find(group => group.key === 'pin-9')).toMatchObject({ anchored: false, title: 'Settings', anchor: null });
    expect(designStatusLine(groups)).toBe('4 pins · Whole design');
  });
  it('a resolved comment stays listed and counted', () => {
    const comments = STEPS.list.reply.comments.map((comment: Row) => comment.comment_id === PIN1B ? STEPS['resolve-as-asker'].reply.comment : comment);
    expect(comments.find((comment: Row) => comment.comment_id === PIN1B).resolved).toBe(true);
    expect(readDesignReviewReply({ ...STEPS.list.reply, comments }, ref)!.comments).toHaveLength(5);
  });
  it('takes the store only with the proof for this question and revision', () => {
    const proofed = (design_review: unknown) => readDesignReviewReply({ ...STEPS['list-empty'].reply, design_review }, ref);
    const { design_review: _proof, ...bare } = STEPS['list-empty'].reply;
    expect(readDesignReviewReply(bare, ref)).toBeNull();
    expect(proofed({ ...STEPS.list.reply.design_review, revision_id: 'f'.repeat(64) })).toBeNull();
    expect(proofed({ ...STEPS.list.reply.design_review, question_id: 'q-other' })).toBeNull();
    expect(proofed({ ...STEPS.list.reply.design_review, schema_version: 2 })).toBeNull();
    expect(proofed(STEPS['list-empty'].reply.design_review)).toEqual({ open: true, comments: [] });
    expect(readDesignReviewReply(STEPS['list-after-answer'].reply, ref)!.open).toBe(false);
  });
  it('names every refusal the phone can meet in plain words', () => {
    const refusals = FIXTURE.steps.filter((step: any) => step.reply.type === 'asset.error');
    const message = (code: string) => designCommentFailure(Object.assign(new Error(code), { errorCode: code }));
    for (const step of refusals.filter((item: any) => item.reply.error_code.startsWith('design_'))) {
      expect([step.name, message(step.reply.error_code)]).not.toEqual([step.name, step.reply.error_code]);
    }
    expect(message('design_review_closed')).toBe('Not saved. Review closed.');
    expect(message('asset_unauthorized')).toBe('Not saved.');
  });
  it('maps a tap in the picture to the point from its top left, clamped to the picture', () => {
    expect(tapPoint(W * 0.62, H * 0.18, W, H)).toEqual({ x: 0.62, y: 0.18 });
    expect(tapPoint(-4, H + 9, W, H)).toEqual({ x: 0, y: 1 });
    expect(tapPoint(10, 10, 0, H)).toBeNull();
  });
  it('sizes the lower panel at the mock\'s three heights', () => {
    expect([panelHeight('collapsed', 844, 600), panelHeight('tall', 844, 600), panelHeight('expanded', 844, 600)]).toEqual([236, 321, 390]);
    expect([panelHeight('collapsed', 667, 480), panelHeight('tall', 667, 480)]).toEqual([200, 270]);
    expect([panelHeight('collapsed', 1200, 900), panelHeight('tall', 1200, 900)]).toEqual([270, 345]);
  });
});

describe('when Comment is offered', () => {
  it('offers Comment once the list reply proves the open review, and Preview stays the page', async () => {
    await openDesign();
    expect(mockAsset).toHaveBeenCalledWith(sent('list'));
    expect(screen.getByTestId('design-mode-preview').props.accessibilityState.selected).toBe(true);
    expect(screen.getByTestId('design-webview')).toBeTruthy();
    expect(screen.getByTestId('design-answer-comment-count')).toHaveTextContent('5');
    await comment();
    expect(screen.queryByTestId('design-webview')).toBeNull();
    expect(screen.getByTestId('design-webview', { includeHiddenElements: true })).toBeTruthy();
    await press('design-mode-preview');
    expect(screen.getByTestId('design-webview')).toBeTruthy();
    expect(screen.queryByTestId('design-comment-mode')).toBeNull();
  });
  it.each([
    ['no proof', () => { proof = undefined; }],
    ['another revision', () => { proof = { ...proof, revision_id: 'e'.repeat(64) }; }],
    ['another question', () => { proof = { ...proof, question_id: 'q-elsewhere' }; }],
    ['a closed review', () => { proof = { ...STEPS['list-after-answer'].reply.design_review }; }],
    ['an error', () => { failNext = 'design_review_unavailable'; }],
  ])('keeps today\'s feedback with %s', async (_name, arrange) => {
    arrange();
    await openDesign();
    expect(screen.queryByTestId('design-mode-switch')).toBeNull();
    expect(screen.getByTestId('design-answer-approve')).toBeTruthy();
    await press('design-answer-feedback');
    expect(screen.getByTestId('design-answer-feedback-input')).toBeTruthy();
  });
  it('is not offered while the review cannot be answered here', async () => {
    seed([]);
    await openDesign();
    expect(mockAsset).not.toHaveBeenCalled();
    expect(screen.queryByTestId('design-mode-switch')).toBeNull();
  });
});

describe('placing and writing', () => {
  it('a tap places a pin at the point in the picture, under zoom and pan, and the server numbers it', async () => {
    await openDesign();
    await comment();
    // Pinched to twice the size and panned: the picture's own coordinates do not change.
    fireEvent.scroll(screen.getByTestId('design-comment-zoom'), { nativeEvent: { zoomScale: 2, contentOffset: { x: 180, y: 60 }, contentSize: { width: 780, height: 500 }, layoutMeasurement: { width: 390, height: 400 } } });
    await tap(W * 0.62, H * 0.18);
    expect(screen.getByTestId('design-comment-pin-new').props.style).toEqual(expect.arrayContaining([expect.objectContaining({ transform: [{ scale: 0.5 }] })]));
    expect(field().props.placeholder).toBe('Add a comment');
    type(String(STEPS['add-pin'].request.body));
    await press('design-comment-save');
    expect(writes()).toEqual([sent('add-pin')]);
    expect(screen.getByTestId('design-comment-head-pin-5')).toHaveTextContent(/Pin 5/);
    expect(screen.getByTestId('design-comment-count')).toHaveTextContent('6');
    expect(screen.getByTestId('design-comment-pin-pin-5').props.accessibilityState.selected).toBe(true);
    expect(field().props.placeholder).toBe('Add another comment');
  });
  it('opens on the screen the route shows', async () => {
    await openDesign({ viewId: DETAIL.view_id });
    await comment();
    expect(screen.getByTestId('design-comment-screen')).toHaveTextContent('Project detail');
    expect(screen.getByTestId('design-comment-pin-pin-3')).toBeTruthy();
  });
  it('places a pin on another screen of the review', async () => {
    rows = [];
    await openDesign();
    await comment();
    await press('design-comment-next');
    await lay();
    expect(screen.getByTestId('design-comment-screen')).toHaveTextContent('Project detail');
    expect(screen.getByTestId('design-comment-index')).toHaveTextContent('2 / 2');
    await tap(W / 2, H / 2);
    type(String(STEPS['add-pin-other-screen'].request.body));
    await press('design-comment-save');
    expect(writes()).toEqual([sent('add-pin-other-screen')]);
  });
  it('adds to a pin by its number, edits and deletes, and the last delete removes the pin', async () => {
    rows = rows.filter(row => row.comment_id !== PIN1B);
    await openDesign();
    await comment();
    await press('design-comment-pin-pin-1');
    expect(screen.getByTestId('design-comment-panel').props.style).toEqual(expect.arrayContaining([expect.objectContaining({ height: 236 })]));
    type(String(STEPS['add-to-pin'].request.body));
    await press('design-comment-save');
    expect(writes()[0]).toEqual(sent('add-to-pin'));
    expect(screen.getByTestId('design-comment-panel').props.style).toEqual(expect.arrayContaining([expect.objectContaining({ height: 321 })]));
    const added = rows.at(-1)!.comment_id;
    await press(`design-comment-edit-${added}`);
    expect(field().props.placeholder).toBe('Edit comment');
    type(String(STEPS.edit.request.body));
    await press('design-comment-save');
    expect(writes()[1]).toEqual({ ...sent('edit'), comment_id: added });
    expect(screen.getByText(String(STEPS.edit.request.body))).toBeTruthy();
    await press('design-comment-pin-pin-2');
    await press(`design-comment-delete-${PIN2}`);
    expect(writes()[2]).toEqual({ ...sent('delete-last-of-pin'), comment_id: PIN2 });
    expect(screen.queryByTestId('design-comment-pin-pin-2')).toBeNull();
    expect(screen.queryByTestId('design-comment-group-pin-2')).toBeNull();
  });
  it('a draft holds every other action, returns focus and hides the bar; Cancel lets go', async () => {
    await openDesign();
    await comment();
    await press('design-comment-pin-pin-1');
    type('Half a thought');
    expect(screen.queryByTestId('design-answer')).toBeNull();
    await tap(10, 10);
    await press('design-comment-next');
    await press('design-mode-preview');
    await press('design-comment-whole');
    await press('design-comment-pin-pin-2');
    expect(screen.queryByTestId('design-comment-pin-new')).toBeNull();
    expect(screen.getByTestId('design-comment-pin-pin-1').props.accessibilityState.selected).toBe(true);
    expect(screen.getByTestId('design-comment-screen')).toHaveTextContent('Overview');
    expect(screen.getByTestId('design-comment-mode')).toBeTruthy();
    expect(field().props.value).toBe('Half a thought');
    expect(writes()).toEqual([]);
    await press('design-comment-cancel');
    expect(screen.getByTestId('design-answer')).toBeTruthy();
    await press('design-comment-next');
    await lay();
    expect(screen.getByTestId('design-comment-screen')).toHaveTextContent('Project detail');
    expect(screen.getByTestId('design-comment-pin-pin-3')).toBeTruthy();
    expect(screen.queryByTestId('design-comment-pin-pin-1')).toBeNull();
  });
  it('View all expands to every group and Back returns; a group tap goes to its screen', async () => {
    await openDesign();
    await comment();
    // Nothing selected with comments present: the panel opens expanded.
    expect(screen.getByTestId('design-comment-panel').props.style).toEqual(expect.arrayContaining([expect.objectContaining({ height: 390 })]));
    await press('design-comment-head-pin-3');
    expect(screen.getByTestId('design-comment-screen')).toHaveTextContent('Project detail');
    expect(screen.queryByTestId('design-comment-group-pin-1')).toBeNull();
    expect(screen.getByTestId('design-comment-panel').props.style).toEqual(expect.arrayContaining([expect.objectContaining({ height: 236 })]));
    await press('design-comment-all');
    expect(screen.getByTestId('design-comment-group-pin-1')).toBeTruthy();
    expect(screen.getByTestId('design-comment-all')).toHaveTextContent('Back');
    await press('design-comment-all');
    expect(screen.queryByTestId('design-comment-group-pin-1')).toBeNull();
  });
  it('in Comment mode, Give feedback opens the whole design, saved with no anchor and counted', async () => {
    rows = [];
    await openDesign();
    expect(screen.getByTestId('design-answer-approve')).toBeTruthy();
    await comment();
    await press('design-answer-feedback');
    expect(screen.getByTestId('design-comment-group-whole')).toBeTruthy();
    type(String(STEPS['add-whole'].request.body));
    await press('design-comment-save');
    expect(writes()).toEqual([sent('add-whole')]);
    expect(screen.getByTestId('design-answer-line')).toHaveTextContent('Whole design');
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
  });
  it('a refused save keeps the draft with a plain error; it stored nothing, so the next save is a new add', async () => {
    await openDesign();
    await comment();
    await tap(50, 50);
    type('Keep me.');
    failNext = 'design_pins_full';
    await press('design-comment-save');
    expect(screen.getByTestId('design-comment-error')).toHaveTextContent('No more pins.');
    expect(field().props.value).toBe('Keep me.');
    await press('design-comment-save');
    const adds = writes().filter(payload => payload.type === 'asset.comment.add');
    expect(adds).toHaveLength(2);
    expect(adds[1].client_ref).not.toBe(adds[0].client_ref);
    expect(screen.queryByTestId('design-comment-error')).toBeNull();
  });
});

describe('sending', () => {
  it('Send feedback n goes through the durable answer path as the count, and a save in flight holds it', async () => {
    await openDesign();
    await comment();
    await press('design-comment-pin-pin-2');
    hold = () => undefined;
    await press(`design-comment-delete-${PIN2}`);
    expect(screen.getByTestId('design-answer-send-comments').props.accessibilityState.disabled).toBe(true);
    await press('design-answer-send-comments');
    expect(answers()).toEqual([]);
    await act(async () => { hold!(); await flush(); });
    hold = null;
    expect(screen.getByTestId('design-answer-line')).toHaveTextContent('2 pins · Whole design');
    expect(screen.getByTestId('design-answer-comment-count')).toHaveTextContent('4');
    await press('design-answer-send-comments');
    expect(answers()).toMatchObject([{ questionId: QUESTION, text: FIXTURE.answer_sent.custom_text }]);
    expect(screen.getByTestId('design-answer-result')).toHaveTextContent(/Feedback sent/);
    expect(screen.queryByTestId('design-mode-switch')).toBeNull();
  });
});

describe('connection', () => {
  it('a drop keeps the comments and the draft, turns the composer off, and reconnect re-reads and turns it on', async () => {
    await openDesign();
    await comment();
    await press('design-comment-pin-pin-1');
    type('Typed offline');
    await act(async () => { seed([review('n-one')], false); await flush(); });
    expect(screen.getByTestId('design-comment-waiting')).toBeTruthy();
    expect(field().props.editable).toBe(false);
    expect(field().props.value).toBe('Typed offline');
    expect(screen.getByText(STEPS.list.reply.comments[1].body)).toBeTruthy();
    const before = lists();
    rows = [...rows, { ...STEPS['add-pin-second'].reply.comment, comment_id: 'from-web', block_id: 'pin-5' }];
    // The composer stays off until the re-read has proved the review again.
    let reread!: () => void;
    mockAsset.mockImplementationOnce((payload: Record<string, unknown>) => new Promise(resolve => { reread = () => resolve(daemon(payload)); }));
    await act(async () => { seed([review('n-one')], true); await flush(); });
    expect(lists()).toBe(before + 1);
    expect(field().props.editable).toBe(false);
    await act(async () => { reread(); await flush(); });
    expect(field().props.editable).toBe(true);
    expect(field().props.value).toBe('Typed offline');
    expect(screen.queryByTestId('design-comment-line')).toBeNull();
    expect(screen.getByTestId('design-comment-count')).toHaveTextContent('6');
  });
  it('a reconnect without the proof turns Comment off', async () => {
    await openDesign();
    await comment();
    await act(async () => { seed([review('n-one')], false); await flush(); });
    proof = undefined;
    await act(async () => { seed([review('n-one')], true); await flush(); });
    expect(screen.queryByTestId('design-comment-mode')).toBeNull();
    expect(screen.queryByTestId('design-mode-switch')).toBeNull();
    expect(screen.getByTestId('design-webview')).toBeTruthy();
  });
  it('the update frame re-reads, and a frame for another review does not', async () => {
    await openDesign();
    await comment();
    const before = lists();
    rows = [...rows, { ...STEPS['add-whole'].reply.comment, comment_id: 'from-web', body: 'Added on the web.' }];
    await act(async () => { mockFrames.forEach(listener => listener({ ...FIXTURE.update_frame, asset_id: 'design-review-q-other', question_id: 'q-other' })); await flush(); });
    expect(lists()).toBe(before);
    await act(async () => { mockFrames.forEach(listener => listener(FIXTURE.update_frame)); await flush(); });
    expect(lists()).toBe(before + 1);
    expect(screen.getByTestId('design-comment-count')).toHaveTextContent('6');
    expect(screen.getByText('Added on the web.')).toBeTruthy();
  });
});

describe('one review at a time', () => {
  it('a second review never shows the first one\'s comments', async () => {
    const second = 'b'.repeat(64);
    seed([review('n-one'), review('n-two', source => { source.card.design.revision_id = second; })]);
    const view = await openDesign();
    await comment();
    expect(screen.getByTestId('design-comment-count')).toHaveTextContent('5');
    mockAsset.mockImplementation((payload: Record<string, unknown>) => payload.asset_id === 'design-review-q-n-two'
      ? Promise.resolve({ ...STEPS['list-empty'].reply, asset_id: payload.asset_id, design_review: { ...STEPS['list-empty'].reply.design_review, question_id: 'q-n-two', revision_id: second } })
      : daemon(payload));
    (globalThis as any).fetch = (url: string) => Promise.resolve({ ok: true, status: 200, headers: { get: () => null },
      json: async () => url === LISTING ? { projects: [] } : { ...manifest, revision_id: second } });
    mockParams = { ...mockParams, revisionId: second, reviewKey: 'n-two:0' };
    view.rerender(<DashboardScreen />);
    await settle();
    const viewer = screen.getByTestId('design-webview', { includeHiddenElements: true });
    fireEvent(viewer, 'load', { nativeEvent: { url: viewer.props.source.uri } });
    await settle();
    expect(mockAsset).toHaveBeenLastCalledWith({ type: 'asset.comments.list', asset_id: 'design-review-q-n-two' });
    expect(screen.queryByTestId('design-comment-mode')).toBeNull();
    await comment();
    expect(screen.getByTestId('design-comment-count')).toHaveTextContent('0');
    expect(screen.queryByTestId('design-comment-pin-pin-1')).toBeNull();
    expect(screen.queryByText(STEPS.list.reply.comments[0].body)).toBeNull();
  });
});

describe('thread-scoped Design', () => {
  const binding = { reviewThread: 'thread-a', reviewQuestion: QUESTION, reviewNotification: 'n-one' };
  it('has Comment while the thread connection is ready', async () => {
    await openDesign(binding);
    expect(mockVerify).toHaveBeenCalled();
    await comment();
    expect(screen.getByTestId('design-comment-count')).toHaveTextContent('5');
  });
  it('behaves as today when the thread connection is not ready', async () => {
    mockTransport = { ...mockTransport, ready: false };
    await openDesign(binding);
    expect(screen.getByText('Review unavailable')).toBeTruthy();
    expect(screen.queryByTestId('design-mode-switch')).toBeNull();
    expect(mockAsset).not.toHaveBeenCalled();
  });
  it('behaves as today when the thread is refused', async () => {
    mockVerify.mockResolvedValue(false);
    await openDesign(binding);
    expect(screen.getByText('Review unavailable')).toBeTruthy();
    expect(screen.queryByTestId('design-mode-switch')).toBeNull();
    expect(mockAsset).not.toHaveBeenCalled();
  });
  it('drops Comment and its switch when the connection stops being ready', async () => {
    await openDesign(binding);
    await comment();
    mockTransport = { ...mockTransport, ready: false };
    await act(async () => { mockTransportListeners.forEach(listener => listener()); await flush(); });
    expect(screen.getByText('Review unavailable')).toBeTruthy();
    expect(screen.queryByTestId('design-comment-mode')).toBeNull();
    expect(screen.queryByTestId('design-mode-switch')).toBeNull();
  });
});

// The phone layouts the spec names: 390 × 844 and 375 × 667 points.
describe.each([[390, 844, 600, 358], [375, 667, 440, 343]])('rendered at %i points wide', (width, height, area, picture) => {
  const panel = () => (screen.getByTestId('design-comment-panel').props.style as object[]).find(style => 'height' in style);
  const lay = async () => {
    jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({ width, height, scale: 3, fontScale: 1 });
    await openDesign();
    await comment(width, area);
  };
  it('draws the picture at the width less the gutters, with this screen\'s pins at their points', async () => {
    await lay();
    expect(screen.getByTestId('design-comment-picture').props.style).toEqual(expect.arrayContaining([{ width: picture, height: picture * 900 / 1440 }]));
    const pin1 = (screen.getByTestId('design-comment-pin-pin-1').props.style as object[]).at(-1) as Record<string, number>;
    expect(pin1.left).toBeCloseTo(0.62 * picture - 12.5, 6);
    expect(pin1.top).toBeCloseTo(0.18 * picture * 900 / 1440 - 12.5, 6);
    expect(screen.queryByTestId('design-comment-pin-pin-3')).toBeNull();
  });
  it('sizes the panel at its three heights', async () => {
    await lay();
    expect(panel()).toEqual({ height: Math.round(area * 0.65) });
    await press('design-comment-pin-pin-2');
    expect(panel()).toEqual({ height: panelHeight('collapsed', height, area) });
    await press('design-comment-pin-pin-1');
    expect(panel()).toEqual({ height: panelHeight('tall', height, area) });
  });
  it('shows a draft with the bar hidden', async () => {
    await lay();
    await tap(picture / 2, picture * 900 / 1440 / 2);
    type('A draft');
    expect(screen.getByTestId('design-comment-pin-new')).toBeTruthy();
    expect(screen.getByTestId('design-comment-save')).toBeTruthy();
    expect(screen.getByTestId('design-comment-cancel')).toBeTruthy();
    expect(screen.queryByTestId('design-answer')).toBeNull();
  });
  it('shows an unanchored pin with its saved screen title', async () => {
    rows = [...rows, { ...STEPS['add-pin'].reply.comment, comment_id: 'lost', block_id: 'pin-9', section_id: 'settings', excerpt: 'Settings',
      anchor: { v: 1, view_id: 'settings', x: 0.1, y: 0.1 } }];
    await lay();
    expect(screen.getByTestId('design-comment-head-pin-9')).toHaveTextContent(/Pin 9.*Unanchored · Settings/);
    expect(screen.queryByTestId('design-comment-pin-pin-9')).toBeNull();
    expect(screen.getByTestId('design-answer-line')).toHaveTextContent('4 pins · Whole design');
  });
  it('waits for the connection with a spinner and no words', async () => {
    await lay();
    await act(async () => { seed([review('n-one')], false); await flush(); });
    expect(screen.getByTestId('design-comment-waiting')).toBeTruthy();
  });
});

// The Web packet's review findings 3 to 7, as they apply to the phone.
describe('review findings shared with Web', () => {
  const frame = () => act(async () => { mockFrames.forEach(listener => listener(FIXTURE.update_frame)); await flush(); });
  const listHeld = () => {
    let release!: () => void;
    mockAsset.mockImplementationOnce((payload: Record<string, unknown>) => new Promise(resolve => { release = () => resolve(daemon(payload)); }));
    return () => act(async () => { release(); await flush(); });
  };
  it('(4) a reply stays, with Cancel and no Save, when another client deletes its pin', async () => {
    await openDesign();
    await comment();
    await press('design-comment-pin-pin-2');
    type('A reply in progress');
    rows = rows.filter(row => row.comment_id !== PIN2);
    await frame();
    expect(screen.getByTestId('design-comment-group-pin-2')).toBeTruthy();
    expect(screen.getByTestId('design-comment-gone')).toHaveTextContent('Not saved. Pin deleted.');
    expect(field().props.value).toBe('A reply in progress');
    expect(screen.getByTestId('design-comment-save').props.accessibilityState.disabled).toBe(true);
    await press('design-comment-save');
    expect(writes()).toEqual([]);
    await press('design-comment-cancel');
    expect(screen.queryByTestId('design-comment-group-pin-2')).toBeNull();
    expect(screen.getByTestId('design-answer')).toBeTruthy();
  });
  it('(4) an edit stays, with Cancel and no Save, when another client deletes its comment', async () => {
    await openDesign();
    await comment();
    await press('design-comment-pin-pin-1');
    await press(`design-comment-edit-${PIN1B}`);
    rows = rows.filter(row => row.comment_id !== PIN1B);
    await frame();
    expect(screen.getByTestId('design-comment-gone')).toHaveTextContent('No longer here.');
    expect(field().props.value).toBe(STEPS.list.reply.comments[1].body);
    expect(screen.getByTestId('design-comment-save').props.accessibilityState.disabled).toBe(true);
    await press('design-comment-cancel');
    expect(screen.queryByTestId('design-comment-gone')).toBeNull();
    expect(screen.getByTestId('design-comment-group-pin-1')).toBeTruthy();
  });
  it('(5) a save in flight freezes the editor and every other action, and its success clears only what it sent', async () => {
    await openDesign();
    await comment();
    await tap(W * 0.62, H * 0.18);
    type('Saved once');
    hold = () => undefined;
    await press('design-comment-save');
    expect(field().props.editable).toBe(false);
    expect(screen.getByTestId('design-comment-cancel').props.accessibilityState.disabled).toBe(true);
    await press('design-comment-cancel');
    await press('design-comment-whole');
    await press('design-comment-next');
    await tap(10, 10);
    expect(field().props.value).toBe('Saved once');
    expect(screen.getByTestId('design-comment-pin-new')).toBeTruthy();
    await act(async () => { hold!(); await flush(); });
    hold = null;
    expect(field().props.value).toBe('');
    expect(screen.getByTestId('design-comment-pin-pin-5').props.accessibilityState.selected).toBe(true);
    expect(writes().filter(payload => payload.type === 'asset.comment.add')).toHaveLength(1);
  });
  it('(6) Back and the edge swipe go through the draft guard, also while a save is in flight', async () => {
    await openDesign();
    await comment();
    expect(mockPreventRemove.prevent).toBe(false);
    await press('design-comment-pin-pin-2');
    type('Do not lose me');
    expect(mockPreventRemove.prevent).toBe(true);
    act(() => mockPreventRemove.onRemove());
    expect(field().props.value).toBe('Do not lose me');
    hold = () => undefined;
    await press('design-comment-save');
    expect(mockPreventRemove.prevent).toBe(true);
    await act(async () => { hold!(); await flush(); });
    hold = null;
    expect(mockPreventRemove.prevent).toBe(false);
    await press('design-mode-preview');
    expect(mockPreventRemove.prevent).toBe(false);
  });
  it('(7) a later list that proves the review closed takes Comment and its comments away', async () => {
    await openDesign();
    await comment();
    proof = { ...STEPS['list-after-answer'].reply.design_review };
    await frame();
    expect(screen.queryByTestId('design-comment-mode')).toBeNull();
    expect(screen.queryByTestId('design-mode-switch')).toBeNull();
    expect(screen.queryByTestId('design-answer-send-comments')).toBeNull();
    expect(screen.getByTestId('design-answer-approve')).toBeTruthy();
  });
  it('(7) a refused refresh drops the comments; a read cut by the connection keeps them', async () => {
    await openDesign();
    await comment();
    mockAsset.mockImplementationOnce(() => Promise.reject(Object.assign(new Error('Pentacle stream disconnected'))));
    await frame();
    expect(screen.getByTestId('design-comment-count')).toHaveTextContent('5');
    failNext = 'design_review_unavailable';
    await frame();
    expect(screen.queryByTestId('design-comment-mode')).toBeNull();
    expect(screen.getByTestId('design-answer-approve')).toBeTruthy();
  });
  it('(7) Send and Approve wait until the saved comment is in a fresh list', async () => {
    rows = [];
    await openDesign();
    await comment();
    await tap(W / 2, H / 2);
    type('First comment');
    const release = listHeld();
    await press('design-comment-save');
    // The add is acknowledged; the list that reflects it is still out.
    expect(screen.queryByTestId('design-answer')).toBeNull();
    expect(mockPreventRemove.prevent).toBe(true);
    await release();
    expect(screen.getByTestId('design-answer-send-comments').props.accessibilityState.disabled).toBe(false);
    expect(screen.getByTestId('design-answer-comment-count')).toHaveTextContent('1');
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
  });
  it('(7) an older list that finishes late is ignored', async () => {
    await openDesign();
    await comment();
    const older = listHeld();
    await frame();
    rows = [...rows, { ...STEPS['add-whole'].reply.comment, comment_id: 'newer', body: 'Newer.' }];
    await frame();
    expect(screen.getByTestId('design-comment-count')).toHaveTextContent('6');
    rows = rows.filter(row => row.comment_id !== 'newer');
    await older();
    expect(screen.getByTestId('design-comment-count')).toHaveTextContent('6');
  });
  it('(3) a retry keeps its client_ref and takes a replayed result; a new draft gets a new one', async () => {
    rows = [];
    await openDesign();
    await comment();
    await press('design-comment-whole');
    type('Keep this layout.');
    // The reply is lost: the add may or may not have been stored.
    mockAsset.mockImplementationOnce(() => Promise.reject(new Error('Pentacle stream disconnected')));
    await press('design-comment-save');
    // The retry is answered with the original result of a comment deleted meanwhile: nothing new appears.
    mockAsset.mockImplementationOnce(() => Promise.resolve({ type: 'asset.comment.add.ok', comment: STEPS['add-whole'].reply.comment }));
    await press('design-comment-save');
    const adds = writes().filter(payload => payload.type === 'asset.comment.add');
    expect(adds[1].client_ref).toBe(adds[0].client_ref);
    expect(screen.getByTestId('design-comment-count')).toHaveTextContent('0');
    expect(field().props.value).toBe('');
    type('A different thought.');
    await press('design-comment-save');
    const third = writes().filter(payload => payload.type === 'asset.comment.add')[2];
    expect(third.client_ref).not.toBe(adds[0].client_ref);
  });
});

// The phone packet's own review (report a4998309), findings 1 to 10.
describe('phone review findings', () => {
  const frame = () => act(async () => { mockFrames.forEach(listener => listener(FIXTURE.update_frame)); await flush(); });
  const refuse = (code: string) => Object.assign(new Error(code), { errorCode: code });
  const cut = () => new Error('Pentacle stream disconnected');
  const reconnect = async () => {
    await act(async () => { seed([review('n-one')], false); await flush(); });
    await act(async () => { seed([review('n-one')], true); await flush(); });
  };
  // The page steps to another screen of the set in Preview, as the embedded viewer's own pager does.
  async function pageTo(view: string) {
    const viewer = screen.getByTestId('design-webview', { includeHiddenElements: true });
    const url = `${ORIGIN}/next/embed/design/altum/govcon/${view}?rev=${REVISION}&set=${SET}`;
    fireEvent(viewer, 'loadStart', { nativeEvent: { url, loading: true } });
    fireEvent(viewer, 'load', { nativeEvent: { url, loading: false } });
    fireEvent(viewer, 'navigationStateChange', { url, loading: false });
    await settle();
  }

  it('(5) Comment opens on the screen the page shows, after stepping in Preview, and stamps that screen', async () => {
    await openDesign({ viewId: OVERVIEW.view_id });
    await pageTo(DETAIL.view_id);
    await comment();
    expect(screen.getByTestId('design-comment-screen')).toHaveTextContent('Project detail');
    await tap(W / 2, H / 2);
    type('On the detail screen');
    await press('design-comment-save');
    expect(writes()[0]).toMatchObject({ block_id: 'new', anchor: { v: 1, view_id: DETAIL.view_id, x: 0.5, y: 0.5 } });
    await press('design-mode-preview');
    await pageTo(OVERVIEW.view_id);
    await press('design-mode-comment');
    expect(screen.getByTestId('design-comment-screen')).toHaveTextContent('Overview');
  });
  it('(1) an acknowledged first add whose re-read is cut holds Approve until a proven list after reconnect', async () => {
    rows = [];
    await openDesign();
    await comment();
    await press('design-comment-whole');
    type('Keep this layout.');
    mockAsset.mockImplementationOnce(daemon).mockImplementationOnce(() => Promise.reject(cut()));
    await press('design-comment-save');
    expect(field().props.value).toBe('');
    expect(screen.getByTestId('design-answer-approve').props.accessibilityState.disabled).toBe(true);
    await press('design-answer-approve');
    expect(answers()).toEqual([]);
    await reconnect();
    expect(screen.getByTestId('design-answer-send-comments').props.accessibilityState.disabled).toBe(false);
    expect(screen.getByTestId('design-answer-comment-count')).toHaveTextContent('1');
  });
  it('(1) a refused re-read while a write is in flight keeps every answer held', async () => {
    await openDesign();
    await comment();
    await press('design-comment-pin-pin-2');
    hold = () => undefined;
    await press(`design-comment-delete-${PIN2}`);
    failNext = 'design_review_unavailable';
    await frame();
    expect(screen.queryByTestId('design-answer-send-comments')).toBeNull();
    expect(screen.getByTestId('design-answer-approve').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByTestId('design-answer-feedback').props.accessibilityState.disabled).toBe(true);
    await press('design-answer-approve');
    expect(answers()).toEqual([]);
    await act(async () => { hold!(); await flush(); });
    hold = null;
    expect(screen.getByTestId('design-answer-send-comments').props.accessibilityState.disabled).toBe(false);
    expect(screen.getByTestId('design-answer-comment-count')).toHaveTextContent('4');
  });
  it('(2) an unanswered add is settled with its own text, and revised text stays for its own save', async () => {
    rows = [];
    await openDesign();
    await comment();
    await press('design-comment-whole');
    type('Text A');
    // The daemon stores A; its reply is lost.
    mockAsset.mockImplementationOnce((payload: Record<string, unknown>) => daemon(payload).then(() => Promise.reject(cut())));
    await press('design-comment-save');
    expect(field().props.value).toBe('Text A');
    type('Text B');
    await press('design-comment-save');
    const adds = writes().filter(payload => payload.type === 'asset.comment.add');
    expect(adds.map(payload => [payload.body, payload.client_ref])).toEqual([['Text A', adds[0].client_ref], ['Text A', adds[0].client_ref]]);
    expect(field().props.value).toBe('Text B');
    expect(screen.getByTestId('design-comment-error')).toHaveTextContent('Not saved.');
    expect(screen.getByTestId('design-comment-count')).toHaveTextContent('1');
    await press('design-comment-save');
    const third = writes().filter(payload => payload.type === 'asset.comment.add')[2];
    expect([third.body, third.client_ref === adds[0].client_ref]).toEqual(['Text B', false]);
    expect(screen.getByTestId('design-comment-count')).toHaveTextContent('2');
  });
  it('(2) an unchanged retry of an unanswered add stores one comment', async () => {
    rows = [];
    await openDesign();
    await comment();
    await press('design-comment-whole');
    type('Only once');
    mockAsset.mockImplementationOnce((payload: Record<string, unknown>) => daemon(payload).then(() => Promise.reject(cut())));
    await press('design-comment-save');
    await press('design-comment-save');
    expect(rows.filter(row => row.body === 'Only once')).toHaveLength(1);
    expect(field().props.value).toBe('');
    expect(screen.getByTestId('design-comment-count')).toHaveTextContent('1');
  });
  it('(3) the text box opened before the proof keeps Comment away until it closes, and Comment does not open it', async () => {
    let release!: () => void;
    mockAsset.mockImplementationOnce((payload: Record<string, unknown>) => new Promise(resolve => { release = () => resolve(daemon(payload)); }));
    await openDesign();
    await press('design-answer-feedback');
    fireEvent.changeText(screen.getByTestId('design-answer-feedback-input'), 'Typed before the proof');
    await act(async () => { release(); await flush(); });
    expect(screen.queryByTestId('design-mode-switch')).toBeNull();
    expect(screen.getByTestId('design-answer-feedback-input').props.value).toBe('Typed before the proof');
    await press('design-answer-cancel');
    expect(screen.getByTestId('design-mode-switch')).toBeTruthy();
    // Still in Preview: Give feedback opens today's text box again, never the whole design.
    await press('design-answer-feedback');
    expect(screen.getByTestId('design-answer-feedback-input')).toBeTruthy();
    expect(screen.queryByTestId('design-comment-group-whole')).toBeNull();
  });
  it.each([['no comments yet', true], ['comments', false]])('in Preview with a store and %s, Give feedback opens today\'s text box and Comment waits for it to close', async (_name, empty) => {
    if (empty) rows = [];
    await openDesign();
    expect(screen.getByTestId('design-mode-switch')).toBeTruthy();
    await press('design-answer-feedback');
    expect(screen.getByTestId('design-answer-feedback-input')).toBeTruthy();
    expect(screen.queryByTestId('design-comment-mode')).toBeNull();
    expect(screen.queryByTestId('design-comment-group-whole')).toBeNull();
    expect(screen.queryByTestId('design-mode-switch')).toBeNull();
    await press('design-answer-cancel');
    expect(screen.getByTestId('design-mode-switch')).toBeTruthy();
    expect(screen.queryByTestId('design-comment-mode')).toBeNull();
  });
  it('(4) a refused re-read during an edit keeps the text, its line, Cancel and the leave guard', async () => {
    await openDesign();
    await comment();
    await press('design-comment-pin-pin-1');
    await press(`design-comment-edit-${PIN1B}`);
    type('Edited, not saved');
    failNext = 'design_review_unavailable';
    await frame();
    expect(screen.getByTestId('design-comment-mode')).toBeTruthy();
    expect(screen.getByTestId('design-comment-gone')).toHaveTextContent('Comments did not load.');
    expect(field().props.value).toBe('Edited, not saved');
    expect(field().props.editable).toBe(true);
    expect(screen.getByTestId('design-comment-save').props.accessibilityState.disabled).toBe(true);
    expect(mockPreventRemove.prevent).toBe(true);
    expect(screen.queryByTestId('design-answer')).toBeNull();
    // Try again reads the comments once more, and the same edit goes on.
    await press('design-comment-retry');
    expect(screen.queryByTestId('design-comment-gone')).toBeNull();
    expect(field().props.value).toBe('Edited, not saved');
    failNext = 'design_review_unavailable';
    await frame();
    expect(screen.getByTestId('design-comment-gone')).toHaveTextContent('Comments did not load.');
    await press('design-comment-cancel');
    expect(screen.queryByTestId('design-comment-mode')).toBeNull();
    expect(mockPreventRemove.prevent).toBe(false);
    expect(screen.getByTestId('design-answer-approve')).toBeTruthy();
  });
  it('Try again sends a lost save and a lost Delete once more, and a refusal for good offers none', async () => {
    await openDesign();
    await comment();
    await press('design-comment-pin-pin-2');
    type('A reply');
    mockAsset.mockImplementationOnce(() => Promise.reject(cut()));
    await press('design-comment-save');
    expect(screen.getByTestId('design-comment-error')).toHaveTextContent('Not saved.');
    await press('design-comment-retry');
    expect(screen.queryByTestId('design-comment-error')).toBeNull();
    const [first, second] = writes().filter(payload => payload.type === 'asset.comment.add');
    expect(second).toEqual(first);
    mockAsset.mockImplementationOnce(() => Promise.reject(cut()));
    await press(`design-comment-delete-${PIN2}`);
    expect(screen.getByTestId('design-comment-error')).toHaveTextContent('Not saved.');
    await press('design-comment-retry');
    expect(screen.queryByTestId(`design-comment-note-${PIN2}`)).toBeNull();
    type('One more');
    mockAsset.mockImplementationOnce(() => Promise.reject(refuse('design_pins_full')));
    await press('design-comment-save');
    expect(screen.getByTestId('design-comment-error')).toHaveTextContent('No more pins.');
    expect(screen.queryByTestId('design-comment-retry')).toBeNull();
  });
  it('(4) a comment being written stays readable when its review is answered on another device, until Cancel', async () => {
    await openDesign();
    await comment();
    await press('design-comment-pin-pin-2');
    type('Half a thought');
    await act(async () => { seed([]); await flush(); });
    expect(field().props.value).toBe('Half a thought');
    expect(screen.getByTestId('design-comment-gone')).toHaveTextContent('Not saved. Review closed.');
    expect(screen.queryByTestId('design-comment-retry')).toBeNull();
    expect(screen.getByTestId('design-comment-save').props.accessibilityState.disabled).toBe(true);
    expect(mockPreventRemove.prevent).toBe(true);
    await press('design-comment-cancel');
    expect(screen.queryByTestId('design-comment-mode')).toBeNull();
    expect(mockPreventRemove.prevent).toBe(false);
  });
  it('(4) a failed save followed by a refused re-read keeps the draft and the guard', async () => {
    await openDesign();
    await comment();
    await press('design-comment-pin-pin-2');
    type('Reply that fails');
    mockAsset.mockImplementationOnce(() => Promise.reject(refuse('design_pin_gone')))
      .mockImplementationOnce(() => Promise.reject(refuse('design_review_unavailable')));
    await press('design-comment-save');
    expect(screen.getByTestId('design-comment-mode')).toBeTruthy();
    expect(field().props.value).toBe('Reply that fails');
    expect(screen.getByTestId('design-comment-gone')).toHaveTextContent('Comments did not load.');
    expect(mockPreventRemove.prevent).toBe(true);
  });
  it('keeps the page loaded behind Comment, out of sight and out of reach', async () => {
    await openDesign();
    await comment();
    const page = screen.getByTestId('design-page', { includeHiddenElements: true });
    expect(StyleSheet.flatten(page.props.style)).toMatchObject({ position: 'absolute', opacity: 0 });
    expect(StyleSheet.flatten(page.props.style).display).toBeUndefined();
    expect(page.props.pointerEvents).toBe('none');
    expect(screen.queryByTestId('design-webview')).toBeNull();
    await press('design-mode-preview');
    expect(screen.getByTestId('design-webview')).toBeTruthy();
  });
  it('places no pin when the finger was dragged over the picture', async () => {
    await openDesign();
    await comment();
    const at = (pageX: number, pageY: number) => ({ nativeEvent: { locationX: pageX - 16, locationY: pageY - 160, pageX, pageY } });
    const touch = async (from: [number, number], to: [number, number]) => {
      await act(async () => { fireEvent(screen.getByTestId('design-comment-picture'), 'pressIn', at(...from)); await flush(); });
      await press2('design-comment-picture', at(...to));
    };
    await touch([120, 260], [260, 262]);
    expect(screen.queryByTestId('design-comment-pin-new')).toBeNull();
    await touch([120, 260], [124, 263]);
    expect(screen.getByTestId('design-comment-pin-new')).toBeTruthy();
  });
  it('leaves every button where VoiceOver finds it and the picture in the middle of its own area', async () => {
    await openDesign();
    await comment();
    await press('design-comment-head-pin-1');
    // iOS reads a button, or any element that is one for VoiceOver, without what lies inside it.
    const hidden = (id: string) => {
      for (let node = screen.getByTestId(id).parent; node; node = node.parent) if (typeof node.type === 'string' && node.props.accessible) return node.props.testID ?? node.type;
      return null;
    };
    for (const id of ['design-comment-pin-pin-1', `design-comment-edit-${PIN1A}`, `design-comment-delete-${PIN1A}`]) expect([id, hidden(id)]).toEqual([id, null]);
    // iOS keeps the middle of the first, taller area when the panel takes its part, so the layout itself centres.
    const zoom = screen.getByTestId('design-comment-zoom');
    expect(zoom.props.centerContent).toBeFalsy();
    expect(StyleSheet.flatten(zoom.props.contentContainerStyle)).toMatchObject({ minHeight: 400, justifyContent: 'center' });
    await act(async () => { fireEvent(screen.getByTestId('design-comment-image-image'), 'error'); await flush(); });
    expect(hidden('design-comment-picture-retry')).toBeNull();
  });
  it('keeps a zoomed picture where it is while the keyboard and the panel change the room', async () => {
    await openDesign();
    await comment();
    const room = (height: number) => fireEvent(screen.getByTestId('design-comment-zoom'), 'layout', { nativeEvent: { layout: { width: 390, height } } });
    const stage = () => StyleSheet.flatten(screen.getByTestId('design-comment-zoom').props.contentContainerStyle);
    const scale = (zoomScale: number) => fireEvent.scroll(screen.getByTestId('design-comment-zoom'), { nativeEvent: { zoomScale } });
    room(337);
    expect(stage()).toMatchObject({ minHeight: 337 });
    scale(1.88);
    const zoomed = stage();
    for (const height of [40, 140, 337]) { room(height); expect(stage()).toEqual(zoomed); }
    expect(zoomed.flexGrow).toBeUndefined();
    room(140);
    scale(1);
    expect(stage()).toMatchObject({ minHeight: 140 });
  });
  it('starts at its own scale again when a screen comes back', async () => {
    await openDesign();
    await comment();
    fireEvent.scroll(screen.getByTestId('design-comment-zoom'), { nativeEvent: { zoomScale: 2 } });
    await press('design-comment-next');
    await lay();
    await press('design-comment-prev');
    await lay();
    expect(StyleSheet.flatten(screen.getByTestId('design-comment-pin-pin-1').props.style).transform).toEqual([{ scale: 1 }]);
  });
  it('(6) no pin goes on a picture that is loading or failed; Try again recovers it', async () => {
    await openDesign();
    await press('design-mode-comment');
    fireEvent(screen.getByTestId('design-comment-mode'), 'layout', { nativeEvent: { layout: { width: 390, height: 600 } } });
    fireEvent(screen.getByTestId('design-comment-zoom'), 'layout', { nativeEvent: { layout: { width: 390, height: 400 } } });
    await settle();
    // Loading: no pins drawn and a tap places nothing.
    expect(screen.queryByTestId('design-comment-pin-pin-1')).toBeNull();
    await tap(W / 2, H / 2);
    expect(screen.queryByTestId('design-comment-pin-new')).toBeNull();
    // Failed: Try again, and this screen's pins list as unanchored with the saved title.
    await act(async () => { fireEvent(screen.getByTestId('design-comment-image-image'), 'error'); await flush(); });
    expect(screen.getByTestId('design-comment-picture-retry')).toBeTruthy();
    await tap(W / 2, H / 2);
    expect(screen.queryByTestId('design-comment-pin-new')).toBeNull();
    await press('design-comment-head-pin-1');
    expect(screen.getByTestId('design-comment-head-pin-1')).toHaveTextContent(/Unanchored · Overview/);
    // Recovered.
    await press('design-comment-picture-retry');
    await act(async () => { fireEvent(screen.getByTestId('design-comment-image-image'), 'load'); await flush(); });
    expect(screen.getByTestId('design-comment-pin-pin-1')).toBeTruthy();
    expect(screen.getByTestId('design-comment-head-pin-1')).not.toHaveTextContent(/Unanchored/);
    await tap(W / 2, H / 2);
    expect(screen.getByTestId('design-comment-pin-new')).toBeTruthy();
  });
  it('(8) a write still in flight when the review changes touches nothing of the next review', async () => {
    const second = 'b'.repeat(64);
    seed([review('n-one'), review('n-two', source => { source.card.design.revision_id = second; })]);
    const view = await openDesign();
    await comment();
    await press('design-comment-whole');
    type('Late for the first review');
    hold = () => undefined;
    await press('design-comment-save');
    const release = hold!;
    hold = null;
    mockAsset.mockImplementation((payload: Record<string, unknown>) => payload.asset_id === 'design-review-q-n-two'
      ? Promise.resolve({ ...STEPS['list-empty'].reply, asset_id: payload.asset_id, design_review: { ...STEPS['list-empty'].reply.design_review, question_id: 'q-n-two', revision_id: second } })
      : daemon(payload));
    (globalThis as any).fetch = (url: string) => Promise.resolve({ ok: true, status: 200, headers: { get: () => null },
      json: async () => url === LISTING ? { projects: [] } : { ...manifest, revision_id: second } });
    mockParams = { ...mockParams, revisionId: second, reviewKey: 'n-two:0' };
    view.rerender(<DashboardScreen />);
    await settle();
    const viewer = screen.getByTestId('design-webview', { includeHiddenElements: true });
    fireEvent(viewer, 'load', { nativeEvent: { url: viewer.props.source.uri } });
    await settle();
    await act(async () => { release(); await flush(); });
    await comment();
    expect(screen.getByTestId('design-comment-count')).toHaveTextContent('0');
    expect(screen.queryByTestId('design-comment-error')).toBeNull();
    expect(screen.queryByText('Late for the first review')).toBeNull();
  });
  it('(8) a refused count answer gives the buttons back and a second send goes through', async () => {
    // The refused send puts the question back, as the store does when an optimistic answer is discarded.
    harness.actions.beginOptimisticQuestionAnswer = jest.fn(() => 'optimistic');
    await openDesign();
    harness.actions.answerPrompt.mockRejectedValueOnce(new Error('Daemon refused the answer.'));
    await press('design-answer-send-comments');
    expect(screen.getByTestId('design-answer-error')).toHaveTextContent('Daemon refused the answer.');
    expect(screen.getByTestId('design-answer-send-comments').props.accessibilityState.disabled).toBe(false);
    await press('design-answer-send-comments');
    expect(answers()).toMatchObject([{ questionId: QUESTION, text: '5 comments' }, { questionId: QUESTION, text: '5 comments' }]);
    expect(screen.getByTestId('design-answer-result')).toHaveTextContent(/Feedback sent/);
  });
  it('(9) View all shows only when there is a collapsed state to go back to', async () => {
    await openDesign();
    await comment();
    expect(screen.queryByTestId('design-comment-all')).toBeNull();
    await press('design-comment-head-pin-2');
    expect(screen.getByTestId('design-comment-all')).toHaveTextContent('View all');
  });
  it('(10) a new screen starts unzoomed, so its pins are drawn at full size', async () => {
    await openDesign();
    await comment();
    fireEvent.scroll(screen.getByTestId('design-comment-zoom'), { nativeEvent: { zoomScale: 3, contentOffset: { x: 0, y: 0 }, contentSize: { width: 1000, height: 700 }, layoutMeasurement: { width: 390, height: 400 } } });
    expect(screen.getByTestId('design-comment-pin-pin-1').props.style).toEqual(expect.arrayContaining([expect.objectContaining({ transform: [{ scale: 1 / 3 }] })]));
    await press('design-comment-next');
    await lay();
    expect(screen.getByTestId('design-comment-pin-pin-3').props.style).toEqual(expect.arrayContaining([expect.objectContaining({ transform: [{ scale: 1 }] })]));
  });
});

// Steps added to the shared fixture at pentacle efe5a85e: a replayed add returns the first comment exactly as first
// added, after a delete or with other text, and an anchor coordinate too large for a number is refused.
describe('replayed adds and the huge anchor (fixture efe5a85e)', () => {
  const cut = () => new Error('Pentacle stream disconnected');
  const lost = () => mockAsset.mockImplementationOnce((payload: Record<string, unknown>) => daemon(payload).then(() => Promise.reject(cut())));
  const adds = () => writes().filter(payload => payload.type === 'asset.comment.add');
  const ref: DesignReviewRef = { assetId: ASSET, questionId: QUESTION, revisionId: REVISION, screens: SCREENS };

  it('retry-after-delete: the retry is sent as first sent, takes the replayed comment and shows only what is stored', async () => {
    rows = [];
    await openDesign({ viewId: DETAIL.view_id });
    await comment();
    await tap(W * 0.1, H * 0.1);
    type(String(STEPS['retry-after-delete'].request.body));
    lost();
    await press('design-comment-save');
    // Another client deletes the stored comment before the retry.
    rows = [];
    mockAsset.mockImplementationOnce(() => Promise.resolve(STEPS['retry-after-delete'].reply));
    await press('design-comment-save');
    expect(adds()).toEqual([sent('retry-after-delete'), sent('retry-after-delete')]);
    expect(adds()[1].client_ref).toBe(adds()[0].client_ref);
    // The pin is gone with its only comment, and so are its group and composer: nothing typed is left behind.
    expect(screen.queryByTestId('design-comment-field')).toBeNull();
    expect(screen.getByTestId('design-comment-empty')).toBeVisible();
    expect(screen.queryByTestId(`design-comment-pin-${STEPS['retry-after-delete'].reply.comment.block_id}`)).toBeNull();
    expect(screen.getByTestId('design-comment-count')).toHaveTextContent('0');
    expect(screen.getByTestId('design-answer')).toBeTruthy();
  });
  it('retry-with-other-text: the phone never sends other text under a sent client_ref; the new text gets its own add', async () => {
    // An empty review, as in the fixture: the first add is pin 1, which the replay names.
    rows = [];
    nextPin = 1;
    await openDesign();
    await comment();
    await tap(W * 0.62, H * 0.18);
    type(String(STEPS['add-pin'].request.body));
    lost();
    await press('design-comment-save');
    type(String(STEPS['retry-with-other-text'].request.body));
    mockAsset.mockImplementationOnce(() => Promise.resolve(STEPS['retry-with-other-text'].reply));
    await press('design-comment-save');
    const [first, retry] = adds();
    expect(retry).toEqual(first);
    expect(retry.body).toBe(STEPS['retry-with-other-text'].reply.comment.body);
    expect(screen.getByTestId('design-comment-error')).toHaveTextContent('Not saved.');
    expect(field().props.value).toBe(STEPS['retry-with-other-text'].request.body);
    await press('design-comment-save');
    const third = adds()[2];
    expect([third.body, third.client_ref === first.client_ref]).toEqual([STEPS['retry-with-other-text'].request.body, false]);
  });
  it('retry-with-other-text after another client deleted the pin: the new text stays in sight with its line and Cancel', async () => {
    rows = [];
    nextPin = 1;
    await openDesign();
    await comment();
    await tap(W * 0.62, H * 0.18);
    type(String(STEPS['add-pin'].request.body));
    lost();
    await press('design-comment-save');
    rows = [];
    type(String(STEPS['retry-with-other-text'].request.body));
    mockAsset.mockImplementationOnce(() => Promise.resolve(STEPS['retry-with-other-text'].reply));
    await press('design-comment-save');
    expect(adds()).toHaveLength(2);
    expect(field().props.value).toBe(STEPS['retry-with-other-text'].request.body);
    expect(screen.getByTestId('design-comment-gone')).toHaveTextContent('Not saved. Pin deleted.');
    expect(screen.getByTestId('design-comment-save').props.accessibilityState.disabled).toBe(true);
    expect(screen.queryByTestId('design-answer')).toBeNull();
    await press('design-comment-cancel');
    expect(screen.queryByTestId('design-comment-field')).toBeNull();
    expect(screen.getByTestId('design-answer')).toBeTruthy();
    expect(adds()).toHaveLength(2);
  });
  it('refuse-anchor-huge-integer: the phone never sends it, reads it as unanchored, and says it is not saved', () => {
    const huge = STEPS['refuse-anchor-huge-integer'].request.anchor as Record<string, number>;
    expect(Number.isFinite(huge.x)).toBe(false);
    expect(tapPoint(huge.x, H * 0.2, W, H)).toBeNull();
    expect(tapPoint(1e300, 0, W, H)).toEqual({ x: 1, y: 0 });
    const reply = { ...STEPS['list-empty'].reply, comments: [{ ...STEPS['add-pin'].reply.comment, anchor: huge }] };
    expect(readDesignReviewReply(reply, ref)!.comments[0].anchor).toBeNull();
    const code = STEPS['refuse-anchor-huge-integer'].reply.error_code;
    expect(code).toBe('design_anchor_invalid');
    expect(designCommentFailure(Object.assign(new Error(code), { errorCode: code }))).toBe('Not saved.');
  });
});
