import { parseDashboardLinkEvent, threadMedia, type ThreadMedia } from 'pentacle-chat-core';
import type { ThreadMediaDraft } from '../../services/threadSendProtocol';
import React, { useMemo, useState } from 'react';
import { Alert, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { designDashboardHref } from '../../features/dashboards/designEmbed';
import useFluidWorkingSeconds from '../../hooks/useFluidWorkingSeconds';
import { useChatTimeZone } from '../../services/chatTimeZone';
import { ImageViewerModal } from '../ImageViewerModal';
import { createImageGallery, type ImageGallery } from '../../services/imageGallery';
import { LoadEarlierButton } from '../LoadEarlierButton';
import * as Clipboard from 'expo-clipboard';
import type { PentacleTranscriptItem } from 'pentacle-chat-core';
import { ChatSurface, ChatMessageRow, WorkingIndicatorRow, useChatScroll, transcriptSelectionRows, answerClock, type HostChrome } from '../../../app/pentacle/session/[streamId]';
import { useTranscriptExtendedSelection } from '../../hooks/useTranscriptExtendedSelection';
import { mergeThreadTimelinePages, threadEntryBody, threadEntryPresentation, type ThreadTimeline, type ThreadTimelineEntry } from '../../services/threadLedger';
import type { ThreadMessageView } from './ThreadBrowser';
import { useThreadSourceNavigation, sourceIdentity, type ThreadSourceNavigation } from './threadSourceNavigation';
import { orderTranscriptRows } from '../../services/transcriptOrdering';
import { threadTurnAccepted, threadTurnWorking, type ThreadTurn } from '../../services/threadTurnPresentation';
import { useVoiceDelivery, voiceTakeRow, voiceTakeRowId, type VoiceTake } from '../../services/voiceDelivery';
import { voiceRecorder } from '../../services/voiceRecordingEngine';
import { isThreadVoiceRequestId, threadInputRowId, threadVoiceRequestId } from '../../services/threadSendProtocol';

const inputKey = threadInputRowId;
const NO_THREAD_TAKES: readonly VoiceTake[] = [];

type ThreadRow = PentacleTranscriptItem & {
  threadSourcePointer?: Readonly<Record<string, unknown>>;
  threadRequestId?: string;
  replyToInputId?: string;
  notice?: string;
};

function visibleMedia(entry: unknown): ThreadMedia {
  try { return threadMedia(entry as ThreadMedia); } catch { return {}; }
}

function conversationActivity(entry: ThreadTimelineEntry, seenLeadEvents: Set<string>, text: string): string | undefined {
  const source = entry.pointer.thread_id;
  if (entry.detail === 'opened') return entry.source_missing ? 'Thread opened' : undefined;
  if (entry.detail === 'lead_set') {
    // The registry formats replacement previews with the prior binding. This
    // labels a change even when its earlier assignment page is still unloaded.
    const changed = (typeof source === 'string' && seenLeadEvents.has(source))
      || /^\S+ @ \S+ replaces /.test(entry.opening_words);
    if (typeof source === 'string') seenLeadEvents.add(source);
    if (changed) return 'Thread lead changed';
    return entry.source_missing ? 'Thread lead updated' : undefined;
  }
  if (entry.detail === 'lead_cleared') {
    if (typeof source === 'string') seenLeadEvents.add(source);
    return 'Thread lead removed';
  }
  return text;
}

/** Adapt thread records to the same chat UI without opening a session transport. */
export function ThreadTranscript({ threadId, messages, pages, coveredConfirmed, onLoadEarlier, loadingEarlier = false, chrome, intents = [], recovery, readOnly, sourceDetail, sourceNavigation, conversationVisible = true,
  draft, onDraftChange, onSend, mediaDraft, canSend }: {
  threadId?: string;
  conversationVisible?: boolean;
  draft: string;
  onDraftChange?: (text: string) => void;
  onSend?: (text: string, onConsumed?: () => void, media?: ThreadMedia) => void;
  mediaDraft?: ThreadMediaDraft;
  canSend: boolean;
  readOnly?: boolean;
  sourceDetail?: boolean;
  sourceNavigation?: ThreadSourceNavigation;
  messages: readonly ThreadMessageView[];
  intents?: readonly ThreadTurn[];
  recovery?: React.ReactNode;
  pages?: readonly ThreadTimeline[];
  coveredConfirmed?: ReadonlySet<string>;
  loadingEarlier?: boolean;
  onLoadEarlier?: (cursor: unknown) => void;
  chrome: HostChrome;
}) {
  const router = useRouter();
  const voice = useVoiceDelivery();
  const retainedTakes = useMemo(() => {
    if (readOnly || !threadId) return NO_THREAD_TAKES;
    const takes = voice.takes.filter(take => take.threadId === threadId && voiceRecorder.isOwnedByCurrentScope(take.recordingId));
    return takes.length ? takes : NO_THREAD_TAKES;
  }, [voice, threadId, readOnly]);
  const visible = useMemo<ThreadMessageView[]>(() => {
    const seenLeadEvents = new Set<string>();
    const timeline = pages ? mergeThreadTimelinePages(pages).flatMap<ThreadMessageView>((entry) => {
      const body = threadEntryBody(entry);
      const presentation = threadEntryPresentation(entry);
      const sourceText = body.sourceMissing ? entry.opening_words : body.text;
      const text = !readOnly && entry.subject_kind === 'thread_event' && entry.entry_kind === 'thread_event'
        ? conversationActivity(entry, seenLeadEvents, sourceText) : sourceText;
      if (text === undefined) return [];
      const dashboardLink = presentation === 'reply' && body.full && !body.sourceMissing
        ? parseDashboardLinkEvent({ raw: { dashboard_link: entry.dashboard_link } }) : null;
      return [{
        id: JSON.stringify([entry.subject_kind, entry.subject_id, entry.subject_stream]),
        text,
        kind: presentation === 'activity' ? 'event' as const : presentation,
        label: body.sourceMissing ? 'Source unavailable' : !body.full && presentation !== 'activity' ? 'Preview' : undefined,
        author: entry.author,
        timestamp: entry.happened_at,
        source: entry.pointer,
        sourceKey: body.full && !body.sourceMissing ? sourceIdentity(entry) : undefined,
        requestId: entry.request_id,
        ...((!readOnly || sourceDetail) && presentation === 'input' && body.full && !body.sourceMissing && visibleMedia(entry)),
        ...(dashboardLink && { dashboardLink, ...visibleMedia(entry) }),
      }];
    }) : messages;
    const inputCounts = new Map<string, number>();
    for (const row of timeline) if (row.kind === 'input' && row.requestId)
      inputCounts.set(row.requestId, (inputCounts.get(row.requestId) ?? 0) + 1);
    const retired = new Set(intents.flatMap((entry) => entry.intent.retryOf ? [entry.intent.retryOf] : []));
    // A successful newest-page request started after confirmation covers the
    // saved input. Until then keep one local row at the end of the chat.
    // Older continuations only retire a local row by its exact saved identity.
    const pending = intents.filter((entry) => entry.kind === 'thread_intent')
      .filter((entry) => entry.transportStarted && !entry.refusalCode && !retired.has(entry.intent.requestId)
        && (!isThreadVoiceRequestId(entry.intent.requestId) || !!entry.state)
        && (entry.intent.protocol === 'composite_v2' || !entry.state || entry.state === 'admitted' || entry.state === 'delivered')
        && !inputCounts.has(entry.intent.requestId)
        && !(threadTurnAccepted(entry) && coveredConfirmed?.has(entry.intent.requestId)));
    // Place untimed confirmed placeholders after every timestamped row so
    // an older unresolved send cannot pull a later saved reply past them.
    const local = [...pending.filter(entry => !threadTurnAccepted(entry)), ...pending.filter(threadTurnAccepted)]
      .map((entry) => ({
      ...threadMedia(entry.intent),
      id: inputKey(entry.intent.requestId), text: entry.intent.input, kind: 'input' as const,
      timestamp: !threadTurnAccepted(entry) && Number.isFinite(new Date(entry.createdAt).getTime()) ? new Date(entry.createdAt).toISOString() : undefined,
      author: 'You', requestId: entry.intent.requestId, localIntent: true,
    }));
    // The durable echo replaces the local bubble without changing its list key.
    return [...timeline.map(row => row.kind === 'input' && row.requestId && inputCounts.get(row.requestId) === 1
      ? { ...row, id: inputKey(row.requestId) } : row), ...local];
  }, [messages, pages, coveredConfirmed, intents, readOnly, sourceDetail]);
  const working = readOnly ? [] : intents.filter(threadTurnWorking);
  const oldest = working[0];
  const scroll = useChatScroll();
  const timeZone = useChatTimeZone();
  const rows = useMemo<ThreadRow[]>(() => {
    // Match a reply only to an unambiguous server input. Pairing is internal.
    const inputs = new Map<string, string | null>();
    for (const row of visible) {
      if (row.kind !== 'input' || !row.requestId || row.localIntent) continue;
      inputs.set(row.requestId, inputs.has(row.requestId) ? null : row.id);
    }
    const adapted = visible.map<ThreadRow>((message) => {
      const input = message.kind === 'input';
      const event = message.kind === 'event';
      return {
        id: message.id, timestamp: message.timestamp, timestampLabel: '',
        label: message.author || (event ? 'Thread event' : 'Unknown'),
        tone: input ? 'user' : event ? 'system' : 'assistant', provider: '', source: 'thread-timeline',
        threadSourcePointer: message.source, threadRequestId: message.requestId,
        replyToInputId: message.kind === 'reply' && message.requestId ? inputs.get(message.requestId) ?? undefined : undefined,
        ...(message.attachments && {attachments: [...message.attachments]}), ...(message.voice && {voice: message.voice}),
        ...(message.dashboardLink && { dashboardLink: message.dashboardLink }),
        notice: message.label, text: message.text, kind: input ? 'USER' : event ? 'SYSTEM' : 'ASSIST',
        isUser: input, eventCase: input ? 'user-message' : event ? 'unknown' : 'assistant-message',
        displayRule: input ? 'bubble:user' : event ? 'activity:system' : 'bubble:assistant',
      };
    });
    for (const take of retainedTakes) {
      const requestId = threadVoiceRequestId(take.recordingId);
      const row: ThreadRow = { ...voiceTakeRow(take), timestampLabel: '', threadRequestId: requestId };
      const match = adapted.findIndex(item => item.id === voiceTakeRowId(take));
      if (match >= 0) {
        const matched = adapted[match];
        // Preserve the saved source and the untimed confirmed placeholder while
        // the common voice row owns presentation during audio cleanup.
        adapted[match] = { ...row, timestamp: matched.timestamp, threadSourcePointer: matched.threadSourcePointer };
      } else if (!coveredConfirmed?.has(requestId)) adapted.push(row);
    }
    const ordered = orderTranscriptRows(adapted, undefined, true);
    let lastMinute: number | undefined;
    for (let index = ordered.length - 1; index >= 0; index--) {
      const row = ordered[index];
      const minute = Math.floor(Date.parse(row.timestamp ?? '') / 60000);
      if (Number.isFinite(minute)) {
        if (lastMinute !== minute) row.timestampLabel = answerClock(row.timestamp);
        lastMinute = minute;
      }
    }
    return ordered;
  }, [visible, retainedTakes, coveredConfirmed, timeZone]);
  const sourceRows = useMemo(() => new Map(visible.flatMap(row => row.sourceKey ? [[row.sourceKey, row.id] as const] : [])), [visible]);
  const sourceAdapter = useThreadSourceNavigation(sourceNavigation, sourceRows, rows, scroll.transcriptRef, scroll.setAtBottom);
  const viewability = useMemo(() => ({ viewAreaCoveragePercentThreshold: 20 }), []);
  const selectionRows = useMemo(() => Platform.OS === 'ios' ? transcriptSelectionRows(rows) : [], [rows]);
  const selection = useTranscriptExtendedSelection(selectionRows);
  const nextKey = pages?.at(-1)?.next_key ?? null;
  const [gallery, setGallery] = useState<ImageGallery | null>(null);
  // Drop the snapshot if an authorized row disappears on refresh.
  const visibleGallery = gallery && gallery.images.every(image =>
    rows.some(row => row.id === image.rowId && row.attachments?.[image.attachmentIndex]?.key === image.attachment.key));
  return (<>
    <ChatSurface
      chrome={chrome}
      scroll={scroll}
      transcriptData={rows}
      extendedSelection={selection}
      loadingEarlier={loadingEarlier}
      onOffset={sourceAdapter.onOffset}
      onViewableItemsChanged={sourceAdapter.onViewable}
      viewabilityConfig={viewability}
      onExactIndexFailure={sourceNavigation ? sourceAdapter.onIndexFailure : undefined}
      bottomContent={recovery ? <>{recovery}</> : null}
      renderTranscriptItem={({ item, index }) => (
        <ChatMessageRow
          item={item}
          chrome={chrome}
          readOnly={readOnly}
          notice={rows[index].notice}
          statusMarkers={sourceAdapter.markers.get(item.id)}
          sourceHighlighted={sourceAdapter.highlighted === item.id}
          onPressAttachment={(_uri, position) => setGallery(createImageGallery(rows, item.id, position))}
          onOpenDesign={(target) => router.push(designDashboardHref(target))}
          selectionRowPosition={rows.length - 1 - index}
          onCopy={async ({ text }) => { await Clipboard.setStringAsync(text); }}
        />
      )}
      renderTranscriptFooter={nextKey !== null && onLoadEarlier
        ? <LoadEarlierButton chrome={chrome} loading={loadingEarlier} onPress={() => onLoadEarlier(nextKey)} />
        : null}
      composer={readOnly ? null : {
        host: chrome.title, mediaDraft, conversationVisible,
        ...(threadId ? { threadVoiceDestination: { threadId, ...(typeof mediaDraft?.target === 'object' ? { closedDecision: mediaDraft.target } : {}) } } : {}),
        draft: { value: draft, onChange: (text) => onDraftChange?.(text) },
        disabled: !onDraftChange,
        submissionDisabled: !canSend || !onSend,
        refocusToken: 0,
        onFocus: selection.clear,
        onSend: async (text, _attachments, _thumbs, _upload, onAdmitted, media) => onSend?.(text, () => {
          onAdmitted?.();
          scroll.jumpToLatest();
        }, media),
        onError: (message) => Alert.alert(message),
      }}
    >
      {oldest ? <ThreadTimer key={oldest.intent.requestId} chrome={chrome} count={working.length}
        startedAt={oldest.kind === 'remote' ? undefined : oldest.createdAt} /> : null}
    </ChatSurface>
    {visibleGallery ? <ImageViewerModal gallery={gallery} onClose={() => setGallery(null)} /> : null}
  </>);
}

// Tick only the dock. Remote pending records have no clock, so time from first observation.
function ThreadTimer({ chrome, count, startedAt }: { chrome: HostChrome; count: number; startedAt?: number }) {
  const [start] = useState(() => startedAt ?? Date.now());
  const [elapsed] = useState(() => Math.max(0, Math.floor((Date.now() - start) / 1000)));
  const seconds = useFluidWorkingSeconds(elapsed, start);
  return <WorkingIndicatorRow chrome={chrome} pendingCount={count} elapsedSeconds={seconds} />;
}
