import React from 'react';
import * as ReactNative from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { authenticate, connect, flush, image, MockWebSocket, mockDisk, originId } from './helpers/outboxTransport';

jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));

// Only native/filesystem and the daemon peer are synthetic. The row, outbox,
// cancel RPC and local removal all run their production code.
beforeEach(() => {
  jest.doMock('react', () => React);
  jest.doMock('react-native', () => ReactNative);
});
afterEach(() => jest.restoreAllMocks());

async function photoRow(serverOwned = true) {
  const j = await connect(undefined, serverOwned);
  const id = j.stream.sendTurn(originId, 'Synthetic retained photo')!;
  // Without the server mandate the send waits for a daemon result, so the entry stays uncommitted.
  const sending = j.stream.sendPhotoOutbox(id, [image]);
  if (serverOwned) await sending; else { sending.catch(() => undefined); await flush(); }
  const store = require('../src/services/outboxStore').outboxStore;
  const entry = store.snapshot().entries[0];
  const { TranscriptRow, hostChrome } = require('../app/pentacle/session/[streamId]');
  const itemNow = () => require('pentacle-chat-core').selectSessionDetail(
    j.stream.getPentacleStreamState(), originId, { visibleCount: 'all' },
  ).transcriptItems.find((v: any) => v.optimisticId === id);
  expect(itemNow()).toBeDefined();
  const rowFor = (item: unknown) => <TranscriptRow item={item} chrome={hostChrome('hosta')} />;
  const view = render(rowFor(itemNow()));
  // Re-render from the live store, as the session screen does after a store change.
  const refresh = () => view.rerender(rowFor(itemNow()));
  return { j, id, store, entry, view, refresh, itemNow, rowFor, path: entry.attachments[0].staged_path };
}
const press = async (view: ReturnType<typeof render>) => {
  await act(async () => { fireEvent.press(view.getByLabelText('Cancel and delete')); await flush(); });
};
const expectNoAlert = (alert: jest.SpyInstance) => expect(alert).not.toHaveBeenCalled();

test('a committed photo whose cancel is answered cancelled is removed without a dialog', async () => {
  const { j, id, store, view, path } = await photoRow();
  const alert = jest.spyOn(ReactNative.Alert, 'alert');
  try {
    j.socket.outboundState = 'cancelled';
    await press(view);
    expect(j.socket.frames('outbound.cancel')).toHaveLength(1);
    expect(mockDisk.has(path)).toBe(false);
    expect(store.snapshot().entries).toEqual([]);
    expect(j.stream.getPentacleStreamState().optimisticSends?.[id]).toBeUndefined();
    expect(j.socket.sends()).toEqual([]);
    expectNoAlert(alert);
  } finally { view.unmount(); j.cleanup(); }
});

test('a committed photo whose cancel is answered no_mandate is removed without a dialog', async () => {
  const { j, id, store, view, path } = await photoRow();
  const alert = jest.spyOn(ReactNative.Alert, 'alert');
  try {
    j.socket.outboundState = 'no_mandate';
    await press(view);
    expect(mockDisk.has(path)).toBe(false);
    expect(store.snapshot().entries).toEqual([]);
    expect(j.stream.getPentacleStreamState().optimisticSends?.[id]).toBeUndefined();
    expectNoAlert(alert);
  } finally { view.unmount(); j.cleanup(); }
});

test('an uncommitted photo is removed at once without asking the daemon', async () => {
  const { j, id, store, view, path } = await photoRow(false);
  const alert = jest.spyOn(ReactNative.Alert, 'alert');
  try {
    await press(view);
    expect(j.socket.frames('outbound.cancel')).toEqual([]);
    expect(mockDisk.has(path)).toBe(false);
    expect(store.snapshot().entries).toEqual([]);
    expect(j.stream.getPentacleStreamState().optimisticSends?.[id]).toBeUndefined();
    expectNoAlert(alert);
  } finally { view.unmount(); j.cleanup(); }
});

test('a committed photo the daemon is already sending stays, shows no dialog and queues the receipt query', async () => {
  const { j, store, view, path } = await photoRow();
  const alert = jest.spyOn(ReactNative.Alert, 'alert');
  try {
    j.socket.outboundState = 'in_flight';
    await press(view);
    expect(j.socket.frames('outbound.cancel')).toHaveLength(1);
    expect(j.socket.frames('send.receipt.get')).toHaveLength(1);
    expect(mockDisk.has(path)).toBe(true);
    expect(store.snapshot().entries).toHaveLength(1);
    expect(view.queryByTestId('user-send-sent')).toBeNull();
    expect(view.getByTestId('user-send-sending')).toBeTruthy();
    expect(j.socket.sends()).toEqual([]);
    expectNoAlert(alert);
  } finally { view.unmount(); j.cleanup(); }
});

test('after a too-late cancel the landed receipt turns the row Sent and the control goes', async () => {
  const { j, view, refresh } = await photoRow();
  const alert = jest.spyOn(ReactNative.Alert, 'alert');
  try {
    j.socket.outboundState = 'in_flight';
    j.socket.receiptState = 'landed';
    await press(view);
    await act(async () => { await flush(); refresh(); });
    expect(view.getByTestId('user-send-sent')).toBeTruthy();
    expect(view.queryByTestId('photo-discard')).toBeNull();
    expectNoAlert(alert);
  } finally { view.unmount(); j.cleanup(); }
});

