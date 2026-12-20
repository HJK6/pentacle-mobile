import React, { useMemo } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { PentacleTranscriptItem } from 'pentacle-chat-core';
import { TranscriptRow, transcriptSelectionRows, type HostChrome } from '../../../app/pentacle/session/[streamId]';
import { TranscriptSelectionHost } from '../MessageSelectableText';
import { useTranscriptExtendedSelection } from '../../hooks/useTranscriptExtendedSelection';
import { mergeThreadTimelinePages, type ThreadTimeline } from '../../services/threadLedger';
import type { ThreadMessageView } from './ThreadBrowser';

/** Fixture-fed presentation only. This component never fetches a session or sends. */
export function ThreadTranscript({ messages, pages, onLoadEarlier, chrome }: {
  messages: readonly ThreadMessageView[];
  pages?: readonly ThreadTimeline[];
  onLoadEarlier?: (cursor: unknown) => void;
  chrome: HostChrome;
}) {
  const visible = useMemo(() => pages ? mergeThreadTimelinePages(pages).map((entry) => ({
    id: entry.id, text: entry.text,
    kind: entry.kind === 'operator_message' || entry.kind === 'direct_message' ? 'input' as const : entry.kind === 'direct_reply' || (entry.kind === 'publication' && entry.entryKind === 'publication') ? 'reply' as const : 'event' as const,
    label: entry.sourceMissing ? 'Source unavailable' : !entry.fullText && (entry.kind === 'operator_message' || entry.kind === 'direct_message' || entry.kind === 'direct_reply' || (entry.kind === 'publication' && entry.entryKind === 'publication')) ? 'Preview' : undefined,
  })) : messages, [messages, pages]);
  const rows = useMemo<PentacleTranscriptItem[]>(() => [...visible].reverse().map((message) => ({
    id: message.id, timestampLabel: '', label: message.kind === 'input' ? 'You' : message.kind === 'event' ? 'Thread event' : 'Assistant',
    tone: message.kind === 'input' ? 'user' : message.kind === 'event' ? 'system' : 'assistant', provider: '', source: 'thread-timeline',
    text: message.text, kind: message.kind === 'input' ? 'USER' : message.kind === 'event' ? 'SYSTEM' : 'ASSIST',
    isUser: message.kind === 'input', eventCase: message.kind === 'input' ? 'user-message' : message.kind === 'event' ? 'unknown' : 'assistant-message',
    displayRule: message.kind === 'input' ? 'bubble:user' : message.kind === 'event' ? 'activity:system' : 'bubble:assistant',
  })), [visible]);
  const selectionRows = useMemo(() => transcriptSelectionRows(rows, true), [rows]);
  const selection = useTranscriptExtendedSelection(selectionRows);
  const nextKey = pages?.at(-1)?.nextKey ?? null;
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
