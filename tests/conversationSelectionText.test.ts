import type { PentacleTranscriptItem } from 'pentacle-chat-core';
import {
  conversationRowLabel,
  conversationSelectionText,
  isConversationMessageRow,
} from '../src/utils/conversationSelectionText';

function row(partial: Partial<PentacleTranscriptItem>): PentacleTranscriptItem {
  return {
    id: 'id',
    timestampLabel: '',
    label: '',
    tone: 'neutral',
    provider: 'claude',
    source: 'test',
    text: '',
    kind: 'message',
    isUser: false,
    eventCase: 'message',
    displayRule: 'bubble:assistant',
    ...partial,
  } as unknown as PentacleTranscriptItem;
}

describe('conversationSelectionText', () => {
  it('joins message rows in the given (chronological) order with sender labels', () => {
    const out = conversationSelectionText([
      row({ id: 'a', displayRule: 'bubble:assistant', isUser: false, label: 'Claude', text: 'the first point' }),
      row({ id: 'b', displayRule: 'bubble:user', isUser: true, text: 'the second point' }),
      row({ id: 'c', displayRule: 'bubble:assistant', isUser: false, label: 'Claude', text: 'the third point' }),
    ]);
    expect(out).toBe('Claude: the first point\n\nYou: the second point\n\nClaude: the third point');
    // Spans more than one message, which per-bubble native selection cannot do.
    expect(out).toContain('the first point');
    expect(out).toContain('the second point');
  });

  it('preserves the given order and does not re-sort (equal or missing timestamps)', () => {
    // A user message and its immediate reply can share a timestamp; the caller
    // already ordered them, so the util must not reorder the pair.
    const out = conversationSelectionText([
      row({ id: 'q', displayRule: 'bubble:user', isUser: true, timestamp: '2026-12-10T10:33:00Z', text: 'question' }),
      row({ id: 'r', displayRule: 'bubble:assistant', isUser: false, label: 'Claude', timestamp: '2026-12-10T10:33:00Z', text: 'reply' }),
      row({ id: 'u', displayRule: 'bubble:user', isUser: true, text: 'untimed follow-up' }),
    ]);
    expect(out).toBe('You: question\n\nClaude: reply\n\nYou: untimed follow-up');
  });

  it('excludes non-message rows (tool / thinking / activity / question) even with text', () => {
    const out = conversationSelectionText([
      row({ id: 'u', displayRule: 'bubble:user', isUser: true, text: 'kept user' }),
      row({ id: 't1', displayRule: 'activity:tool-output', isUser: false, label: 'Claude', text: 'ran Bash' }),
      row({ id: 't2', displayRule: 'activity:thinking', isUser: false, label: 'Claude', text: 'thinking…' }),
      row({ id: 't3', displayRule: 'activity:question', isUser: false, label: 'Claude', text: 'a question' }),
      row({ id: 'a', displayRule: 'bubble:assistant', isUser: false, label: 'Claude', text: 'kept reply' }),
      row({ id: 'p', displayRule: 'bubble:agent', isUser: false, label: 'Peer', text: 'kept peer' }),
    ]);
    expect(out).toBe('You: kept user\n\nClaude: kept reply\n\nPeer: kept peer');
  });

  it('drops empty and whitespace-only message rows', () => {
    const out = conversationSelectionText([
      row({ id: 'a', displayRule: 'bubble:user', isUser: true, text: 'kept' }),
      row({ id: 'b', displayRule: 'bubble:assistant', isUser: false, label: 'Claude', text: '   ' }),
      row({ id: 'c', displayRule: 'bubble:assistant', isUser: false, label: 'Claude', text: '' }),
      row({ id: 'd', displayRule: 'bubble:assistant', isUser: false, label: 'Claude', text: 'also kept' }),
    ]);
    expect(out).toBe('You: kept\n\nClaude: also kept');
  });

  it('preserves a multi-line message body (trimming only the ends)', () => {
    const out = conversationSelectionText([
      row({ id: 'a', displayRule: 'bubble:assistant', isUser: false, label: 'Claude', text: '  line one\nline two  ' }),
    ]);
    expect(out).toBe('Claude: line one\nline two');
  });

  it('returns a single labelled line for one message', () => {
    expect(conversationSelectionText([row({ id: 'a', displayRule: 'bubble:user', isUser: true, text: 'solo' })])).toBe('You: solo');
  });

  it('returns an empty string for no rows or no message rows', () => {
    expect(conversationSelectionText([])).toBe('');
    expect(conversationSelectionText([row({ displayRule: 'activity:tool-output', text: 'noise' })])).toBe('');
  });

  it('classifies message vs non-message rows', () => {
    expect(isConversationMessageRow(row({ displayRule: 'bubble:user' }))).toBe(true);
    expect(isConversationMessageRow(row({ displayRule: 'bubble:agent' }))).toBe(true);
    expect(isConversationMessageRow(row({ displayRule: 'bubble:assistant' }))).toBe(true);
    expect(isConversationMessageRow(row({ displayRule: 'activity:tool-output' }))).toBe(false);
    expect(isConversationMessageRow(row({ displayRule: 'activity:thinking' }))).toBe(false);
  });

  it('labels user and assistant rows, falling back when no label is present', () => {
    expect(conversationRowLabel(row({ isUser: true }))).toBe('You');
    expect(conversationRowLabel(row({ isUser: false, label: 'Helper' }))).toBe('Helper');
    expect(conversationRowLabel(row({ isUser: false, label: '' }))).toBe('Assistant');
  });

  it('uses the supplied shown text, and the row text where there is none', () => {
    const rows = [
      row({ id: 'a', displayRule: 'bubble:assistant', label: 'Claude', text: '**At** 20:30 UTC' }),
      row({ id: 'b', displayRule: 'bubble:user', isUser: true, text: 'Answering your question(s):' }),
      row({ id: 'c', displayRule: 'activity:tool-output', text: 'noise' }),
    ];
    const shown = (item: PentacleTranscriptItem) => item.id === 'b' ? '' : 'At 2:30 PM CST';
    expect(conversationSelectionText(rows, shown)).toBe('Claude: At 2:30 PM CST\n\nYou: Answering your question(s):');
    expect(conversationSelectionText(rows)).toBe('Claude: **At** 20:30 UTC\n\nYou: Answering your question(s):');
  });
});
