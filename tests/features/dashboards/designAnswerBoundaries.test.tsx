// QA cycle 1 boundary checks (report ed066336): the route's key against its target, the
// feedback send's guards, the listing's 304 and the return after the hold. Their U9 checks live in designAnswerBar.test.tsx.
import React from 'react';
import DashboardScreen from '../../../app/pentacle/dashboard/[dashboardId]';
import DesignAnswerBar from '../../../src/features/dashboards/DesignAnswerBar';
import { createDesignGlanceReader, resetDesignGlanceForTests } from '../../../src/features/dashboards/designGlance';
import { baseState, session, SESSION_B } from '../../questions/fixtures';
import { act, fireEvent, fixtureCard, flush, harness, notificationFor, notify, press, render, resetHarness, screen } from '../../questions/typedHarness';
import { resetReviewIndexForTests } from '../../../src/components/questions/typed/ReviewCard';

let mockParams: Record<string, string> = {};
let mockFocused = true;
let mockPolicy: unknown;
jest.mock('expo-constants', () => require('../../helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => ({
  useRouter: () => require('../../questions/typedHarness').harness.router,
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused, usePreventRemove: () => undefined }));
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
const manifest = { project_id: 'altum', revision_id: REVISION, complete: true,
  views: SET.split(',').map(id => ({ id })),
  designs: ['govcon', 'other'].map(id => ({ id, nodes: SET.split(',').map(view => ({ type: 'screen', view })) })) };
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
const answers = () => harness.actions.answerPrompt.mock.calls.map(([args]: any[]) => args);
const text = (id: string) => { const out: string[] = []; const walk = (n: any) => { if (typeof n === 'string') out.push(n); else n?.children?.forEach(walk); }; walk(screen.getByTestId(id)); return out.join(''); };
function finishDesignLoad() {
  const viewer = screen.queryByTestId('design-webview');
  if (viewer) fireEvent(viewer, 'load', { nativeEvent: { url: viewer.props.source.uri } });
}
function openDesign(key = 'n-one:0', extra: Record<string, string> = {}) {
  mockParams = { dashboardId: 'design', projectId: 'altum', designId: 'govcon', viewIds: SET, revisionId: REVISION, reviewKey: key, ...extra };
  const view = render(<DashboardScreen />);
  finishDesignLoad();
  return view;
}
const settle = () => act(async () => { await flush(); });
const disabled = (id: string) => screen.getByTestId(id).props.accessibilityState?.disabled === true;

beforeEach(() => {
  resetHarness();
  resetReviewIndexForTests();
  resetDesignGlanceForTests();
  mockFocused = true;
  mockPolicy = { pentacleOrigin: ORIGIN, tailnetSuffix: 'example.ts.net' };
  replies = [{ status: 200, changedAt: EARLIER, etag: '"e1"' }];
  fetchMock.mockClear();
  (globalThis as any).fetch = (url: string, init?: any) => url === LISTING ? fetchMock(url, init) : Promise.resolve({ ok: true, status: 200, json: async () => manifest });
  router.back = jest.fn();
  router.replace = jest.fn();
  router.canGoBack = jest.fn(() => true);
  seed([review('n-one')]);
});
afterEach(() => { jest.useRealTimers(); delete (globalThis as any).__PENTACLE_EXPO_CONFIG__; });

function fakeDictation() {
  let release!: (words: string) => void;
  let fail: Error | null = null;
  const dictation = {
    start: jest.fn(async () => undefined),
    stop: jest.fn(() => fail ? Promise.reject(fail) : new Promise<string>((resolve) => { release = resolve; })),
    cancel: jest.fn(async () => undefined),
    elapsedMs: () => 0,
  };
  return { dictation: dictation as any, say: (words: string) => release(words), failWith: (error: Error) => { fail = error; } };
}
function bar(dictation?: any) {
  return render(<DesignAnswerBar reviewKey="n-one:0" target={{ projectId: 'altum', designId: 'govcon', viewIds: SET }} goBack={() => router.back()} dictation={dictation} />);
}

