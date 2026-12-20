import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ThreadFixtureBrowser, type FixtureThreadReader } from '../src/components/threads/ThreadFixtureBrowser';
import type { ThreadView } from '../src/components/threads/ThreadBrowser';

jest.mock('../src/components/threads/ThreadTranscript', () => ({
  ThreadTranscript: ({ pages, onLoadEarlier }: any) => {
    const React = require('react');
    const { View, Text, Pressable } = require('react-native');
    const cursor = pages?.at(-1)?.nextKey;
    return React.createElement(View, null,
      ...(pages ?? []).flatMap((page: any) => page.entries.map((entry: any) => React.createElement(Text, { key: entry.id }, entry.text))),
      cursor ? React.createElement(Pressable, { accessibilityLabel: 'Earlier', onPress: () => onLoadEarlier(cursor) }, React.createElement(Text, null, 'Earlier')) : null);
  },
}));

const thread = (id: string): ThreadView => ({ id, title: id, lane: null, mark: '∿', color: '#baa0ff', lightColor: '#960ee7', preview: '', activity: '', activityOrder: 1, messages: [] });
const threads = [thread('thread-a'), thread('thread-b')];
const show = (id: string) => ({ type: 'thread_ledger.thread.show.ok', thread_id: id, title: id, state: 'open', filing: { home_lane: 'lane-fixture' } });
const page = (id: string, withRow = true) => {
  const stamp = '2026-01-01T00:00:00Z';
  const row = { happened_at: stamp, subject_id: id, subject_kind: 'direct_message', subject_stream: 'fixture:source', entry_kind: 'direct_message', author: '', opening_words: id, detail: '', source_missing: false, pointer: {}, full_text: true, text: `history ${id}` };
  return { type: 'thread_ledger.timeline.ok', paused: false, reached: {}, text: '', entries: withRow ? [row] : [], next_key: withRow ? [stamp, id, 'direct_message', 'fixture:source'] : null };
};
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; };

test('switching selected threads discards a late show and displays only the new thread history', async () => {
  const first = deferred<unknown>();
  const reader: FixtureThreadReader = { show: jest.fn((id) => id === 'thread-a' ? first.promise : Promise.resolve(show(id))), timeline: jest.fn(async (id) => page(id)) };
  render(<ThreadFixtureBrowser threads={threads} reader={reader} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  fireEvent.press(screen.getByLabelText('Back to threads'));
  fireEvent.press(screen.getByLabelText('Open thread-b'));
  await waitFor(() => expect(screen.getByText('history thread-b')).toBeTruthy());
  await act(async () => { first.resolve(show('thread-a')); await Promise.resolve(); });
  expect(screen.queryByText('history thread-a')).toBeNull();
  expect(reader.timeline).toHaveBeenCalledTimes(1);
  expect(screen.getByText('LANE-FIXTURE')).toBeTruthy();
});

test('pagination uses the selected thread and last cursor, with one in-flight request', async () => {
  const earlier = deferred<unknown>();
  const reader: FixtureThreadReader = { show: jest.fn(async (id) => show(id)), timeline: jest.fn((id, cursor) => cursor ? earlier.promise : Promise.resolve(page(id))) };
  render(<ThreadFixtureBrowser threads={threads} reader={reader} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await waitFor(() => expect(screen.getByText('history thread-a')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('Earlier'));
  fireEvent.press(screen.getByLabelText('Earlier'));
  expect(reader.timeline).toHaveBeenCalledTimes(2);
  expect(reader.timeline).toHaveBeenLastCalledWith('thread-a', page('thread-a').next_key);
  await act(async () => { earlier.resolve(page('empty', false)); await Promise.resolve(); });
  await waitFor(() => expect(screen.queryByLabelText('Earlier')).toBeNull());
});


test('changing fixture sources hides the previous source history immediately', async () => {
  const reader: FixtureThreadReader = { show: jest.fn(async (id) => show(id)), timeline: jest.fn(async (id) => page(id)) };
  const replacement: FixtureThreadReader = { show: jest.fn(async (id) => show(id)), timeline: jest.fn(async (id) => page(id)) };
  const view = render(<ThreadFixtureBrowser threads={threads} reader={reader} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await waitFor(() => expect(screen.getByText('history thread-a')).toBeTruthy());
  view.rerender(<ThreadFixtureBrowser threads={threads} reader={replacement} />);
  expect(screen.queryByText('history thread-a')).toBeNull();
});

test('merged context retains the selected thread and does not fetch the canonical destination', async () => {
  const reader: FixtureThreadReader = {
    show: jest.fn(async () => ({ ...show('thread-a'), canonical_thread_id: 'thread-b', merged_into: 'thread-b' })),
    timeline: jest.fn(async (id) => page(id)),
  };
  render(<ThreadFixtureBrowser threads={threads} reader={reader} />);
  fireEvent.press(screen.getByLabelText('Open thread-a'));
  await waitFor(() => expect(screen.getByText('history thread-a')).toBeTruthy());
  expect(reader.timeline).toHaveBeenCalledWith('thread-a');
  expect(reader.timeline).not.toHaveBeenCalledWith('thread-b');
  expect(screen.getByLabelText('Message thread-a').props.editable).toBe(false);
});
