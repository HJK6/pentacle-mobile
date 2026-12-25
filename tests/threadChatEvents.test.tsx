import React from 'react';
import { render, screen, within } from '@testing-library/react-native';
import { ThreadFilingCards } from '../src/components/threads/ThreadFilingCards';
import { RecordRow } from '../src/components/threads/ThreadStatusViews';

// Saved facts and filing names read in full at rest, in Chat and in the Status log.
const LONG = 'Web designs of the thread header, the Status view and the event line, without the ring, are in the Design library. '.repeat(3).trim();
const source = { happened_at: '2026-12-22T10:00:00Z', subject_id: 'm-1', subject_kind: 'direct_message', subject_stream: 'laptop:lead' } as const;
const fact = (kind: string, extra: object) => ({ kind, sequence: 9, saved_at: '2026-12-22T10:00:00Z', source, ...extra }) as any;
const line = { words: 'His words', hold: (change: () => void) => change() };
const facts = [
  ['objective', fact('objective', { text: LONG })],
  ['decision', fact('decision', { choice: LONG, active: true })],
  ['scope', fact('scope', { text: LONG })],
  ['check', fact('check', { check_id: 'web-mocks', text: LONG, state: 'met' })],
] as const;

describe.each(facts)('a saved %s', (_kind, entry) => {
  test('wraps in full as a chat line', () => {
    render(<RecordRow entry={entry} color="#888" line={line} />);
    expect(screen.getByText(LONG).props.numberOfLines).toBeUndefined();
  });
  test('wraps in full in the Status log', () => {
    render(<RecordRow entry={entry} color="#888" />);
    expect(screen.getByText(LONG).props.numberOfLines).toBeUndefined();
  });
});

test.each([['met', 'Met'], ['open', 'Open']])('a %s check reads in Chat as its state, its mark and its full words', (state, label) => {
  render(<RecordRow entry={fact('check', { check_id: 'web-mocks', text: LONG, state })} color="#888" line={line} />);
  expect(screen.getByText(label)).toBeTruthy();
  expect(screen.getByLabelText(label)).toBeTruthy();
  expect(screen.getByText(LONG)).toBeTruthy();
  expect(screen.queryByText(/^P\d+$/)).toBeNull();
});

test.each([['met', 'Criterion met'], ['open', 'Criterion open']])('a %s check keeps its Status log label', (state, label) => {
  render(<RecordRow entry={fact('check', { check_id: 'web-mocks', text: LONG, state })} color="#888" />);
  expect(screen.getByText(label)).toBeTruthy();
});

test('a filing card shows its whole name', () => {
  render(<ThreadFilingCards onOpen={() => {}} cards={[{ saved_at: '2026-12-22T10:00:00Z', order: 1,
    items: [{ kind: 'spec', id: 'spec_demo__long', name: LONG, created: true }] } as any]} />);
  expect(within(screen.getByTestId('thread-filing-card-1')).getByText(LONG).props.numberOfLines).toBeUndefined();
});
