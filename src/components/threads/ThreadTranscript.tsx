import React, { useMemo } from 'react';
import { FlatList, Text, View } from 'react-native';
import { LoadEarlierButton } from '../LoadEarlierButton';
import * as Clipboard from 'expo-clipboard';
import type { PentacleTranscriptItem } from 'pentacle-chat-core';
import { TranscriptRow, transcriptSelectionRows, type HostChrome } from '../../../app/pentacle/session/[streamId]';
import { TranscriptSelectionHost } from '../MessageSelectableText';
import { useTranscriptExtendedSelection } from '../../hooks/useTranscriptExtendedSelection';
import { mergeThreadTimelinePages, threadEntryBody, threadEntryPresentation, type ThreadTimeline } from '../../services/threadLedger';
import type { ThreadMessageView } from './ThreadBrowser';
import { threadIntentStatus, type ThreadTurn } from '../../services/threadTurnPresentation';

/** Fixture-fed presentation only. This component never fetches a session or sends. */
export function ThreadTranscript({ messages, pages, onLoadEarlier, loadingEarlier = false, chrome, intents = [], recovery }: {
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
      author: 'You', requestId: entry.intent.requestId, localIntent: true,
    }));
    return [...timeline, ...local];
  }, [messages, pages, intents]);
  const turnNumbers = useMemo(() => {
    const inputCounts = new Map<string, number>();
    for (const row of visible) if (row.kind === 'input' && row.requestId) inputCounts.set(row.requestId, (inputCounts.get(row.requestId) ?? 0) + 1);
    const numbers = new Map<string, number>();
    intents.forEach((entry, index) => { if (inputCounts.get(entry.intent.requestId) === 1) numbers.set(entry.intent.requestId, index + 1); });
    let next = intents.length + 1;
    for (const row of visible) if (row.kind === 'input' && row.requestId && inputCounts.get(row.requestId) === 1 && !numbers.has(row.requestId)) numbers.set(row.requestId, next++);
    return numbers;
  }, [intents, visible]);
  const turnStates = useMemo(() => new Map(intents.map((entry) => [entry.intent.requestId, threadIntentStatus(entry)])), [intents]);
  const authoritativeInputs = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of visible) if (row.kind === 'input' && row.requestId && !row.localIntent) counts.set(row.requestId, (counts.get(row.requestId) ?? 0) + 1);
    return counts;
  }, [visible]);

  const rows = useMemo<(PentacleTranscriptItem & { threadSourcePointer?: Readonly<Record<string, unknown>> })[]>(() => [...visible].reverse().map((message) => ({
    id: message.id, timestampLabel: '', label: message.author || (message.kind === 'event' ? 'Thread event' : 'Unknown'),
    tone: message.kind === 'input' ? 'user' : message.kind === 'event' ? 'system' : 'assistant', provider: '', source: 'thread-timeline',
    threadSourcePointer: message.source, text: message.text, kind: message.kind === 'input' ? 'USER' : message.kind === 'event' ? 'SYSTEM' : 'ASSIST',
    isUser: message.kind === 'input', eventCase: message.kind === 'input' ? 'user-message' : message.kind === 'event' ? 'unknown' : 'assistant-message',
    displayRule: message.kind === 'input' ? 'bubble:user' : message.kind === 'event' ? 'activity:system' : 'bubble:assistant',
  })), [visible]);
  const selectionRows = useMemo(() => transcriptSelectionRows(rows, true), [rows]);
  const selection = useTranscriptExtendedSelection(selectionRows);
  const nextKey = pages?.at(-1)?.next_key ?? null;
  const labels = useMemo(() => new Map(visible.map((message) => {
    const number = message.requestId ? turnNumbers.get(message.requestId) : undefined;
    const state = message.requestId ? turnStates.get(message.requestId) : undefined;
    const correlation = number && message.kind === 'input' ? state ? `Message ${number} · ${state}` : `Message ${number}` : number && message.kind === 'reply' && message.requestId && authoritativeInputs.get(message.requestId) === 1 ? `Reply to message ${number}` : undefined;
    return [message.id, [message.label, correlation].filter(Boolean).join(' · ')];
  })), [visible, turnNumbers, turnStates, authoritativeInputs]);
  return <TranscriptSelectionHost style={{ flex: 1 }} clearRequest={selection.clearRequest} onExtendedSelection={selection.onExtendedSelection} onExtendedSelectionCopy={selection.onExtendedSelectionCopy}>
    <FlatList
      accessibilityLabel="Thread history"
      ListHeaderComponent={recovery ? <View style={{ paddingHorizontal: 14 }}>{recovery}</View> : null}
      data={rows}
      inverted
      keyExtractor={(item) => item.id}
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
      renderItem={({ item, index }) => <View>
        {labels.get(item.id) ? <Text style={{ color: chrome.accent }}>{labels.get(item.id)}</Text> : null}
        <TranscriptRow item={item} literalText chrome={chrome} selectionRowPosition={rows.length - 1 - index} onCopy={async ({ text }) => { await Clipboard.setStringAsync(text); }} />
      </View>}
      ListFooterComponent={nextKey !== null && onLoadEarlier ? <LoadEarlierButton chrome={chrome} loading={loadingEarlier} onPress={() => onLoadEarlier(nextKey)} /> : null}
    />
  </TranscriptSelectionHost>;
}
