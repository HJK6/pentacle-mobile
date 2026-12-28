import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { declineSecretView } from '../src/services/pentacleStream';
import InlineSecretViewCards from '../src/components/chat/InlineSecretViewCards';
import type { InlineSecretView } from '../src/services/agentQuestionNotifications';
import { revealSecretView, releaseSecretViewGuard, isSecretViewGuardVisible, type SecretViewResult } from '../src/services/secretView/reveal';
import { carriesText } from './helpers/carriesText';

let mockConnection: { scope: string; host_id: string; credential_id: string; generation: number } | null;
const mockStreamListeners = new Set<() => void>();
const appListeners = new Set<(state: AppStateStatus) => void>();

jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(), setString: jest.fn(), setUrlAsync: jest.fn(), setImageAsync: jest.fn(),
}));
jest.mock('../src/services/secretView/reveal', () => ({
  revealSecretView: jest.fn(),
  releaseSecretViewGuard: jest.fn(),
  isSecretViewGuardVisible: jest.fn(),
}));
jest.mock('../src/services/pentacleStream', () => ({
  declineSecretView: jest.fn(),
  secretViewConnection: () => mockConnection,
  isSecretViewConnectionCurrent: (connection: unknown) => mockConnection === connection,
  subscribePentacleStreamWhen: (_on: boolean, listener: () => void) => {
    mockStreamListeners.add(listener);
    return () => mockStreamListeners.delete(listener);
  },
}));

const reveal = jest.mocked(revealSecretView);
const releaseGuard = jest.mocked(releaseSecretViewGuard);
const guardVisible = jest.mocked(isSecretViewGuardVisible);
const clock = Date.UTC(2026, 11, 27, 1, 20, 0);
const initialAppState = AppState.currentState;
const pending: InlineSecretView = {
  request_id: 'example-request',
  store: 'ssm',
  name: '/example/configuration',
  asker_stream_id: 'example:agent',
  asker_generation: 'example-generation',
  asker_display_name: 'Example agent',
  created_at: clock / 1000,
  expires_at: clock / 1000 + 600,
  status: 'pending',
  resolvedAt: null,
};

function appState(next: AppStateStatus) {
  act(() => {
    AppState.currentState = next;
    appListeners.forEach(listener => listener(next));
  });
}

function deferReveal() {
  let complete!: (result: SecretViewResult) => void;
  reveal.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
  return async (result: SecretViewResult) => { await act(async () => complete(result)); };
}

function unreadableReply() {
  const read = jest.fn((): never => { throw new Error('Discarded replies must not read the value field'); });
  const reply = { kind: 'shown' as const, expiresAt: globalThis.performance.now() + 60_000, guardId: 'example-guard', get value() { return read(); } };
  return { reply, read };
}

function cards(entries = [pending], active = true) {
  return <InlineSecretViewCards cards={entries} chatTitle="Current chat" active={active} accent="#2277aa" />;
}

beforeEach(() => {
  jest.useFakeTimers({ now: clock });
  reveal.mockReset();
  releaseGuard.mockReset();
  guardVisible.mockReset();
  guardVisible.mockReturnValue(true);
  mockConnection = { scope: 'example', host_id: 'example', credential_id: 'example', generation: 1 };
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    const onChange = listener as (state: AppStateStatus) => void;
    appListeners.add(onChange);
    return { remove: () => appListeners.delete(onChange) };
  });
});

