import React from 'react';
import { Platform, Text } from 'react-native';
import { act, fireEvent, render, type RenderAPI } from '@testing-library/react-native';
import { resolvedDurableQuestionProjections, assembleChatRows, sessionQuestionProjectionItem, TranscriptRow, rowSelectionBlocks, transcriptSelectionRows } from '../app/pentacle/session/[streamId]';
import { buildDurableQuestionAnswerText } from '../src/services/agentQuestionNotifications';
import { buildPentacleQuestionAnswerText } from 'pentacle-chat-core';
import type { PentacleTranscriptItem } from 'pentacle-chat-core';

jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(),
  getItemAsync: jest.fn().mockResolvedValue(null),
  setItemAsync: jest.fn(),
}));

(globalThis as typeof globalThis & { requestAnimationFrame?: (callback: FrameRequestCallback) => number }).requestAnimationFrame = (callback) =>
  setTimeout(() => callback(Date.now()), 0) as unknown as number;
(globalThis as typeof globalThis & { cancelAnimationFrame?: (handle: number) => void }).cancelAnimationFrame = (handle) => {
  clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
};

type TestNode = ReturnType<RenderAPI['UNSAFE_getByType']>;

const chrome = {
  header: '#102a4a',
  accent: '#4da3ff',
  surface: '#0c1827',
  border: '#2f6ca5',
  title: 'Beta',
};

function textOf(node: TestNode): string {
  const children = node.props.children;
  if (typeof children === 'string') return children;
  if (typeof children === 'number') return String(children);
  if (Array.isArray(children)) {
    return children.map((child) => (typeof child === 'string' || typeof child === 'number' ? String(child) : '')).join('');
  }
  return '';
}

function allTextNodes(renderer: RenderAPI): string[] {
  return renderer.UNSAFE_getAllByType(Text).map((node) => textOf(node));
}

function userItem(text: string): PentacleTranscriptItem {
  return {
    id: 'user-row-1',
    timestampLabel: '',
    label: 'You',
    tone: 'user',
    provider: 'claude',
    source: 'claude-jsonl',
    text,
    kind: 'USER',
    isUser: true,
    eventCase: 'user-message',
    displayRule: 'bubble:user',
  } as PentacleTranscriptItem;
}

function questionActivityItem(overrides: Partial<PentacleTranscriptItem> = {}): PentacleTranscriptItem {
  return {
    id: 'question-row-1',
    timestampLabel: '',
    label: 'Question',
    tone: 'system',
    provider: 'claude',
    source: 'claude-jsonl',
    text: 'Operator answered: hostc',
    kind: 'USER',
    isUser: false,
    eventCase: 'agent-question-answer',
    displayRule: 'activity:question',
    ...overrides,
  } as PentacleTranscriptItem;
}

function hasAnswerBubble(renderer: RenderAPI): boolean {
  return renderer.UNSAFE_queryAllByProps({ testID: 'answer-bubble' }).length > 0;
}

test('renders a single-select answer + note as a structured block (not raw grammar)', () => {
  const text = buildPentacleQuestionAnswerText({
    question: {
      header: 'Deploy',
      prompt: 'Choose a deployment target:',
      options: [{ index: 1, label: 'hostc' }, { index: 2, label: 'hosta' }],
    },
    answers: [{ selectedOptionLabel: 'hostc', note: 'Use the controller.' }],
  });
  let renderer: RenderAPI | undefined;
  renderer = render(<TranscriptRow item={userItem(text)} chrome={chrome} />);
  const rendered = renderer as RenderAPI;

  expect(hasAnswerBubble(rendered)).toBe(true);
  const texts = allTextNodes(rendered);
  expect(texts).toContain('Deploy');
  expect(texts).toContain('hostc');
  expect(texts).toContain('Use the controller.');
  // The raw AI-targeted grammar must NOT appear as a rendered line.
  expect(texts.some((value) => value.includes('Answering your question:'))).toBe(false);
  expect(texts.some((value) => value.includes('Q1 ('))).toBe(false);
  expect(texts.some((value) => value.includes('note (Q1):'))).toBe(false);

  act(() => { rendered.unmount(); });
});

