import React from 'react';
import { answerIds } from './fixtures';
import type { MobileQuestionDraft } from '../../src/components/MobileQuestions';
import QuestionDeckCard from '../../src/components/questions/QuestionDeckCard';
import ReviewCard, { resetReviewIndexForTests, swipeStep } from '../../src/components/questions/typed/ReviewCard';
import { Dictation } from '../../src/services/questionDictation';
import { itemFor } from './typedFixture';
import {
  act, deckOf, fireEvent, fixtureCard, flush, harness, joined, notificationFor, notify, press, render, resetHarness, screen,
} from './typedHarness';

jest.mock('expo-constants', () => require('../helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => ({ useRouter: () => require('./typedHarness').harness.router }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../src/services/chatOpenNavigation', () => ({ performChatOpenNavigation: jest.fn() }));
jest.mock('../../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('../../src/services/pentacleStream', () => {
  const h = () => require('./typedHarness').harness;
  return {
    ...jest.requireActual('../../src/services/pentacleStream'),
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

const hex = (n: number) => n.toString(16).padStart(64, 'a');
function reviewCard(current?: boolean | null) {
  const source = fixtureCard('review');
  source.card.design.screens.forEach((screen: any, index: number) => { screen.blob.sha = hex(index + 1); });
  if (current !== undefined) source.card.design.current = current;
  return source;
}
const deckWith = (source: any) => { deckOf([source]); return render(<QuestionDeckCard embedded />); };
const name = () => { const out: string[] = []; const walk = (n: any) => { if (typeof n === 'string') out.push(n); else if (n?.children) n.children.forEach(walk); }; walk(screen.getByTestId('questions-review-name')); return out.join(''); };
const answered = () => harness.actions.answerPrompt.mock.calls.map(([args]) => args);
const SCREENS = ['LEADS', 'OVERVIEW', 'REQUIREMENTS'];
// The card's screens in its order: a current review opens as this set.
const REVISION = fixtureCard('review').card.design.revision_id;
const SET = fixtureCard('review').card.design.screens.map((screen: any) => screen.view_id).join(',');

beforeEach(() => { resetHarness(); resetReviewIndexForTests(); });
afterEach(() => { delete (globalThis as any).__PENTACLE_EXPO_CONFIG__; });

describe('the screens', () => {
  it('steps by arrow, wraps both ways, and jumps from the strip', () => {
    deckWith(reviewCard());
    expect(name()).toContain('LEADS');
    expect(name()).toContain('1 / 8');
    fireEvent.press(screen.getByTestId('questions-review-next'));
    expect(name()).toContain('OVERVIEW');
    fireEvent.press(screen.getByTestId('questions-review-prev'));
    fireEvent.press(screen.getByTestId('questions-review-prev'));
    expect(name()).toContain('8 / 8');
    fireEvent.press(screen.getByTestId('questions-review-next'));
    expect(name()).toContain('LEADS');
    fireEvent.press(screen.getByTestId('questions-review-thumb-2'));
    expect(name()).toContain('REQUIREMENTS');
    expect(name()).toContain('3 / 8');
  });
  it('shows every screen from its own blob, never the design library', async () => {
    deckWith(reviewCard());
    await act(async () => { await flush(); });
    const reads = harness.blobs.mock.calls.map(([sha]: [string]) => sha);
    expect(new Set(reads).size).toBe(8);
    expect(reads.every((sha: string) => /^a+[0-9a-f]$/.test(sha))).toBe(true);
  });
  it('steps on a sideways drag, forward on a left swipe and back on a right swipe', () => {
    deckWith(reviewCard());
    let wrap: any = screen.getByTestId('questions-review-picture');
    while (wrap && typeof wrap.props.onMoveShouldSetResponder !== 'function') wrap = wrap.parent;
    expect(typeof wrap?.props.onMoveShouldSetResponder).toBe('function');
    expect(swipeStep(-60, 4)).toBe(1);
    expect(swipeStep(60, -4)).toBe(-1);
    expect(swipeStep(20, 0)).toBe(0);
    expect(swipeStep(-80, 90)).toBe(0);
  });
});

describe('Design hand-off', () => {
  it('opens the tapped screen, and Back finds the card on that screen', async () => {
    const view = deckWith(reviewCard());
    fireEvent.press(screen.getByTestId('questions-review-thumb-2'));
    await press('questions-review-picture');
    expect(harness.router.push).toHaveBeenCalledTimes(1);
    expect(harness.router.push.mock.calls[0][0]).toEqual({
      pathname: '/pentacle/dashboard/[dashboardId]',
      params: { dashboardId: 'design', projectId: 'altum', designId: 'govcon', viewId: 'requirements', viewIds: SET, reviewKey: 'review:0', revisionId: REVISION },
    });
    // Back remounts the card: it returns on the tapped screen.
    view.unmount();
    render(<QuestionDeckCard embedded />);
    expect(name()).toContain('3 / 8');
  });
  it('refreshes the question on every tap', async () => {
    deckWith(reviewCard());
    await press('questions-review-picture');
    await press('questions-review-picture');
    expect(harness.actions.listNotifications).toHaveBeenCalledTimes(2);
    expect(harness.actions.listNotifications).toHaveBeenCalledWith({ notificationIds: ['review'] });
  });
  it('opens the pictured historical screen when a newer version was published', async () => {
    deckWith(reviewCard(false));
    expect(joined()).toContain('A newer version has been published. These pictures are revision 3.');
    await press('questions-review-picture');
    expect(harness.router.push.mock.calls[0][0].params).toEqual({ dashboardId: 'design', projectId: 'altum', designId: 'govcon', viewId: 'south-park-leads', viewIds: SET, reviewKey: 'review:0', revisionId: REVISION });
  });
  it('treats true and null as current', async () => {
    for (const current of [true, null]) {
      resetHarness();
      const view = deckWith(reviewCard(current));
      expect(joined()).not.toContain('A newer version');
      await press('questions-review-picture');
      expect(harness.router.push.mock.calls[0][0].params.viewId).toBe('leads'.replace('leads', 'south-park-leads'));
      expect(harness.router.push.mock.calls[0][0].params.viewIds).toBe(SET);
      view.unmount();
    }
  });
  it('a card delivered current that went stale while on screen reads the fresh value at the tap', async () => {
    deckWith(reviewCard(true));
    const newer = notificationFor(reviewCard(false));
    harness.actions.listNotifications.mockResolvedValue([newer]);
    fireEvent.press(screen.getByTestId('questions-review-thumb-1'));
    await press('questions-review-picture');
    expect(joined()).toContain('A newer version has been published. These pictures are revision 3.');
    expect(harness.router.push.mock.calls[0][0].params).toEqual({ dashboardId: 'design', projectId: 'altum', designId: 'govcon', viewId: 'overview', viewIds: SET, reviewKey: 'review:0', revisionId: REVISION });
    // Its own pictures stay, and the card is still on the tapped screen.
    expect(name()).toContain('OVERVIEW');
    expect(screen.getByTestId('questions-review-screen')).toBeTruthy();
  });
  it('uses the last known value when the refresh fails', async () => {
    deckWith(reviewCard(false));
    harness.actions.listNotifications.mockRejectedValue(new Error('offline'));
    await press('questions-review-picture');
    expect(harness.router.push.mock.calls[0][0].params).toMatchObject({ viewId: 'south-park-leads', revisionId: REVISION });
    expect(joined()).toContain('A newer version');
  });
});

describe('answers', () => {
  it('Approve sends the option alone', async () => {
    deckWith(reviewCard());
    await press('questions-review-approve');
    expect(answered()).toEqual([{ ...answerIds('review'), selections: ['approve'] }]);
  });
  it('sends a choice with a note only when both were explicit and does not claim approval', async () => {
    deckWith(reviewCard());
    await press('questions-feedback-open');
    fireEvent.changeText(screen.getByTestId('questions-feedback-input'), 'after editing');
    await press('questions-option-1');
    fireEvent.changeText(screen.getByTestId('questions-feedback-input'), 'after editing the heading');
    expect(answered()).toEqual([]);
    await press('questions-feedback-send');
    expect(answered()).toEqual([{ ...answerIds('review'), selections: ['approve'], text: 'after editing the heading' }]);
    expect(joined()).not.toContain('Approved');
  });
  it('Send feedback is disabled while the box is empty and sends the text alone', async () => {
    deckWith(reviewCard());
    expect(screen.queryByTestId('questions-skip')).toBeNull();
    await press('questions-feedback-open');
    expect(screen.getByTestId('questions-feedback-send').props.accessibilityState.disabled).toBe(true);
    fireEvent.changeText(screen.getByTestId('questions-feedback-input'), '   ');
    expect(screen.getByTestId('questions-feedback-send').props.accessibilityState.disabled).toBe(true);
    fireEvent.changeText(screen.getByTestId('questions-feedback-input'), 'Hide Price to beat.');
    await press('questions-feedback-send');
    expect(answered()).toEqual([{ ...answerIds('review'), text: 'Hide Price to beat.' }]);
  });
  it('swaps the change list and note for the feedback box, and Cancel brings them back', async () => {
    deckWith(reviewCard());
    expect(screen.queryByTestId('questions-block-0-list')).not.toBeNull();
    expect(screen.queryByTestId('questions-block-1-text')).not.toBeNull();
    await press('questions-feedback-open');
    expect(screen.queryByTestId('questions-block-0-list')).toBeNull();
    expect(screen.queryByTestId('questions-block-1-text')).toBeNull();
    expect(screen.queryByTestId('questions-feedback')).not.toBeNull();
    await press('questions-feedback-cancel');
    expect(screen.queryByTestId('questions-block-0-list')).not.toBeNull();
    expect(screen.queryByTestId('questions-block-1-text')).not.toBeNull();
  });
  it('Cancel discards the box', async () => {
    deckWith(reviewCard());
    await press('questions-feedback-open');
    fireEvent.changeText(screen.getByTestId('questions-feedback-input'), 'draft');
    await press('questions-feedback-cancel');
    expect(screen.queryByTestId('questions-feedback')).toBeNull();
    await press('questions-feedback-open');
    expect(screen.getByTestId('questions-feedback-input').props.value).toBe('');
    expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
  });
  it('says Sending, not Approved, while the answer is on its way', async () => {
    let finish!: () => void;
    harness.actions.answerPrompt.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    deckWith(reviewCard());
    await press('questions-review-approve');
    expect(screen.getByTestId('questions-review-result')).toBeTruthy();
    expect(joined()).toContain('Sending');
    expect(joined()).not.toContain('Approved');
    expect(joined()).not.toContain('has been told.');
    expect(screen.queryByText('Undo')).toBeNull();
    await act(async () => { finish(); await flush(); });
  });
  it('says Feedback is sending, not sent, until the send succeeds', async () => {
    let finish!: () => void;
    harness.actions.answerPrompt.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    deckWith(reviewCard());
    await press('questions-feedback-open');
    fireEvent.changeText(screen.getByTestId('questions-feedback-input'), 'Hide Price to beat.');
    await press('questions-feedback-send');
    expect(joined()).toContain('Sending');
    expect(joined()).not.toContain('Feedback sent');
    expect(joined()).not.toContain('has been told.');
    await act(async () => { finish(); await flush(); });
  });
  it('shows the result line before the card leaves, then lets it go', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    try {
      deckWith(reviewCard());
      await press('questions-review-approve');
      expect(joined()).toContain('Approved');
      expect(joined()).toContain('has been told.');
      expect(screen.getByTestId('questions-review-result')).toBeTruthy();
      await act(async () => { jest.advanceTimersByTime(3000); await flush(); });
      expect(screen.queryByTestId('questions-review-result')).toBeNull();
    } finally { jest.useRealTimers(); }
  });
  it('does not say the answer was delivered when it was only queued offline', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    try {
      deckWith(reviewCard());
      act(() => { harness.state = { ...harness.state, connected: false }; notify(); });
      await press('questions-review-approve');
      expect(joined()).toContain('Approved');
      expect(joined()).not.toContain('has been told.');
      expect(joined()).toContain('when you are back online');
      await act(async () => { jest.advanceTimersByTime(3000); await flush(); });
    } finally { jest.useRealTimers(); }
  });
  it('a send that fails brings the controls back with no success line', async () => {
    harness.actions.answerPrompt.mockRejectedValue(new Error('offline'));
    // The failed send puts the card back, as the store does when an optimistic answer is discarded.
    harness.actions.beginOptimisticQuestionAnswer = jest.fn(() => 'optimistic');
    deckWith(reviewCard());
    await press('questions-review-approve');
    expect(joined()).not.toContain('Approved');
    expect(joined()).not.toContain('has been told.');
    expect(joined()).not.toContain('Sending');
    expect(screen.queryByTestId('questions-review-result')).toBeNull();
    expect(screen.getByTestId('questions-review-approve').props.accessibilityState?.disabled).not.toBe(true);
    expect(screen.queryByTestId('questions-feedback-open')).not.toBeNull();
  });
});

describe('Design hand-off while the lookup is pending', () => {
  const pendingLookup = () => {
    let finish!: (rows: unknown[]) => void;
    harness.actions.listNotifications.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    return (rows: unknown[] = []) => act(async () => { finish(rows); await flush(); });
  };
  it('does not open the old card\'s screen after the deck moved on', async () => {
    deckOf([reviewCard(), fixtureCard('spend')]);
    render(<QuestionDeckCard embedded />);
    const finish = pendingLookup();
    await press('questions-review-picture');
    await press('questions-next');
    await finish();
    expect(harness.router.push).not.toHaveBeenCalled();
  });
  it('does not open anything once the card is gone', async () => {
    const view = deckWith(reviewCard());
    const finish = pendingLookup();
    await press('questions-review-picture');
    view.unmount();
    await finish();
    expect(harness.router.push).not.toHaveBeenCalled();
  });
  it('stays on the tapped screen and opens once while the lookup runs', async () => {
    deckWith(reviewCard());
    fireEvent.press(screen.getByTestId('questions-review-thumb-2'));
    const finish = pendingLookup();
    await press('questions-review-picture');
    await press('questions-review-picture');
    await press('questions-review-next');
    await press('questions-review-prev');
    fireEvent.press(screen.getByTestId('questions-review-thumb-0'));
    expect(name()).toContain('REQUIREMENTS');
    await finish();
    expect(harness.router.push).toHaveBeenCalledTimes(1);
    expect(harness.router.push.mock.calls[0][0].params.viewId).toBe('requirements');
    expect(harness.actions.listNotifications).toHaveBeenCalledTimes(1);
    // Back remounts on the tapped screen, and the arrows work again.
    fireEvent.press(screen.getByTestId('questions-review-next'));
    expect(name()).toContain('4 / 8');
  });
});

describe('a review with no blocks', () => {
  it('still shows its deadline and body', () => {
    const source = reviewCard();
    source.card.blocks = [];
    delete source.card.blocks_after;
    source.card.deadline = 'Due tonight';
    source.title = 'Review South Park baseline';
    source.body = 'Eight screens changed since revision 2.';
    deckWith(source);
    expect(screen.getByTestId('questions-deadline')).toBeTruthy();
    expect(joined()).toContain('Due tonight');
    expect(screen.getByTestId('questions-body')).toBeTruthy();
    expect(joined()).toContain('Eight screens changed since revision 2.');
  });
});

describe('speech to text in the feedback box', () => {
  function controlled() {
    const calls: string[] = [];
    let release!: (text: string) => void;
    let now = 1000;
    let level = 0.15;
    const poll = jest.fn(() => ({ level, durationMs: now - 1000 }));
    const dictation = new Dictation({
      engine: () => ({
        mime: 'audio/mp4',
        requestPermission: async () => 'granted',
        start: async () => { calls.push('start'); },
        stop: async () => { calls.push('stop'); return { uri: 'file:///take.m4a', durationMs: 7000 }; },
        discard: async () => { calls.push('discard'); },
        poll,
      }),
      context: () => ({ serverIdentity: 'srv', credentialId: 'cred', origin: { streamId: 'home:assistant', generation: 'g1', label: 'Assistant' } }),
      recorderBusy: () => false,
      inspect: async () => ({ bytes: 100, sha256: 'b'.repeat(64) }),
      upload: async ({ take, store }: any) => {
        calls.push('upload');
        await store.checkpointUpload(take.recordingId, { nextOffset: 100, complete: true, blobSha: 'b'.repeat(64) });
        return { blob_sha: 'b'.repeat(64) };
      },
      transcribe: async () => { calls.push('transcribe'); return new Promise((resolve) => { release = (text) => resolve({ text }); }); },
      now: () => now,
      uuid: () => '11111111-1111-4111-8111-111111111111',
    });
    return { dictation, calls, poll, setLevel: (value: number) => { level = value; }, release: (text: string) => release(text), tick: (ms: number) => { now += ms; } };
  }
  it('returns the measured voice duration with a single transcribed take', async () => {
    const { dictation, calls, release } = controlled();
    await dictation.start();
    const result = dictation.stopWithDuration();
    await flush();
    expect(calls).toContain('transcribe');
    release('  Phone note  ');
    expect(await result).toEqual({text:'Phone note', duration_s:7});
    expect(calls).toEqual(['start','stop','upload','transcribe','discard']);
  });

  function Harness({ dictation, onChange, initial }: any) {
    const [draft, setDraft] = React.useState<MobileQuestionDraft>({ selectedIndices: [], note: initial ?? '', customText: '', text: '', customOpen: true });
    const { item } = itemFor(reviewCard());
    return <ReviewCard question={item} accent="#3dff66" testPrefix="q" draft={draft} onChange={(next) => { setDraft(next); onChange(next); }}
      questionId="q-review" openDesign={() => undefined} refreshCurrent={async () => undefined} source="Altum CRM · GovCon" result={null} dictation={dictation} />;
  }

  it('samples the live microphone meter while recording review feedback', async () => {
    jest.useFakeTimers();
    try {
      const { dictation, calls, poll, tick } = controlled();
      render(<Harness dictation={dictation} onChange={jest.fn()} />);
      await press('q-feedback-mic');
      expect(calls).toContain('start');
      act(() => { tick(250); jest.advanceTimersByTime(250); });
      expect(poll).toHaveBeenCalled();
    } finally { jest.useRealTimers(); }
  });
  it('shows a waveform that changes with live review feedback meter levels', async () => {
    jest.useFakeTimers();
    try {
      const { dictation, setLevel, tick } = controlled();
      const view = render(<Harness dictation={dictation} onChange={jest.fn()} />);
      await press('q-feedback-mic');
      act(() => { tick(250); jest.advanceTimersByTime(250); });
      const before = view.getByTestId('q-feedback-wave-bar-0').props.style.height;
      setLevel(0.9);
      act(() => { tick(250); jest.advanceTimersByTime(250); });
      expect(view.getByTestId('q-feedback-wave-bar-3').props.style.height).toBeGreaterThan(before);
    } finally { jest.useRealTimers(); }
  });
  it.each(['throw', 'interrupted', 'capped'])('stops polling and preserves typed text when the meter reports %s', async (failure) => {
    jest.useFakeTimers();
    try {
      const { dictation, calls, poll } = controlled();
      const view = render(<Harness dictation={dictation} onChange={jest.fn()} initial="keep me" />);
      await press('q-feedback-mic');
      if (failure === 'throw') poll.mockImplementationOnce(() => { throw new Error('recorder_reset'); });
      else poll.mockReturnValueOnce({ level: 0.5, durationMs: 80, [failure]: true } as any);
      act(() => { jest.advanceTimersByTime(80); });
      expect(screen.queryByTestId('q-feedback-wave')).toBeNull();
      expect(screen.getByTestId('q-feedback-error')).toHaveTextContent('Recording stopped. Try again.');
      expect(screen.getByTestId('q-feedback-input').props.value).toBe('keep me');
      expect(calls).toContain('discard');
      const count = poll.mock.calls.length;
      act(() => { jest.advanceTimersByTime(400); });
      expect(poll).toHaveBeenCalledTimes(count);
      view.unmount();
    } finally { jest.useRealTimers(); }
  });
  it('stops sampling on stop and unmount and starts each take with an empty waveform', async () => {
    jest.useFakeTimers();
    try {
      const { dictation, poll, release } = controlled();
      const view = render(<Harness dictation={dictation} onChange={jest.fn()} />);
      await press('q-feedback-mic');
      act(() => { jest.advanceTimersByTime(80); });
      expect(screen.getByTestId('q-feedback-wave-bar-0')).toBeTruthy();
      await press('q-feedback-mic');
      expect(screen.queryByTestId('q-feedback-wave')).toBeNull();
      const count = poll.mock.calls.length;
      act(() => { jest.advanceTimersByTime(400); });
      expect(poll).toHaveBeenCalledTimes(count);
      await act(async () => { release('words'); await flush(); });
      await press('q-feedback-mic');
      expect(screen.queryByTestId('q-feedback-wave-bar-0')).toBeNull();
      view.unmount();
      act(() => { jest.advanceTimersByTime(400); });
      expect(poll).toHaveBeenCalledTimes(count);
    } finally { jest.useRealTimers(); }
  });
  it('records and appends the transcript to typed text where it stays editable', async () => {
    const { dictation, calls, release } = controlled();
    const onChange = jest.fn();
    render(<Harness dictation={dictation} onChange={onChange} initial="On the Leads list," />);
    await press('q-feedback-mic');
    expect(screen.getByTestId('q-feedback-wave-timer')).toHaveTextContent('0:00');
    await press('q-feedback-mic');
    expect(screen.getByTestId('q-feedback-transcribing')).toBeTruthy();
    await act(async () => { release('hide Price to beat.'); await flush(); });
    expect(screen.getByTestId('q-feedback-input').props.value).toBe('On the Leads list, hide Price to beat.');
    fireEvent.changeText(screen.getByTestId('q-feedback-input'), 'edited');
    expect(screen.getByTestId('q-feedback-input').props.value).toBe('edited');
    expect(calls).toEqual(['start', 'stop', 'upload', 'transcribe', 'discard']);
  });
  it('drops a transcript that arrives after Cancel', async () => {
    const { dictation, release } = controlled();
    const view = render(<Harness dictation={dictation} onChange={jest.fn()} />);
    await press('q-feedback-mic');
    await press('q-feedback-mic');
    view.unmount();
    await act(async () => { release('late words'); await flush(); });
    expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
  });
  it('does not start recording when dismissed before permission resolves', async () => {
    const { dictation, calls } = controlled();
    const first = dictation.start();
    await dictation.cancel();
    await expect(first).rejects.toMatchObject({ code: 'voice_cancelled' });
    expect(calls).not.toContain('start');
  });
  it('a cancelled take that settles late does not discard the take started after it', async () => {
    const { dictation, calls, release } = controlled();
    await dictation.start();
    const first = dictation.stop();
    first.catch(() => undefined);
    await act(async () => { await flush(); });
    await dictation.cancel();
    await dictation.start();
    const discards = () => calls.filter((call) => call === 'discard').length;
    const before = discards();
    release('late words');
    await expect(first).rejects.toMatchObject({ code: 'voice_cancelled' });
    expect(discards()).toBe(before);
    expect(dictation.listening).toBe(true);
  });
  it('cancelling while the recorder is still starting releases it, so the next take can start', async () => {
    let active = false;
    let opened!: () => void;
    const engine = {
      mime: 'audio/mp4', requestPermission: async () => 'granted',
      // The native recorder: a take is active until it is discarded, and a start that finds itself cancelled pauses and throws.
      start: async (isCurrent: () => boolean = () => true) => {
        if (active) throw new Error('a_recording_is_already_active');
        active = true;
        await new Promise<void>((resolve) => { opened = resolve; });
        if (!isCurrent()) throw Object.assign(new Error('voice_cancelled'), { code: 'voice_cancelled' });
      },
      stop: async () => ({ uri: 'file:///take.m4a', durationMs: 1000 }),
      discard: async () => { active = false; },
      poll: () => ({ level: 0, durationMs: 0 }),
    };
    const dictation = new Dictation({
      engine: () => engine as any, context: () => ({ serverIdentity: 's', credentialId: 'c', origin: { streamId: 'home:assistant', generation: 'g', label: 'Assistant' } }),
      recorderBusy: () => false, inspect: async () => ({ bytes: 1, sha256: 'b'.repeat(64) }), upload: async () => ({ blob_sha: 'b'.repeat(64) }),
      transcribe: async () => ({ text: 'x' }), now: () => 1, uuid: () => '11111111-1111-4111-8111-111111111111',
    } as any);
    const first = dictation.start();
    first.catch(() => undefined);
    await act(async () => { await flush(); });
    await dictation.cancel();
    await act(async () => { opened(); await flush(); });
    await expect(first).rejects.toMatchObject({ code: 'voice_cancelled' });
    expect(active).toBe(false);
    const second = dictation.start();
    await act(async () => { await flush(); });
    await act(async () => { opened(); await flush(); });
    await expect(second).resolves.toBeUndefined();
    expect(dictation.listening).toBe(true);
  });
  it('discards the recording when stopping or inspecting it fails', async () => {
    for (const fail of ['stop', 'inspect'] as const) {
      const { dictation, calls } = controlled();
      await dictation.start();
      if (fail === 'inspect') (dictation as any).seams.inspect = async () => { throw new Error('inspect_failed'); };
      else (dictation as any).seams.engine = () => ({
        mime: 'audio/mp4', requestPermission: async () => 'granted', start: async () => undefined,
        stop: async () => { throw new Error('stop_failed'); },
        discard: async () => { calls.push('discard'); }, poll: () => ({ level: 0, durationMs: 0 }),
      });
      await expect(dictation.stop()).rejects.toThrow(fail === 'stop' ? 'stop_failed' : 'inspect_failed');
      expect(calls).toContain('discard');
    }
  });
  it('leaves typed text intact and shows an error when transcription fails', async () => {
    const { dictation } = controlled();
    (dictation as any).seams.transcribe = async () => { throw Object.assign(new Error('x'), { code: 'transcribe_failed' }); };
    render(<Harness dictation={dictation} onChange={jest.fn()} initial="keep me" />);
    await press('q-feedback-mic');
    await press('q-feedback-mic');
    expect(screen.getByTestId('q-feedback-error')).toHaveTextContent('Transcription failed. Try again.');
    expect(screen.getByTestId('q-feedback-input').props.value).toBe('keep me');
  });
  it('never delivers to a chat or answers the question', async () => {
    const { dictation, release } = controlled();
    render(<Harness dictation={dictation} onChange={jest.fn()} />);
    await press('q-feedback-mic');
    await press('q-feedback-mic');
    await act(async () => { release('words'); await flush(); });
    expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
    expect(harness.actions.sendMessage).not.toHaveBeenCalled();
    expect(harness.actions.beginOptimisticQuestionAnswer).not.toHaveBeenCalled();
  });
});