afterEach(() => {
  cleanup();
  AppState.currentState = initialAppState;
  appListeners.clear();
  mockStreamListeners.clear();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('only See starts a gesture, Face ID can go inactive, and local cancellation requires a fresh tap', async () => {
  const complete = deferReveal();
  const completeNext = deferReveal();
  const { rerender } = render(cards());
  expect(reveal).not.toHaveBeenCalled();
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'See' }));
  const [request, first] = reveal.mock.calls[0];
  expect(request).toEqual({
    request_id: pending.request_id, store: pending.store, name: pending.name,
    asker_stream_id: pending.asker_stream_id, asker_generation: pending.asker_generation, expires_at: pending.expires_at,
  });
  expect(screen.getByRole('button', { name: /Waiting for Face ID/, disabled: true })).toBeTruthy();
  appState('inactive');
  expect(first.aborted).toBe(false);
  await complete({ kind: 'refused', code: 'cancelled' });
  expect(first.aborted).toBe(true);
  appState('active');
  expect(reveal).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByRole('button', { name: 'See' }));
  expect(reveal.mock.calls[1][1]).not.toBe(first);
  await completeNext({ kind: 'refused', code: 'secret_view_failed' });
  expect(screen.queryByText(/Could not get this secret/)).toBeNull();
  rerender(cards([{ ...pending, status: 'failed', resolvedAt: new Date(clock).toISOString() }]));
  expect(screen.getByText(/Could not get this secret/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'See' })).toBeNull();
});

test.each(['background', 'blur', 'disconnect', 'reconnect', 'unmount'] as const)(
  '%s aborts the gesture and releases a late guard without reading the reply value', async loss => {
    const complete = deferReveal();
    const { rerender, unmount } = render(cards());
    fireEvent.press(screen.getByRole('button', { name: 'See' }));
    const signal = reveal.mock.calls[0][1];
    if (loss === 'background') appState('background');
    if (loss === 'blur') rerender(cards([pending], false));
    if (loss === 'disconnect') {
      act(() => { mockConnection = null; mockStreamListeners.forEach(listener => listener()); });
    }
    if (loss === 'reconnect') {
      act(() => {
        if (mockConnection) mockConnection = { ...mockConnection, generation: 2 };
        mockStreamListeners.forEach(listener => listener());
      });
    }
    if (loss === 'unmount') unmount();
    expect(signal.aborted).toBe(true);
    const { reply, read } = unreadableReply();
    await complete(reply);
    expect(read).not.toHaveBeenCalled();
    expect(releaseGuard).toHaveBeenCalledWith(reply.guardId);
    if (loss !== 'unmount') expect(screen.queryByRole('button', { name: 'Hide' })).toBeNull();
  },
);

test('a guarded reply received while inactive becomes a receipt and never reads the value', async () => {
  const complete = deferReveal();
  const { reply, read } = unreadableReply();
  render(cards());
  fireEvent.press(screen.getByRole('button', { name: 'See' }));
  appState('inactive');
  await complete(reply);
  appState('active');
  expect(read).not.toHaveBeenCalled();
  expect(releaseGuard).toHaveBeenCalledWith(reply.guardId);
  expect(screen.getByText('Shown')).toBeTruthy();
  expect(screen.getByText(/^Shown at /)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Hide' })).toBeNull();
});

test.each(['secret_view_no_key', 'secret_view_connection_refused', 'secret_view_signature_invalid',
  'secret_view_phone_required', 'secret_view_expired'] as const)(
  'refusal before a read keeps an unexpired card available for a fresh tap (%s)', async code => {
    const complete = deferReveal();
    render(cards());
    fireEvent.press(screen.getByRole('button', { name: 'See' }));
    await complete({ kind: 'refused', code });
    expect(screen.getByRole('button', { name: 'See', disabled: false })).toBeTruthy();
    expect(screen.queryByText(/Could not get this secret/)).toBeNull();
    expect(screen.queryAllByText('Could not start. Try again.').length).toBe(1);
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(releaseGuard).not.toHaveBeenCalled();
  },
);

test('a local error cannot manufacture a failed receipt', async () => {
  reveal.mockRejectedValueOnce(new Error('fixture'));
  render(cards());
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'See' })); });
  expect(screen.getByRole('button', { name: 'See', disabled: false })).toBeTruthy();
  expect(screen.queryByText(/Could not get this secret/)).toBeNull();
});

test('an interrupted native guard prevents presentation even after the app is active again', async () => {
  const complete = deferReveal();
  const { reply, read } = unreadableReply();
  render(cards());
  fireEvent.press(screen.getByRole('button', { name: 'See' }));
  guardVisible.mockReturnValue(false);
  await complete(reply);
  expect(read).not.toHaveBeenCalled();
  expect(releaseGuard).toHaveBeenCalledWith(reply.guardId);
  expect(screen.getByText('Shown')).toBeTruthy();
});

