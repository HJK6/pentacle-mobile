import React, { useMemo } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { PentacleTranscriptItem } from 'pentacle-chat-core';
import { TranscriptRow, transcriptSelectionRows, type HostChrome } from '../../../app/pentacle/session/[streamId]';
import { TranscriptSelectionHost } from '../MessageSelectableText';
import { useTranscriptExtendedSelection } from '../../hooks/useTranscriptExtendedSelection';
import { mergeThreadTimelinePages, threadEntryBody, threadEntryPresentation, type ThreadTimeline } from '../../services/threadLedger';
import type { ThreadMessageView } from './ThreadBrowser';
import type { ThreadIntentEntry } from '../../services/outboxStore';
import { threadIntentStatus } from '../../services/threadTurnPresentation';

/** Fixture-fed presentation only. This component never fetches a session or sends. */
export function ThreadTranscript({ messages, pages, onLoadEarlier, chrome, intents = [] }: {
  messages: readonly ThreadMessageView[];
  intents?: readonly ThreadIntentEntry[];
  pages?: readonly ThreadTimeline[];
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
    const local = intents.filter((entry) => !presentInputs.has(entry.intent.requestId)).map((entry) => ({
      id: `local-thread-intent-${entry.intent.requestId}`, text: entry.intent.input, kind: 'input' as const,
      author: 'You', requestId: entry.intent.requestId,
    }));
    return [...timeline, ...local];
  }, [messages, pages, intents]);
  const turnNumbers = useMemo(() => new Map(intents.map((entry, index) => [entry.intent.requestId, index + 1])), [intents]);
  const turnStates = useMemo(() => new Map(intents.map((entry) => [entry.intent.requestId, threadIntentStatus(entry)])), [intents]);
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
    const correlation = number && message.kind === 'input' ? `Message ${number} · ${state}` : number && message.kind === 'reply' ? `Reply to message ${number}` : undefined;
    return [message.id, [message.label, correlation].filter(Boolean).join(' · ')];
  })), [visible, turnNumbers, turnStates]);
  return <TranscriptSelectionHost style={{ flex: 1 }} clearRequest={selection.clearRequest} onExtendedSelection={selection.onExtendedSelection} onExtendedSelectionCopy={selection.onExtendedSelectionCopy}>
    <FlatList
      accessibilityLabel="Thread history"
      data={rows}
      inverted
      keyExtractor={(item) => item.id}
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
      renderItem={({ item, index }) => <View>
        {labels.get(item.id) ? <Text style={{ color: chrome.accent }}>{labels.get(item.id)}</Text> : null}
        <TranscriptRow item={item} literalText chrome={chrome} selectionRowPosition={rows.length - 1 - index} onCopy={async ({ text }) => { await Clipboard.setStringAsync(text); }} />
      </View>}
      ListFooterComponent={nextKey !== null && onLoadEarlier ? <Pressable accessibilityRole="button" onPress={() => onLoadEarlier(nextKey)}><Text style={{ color: chrome.accent }}>Load earlier messages</Text></Pressable> : null}
    />
  </TranscriptSelectionHost>;
}