test('renders a multi-select answer as one bullet per selected label', () => {
  const text = buildPentacleQuestionAnswerText({
    question: {
      header: 'Toppings',
      prompt: 'Which toppings?',
      multiSelect: true,
      options: [{ index: 1, label: 'Cheese' }, { index: 2, label: 'Mushrooms' }],
    },
    answers: [{ selectedOptionLabels: ['Cheese', 'Mushrooms'] }],
  });
  let renderer: RenderAPI | undefined;
  renderer = render(<TranscriptRow item={userItem(text)} chrome={chrome} />);
  const rendered = renderer as RenderAPI;

  expect(hasAnswerBubble(rendered)).toBe(true);
  const texts = allTextNodes(rendered);
  expect(texts).toContain('Toppings');
  expect(texts).toContain('Cheese');
  expect(texts).toContain('Mushrooms');
  expect(texts.filter((value) => value === '•').length).toBe(2);

  act(() => { rendered.unmount(); });
});

test('renders a free-text answer body verbatim inside the structured block', () => {
  const body = 'I need a machine\nthat can run tests.';
  const text = buildPentacleQuestionAnswerText({
    question: { header: 'Use case', prompt: 'Describe your use case:', options: [] },
    answers: [{ text: body }],
  });
  let renderer: RenderAPI | undefined;
  renderer = render(<TranscriptRow item={userItem(text)} chrome={chrome} />);
  const rendered = renderer as RenderAPI;

  expect(hasAnswerBubble(rendered)).toBe(true);
  const texts = allTextNodes(rendered);
  expect(texts).toContain('Use case');
  expect(texts).toContain(body);
  expect(texts.some((value) => value.includes('Answering your question:'))).toBe(false);

  act(() => { rendered.unmount(); });
});

test('renders a normal user message as a plain bubble with no false-positive answer block', () => {
  const text = 'hey can you deploy the build to hostc?';
  let renderer: RenderAPI | undefined;
  renderer = render(<TranscriptRow item={userItem(text)} chrome={chrome} />);
  const rendered = renderer as RenderAPI;

  expect(hasAnswerBubble(rendered)).toBe(false);
  expect(allTextNodes(rendered)).toContain(text);

  act(() => { rendered.unmount(); });
});

test('a Cancel-only (empty text) user row produces no answer bubble', () => {
  let renderer: RenderAPI | undefined;
  renderer = render(<TranscriptRow item={userItem('')} chrome={chrome} />);
  const rendered = renderer as RenderAPI;

  expect(hasAnswerBubble(rendered)).toBe(false);

  act(() => { rendered.unmount(); });
});

test('answer-row native selection preserves displayed answer grammar without whole-message copy', () => {
  const text = buildPentacleQuestionAnswerText({
    question: {
      header: 'Deploy',
      prompt: 'Choose a deployment target:',
      options: [{ index: 1, label: 'hostc' }],
    },
    answers: [{ selectedOptionLabel: 'hostc', note: 'Use the controller.' }],
  });
  const onCopy = jest.fn();
  let renderer: RenderAPI | undefined;
  renderer = render(<TranscriptRow item={userItem(text)} chrome={chrome} onCopy={onCopy} />);
  const rendered = renderer as RenderAPI;

  expect(rendered.queryAllByTestId(/^copy-/)).toHaveLength(0);
  const messageBubble = rendered.getByTestId('message-bubble-user-row-1');
  act(() => { fireEvent(messageBubble, 'longPress'); });

  expect(onCopy).not.toHaveBeenCalled();
  expect(rendered.getByText('Deploy')).toBeTruthy();
  expect(rendered.getByText('hostc')).toBeTruthy();
  expect(rendered.getByText('Use the controller.')).toBeTruthy();

  act(() => { rendered.unmount(); });
});

test('renders a question-tool choice answer activity row with its note', () => {
  let renderer: RenderAPI | undefined;
  renderer = render(<TranscriptRow item={questionActivityItem({ text: 'Operator answered: hostc\nNote: Use the controller.' })} chrome={chrome} />);
  const rendered = renderer as RenderAPI;

  const texts = allTextNodes(rendered);
  expect(texts).toContain('Operator answered: hostc');
  expect(texts).toContain('Note: Use the controller.');
  expect(texts.some((value) => value.includes('notification.answer'))).toBe(false);

  act(() => { rendered.unmount(); });
});

test('renders a question-tool free-text answer activity row', () => {
  let renderer: RenderAPI | undefined;
  renderer = render(<TranscriptRow item={questionActivityItem({ text: 'Operator answered: Use the hosta workspace.' })} chrome={chrome} />);
  const rendered = renderer as RenderAPI;

  const texts = allTextNodes(rendered);
  expect(texts).toContain('Operator answered: Use the hosta workspace.');

  act(() => { rendered.unmount(); });
});

