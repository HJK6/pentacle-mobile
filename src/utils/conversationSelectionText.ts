import type { PentacleTranscriptItem } from 'pentacle-chat-core';

type SelectionRow = Pick<PentacleTranscriptItem, 'isUser' | 'label' | 'displayRule' | 'text'>;

// The message-bubble display rules (user / trusted-peer / assistant), mirroring
// `isBubbleRow` in pentacleChatModel.ts. Tool, thinking, activity, question and
// system rows are deliberately excluded so the overlay copies message text only,
// not transcript noise.
const MESSAGE_BUBBLE_RULES: ReadonlySet<string> = new Set([
  'bubble:user',
  'bubble:agent',
  'bubble:assistant',
]);

/** True when the row renders as a chat message bubble (not a tool/activity row). */
export function isConversationMessageRow(item: Pick<PentacleTranscriptItem, 'displayRule'>): boolean {
  return MESSAGE_BUBBLE_RULES.has(String(item.displayRule));
}

/** The sender prefix for one message row in the "Select text" overlay. */
export function conversationRowLabel(item: Pick<SelectionRow, 'isUser' | 'label'>): string {
  if (item.isUser) return 'You';
  const label = (item.label ?? '').trim();
  return label.length > 0 ? label : 'Assistant';
}

/**
 * Flatten chat transcript rows into one plain-text block for the cross-message
 * "Select text" overlay (spec spec_pentacle__mobile_copy_across_messages_2026_12).
 *
 * Pure, deterministic and order-preserving: rows are emitted in the order given,
 * so the caller passes them in reading (chronological) order. Only message
 * bubbles are kept (`isConversationMessageRow`); tool/thinking/activity/system
 * rows and empty/whitespace-only rows are dropped. Each kept row renders as
 * `<label>: <text>`, joined by blank lines, so a native drag-selection in the
 * overlay spans several messages — unlike the per-bubble native selection in the
 * transcript, which cannot cross a message boundary.
 *
 * `shownText` supplies the text the chat shows for a row; a row it gives none for
 * keeps its own text.
 */
export function conversationSelectionText(items: readonly PentacleTranscriptItem[], shownText?: (item: PentacleTranscriptItem) => string): string {
  const lines: string[] = [];
  for (const item of items) {
    if (!isConversationMessageRow(item)) continue;
    const text = shownText?.(item).trim() || String(item.text ?? '').trim();
    if (text.length === 0) continue;
    lines.push(`${conversationRowLabel(item)}: ${text}`);
  }
  return lines.join('\n\n');
}
