import React from 'react';
import * as ReactNative from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { connect, flush, image, mockDisk, originId } from './helpers/outboxTransport';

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

async function photoRow() {
  const j = await connect(undefined, true);
  const id = j.stream.sendTurn(originId, 'Synthetic retained photo')!;
  await j.stream.sendPhotoOutbox(id, [image]);
  const store = require('../src/services/outboxStore').outboxStore;
  const entry = store.snapshot().entries[0];
  const { TranscriptRow, hostChrome } = require('../app/pentacle/session/[streamId]');
  const item = require('pentacle-chat-core').selectSessionDetail(
    j.stream.getPentacleStreamState(), originId, { visibleCount: 'all' },
  ).transcriptItems.find((v: any) => v.optimisticId === id);
  expect(item).toBeDefined();
  const view = render(<TranscriptRow item={item} chrome={hostChrome('hosta')} />);
  return { j, id, store, entry, view, path: entry.attachments[0].staged_path };
}

test('retained photo row close control cancels before deleting staged bytes', async () => {
  const { j, id, store, view, path } = await photoRow();
  try {
    j.socket.outboundState = 'cancelled';
    await act(async () => { fireEvent.press(view.getByLabelText('Cancel and delete')); await flush(); });
    expect(j.socket.frames('outbound.cancel')).toHaveLength(1);
    expect(mockDisk.has(path)).toBe(false);
    expect(store.snapshot().entries).toEqual([]);
    expect(j.stream.getPentacleStreamState().optimisticSends?.[id]).toBeUndefined();
    expect(j.socket.sends()).toEqual([]);
  } finally { view.unmount(); j.cleanup(); }
});

test('in-flight photo keeps its bytes until explicit delete confirmation', async () => {
  const { j, store, view, path } = await photoRow();
  const alert = jest.spyOn(ReactNative.Alert, 'alert');
  try {
    j.socket.outboundState = 'in_flight';
    await act(async () => { fireEvent.press(view.getByLabelText('Cancel and delete')); await flush(); });
    expect(j.socket.frames('outbound.cancel')).toHaveLength(1);
    expect(mockDisk.has(path)).toBe(true);
    expect(store.snapshot().entries).toHaveLength(1);
    expect(view.queryByTestId('user-send-sent')).toBeNull();
    const [title, body, buttons] = alert.mock.calls.at(-1)!;
    expect(title).toBe('Delete this message?');
    expect(body).toBe('It may already have been sent.');
    expect(buttons?.find(b => b.text === 'Keep')?.style).toBe('cancel');
    expect(buttons?.find(b => b.text === 'Delete')?.style).toBe('destructive');
    await act(async () => { buttons?.find(b => b.text === 'Delete')?.onPress?.(); await flush(); });
    expect(mockDisk.has(path)).toBe(false);
    expect(store.snapshot().entries).toEqual([]);
    expect(j.socket.frames('outbound.cancel')).toHaveLength(1);
    expect(j.socket.sends()).toEqual([]);
  } finally { view.unmount(); j.cleanup(); }
});

test('offline photo removal uses the same explicit confirmation and never implies server cancellation', async () => {
  const { j, store, view, path } = await photoRow();
  const alert = jest.spyOn(ReactNative.Alert, 'alert');
  try {
    await act(async () => { j.socket.close(); await flush(); });
    await act(async () => { fireEvent.press(view.getByLabelText('Cancel and delete')); await flush(); });
    expect(mockDisk.has(path)).toBe(true);
    expect(j.socket.frames('outbound.cancel')).toEqual([]);
    const buttons = alert.mock.calls.at(-1)![2];
    await act(async () => { buttons?.find(b => b.text === 'Delete')?.onPress?.(); await flush(); });
    expect(store.snapshot().entries).toEqual([]);
    expect(mockDisk.has(path)).toBe(false);
    expect(j.socket.sends()).toEqual([]);
  } finally { view.unmount(); j.cleanup(); }
});

test('a stale photo confirmation cannot remove a held entry after credential change', async () => {
  const { j, store, view, path } = await photoRow();
  const alert = jest.spyOn(ReactNative.Alert, 'alert');
  try {
    j.socket.outboundState = 'in_flight';
    await act(async () => { fireEvent.press(view.getByLabelText('Cancel and delete')); await flush(); });
    const buttons = alert.mock.calls.at(-1)![2];
    await act(async () => { j.stream.setPentacleAuthToken(null); await flush(); });
    await act(async () => { buttons?.find(b => b.text === 'Delete')?.onPress?.(); await flush(); });
    expect(mockDisk.has(path)).toBe(true);
    expect(store.snapshot().heldCount).toBe(1);
    expect(view.queryByLabelText('Cancel and delete')).toBeNull();
    expect(j.socket.sends()).toEqual([]);
  } finally { view.unmount(); j.cleanup(); }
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
