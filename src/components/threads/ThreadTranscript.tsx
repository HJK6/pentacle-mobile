import React, { useMemo } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { PentacleTranscriptItem } from 'pentacle-chat-core';
import { TranscriptRow, transcriptSelectionRows, type HostChrome } from '../../../app/pentacle/session/[streamId]';
import { TranscriptSelectionHost } from '../MessageSelectableText';
import { useTranscriptExtendedSelection } from '../../hooks/useTranscriptExtendedSelection';
import { mergeThreadTimelinePages, threadEntryBody, threadEntryPresentation, type ThreadTimeline } from '../../services/threadLedger';
import type { ThreadMessageView } from './ThreadBrowser';

/** Fixture-fed presentation only. This component never fetches a session or sends. */
export function ThreadTranscript({ messages, pages, onLoadEarlier, chrome }: {
  messages: readonly ThreadMessageView[];
  pages?: readonly ThreadTimeline[];
  onLoadEarlier?: (cursor: unknown) => void;
  chrome: HostChrome;
}) {
  const visible = useMemo(() => pages ? mergeThreadTimelinePages(pages).map((entry) => {
    const body = threadEntryBody(entry);
    const presentation = threadEntryPresentation(entry);
    return {
      id: JSON.stringify([entry.subject_kind, entry.subject_id, entry.subject_stream]),
      text: body.sourceMissing ? entry.opening_words : body.text,
      kind: presentation === 'activity' ? 'event' as const : presentation,
      label: body.sourceMissing ? 'Source unavailable' : !body.full && presentation !== 'activity' ? 'Preview' : undefined,
      author: entry.author,
      source: entry.pointer,
    };
  }) : messages, [messages, pages]);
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
  const labels = useMemo(() => new Map(visible.map((message) => [message.id, message.label])), [visible]);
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