test('after a too-late cancel the canonical user echo retires the send and the control goes', async () => {
  const { j, id, view, refresh } = await photoRow();
  const alert = jest.spyOn(ReactNative.Alert, 'alert');
  try {
    j.socket.outboundState = 'in_flight';
    await press(view);
    expect(view.getByTestId('photo-discard')).toBeTruthy();
    await act(async () => {
      j.socket.message({ type: 'chat.event', event: {
        daemon_seq: 40, host: 'hosta', provider: 'codex', session_id: originId, session_name: 'assistant',
        stream_id: originId, timestamp: new Date().toISOString(), kind: 'USER', text: 'Synthetic retained photo',
      } });
      await flush();
      refresh();
    });
    // The echo retires the optimistic send: no Sending state and no control remain.
    expect(j.stream.getPentacleStreamState().optimisticSends?.[id]).toBeUndefined();
    expect(view.queryByTestId('user-send-sending')).toBeNull();
    expect(view.queryByTestId('photo-discard')).toBeNull();
    expectNoAlert(alert);
  } finally { view.unmount(); j.cleanup(); }
});

test('a committed photo has no control while the transport is not ready, and gets it back when ready', async () => {
  const { j, store, view, path } = await photoRow();
  const alert = jest.spyOn(ReactNative.Alert, 'alert');
  try {
    expect(view.getByTestId('photo-discard')).toBeTruthy();
    await act(async () => { j.socket.close(); await flush(); });
    expect(j.stream.voiceTransportSnapshot().ready).toBe(false);
    expect(view.queryByTestId('photo-discard')).toBeNull();
    expect(mockDisk.has(path)).toBe(true);
    expect(store.snapshot().entries).toHaveLength(1);
    await act(async () => {
      jest.advanceTimersByTime(10_000);
      const next = MockWebSocket.instances.at(-1)!;
      expect(next).not.toBe(j.socket);
      authenticate(next);
      next.message({ type: 'snapshot', sessions: [], events: [], capabilities: { outbound_commit_v1: true } });
      await flush();
    });
    expect(j.stream.voiceTransportSnapshot().ready).toBe(true);
    expect(view.getByTestId('photo-discard')).toBeTruthy();
    expectNoAlert(alert);
  } finally { view.unmount(); j.cleanup(); }
});

test('a rejected cancel leaves the row unchanged, shows no alert and queues the receipt query', async () => {
  const { j, store, view, path } = await photoRow();
  const alert = jest.spyOn(ReactNative.Alert, 'alert');
  try {
    const send = j.socket.send.bind(j.socket);
    jest.spyOn(j.socket, 'send').mockImplementation((raw: string) => {
      const frame = JSON.parse(raw);
      if (frame.type !== 'outbound.cancel') return send(raw);
      j.socket.sent.push(frame);
      void Promise.resolve().then(() => j.socket.message({ type: 'outbound.cancel.error', request_id: frame.request_id, error_code: 'unavailable' }));
    });
    await press(view);
    expect(j.socket.frames('outbound.cancel')).toHaveLength(1);
    expect(j.socket.frames('send.receipt.get')).toHaveLength(1);
    expect(mockDisk.has(path)).toBe(true);
    expect(store.snapshot().entries).toHaveLength(1);
    expect(view.getByTestId('user-send-sending')).toBeTruthy();
    expectNoAlert(alert);
  } finally { view.unmount(); j.cleanup(); }
});

test('a stale photo press cannot remove a held entry after credential change', async () => {
  const { j, store, view, path } = await photoRow();
  const alert = jest.spyOn(ReactNative.Alert, 'alert');
  try {
    const button = view.getByLabelText('Cancel and delete');
    await act(async () => { j.stream.setPentacleAuthToken(null); await flush(); });
    await act(async () => { fireEvent.press(button); await flush(); });
    expect(mockDisk.has(path)).toBe(true);
    expect(store.snapshot().heldCount).toBe(1);
    expect(j.socket.sends()).toEqual([]);
    expectNoAlert(alert);
  } finally { view.unmount(); j.cleanup(); }
});

test('the photo control source never references Alert', () => {
  const source = require('fs').readFileSync(require('path').join(__dirname, '../src/components/PhotoDiscardControl.tsx'), 'utf8');
  expect(source).not.toMatch(/\bAlert\b/);
});

test('an in-flight image row shows only an icon close control on its status line', async () => {
  const { j, view } = await photoRow();
  try {
    const control = view.getByTestId('photo-discard');
    expect(control.props.accessibilityLabel).toBe('Cancel and delete');
    expect(within(control).queryByText(/./)).toBeNull();
    expect(view.queryByText(/local copy/i)).toBeNull();
    expect(within(view.getByTestId('user-send-sending')).getByTestId('photo-discard')).toBeTruthy();
  } finally { view.unmount(); j.cleanup(); }
});

test('an in-flight image row without a status line puts the close control on its own line', async () => {
  const { j, id, view } = await photoRow();
  try {
    const { TranscriptRow, hostChrome } = require('../app/pentacle/session/[streamId]');
    const item = require('pentacle-chat-core').selectSessionDetail(
      j.stream.getPentacleStreamState(), originId, { visibleCount: 'all' },
    ).transcriptItems.find((v: any) => v.optimisticId === id);
    view.rerender(<TranscriptRow item={{ ...item, sendState: undefined, receiptCaption: undefined }} chrome={hostChrome('hosta')} />);
    expect(view.queryByTestId('user-send-sending')).toBeNull();
    expect(view.queryByTestId('queued-message-row')).toBeNull();
    let line = view.getByTestId('photo-discard').parent;
    while (line && ReactNative.StyleSheet.flatten(line.props.style)?.marginTop !== 3) line = line.parent;
    expect(line).toBeTruthy();
    expect(ReactNative.StyleSheet.flatten(line!.props.style)).toMatchObject({ flexDirection: 'row', alignItems: 'center', marginTop: 3 });
    expect(within(line!).getByTestId('photo-discard')).toBeTruthy();
  } finally { view.unmount(); j.cleanup(); }
});