test('only one inline card can start an attempt at a time', async () => {
  const first = deferReveal();
  const second = deferReveal();
  render(cards([pending, { ...pending, request_id: 'example-second-request' }]));
  fireEvent.press(screen.getAllByRole('button', { name: 'See' })[0]);
  // Both buttons still draw See while the first is waiting on Face ID.
  const other = screen.getAllByRole('button', { name: 'See' })[1];
  expect(other).toBeDisabled();
  fireEvent.press(other);
  expect(reveal).toHaveBeenCalledTimes(1);
  await first({ kind: 'refused', code: 'secret_view_failed' });
  fireEvent.press(screen.getAllByRole('button', { name: 'See', disabled: false })[1]);
  expect(reveal.mock.calls[1][0].request_id).toBe('example-second-request');
  await second({ kind: 'aborted' });
});

test('request expiration aborts a pending gesture and a server receipt stays inert', () => {
  deferReveal();
  const { rerender } = render(cards());
  fireEvent.press(screen.getByRole('button', { name: 'See' }));
  act(() => { jest.advanceTimersByTime(600_000); });
  expect(reveal.mock.calls[0][1].aborted).toBe(true);
  expect(screen.getByText(/Expired/)).toBeTruthy();
  rerender(cards([{ ...pending, status: 'shown', resolvedAt: new Date(clock).toISOString() }]));
  expect(screen.getByText('Shown')).toBeTruthy();
  expect(screen.getByText(/^Shown at /)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'See' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Hide' })).toBeNull();
});

test('close sends only the fixed decline without a reveal or a draft', async () => {
  jest.mocked(declineSecretView).mockResolvedValueOnce(true);
  render(cards());
  expect(screen.queryAllByRole('button', { name: 'Close' }).length).toBe(0);
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: "Don't show", disabled: false })); });
  expect(declineSecretView).toHaveBeenCalledWith(pending.request_id);
  expect(reveal).not.toHaveBeenCalled();
  expect(screen.getByText('Not shown')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'See' })).toBeNull();
});

test('longest name stays whole and inert', () => {
  const name = ('/' + 'z'.repeat(128)).repeat(10);
  render(cards([{ ...pending, name }]));
  const text = screen.getByText(name);
  expect(text.props.numberOfLines).toBeUndefined();
  expect(text.props.selectable).toBe(false);
  expect(text.props.onPress).toBeUndefined();
});


test.each(['Hide', 'deadline', 'inactive', 'background', 'blur', 'disconnect', 'unmount', 'guard'] as const)(
  'a receipt before the direct reply does not lose the value, and %s releases the cover', async (exit) => {
    const complete = deferReveal();
    const { rerender, unmount } = render(cards());
    expect(screen.queryByText(pending.asker_display_name)).toBeNull();
    expect(screen.getByText('Current chat')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'See' }));
    const receipt = { ...pending, status: 'shown' as const, resolvedAt: new Date(clock).toISOString() };
    rerender(cards([receipt]));
    const fakeStore = new Map([[pending.name, '[example](https://example.invalid/' + Math.random().toString(36).slice(2) + ')']]);
    const inert = fakeStore.get(pending.name)!;
    await complete({ kind: 'shown', value: inert, guardId: 'guard', expiresAt: globalThis.performance.now() + 60_000 });
    const shown = () => screen.queryByText(inert, { includeHiddenElements: true });
    expect(Boolean(shown())).toBe(true);
    expect(shown()?.props.selectable).toBe(false);
    expect(shown()?.props.accessible).toBe(false);
    expect(shown()?.props.onPress).toBeUndefined();
    expect(shown()?.props.dataDetectorType).toBe('none');
    expect(screen.queryByText(inert) === null).toBe(true);
    expect(releaseGuard).not.toHaveBeenCalled();
    if (exit === 'Hide') {
      const hide = screen.queryAllByRole('button', { name: 'Hide' });
      expect(hide.length === 1).toBe(true);
      fireEvent.press(hide[0]);
    }
    if (exit === 'deadline') {
      act(() => { jest.advanceTimersByTime(59_999); });
      expect(Boolean(shown())).toBe(true);
      act(() => { jest.advanceTimersByTime(1); });
    }
    if (exit === 'inactive' || exit === 'background') appState(exit);
    if (exit === 'blur') rerender(cards([receipt], false));
    if (exit === 'disconnect') {
      act(() => { mockConnection = null; mockStreamListeners.forEach(listener => listener()); });
    }
    if (exit === 'guard') {
      guardVisible.mockReturnValue(false);
      act(() => { jest.advanceTimersByTime(250); });
    }
    if (exit === 'unmount') unmount();
    expect(releaseGuard).toHaveBeenCalledTimes(1);
    expect(releaseGuard).toHaveBeenCalledWith('guard');
    if (exit !== 'unmount') {
      appState('active');
      expect(Boolean(shown())).toBe(false);
      expect(screen.getByText('Shown')).toBeTruthy();
      expect(screen.getByText(/^Shown on this phone at /)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'See' })).toBeNull();
    }
  },
);

