import React from 'react';
import { answerIds } from './fixtures';
import AsyncStorage from '@react-native-async-storage/async-storage';
import QuestionDeckCard from '../../src/components/questions/QuestionDeckCard';
import { questionCardStore } from '../../src/components/questions/questionCardStore';
import { act, deckOf, fireEvent, fixtureCard, flush, harness, inOrder, joined, notify, press, render, resetHarness, screen } from './typedHarness';
import { clone } from './typedFixture';
import secrets from '../fixtures/secret_card_v1.json';
import { applyNotificationFrame } from 'pentacle-chat-core';

// The secret entry card on the phone (spec_pentacle__secure_input_question_card_2026_12 items 13 to 18;
// stills qtypes-secret and qtypes-secret-shown). Every value here is invented.

jest.mock('expo-constants', () => require('../helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => ({ useRouter: () => require('./typedHarness').harness.router }));
let mockFocused = true;
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../src/services/chatOpenNavigation', () => ({ performChatOpenNavigation: jest.fn() }));
jest.mock('../../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(async () => 'clipboard-text') }));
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

const VALUE = 'example-value-1';
const OTHER = 'example-value-2';
const secretSource = (id = 'secret') => clone((secrets.cards as any[]).find((card) => card.id === id));
let resolvePut: (reply: unknown) => void = () => undefined;
let rejectPut: (error: unknown) => void = () => undefined;

beforeEach(() => {
  resetHarness();
  mockFocused = true;
  harness.actions.secretPut = jest.fn(() => new Promise((resolve, reject) => { resolvePut = resolve; rejectPut = reject; }));
});
afterEach(() => { delete (globalThis as any).__PENTACLE_EXPO_CONFIG__; jest.restoreAllMocks(); });

const open = (...ids: string[]) => {
  deckOf(ids.map((id) => (id.startsWith('secret') ? secretSource(id) : fixtureCard(id))));
  return render(<QuestionDeckCard embedded />);
};
const field = (id = 'token') => screen.getByTestId(`questions-secret-${id}`);
const type = (value: string, id = 'token') => act(() => { fireEvent.changeText(field(id), value); });
const disabled = (id: string) => screen.getByTestId(id).props.accessibilityState?.disabled === true;
// Everything the rendered tree holds: text, values and props.
const tree = () => JSON.stringify(screen.toJSON());

describe('secret card face', () => {
  it('shows its parts in the order of qtypes-secret', () => {
    open('secret');
    inOrder(['INPUT · SECRET', 'Cloudflare: please enter the DNS API token', 'The agent needs the Cloudflare API token',
      'Paste the token', 'Saved as', 'cloudflare/api-token', 'Used by', 'DNS updates for example.org', 'I don’t have it', 'Skip', 'Save']);
  });
  it('marks the kind line with the lock', () => {
    open('secret');
    expect(screen.getByTestId('questions-kind-lock')).toBeTruthy();
    expect(joined()).toContain('Keep credentials out of chat.');
    expect(screen.queryByTestId('questions-own')).toBeNull();
  });
  it('draws the placeholder plainly and only typed dots large', () => {
    open('secret');
    const size = () => [field().props.style].flat(3).filter(Boolean).reduce((all: any, one: any) => ({ ...all, ...one }), {}).fontSize;
    expect(size()).toBe(15);
    type(VALUE);
    expect(size()).toBe(20);
  });
  it('has no free text field, no Paste button, no mic and no Later', () => {
    open('secret');
    for (const id of ['questions-own', 'questions-input', 'questions-code', 'questions-paste', 'questions-header-accessory', 'questions-later-hour'])
      expect(screen.queryByTestId(id)).toBeNull();
    expect(joined()).not.toMatch(/PASTE|Something else|In 1 hour/);
  });
  it('hides a secret field with secure text entry and keeps it out of keyboard learning and autofill', () => {
    open('secret');
    expect(field().props).toMatchObject({ secureTextEntry: true, autoCorrect: false, autoCapitalize: 'none', spellCheck: false,
      autoComplete: 'off', textContentType: 'none', importantForAutofill: 'no', multiline: false });
  });
  it('shows and hides the value with the eye, keeping it, and a shown value wraps', () => {
    open('secret');
    type(VALUE);
    fireEvent.press(screen.getByTestId('questions-secret-eye-token'));
    expect(field().props).toMatchObject({ secureTextEntry: false, multiline: true, value: VALUE });
    expect(screen.getByTestId('questions-secret-eye-token').props.accessibilityState).toMatchObject({ checked: true });
    fireEvent.press(screen.getByTestId('questions-secret-eye-token'));
    expect(field().props).toMatchObject({ secureTextEntry: true, multiline: false, value: VALUE });
  });
  // iOS empties a hidden field on the first edit after it gets the focus again, and reports what it then
  // holds. The value is always what the field holds (QA c2 A2-5, lead ruling): that first key replaces it,
  // as in any iOS password field, and what is saved is what the field shows as dots.
  const refocus = () => act(() => { fireEvent(field(), 'blur'); fireEvent(field(), 'focus'); });
  const key = (name: string) => act(() => { fireEvent(field(), 'keyPress', { nativeEvent: { key: name } }); });
  const at = (start: number) => act(() => { fireEvent(field(), 'selectionChange', { nativeEvent: { selection: { start, end: start } } }); });
  it('holds what the field holds when a hidden field is typed into again after the focus comes back', () => {
    open('secret');
    type(VALUE);
    // A key: the field reports itself emptied, then the key.
    refocus(); key('X'); type(''); type('X');
    expect(field().props.value).toBe('X');
    // Delete: the field reports itself emptied.
    type(VALUE);
    refocus(); key('Backspace'); type('');
    expect(field().props.value).toBe('');
    // A keyboard that does not empty the field sends the whole value: taken as it is.
    type(VALUE);
    refocus(); key('Z'); type(`${VALUE}Z`);
    expect(field().props.value).toBe(`${VALUE}Z`);
  });
  it.each([
    ['the same character again', 'a', () => { key('a'); type(''); type('a'); }, 'a'],
    ['a key at the cursor after an emptying', 'abc', () => { at(1); key('x'); type(''); type('x'); }, 'x'],
    ['a key at the cursor with no emptying', 'abc', () => { at(1); key('x'); type('axbc'); }, 'axbc'],
    ['Backspace after an astral character', 'a\u{1F600}', () => { key('Backspace'); type(''); }, ''],
  ])('after the focus comes back, %s leaves exactly what the field reports', (_name, before, edit, after) => {
    open('secret');
    type(before);
    refocus();
    edit();
    expect(field().props.value).toBe(after);
    if (after) expect(field().props.value).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
  it('starts empty after a failed decline and takes the next key as it is', async () => {
    harness.actions.answerPrompt.mockRejectedValueOnce(new Error('test'));
    harness.actions.beginOptimisticQuestionAnswer.mockImplementation(() => null);
    open('secret');
    type(VALUE);
    refocus(); key('x'); type(''); type('x');
    await press('questions-secret-decline');
    expect(field().props.value).toBe('');
    type('b');
    expect(field().props.value).toBe('b');
  });
  it('ends the editing when a shown value is hidden, keeping the value, and keeps the focus when it is shown', () => {
    const native = require('react-native').TextInput.prototype;
    open('secret');
    type(VALUE);
    act(() => { fireEvent(field(), 'focus'); });
    native.focus.mockClear();
    native.blur.mockClear();
    act(() => { fireEvent(screen.getByTestId('questions-secret-eye-token'), 'pressIn'); fireEvent.press(screen.getByTestId('questions-secret-eye-token')); });
    expect(field().props.secureTextEntry).toBe(false);
    expect(native.focus).toHaveBeenCalled();
    expect(native.blur).not.toHaveBeenCalled();
    act(() => { fireEvent(screen.getByTestId('questions-secret-eye-token'), 'pressIn'); fireEvent.press(screen.getByTestId('questions-secret-eye-token')); });
    expect(field().props.secureTextEntry).toBe(true);
    expect(native.blur).toHaveBeenCalled();
    expect(field().props.value).toBe(VALUE);
  });
  it('draws two fields with their labels, the plain one as an ordinary one-line field', () => {
    open('secret-login');
    inOrder(['User name', 'Password', 'Saved as', 'portal/bids']);
    expect(field('user').props).toMatchObject({ secureTextEntry: false, multiline: false, autoCorrect: false });
    expect(screen.queryByTestId('questions-secret-eye-user')).toBeNull();
    expect(field('password').props.secureTextEntry).toBe(true);
    expect(screen.getByTestId('questions-secret-eye-password')).toBeTruthy();
  });
  it('enables Save only once every field has a value', () => {
    open('secret-login');
    expect(disabled('questions-secret-save')).toBe(true);
    type('example-user', 'user');
    expect(disabled('questions-secret-save')).toBe(true);
    type('   ', 'password');
    expect(disabled('questions-secret-save')).toBe(true);
    type(VALUE, 'password');
    expect(disabled('questions-secret-save')).toBe(false);
  });
});

describe('saving', () => {
  it('sends secret.put with the values, never an answer', async () => {
    open('secret');
    type(VALUE);
    await press('questions-secret-save');
    expect(harness.actions.secretPut).toHaveBeenCalledTimes(1);
    const [args] = harness.actions.secretPut.mock.calls[0] as any[];
    expect(args).toEqual({ question_id: 'q-secret', values: { token: VALUE } });
    expect(Object.getPrototypeOf(args.values)).toBeNull();
    expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
    expect(harness.actions.beginOptimisticQuestionAnswer).not.toHaveBeenCalled();
  });
  it('makes Skip, the decline, Save, the fields and the page arrows inactive while saving', async () => {
    open('secret', 'check');
    type(VALUE);
    await press('questions-secret-save');
    for (const id of ['questions-skip', 'questions-secret-decline', 'questions-secret-save', 'questions-secret-eye-token', 'questions-next'])
      expect(disabled(id)).toBe(true);
    expect(field().props.editable).toBe(false);
    expect(joined()).toContain('Saving');
    await press('questions-skip');
    await press('questions-secret-decline');
    await press('questions-secret-save');
    expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
    expect(harness.actions.secretPut).toHaveBeenCalledTimes(1);
  });
  it('shows "Saved" and "Saved as <name>" and no value (moving on: QA c2 A2-3 below)', async () => {
    open('secret', 'check');
    type(VALUE);
    await press('questions-secret-save');
    await act(async () => { resolvePut({ ok: true }); await flush(); });
    expect(joined()).toContain('Saved');
    expect(joined()).toContain('Saved as cloudflare/api-token');
    expect(tree()).not.toContain(VALUE);
    expect(screen.queryByTestId('questions-secret-token')).toBeNull();
  });
  it.each([
    ['secret_question_closed', 'This card is no longer open.'],
    ['secret_disabled', 'Secret cards are not turned on yet.'],
    ['secret_write_failed', 'The secret store did not take it. Nothing was saved; try again.'],
    ['secret_unknown_rule', 'No reply came back, so it may or may not be saved. If the card stays open, try again.'],
  ])('a refusal (%s) keeps the card and the values, with fixed words', async (code, words) => {
    open('secret');
    type(VALUE);
    await press('questions-secret-save');
    await act(async () => { resolvePut({ ok: false, error_code: code, error: code, message: 'words from the daemon' }); await flush(); });
    expect(screen.getByTestId('questions-secret-error').props.children).toBe(words);
    expect(joined()).not.toContain('words from the daemon');
    expect(field().props.value).toBe(VALUE);
    expect(disabled('questions-secret-save')).toBe(false);
    expect(disabled('questions-skip')).toBe(false);
  });
  it('no reply or a lost connection keeps the values and never shows the error’s own text', async () => {
    open('secret');
    type(VALUE);
    await press('questions-secret-save');
    await act(async () => { rejectPut(new Error('Pentacle stream is not connected')); await flush(); });
    expect(screen.getByTestId('questions-secret-error').props.children)
      .toBe('No reply came back, so it may or may not be saved. If the card stays open, try again.');
    expect(joined()).not.toContain('not connected');
    expect(field().props.value).toBe(VALUE);
  });
});

// The daemon answers the card (its resolution broadcast) before it replies to secret.put, and the two can
// arrive in either order: the receipt shows either way, for a moment, then the deck moves on.
describe('the "Saved" receipt, whichever comes first: the daemon\u2019s answer or its reply (QA c2 A2-3)', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });
  const resolvedByDaemon = () => act(() => {
    const n = harness.state.notifications.find((one: any) => one.question.question_id === 'q-secret');
    const answer = { selections: [], text: 'Saved as cloudflare/api-token' };
    harness.state = applyNotificationFrame(harness.state, { ...n, state: 'resolved', resolution: answer, question: { ...n.question, state: 'answered', answer } });
    notify();
  });
  const replied = () => act(async () => { resolvePut({ ok: true }); await flush(); });
  const receipt = () => !!screen.queryByTestId('questions-secret-receipt') && joined().includes('Saved as cloudflare/api-token');
  const moment = () => act(() => { jest.advanceTimersByTime(2000); });
  it.each([['the answer first', true], ['the reply first', false]])('%s: shows the receipt, then the next card', async (_name, answerFirst) => {
    open('secret', 'check');
    type(VALUE);
    await press('questions-secret-save');
    if (answerFirst) {
      resolvedByDaemon();
      expect(screen.queryByTestId('questions-empty')).toBeNull();
      expect(field()).toBeTruthy();
      await replied();
    } else {
      await replied();
      resolvedByDaemon();
    }
    expect(receipt()).toBe(true);
    expect(tree()).not.toContain(VALUE);
    moment();
    expect(receipt()).toBe(false);
    expect(joined()).toContain('Did the daemon-health test push reach your phone?');
  });
  it.each([['the answer first', true], ['the reply first', false]])('%s, on the last card: shows the receipt, then closes', async (_name, answerFirst) => {
    open('secret');
    type(VALUE);
    await press('questions-secret-save');
    if (answerFirst) { resolvedByDaemon(); await replied(); } else { await replied(); resolvedByDaemon(); }
    expect(receipt()).toBe(true);
    expect(questionCardStore.getSnapshot().shown).toBe(true);
    moment();
    expect(questionCardStore.getSnapshot().shown).toBe(false);
  });
  // QA c3 C3-2: the daemon's answer ends the card, so the held page keeps no value or shown state while it waits.
  it.each([['hidden', false], ['shown', true]])('the answer first forgets the %s value at once; the receipt still follows the reply', async (_name, reveal) => {
    open('secret', 'check');
    type(VALUE);
    if (reveal) await press('questions-secret-eye-token');
    await press('questions-secret-save');
    resolvedByDaemon();
    expect(field().props.value).toBe('');
    expect(field().props.secureTextEntry).toBe(true);
    expect(tree()).not.toContain(VALUE);
    act(() => { jest.advanceTimersByTime(60000); });
    expect(tree()).not.toContain(VALUE);
    await replied();
    expect(receipt()).toBe(true);
    moment();
    expect(joined()).toContain('Did the daemon-health test push reach your phone?');
  });
  it('keeps the receipt until the daemon\u2019s answer comes, however long', async () => {
    open('secret', 'check');
    type(VALUE);
    await press('questions-secret-save');
    await replied();
    moment();
    expect(receipt()).toBe(true);
    resolvedByDaemon();
    expect(joined()).toContain('Did the daemon-health test push reach your phone?');
  });
  it('drops the held card on a refusal that comes after the daemon\u2019s answer', async () => {
    open('secret', 'check');
    type(VALUE);
    await press('questions-secret-save');
    resolvedByDaemon();
    await act(async () => { resolvePut({ ok: false, error_code: 'secret_question_closed' }); await flush(); });
    expect(screen.queryByTestId('questions-secret-token')).toBeNull();
    expect(joined()).toContain('Did the daemon-health test push reach your phone?');
  });
});

// QA cycle 2, A2-2: what is typed (and shown) goes when the screen is left or the app goes to the background,
// and the app switcher never sees the card.
describe('leaving the screen or the app forgets the values (QA c2 A2-2)', () => {
  const { AppState } = require('react-native');
  const overlay = () => { deckOf([secretSource()]); return render(<QuestionDeckCard />); };
  const away = (view: ReturnType<typeof render>) => { mockFocused = false; view.rerender(<QuestionDeckCard />); mockFocused = true; view.rerender(<QuestionDeckCard />); };
  const app = (state: string) => act(async () => {
    for (const [type, handle] of AppState.addEventListener.mock.calls) if (type === 'change') handle(state);
    await flush();
  });
  beforeEach(() => { AppState.currentState = 'active'; AppState.addEventListener.mockClear(); });
  it('forgets the values and the shown state when the overlay is left for a chat and come back to', async () => {
    const view = overlay();
    type(VALUE);
    await press('questions-secret-eye-token');
    await press('questions-see-chat');
    away(view);
    expect(field().props.value).toBe('');
    expect(field().props.secureTextEntry).toBe(true);
    expect(tree()).not.toContain(VALUE);
  });
  it('drops a refusal that comes after the overlay was left', async () => {
    const view = overlay();
    type(VALUE);
    await press('questions-secret-save');
    mockFocused = false;
    view.rerender(<QuestionDeckCard />);
    await act(async () => { resolvePut({ ok: false, error_code: 'secret_disabled' }); await flush(); });
    mockFocused = true;
    view.rerender(<QuestionDeckCard />);
    expect(field().props.value).toBe('');
    expect(screen.queryByTestId('questions-secret-error')).toBeNull();
  });
  it('covers the card while the app is not in front, and forgets the values once it is in the background', async () => {
    open('secret');
    type(VALUE);
    await press('questions-secret-eye-token');
    expect(screen.queryByTestId('questions-secret-mask')).toBeNull();
    await app('inactive');
    expect(screen.getByTestId('questions-secret-mask')).toBeTruthy();
    await app('active');
    expect(screen.queryByTestId('questions-secret-mask')).toBeNull();
    expect(field().props.value).toBe(VALUE);
    await app('inactive');
    await app('background');
    expect(tree()).not.toContain(VALUE);
    await app('active');
    expect(screen.queryByTestId('questions-secret-mask')).toBeNull();
    expect(field().props.value).toBe('');
    expect(field().props.secureTextEntry).toBe(true);
  });
  it('drops a reply that comes after the app went to the background', async () => {
    open('secret');
    type(VALUE);
    await press('questions-secret-save');
    await app('background');
    await act(async () => { resolvePut({ ok: false, error_code: 'secret_disabled' }); await flush(); });
    await app('active');
    expect(screen.queryByTestId('questions-secret-error')).toBeNull();
    expect(field().props.value).toBe('');
  });
  // QA c3 C3-1: the deck can go without a render that forgets (the transcript host recycled): the reply that
  // comes after must find no value to read.
  it('leaves no value for a late refusal to read when the deck is unmounted mid-save', async () => {
    const original = React.useRef;
    const reads: string[] = [];
    let after = false;
    jest.spyOn(React, 'useRef').mockImplementation((initial: any) => {
      const ref = original(initial);
      if (initial?.values instanceof Map && initial?.shown instanceof Set && !Object.getOwnPropertyDescriptor(ref, 'current')?.get) {
        let held = ref.current;
        Object.defineProperty(ref, 'current', { configurable: true, get() { if (after && held.values.get('token') === VALUE) reads.push('late reply read the value'); return held; }, set(next) { held = next; } });
      }
      return ref;
    });
    const view = overlay();
    type(VALUE);
    await press('questions-secret-save');
    view.unmount();
    after = true;
    await act(async () => { resolvePut({ ok: false, error_code: 'secret_write_failed' }); await flush(); });
    expect(reads).toEqual([]);
    expect(require('../../src/components/questions/typed/secretEntry').secretSaves.has('q-secret')).toBe(false);
  });
  it('keeps the value-free save marker after an unmount until the reply comes', async () => {
    const { secretSaves } = require('../../src/components/questions/typed/secretEntry');
    const view = overlay();
    type(VALUE);
    await press('questions-secret-save');
    view.unmount();
    expect(secretSaves.has('q-secret')).toBe(true);
    await act(async () => { resolvePut({ ok: true }); await flush(); });
    expect(secretSaves.has('q-secret')).toBe(false);
  });
  it('keeps no value in the card once the save is sent', async () => {
    open('secret');
    type(VALUE);
    await press('questions-secret-save');
    await press('questions-close');
    expect(tree()).not.toContain(VALUE);
    act(() => { questionCardStore.show(); });
    expect(tree()).not.toContain(VALUE);
  });
});

describe('a save in flight holds its card until it settles (QA c2 A2-4)', () => {
  it('keeps Skip and the decline inactive after the page dots go away and back', async () => {
    open('secret', 'check');
    type(VALUE);
    await press('questions-secret-save');
    await press('questions-dot-1');
    await press('questions-dot-0');
    expect(disabled('questions-skip')).toBe(true);
    expect(disabled('questions-secret-decline')).toBe(true);
    await press('questions-skip');
    await press('questions-secret-decline');
    expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
    expect(harness.actions.beginOptimisticQuestionAnswer).not.toHaveBeenCalled();
  });
  it('starts no second save and answers nothing after closing and opening again, until the first settles', async () => {
    open('secret');
    type(VALUE);
    await press('questions-secret-save');
    await press('questions-close');
    act(() => { questionCardStore.show(); });
    expect(field().props.value).toBe('');
    // QA c3 C3-3: the field and the eye rest too until the first save settles.
    expect(field().props.editable).toBe(false);
    for (const id of ['questions-skip', 'questions-secret-decline', 'questions-secret-save', 'questions-secret-eye-token']) expect(disabled(id)).toBe(true);
    await press('questions-secret-save');
    await press('questions-skip');
    await press('questions-secret-decline');
    await press('questions-secret-eye-token');
    expect(field().props.secureTextEntry).toBe(true);
    expect(harness.actions.secretPut).toHaveBeenCalledTimes(1);
    expect(harness.actions.answerPrompt).not.toHaveBeenCalled();
    await act(async () => { resolvePut({ ok: false, error_code: 'secret_disabled' }); await flush(); });
    expect(screen.queryByTestId('questions-secret-error')).toBeNull();
    expect(field().props.editable).toBe(true);
    expect(disabled('questions-secret-eye-token')).toBe(false);
    type(OTHER);
    expect(field().props.value).toBe(OTHER);
    expect(disabled('questions-secret-save')).toBe(false);
    await press('questions-secret-save');
    expect(harness.actions.secretPut).toHaveBeenCalledTimes(2);
  });
});

describe('a secret card this build cannot read (QA c2 A2-1)', () => {
  it('is drawn on the deck as its body and the decline: no note, no Something else, no mic, nothing typed is sent', async () => {
    const q = secretSource();
    q.card.secret.fields[0].id = 'Bad id';
    deckOf([require('./typedFixture').notificationFor(q, { snoozed_until: null })]);
    render(<QuestionDeckCard embedded />);
    expect(screen.queryByTestId('questions-secret-token')).toBeNull();
    await press('questions-option-1');
    expect(screen.UNSAFE_queryAllByType(require('react-native').TextInput)).toHaveLength(0);
    expect(screen.queryByTestId('questions-header-accessory')).toBeNull();
    await press('question-later');
    expect(screen.queryByText('Something else')).toBeNull();
    fireEvent(screen.UNSAFE_getByType(require('react-native').Modal), 'requestClose');
    await press('questions-submit');
    expect(harness.actions.answerPrompt.mock.calls.map(([args]) => args)).toEqual([{ ...answerIds('secret'), selections: ['none'] }]);
    expect(JSON.stringify(questionCardStore.field('drafts', {}))).not.toContain('example-value');
  });
});

describe('declining and skipping', () => {
  it('"I don’t have it" answers with the decline at once and sends no value', async () => {
    open('secret');
    type(VALUE);
    await press('questions-secret-decline');
    expect(harness.actions.answerPrompt.mock.calls.map(([args]) => args)).toEqual([{ ...answerIds('secret'), selections: ['none'] }]);
    expect(JSON.stringify(harness.actions.answerPrompt.mock.calls)).not.toContain(VALUE);
    expect(harness.actions.secretPut).not.toHaveBeenCalled();
  });
  it('Skip sends the shared skip text and no value', async () => {
    open('secret');
    type(VALUE);
    await press('questions-skip');
    const calls = harness.actions.answerPrompt.mock.calls.map(([args]) => args);
    expect(calls).toHaveLength(1);
    expect(calls[0].questionId).toBe('q-secret');
    expect(JSON.stringify(calls)).not.toContain(VALUE);
  });
});

describe('nothing is kept', () => {
  it('never writes a value to the shared draft or app storage', async () => {
    const setItem = jest.spyOn(AsyncStorage, 'setItem');
    open('secret-login');
    type('example-user', 'user');
    type(VALUE, 'password');
    fireEvent.press(screen.getByTestId('questions-secret-eye-password'));
    expect(JSON.stringify(questionCardStore.field('drafts', {}))).not.toMatch(/example-user|example-value/);
    expect(JSON.stringify(harness.state)).not.toMatch(/example-user|example-value/);
    await act(async () => { await flush(); });
    expect(JSON.stringify(setItem.mock.calls)).not.toMatch(/example-user|example-value/);
  });
  it('clears the values when the card is left and come back to', () => {
    open('secret', 'check');
    type(VALUE);
    fireEvent.press(screen.getByTestId('questions-secret-eye-token'));
    fireEvent.press(screen.getByTestId('questions-next'));
    fireEvent.press(screen.getByTestId('questions-back'));
    expect(field().props.value).toBe('');
    expect(field().props.secureTextEntry).toBe(true);
    expect(tree()).not.toContain(VALUE);
  });
  it('clears the values when the card is closed and opened again', () => {
    open('secret');
    type(VALUE);
    fireEvent.press(screen.getByTestId('questions-close'));
    act(() => { questionCardStore.show(); });
    expect(field().props.value).toBe('');
  });
  it('clears the values on a refusal followed by leaving, and ignores a reply that comes after leaving', async () => {
    open('secret', 'check');
    type(VALUE);
    await press('questions-secret-save');
    await act(async () => { rejectPut(new Error('x')); await flush(); });
    fireEvent.press(screen.getByTestId('questions-next'));
    fireEvent.press(screen.getByTestId('questions-back'));
    expect(field().props.value).toBe('');
    expect(screen.queryByTestId('questions-secret-error')).toBeNull();
  });
});
