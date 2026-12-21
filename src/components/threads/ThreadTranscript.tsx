import React, { useMemo } from 'react';
import { Alert, Platform } from 'react-native';
import { useChatTimeZone } from '../../services/chatTimeZone';
import { LoadEarlierButton } from '../LoadEarlierButton';
import * as Clipboard from 'expo-clipboard';
import type { PentacleTranscriptItem } from 'pentacle-chat-core';
import { ChatSurface, ChatMessageRow, useChatScroll, transcriptSelectionRows, answerClock, type HostChrome } from '../../../app/pentacle/session/[streamId]';
import { useTranscriptExtendedSelection } from '../../hooks/useTranscriptExtendedSelection';
import { mergeThreadTimelinePages, threadEntryBody, threadEntryPresentation, type ThreadTimeline } from '../../services/threadLedger';
import type { ThreadMessageView } from './ThreadBrowser';
import type { ThreadTurn } from '../../services/threadTurnPresentation';

type ThreadRow = PentacleTranscriptItem & {
  threadSourcePointer?: Readonly<Record<string, unknown>>;
  threadRequestId?: string;
  replyToInputId?: string;
  notice?: string;
};

/** Adapt thread records to the same chat UI without opening a session transport. */
export function ThreadTranscript({ messages, pages, onLoadEarlier, loadingEarlier = false, chrome, intents = [], recovery, readOnly,
  draft, onDraftChange, onSend, canSend }: {
  draft: string;
  onDraftChange?: (text: string) => void;
  onSend?: (text: string, onConsumed?: () => void) => void;
  canSend: boolean;
  readOnly?: boolean;
  messages: readonly ThreadMessageView[];
  intents?: readonly ThreadTurn[];
  recovery?: React.ReactNode;
  pages?: readonly ThreadTimeline[];
  loadingEarlier?: boolean;
  onLoadEarlier?: (cursor: unknown) => void;
  chrome: HostChrome;
}) {
  const visible = useMemo<ThreadMessageView[]>(() => {
    const timeline = pages ? mergeThreadTimelinePages(pages).map((entry) => {
      const body = threadEntryBody(entry);
      const presentation = threadEntryPresentation(entry);
      return {
        id: JSON.stringify([entry.subject_kind, entry.subject_id, entry.subject_stream]),
        text: body.sourceMissing ? entry.opening_words : body.text,
        kind: presentation === 'activity' ? 'event' as const : presentation,
        label: body.sourceMissing ? 'Source unavailable' : !body.full && presentation !== 'activity' ? 'Preview' : undefined,
        author: entry.author,
        timestamp: entry.happened_at,
        source: entry.pointer,
        requestId: entry.request_id,
      };
    }) : messages;
    const presentInputs = new Set(timeline.filter((row) => row.kind === 'input' && row.requestId).map((row) => row.requestId));
    const retired = new Set(intents.flatMap((entry) => entry.intent.retryOf ? [entry.intent.retryOf] : []));
    const local = intents.filter((entry) => entry.kind === 'thread_intent')
      .filter((entry) => entry.transportStarted && !entry.refusalCode && !retired.has(entry.intent.requestId)
        && (entry.intent.protocol === 'composite_v2' || !entry.state || entry.state === 'admitted' || entry.state === 'delivered')
        && !presentInputs.has(entry.intent.requestId))
      .map((entry) => ({
      id: `local-thread-intent-${entry.intent.requestId}`, text: entry.intent.input, kind: 'input' as const,
      timestamp: Number.isFinite(new Date(entry.createdAt).getTime()) ? new Date(entry.createdAt).toISOString() : undefined,
      author: 'You', requestId: entry.intent.requestId, localIntent: true,
    }));
    return [...timeline, ...local];
  }, [messages, pages, intents]);
  const scroll = useChatScroll();
  const timeZone = useChatTimeZone();
  const rows = useMemo<ThreadRow[]>(() => {
    // Match a reply only to an unambiguous server input. Pairing is internal.
    const inputs = new Map<string, string | null>();
    for (const row of visible) {
      if (row.kind !== 'input' || !row.requestId || row.localIntent) continue;
      inputs.set(row.requestId, inputs.has(row.requestId) ? null : row.id);
    }
    let lastMinute: number | undefined;
    return visible.map<ThreadRow>((message) => {
      const minute = message.timestamp ? Math.floor(Date.parse(message.timestamp) / 60000) : NaN;
      const timestampLabel = Number.isFinite(minute) && lastMinute !== minute ? answerClock(message.timestamp) : '';
      if (Number.isFinite(minute)) lastMinute = minute;
      const input = message.kind === 'input';
      const event = message.kind === 'event';
      return {
        id: message.id, timestamp: message.timestamp, timestampLabel,
        label: message.author || (event ? 'Thread event' : 'Unknown'),
        tone: input ? 'user' : event ? 'system' : 'assistant', provider: '', source: 'thread-timeline',
        threadSourcePointer: message.source, threadRequestId: message.requestId,
        replyToInputId: message.kind === 'reply' && message.requestId ? inputs.get(message.requestId) ?? undefined : undefined,
        notice: message.label, text: message.text, kind: input ? 'USER' : event ? 'SYSTEM' : 'ASSIST',
        isUser: input, eventCase: input ? 'user-message' : event ? 'unknown' : 'assistant-message',
        displayRule: input ? 'bubble:user' : event ? 'activity:system' : 'bubble:assistant',
      };
    }).reverse();
  }, [visible, timeZone]);
  const selectionRows = useMemo(() => Platform.OS === 'ios' ? transcriptSelectionRows(rows) : [], [rows]);
  const selection = useTranscriptExtendedSelection(selectionRows);
  const nextKey = pages?.at(-1)?.next_key ?? null;
  return (
    <ChatSurface
      chrome={chrome}
      scroll={scroll}
      transcriptData={rows}
      extendedSelection={selection}
      loadingEarlier={loadingEarlier}
      bottomContent={recovery ? <>{recovery}</> : null}
      renderTranscriptItem={({ item, index }) => (
        <ChatMessageRow
          item={item}
          chrome={chrome}
          notice={rows[index].notice}
          selectionRowPosition={rows.length - 1 - index}
          onCopy={async ({ text }) => { await Clipboard.setStringAsync(text); }}
        />
      )}
      renderTranscriptFooter={nextKey !== null && onLoadEarlier
        ? <LoadEarlierButton chrome={chrome} loading={loadingEarlier} onPress={() => onLoadEarlier(nextKey)} />
        : null}
      composer={readOnly ? null : {
        host: chrome.title,
        draft: { value: draft, onChange: (text) => onDraftChange?.(text) },
        disabled: !onDraftChange,
        submissionDisabled: !canSend || !onSend,
        refocusToken: 0,
        onFocus: selection.clear,
        onSend: async (text, _attachments, _thumbs, _upload, onAdmitted) => onSend?.(text, () => {
          onAdmitted?.();
          scroll.jumpToLatest();
        }),
        onError: (message) => Alert.alert(message),
      }}
    />
  );
}