test('a wall clock turned back while showing still hides the value at 60 seconds elapsed', async () => {
  const complete = deferReveal();
  const { rerender } = render(cards());
  fireEvent.press(screen.getByRole('button', { name: 'See' }));
  const inert = 'stand-in-' + Math.random().toString(36).slice(2);
  // The reply's own bound is left open, so the card's 60 seconds are the limit on any clock.
  await complete({ kind: 'shown', value: inert, guardId: 'guard', expiresAt: Number.MAX_SAFE_INTEGER });
  const shown = () => screen.queryByText(inert, { includeHiddenElements: true }) !== null;
  expect(shown()).toBe(true);
  act(() => { jest.advanceTimersByTime(1_000); });
  // A time correction steps the wall clock back. Fake timers and performance.now() keep counting elapsed time.
  jest.setSystemTime(Date.now() - 30_000);
  // The durable receipt arrives after the step and makes the visible card arm its timer again.
  rerender(cards([{ ...pending, status: 'shown', resolvedAt: new Date(clock).toISOString() }]));
  expect(shown()).toBe(true);
  act(() => { jest.advanceTimersByTime(58_999); });
  expect(shown()).toBe(true);
  act(() => { jest.advanceTimersByTime(1); });
  expect(shown()).toBe(false);
  expect(releaseGuard).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'See' }) === null).toBe(true);
});

test('an earlier display bound on the reply hides the value at that elapsed time', async () => {
  const complete = deferReveal();
  render(cards());
  fireEvent.press(screen.getByRole('button', { name: 'See' }));
  const inert = 'stand-in-' + Math.random().toString(36).slice(2);
  await complete({ kind: 'shown', value: inert, guardId: 'guard', expiresAt: globalThis.performance.now() + 30_000 });
  const shown = () => screen.queryByText(inert, { includeHiddenElements: true }) !== null;
  // The wall clock jumps ahead. Only elapsed time counts.
  jest.setSystemTime(Date.now() + 3_600_000);
  act(() => { jest.advanceTimersByTime(29_999); });
  expect(shown()).toBe(true);
  act(() => { jest.advanceTimersByTime(1); });
  expect(shown()).toBe(false);
  expect(releaseGuard).toHaveBeenCalledTimes(1);
});

