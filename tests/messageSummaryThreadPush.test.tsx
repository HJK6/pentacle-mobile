// A thread message typed with the newer append reaches no chat, so its summary is pushed for thread:<id>.
import React from 'react';
import { act, render, screen } from '@testing-library/react-native';
import type { PentacleTranscriptItem } from 'pentacle-chat-core';
import { TranscriptRow } from '../app/pentacle/session/[streamId]';
import * as stream from '../src/services/pentacleStream';

jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@expo/vector-icons', () => ({ FontAwesome: 'FontAwesome' }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('expo-notifications', () => ({}));
jest.mock('../src/config/pentacle', () => ({ getDefaultPentacleWsUrl: () => 'ws://default.example/ws' }));
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));

type Frame = Record<string, any>;
let socket: Socket;
class Socket {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  readyState = Socket.CONNECTING;
  sent: Frame[] = [];
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  onerror?: () => void;
  constructor(public url: string) { socket = this; }
  send(raw: string) { this.sent.push(JSON.parse(raw)); }
  message(data: Frame) { this.onmessage?.({ data: JSON.stringify(data) }); }
  close() { this.readyState = Socket.CLOSED; this.onclose?.({ code: 1006 }); }
}

test('a pushed summary for thread:<id> attaches to that thread row with no new read', () => {
  const original = global.WebSocket;
  jest.useFakeTimers();
  global.WebSocket = Socket as unknown as typeof WebSocket;
  stream.setPentacleAuthToken('pentacle-auth-v2:' + Buffer.from(JSON.stringify({
    client_kind: 'pentacle-mobile', credential_id: '123e4567-e89b-12d3-a456-426614174000',
    proof_key: Buffer.alloc(32, 7).toString('base64url'), version: 2,
  })).toString('base64url'));
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  socket.readyState = Socket.OPEN;
  socket.onopen?.();
  socket.message({ type: 'welcome', auth: { operator: { protocol_version: 2, scheme: 'hmac-sha256-v2',
    nonce: 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8', expires_at: Date.now() / 1000 + 10 } } });
  socket.message({ type: 'snapshot', sessions: [], events: [] });
  const item = { id: 'thread-input-request-1', kind: 'USER', text: 'Every word as typed into the thread.', isUser: true,
    displayRule: 'bubble:user', tone: 'user', label: '',
    ledgerKey: ['2026-12-23T05:41:00.000Z', 'request-1', 'operator_message', 'thread:alpha'] } as unknown as PentacleTranscriptItem;
  render(<TranscriptRow item={item} chrome={{ accent: '#0f0', color: '#0f0', border: '#222', surface: '#111', header: '#000', label: 'host' } as any} />);
  const sent = socket.sent.length;
  const push = (stream_id: string, text: string) => act(() => {
    socket.message({ type: 'message.summary', stream_id, message_id: 'request-1', summary: { text, revision: 1 } });
    jest.advanceTimersByTime(100);
  });
  push('thread:other', 'Another thread');
  expect(screen.queryByText('Summarized')).toBeNull();
  push('thread:alpha', 'The short version');
  expect(screen.getByText('The short version')).toBeTruthy();
  expect(screen.getByText('Summarized')).toBeTruthy();
  expect(socket.sent).toHaveLength(sent);
  unsubscribe();
  stream.__resetPentacleStreamForTests();
  global.WebSocket = original;
  jest.useRealTimers();
});