test('durable optimistic projection is a formatted question activity row, never raw JSON', () => {
  const item = sessionQuestionProjectionItem({
    key: 'durable:n-optimistic:q-optimistic',
    pending: true,
    text: buildDurableQuestionAnswerText({
      notificationId: 'n-optimistic',
      questionId: 'q-optimistic',
      actionKind: 'yes_no',
      selections: ['Lane B'],
    }),
  });

  expect(item.eventCase).toBe('agent-question-answer');
  expect(item.displayRule).toBe('activity:question');
  expect(item.text).toContain('Operator answered: Lane B');
  expect(item.text).not.toContain('notification.answer');
});

test('renders a question-tool prompt result as a question activity row', () => {
  let renderer: RenderAPI | undefined;
  renderer = render(<TranscriptRow item={questionActivityItem({
    kind: 'TOOL_RESULT',
    eventCase: 'agent-question-ask',
    text: 'Asked: Choose a host (q-19bccfa3)',
  })} chrome={chrome} />);
  const rendered = renderer as RenderAPI;

  const texts = allTextNodes(rendered);
  expect(texts).toContain('Asked: Choose a host (q-19bccfa3)');
  expect(texts).not.toContain('⎿');

  act(() => { rendered.unmount(); });
});


test('shared user selection retains full whitespace and stable row identity', () => {
  const exact = 'First line\n  second line\n' + 'x'.repeat(200);
  const row = { ...userItem(exact), id: 'thread-subject' };
  expect(rowSelectionBlocks(row)).toEqual([{ blockId: 'user-body', text: exact, joinBefore: '\n\n' }]);
  expect(transcriptSelectionRows([row])).toEqual([{ rowId: 'thread-subject', blocks: [{ blockId: 'user-body', text: exact, joinBefore: '\n\n' }] }]);
});


test('mounted chat user and assistant rows preserve exact long multiline bodies', () => {
  const originalOS = Platform.OS;
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
  try {
    const exact = 'First line\n  second line\n' + 'x'.repeat(200);
    const input = userItem(exact);
    const reply: PentacleTranscriptItem = { ...input, id: 'thread-reply', label: 'Assistant', tone: 'assistant', kind: 'ASSIST', isUser: false, eventCase: 'assistant-message', displayRule: 'bubble:assistant' };
    const view = render(<><TranscriptRow item={input} chrome={chrome} /><TranscriptRow item={reply} chrome={chrome} /></>);
    expect(view.getAllByText(exact)).toHaveLength(2);
    view.unmount();
  } finally {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOS });
  }
});

const historyRecord = {
  notification_id: 'saved-decision', producer: 'agent_question.v1', state: 'answered',
  title: 'Choose a route', body: 'Choose one', resolved_at: '2026-10-27T05:47:08.081Z',
  question: {
    question_id: 'route', producer_stream_id: 'alpha:example', response_mode: 'single_choice', state: 'answered',
    options: [{ label: 'Route A', value: 'first', description: 'Shorter' }, { label: 'Route B', value: 'second' }],
    card: { v: 1, kind: 'decision', recommended: 'first', blocks: [{ type: 'text', text: 'Two routes' }],
      blocks_after: [{ type: 'text', label: 'Why A', text: 'Less walking' }] },
    answer: { selections: ['second'], note: 'One\nTwo' },
  },
};

test('a reloaded decision opens read-only at the saved choice, even with a different recommendation', () => {
  const authoritative = resolvedDurableQuestionProjections(JSON.parse(JSON.stringify(historyRecord)));
  const rows = assembleChatRows({ authoritative, events: [] });
  expect(rows).toHaveLength(1);
  const view = render(<TranscriptRow item={rows[0]} chrome={chrome} />);
  const heading = () => view.getByRole('button', { name: /Answer sent.*Choose a route.*Route B/i });
  expect(heading().props.accessibilityState.expanded).toBe(false);
  expect(view.queryByText(/Route A/)).toBeNull();
  expect(view.getByText('Route B')).toBeTruthy();
  fireEvent.press(heading());
  expect(heading().props.accessibilityState.expanded).toBe(true);
  expect(view.getByLabelText('Route A, Recommended, Shorter')).toBeTruthy();
  expect(view.getByLabelText('Route B, Selected')).toBeTruthy();
  for (const text of ['Two routes', 'Shorter', 'Route B', 'Less walking', /One\s+Two/]) {
    expect(view.getByText(text)).toBeTruthy();
  }
  expect(view.queryAllByRole('button')).toHaveLength(1);
  expect(view.queryAllByRole('radio')).toHaveLength(0);
  fireEvent.press(heading());
  expect(view.queryByText(/Route A/)).toBeNull();
});