test.each(['cancelled', 'busy', 'reconnect', 'secret_view_closed', 'secret_view_failed', 'secret_view_no_key',
  'secret_view_connection_refused', 'thrown'] as const)(
  'a refused or failed try shows one plain retry line that the next tap clears (%s)', async outcome => {
    const line = () => screen.queryAllByText('Could not start. Try again.').length;
    render(cards());
    expect(line()).toBe(0);
    if (outcome === 'thrown') {
      reveal.mockRejectedValueOnce(new Error('fixture'));
      await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'See' })); });
    } else {
      const complete = deferReveal();
      fireEvent.press(screen.getByRole('button', { name: 'See' }));
      expect(line()).toBe(0);
      await complete({ kind: 'refused', code: outcome });
    }
    expect(line()).toBe(1);
    // No reason and no failed receipt. Only the durable record can say Failed.
    expect(screen.queryByText(new RegExp(outcome)) === null).toBe(true);
    expect(screen.queryByText(/Could not get this secret/) === null).toBe(true);
    const next = deferReveal();
    fireEvent.press(screen.getByRole('button', { name: 'See', disabled: false }));
    expect(line()).toBe(0);
    await next({ kind: 'aborted' });
    expect(line()).toBe(0);
    expect(screen.queryAllByRole('button', { name: 'See', disabled: false }).length).toBe(1);
  },
);

test('a durable failure replaces the retry line', async () => {
  const complete = deferReveal();
  const { rerender } = render(cards());
  fireEvent.press(screen.getByRole('button', { name: 'See' }));
  await complete({ kind: 'refused', code: 'secret_view_failed' });
  expect(screen.queryAllByText('Could not start. Try again.').length).toBe(1);
  rerender(cards([{ ...pending, status: 'failed', resolvedAt: new Date(clock).toISOString() }]));
  expect(screen.queryAllByText('Could not start. Try again.').length).toBe(0);
  expect(screen.queryAllByText(/Could not get this secret/).length).toBe(1);
});

test('the header control says what it does and exposes its disabled state', () => {
  const declined = jest.mocked(declineSecretView).mock.calls.length;
  mockConnection = null;
  render(cards());
  const control = screen.getByRole('button', { name: "Don't show", disabled: true });
  expect(control.props.accessibilityLabel).toBe("Don't show");
  fireEvent.press(control);
  expect(jest.mocked(declineSecretView).mock.calls.length).toBe(declined);
});

test.each(['shown', 'failed', 'declined', 'expired'] as const)(
  'a stale open record after a durable %s receipt never revives See', status => {
    const controls = (name: string) => screen.queryAllByRole('button', { name }).length;
    const started = reveal.mock.calls.length;
    const { rerender } = render(cards());
    expect(controls('See')).toBe(1);
    rerender(cards([{ ...pending, status, resolvedAt: new Date(clock).toISOString() }]));
    expect(controls('See')).toBe(0);
    rerender(cards([pending]));
    expect(controls('See')).toBe(0);
    expect(controls("Don't show")).toBe(0);
    act(() => { jest.advanceTimersByTime(1_000); });
    expect(controls('See')).toBe(0);
    expect(reveal.mock.calls.length).toBe(started);
  },
);

test('a shown and hidden value reaches no clipboard, console or stream call', async () => {
  const consoles = [jest.spyOn(console, 'log'), jest.spyOn(console, 'info'), jest.spyOn(console, 'warn'),
    jest.spyOn(console, 'error'), jest.spyOn(console, 'debug')];
  consoles.forEach(spy => spy.mockImplementation(() => {}));
  const copies = () => Object.values(Clipboard).reduce((count, fn) => count + (jest.isMockFunction(fn) ? fn.mock.calls.length : 0), 0);
  const copied = copies();
  const complete = deferReveal();
  render(cards());
  fireEvent.press(screen.getByRole('button', { name: 'See' }));
  const inert = 'stand-in-' + Math.random().toString(36).slice(2);
  await complete({ kind: 'shown', value: inert, guardId: 'guard', expiresAt: globalThis.performance.now() + 60_000 });
  expect(screen.queryByText(inert, { includeHiddenElements: true }) !== null).toBe(true);
  act(() => { jest.advanceTimersByTime(60_000); });
  expect(screen.queryByText(inert, { includeHiddenElements: true }) === null).toBe(true);
  expect(consoles.some(spy => carriesText(spy.mock.calls, inert))).toBe(false);
  expect(copies()).toBe(copied);
  expect(carriesText([jest.mocked(declineSecretView).mock.calls, reveal.mock.calls, releaseGuard.mock.calls,
    guardVisible.mock.calls], inert)).toBe(false);
});