describe('QA answer boundaries', () => {
  it('ignores a valid key paired with a different board and set', async () => {
    openDesign('n-one:0', {designId:'other',viewIds:'other-screen'});
    await settle();
    expect(screen.getByTestId('design-webview').props.source.uri).toContain(`/altum/other?rev=${REVISION}&set=other-screen`);
    if (screen.queryByTestId('design-answer-approve')) await press('design-answer-approve');
    expect(answers()).toEqual([]);
  });
  it('rejects a non-set string even with a live key', async () => {
    openDesign('n-one:0', {viewIds:'a,a'});
    await settle();
    expect(screen.queryByTestId('design-webview')).toBeNull();
    if (screen.queryByTestId('design-answer-approve')) await press('design-answer-approve');
    expect(answers()).toEqual([]);
  });
  it('does not send typed fragments when stop fails', async () => {
    const {dictation,failWith}=fakeDictation();
    failWith(new Error('microphone_permission_denied'));
    bar(dictation); await settle();
    await press('design-answer-feedback');
    fireEvent.changeText(screen.getByTestId('design-answer-feedback-input'), 'partial');
    await press('design-answer-feedback-mic');
    await press('design-answer-send');
    expect(answers()).toEqual([]);
    expect(text('design-answer-feedback-error')).toContain('Microphone access is off');
  });
  it('does not send typed fragments after Cancel during transcription', async () => {
    const {dictation,say}=fakeDictation();
    bar(dictation); await settle();
    await press('design-answer-feedback');
    fireEvent.changeText(screen.getByTestId('design-answer-feedback-input'), 'partial');
    await press('design-answer-feedback-mic');
    await press('design-answer-send');
    expect(dictation.stop).toHaveBeenCalledTimes(1);
    await press('design-answer-cancel');
    await act(async()=>{ say('more'); await flush(); });
    expect(answers()).toEqual([]);
  });
  it('holds approval for a different review on route param replacement', async () => {
    seed([review('n-one'), review('n-two', (source)=>{source.card.design.design_id='other';})]);
    const view=openDesign(); await settle();
    expect(disabled('design-answer-approve')).toBe(false);
    replies=['never'];
    mockParams={...mockParams,designId:'other',reviewKey:'n-two:0'};
    view.rerender(<DashboardScreen/>); finishDesignLoad(); await settle();
    expect(screen.getByTestId('design-webview').props.source.uri).toContain(`/altum/other?rev=${REVISION}&set=`);
    if(screen.queryByTestId('design-answer-approve') && !disabled('design-answer-approve')) await press('design-answer-approve');
    expect({reads:fetchMock.mock.calls.length,answers:answers()}).toEqual({reads:2,answers:[]});
  });
  it('a 304 validates only the listing matching the ETag sent', async () => {
    const body=(changed_at:string,tag:string)=>({ok:true,status:200,headers:{get:()=>tag},json:async()=>({projects:[{id:'altum',designs:[{id:'govcon',changed_at}]}]})});
    let older!: (v:any)=>void; let conditional!: (v:any)=>void;
    const reader=createDesignGlanceReader(fetchMock as any);
    fetchMock.mockImplementationOnce(()=>new Promise(resolve=>{older=resolve;}));
    const outstanding=reader.read(ORIGIN);
    replies=[{status:200,changedAt:LATER,etag:'"new"'}];
    await reader.read(ORIGIN);
    fetchMock.mockImplementationOnce(()=>new Promise(resolve=>{conditional=resolve;}));
    openDesign(); await settle();
    expect(fetchMock).toHaveBeenLastCalledWith(LISTING,{headers:{'If-None-Match':'"new"'}});
    expect(disabled('design-answer-approve')).toBe(true);
    older(body(EARLIER,'"old"')); await outstanding;
    await act(async()=>{conditional({status:304});await flush();});
    if(screen.queryByTestId('design-answer-approve')) await press('design-answer-approve');
    expect(answers()).toEqual([]);
    expect(text('design-answer-line')).toContain('This board changed');
  });
  it('Back while still mounted during the transition must not double-pop', async () => {
    jest.useFakeTimers({doNotFake:['nextTick','queueMicrotask']});
    const view=openDesign(); await settle(); await press('design-answer-approve');
    await act(async()=>{jest.advanceTimersByTime(1450);await flush();});
    await press('dashboard-back'); mockFocused=false; view.rerender(<DashboardScreen/>);
    await act(async()=>{jest.advanceTimersByTime(50);await flush();});
    expect(router.back).toHaveBeenCalledTimes(1);
  });
});

describe('independent feedback checks', () => {
  it.each(['entry leaves','screen unmounts','starting'])('does not send an unfinished note when %s', async (mode)=>{
    const {dictation,say}=fakeDictation();
    let ready!:()=>void;
    if(mode==='starting') dictation.start.mockImplementation(()=>new Promise<void>(resolve=>{ready=resolve;}));
    const view=bar(dictation); await settle();
    await press('design-answer-feedback');
    fireEvent.changeText(screen.getByTestId('design-answer-feedback-input'),'The unfinished part');
    await press('design-answer-feedback-mic');
    await press('design-answer-send');
    if(mode==='starting') {
      expect(dictation.start).toHaveBeenCalledTimes(1);
      expect(answers()).toEqual([]);
      ready();
    } else {
      expect(dictation.stop).toHaveBeenCalledTimes(1);
      if(mode==='entry leaves') {
        act(()=>seed([])); await settle();
        expect(screen.queryByTestId('design-answer')).toBeNull();
      } else view.unmount();
      await act(async()=>{say('and more.');await flush();});
      expect(answers()).toEqual([]);
    }
  });
  it('does not hand the first draft to another live question after param change',async()=>{
    seed([review('n-one'), review('n-two')]);
    const view=openDesign(); await settle();
    await press('design-answer-feedback');
    fireEvent.changeText(screen.getByTestId('design-answer-feedback-input'),'For first only');
    mockParams={...mockParams,reviewKey:'n-two:0'};
    view.rerender(<DashboardScreen/>); finishDesignLoad(); await settle();
    if(screen.queryByTestId('design-answer-send')) await press('design-answer-send');
    expect(answers()).toEqual([]);
  });
  it('control: a 304 with an unmodified snapshot preserves the changed date', async()=>{
    replies=[{status:200,changedAt:LATER,etag:'"new"'},{status:304}];
    await createDesignGlanceReader(fetchMock as any).read(ORIGIN);
    openDesign(); await settle();
    expect(fetchMock).toHaveBeenLastCalledWith(LISTING,{headers:{'If-None-Match':'"new"'}});
    expect(screen.queryByTestId('design-answer-approve')).toBeNull();
    expect(screen.getByTestId('design-answer-open-question')).toBeTruthy();
  });
});
