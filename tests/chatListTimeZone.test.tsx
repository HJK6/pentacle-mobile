// The chat-list preview and in-app notification cards show UTC times in the device zone, with
// the same vendored converter the transcript uses (spec_pentacle__chat_date_phrase_utc_convert_2026_12).
// withDeviceZone stands in for the phone's zone (see tests/helpers/deviceZone.ts).
import React from 'react';
import { act, render, screen } from '@testing-library/react-native';
import { initialPentacleStreamState, type PentacleNotification } from 'pentacle-chat-core';

import { refreshChatTimeZone } from '../src/services/chatTimeZone';
import ChatsScreen, { selectSmartChatList } from '../app/(tabs)/chats';
import NotificationCard from '../src/components/NotificationCard';
import { withDeviceZone as inZone } from './helpers/deviceZone';

jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('../src/hooks/usePentacleToken', () => () => ({ isReady: true, token: 'example' }));
jest.mock('../src/services/pentacleAssets', () => ({ useSessionReports: () => [], reportUnreadCount: () => 0 }));
let mockSnapshot: typeof initialPentacleStreamState;
jest.mock('../src/services/pentacleStream', () => ({
  ...jest.requireActual('../src/services/pentacleStream'),
  usePentacleStreamSelectorWhen: (_enabled: boolean, select: (state: typeof mockSnapshot) => unknown) => select(mockSnapshot),
  usePentacleStreamActions: () => ({ prefetchSettledStreams: jest.fn() }),
  resolveNotification: jest.fn().mockResolvedValue(true),
}));

const CHICAGO = 'America/Chicago';
const KOLKATA = 'Asia/Kolkata';
const AT = '2026-12-14T20:00:00.000Z';

function previewFor(lastText: string) {
  const state = {
    ...initialPentacleStreamState,
    sessions: [{
      stream_id: 'laptop:codex:s', host: 'laptop', provider: 'codex', session_name: 's', title: 'laptop chat',
      last_event_at: AT, last_text: lastText, last_kind: 'ASSIST', online: true,
    }],
  } as any;
  const rows = selectSmartChatList(state);
  expect(rows).toHaveLength(1);
  return rows[0].previewText;
}

function questionPreviewFor(body: string) {
  const streamId = 'hostc:codex:hidden-q';
  const state = {
    ...initialPentacleStreamState,
    sessions: [],
    notifications: [{
      notification_id: 'n-q', created_at: AT, updated_at: AT, producer: 'agent_question.v1', answer_to_stream_id: streamId,
      severity: 'info', title: 'Pick a window', body, dedup_key: `question:${streamId}`, state: 'open',
      actions: [{ kind: 'yes_no', action_id: 'a0' }],
      question: { question_id: 'q1', producer_stream_id: streamId, response_mode: 'single_choice',
        options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }], state: 'open', answer: null },
      resolution: null, ttl_seconds: 3600, expires_at: '2026-12-14T21:00:00.000Z', resolved_at: null,
    }],
  } as any;
  return selectSmartChatList(state).find((row) => row.streamId === streamId)?.previewText;
}

function notification(overrides: Partial<PentacleNotification> = {}): PentacleNotification {
  return {
    notification_id: 'n1', created_at: AT, updated_at: AT, producer: 'altum', severity: 'info',
    title: 'Deploy at 18:30 UTC', body: 'Freeze Dec 15 at 02:00 UTC, see `18:30 UTC`.', dedup_key: 'dk-1', state: 'open',
    actions: [], resolution: null, ttl_seconds: 3600, expires_at: '2026-12-14T21:00:00.000Z', resolved_at: null,
    ...overrides,
  };
}

test('the chat-list preview shows UTC times in each device zone, keeping code as written', () => {
  const text = '**Freeze** Dec 15 at 02:00 UTC, deploy at 18:30 UTC; see `18:30 UTC`';
  inZone(CHICAGO, () => expect(previewFor(text)).toBe('Freeze Dec 14, 8:00 PM CST, deploy at 18:30 UTC; see 18:30 UTC'));
  inZone(KOLKATA, () => expect(previewFor('Deploy at 18:30 UTC')).toBe('Deploy at 12:00 AM GMT+5:30'));
  inZone(CHICAGO, () => expect(previewFor('Deploy at 18:30 UTC')).toBe('Deploy at 12:30 PM CST'));
});

test('a full time near a day word converts in an agent preview only', () => {
  const text = 'We ship Tuesday, window opens 2026-12-15T22:00Z';
  const preview = (last_kind: string) => selectSmartChatList({
    ...initialPentacleStreamState,
    sessions: [{
      stream_id: 'laptop:codex:s', host: 'laptop', provider: 'codex', session_name: 's', title: 'laptop chat',
      last_event_at: AT, last_text: text, last_kind, online: true,
    }],
  } as any)[0].previewText;
  inZone(CHICAGO, () => {
    for (const kind of ['ASSIST', 'ASSIST_TEXT']) expect(preview(kind)).toBe('We ship Tuesday, window opens Tue, Dec 15, 4:00 PM CST');
    expect(preview('USER')).toBe(text);
  });
});

test('a question row built from its notification converts the same way', () => {
  inZone(CHICAGO, () => expect(questionPreviewFor('Run it Dec 15 at 02:00 UTC?')).toBe('Run it Dec 14, 8:00 PM CST?'));
  inZone(KOLKATA, () => expect(questionPreviewFor('Run it Dec 15 at 02:00 UTC?')).toBe('Run it Dec 15, 7:30 AM GMT+5:30?'));
});

test('an in-app notification card shows its title and body in each device zone', () => {
  inZone(CHICAGO, () => {
    render(<NotificationCard notification={notification()} />);
    expect(screen.getByText('Deploy at 12:30 PM CST')).toBeTruthy();
    expect(screen.getByText('Freeze Dec 14, 8:00 PM CST, see `18:30 UTC`.')).toBeTruthy();
  });
  inZone(KOLKATA, () => {
    render(<NotificationCard notification={notification()} />);
    expect(screen.getByText('Deploy at 12:00 AM GMT+5:30')).toBeTruthy();
    expect(screen.getByText('Freeze Dec 15, 7:30 AM GMT+5:30, see `18:30 UTC`.')).toBeTruthy();
  });
});

test('an open Chats list updates the preview and local date without a new snapshot', () => {
  const instant = '2020-12-18T07:30:00Z';
  const localDate = () => new Intl.DateTimeFormat([], { month: 'short', day: 'numeric' }).format(new Date(instant));
  const session = {
    stream_id: 'hostc:claude:travel', host: 'hostc', provider: 'claude', session_name: 'travel', title: 'Travel',
    last_event_at: instant, last_text: 'At 07:30 UTC', last_kind: 'ASSIST',
    draft: '', pending: false, working: false, online: true,
  };
  mockSnapshot = { ...initialPentacleStreamState, sessions: [session], connected: true, hasHydrated: true };
  inZone(CHICAGO, () => {
    render(<ChatsScreen />);
    expect(screen.getByText('At 1:30 AM CST')).toBeTruthy();
    expect(screen.getByText(localDate())).toBeTruthy();
  });
  inZone('America/Los_Angeles', () => {
    act(refreshChatTimeZone);
    expect(screen.getByText('At 11:30 PM PST')).toBeTruthy();
    expect(screen.getByText(localDate())).toBeTruthy();
  });
  expect(mockSnapshot.sessions[0]).toBe(session);
  expect(session.last_text).toBe('At 07:30 UTC');
});