test('a confirmed spend answer replaces the local row and the echoed answer on reconnect', () => {
  const record = { ...historyRecord, title: 'Buy this?', question: { ...historyRecord.question,
    options: [{ label: 'Approve', value: 'approve' }, { label: 'Don’t buy', value: 'decline' }],
    card: { v: 1, kind: 'approval', subkind: 'spend', recommended: 'approve',
      blocks: [{ type: 'amount', value: '$10', caption: 'Once' }] },
    answer: { selections: ['decline'] },
  } };
  const authoritative = resolvedDurableQuestionProjections(JSON.parse(JSON.stringify(record)));
  const projection = { ...authoritative[0], pending: true, source: 'durable' as const, attemptId: 1 };
  const projections = { [projection.key]: projection };
  const [pending] = assembleChatRows({ projections });
  const view = render(<TranscriptRow item={pending} chrome={chrome} />);
  expect(view.queryByText('Answer sent')).toBeNull();
  const echo = { ...pending, id: 'echo', notificationId: record.notification_id, eventCase: 'agent-question-answer' as const };
  for (const feed of [{ projections, authoritative, events: [echo] }, { authoritative }, { authoritative, events: [echo] }]) {
    const rows = assembleChatRows(feed);
    expect(rows).toHaveLength(1);
    view.rerender(<TranscriptRow item={rows[0]} chrome={chrome} />);
    fireEvent.press(view.getByRole('button', { name: /Answer sent.*SPEND.*Don’t buy/ }));
    expect(view.getByLabelText('Don’t buy, Selected')).toBeTruthy();
    expect(view.getByLabelText('Approve, Recommended')).toBeTruthy();
    expect(view.getByText('$10')).toBeTruthy();
    fireEvent.press(view.getByRole('button'));
  }
});

test('multiple choices, custom text and a saved note survive expansion', () => {
  const record = { ...historyRecord, question: { ...historyRecord.question, response_mode: 'multi_choice',
    answer: { selections: ['first', 'second'], custom_text: 'Third\nroute', note: 'Keep\nboth' } } };
  const authoritative = resolvedDurableQuestionProjections(JSON.parse(JSON.stringify(record)));
  const [row] = assembleChatRows({ authoritative });
  const view = render(<TranscriptRow item={row} chrome={chrome} />);
  expect(view.getByText(/Third\s+route/)).toBeTruthy();
  fireEvent.press(view.getByRole('button'));
  expect(view.getAllByLabelText(/Selected/)).toHaveLength(2);
  expect(view.getByText(/Third\s+route/)).toBeTruthy();
  expect(view.getByText(/Keep\s+both/)).toBeTruthy();
});

test('secret, failed, skipped and unsettled answers cannot be completed cards', () => {
  for (const change of [{ state: 'open' }, { client_resolution_pending: true }, { client_resolution_error: 'failed' },
    { question: { ...historyRecord.question, card: { kind: 'input', subkind: 'secret' } } },
    { question: { ...historyRecord.question, answer: { text: 'Skipped by operator' } } }]) {
    expect(resolvedDurableQuestionProjections(JSON.parse(JSON.stringify({ ...historyRecord, ...change })))).toEqual([]);
  }
});

test('a thread only reopens the full answer for the exact visible question identity', () => {
  const entry = { author: 'operator', happened_at: historyRecord.resolved_at, opening_words: 'Route B', detail: '',
    subject_kind: 'answer', subject_stream: '', entry_kind: 'answer', subject_id: 'route',
    pointer: { question_id: 'route', notification_id: historyRecord.notification_id },
    full_text: true, text: 'Route B', source_missing: false };
  const threadAnswers = new Map([[historyRecord.notification_id, JSON.parse(JSON.stringify(historyRecord))]]);
  const row = (change = {}) => assembleChatRows({ threadAnswers, ledger: { messages: [],
    pages: [{ type: 'thread_ledger.timeline.ok', entries: [{ ...entry, ...change }], next_key: null }] } })[0];
  expect(row().completed?.answer.selectedIndices).toEqual([2]);
  for (const change of [{ source_missing: true }, { full_text: false }, { subject_id: 'other' }]) {
    expect(row(change)?.completed).toBeUndefined();
  }
});

test('an old answer with no original title or options keeps only its known text', () => {
  const record = { ...historyRecord, title: '', question: { ...historyRecord.question, options: undefined,
    card: undefined, answer: { custom_text: 'Known reply' } } };
  const authoritative = resolvedDurableQuestionProjections(JSON.parse(JSON.stringify(record)));
  const [row] = assembleChatRows({ authoritative });
  expect(row.completed).toBeUndefined();
  expect(row.text).toContain('Known reply');
  expect(row.text).not.toMatch(/Acknowledge|Answer sent/);
});
