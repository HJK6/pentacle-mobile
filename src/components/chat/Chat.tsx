import { outboxStore } from '../../services/outboxStore';
import { VideoSendRows, videoDetails } from '../VideoSendRows';
import { recordingRefusal, recordingStays, sendVideo, videoOffer, type VideoDestination } from '../../services/operatorVideoSend';
import { ONE_VIDEO, VIDEO_FORMAT } from '../../services/operatorVideoUpload';
import { hasChatVideo, sameChatVideo } from 'pentacle-chat-core';
import { openExistingThread } from '../../services/threadNavigation';
import { OriginContext, ThreadOriginRow, type Quote } from './ThreadOriginRow';
import { createRowPlaces } from './rowPlaces';
import { SummarizedMessage, SummaryPoints, SummaryScrollContext, useHeldTop, useSummaryScroll } from './MessageSummary';
import { FactLine, RecordRow, factLine } from '../threads/ThreadStatusViews';
import { StillFilingCards, ThreadFilingCards, filingRows, savedFilings, type FilingTarget, type RowFilings } from '../threads/ThreadFilingCards';
import { useThreadLabels } from './useThreadLabels';
import { useThreadReply } from './useThreadReply';
import { DeliveryControls, PriorChatTexts, type Delivery } from './Delivery';
import { isLinkedMessage, useLinkedHistory, type LinkedHistorySource } from '../threads/useLinkedHistory';
import type { ThreadMessageView } from '../threads/ThreadBrowser';
import { threadReceipts, threadEchoSent, threadHistorySent, threadTurnAccepted, threadTurnWorking, type ThreadTurn } from '../../services/threadTurnPresentation';
import { registeredDraftKey, isThreadVoiceRequestId, threadInputRowId, threadVoiceRequestId } from '../../services/threadSendProtocol';
import type { VoiceTake } from '../../services/voiceDelivery';
import { sourceIdentity, EMPTY_SOURCE_ROWS, nativeSourceRows, useThreadSourceNavigation, type ChatMarker, type QuoteTarget, type ThreadSourceNavigation } from '../../../src/components/threads/threadSourceNavigation';
import { compareTimelineKeys, timelineEntryKey, mergeThreadTimelinePages, threadEntryBody, threadEntryPresentation, type ThreadTimeline, type ThreadTimelineEntry, type ThreadLead } from '../../../src/services/threadLedger';
import { markerKey, useFirstStatusWait, useThreadFactDisplay } from '../threads/useThreadFactDisplay';
import type { SavedAnswered, SavedItem, SavedLine, SavedRowParts } from '../../services/savedParts';
import { SavedPlace } from './SavedPlace';
import { savedThreads } from '../../services/savedThreads';
import { LoadEarlierButton, historyStyles } from '../../../src/components/LoadEarlierButton';
import InlineSecretViewCards from './InlineSecretViewCards';
import { messageLinkNodes, openMessageLink } from '../../../src/services/messageLinks';
import PhotoDiscardControl from '../../../src/components/PhotoDiscardControl';
import { selectSessionDetail, decodeThreadTimelineKey, QUESTION_SKIP_TEXT, workingElapsedSeconds, workingTurnStart, type ThreadTimelineKey } from 'pentacle-chat-core';
import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useId, useRef, useState } from 'react';
import { useChatTimeZone } from '../../../src/services/chatTimeZone';
import { useComposerDraft, draftText, draftRevision, savedDraftRevision, takeTypedDraft, submitSelection, unclaimedDraft, assetLeaving, restoreDraft, submitDraft, settleDraft } from '../../../src/services/composerDrafts';
import { consumeStagedAttachments, stagingGeneration, useMakingAttachment, useStagedAttachments } from '../../../src/services/composerAttachments';
import { countWaitingRows, getPentacleStreamState, holdPentacleChatRows, olderReadRoomIn, requestStatusLog, voiceTransportSnapshot, voiceOriginStatus } from '../../../src/services/pentacleStream';
import { presentEarlierLocalMessages } from '../../../src/services/coldOutboxPresentation';
import { selectSendNowVersion } from '../../../src/services/sendNowVersion';
import { HOME_ROUTE } from '../../../src/services/homeRoute';
import {
  ActivityIndicator,
  Alert,
  AccessibilityInfo,
  BackHandler,
  Animated,
  AppState,
  FlatList,
  Image,
  InteractionManager,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  type TextInput as TextInputInstance,
  type AppStateStatus,
  type ViewToken,
  useWindowDimensions,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as FileSystem from 'expo-file-system/legacy';
import { Stack } from 'expo-router';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import Svg, { Circle, Path } from 'react-native-svg';
import { useIsFocused } from '@react-navigation/native';
import { CHECKINS_UNREAD, isPromiseReceipt, usePromiseCheckins, withPromiseReceipts, type ThreadPromiseReceipt } from '../../../src/hooks/usePromiseCheckins';
import useTranscriptQuestionBackfill from '../../../src/hooks/useTranscriptQuestionBackfill';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScrollView as GestureScrollView } from 'react-native-gesture-handler';
import {
  Fonts,
  MACHINES,
  SCREEN_PAD,
  TOP_INSET,
  Tokens,
  type MachineName,
} from '../../../constants/Colors';
import { cosmic, getActiveTheme, PinnedTheme, reportViewerAccent, themedStyles, themedValue } from '../../../constants/themes';
import SourceMark from '../questions/SourceMark';
import ArcaneRingFrame from '../../../src/components/ArcaneRingFrame';
import Bevel from '../../../src/components/Bevel';
import LaneUpdateCard from '../../../src/components/lanes/LaneUpdateCard';
import ProviderTag from '../../../src/components/ProviderTag';
import Starfield from '../../../src/components/Starfield';
import StatusTag from '../../../src/components/StatusTag';
import { StatusOverlay } from '../../../src/components/SessionStatusCard';
import SendingIndicator from '../../../src/components/SendingIndicator';
import { SendFailedRow } from '../../../src/components/SendStatusRow';
import GlobalVoiceBar from '../../../src/components/voice/GlobalVoiceBar';
import HeaderVoiceMic from '../../../src/components/voice/HeaderVoiceMic';
import { compactHeaderLayout } from '../../../src/components/headerLayout';
import { useVoiceSurface, useVoiceBarVisible, useVoiceBarOccupiesComposer, useVoiceChatStart } from '../../../src/services/voicePresentation';
import { ASSISTANT_STREAM_ID, selectAssistantIdentity } from '../../../src/services/assistantIdentity';
import VoiceMessageStatus, { removeVoiceMessage } from '../../../src/components/voice/VoiceMessageStatus';
import { VoiceAnswersStatusNote, voiceAnswersItemCount } from '../../../src/components/questions/voice';
import { MicGlyph, VoiceRecordFace } from '../../../src/components/voice/VoiceGlyphs';
import { isDesignLink, parseDashboardLinkEvent, threadMedia, type ThreadMedia } from 'pentacle-chat-core';
import type { ThreadMediaDraft, RecordSend } from '../../../src/services/threadSendProtocol';
import { orderTranscriptRows, waitsForService } from '../../../src/services/transcriptOrdering';
import { failedSendLabel } from '../../../src/services/reconnectReplay';
import { uuid } from 'expo-modules-core';
import { uploadStagedAttachments } from '../../../src/services/attachmentUpload';
import { voiceRecorder } from '../../../src/services/voiceRecordingEngine';
import { OPENING_VOICE_ID, type ThreadVoiceDestination } from '../../../src/services/voiceTakeStore';
import VoiceRecordingOverlay from '../../../src/components/voice/VoiceRecordingOverlay';
import { formatDuration, PermissionDeniedError, CaptureUnsupportedError, type RecordingSnapshot } from '../../../src/services/voiceRecording';
import { voiceDelivery, useVoiceDelivery, voiceTakeRow, voiceTakeRowId, retryVoiceMessage } from '../../../src/services/voiceDelivery';

import { WandCastSendIcon } from '../../../src/components/SendGlyphs';
import ChatActionSheet from '../../../src/components/ChatActionSheet';
import { selectQuestionDeck, threadQuestionEntry } from '../questions/questionSelectors';
import { QuietRecap, RecapWords, ThreadRecapNote, recapWords } from '../threads/ThreadRecapNote';
import { StillQuestionCard } from '../questions/QuestionCardStill';
import { savedQuestionCard } from '../questions/savedQuestionCard';
import QuestionDeckCard, { CompletedQuestionCard, StillAnsweredCard, type CompletedQuestion, type ThreadDeck } from '../questions/QuestionDeckCard';
import { createQuestionCardStore, questionCardStore, useQuestionCardVisibility } from '../questions/questionCardStore';
import { ChatConfirmed } from './ChatConfirmed';
import { ReviewReturn } from '../questions/designAnswerReturn';
import { sameThreadQuestion, type OpenThreadQuestion } from '../../services/threadStatusContext';
import ConversationSelectionOverlay from '../../../src/components/ConversationSelectionOverlay';
import { conversationSelectionText } from '../../../src/utils/conversationSelectionText';
import { localizeInlineNodes } from '../../../src/utils/localizeInlineNodes';
import RenameChatModal from '../../../src/components/RenameChatModal';
import { AgentThreadHistoryModal, type AgentThreadHistoryTarget } from '../../../src/components/AgentThreadHistoryModal';
import { Spinner } from '../../../src/components/ArcaneAtoms';
import { ComposerStatusRow, WaitingForAgent } from '../threads/ThreadReplace';
import { AttachmentBubble } from '../../../src/components/AttachmentBubble';
import { threadFilmMedia } from '../../../src/services/chatFilm';
import { fileType, FILE_ATTACHMENT_MAX_BYTES, isImageAttachment } from '../../../src/services/fileAttachmentShare';
import { ImageViewerModal } from '../../../src/components/ImageViewerModal';
import { DashboardLinkPreview } from '../../../src/features/dashboards/DashboardLinkPreview';
import { catalogDashboardHref } from '../../../src/features/dashboards/catalogDashboard';
import { refreshDashboardCatalog, useInAppDashboard } from '../../../src/features/dashboards/dashboardCatalogStore';
import { designDashboardHref } from '../../../src/features/dashboards/designEmbed';
import { createImageGallery, type ImageGallery } from '../../../src/services/imageGallery';
import ReportViewerModal from '../../../src/components/ReportViewerModal';
import { listReports } from '../../../src/services/pentacleAssets';
import {
  pickImagesFromLibrary,
  pickImageFromFiles,
  filesPickerOffered,
  captureImageFromCamera,
  compressForUpload,
  ImageFileRefusedError,
  MediaTooLargeError,
  type ProcessedAsset,
} from '../../../src/services/imageCapture';
import {
  FILE_TYPE_REFUSED, formatFileSize, isDocumentAsset, MESSAGE_MAX_BYTES, messageBytes, messageLimitRefusal, operatorDocumentsEpoch, operatorDocumentsOffered,
  pendingDocumentAttachment, THREAD_DOCUMENT_REFUSED,
} from '../../../src/services/documentAttachments';
import { releaseRecording, releaseStagedDocument, removeRecordingFile } from '../../../src/services/stagedDocuments';
import {
  beginStagedUpload,
  settleUploadLeg,
  waitsForConnection,
  withRenderUris,
  type StagedUpload,
} from '../../../src/services/optimisticSendUnit';
import {
  fetchRenderAttachments, resolveImageAttachment,
  renderAttachmentsFromCache,
  renderAttachmentsWithLocalUris,
} from '../../../src/services/attachmentFetch';
import type { RenderAttachment } from '../../../src/types/renderAttachment';
import type { HarnessSendRequest } from '../../../src/utils/harnessRuntime';
import { transcriptOrderChunks } from '../../../src/utils/harnessTranscriptOrder';
import usePentacleToken from '../../../src/hooks/usePentacleToken';
import useFluidWorkingSeconds from '../../../src/hooks/useFluidWorkingSeconds';
import {
  consumeStreamOpenEntrySource,
  requestStreamEvents,
  requestFocusedPentacleLivenessProbe,
  registerFocusedPentacleStream,
  samePentacleConnectionSlice,
  selectOptimisticQuestionAnswerIdentities,
  selectPentacleConnectionSlice,
  selectStreamEventsLoadState,
  selectStreamSlice,
  sameStreamEventsLoadState,
  usePentacleStreamActions,
  usePentacleStreamSelectorWhen,
} from '../../../src/services/pentacleStream';
import * as pentacleStreamRuntime from '../../../src/services/pentacleStream';
import type { InterruptSendResult, PendingSessionClose, StreamOpenEntrySource } from '../../../src/services/pentacleStream';
import { isPentacleSessionSendEligible } from '../../../src/services/sessionInputReadiness';
import { useUserPreference } from '../../../src/services/userPreferences';
import { getAssistantRole, getHostTheme, getChatMachineName } from '../../../src/config/local';
import { interpretPentacleEvent, peekEventsForStream, invalidateSessionDetailCache, MAX_CHAT_ATTACHMENTS, SESSION_SENDING_VISIBLE_AFTER_MS, parsePeerAgentMessage, type ChatAttachment, type ChildAgent, type DesignTarget, type PentacleTranscriptItem } from 'pentacle-chat-core';
import PhoneAlarms from '../../../src/components/PhoneAlarms';
import { readMarkdownFence, splitFencedText, localizeUtcInText, parseMarkdown, parseInline, decodeMessageSummary, threadFactLabel, type MdInline, type MdBlock } from 'pentacle-chat-core';
import { stripClaudeExpandHint } from 'pentacle-chat-core';
import { MISSING_SESSION_REDIRECT_MS, shouldArmRedirectTimer } from '../../../src/services/sessionScreenRedirect';
import { autoscrollTelemetryReason, followingBottom, planScroll, queueBottomScroll } from '../../../src/services/sessionScreenScroll';
import { INITIAL_CHAT_FETCH_LIMIT } from '../../../src/services/chatLoadTuning';
import { newestReadPause, selectChatBehind } from '../../../src/services/chatRuns';
import { orderedDestination } from '../../../src/services/sendOrder';
import { createChatReaderHold, DRAG_RUN_OUT_WAIT_MS, JUMP_HOLD_MS } from '../../../src/services/chatReaderHold';
import { selectChatOpenLoadState, shouldPromoteChatOpenTranscript, shouldSelectChatOpenTranscript } from '../../../src/services/chatOpenLoadState';
import { acknowledgeChatRowNavigationIntent } from '../../../src/services/chatOpenNavigationIntent';
import {
  markChatOpenFirstAuthoritativeRowMounted,
  markChatOpenShellLayoutCommitted,
} from '../../../src/services/chatOpenPaintSignals';
import { emitBucketCostOpenSettle } from '../../../src/services/bucketCostSampleSignals';
import {
  buildDurableQuestionResolution,
  buildDurableQuestionAnswerText,
  agentQuestionMatchesSessionQuestion,
  agentQuestionSurfaceStreamId,
  durableQuestionCardModel,
  isTypedQuestionModel,
  durableQuestionDisplaySelections,
  fullyCoveredOptimisticQuestionNotificationIds,
  isAgentQuestionNotification,
  isOpenAgentQuestionNotification,
  isSecretViewQuestionNotification,
  inlineSecretViewForChat,
  terminalAgentQuestionMatchesSessionQuestion,
  type DurableQuestionCardModel,
  type DurableQuestionItemModel,
  type InlineSecretView,
} from '../../../src/services/agentQuestionNotifications';
import { handleChatCopy, type ChatCopyKind } from '../../../src/utils/chatCopy';
import MessageSelectableText, { MessageSelectionOrder, MessageTextRow, StillPart, TranscriptSelectionHost, messageTextRuns, proseGroupRuns } from '../../../src/components/MessageSelectableText';
import { useTranscriptExtendedSelection } from '../../../src/hooks/useTranscriptExtendedSelection';
import type { MessageTextRun } from '../../../modules/pentacle-message-text';
import CredentialRetry from '../../../src/components/CredentialRetry';
import {
  mobileQuestionItems,
  QuestionFab,
  QuestionOverlay,
  useMobileQuestionFlow,
  type MobileQuestionAnswer,
  type MobileQuestionEntry,
  type MobileQuestionItem,
} from '../../../src/components/MobileQuestions';
import { MOBILE_TELEMETRY_EVENTS } from '../../../src/services/mobileTelemetryEvents';
import { logTelemetry } from 'pentacle-chat-core';
import { TELEMETRY_EVENTS } from 'pentacle-chat-core';
import { buildPentacleQuestionAnswerText, parsePentacleQuestionAnswerText } from 'pentacle-chat-core';
import { parseNotificationAnswerNotice, savedQuestionAnswer, privateQuestionCard, threadAnswerId } from 'pentacle-chat-core';
import type { PentacleEvent, PentacleNotification, PentacleQuestion, PentacleQuestionAnswerDisplay, PentacleQuestionAnswerValue, PentacleSessionSummary } from 'pentacle-chat-core';

type SessionQuestionSource =
  | { kind: 'pane'; parent: PentacleQuestion; itemIndex: number }
  | { kind: 'durable'; model: DurableQuestionCardModel; itemIndex: number };

type SessionQuestionAnswerProjection = {
  completed?: CompletedQuestion;
  key: string;
  attemptId: number;
  source: 'pane' | 'durable';
  answeredAt?: string;
  notificationId?: string;
  childCount?: number;
  text: string;
  pending: boolean;
};

const P = themedValue(() => ({
  bg: Tokens.palette.ink,
  panel: Tokens.palette.panel,
  panelAlt: Tokens.palette.panelAlt,
  border: Tokens.palette.line,
  borderStrong: Tokens.palette.lineStrong,
  text: Tokens.palette.text,
  muted: Tokens.palette.muted,
  soft: Tokens.palette.dim,
  accent: Tokens.palette.green,
  accentDim: Tokens.palette.greenDim,
  accentGlow: Tokens.palette.greenGlow,
  warning: Tokens.palette.amber,
  warningBg: Tokens.palette.amberTint,
  userBubble: `${Tokens.palette.green}16`,
  userBorder: `${Tokens.palette.green}55`,
  commandBg: Tokens.palette.codePanel,
  commandBorder: Tokens.palette.line,
  fileBg: Tokens.palette.greenWash,
  fileBorder: Tokens.palette.greenBorder,
}));

const MONO = Fonts.jetBrainsMono.regular;
const RAJ = Fonts.rajdhani.medium;
const RAJ_BOLD = Fonts.rajdhani.bold;
const animatedRowIds = new Set<string>();
const transcriptItemMountGenerations = new Map<string, number>();
const transcriptSwitchProbeState = { navigated: false, returned: false, doneStreams: new Set<string>() };
const SELECTABLE_TEXT = { selectable: true, get selectionColor() { return P.accent; } };
const NON_SELECTABLE_TEXT = { selectable: false } as const;
const INITIAL_TRANSCRIPT_ROWS = 16;
const TRANSCRIPT_PAGE_ROWS = 48;
// A working agent's chat holds few messages in a page of rows. One pull reads on until this many came.
const PULL_MESSAGES = 12;
const PULL_READS = 6;
const OLDEST_EDGE_PADDING = 4;
// Long lists were observed to recoil by 152–156 points on iOS.
// Leave room beyond the manual button so it can still settle below the header.
const PAGED_EDGE_PADDING = 160;
// Looking for a linked message reads at most this many older pages from the service, on one connection.
const ANCHOR_OLDER_PAGE_LIMIT = 3;
// Keep first paint richer than the 12-event emergency floor without returning
// to the 300-event payload that blocked long-chat opens. The real-daemon gate
// owns the 2s budget for this tuned window.
export const MOUNT_FETCH_LIMIT = INITIAL_CHAT_FETCH_LIMIT;
const INITIAL_RENDERED_TRANSCRIPT_ROWS = 4;
const TRANSCRIPT_RENDER_BATCH_ROWS = 2;
const COMPOSER_CLOSED_BOTTOM_INSET = 24;
const COMPOSER_KEYBOARD_BOTTOM_INSET = 8;
const NEAR_BOTTOM_OFFSET = 2;
// Native row measurements continued for up to 155 ms between callbacks in
// the captured resize burst. Only start this quiet period after landing.
const RETURN_LAYOUT_QUIET_MS = 200;
const RETURN_LIMIT_MS = 2000;
// A quote's row is shown on the next frame, or given up after this time.
const WALK_ARRIVAL_MS = 1500;
// Hoisted so the transcript's anchoring prop keeps a stable identity across renders — this
// screen has an explicit render-stability contract (tests/sessionScreenRenderStability).
const TRANSCRIPT_BOTTOM_ANCHOR = { minIndexForVisible: 0 } as const;
const COPY_CONFIRMATION_MS = 1400;
// Copy-confirmation target id for the whole-conversation "Copy all" in the
// cross-message Select text overlay (not a per-row target).
const CONVERSATION_COPY_TARGET_ID = 'conversation-all';
export const SPINNER_GLYPHS = ['·', '✢', '✳', '✶', '✻', '✽', '✽', '✻', '✶', '✳', '✢', '·'] as const;
export const SPINNER_TICK_MS = 120;

let transcriptOrderGeneration = 0;
let harnessRuntime: typeof import('../../../src/utils/harnessRuntime') | null = null;
if (process.env.EXPO_PUBLIC_HARNESS === '1') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  harnessRuntime = require('../../../src/utils/harnessRuntime');
}

function getHarnessRuntime() {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1') return null;
  if (!harnessRuntime) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    harnessRuntime = require('../../../src/utils/harnessRuntime');
  }
  return harnessRuntime;
}

type HarnessRowLifecycle = 'mount' | 'update' | 'unmount';

type HarnessRowTelemetryInput = {
  streamId: string;
  rowId: string;
  rowKind?: string;
  displayRule: string;
  text: string;
  eventKey?: string;
  optimisticId?: string;
  correlatedDaemonSeq?: number;
  sendState?: string;
  queuedOrigin?: boolean;
  sendAffordance?: string;
  attachmentCount?: number;
  componentName: string;
  componentKey?: string;
  viewportVisible?: boolean;
  emitUnmount?: boolean;
};

type HarnessRowMountHandle = {
  scenarioRunId: string;
  baseKey: string;
  mountGeneration: number;
};

type HarnessRenderTelemetryContext = {
  scenarioRunId: string;
};

const harnessMountGenerations = new Map<string, number>();
const harnessEmittedRowLifecycleKeys = new Set<string>();

function getHarnessRenderTelemetryContext(): HarnessRenderTelemetryContext | null {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime?.isArmed()) return null;
  const scenarioRunId = (
    harnessRuntime.getParam('scenario_run_id') ||
    harnessRuntime.getParam('run_id') ||
    harnessRuntime.getScenario() ||
    'unknown'
  );
  return { scenarioRunId };
}

function getHarnessScenarioRunId() {
  return getHarnessRenderTelemetryContext()?.scenarioRunId || null;
}

function logHarnessBPrimeTelemetry(name: Parameters<typeof logTelemetry>[0], data: Record<string, unknown>) {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime?.isArmed()) return;
  logTelemetry(name, data);
}

function logHarnessUiTrace(kind: string, data: Record<string, unknown>) {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime?.isArmed()) return;
  logTelemetry(MOBILE_TELEMETRY_EVENTS.HARNESS_UI_TRACE as Parameters<typeof logTelemetry>[0], {
    kind,
    timestamp_emitter_wall: Date.now(),
    ...data,
  });
}

function timestampObserverMonotonic() {
  const perf = globalThis.performance;
  if (perf && typeof perf.now === 'function') {
    return perf.now();
  }
  return Date.now();
}

function textPrefix(text: string) {
  return Array.from(String(text || '')).slice(0, 40).join('');
}

function textDigest(text: string) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function logHarnessRowLifecycle(
  input: HarnessRowTelemetryInput,
  handle: HarnessRowMountHandle,
  lifecycle: HarnessRowLifecycle,
) {
  if (
    harnessRuntime?.hasAction('composite_chat_load_probe') &&
    input.componentName === 'TranscriptRow' &&
    !input.optimisticId
  ) {
    return;
  }
  const lifecycleStateKey = lifecycle === 'update'
    ? `${lifecycle}:${input.sendState || ''}:${input.sendAffordance || ''}:${input.queuedOrigin === true}:${input.correlatedDaemonSeq || ''}:${input.attachmentCount ?? 0}`
    : lifecycle;
  const lifecycleKey = `${handle.baseKey}:${handle.mountGeneration}:${lifecycleStateKey}`;
  if (harnessEmittedRowLifecycleKeys.has(lifecycleKey)) return;
  harnessEmittedRowLifecycleKeys.add(lifecycleKey);

  logTelemetry(TELEMETRY_EVENTS.HARNESS_ROW_RENDERED, {
    scenario_run_id: handle.scenarioRunId,
    stream_id: input.streamId,
    row_id: input.rowId,
    row_kind: input.rowKind || input.displayRule,
    displayRule: input.displayRule,
    display_rule: input.displayRule,
    text_prefix: textPrefix(input.text),
    text_digest: textDigest(input.text),
    event_key: input.eventKey || input.componentKey || 'uncorrelated_fallback',
    optimistic_id: input.optimisticId,
    send_state: input.sendState,
    queued_origin: input.queuedOrigin === true,
    send_affordance: input.sendAffordance,
    attachment_count: input.attachmentCount ?? 0,
    component_name: input.componentName,
    component_key: input.componentKey,
    lifecycle,
    mount_generation: handle.mountGeneration,
    viewport_visible: input.viewportVisible !== false,
    timestamp_emitter_wall: Date.now(),
    timestamp_observer_monotonic: timestampObserverMonotonic(),
  });

  const shouldEmitChatRendered =
    input.componentName === 'TranscriptRow' &&
    (lifecycle === 'mount' || Boolean(input.optimisticId && input.correlatedDaemonSeq));
  if (shouldEmitChatRendered) {
    const rowSeq = Number(input.correlatedDaemonSeq ?? input.rowId);
    logTelemetry(TELEMETRY_EVENTS.CHAT_EVENT_RENDERED, {
      stream_id: input.streamId,
      kind: input.rowKind,
      seq: Number.isFinite(rowSeq) ? rowSeq : undefined,
      optimistic_id: input.optimisticId,
      correlated_daemon_seq: input.correlatedDaemonSeq,
      display_rule: input.displayRule,
      rendered_text: input.text,
      attachment_count: input.attachmentCount ?? 0,
      send_state: input.sendState,
      queued_origin: input.queuedOrigin === true,
      send_affordance: input.sendAffordance,
    });
  }

  if (lifecycle === 'mount') {
    logTelemetry(MOBILE_TELEMETRY_EVENTS.CHAT_TRANSCRIPT_ROW_RENDERED, {
      scenario_run_id: handle.scenarioRunId,
      stream_id: input.streamId,
      row_id: input.rowId,
      row_kind: input.rowKind || input.displayRule,
      display_rule: input.displayRule,
      text_digest: textDigest(input.text),
      event_key: input.eventKey || input.componentKey || 'uncorrelated_fallback',
      component_name: input.componentName,
      send_state: input.sendState,
      queued_origin: input.queuedOrigin === true,
      send_affordance: input.sendAffordance,
      attachment_count: input.attachmentCount ?? 0,
      viewport_visible: input.viewportVisible !== false,
      timestamp_emitter_wall: Date.now(),
      timestamp_observer_monotonic: timestampObserverMonotonic(),
    });
  }
}

function beginHarnessRowMount(input: HarnessRowTelemetryInput): HarnessRowMountHandle | null {
  const scenarioRunId = getHarnessScenarioRunId();
  if (!scenarioRunId) return null;
  if (!input.streamId || !input.rowId) return null;
  if (input.viewportVisible === false) return null;

  const baseKey = [
    scenarioRunId,
    input.streamId,
    input.rowId,
    input.componentName,
  ].join('|');
  const mountGeneration = harnessMountGenerations.get(baseKey) || 0;
  const handle = { scenarioRunId, baseKey, mountGeneration };
  logHarnessRowLifecycle(input, handle, 'mount');
  return handle;
}

function finishHarnessRowMount(input: HarnessRowTelemetryInput, handle: HarnessRowMountHandle | null) {
  if (!handle) return;
  if (input.emitUnmount) {
    logHarnessRowLifecycle(input, handle, 'unmount');
  }
  harnessMountGenerations.set(handle.baseKey, handle.mountGeneration + 1);
}

function useHarnessRowRenderTelemetry(input: HarnessRowTelemetryInput, still = false) {
  const latestInputRef = useRef(input);
  const handleRef = useRef<HarnessRowMountHandle | null>(null);
  latestInputRef.current = input;

  useEffect(() => {
    if (still || process.env.EXPO_PUBLIC_HARNESS !== '1') return undefined;
    const handle = beginHarnessRowMount(latestInputRef.current);
    handleRef.current = handle;
    return () => {
      finishHarnessRowMount(latestInputRef.current, handle);
      handleRef.current = null;
    };
  }, [input.componentName, input.rowId, input.streamId]);

  useEffect(() => {
    if (process.env.EXPO_PUBLIC_HARNESS !== '1') return;
    if (input.componentName !== 'TranscriptRow') return;
    if (!input.optimisticId) return;
    if (!input.correlatedDaemonSeq && input.sendState !== 'failed') return;
    const handle = handleRef.current;
    if (!handle) return;
    logHarnessRowLifecycle(input, handle, 'update');
  }, [
    input.attachmentCount,
    input.componentName,
    input.correlatedDaemonSeq,
    input.optimisticId,
    input.queuedOrigin,
    input.rowId,
    input.sendState,
    input.sendAffordance,
    input.streamId,
  ]);
}

function logHarnessDockLabelRender(
  streamId: string,
  label: string,
  elapsedSeconds: number | null,
  componentKey: string,
) {
  const scenarioRunId = getHarnessScenarioRunId();
  if (!scenarioRunId) return;
  logTelemetry(TELEMETRY_EVENTS.HARNESS_DOCK_LABEL_RENDER, {
    scenario_run_id: scenarioRunId,
    stream_id: streamId,
    label,
    elapsed_seconds: elapsedSeconds,
    component_key: componentKey,
    timestamp_emitter_wall: Date.now(),
    timestamp_observer_monotonic: timestampObserverMonotonic(),
  });
}

function logHarnessHeaderStatusRender(
  streamId: string,
  optimisticId: string,
  status: 'sending' | 'working',
) {
  const scenarioRunId = getHarnessScenarioRunId();
  if (!scenarioRunId) return;
  logTelemetry(TELEMETRY_EVENTS.HARNESS_HEADER_STATUS_RENDER, {
    scenario_run_id: scenarioRunId,
    stream_id: streamId,
    optimistic_id: optimisticId,
    status,
    timestamp_emitter_wall: Date.now(),
    timestamp_observer_monotonic: timestampObserverMonotonic(),
  });
}

export type HostChrome = {
  header: string;
  accent: string;
  surface: string;
  border: string;
  title: string;
  machineName?: MachineName;
};

export function hostChrome(host: string, sessionKind?: string | null): HostChrome {
  const theme = getHostTheme(host);
  const machineName = getChatMachineName(host, sessionKind);
  const machine = MACHINES[machineName];
  return {
    header: Tokens.palette.ink,
    accent: machine.accent || theme.accent || theme.color,
    surface: `${machine.accent}0e`,
    border: `${machine.accent}44`,
    title: theme.label || machineName,
    machineName,
  };
}

function displayTitleForShell(session: PentacleSessionSummary) {
  const title = String(session.title || session.display_name || '').trim();
  return title || session.session_name;
}

type ToolInvocation = {
  title: string;
  body: string;
};

type CopyRequestInput = {
  targetId: string;
  copyKind: ChatCopyKind;
  text: string;
};

type CopyHandler = (request: CopyRequestInput) => Promise<void>;

function optimisticAttachmentsForStaged(staged: ProcessedAsset[]): ChatAttachment[] {
  return staged.map((asset, index) => isDocumentAsset(asset) ? pendingDocumentAttachment(asset, index) : ({
    key: `local:${index}:${asset.uri}`,
    mime: asset.mimeType,
    width: asset.width ?? undefined,
    height: asset.height ?? undefined,
    bytes: asset.bytes,
  }));
}

async function fixtureImageToProcessedAsset(request: Exclude<HarnessSendRequest, string>): Promise<ProcessedAsset> {
  const directory = FileSystem.cacheDirectory || FileSystem.documentDirectory;
  if (!directory) throw new Error('No writable fixture image directory');
  const safeName = String(request.fixtureImage.name || `harness-fixture-${Date.now()}`)
    .replace(/[^A-Za-z0-9_.-]/g, '_');
  const ext = request.fixtureImage.mimeType === 'image/jpeg' ? 'jpg' : 'png';
  const uri = `${directory}${safeName.endsWith(`.${ext}`) ? safeName : `${safeName}.${ext}`}`;
  await FileSystem.writeAsStringAsync(uri, request.fixtureImage.base64, {
    encoding: FileSystem.EncodingType.Base64,
  });
  return {
    uri,
    fileName: uri.split('/').pop() || `harness-fixture.${ext}`,
    mimeType: request.fixtureImage.mimeType,
    width: request.fixtureImage.width ?? null,
    height: request.fixtureImage.height ?? null,
    bytes: request.fixtureImage.bytes ?? Math.max(0, Math.floor((request.fixtureImage.base64.length * 3) / 4)),
  };
}

function messageCopyTargetId(rowId: string) {
  return `${rowId}:copy:message`;
}

function codeCopyTargetId(rowId: string, blockId: string) {
  return `${rowId}:copy:code:${blockId}`;
}

function isBackfillRenderContent(item: PentacleTranscriptItem) {
  const displayRule = String(item.displayRule);
  return displayRule !== 'terminal:divider' &&
    displayRule !== 'activity:turn-summary' &&
    displayRule !== 'system:blank';
}

const PANE_CLAUDE_TOOL_INVOCATION = /^(Read|Edit|Write|Bash|Grep|Glob|Agent|TodoWrite)\([\s\S]*\)$/i;
const TOOL_ACTIVITY_RULES = new Set(['activity:command', 'activity:explored', 'activity:file-change']);
const QUESTION_ANSWER_SUBMIT_ATTEMPT = MOBILE_TELEMETRY_EVENTS.QUESTION_ANSWER_SUBMIT_ATTEMPT;
const QUESTION_ANSWER_SUBMIT_FAILED = MOBILE_TELEMETRY_EVENTS.QUESTION_ANSWER_SUBMIT_FAILED;
const QUESTION_ANSWER_SUBMIT_SENT = MOBILE_TELEMETRY_EVENTS.QUESTION_ANSWER_SUBMIT_SENT;
const QUESTION_REOPEN_FETCH_ATTEMPT = MOBILE_TELEMETRY_EVENTS.QUESTION_REOPEN_FETCH_ATTEMPT;
const QUESTION_REOPEN_FETCH_FAILED = MOBILE_TELEMETRY_EVENTS.QUESTION_REOPEN_FETCH_FAILED;
const QUESTION_REOPEN_FETCH_READY = MOBILE_TELEMETRY_EVENTS.QUESTION_REOPEN_FETCH_READY;
const CHAT_HISTORY_BACKFILL_RENDERED = MOBILE_TELEMETRY_EVENTS.CHAT_HISTORY_BACKFILL_RENDERED;
const CHAT_EMPTY_STATE_RENDERED = MOBILE_TELEMETRY_EVENTS.CHAT_EMPTY_STATE_RENDERED;
const CHAT_HISTORY_RECOVERY_REFETCH = MOBILE_TELEMETRY_EVENTS.CHAT_HISTORY_RECOVERY_REFETCH;
const CHAT_OPEN_SPINNER_ON_OPEN = MOBILE_TELEMETRY_EVENTS.CHAT_OPEN_SPINNER_ON_OPEN;
const CHAT_OPEN_INSTANT_OPEN = MOBILE_TELEMETRY_EVENTS.CHAT_OPEN_INSTANT_OPEN;
const CHAT_OPEN_FRESHNESS_REFETCH = MOBILE_TELEMETRY_EVENTS.CHAT_OPEN_FRESHNESS_REFETCH;
const HARNESS_TRANSCRIPT_ORDER_DUMP = MOBILE_TELEMETRY_EVENTS.HARNESS_TRANSCRIPT_ORDER_DUMP;
const QUESTION_FLOW_SUBSYSTEM = 'question_flow';
let historyRequestCycleSequence = 0;
const CHAT_OPEN_LOADING_SUBSYSTEM = 'chat_open_loading';
const TRACKD_BUG1_SUBMIT = 'trackD_bug1_submit';
const TRACKD_BUG2_REOPEN = 'trackD_bug2_reopen';
const TRACKD_BUG3_MULTISELECT = 'trackD_bug3_multiselect';
const TRACKD_BUG5_NOTES = 'trackD_bug5_notes';
export const SESSION_QUESTION_SUBMISSION_TIMEOUT_MS = 8_000;
const REMAINING_CHAT_BUG2_LOADING = 'remaining_chat_bugs_bug2_loading_state';

function sameNotificationIds(left: PentacleNotification[], right: PentacleNotification[]) {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  return left.every((item, index) => {
    const other = right[index];
    return item.notification_id === other?.notification_id &&
      item.state === other.state &&
      item.updated_at === other.updated_at &&
      (!(isSecretViewQuestionNotification(item) || isSecretViewQuestionNotification(other)) || item.question === other.question) &&
      item.question?.snoozed_until === other.question?.snoozed_until &&
      Object.hasOwn(item.question || {}, 'snoozed_until') === Object.hasOwn(other.question || {}, 'snoozed_until') &&
      (item as PentacleNotification & { client_resolution_pending?: boolean }).client_resolution_pending ===
        (other as PentacleNotification & { client_resolution_pending?: boolean })?.client_resolution_pending &&
      (item as PentacleNotification & { client_resolution_error?: string }).client_resolution_error ===
        (other as PentacleNotification & { client_resolution_error?: string })?.client_resolution_error;
  });
}

function questionDispatchWithTimeout<T>(promise: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Question answer dispatch timed out.')), SESSION_QUESTION_SUBMISSION_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function durableAnswerProjectionKey(notificationId: string, item: DurableQuestionItemModel, index: number) {
  return `durable:${notificationId}:${item.questionId || index}`;
}

export type AuthoritativeAnswerProjection = {
  notificationId?: string;
  childCount?: number;
};

function selectSessionShellSliceForScreen(state: any, streamId: string) {
  const selector = pentacleStreamRuntime.selectSessionShellSlice;
  if (typeof selector === 'function') return selector(state, streamId);
  const retainedRows = (state.events || []).filter((event: any) => event.stream_id === streamId).length;
  return {
    connected: Boolean(state.connected),
    connecting: Boolean(state.connecting),
    session: state.sessions?.find((item: any) => item.stream_id === streamId) || null,
    retainedRows,
    request: retainedRows > 0 ? 'ready' as const : 'idle' as const,
    preview: null,
  };
}

function hasSessionShellSelector() {
  return typeof pentacleStreamRuntime.selectSessionShellSlice === 'function';
}

function sameSessionShellSliceForScreen(a: ReturnType<typeof selectSessionShellSliceForScreen>, b: ReturnType<typeof selectSessionShellSliceForScreen>) {
  const comparator = pentacleStreamRuntime.sameSessionShellSlice;
  if (typeof comparator === 'function') return comparator(a, b);
  return a === b || (
    a.connected === b.connected &&
    a.connecting === b.connecting &&
    a.session === b.session &&
    a.retainedRows === b.retainedRows &&
    a.request === b.request &&
    a.preview?.key === b.preview?.key
  );
}

/**
 * Notifications whose answer is FULLY represented by authoritative resolved-notification
 * projections, and whose echoed transcript row may therefore be dropped as a duplicate.
 *
 * A multi-question notification yields one projection per child, and the echoed
 * `agent-question-answer` row carries no child identity — so partial coverage must NOT suppress
 * it, or the only representation of an unprojected child's answer disappears. Over-showing is
 * recoverable by the reader; hiding is not.
 */
export function fullyCoveredAnswerNotificationIds(
  projections: AuthoritativeAnswerProjection[],
): Set<string> {
  const coverage = new Map<string, { projected: number; total: number }>();
  for (const projection of projections) {
    const id = projection.notificationId;
    if (!id) continue;
    const total = projection.childCount ?? 0;
    const entry = coverage.get(id) ?? { projected: 0, total };
    entry.projected += 1;
    entry.total = Math.max(entry.total, total);
    coverage.set(id, entry);
  }
  const covered = new Set<string>();
  for (const [id, entry] of coverage) {
    if (entry.total > 0 && entry.projected >= entry.total) covered.add(id);
  }
  return covered;
}

// public behavior contract:
// an OFFLINE durable resolve settles an optimistic in-chat answer bubble that is
// queued for auto-replay. If that replay fails terminally (daemon 1012 / replay-
// window expiry) the notification surfaces `client_resolution_error`, but the
// settled optimistic row is left stale and the question card stays hidden. Return
// the keys of the SETTLED durable rows whose notification has failed terminally so
// the caller can discard them, restoring the true state and re-showing the card.
// A still-pending row (an in-flight re-answer) is deliberately preserved.
export function failedDurableAnswerProjectionKeys(
  projections: Record<string, Pick<SessionQuestionAnswerProjection, 'key' | 'source' | 'pending' | 'notificationId'>>,
  notifications: ReadonlyArray<PentacleNotification & { client_resolution_error?: string }>,
): string[] {
  const failed = new Set<string>();
  for (const notification of notifications) {
    const error = notification.client_resolution_error;
    if (typeof error === 'string' && error) failed.add(String(notification.notification_id));
  }
  if (failed.size === 0) return [];
  return Object.values(projections)
    .filter((projection) => (
      projection.source === 'durable' &&
      !projection.pending &&
      !!projection.notificationId &&
      failed.has(projection.notificationId)
    ))
    .map((projection) => projection.key);
}

export function suppressLocalQuestionAnswerEchoes<T extends Pick<PentacleTranscriptItem, 'eventCase' | 'notificationId'>>(
  items: T[],
  projectedNotificationIds: ReadonlySet<string>,
): T[] {
  return items.filter((item) => !(
    item.eventCase === 'agent-question-answer' &&
    item.notificationId &&
    projectedNotificationIds.has(item.notificationId)
  ));
}

export function formatNotificationAnswerTellItem(item: PentacleTranscriptItem): PentacleTranscriptItem {
  if (!item.isUser) return item;
  // Recognise the durable notification-answer notice via the SINGLE shared chat-core
  // parser (parseNotificationAnswerNotice), which strips the leading
  // [pentacle-notice:…]/[from …]/[tell:…] wrappers and parses both the live key=value
  // body and the legacy JSON envelope. The former local parser required the FIRST line to
  // be exactly '[notification.answer]', so the live stored notice — whose first line is the
  // [pentacle-notice:notification-answer-<id>] marker — was never recognised: the row
  // passed through as a raw user bubble and neither the detail suppression nor
  // suppressLocalQuestionAnswerEchoes could fire (spec AC2 screen-assembly leak). Tagging
  // eventCase='agent-question-answer' + notificationId from the notice bytes lets the
  // correlation-based suppressions drop the echo once the notification is authoritatively
  // projected; the surviving row's display is owned by the authoritative projection.
  const notice = parseNotificationAnswerNotice(item.text);
  if (!notice) return item;
  const protocolText = buildDurableQuestionAnswerText({
    notificationId: notice.notificationId,
    actionKind: notice.actionKind,
    ...(notice.text ? { text: notice.text } : {}),
    ...(notice.selections?.length ? { selections: notice.selections } : {}),
    ...(notice.note ? { note: notice.note } : {}),
  });
  const interpreted = interpretPentacleEvent({
    daemon_seq: Number.NaN,
    host: '',
    provider: item.provider,
    session_id: '',
    session_name: '',
    stream_id: '',
    timestamp: '',
    kind: 'USER',
    text: protocolText,
  });
  return {
    ...item,
    label: interpreted.label,
    tone: interpreted.tone,
    text: interpreted.text,
    isUser: interpreted.tone === 'user',
    eventCase: interpreted.caseId,
    displayRule: interpreted.displayRule,
    notificationId: notice.notificationId,
  };
}

type HistoryQuestion = NonNullable<PentacleNotification['question']> & {
  questions?: HistoryQuestion[]; title?: string; header?: string;
};

function privateHistoryAnswer(record: PentacleNotification) {
  const question = record.question as HistoryQuestion | undefined;
  return privateQuestionCard(question?.card) || question?.questions?.some(item => privateQuestionCard(item?.card));
}

export function resolvedDurableQuestionProjections(notification: PentacleNotification) {
  const payload = notification.question as HistoryQuestion | undefined;
  const status = notification as PentacleNotification & { client_resolution_pending?: boolean; client_resolution_error?: string };
  if (!payload || !['answered', 'resolved'].includes(notification.state) ||
    status.client_resolution_pending || status.client_resolution_error || privateHistoryAnswer(notification)) return [];
  // Legacy text answers can predate the options array required by the live form.
  const model = durableQuestionCardModel(Array.isArray(payload.options) ? notification :
    { ...notification, question: { ...payload, options: [] } });
  if (!model) return [];
  const rawItems = payload.questions?.length ? payload.questions : [payload];
  return model.items.flatMap((item, index) => {
    const raw = rawItems[index];
    if (!raw?.answer) return [];
    const options = raw.options || payload.options;
    const answer = savedQuestionAnswer({ ...raw, options, state: raw.state || payload.state });
    if (!answer) return [];
    const { text, note, selectedIndices } = answer;
    const selections = selectedIndices.map(number => item.question.options[number - 1]?.label).filter(Boolean);
    const question = mobileQuestionItems(item.question)[0];
    const completed = question && item.questionId && (raw.header || raw.title || notification.title)?.trim() ? {
      streamId: agentQuestionSurfaceStreamId(notification), answer,
      // Never use the interactive form's synthetic acknowledgement in history.
      question: options?.length ? question : { ...question, options: [] },
    } : undefined;
    return [{
      ...(completed && { completed }),
      key: durableAnswerProjectionKey(notification.notification_id, item, index),
      notificationId: String(notification.notification_id || ''),
      // How many answerable children this notification has in total. A multi-question
      // notification yields one projection PER CHILD, so the echo row may only be suppressed
      // once every child is projected (see transcriptData).
      childCount: model.items.length,
      // Resolution time is immutable; updated_at changes again when the agent consumes it.
      answeredAt: notification.resolved_at || notification.resolution?.at || undefined,
      text: buildDurableQuestionAnswerText({
        notificationId: notification.notification_id,
        questionId: item.questionId,
        actionKind: String(notification.resolution?.action_kind || 'answered'),
        ...(text ? { text } : {}),
        ...(selections.length ? { selections } : {}),
        ...(note ? { note } : {}),
      }),
    }];
  });
}

type QuestionTimelineItem = PentacleTranscriptItem & { answerTimestamp?: string; completed?: CompletedQuestion;
  /** The closed card of the saved picture, which stands for the answer until the service has named it. */ answered?: SavedAnswered };

export function answerClock(timestamp?: string) {
  const date = timestamp ? new Date(timestamp) : null;
  return date && Number.isFinite(date.getTime())
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
}

export function sessionQuestionProjectionItem(projection: Pick<SessionQuestionAnswerProjection, 'key' | 'text' | 'pending' | 'answeredAt' | 'completed'>): QuestionTimelineItem {
  const interpreted = interpretPentacleEvent({
    daemon_seq: -1,
    host: '',
    provider: '',
    session_id: '',
    session_name: '',
    stream_id: '',
    timestamp: '',
    kind: 'USER',
    text: projection.text,
  });
  return {
    id: `session-question-answer-${projection.key}`,
    timestampLabel: answerClock(projection.answeredAt),
    timestamp: projection.answeredAt,
    answerTimestamp: projection.answeredAt,
    ...(!projection.pending && projection.completed && { completed: projection.completed }),
    label: interpreted.label,
    tone: interpreted.tone,
    provider: '',
    source: 'question-answer',
    text: interpreted.text,
    kind: 'USER',
    isUser: interpreted.tone === 'user',
    eventCase: interpreted.caseId,
    displayRule: interpreted.displayRule,
    ...(interpreted.notificationId ? { notificationId: interpreted.notificationId } : {}),
    pending: projection.pending,
    ...(projection.pending ? { sendState: 'sending' as const } : {}),
  };
}

// Dedupe may remove the echoed answer from detailItems. Retain its anchor for
// legacy untimed projections; timestamped rows use immutable resolution time.
// Legacy answers with neither retain the ask anchor. Never derive time from a
// formatted clock or invent a daemon sequence for a notification projection.
export function orderChatRows(
  detailItems: readonly PentacleTranscriptItem[],
  answerProjectionItems: readonly QuestionTimelineItem[],
  sourceItems: readonly PentacleTranscriptItem[] = detailItems,
  eventTimestamps: ReadonlyMap<string, string> = new Map(),
  cursorOrder = false,
  linkedEntries?: readonly ThreadTimelineEntry[],
  voiceKeys?: ReadonlyMap<string, string>,
): ThreadRow[] {
  const rowTimestamp = (item: PentacleTranscriptItem) => item.timestamp ?? eventTimestamps.get(item.id)
    ?? (item.optimisticId ? eventTimestamps.get(item.optimisticId) : undefined)
    ?? (item.correlatedDaemonSeq != null ? eventTimestamps.get(String(item.correlatedDaemonSeq)) : undefined);
  const retained = new Set(detailItems.map((item) => item.id));
  const echoed = new Set(sourceItems
    .filter((item) => item.eventCase === 'agent-question-answer' && item.notificationId)
    .map((item) => item.notificationId!));
  const consumed = new Set<string>();
  const ordered: PentacleTranscriptItem[] = [];
  const timed = answerProjectionItems
    .filter((item) => Number.isFinite(Date.parse(item.answerTimestamp || '')))
    .slice().sort((a, b) => Date.parse(a.answerTimestamp!) - Date.parse(b.answerTimestamp!));
  const append = (projection: QuestionTimelineItem, anchor?: PentacleTranscriptItem) => {
    if (consumed.has(projection.id)) return;
    consumed.add(projection.id);
    ordered.push(anchor ? {
      ...projection,
      timestampLabel: projection.timestampLabel || anchor.timestampLabel || answerClock(rowTimestamp(anchor)),
    } : projection);
  };
  for (const item of sourceItems) {
    const itemTime = Date.parse(rowTimestamp(item) || '');
    if (Number.isFinite(itemTime)) {
      for (const projection of timed) {
        if (!echoed.has(projection.notificationId || '') && Date.parse(projection.answerTimestamp!) < itemTime) {
          append(projection);
        }
      }
    }
    if (retained.has(item.id)) ordered.push(item);
    if (!item.notificationId) continue;
    for (const projection of answerProjectionItems) {
      if (projection.notificationId !== item.notificationId) continue;
      if (item.eventCase === 'agent-question-answer') append(projection, item);
      else if (item.eventCase === 'agent-question-ask' &&
        !echoed.has(item.notificationId) && !Number.isFinite(Date.parse(projection.answerTimestamp || ''))) {
        append(projection);
      }
    }
  }
  for (const projection of answerProjectionItems) append(projection);
  // Timestamped rows share one order, including late echoes and retained takes.
  // Keep legacy untimed anchor slots without inventing a timestamp for them.
  const rows = chatRows(ordered, cursorOrder ? undefined : rowTimestamp);
  const transcript = linkedEntries?.length ? withLinkedHistory(rows, linkedEntries) : rows;
  // Retain the mounted cell only after sorting and linking by the original IDs.
  if (!voiceKeys?.size) return transcript;
  return transcript.map(row => {
    const id = row.isUser && row.optimisticId && voiceKeys.get(row.optimisticId);
    return id && id !== row.id ? {...row, id} : row;
  });
}

type ChatFeed = {
  hiddenAnswers?: ReadonlySet<string>;
  threadAnswers?: ReadonlyMap<string, PentacleNotification>;
  linkedEntries?: readonly ThreadTimelineEntry[];
  events?: readonly ThreadRow[];
  ledger?: Pick<LedgerSource, 'pages' | 'messages' | 'intents' | 'coveredConfirmed' | 'readOnly' | 'sourceDetail' | 'inlineHome'>
    & { home?: readonly PentacleTranscriptItem[]; preview?: ThreadMessageView; submitting?: Delivery['source']['submitting'] };
  takes?: readonly VoiceTake[];
  authoritative?: ReturnType<typeof resolvedDurableQuestionProjections>;
  projections?: Record<string, SessionQuestionAnswerProjection>;
  timestamps?: ReadonlyMap<string, string>;
  /** The answered questions of the saved picture. Each keeps its place until the chat has its own. */
  shownAnswers?: readonly QuestionTimelineItem[];
  // The time of the oldest row in the list while older rows can still come. Answers from before it wait.
  answersFrom?: number;
};

const receiptKey = (row: ThreadRow) => row.isUser ? row.threadRequestId ?? row.optimisticId : undefined;

// Match once by exact identity. A receipt without its event fills one slot.
// Retained audio owns that slot until the destination can show its receipt.
export function assembleChatRows(feed: ChatFeed, exact?: ThreadTimelineEntry, voiceKeys?: ReadonlyMap<string, string>): ThreadRow[] {
  // An authorized off-page source temporarily supplies one read-only page to
  // the same list. Never reconcile it with a live recording or pending send.
  const source: ChatFeed = exact ? {ledger: { readOnly: true, sourceDetail: true, messages: [],
    pages: [{ type: 'thread_ledger.timeline.ok', entries: [exact], next_key: null }] }} : feed;
  let {events = []} = source;
  const {ledger, takes = [], projections = {}, timestamps} = source;
  const covered = ledger?.coveredConfirmed;
  if (ledger) {
    const inline = new Set(ledger.inlineHome);
    for (const item of ledger.home ?? []) if (item.messageId) inline.add(item.messageId);
    const seen = new Set<string>();
    events = ledger.pages ? mergeThreadTimelinePages(ledger.pages).flatMap(entry => {
      const event = ledgerEvent(entry, inline, seen, !!ledger.readOnly, !!ledger.sourceDetail);
      if (!event) return [];
      const id = threadAnswerId(entry);
      const record = id && source.threadAnswers?.get(id);
      if (record && record.question?.question_id === entry.subject_id) {
        if (privateHistoryAnswer(record)) return [];
        const saved = resolvedDurableQuestionProjections(record).find(answer => answer.completed?.question.question_id === entry.subject_id);
        if (saved?.completed) return [{ ...event, completed: saved.completed, text: sessionQuestionProjectionItem({ ...saved, pending: false }).text }];
      }
      return [event];
    }) : ledger.messages.map(ledgerMessage);
  }
  const echoes = new Map<string, string | null>();
  for (const event of events) {
    const key = receiptKey(event);
    if (key) echoes.set(key, echoes.has(key) ? null : event.id);
  }
  // Keep confirmed placeholders untimed at the tail until the exact echo
  // or a successful head requested after confirmation covers the receipt.
  // All sends stand there in the order of their taps, whichever is confirmed first. What was sent
  // after such a placeholder stays below it, also when the thread has newer entries than its tap.
  const sends: ThreadRow[] = [];
  let placeholder = false;
  let upload = ledger?.preview;
  for (const receipt of ledgerReceipts(ledger?.intents ?? [], ledger?.submitting)) {
    const id = receiptKey(receipt.row);
    if (id === upload?.requestId) upload = undefined;
    if (!id) continue;
    if (hasChatVideo(receipt.row.attachments)) {
      // A covered page or a reused request ID alone cannot confirm a video.
      if (events.some(event => receiptKey(event) === id && sameChatVideo(receipt.row.attachments,event.attachments))) continue;
      if (echoes.has(id)) {
        echoes.set(id,null);
        receipt.row = {...receipt.row,id:'pending-video-' + id};
      }
    } else if (echoes.has(id) || (receipt.confirmed && covered?.has(id))) continue;
    placeholder ||= receipt.confirmed;
    sends.push(placeholder && receipt.row.timestamp ? {...receipt.row, timestamp:undefined, tappedAt:receipt.row.timestamp} : receipt.row);
  }
  if (upload?.requestId && !echoes.has(upload.requestId)) sends.push({ ...ledgerMessage(upload), receiptCaption: 'sending' });
  const retained = new Map<string, ThreadRow>();
  for (const take of takes) {
    const row: ThreadRow = voiceTakeRow(take);
    // Local transcription can finish before the thread receipt or stream row exists.
    const transcript = take.transcription?.transcript.text.trim();
    if (transcript) {
      const payload = take.manifest?.dispatchIntent?.payload;
      row.text = String(payload?.message || payload?.text || [take.draft?.textPrefix, transcript].filter(Boolean).join('\n'));
    }
    if (ledger) {
      row.threadRequestId = threadVoiceRequestId(take.recordingId);
      row.localIntent = true;
      row.timestampLabel = '';
    }
    retained.set(receiptKey(row) ?? row.id, row);
  }
  const entries: ThreadRow[] = [];
  for (const row of [...events, ...sends]) {
    const key = receiptKey(row);
    const take = key && echoes.get(key) !== null && retained.get(key);
    const exact = row.threadRequestId && row.isUser && echoes.get(row.threadRequestId);
    const replyToInputId = !row.isUser && row.threadRequestId && row.eventCase === 'assistant-message'
      && echoes.get(row.threadRequestId) ? inputKey(row.threadRequestId) : undefined;
    if (take) {
      retained.delete(key);
      const acknowledged = row.receiptCaption === 'queued' || row.receiptCaption === 'sent' || (!row.sendState && row.text.trim());
      if (row.threadRequestId || !acknowledged) {
        // Only the retained take can retry or discard this recording.
        entries.push({...take, text:ledger || row.text.trim() ? row.text : take.text, attachments:row.attachments ?? take.attachments,
          // What limits a summary on the row it replaces still limits it here.
          ...(row.summary && {summary:row.summary}), ...((row as ThreadRow).notice && {notice:(row as ThreadRow).notice}),
          ...(row.threadRequestId && {timestamp:row.timestamp, tappedAt:(row as ThreadRow).tappedAt, localIntent:row.localIntent, ledgerKey:row.ledgerKey,
            threadSourcePointer:row.threadSourcePointer, sourceKey:row.sourceKey})});
        continue;
      }
    }
    const item = exact && key ? {...row, id:inputKey(key)} : replyToInputId ? {...row, replyToInputId} : row;
    entries.push(ledger ? item : formatNotificationAnswerTellItem(item));
  }
  for (const [key, take] of retained) if (!covered?.has(key)) entries.push(take);

  // An answered card stands at its time. One from before the oldest row in the list would stand above that row
  // and look like the start of the chat. It waits for the rows of its time, unless its own echo is among them.
  const echoed = new Set(entries.flatMap(row => row.notificationId ?? []));
  const waits = (item: {answeredAt?: string; notificationId?: string}) => source.answersFrom !== undefined
    && Date.parse(item.answeredAt || '') < source.answersFrom && !echoed.has(item.notificationId || '');
  const authoritative = (source.authoritative ?? []).filter(item => !waits(item));
  // Only complete question coverage replaces an echoed answer. Keep the
  // original event as a time anchor even when its display row is suppressed.
  const local = Object.values(projections).filter(item => !waits(item));
  const complete = fullyCoveredAnswerNotificationIds(authoritative);
  const texts = new Set(local.map(item => item.text));
  const visible = suppressLocalQuestionAnswerEchoes(entries.filter(row =>
    !(row.eventCase === 'agent-question-answer' && row.notificationId && source.hiddenAnswers?.has(row.notificationId)) &&
    !(row.isUser && row.pending && !hasChatVideo(row.attachments) && texts.has(row.text))),
    new Set([...complete, ...fullyCoveredAnswerNotificationIds(local)]));
  const keys = new Set(authoritative.map(item => item.key));
  const inputs = new Set(visible.filter(row => row.isUser).map(row => row.text));
  const answers = authoritative.map(item => sessionQuestionProjectionItem({...item, pending:false}));
  for (const item of local) {
    if (keys.has(item.key) || (item.source === 'durable' && item.notificationId && complete.has(item.notificationId))
      || (item.source === 'pane' && inputs.has(item.text))) continue;
    answers.push(sessionQuestionProjectionItem(item));
  }
  const named = new Set(answers.map(item => item.id));
  for (const shown of source.shownAnswers ?? []) if (!named.has(shown.id) && !waits({ answeredAt: shown.answerTimestamp, notificationId: shown.notificationId })) answers.push(shown);
  return orderChatRows(visible, answers, entries, timestamps, !!ledger, source.linkedEntries, ledger ? undefined : voiceKeys);
}

function useChatTranscript(feed: ChatFeed, exact?: ThreadTimelineEntry, voiceKeys?: ReadonlyMap<string, string>) {
  const zone = useChatTimeZone();
  return useMemo(() => assembleChatRows(feed, exact, voiceKeys), [feed, zone, exact, voiceKeys]);
}

// A session's optimistic ID is allocated after the recording is already on
// screen. Keep its original cell through proof, including when React batches
// intent creation and take removal. Thread inputs already have a stable ID.
function useRememberVoiceKeys(keys: Map<string, string>, rows: ThreadRow[], streamId: string, pending: boolean) {
  useLayoutEffect(() => {
    if (keys.size) {
      const present = new Set(rows.map(row => row.optimisticId));
      for (const id of keys.keys()) if (!present.has(id)) keys.delete(id);
    }
    if (!pending) return;
    // An already acknowledged row first opened as history keeps its own ID.
    const displayed = new Set(rows.filter(row => row.source === 'voice').map(row => row.id));
    if (!displayed.size) return;
    const remember = () => {
      for (const take of voiceDelivery.snapshot().takes) {
        if (take.streamId !== streamId || take.manifest.threadDestination) continue;
        const {id, optimisticId} = voiceTakeRow(take);
        if (optimisticId && displayed.has(id)) keys.set(optimisticId, id);
      }
    };
    remember();
    return voiceDelivery.subscribe(remember);
  }, [keys, streamId, pending, rows]);
}

export type SessionScreenProps = {
  streamId: string;
  // Replaces the combined header (back button, status trigger, options menu) when the
  // screen is embedded outside the session route, e.g. the assistant home tab
  // (docs/assistant_home_contracts.md). Embedded screens never redirect away on a missing session.
  header?: React.ReactNode;
  threadBinding?: ThreadLead & {threadId: string};
  linkedHistory?: LinkedHistorySource;
  promiseReceipts?: readonly ThreadPromiseReceipt[];
  sourceNavigation?: ThreadSourceNavigation;
  /** A covering parent keeps this conversation mounted but owns visible controls. */
  conversationVisible?: boolean;
  // The supplied header already carries the questions button (the assistant home header
  // toggles the embedded card), so the in-chat question FAB is not drawn beside it.
  questionsInHeader?: boolean;
  onHomeAnchorMissing?: (source: string, visibleMessageIds: ReadonlySet<string>, ledgerAnchor?: ThreadTimelineKey | null) => void;
};

export default function PentacleSessionScreen() {
  const params = useLocalSearchParams<{ streamId?: string }>();
  return <SessionScreen streamId={decodeURIComponent(params.streamId || '')} />;
}

export function SessionScreen({streamId, threadBinding, linkedHistory, promiseReceipts, sourceNavigation, onHomeAnchorMissing, ...extras}: SessionScreenProps) {
  return <Chat source={{streamId, threadBinding, linkedHistory, promiseReceipts, sourceNavigation}} actions={{onHomeAnchorMissing}} extras={extras} />;
}

function SessionChat(props: SessionScreenProps & HistoryProps) {
  const { streamId, header, questionsInHeader = false, onHomeAnchorMissing, threadBinding, sourceNavigation, conversationVisible = true } = props;
  const embedded = header !== undefined;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const windowDimensions = useWindowDimensions();
  const isFocused = useIsFocused();
  const params = useLocalSearchParams<{ reports?: string; reportHarness?: string; openStatus?: string; agentHistory?: string; agentHistoryGeneration?: string; homeMessageId?: string; homeHistorySource?: string; homeHistoryAnchor?: string }>();
  const routeAgentHistoryId = decodeURIComponent(params.agentHistory || '');
  const activeHarnessRuntime = getHarnessRuntime();
  const reportViewerHarnessRunId = activeHarnessRuntime?.getParam('scenario_run_id') || '';
  const reportViewerHarnessRoute =
    params.reportHarness === '1' &&
    reportViewerHarnessRunId.length > 0 &&
    streamId === `fixture:report-viewer:${reportViewerHarnessRunId}` &&
    activeHarnessRuntime?.isArmed() === true &&
    activeHarnessRuntime.hasAction('open_report_viewer');
  const { token, isReady, reload: reloadToken } = usePentacleToken();
  const actions = usePentacleStreamActions();
  const {history} = props;
  const { scroll, copyFromChat, copiedTargetId, viewerGallery, isDragging, setIsDragging, timeZone } = history;
  const { reader, isAtBottomRef, gestureRef, setAtBottom, transcriptRef, afterAdmission } = scroll;
  const [menuVisible, setMenuVisible] = useState(false);
  const [reportsVisible, setReportsVisible] = useState(false);
  const [statusOverlayOpen, setStatusOverlayOpen] = useState(false);
  const [agentThreadTarget, setAgentThreadTarget] = useState<AgentThreadHistoryTarget | null>(null);
  const [appState, setAppState] = useState<AppStateStatus | null>(() => AppState.currentState);
  const [renameVisible, setRenameVisible] = useState(false);
  const [visibleRows, setVisibleRows] = useState(INITIAL_TRANSCRIPT_ROWS);
  const [expandedEarlierLocalScope, setExpandedEarlierLocalScope] = useState<string>();
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [transcriptReady, setTranscriptReady] = useState(false);
  const [harnessExpandedRowId, setHarnessExpandedRowId] = useState<string | null>(null);
  const [selectionOverlayOpen, setSelectionOverlayOpen] = useState(false);
  const [questionSubmitting, setQuestionSubmitting] = useState(false);
  const [questionSubmitError, setQuestionSubmitError] = useState<string | null>(null);
  const [questionPageIndex, setQuestionPageIndex] = useState(0);
  const [questionOverlayOpen, setQuestionOverlayOpen] = useState(false);
  const [questionVoiceFooterBottom, setQuestionVoiceFooterBottom] = useState<number | null>(null);
  const [questionAnswerProjections, setQuestionAnswerProjections] = useState<Record<string, SessionQuestionAnswerProjection>>({});
  const [locallyResolvedNotificationIds, setLocallyResolvedNotificationIds] = useState<Set<string>>(() => new Set());
  const [locallyResolvedQuestionKeys, setLocallyResolvedQuestionKeys] = useState<Set<string>>(() => new Set());
  const [locallyDismissedQuestionKey, setLocallyDismissedQuestionKey] = useState<string | null>(null);
  // A1 (photo/camera send): the tapped attachment shown full-screen in the viewer.

  const nextQuestionAnswerAttemptIdRef = useRef(0);
  const transcriptScrollOffsetRef = useRef(0);
  const transcriptVisibleAnchorRef = useRef<{ id: string | null; seq: number | null; index: number | null } | null>(null);
  const transcriptLiveAnchorSampleCountRef = useRef(0);
  const questionSubmissionInFlightRef = useRef(false);
  const historyDeepLinkConsumedRef = useRef('');

  const lastScrollTelemetryRef = useRef('');
  const transcriptProbeLoadCountRef = useRef(0);
  const transcriptLoadEarlierProbeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transcriptLiveAnchorSampleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transcriptLoadEarlierProbeStateRef = useRef({
    streamId: '',
    shouldRenderTranscript: false,
    loadingEarlier: false,
    isAtBottom: true,
    transcriptCount: 0,
    firstSeq: null as number | null,
    lastSeq: null as number | null,
    uniqueSeqCount: 0,
    seqsContiguous: false,
    remainingCount: 0,
    hasOlderHistoryPage: false,
  });
  const loadEarlierPageRef = useRef<() => void>(() => {});
  // What a pull that reads several pages needs from the render after each: the rows drawn, and the chat shown.
  const drawnRowsRef = useRef(0);
  const pulledStreamRef = useRef(streamId);
  const transcriptProbeScrolledRef = useRef(false);
  const transcriptScrollAnchorReadyRef = useRef(false);
  const transcriptLiveVisibleSeqRef = useRef<number | null>(null);
  const loadEarlierAffordanceLoggedRef = useRef(false);
  const openEntrySourceRef = useRef<StreamOpenEntrySource>('cold-jump');
  const openTelemetryRef = useRef<{ streamId: string; spinner: boolean; instant: boolean } | null>(null);
  const chatOpenCorrelationIdRef = useRef<string | null>(null);
  const chatOpenShellPaintedForRef = useRef<string | null>(null);
  const chatOpenAuthoritativeRowPaintedForRef = useRef<string | null>(null);
  const historyRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Reads this chat has sent on the connection without a complete answer since. Each next one waits longer.
  const historyAttemptsRef = useRef({ streamId, count: 0, due: true });
  const historyBackfillRenderedRef = useRef<Set<string>>(new Set());
  // Loading recovery (FEAT-LOAD-RECOVERY): the resilient session summary
  // (`last_event_at`) advances even when a one-shot live `chat.event` frame is
  // dropped on a lossy link, so when the summary outruns the newest event we
  // actually hold we refetch this stream's recent history to backfill the gap.
  // Debounced + cooled down (and re-armed by `recoveryTick`) so a working turn's
  // summary churn cannot storm the daemon. Deliberately bypasses
  // Bucket coverage owns the ordinary mount backfill state; this ref only
  // deduplicates the separate summary-behind recovery request.
  const recoveryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recoveryLastDispatchRef = useRef(0);
  const recoveryFetchStreamsRef = useRef<Set<string>>(new Set());
  // Recovery reads answered since the newest event held, or the summary's newest message, last changed. Each next one waits longer.
  const recoveryAnsweredRef = useRef({ have: '', count: 0 });
  // B1: latest busy-turn state for the (closure-captured) send handler — a send is
  // queued vs. dispatched based on the turn state at the moment of the tap.
  const isWorkingRef = useRef(false);
  // B1 (multi-ESC debounce, D4): identity of the working turn for which an
  // interrupt has already been issued. Spamming ESC within ONE working turn is a
  // no-op (exactly one effective `send.interrupt` per turn — ESC#2 would cancel
  // auto-flushed queued work); a NEW working turn (different identity) re-arms it.
  const escLatchRef = useRef<string | null>(null);
  const [composerNotice, setComposerNotice] = useState<string | null>(null);
  const [interruptRetryIdentity, setInterruptRetryIdentity] = useState<string | null>(null);
  const [historyRetryToken, setHistoryRetryToken] = useState(0);
  const [recoveryTick, setRecoveryTick] = useState(0);
  // FEAT-LOAD-RECONNECTING-HINT: true once the loading state has been showing
  // for a while, so a long load (lossy link / offline) surfaces a "Reconnecting…"
  // affordance instead of a bare spinner.
  const [loadingRunningLong, setLoadingRunningLong] = useState(false);
  const [historyBackfillReadyKey, setHistoryBackfillReadyKey] = useState('');
  const [showToolActions] = useUserPreference('showToolActions');
  const [showTurnDuration] = useUserPreference('showTurnDuration');
  const reportsDeepLinkConsumedRef = useRef(false);

  useEffect(() => {
    if (params.openStatus !== '1') return;
    setStatusOverlayOpen(true);
    router.setParams({ openStatus: undefined } as any);
  }, [params.openStatus, router]);

  useEffect(() => {
    if (!isFocused) setStatusOverlayOpen(false);
  }, [isFocused]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', setAppState);
    return () => subscription.remove();
  }, []);

  useEffect(() => () => setStatusOverlayOpen(false), [streamId]);

  // Only Chats row opens participate in the coordinator. Focus is the
  // destination acknowledgement; mismatched and late acks are ignored there.
  useLayoutEffect(() => {
    if (!isFocused || !streamId) return;
    const correlationId = acknowledgeChatRowNavigationIntent(streamId);
    if (!correlationId) return;
    chatOpenCorrelationIdRef.current = correlationId;
    chatOpenShellPaintedForRef.current = null;
    chatOpenAuthoritativeRowPaintedForRef.current = null;
  }, [isFocused, streamId]);

  // Harness-only: register the composer's `handleSend` closure with
  // `harnessRuntime` so `dispatchSend(streamId, text)` can drive the send
  // path from a scenario action. Production bundles dead-code this branch
  // — the env var is `undefined` and the conditional collapses, so the
  // prop passed to `ComposerBar` is `undefined` and `ComposerBar`'s
  // `useEffect` short-circuits.
  // Spec: public behavior contract Stage 2
  // §"Compose-driving plumbing"
  const harnessSendHandlerRegistrar = useMemo<
    ((fn: ((request: HarnessSendRequest) => Promise<void>) | null) => void) | undefined
  >(() => {
    if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime) return undefined;
    const runtime = harnessRuntime;
    let unregister: (() => void) | null = null;
    return (fn) => {
      if (unregister) {
        unregister();
        unregister = null;
      }
      if (fn === null) return;
      unregister = runtime.registerSendHandler(streamId, fn, () => isWorkingRef.current);
    };
  }, [streamId]);

  const shellSlice = usePentacleStreamSelectorWhen(
    isFocused,
    (state) => selectSessionShellSliceForScreen(state, isFocused ? streamId : ''),
    sameSessionShellSliceForScreen,
  );
  const shellSelectorAvailable = hasSessionShellSelector();
  const shouldSelectTranscript = shouldSelectChatOpenTranscript(
    isFocused,
    shellSelectorAvailable,
    transcriptReady,
  );
  // The chat-open shell defers the heavy transcript selector to
  // InteractionManager. That is right for the mount frame, but rows arriving
  // while the deferral is still pending must not wait for it: without this the
  // first assistant event of a fresh chat sits in stream state, unrendered,
  // until the interaction/rAF flush.
  const transcriptPromotionBaselineRef = useRef<{ streamId: string; rows: number } | null>(null);
  useEffect(() => {
    if (!isFocused) {
      transcriptPromotionBaselineRef.current = null;
      return;
    }
    const baseline = transcriptPromotionBaselineRef.current;
    if (!baseline || baseline.streamId !== streamId) {
      transcriptPromotionBaselineRef.current = { streamId, rows: shellSlice.retainedRows };
      return;
    }
    if (shouldPromoteChatOpenTranscript(transcriptReady, baseline.rows, shellSlice.retainedRows)) {
      setTranscriptReady(true);
    }
  }, [isFocused, streamId, shellSlice.retainedRows, transcriptReady]);

  // Subscribed for the whole focused lifetime, not just once the transcript is
  // released: toggling `enabled` here tore the subscription down and rebuilt it
  // at the deferral boundary, so live rows could only reach the screen on the
  // next flush. The heavy derivation stays gated by the selector body below.
  const streamSlice = usePentacleStreamSelectorWhen(
    isFocused,
    (state) => shouldSelectTranscript
      ? selectStreamSlice(
        state,
        isFocused ? streamId : '',
        { visibleCount: visibleRows, includeDraft: false, showToolActions, showTurnDuration, earlierLocalScope: expandedEarlierLocalScope },
      )
      : selectStreamSlice(state, ''),
    Object.is,
  );
  // Changes when a Send now request starts or ends; queued rows re-render from the service query.
  const sendNowVersion = usePentacleStreamSelectorWhen(isFocused, selectSendNowVersion, Object.is);
  const connectionSlice = usePentacleStreamSelectorWhen(
    isFocused,
    selectPentacleConnectionSlice,
    samePentacleConnectionSlice,
  );
  // Newer rows may be missing here: they wait for an answer, or none has come since the connection ended.
  const chatBehind = usePentacleStreamSelectorWhen(isFocused, (state) => {
    const chat = selectChatBehind(state);
    return chat?.streamId === streamId ? chat : undefined;
  }, Object.is);
  const transcriptPeerSources = usePentacleStreamSelectorWhen(
    isFocused,
    (state) => (state.events ?? [])
      .filter((event: PentacleEvent) => event.stream_id === streamId)
      .map((event: PentacleEvent) => ({
        id: String(event.optimistic_id || event.daemon_seq),
        sourceStreamId: String(event.raw?.sender || parsePeerAgentMessage(event.text)?.fromStreamId || ''),
      })),
    (left, right) => left.length === right.length && left.every((item, index) => (
      item.id === right[index]?.id && item.sourceStreamId === right[index]?.sourceStreamId
    )),
  );
  const historyLoadState = usePentacleStreamSelectorWhen(
    isFocused,
    (state) => selectStreamEventsLoadState(state, isFocused ? streamId : ''),
    sameStreamEventsLoadState,
  );
  const questionNotifications = usePentacleStreamSelectorWhen(
    isFocused,
    (state) => ((state.notifications ?? []) as PentacleNotification[]).filter(
      (notification) => isAgentQuestionNotification(notification) && agentQuestionSurfaceStreamId(notification) === streamId,
    ),
    sameNotificationIds,
  );
  const optimisticQuestionAnswerIdentities = usePentacleStreamSelectorWhen(
    isFocused,
    selectOptimisticQuestionAnswerIdentities,
    (left, right) => left.length === right.length && left.every((identity, index) => (
      identity.notificationId === right[index]?.notificationId &&
      identity.questionId === right[index]?.questionId
    )),
  );
  const pendingDurableNotificationIds = useMemo(() => {
    return fullyCoveredOptimisticQuestionNotificationIds(
      questionNotifications,
      optimisticQuestionAnswerIdentities,
    );
  }, [optimisticQuestionAnswerIdentities, questionNotifications]);
  const openQuestionIds = questionNotifications.filter(isOpenAgentQuestionNotification).map(item => item.notification_id).join('\n');
  const durableQuestionNotifications = useMemo(() => {
    const openIds = new Set(openQuestionIds.split('\n'));
    return questionNotifications.filter(item => openIds.has(item.notification_id));
  }, [questionNotifications, openQuestionIds]);
  const authoritativeQuestionAnswerProjections = useMemo(
    () => questionNotifications.flatMap(resolvedDurableQuestionProjections),
    [questionNotifications],
  );
  const {
    connecting: streamConnecting,
    hasHydrated,
    session: selectedSession,
    detail,
    hasOlderHistoryPage,
    confirmedOlderHistoryPage,
    specStatuses,
    turn,
    workingState,
    sending,
    sendingImmediate,
    earlierLocalMessageIds,
    earlierLocalScope,
    earlierLocalRows,
  } = streamSlice;
  // Answered questions are read after the connection. Until then their closed cards are those of the saved picture.
  const answersPlace = React.useContext(SavedPlace);
  if (useTranscriptQuestionBackfill(streamId, isFocused && connectionSlice.connected, detail?.transcriptItems, true)) answersPlace?.spent.add('answers');
  const answersWait = !!answersPlace?.shown && !answersPlace.spent.has('answers');
  const shownAnswers = useMemo(() => answersWait ? answersPlace.shown!.rows.flatMap((row): QuestionTimelineItem[] =>
    row.answered && row.row?.timestamp ? [{ ...row.row as PentacleTranscriptItem, answerTimestamp: row.row.timestamp, answered: row.answered }] : []) : undefined, [answersWait, answersPlace?.shown]);
  const historyFetchInFlight = historyLoadState.requestStatus === 'loading' ||
    historyLoadState.requestStatus === 'prefetching';
  const session = selectedSession ?? shellSlice.session;
  const inlineSecretViews = useMemo(() => Platform.OS === 'ios' ? questionNotifications.flatMap(notification => {
    const card = inlineSecretViewForChat(notification, {
      streamId, generation: session?.session_generation, threadId: threadBinding?.threadId,
      assistantHome: streamId === ASSISTANT_STREAM_ID,
    });
    return card ? [card] : [];
  }) : [], [questionNotifications, streamId, session?.session_generation, threadBinding?.threadId]);
  const title = detail?.title || (session ? displayTitleForShell(session) : 'Chat');
  const statusOverlayCard = session?.status_card ?? {
    goal: 'Nexus status',
    plan: [],
    update: 'No current Nexus status card.',
    updated_at: session?.last_event_at || new Date(0).toISOString(),
  };
  // A tap can set the flag on a session with no card; only a rendered overlay covers the chat.
  const statusOverlayShown = statusOverlayOpen && !!session && (!!session.status_card || session.role === 'nexus');
  const transcriptPeerSourceById = useMemo(
    () => new Map(transcriptPeerSources.map((item) => [item.id, item.sourceStreamId])),
    [transcriptPeerSources],
  );
  const directChildForTranscript = useCallback((item: PentacleTranscriptItem): ChildAgent | null => {
    if (session?.role !== 'nexus' || item.eventCase !== 'peer-agent-message' || item.disclosure?.mode !== 'collapsed-preview') return null;
    const senderStreamId = transcriptPeerSourceById.get(item.id);
    return session.agents?.find((child: ChildAgent) => child.stream_id === senderStreamId) ?? null;
  }, [session?.agents, session?.role, transcriptPeerSourceById]);
  useEffect(() => {
    if (!agentThreadTarget) return;
    const current = session?.role === 'nexus'
      ? session.agents?.find((child: ChildAgent) => child.stream_id === agentThreadTarget.child.stream_id && child.session_generation === agentThreadTarget.child.session_generation)
      : undefined;
    if (!current || (agentThreadTarget.parentGeneration && session?.session_generation !== agentThreadTarget.parentGeneration)) {
      setAgentThreadTarget(null);
    }
  }, [agentThreadTarget, session?.agents, session?.role, session?.session_generation]);
  useEffect(() => {
    const routeKey = `${streamId}:${routeAgentHistoryId}:${params.agentHistoryGeneration || ''}`;
    if (!routeAgentHistoryId || historyDeepLinkConsumedRef.current === routeKey || session?.role !== 'nexus') return;
    const child = session.agents?.find((candidate: ChildAgent) => (
      candidate.stream_id === routeAgentHistoryId &&
      (!params.agentHistoryGeneration || candidate.session_generation === params.agentHistoryGeneration)
    ));
    if (!child) return;
    historyDeepLinkConsumedRef.current = routeKey;
    setStatusOverlayOpen(true);
    setAgentThreadTarget({ parentStreamId: streamId, parentGeneration: session.session_generation ?? null, child });
  }, [params.agentHistoryGeneration, routeAgentHistoryId, session?.agents, session?.role, session?.session_generation, streamId]);
  const confirmed = React.useContext(ChatConfirmed);
  const sessionSendEligible = confirmed && isPentacleSessionSendEligible(shellSlice.session ?? selectedSession);
  const voiceSurfaceId = useVoiceSurface({
    page_id: streamId === ASSISTANT_STREAM_ID ? 'assistant' : 'chat',
    title: streamId === ASSISTANT_STREAM_ID ? selectAssistantIdentity({ sessions: getPentacleStreamState?.()?.sessions ?? [] }).name : title,
    ...(streamId === ASSISTANT_STREAM_ID ? {} : { entity_id: streamId }),
  }, conversationVisible && isFocused && !!session && !statusOverlayShown && !questionOverlayOpen && !menuVisible && !renameVisible && !reportsVisible && !viewerGallery && !agentThreadTarget, { chat: true });
  const connecting = streamConnecting || shellSlice.connecting;
  useEffect(() => {
    if (!isFocused || !connectionSlice.connected || !streamId) return;
    void listReports(streamId).then(() => {
      if (params.reports === '1' && !reportsDeepLinkConsumedRef.current) {
        reportsDeepLinkConsumedRef.current = true;
        setReportsVisible(true);
      }
    }).catch(() => undefined);
  }, [connectionSlice.connected, isFocused, params.reports, streamId]);
  const voiceState = useVoiceDelivery();
  const hasPendingVoice = voiceState.takes.some(t => t.streamId === streamId);
  const hasQuestionAnswerProjection = Object.keys(questionAnswerProjections).length > 0 || authoritativeQuestionAnswerProjections.length > 0;
  const questionTimelineEvents = usePentacleStreamSelectorWhen(
    isFocused && hasQuestionAnswerProjection,
    (snapshot) => peekEventsForStream(snapshot, streamId),
    (left, right) => left === right || (left.length === right.length && left.every((event, index) => event === right[index])),
  );
  const questionEventTimestamps = useMemo(() => new Map(
    questionTimelineEvents.flatMap((event) => [
      [String(event.daemon_seq), event.timestamp] as const,
      ...(event.optimistic_id ? [[event.optimistic_id, event.timestamp] as const] : []),
    ]),
  ), [questionTimelineEvents]);
  const hasOptimisticPending = Boolean(
    detail?.transcriptItems.some((item) => item.pending) ||
    Object.values(questionAnswerProjections).some((projection) => projection.pending),
  );
  const turnBusy = turn.phase === 'pending' || turn.phase === 'working';
  const turnWorking = turn.phase === 'working';
  const turnStart = workingTurnStart(session);
  // B1: keep the send-handler closure reading the live turn-busy state.
  isWorkingRef.current = turnBusy;
  // A projected composite turn overrides stale local activity for display only.
  // Dispatch and queue decisions still use turnBusy.
  const unresponsive = detail?.status === 'unresponsive';
  const showWorking = !unresponsive && (turnStart === undefined
    ? Boolean(session?.working) || turnWorking
    : turnStart !== null);
  const headerStatus = unresponsive ? 'unresponsive' : showWorking ? 'working' : sending ? 'sending' : 'idle';
  const headerStatusLabel = unresponsive ? 'Session unresponsive — tmux did not answer' : undefined;
  const fluidWorkingSeconds = useFluidWorkingSeconds(
    showWorking ? workingElapsedSeconds(turnStart, workingState) : null, turnStart,
  );
  const workingIdentity = `${turn.optimisticId ?? ''}:${turn.sentAt ?? ''}`;
  const compositeSession = session?.session_kind === 'assistant_composite';
  // Queued rows are the ones the transcript marks queued while the agent works.
  const hasQueuedRows = Boolean(detail?.transcriptItems.some((item) => item.queuedWhileWorking === true));
  useEffect(() => { if (!showWorking && !hasQueuedRows) setComposerNotice(null); }, [showWorking, hasQueuedRows]);
  const handleVisibleHeaderStatusCommit = useCallback((status: 'sending' | 'working') => {
    const optimisticId = turn.optimisticId;
    const matchesTurn = status === 'sending' ? turn.phase === 'pending' : turn.phase === 'working';
    if (!matchesTurn || !optimisticId) return;
    logHarnessHeaderStatusRender(streamId, optimisticId, status);
  }, [streamId, turn.optimisticId, turn.phase]);
  // B1 (send-while-working queue): queued sends normally dispatch to the daemon
  // as soon as their payload is ready, even while the agent is still working, so
  // daemon-side batch-on-idle can hold and flush the FIFO set as one turn. This
  // idle effect remains a defensive fallback for any legacy-held row.
  // Drive the flush only from actual legacy-held presence
  // (sendState='queued' ⇔ turn_queued); durable queued-origin presentation must
  // not trigger a no-op flush on every return to idle.
  const hasHeldSends = Boolean(detail?.transcriptItems.some((item) => item.sendState === 'queued'));
  useEffect(() => {
    if (hasHeldSends && turn.phase === 'idle') {
      actions.flushQueuedSends(streamId);
    }
  }, [hasHeldSends, turn.phase, streamId, actions]);
  useEffect(() => {
    if (interruptRetryIdentity && (!showWorking || interruptRetryIdentity !== workingIdentity)) {
      setInterruptRetryIdentity(null);
    }
  }, [interruptRetryIdentity, showWorking, workingIdentity]);
  // B1 (multi-ESC debounce, D4): issue exactly one `send.interrupt` per working
  // turn. The latch is keyed to the working turn's identity (optimisticId+sentAt),
  // so repeat presses in the same turn no-op and a new working turn re-arms it. A
  // failed interrupt RPC re-arms THIS turn so the user can retry. A daemon-only
  // working session (no local turn) has no optimisticId/sentAt → a stable empty
  // identity (":") that still latches gracefully: one effective interrupt, no
  // re-arm (acceptable — there is no client-held queue in that case), no crash.
  const handleInterruptPress = useCallback(() => {
    const identity = workingIdentity;
    if (escLatchRef.current === identity) return;
    escLatchRef.current = identity;
    setInterruptRetryIdentity(null);
    // Stop never clears the provider queue: say so while queued rows remain.
    setComposerNotice(hasQueuedRows ? 'Stopped. Queued messages run next' : null);
    void actions.interruptSend(streamId)
      .then((result) => {
        if (shouldRetryInterrupt(result)) {
          if (escLatchRef.current === identity) escLatchRef.current = null;
          setInterruptRetryIdentity(identity);
        } else if (wasEscapeDeliveredUnconfirmed(result)) {
          // The daemon cannot observe the landing, so a delivered Escape is
          // acknowledged as sent, not as failed. The turn's one Escape stays spent.
          setComposerNotice(hasQueuedRows ? 'Stop requested. Waiting for queued messages to start.' : 'Stop sent');
        }
      })
      .catch(() => {
        if (escLatchRef.current === identity) escLatchRef.current = null;
      });
  }, [actions, hasQueuedRows, streamId, workingIdentity]);
  const detailHasHydrated = Boolean(hasHydrated);
  const transcriptRowCount = detail?.transcriptItems.length ?? 0;
  const legacyHasContent = transcriptRowCount > 0 || hasQuestionAnswerProjection || hasPendingVoice;
  const legacyLoaded = historyLoadState.currentGenerationComplete || legacyHasContent || turnBusy || hasOptimisticPending;
  const legacyHydrating = !legacyHasContent && (!legacyLoaded || historyFetchInFlight);
  const chatOpenLoadState = shellSelectorAvailable
    ? selectChatOpenLoadState({
      preview: Boolean(shellSlice.preview),
      retainedRows: shellSlice.retainedRows + (hasQuestionAnswerProjection ? 1 : 0) + (hasPendingVoice ? 1 : 0),
      connected: shellSlice.connected,
      request: shellSlice.request,
    })
    : {
      shell: legacyLoaded && !legacyHasContent ? 'empty' as const : 'none' as const,
      list: legacyHasContent ? 'authoritative' as const : 'deferred' as const,
      spinner: legacyHydrating,
      status: legacyHydrating ? 'syncing' as const : legacyHasContent ? 'ready' as const : 'empty' as const,
    };
  const detailIsHydrating = chatOpenLoadState.spinner;
  const isLoadedEmpty = chatOpenLoadState.status === 'empty';
  // An empty chat spins at once: until its answer nobody knows that it has no messages.
  const loadingNewer = !!chatBehind && (chatBehind.slow || isLoadedEmpty);
  const emptyStateVisible = isFocused && transcriptReady && isLoadedEmpty;
  const shouldRenderTranscript = isFocused &&
    (transcriptReady || !shellSelectorAvailable || hasPendingVoice) &&
    chatOpenLoadState.list === 'authoritative';
  const transcriptProbeSeqs = (detail?.transcriptItems ?? [])
    .map((item) => item.correlatedDaemonSeq ?? Number(item.id))
    .filter((seq): seq is number => Number.isFinite(seq));
  const transcriptProbeUniqueSeqs = new Set(transcriptProbeSeqs);
  const transcriptProbeSeqsContiguous = transcriptProbeSeqs.length > 0
    && transcriptProbeUniqueSeqs.size === transcriptProbeSeqs.length
    && Math.max(...transcriptProbeSeqs) - Math.min(...transcriptProbeSeqs) + 1 === transcriptProbeSeqs.length;
  transcriptLoadEarlierProbeStateRef.current = {
    streamId,
    shouldRenderTranscript,
    loadingEarlier,
    isAtBottom: isAtBottomRef.current,
    transcriptCount: detail?.transcriptItems.length ?? 0,
    firstSeq: (detail?.transcriptItems[0]?.correlatedDaemonSeq ?? Number(detail?.transcriptItems[0]?.id)) || null,
    lastSeq: (detail?.transcriptItems[detail.transcriptItems.length - 1]?.correlatedDaemonSeq ?? Number(detail?.transcriptItems[detail.transcriptItems.length - 1]?.id)) || null,
    uniqueSeqCount: transcriptProbeUniqueSeqs.size,
    seqsContiguous: transcriptProbeSeqsContiguous,
    remainingCount: detail?.remainingCount ?? 0,
    hasOlderHistoryPage,
  };
  // FEAT-LOAD-RECONNECTING-HINT: while genuinely loading, surface "Reconnecting…"
  // when the socket is down/connecting or the load has been running long (the
  // history fetch keeps retrying with backoff underneath — we never blank out).
  const reconnectingHintVisible = detailIsHydrating && !loadingNewer &&
    (loadingRunningLong || connectionSlice.connecting || !connectionSlice.connected);
  const chrome = useMemo(() => hostChrome(session?.host || '', session?.session_kind ?? null), [session?.host, session?.session_kind]);
  const activeQuestionRenderKey = session?.question ? buildQuestionKey(session.question) : '';
  const activeQuestionAnsweredDurably = !!session?.question && questionNotifications.some(
    (notification) => terminalAgentQuestionMatchesSessionQuestion(notification, session.question)
      || (isSecretViewQuestionNotification(notification) && agentQuestionMatchesSessionQuestion(notification, session.question)),
  );
  const activeQuestionAnsweredOptimistically = !!session?.question && questionNotifications.some(
    (notification) => pendingDurableNotificationIds.has(notification.notification_id) &&
      agentQuestionMatchesSessionQuestion(notification, session.question),
  );
  const activeQuestionHidden = activeQuestionAnsweredDurably || activeQuestionAnsweredOptimistically || !!(
    activeQuestionRenderKey && locallyDismissedQuestionKey === activeQuestionRenderKey
  );
  const durableQuestionCards = useMemo(
    () => durableQuestionNotifications
      .filter((notification) => !locallyResolvedNotificationIds.has(notification.notification_id))
      .map((notification) => durableQuestionCardModel(notification))
      .filter((model): model is DurableQuestionCardModel => !!model && !isTypedQuestionModel(model)),
    [durableQuestionNotifications, locallyResolvedNotificationIds],
  );
  const visibleDurableQuestionCards = useMemo(
    () => durableQuestionCards.filter(
      (model) => !pendingDurableNotificationIds.has(model.notification.notification_id),
    ),
    [durableQuestionCards, pendingDurableNotificationIds],
  );
  const questionFlowEntries = useMemo<MobileQuestionEntry<SessionQuestionSource>[]>(() => {
    if (threadBinding) return [];
    const paneEntries = session?.question && !activeQuestionHidden
      ? mobileQuestionItems(session.question).map((question, itemIndex) => ({
        key: `pane:${activeQuestionRenderKey}:${itemIndex}`,
        question,
        source: { kind: 'pane' as const, parent: session.question as PentacleQuestion, itemIndex },
        locked: !!(session.question?.scan_incomplete && question.index !== Number(session.question.active_index || 0)),
      }))
      : [];
    const durableEntries = durableQuestionCards.flatMap((model) => mobileQuestionItems(model.question).map((question, itemIndex) => ({
      key: `durable:${model.notification.notification_id}:${itemIndex}`,
      question,
      source: { kind: 'durable' as const, model, itemIndex },
    })));
    return [...paneEntries, ...durableEntries];
  }, [threadBinding, activeQuestionHidden, activeQuestionRenderKey, durableQuestionCards, session?.question]);
  const canonicalQuestionEntries = useMemo(
    () => questionFlowEntries.filter((entry) => {
      if (entry.source.kind !== 'durable') return true;
      const { model, itemIndex } = entry.source;
      const item = model.items[itemIndex];
      if (pendingDurableNotificationIds.has(model.notification.notification_id)) return false;
      if (locallyResolvedQuestionKeys.has(durableAnswerProjectionKey(model.notification.notification_id, item, itemIndex))) return false;
      if (optimisticQuestionAnswerIdentities.some((identity) => (
        identity.notificationId === model.notification.notification_id && identity.questionId === item.questionId
      ))) return false;
      const rawItems = (model.notification.question as { questions?: { state?: string; answer?: unknown }[] })?.questions;
      const rawItem = rawItems?.[itemIndex];
      return !rawItem || ((rawItem.state == null || rawItem.state === 'open') && rawItem.answer == null);
    }),
    [locallyResolvedQuestionKeys, optimisticQuestionAnswerIdentities, pendingDurableNotificationIds, questionFlowEntries],
  );
  const questionFlow = useMobileQuestionFlow(questionFlowEntries);
  const visibleUnansweredQuestionCount = canonicalQuestionEntries.filter(
    (entry) => !questionFlow.answered.has(entry.key),
  ).length;
  const visibleQuestionFlow = {
    ...questionFlow,
    unansweredCount: visibleUnansweredQuestionCount,
    allAnswered: canonicalQuestionEntries.length > 0 && visibleUnansweredQuestionCount === 0,
  };
  const activeQuestionPageIndex = Math.min(questionPageIndex, Math.max(0, canonicalQuestionEntries.length - 1));
  const visibleVoiceQuestion = canonicalQuestionEntries[activeQuestionPageIndex];
  const visibleVoiceQuestionId = visibleVoiceQuestion?.source.kind === 'durable'
    ? visibleVoiceQuestion.source.model.items[visibleVoiceQuestion.source.itemIndex]?.questionId
    : undefined;
  useVoiceSurface({ page_id: 'questions', title: 'Questions', ...(visibleVoiceQuestionId ? { question_id: visibleVoiceQuestionId } : {}) },
    conversationVisible && isFocused && questionOverlayOpen, { priority: 1, bottom: questionVoiceFooterBottom ?? 112 + insets.bottom, top: Math.max(insets.top, 12) + 80 });
  const questionPagerIdentity = canonicalQuestionEntries.map((entry) => entry.key).join('|');

  useEffect(() => {
    if (!isFocused || !streamId) return undefined;
    logHarnessUiTrace('session_screen_mount', {
      stream_id: streamId,
      route_focused: isFocused,
    });
    return () => {
      logHarnessUiTrace('session_screen_unmount', {
        stream_id: streamId,
      });
    };
  }, [isFocused, streamId]);

  useEffect(() => {
    if (!isFocused || !streamId) return;
    logHarnessUiTrace('session_screen_render_state', {
      stream_id: streamId,
      transcript_count: transcriptRowCount,
      visible_rows: visibleRows,
      detail_is_hydrating: detailIsHydrating,
      transcript_ready: transcriptReady,
      history_fetch_in_flight: historyFetchInFlight,
      history_coverage_complete: historyLoadState.currentGenerationComplete,
      history_coverage_fresh: historyLoadState.fresh,
      history_request_status: historyLoadState.requestStatus,
      has_older_history_page: hasOlderHistoryPage,
      should_render_transcript: shouldRenderTranscript,
      empty_state_visible: emptyStateVisible,
      turn_phase: turn.phase,
      working: showWorking,
      sending,
      sending_immediate: sendingImmediate,
      has_optimistic_pending: hasOptimisticPending,
      latest_event_at: detail?.latestEventAt ?? null,
      session_last_event_at: session?.last_event_at ?? null,
    });
  }, [
    detail?.latestEventAt,
    detailIsHydrating,
    emptyStateVisible,
    hasOlderHistoryPage,
    hasOptimisticPending,
    historyFetchInFlight,
    historyLoadState,
    isFocused,
    sending,
    sendingImmediate,
    session?.last_event_at,
    shellSlice.preview?.key,
    shellSlice.request,
    shellSlice.retainedRows,
    shouldRenderTranscript,
    showWorking,
    streamId,
    transcriptReady,
    transcriptRowCount,
    turn.phase,
    visibleRows,
  ]);

  useEffect(() => {
    if (process.env.EXPO_PUBLIC_HARNESS === '1') require('../../../src/utils/m1Diagnostic').m1Diagnostic('overlay_state', { origin: 'render', stream_id: streamId, open: questionOverlayOpen });
  }, [questionOverlayOpen, streamId]);

  useEffect(() => {
    setQuestionPageIndex(0);
  }, [questionPagerIdentity]);

  useEffect(() => {
    const nextIndex = Math.min(questionPageIndex, Math.max(0, canonicalQuestionEntries.length - 1));
    if (nextIndex !== questionPageIndex) setQuestionPageIndex(nextIndex);
    if (canonicalQuestionEntries.length === 0) {
      if (process.env.EXPO_PUBLIC_HARNESS === '1') require('../../../src/utils/m1Diagnostic').m1Diagnostic('close_request', { origin: 'no_entries', stream_id: streamId });
      setQuestionOverlayOpen(false);
    }
  }, [canonicalQuestionEntries.length, questionPageIndex]);

  // Harness-only: scenarios armed with `auto_open_question_overlay` get the
  // user-equivalent question-FAB press as soon as unanswered questions exist.
  // The redesigned question surface renders inside the full-screen overlay,
  // so telemetry-await scenarios (`question:card_rendered`) need this
  // deterministic open. Mirrors the
  // QuestionFab onPress exactly; production bundles dead-code the branch
  // (harnessRuntime is null without EXPO_PUBLIC_HARNESS).
  useEffect(() => {
    if (!harnessRuntime?.hasAction('auto_open_question_overlay')) return;
    if (questionOverlayOpen || canonicalQuestionEntries.length === 0) return;
    setQuestionPageIndex(0);
    setQuestionSubmitError(null);
    setQuestionOverlayOpen(true);
  }, [canonicalQuestionEntries.length, questionOverlayOpen]);

  const beginQuestionAnswerProjection = useCallback((
    source: 'pane' | 'durable',
    key: string,
    text: string,
    notificationId?: string,
    childCount?: number,
  ) => {
    const attemptId = ++nextQuestionAnswerAttemptIdRef.current;
    setQuestionAnswerProjections((current) => ({
      ...current,
      [key]: {
        key,
        attemptId,
        source,
        text,
        answeredAt: new Date().toISOString(),
        pending: true,
        ...(notificationId ? { notificationId } : {}),
        ...(childCount ? { childCount } : {}),
      },
    }));
    return attemptId;
  }, []);
  const settleQuestionAnswerProjection = useCallback((key: string, attemptId: number) => {
    setQuestionAnswerProjections((current) => {
      const projection = current[key];
      if (projection?.attemptId !== attemptId) return current;
      return { ...current, [key]: { ...projection, pending: false } };
    });
  }, []);
  const discardQuestionAnswerProjection = useCallback((key: string, attemptId: number) => {
    setQuestionAnswerProjections((current) => {
      if (current[key]?.attemptId !== attemptId) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);

  // Reconcile settled in-chat durable answers against a terminal replay failure:
  // when a notification surfaces `client_resolution_error`, drop its stale
  // optimistic row so the transcript stops showing a phantom answer and the
  // question card can re-appear for a manual re-answer.
  // (public behavior contract)
  useEffect(() => {
    const staleKeys = failedDurableAnswerProjectionKeys(questionAnswerProjections, questionNotifications);
    if (staleKeys.length === 0) return;
    setQuestionAnswerProjections((current) => {
      let changed = false;
      const next = { ...current };
      for (const key of staleKeys) {
        if (next[key]) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [questionAnswerProjections, questionNotifications]);

  useEffect(() => {
    if (!session?.question) {
      setLocallyDismissedQuestionKey(null);
      setQuestionSubmitError(null);
    }
  }, [session?.question]);

  const submitQuestionAnswer = useCallback(async (answers: PentacleQuestionAnswerValue[], answeredQuestion?: PentacleQuestion) => {
    if (!session?.question) return false;
    const formatQuestion = answeredQuestion || session.question;
    const questionKey = serverQuestionKey(session.question);
    if (!questionKey) {
      setQuestionSubmitError('Question is missing its server key. Reopen the chat and try again.');
      return false;
    }
    let answerText = '';
    try {
      answerText = buildPentacleQuestionAnswerText({ question: formatQuestion, answers });
    } catch (err) {
      setQuestionSubmitError(err instanceof Error ? err.message : 'Question answer could not be formatted.');
      return false;
    }
    const withNotesCount = answers.filter((answer) => typeof answer.note === 'string' && answer.note.trim()).length;
    const bugRef = withNotesCount > 0
      ? TRACKD_BUG5_NOTES
      : (answers.some((answer) => Array.isArray(answer.selectedOptionIndices)) ? TRACKD_BUG3_MULTISELECT : TRACKD_BUG1_SUBMIT);
    const baseTelemetry = {
      stream_id: streamId,
      host: session.host,
      session_name: session.session_name,
      subsystem: QUESTION_FLOW_SUBSYSTEM,
      bug_ref: bugRef,
      answer_count: answers.length,
      with_notes_count: withNotesCount,
    };
    const projectionKey = `pane:${streamId}`;
    const projectionAttemptId = beginQuestionAnswerProjection('pane', projectionKey, answerText);
    setQuestionSubmitError(null);
    setQuestionSubmitting(true);
    const optimisticId = actions.beginOptimisticQuestionAnswer({ streamId, text: answerText });
    if (!optimisticId) {
      discardQuestionAnswerProjection(projectionKey, projectionAttemptId);
      setQuestionSubmitting(false);
      setQuestionSubmitError('Question answer could not be queued. Try again.');
      return false;
    }
    if (process.env.EXPO_PUBLIC_HARNESS === '1') require('../../../src/utils/m1Diagnostic').m1Diagnostic('close_request', { origin: 'pane_answer', stream_id: streamId });
    setQuestionOverlayOpen(false);
    logTelemetry(QUESTION_ANSWER_SUBMIT_ATTEMPT, baseTelemetry);
    try {
      await questionDispatchWithTimeout(actions.dismissQuestion({
        host: session.host,
        sessionName: session.session_name,
        questionKey,
      }));
      setLocallyDismissedQuestionKey(activeQuestionRenderKey);
    } catch (err) {
      const message = String((err as Error)?.message || err || 'answer_not_delivered');
      const errorCode = String((err as { errorCode?: string })?.errorCode || '');
      if (errorCode !== 'stale_question') {
        actions.discardOptimisticQuestionAnswer(optimisticId);
        discardQuestionAnswerProjection(projectionKey, projectionAttemptId);
        setLocallyDismissedQuestionKey(null);
        setQuestionOverlayOpen(true);
        setQuestionSubmitError(errorCode === 'question_dismiss_failed'
          ? 'Question was not dismissed. Try again.'
          : 'Question submit failed. Try again.');
        logTelemetry(QUESTION_ANSWER_SUBMIT_FAILED, {
          ...baseTelemetry,
          error: message,
          error_code: errorCode,
          retryable: true,
        });
        setQuestionSubmitting(false);
        return false;
      }
      setLocallyDismissedQuestionKey(activeQuestionRenderKey);
    }
    try {
      await questionDispatchWithTimeout(actions.sendMessage({
        host: session.host,
        sessionName: session.session_name,
        text: answerText,
        optimisticId,
      }));
      settleQuestionAnswerProjection(projectionKey, projectionAttemptId);
      logTelemetry(QUESTION_ANSWER_SUBMIT_SENT, baseTelemetry);
      return true;
    } catch (err) {
      discardQuestionAnswerProjection(projectionKey, projectionAttemptId);
      const message = String((err as Error)?.message || err || 'answer_not_delivered');
      const errorCode = String((err as { errorCode?: string })?.errorCode || '');
      setQuestionSubmitError('Answer could not be sent. Retry it from the transcript.');
      logTelemetry(QUESTION_ANSWER_SUBMIT_FAILED, {
        ...baseTelemetry,
        error: message,
        error_code: errorCode,
        retryable: true,
      });
      return true;
    } finally {
      setQuestionSubmitting(false);
    }
  }, [actions, activeQuestionRenderKey, beginQuestionAnswerProjection, discardQuestionAnswerProjection, session, settleQuestionAnswerProjection, streamId]);

  const submitDurableQuestionAnswer = useCallback(async (
    model: DurableQuestionCardModel,
    item: DurableQuestionItemModel,
    answers: MobileQuestionAnswer[],
  ) => {
    const answer = answers[0] || {};
    const questionId = item.questionId;
    let resolution;
    try {
      resolution = buildDurableQuestionResolution(model, item, answer);
    } catch (error) {
      setQuestionSubmitError(String((error as Error)?.message || error));
      return false;
    }
    const optimisticText = buildDurableQuestionAnswerText({
      notificationId: resolution.notification_id,
      actionKind: resolution.action_kind,
      ...(questionId ? { questionId } : {}),
      ...(resolution.text ? { text: resolution.text } : {}),
      ...(resolution.selections ? { selections: durableQuestionDisplaySelections(item, answer) } : {}),
      ...(resolution.custom_text ? { customText: resolution.custom_text } : {}),
      ...(resolution.note ? { note: resolution.note } : {}),
    });
    const itemIndex = Math.max(0, model.items.indexOf(item));
    const projectionKey = durableAnswerProjectionKey(model.notification.notification_id, item, itemIndex);
    const projectionAttemptId = beginQuestionAnswerProjection(
      'durable',
      projectionKey,
      optimisticText,
      resolution.notification_id,
      model.items.length,
    );
    const optimisticId = actions.beginOptimisticQuestionAnswer({
      streamId,
      text: optimisticText,
      notificationId: resolution.notification_id,
      ...(questionId ? { questionId } : {}),
    });
    if (!optimisticId) {
      discardQuestionAnswerProjection(projectionKey, projectionAttemptId);
      setQuestionSubmitError('Question answer could not be queued. Try again.');
      return false;
    }
    setQuestionSubmitError(null);
    setQuestionSubmitting(true);
    if (process.env.EXPO_PUBLIC_HARNESS === '1') require('../../../src/utils/m1Diagnostic').m1Diagnostic('close_request', { origin: 'durable_answer', stream_id: streamId });
    setQuestionOverlayOpen(false);
    try {
      if (!questionId) throw new Error('Question is missing its durable prompt identity.');
      await questionDispatchWithTimeout(actions.answerPrompt({
        questionId,
        ...(resolution.selections ? { selections: resolution.selections } : {}),
        ...(resolution.text || resolution.custom_text || resolution.note
          ? { text: resolution.text || resolution.custom_text || resolution.note }
          : {}),
      }));
      actions.queueOptimisticQuestionAnswer(optimisticId);
      settleQuestionAnswerProjection(projectionKey, projectionAttemptId);
      return true;
    } catch (err) {
      actions.discardOptimisticQuestionAnswer(optimisticId);
      discardQuestionAnswerProjection(projectionKey, projectionAttemptId);
      setQuestionOverlayOpen(true);
      setQuestionSubmitError(String((err as Error)?.message || err || 'Question answer could not be submitted.'));
      return false;
    } finally {
      setQuestionSubmitting(false);
    }
  }, [actions, beginQuestionAnswerProjection, discardQuestionAnswerProjection, settleQuestionAnswerProjection, streamId]);

  const skipCurrentQuestion = useCallback(async () => {
    const entry = canonicalQuestionEntries[activeQuestionPageIndex];
    if (!entry || entry.locked || entry.source.kind !== 'durable' || questionSubmissionInFlightRef.current) return;
    questionSubmissionInFlightRef.current = true;
    try {
      const { model, itemIndex } = entry.source;
      if (await submitDurableQuestionAnswer(model, model.items[itemIndex], [{ text: QUESTION_SKIP_TEXT }])) {
        setLocallyResolvedQuestionKeys(current => new Set(current).add(
          durableAnswerProjectionKey(model.notification.notification_id, model.items[itemIndex], itemIndex),
        ));
        if (process.env.EXPO_PUBLIC_HARNESS === '1') require('../../../src/utils/m1Diagnostic').m1Diagnostic('close_request', { origin: 'durable_skip', stream_id: streamId, requested_open: canonicalQuestionEntries.length > 1 });
        setQuestionOverlayOpen(canonicalQuestionEntries.length > 1);
        logTelemetry(QUESTION_ANSWER_SUBMIT_SENT, { subsystem: 'questions', skipped: true, bug_ref: 'spec_pentacle_mobile__question_card_formatting_and_skip_2026_10' });
      }
    } finally { questionSubmissionInFlightRef.current = false; }
  }, [activeQuestionPageIndex, canonicalQuestionEntries, submitDurableQuestionAnswer]);

  const submitAllQuestionAnswers = useCallback(async () => {
    if (!visibleQuestionFlow.allAnswered || questionSubmissionInFlightRef.current) return;
    questionSubmissionInFlightRef.current = true;
    try {
      setQuestionSubmitError(null);
      const paneEntries = canonicalQuestionEntries.filter((entry) => entry.source.kind === 'pane');
      if (paneEntries.length > 0 && session?.question) {
        const answers = paneEntries
          .sort((a, b) => a.source.itemIndex - b.source.itemIndex)
          .map((entry) => {
            const answer = questionFlow.answerFor(entry);
            if (answer.customText && answer.selectedOptionIndex === undefined && !answer.selectedOptionIndices?.length) {
              return { text: answer.customText };
            }
            return answer;
          });
        const paneOk = await submitQuestionAnswer(answers, session.question);
        if (!paneOk) return;
      }
      for (const model of visibleDurableQuestionCards) {
        const entries = canonicalQuestionEntries.filter(
          (entry) => entry.source.kind === 'durable' && entry.source.model === model,
        );
        for (const entry of entries) {
          if (entry.source.kind !== 'durable') continue;
          const item = model.items[entry.source.itemIndex];
          const durableOk = await submitDurableQuestionAnswer(model, item, [questionFlow.answerFor(entry)]);
          if (!durableOk) return;
        }
        setLocallyResolvedNotificationIds((current) => new Set(current).add(model.notification.notification_id));
      }
      if (process.env.EXPO_PUBLIC_HARNESS === '1') require('../../../src/utils/m1Diagnostic').m1Diagnostic('close_request', { origin: 'submit_all', stream_id: streamId });
      setQuestionOverlayOpen(false);
    } finally {
      questionSubmissionInFlightRef.current = false;
    }
  }, [canonicalQuestionEntries, questionFlow, session?.question, submitDurableQuestionAnswer, submitQuestionAnswer, visibleDurableQuestionCards, visibleQuestionFlow.allAnswered]);

  const answersFrom = useMemo(() => {
    if (!detail?.remainingCount && !hasOlderHistoryPage) return undefined;
    const times = (detail?.transcriptItems ?? []).map(row => Date.parse(row.timestamp ?? '')).filter(Number.isFinite);
    return times.length ? Math.min(...times) : undefined;
  }, [detail?.remainingCount, detail?.transcriptItems, hasOlderHistoryPage]);
  const feed = useMemo<ChatFeed>(() => ({
    answersFrom,
    // The session's last text would stand above rows that still wait.
    events: presentEarlierLocalMessages((detail?.transcriptItems ?? []).filter((item) => !chatBehind || !item.id.startsWith('fallback:')),
      earlierLocalMessageIds, earlierLocalRows),
    hiddenAnswers: new Set(questionNotifications.filter(privateHistoryAnswer).map(record => record.notification_id)),
    authoritative: authoritativeQuestionAnswerProjections, projections: questionAnswerProjections,
    timestamps: questionEventTimestamps, takes: voiceState.takes.filter(t => t.streamId === streamId), shownAnswers,
  }), [shownAnswers, answersFrom, questionNotifications, authoritativeQuestionAnswerProjections, !!chatBehind, detail?.transcriptItems, earlierLocalMessageIds, earlierLocalRows,
    questionAnswerProjections, questionEventTimestamps, voiceState, streamId, timeZone]);
  // Only the displayed list gets these authorized rows. Native history, receipts,
  // unread counts and saved positions still use the original session transcript.
  const linkedSource = confirmed && isFocused && threadBinding && threadBinding.threadId === props.linkedHistory?.threadId
    ? props.linkedHistory : undefined;
  const includeLinked = !!linkedSource;
  const oldestNative = useMemo(() => {
    let oldest = Infinity;
    if (includeLinked) for (const row of feed.events ?? []) {
      const time = Date.parse(row.timestamp ?? '');
      if (Number.isFinite(time)) oldest = Math.min(oldest, time);
    }
    return oldest;
  }, [includeLinked, feed.events]);
  const linked = useLinkedHistory(linkedSource, oldestNative, streamId);
  const linkedEntries = useMemo(() => mergeThreadTimelinePages(linked.pages)
    .filter(entry => isLinkedMessage(entry, streamId)), [linked.pages, streamId]);
  const threadSources = usePentacleStreamSelectorWhen(!!threadBinding && isFocused, state => {
    if (!threadBinding || !state.sessions.some(item => item.stream_id === threadBinding.stream_id
      && item.session_generation === threadBinding.generation)) return undefined;
    return peekEventsForStream(state, threadBinding.stream_id);
  }, Object.is);
  const receipts = useMemo(() => threadSources && threadReceipts(threadSources), [threadSources]);
  const conversationFeed = useMemo<ChatFeed>(() => {
    const events = withPromiseReceipts(feed.events ?? [], threadBinding?.threadId, props.promiseReceipts);
    return { ...feed, linkedEntries, events: !receipts?.size ? events : events.map(row =>
      !row.receiptCaption && threadEchoSent(row, receipts) ? { ...row, receiptCaption: 'sent' as const } : row) };
  }, [feed, linkedEntries, threadBinding?.threadId, props.promiseReceipts, receipts]);
  const voiceScope = voiceTransportSnapshot?.()?.scopeGeneration;
  const voiceKeys = useMemo(() => new Map<string, string>(), [streamId, voiceScope]);
  const transcriptData = useChatTranscript(conversationFeed, sourceNavigation?.exact, voiceKeys);
  useRememberVoiceKeys(voiceKeys, transcriptData, streamId, hasPendingVoice);
  const linkedEarlier = sourceNavigation?.exact ? undefined : linked.loadEarlier;
  // The native history can be empty while rows added from the thread show.
  // Receipts come with the thread, so they wait until that history has answered.
  const hasAddedRows = isFocused && transcriptData.some(row => row.linkedHome ? includeLinked : isLoadedEmpty && isPromiseReceipt(row));
  useEffect(() => {
    const correlationId = chatOpenCorrelationIdRef.current;
    const firstAuthoritative = transcriptData.find((item) => !String(item.id).startsWith('fallback:'));
    if (!correlationId || !firstAuthoritative || chatOpenAuthoritativeRowPaintedForRef.current === correlationId) return;
    chatOpenAuthoritativeRowPaintedForRef.current = correlationId;
    markChatOpenFirstAuthoritativeRowMounted(correlationId, streamId);
  }, [streamId, transcriptData]);
  const recordChatOpenShellLayout = useCallback(() => {
    const correlationId = chatOpenCorrelationIdRef.current;
    if (!correlationId || chatOpenShellPaintedForRef.current === correlationId) return;
    chatOpenShellPaintedForRef.current = correlationId;
    markChatOpenShellLayoutCommitted(correlationId, streamId);
  }, [streamId]);
  // Anchor probes require positive full visibility. A partially clipped newest
  // row must not certify bottom-follow after a late height expansion.
  const onTranscriptViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const anchors = viewableItems.filter(entry => !entry.item?.linkedHome);
    const visible = anchors.find((entry) => entry.isViewable && entry.item) ?? anchors[0];
    const item = visible?.item as PentacleTranscriptItem | undefined;
    transcriptVisibleAnchorRef.current = item
      ? {
        id: item.id ?? null,
        seq: item.correlatedDaemonSeq ?? (Number(item.id) || null),
        index: typeof visible.index === 'number' ? visible.index : null,
      }
      : null;
  }).current;
  const logTranscriptAnchorSample = useCallback((phase: string) => {
    if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime?.isArmed() || !streamId) return;
    const anchor = transcriptVisibleAnchorRef.current;
    const seqs = transcriptData
      .map((item) => item.correlatedDaemonSeq ?? Number(item.id))
      .filter((seq): seq is number => Number.isFinite(seq));
    const uniqueSeqs = new Set(seqs);
    logHarnessUiTrace('transcript_anchor_sample', {
      stream_id: streamId,
      phase,
      offset: transcriptScrollOffsetRef.current,
      anchor_id: anchor?.id ?? null,
      anchor_seq: anchor?.seq ?? null,
      anchor_index: anchor?.index ?? null,
      anchor_min_visible_percent: 100,
      transcript_count: transcriptData.length,
      first_seq: transcriptData[0]?.correlatedDaemonSeq ?? null,
      last_seq: transcriptData[transcriptData.length - 1]?.correlatedDaemonSeq ?? null,
      unique_seq_count: uniqueSeqs.size,
      seqs_contiguous: seqs.length > 0 && uniqueSeqs.size === seqs.length
        && Math.max(...seqs) - Math.min(...seqs) + 1 === seqs.length,
      is_at_bottom: isAtBottomRef.current,
    });
  }, [streamId, transcriptData]);

  const loadEarlier = useCallback((pullReads: number) => {
    const loadedRemaining = detail?.remainingCount || 0;
    if ((!loadedRemaining && !hasOlderHistoryPage) || loadingEarlier) return;
    probeFocusedLiveness('pull');
    setLoadingEarlier(true);
    logTranscriptAnchorSample('before_load_earlier');
    if (loadedRemaining > 0) {
      requestAnimationFrame(() => {
        setVisibleRows((current) => current + Math.min(TRANSCRIPT_PAGE_ROWS, loadedRemaining));
        setTimeout(() => {
          setLoadingEarlier(false);
          logTranscriptAnchorSample('after_load_earlier');
        }, 160);
      });
      return;
    }
    const drawnBefore = drawnRowsRef.current;
    const readPage = (reads: number): Promise<void> => requestStreamEvents(streamId, TRANSCRIPT_PAGE_ROWS, {
      purpose: 'older-page',
      entrySource: openEntrySourceRef.current,
    })
      .then((events) => {
        const addedRows = Array.isArray(events) ? events.length : 0;
        if (addedRows > 0) {
          setVisibleRows((current) => current + Math.max(addedRows, TRANSCRIPT_PAGE_ROWS));
        }
        logHarnessUiTrace('transcript_load_earlier_fetch_result', {
          stream_id: streamId,
          requested_rows: TRANSCRIPT_PAGE_ROWS,
          received_rows: addedRows,
          empty_or_short: addedRows < TRANSCRIPT_PAGE_ROWS,
        });
        // A short page is the start of the chat or a pause. The list has a page's rows after its next render.
        if (addedRows < TRANSCRIPT_PAGE_ROWS || reads >= pullReads || pulledStreamRef.current !== streamId) return;
        return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
          .then(() => (drawnRowsRef.current - drawnBefore < PULL_MESSAGES ? readPage(reads + 1) : undefined));
      });
    void readPage(1)
      .catch((err) => {
        logHarnessUiTrace('transcript_load_earlier_fetch_failed', {
          stream_id: streamId,
          error: String(err?.message || err),
        });
      })
      .finally(() => {
        setTimeout(() => {
          setLoadingEarlier(false);
          logTranscriptAnchorSample('after_load_earlier');
        }, 160);
      });
  }, [detail?.remainingCount, hasOlderHistoryPage, loadingEarlier, logTranscriptAnchorSample, streamId]);
  // Only the reader's own pull reads on to a screenful. A walk to a linked message takes one page a step.
  const handleLoadEarlier = useCallback(() => loadEarlier(PULL_READS), [loadEarlier]);
  loadEarlierPageRef.current = () => loadEarlier(1);
  drawnRowsRef.current = transcriptData.length;
  pulledStreamRef.current = streamId;
  const showOrigins = isFocused && compositeSession && streamId === ASSISTANT_STREAM_ID && !threadBinding;
  const labels = useThreadLabels(ASSISTANT_STREAM_ID, showOrigins, transcriptData);
  const address = useThreadReply(labels, JSON.stringify([voiceScope, streamId, threadBinding?.threadId]));
  const [quoteJump, setQuoteJump] = useState<{ parent: Quote; id: string; offset: number; following: boolean; missing?: boolean }>();
  const leaveQuote = useCallback(() => {
    if (!quoteJump) return;
    setQuoteJump(undefined);
    transcriptRef.current?.scrollToOffset({ offset: quoteJump.offset, animated: false });
    setAtBottom(quoteJump.following);
  }, [quoteJump, transcriptRef, setAtBottom]);
  useEffect(() => {
    if (!quoteJump || !isFocused) return;
    const linked = showOrigins && transcriptData.some(({threadOrigin: origin}) =>
      origin?.direction === 'from' && origin.threadId === quoteJump.id && origin.parent &&
      origin.parent.streamId === quoteJump.parent.streamId && origin.parent.messageId === quoteJump.parent.messageId &&
      origin.parent.daemonSeq === quoteJump.parent.daemonSeq &&
      (origin.title || labels.has(origin.threadId)));
    if (!linked) { leaveQuote(); return; }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { leaveQuote(); return true; });
    return () => sub.remove();
  }, [quoteJump, labels, isFocused, leaveQuote, showOrigins, transcriptData]);
  // The message of a link into this chat, until the list stands there.
  const [linkTarget, setLinkTarget] = useState<QuoteTarget>();
  const links = useMemo(() => ({
    labels, reply:address.select,
    open: (threadId: string) => openExistingThread(threadId, router.push),
    quote: (parent: Quote, id: string) => {
      setLinkTarget(undefined);
      setQuoteJump({parent, id, offset:transcriptScrollOffsetRef.current, following:isAtBottomRef.current});
    },
  }), [labels, router, address.select, isAtBottomRef]);
  const homeAnchor = quoteJump?.parent.messageId ?? (streamId === ASSISTANT_STREAM_ID && session?.capabilities?.protected_home_v1 === true
    && typeof params.homeMessageId === 'string' ? params.homeMessageId : undefined);
  const earlierSource = !quoteJump && streamId === ASSISTANT_STREAM_ID && session?.capabilities?.shared_home_history_v1 === true
    && typeof params.homeHistorySource === 'string' ? params.homeHistorySource : undefined;
  const ledgerAnchor = useMemo(() => {
    if (!earlierSource) return undefined;
    if (typeof params.homeHistoryAnchor === 'string') {
      try { return decodeThreadTimelineKey(JSON.parse(params.homeHistoryAnchor)); }
      catch { return null; }
    }
    return homeAnchor ? null : undefined;
  }, [earlierSource, homeAnchor, params.homeHistoryAnchor]);
  const homeAnchorKey = JSON.stringify([streamId, params.homeMessageId, params.homeHistorySource, params.homeHistoryAnchor]);
  const quoteRow = quoteJump && !quoteJump.missing && isFocused && transcriptReady
    ? transcriptData.find(item => item.messageId === quoteJump.parent.messageId &&
      item.eventKey === quoteJump.parent.streamId + ':' + quoteJump.parent.daemonSeq &&
      item.threadOrigin?.direction === 'for' && (item.threadOrigin.sentThreadIds?.includes(quoteJump.id)
        || item.threadOrigin.threadIds.length === 1 && item.threadOrigin.threadIds[0] === quoteJump.id))?.id : undefined;
  const quoteTarget = useMemo(() => quoteRow && quoteJump ? {
    id: quoteRow,
    unavailable: () => setQuoteJump(current => current === quoteJump ? {...current, missing:true} : current),
  } : undefined, [quoteRow, quoteJump]);
  type AnchorProgress = { id?: string; oldest?: string; settled?: boolean; pages?: number; connection?: number };
  const quoteProgress = useRef<AnchorProgress>({});
  // Moves when a walk that waited for room under the service's older-read limit may go on.
  const [olderRoom, setOlderRoom] = useState(0);
  const homeAnchorProgress = useRef<AnchorProgress>({});
  useEffect(() => {
    const ref = quoteJump ? quoteProgress : homeAnchorProgress;
    if (!quoteJump) quoteProgress.current = {};
    const key = quoteJump ? JSON.stringify([quoteJump.parent, quoteJump.id]) : homeAnchorKey;
    if (ref.current.id !== key) ref.current = { id:key, pages:0 };
    const progress = ref.current;
    if ((!homeAnchor && !earlierSource) || !isFocused || !transcriptReady || progress.settled) {
      reader.set('walk', false);
      return;
    }
    if (loadingEarlier) return;
    if (quoteTarget || quoteJump?.missing) {
      reader.set('walk', !!quoteTarget, WALK_ARRIVAL_MS);
      return;
    }
    const index = !quoteJump && homeAnchor ? transcriptData.findIndex(item => item.messageId === homeAnchor) : -1;
    if (index >= 0 && transcriptRef.current) {
      reader.set('walk', true);
      const frame = requestAnimationFrame(() => {
        if (ref.current !== progress || !transcriptRef.current) return;
        progress.settled = true;
        setAtBottom(false);
        reader.set('walk', false);
        const done = () => setLinkTarget(current => current === target ? undefined : current);
        const target: QuoteTarget = { id: transcriptData[index].id, landed: done, unavailable: done };
        setLinkTarget(target);
      });
      return () => cancelAnimationFrame(frame);
    }
    const oldest = transcriptData.at(-1)?.id;
    // Rows already loaded are revealed freely; a page from the service counts, and a change from the connection the
    // walk started on, also while it was revealing loaded rows, ends the walk.
    const fromService = !detail?.remainingCount;
    const connection = voiceTransportSnapshot().socketGeneration;
    const bounded = fromService && ((progress.pages ?? 0) >= ANCHOR_OLDER_PAGE_LIMIT
      || (progress.connection !== undefined && progress.connection !== connection));
    if (homeAnchor && (detail?.remainingCount || hasOlderHistoryPage) && oldest !== progress.oldest && !bounded) {
      // The first page is the tap's own. A further page waits for room under the service's six older reads a
      // minute; leaving, a blur or a connection change ends the wait.
      const wait = fromService && (progress.pages ?? 0) > 0 && streamId ? olderReadRoomIn?.(streamId) ?? 0 : 0;
      reader.set('walk', true);
      if (wait > 0) {
        const timer = setTimeout(() => setOlderRoom(n => n + 1), wait);
        return () => clearTimeout(timer);
      }
      progress.oldest = oldest;
      progress.connection ??= connection;
      if (fromService) progress.pages = (progress.pages ?? 0) + 1;
      loadEarlierPageRef.current();
      return;
    }
    reader.set('walk', false);
    if (bounded && homeAnchor && hasOlderHistoryPage && !quoteJump && !(earlierSource && onHomeAnchorMissing)) {
      progress.settled = true;
      return;
    }
    if (quoteJump) {
      progress.settled = true;
      setQuoteJump({...quoteJump, missing:true});
      return;
    }
    if (earlierSource && onHomeAnchorMissing) {
      progress.settled = true;
      onHomeAnchorMissing(earlierSource, new Set(transcriptData.flatMap(item => item.messageId ? [item.messageId] : [])), ledgerAnchor);
    }
  }, [detail?.remainingCount, earlierSource, hasOlderHistoryPage, homeAnchor, homeAnchorKey, isFocused, ledgerAnchor, loadingEarlier,
    olderRoom, quoteJump, quoteTarget, onHomeAnchorMissing, setAtBottom, streamId, transcriptData, transcriptReady, transcriptRef, reader]);
  useEffect(() => {
    if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime?.isArmed() || !isFocused || !streamId) return;
    if (!harnessRuntime.hasAction('transcript_load_earlier_probe')) return;
    let cancelled = false;
    const targetCount = Math.max(1, Number(harnessRuntime.getParam('load_earlier_count') || 1) || 1);
    const waitForScrollUp = harnessRuntime.getParam('load_earlier_wait_for_scroll_up') === '1';
    function clearProbeTimer() {
      if (transcriptLoadEarlierProbeTimerRef.current) {
        clearTimeout(transcriptLoadEarlierProbeTimerRef.current);
        transcriptLoadEarlierProbeTimerRef.current = null;
      }
    }
    function schedule(delayMs: number) {
      clearProbeTimer();
      transcriptLoadEarlierProbeTimerRef.current = setTimeout(tick, delayMs);
    }
    function finish(status: 'done' | 'no_remaining') {
      clearProbeTimer();
      const current = transcriptLoadEarlierProbeStateRef.current;
      logHarnessUiTrace('transcript_load_earlier_probe_done', {
        stream_id: streamId,
        status,
        load_count: transcriptProbeLoadCountRef.current,
        transcript_count: current.transcriptCount,
        first_seq: current.firstSeq,
        last_seq: current.lastSeq,
        unique_seq_count: current.uniqueSeqCount,
        seqs_contiguous: current.seqsContiguous,
        remaining_count: current.remainingCount,
        has_older_history_page: current.hasOlderHistoryPage,
        anchor_mode: status === 'done' ? 'maintain_visible_content_position' : undefined,
      });
    }
    function tick() {
      if (cancelled) return;
      const current = transcriptLoadEarlierProbeStateRef.current;
      if (current.streamId !== streamId || !current.shouldRenderTranscript || current.loadingEarlier) {
        schedule(80);
        return;
      }
      if (waitForScrollUp && (current.isAtBottom || !transcriptScrollAnchorReadyRef.current)) {
        schedule(80);
        return;
      }
      if (transcriptProbeLoadCountRef.current >= targetCount) {
        finish('done');
        return;
      }
      if (!current.remainingCount && !current.hasOlderHistoryPage) {
        finish('no_remaining');
        return;
      }
      transcriptProbeLoadCountRef.current += 1;
      logHarnessUiTrace('transcript_load_earlier_probe_step', {
        stream_id: streamId,
        load_count: transcriptProbeLoadCountRef.current,
        before_count: current.transcriptCount,
        first_seq: current.firstSeq,
        last_seq: current.lastSeq,
        unique_seq_count: current.uniqueSeqCount,
        seqs_contiguous: current.seqsContiguous,
        remaining_count: current.remainingCount,
        has_older_history_page: current.hasOlderHistoryPage,
      });
      loadEarlierPageRef.current();
      schedule(260);
    }
    schedule(80);
    return () => {
      cancelled = true;
      clearProbeTimer();
    };
  }, [isFocused, streamId]);
	  // Bottom-follow probe: samples the REAL contentOffset and top viewable row after the
	  // transcript grows, with the viewport left where it is. The scroll-anchor probe above
	  // cannot cover this — it scrolls up first, and its sampling effect bails while
	  // isAtBottomRef is true — so pinned-to-bottom follow had no on-surface instrument.
	  useEffect(() => {
	    if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime?.isArmed() || !isFocused || !streamId) return;
	    if (!harnessRuntime.hasAction('transcript_bottom_follow_probe')) return;
	    if (!shouldRenderTranscript || !transcriptData.length) return;
	    // Several samples, not one: the follow is an ANIMATED scroll, so a single early sample
	    // can catch the viewport mid-flight and read as a follow failure. The last sample wins
	    // (the reader waits for quiet), so the settled value is the one that gets asserted.
	    const timers = [240, 700, 1200].map((delay) => setTimeout(
	      () => logTranscriptAnchorSample('bottom_follow'),
	      delay,
	    ));
	    return () => timers.forEach(clearTimeout);
	  }, [isFocused, logTranscriptAnchorSample, shouldRenderTranscript, streamId, transcriptData]);
	  useEffect(() => {
	    if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime?.isArmed() || !isFocused || !streamId) return;
	    if (!harnessRuntime.hasAction('transcript_bottom_follow_probe')) return;
	    if (harnessRuntime.getParam('expand_live_append') !== '1') return;
	    const liveSeq = Number(harnessRuntime.getParam('live_append_seq') || 0);
	    const liveRow = transcriptData.find((item) => (item.correlatedDaemonSeq ?? Number(item.id)) === liveSeq);
	    if (!liveRow || harnessExpandedRowId === liveRow.id) return;
	    const timer = setTimeout(() => {
	      setHarnessExpandedRowId(liveRow.id);
	      logHarnessUiTrace('transcript_live_row_expanded', { stream_id: streamId, seq: liveSeq });
	    }, 360);
	    return () => clearTimeout(timer);
	  }, [harnessExpandedRowId, isFocused, streamId, transcriptData]);
	  useEffect(() => {
	    if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime?.isArmed() || !isFocused || !streamId) return;
	    if (!harnessRuntime.hasAction('transcript_scroll_anchor_probe')) return;
	    if (!shouldRenderTranscript || transcriptProbeScrolledRef.current || transcriptData.length < 8) return;
	    transcriptProbeScrolledRef.current = true;
	    const offset = Math.max(3, Number(harnessRuntime.getParam('scroll_up_offset') || 420) || 420);
	    const attemptScroll = (remaining: number) => {
	      setAtBottom(false);
	      transcriptRef.current?.scrollToOffset({ offset, animated: false });
	      logHarnessUiTrace('transcript_anchor_configured', {
	        stream_id: streamId,
	        offset,
	        anchor_mode: 'maintain_visible_content_position',
	        transcript_count: transcriptData.length,
	      });
	      setTimeout(() => {
	        logTranscriptAnchorSample('scroll_up_after');
	        if (!isAtBottomRef.current && transcriptScrollOffsetRef.current > NEAR_BOTTOM_OFFSET) {
	          transcriptScrollAnchorReadyRef.current = true;
	        } else if (remaining > 1) {
	          setTimeout(() => attemptScroll(remaining - 1), 200);
	        }
	      }, 120);
	    };
	    setTimeout(() => attemptScroll(8), 80);
	  }, [isFocused, logTranscriptAnchorSample, shouldRenderTranscript, streamId, transcriptData, setAtBottom]);
	  useEffect(() => {
	    if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime?.isArmed() || !isFocused || !streamId) return;
	    if (!harnessRuntime.hasAction('transcript_scroll_anchor_probe')) return;
	    if (!transcriptProbeScrolledRef.current || isAtBottomRef.current) return;
	    const liveSeq = Number(harnessRuntime.getParam('live_append_seq') || 0);
	    const liveVisible = liveSeq > 0 && transcriptData.some((item) => (item.correlatedDaemonSeq ?? Number(item.id)) === liveSeq);
	    if (liveVisible && transcriptLiveVisibleSeqRef.current !== liveSeq) {
	      transcriptLiveVisibleSeqRef.current = liveSeq;
	      logHarnessUiTrace('transcript_live_append_visible', {
	        stream_id: streamId,
	        seq: liveSeq,
	        transcript_count: transcriptData.length,
	      });
	      if (transcriptLiveAnchorSampleTimerRef.current) clearTimeout(transcriptLiveAnchorSampleTimerRef.current);
	      transcriptLiveAnchorSampleTimerRef.current = setTimeout(() => {
	        transcriptLiveAnchorSampleTimerRef.current = null;
	        logTranscriptAnchorSample('anchored_transcript_update');
	      }, 80);
	      return;
	    }
	    if (transcriptLiveAnchorSampleCountRef.current >= 24) return;
	    if (transcriptLiveAnchorSampleTimerRef.current) return;
	    transcriptLiveAnchorSampleCountRef.current += 1;
	    transcriptLiveAnchorSampleTimerRef.current = setTimeout(() => {
	      transcriptLiveAnchorSampleTimerRef.current = null;
	      logTranscriptAnchorSample('anchored_transcript_update');
	    }, 80);
	  }, [isFocused, logTranscriptAnchorSample, streamId, transcriptData.length, transcriptData[0]?.id, transcriptData[transcriptData.length - 1]?.id]);
  useEffect(() => () => {
    if (transcriptLiveAnchorSampleTimerRef.current) {
      clearTimeout(transcriptLiveAnchorSampleTimerRef.current);
      transcriptLiveAnchorSampleTimerRef.current = null;
    }
  }, [streamId]);
  useEffect(() => {
    if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime?.isArmed() || !isFocused || !streamId) return;
    if (!harnessRuntime.hasAction('transcript_switch_probe')) return;
    if (!shouldRenderTranscript || transcriptData.length < 8) return;
    const nextStreamId = harnessRuntime.getParam('switch_stream_id');
    const returnStreamId = harnessRuntime.getParam('return_stream_id');
    const switchState = transcriptSwitchProbeState;
    if (nextStreamId && streamId !== nextStreamId && !switchState.navigated) {
      switchState.navigated = true;
      logHarnessUiTrace('transcript_switch_probe_step', {
        stream_id: streamId,
        next_stream_id: nextStreamId,
        phase: 'to_next',
        transcript_count: transcriptData.length,
        stream_identity_match_count: transcriptData.filter((item) => item.eventKey?.startsWith(`${streamId}:`)).length,
        stream_identity_mismatch_count: transcriptData.filter((item) => !item.eventKey?.startsWith(`${streamId}:`)).length,
      });
      setTimeout(() => {
        router.push(`/pentacle/session/${encodeURIComponent(nextStreamId)}` as any);
      }, 120);
      return;
    }
    if (returnStreamId && nextStreamId && streamId === nextStreamId && !switchState.returned) {
      switchState.returned = true;
      setTimeout(() => {
        logHarnessUiTrace('transcript_switch_probe_step', {
          stream_id: streamId,
          next_stream_id: returnStreamId,
          phase: 'return',
          transcript_count: transcriptData.length,
          stream_identity_match_count: transcriptData.filter((item) => item.eventKey?.startsWith(`${streamId}:`)).length,
          stream_identity_mismatch_count: transcriptData.filter((item) => !item.eventKey?.startsWith(`${streamId}:`)).length,
        });
        router.push(`/pentacle/session/${encodeURIComponent(returnStreamId)}` as any);
      }, 120);
      return;
    }
    const doneKey = `${streamId}:${switchState.navigated}:${switchState.returned}`;
    if (switchState.doneStreams.has(doneKey)) return;
    switchState.doneStreams.add(doneKey);
    logHarnessUiTrace('transcript_switch_probe_done', {
      stream_id: streamId,
      switched: switchState.navigated,
      returned: switchState.returned,
      transcript_count: transcriptData.length,
      stream_identity_match_count: transcriptData.filter((item) => item.eventKey?.startsWith(`${streamId}:`)).length,
      stream_identity_mismatch_count: transcriptData.filter((item) => !item.eventKey?.startsWith(`${streamId}:`)).length,
    });
  }, [isFocused, router, shouldRenderTranscript, streamId, transcriptData]);
  useEffect(() => {
    if (!isFocused || !streamId) return;
    const rowOrder = transcriptData.map((item) => ({
      id: item.id,
      seq: item.correlatedDaemonSeq ?? (Number(item.id) || null),
      pending: !!item.pending,
      send_state: item.sendState ?? null,
    }));
    logHarnessUiTrace('transcript_list_update', {
      stream_id: streamId,
      data_count: transcriptData.length,
      visible_rows: visibleRows,
      first_row_id: transcriptData[0]?.id ?? null,
      last_row_id: transcriptData[transcriptData.length - 1]?.id ?? null,
      first_seq: transcriptData[0]?.correlatedDaemonSeq ?? null,
      last_seq: transcriptData[transcriptData.length - 1]?.correlatedDaemonSeq ?? null,
      pending_count: transcriptData.filter((item) => item.pending).length,
      queued_count: transcriptData.filter((item) => item.sendState === 'queued').length,
      row_order: rowOrder,
    });
    if (process.env.EXPO_PUBLIC_HARNESS === '1' && harnessRuntime?.isArmed()) {
      const orderId = `${Date.now()}-${++transcriptOrderGeneration}`;
      for (const { kind, ...chunk } of transcriptOrderChunks(streamId, orderId, rowOrder.map(row => String(row.id)))) {
        logHarnessUiTrace(kind, chunk);
      }
    }
  }, [isFocused, streamId, transcriptData, visibleRows]);
  useEffect(() => {
    if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime?.isArmed() || !streamId) return;
    if (harnessRuntime.hasAction('composite_chat_load_probe')) return;
    const scenarioRunId = getHarnessScenarioRunId();
    if (!scenarioRunId) return;
    const items = detail?.transcriptItems || [];
    logTelemetry(HARNESS_TRANSCRIPT_ORDER_DUMP, {
      scenario_run_id: scenarioRunId,
      stream_id: streamId,
      transcript_count: items.length,
      transcript_ids: items.map((item) => item.id),
      transcript_seq_order: items
        .map((item) => item.correlatedDaemonSeq ?? Number(item.id))
        .filter((seq) => Number.isFinite(seq)),
    });
  }, [detail?.transcriptItems, streamId]);
  useEffect(() => {
    if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime?.isArmed()) return;
    if (!harnessRuntime.hasAction('scroll_chat_list')) return;
    const delayMs = Number(harnessRuntime.getParam('scroll_delay_ms') || 1200);
    const timer = setTimeout(() => {
      setIsDragging(true);
      setAtBottom(false);
      try {
        transcriptRef.current?.scrollToOffset({ offset: 240, animated: true });
      } catch {}
      logTelemetry(TELEMETRY_EVENTS.CHAT_USER_SCROLLED, {
        stream_id: streamId,
        offset: 240,
        autoscroll_enabled: false,
        is_dragging: true,
        near_bottom_offset: NEAR_BOTTOM_OFFSET,
        source: 'harness_scroll_chat_list',
      });
      setTimeout(() => setIsDragging(false), 250);
    }, Number.isFinite(delayMs) ? Math.max(0, delayMs) : 1200);
    return () => clearTimeout(timer);
  }, [setAtBottom, streamId]);
  const latestThinkingRowId = useMemo(
    () => computeActiveThinkingRowId(detail?.transcriptItems),
    [detail?.transcriptItems],
  );
  // The whole loaded conversation as one selectable block for the "Select text"
  // overlay (spec_pentacle__mobile_copy_across_messages_2026_12): per-bubble
  // native selection cannot cross messages, so this surface can. transcriptData
  // is newest-first (assembleSessionTranscriptRows ends in .reverse()); the
  // overlay reads oldest-first, so reverse a copy back to chronological order.
  const conversationText = useMemo(() => conversationSelectionText([...transcriptData].reverse()), [transcriptData]);
  // The overlay shows the chat's own words, times in the device zone included, while Copy all
  // keeps the original text. Built only while it is open; the last text stays as it slides away.
  const openSelectionText = useMemo(() => selectionOverlayOpen
    ? conversationSelectionText([...transcriptData].reverse(), rowShownText) : null, [selectionOverlayOpen, transcriptData, timeZone]);
  const selectionText = useRef('');
  if (openSelectionText !== null) selectionText.current = openSelectionText;
  const copyConversation = useCallback(() => {
    void copyFromChat({ targetId: CONVERSATION_COPY_TARGET_ID, copyKind: 'message', text: conversationText });
  }, [copyFromChat, conversationText]);
  const harnessCopyHandler = useCallback(
    async (request: { targetId?: string; copyKind: ChatCopyKind; text: string }) => {
      const text = String(request.text || '');
      const resolvedTargetId = request.targetId || findCopyTargetId(transcriptData, request.copyKind, text);
      await copyFromChat({
        targetId: resolvedTargetId || `harness:${request.copyKind}:${text.length}`,
        copyKind: request.copyKind,
        text,
      });
    },
    [copyFromChat, transcriptData],
  );
  useEffect(() => {
    if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime || !streamId) return undefined;
    return harnessRuntime.registerCopyHandler(streamId, harnessCopyHandler);
  }, [harnessCopyHandler, streamId]);
  const presentSendError = useCallback((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error || 'Failed to send message');
    if (process.env.EXPO_PUBLIC_HARNESS === '1') {
      logTelemetry(TELEMETRY_EVENTS.HARNESS_SEND_ERROR_SUPPRESSED, {
        stream_id: streamId,
        message,
      });
      return;
    }
    Alert.alert('Pentacle', message);
  }, [streamId]);
  const retryFromChat = useCallback(async (optimisticId: string) => {
    try {
      await retryVoiceMessage(optimisticId, actions.retryOptimisticSend);
    } catch (error) {
      presentSendError(error);
    }
  }, [actions, presentSendError]);
  const discardFromChat = useCallback(async (optimisticId: string) => {
    try {
      // A voice-owned row deletes its retained take, like X on the voice message itself.
      const take = voiceDelivery.snapshot().takes.find(t => t.manifest.dispatchIntent?.optimisticId === optimisticId);
      if (take) await removeVoiceMessage(take);
      else await actions.discardFailedOptimisticSend(optimisticId);
    } catch (error) {
      presentSendError(error);
    }
  }, [actions, presentSendError]);
  const loadedEarlierRemaining = detail?.remainingCount || 0;
  const paging = earlierHistory(linked.pages.at(-1), linkedEarlier, {
    load: handleLoadEarlier, remaining: loadedEarlierRemaining, cursor: hasOlderHistoryPage, confirmed: confirmedOlderHistoryPage,
  });
  const loadEarlierAvailable = !!paging.loadEarlier;
  // A chat whose newest page holds nothing to show was read, and still has its older rows.
  const earlierButton = loadEarlierAvailable && chatOpenLoadState.list === 'deferred' && !['offline', 'error'].includes(chatOpenLoadState.status)
    ? <LoadEarlierButton chrome={chrome} loading={loadingEarlier} onPress={paging.loadEarlier} /> : null;
  const waitingCount = useMemo(() => (chatBehind?.waiting && !scroll.isAtBottom
    ? countWaitingRows?.(getPentacleStreamState(), streamId, showToolActions, showTurnDuration) ?? 0 : 0),
  [chatBehind, scroll.isAtBottom, showToolActions, showTurnDuration, streamId]);
  useEffect(() => {
    if (!isFocused || !streamId || !loadEarlierAvailable || loadEarlierAffordanceLoggedRef.current) return;
    loadEarlierAffordanceLoggedRef.current = true;
    logHarnessUiTrace('transcript_load_earlier_affordance_visible', {
      stream_id: streamId,
      remaining_count: loadedEarlierRemaining,
      has_older_history_page: hasOlderHistoryPage,
      visible_rows: visibleRows,
    });
  }, [hasOlderHistoryPage, isFocused, loadEarlierAvailable, loadedEarlierRemaining, streamId, visibleRows]);
  useEffect(() => {
    openEntrySourceRef.current = consumeStreamOpenEntrySource(streamId);
    openTelemetryRef.current = { streamId, spinner: false, instant: false };
    setVisibleRows(INITIAL_TRANSCRIPT_ROWS);
    setLoadingEarlier(false);
    setTranscriptReady(false);
    lastScrollTelemetryRef.current = '';
    transcriptScrollOffsetRef.current = 0;
    transcriptVisibleAnchorRef.current = null;
    transcriptLiveAnchorSampleCountRef.current = 0;
    transcriptProbeLoadCountRef.current = 0;
    transcriptProbeScrolledRef.current = false;
    transcriptScrollAnchorReadyRef.current = false;
    transcriptLiveVisibleSeqRef.current = null;
    loadEarlierAffordanceLoggedRef.current = false;
    setQuestionSubmitting(false);
    setQuestionSubmitError(null);
    setQuestionAnswerProjections({});
    if (recoveryTimerRef.current) {
      clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }
    recoveryLastDispatchRef.current = 0;
    recoveryAnsweredRef.current = { have: '', count: 0 };
    recoveryFetchStreamsRef.current.clear();
    setLoadingRunningLong(false);
  }, [streamId]);

  // Detail cache work stays out of the first-frame shell. Bucket versions make
  // ordinary updates selective; this post-interaction fence covers legacy
  // compatibility snapshots while that migration remains available.
  useEffect(() => {
    if (!streamId || !transcriptReady) return;
    invalidateSessionDetailCache(streamId);
  }, [streamId, transcriptReady]);

  useEffect(() => {
    if (!isFocused || !streamId) return;
    if (!openTelemetryRef.current || openTelemetryRef.current.streamId !== streamId) {
      openTelemetryRef.current = { streamId, spinner: false, instant: false };
    }
    const entrySource = openEntrySourceRef.current;
    if (detailIsHydrating && !openTelemetryRef.current.spinner) {
      openTelemetryRef.current.spinner = true;
      logHarnessBPrimeTelemetry(CHAT_OPEN_SPINNER_ON_OPEN as Parameters<typeof logTelemetry>[0], {
        stream_id: streamId,
        entry_source: entrySource,
        transcript_count: transcriptRowCount,
        history_fetch_in_flight: historyFetchInFlight,
      });
      return;
    }
    if (!detailIsHydrating && transcriptRowCount > 0 && !openTelemetryRef.current.instant) {
      openTelemetryRef.current.instant = true;
      logHarnessBPrimeTelemetry(CHAT_OPEN_INSTANT_OPEN as Parameters<typeof logTelemetry>[0], {
        stream_id: streamId,
        entry_source: entrySource,
        fetch_limit: MOUNT_FETCH_LIMIT,
        transcript_count: transcriptRowCount,
      });
    }
  }, [detailIsHydrating, historyFetchInFlight, isFocused, streamId, transcriptRowCount]);

  // FEAT-LOAD-RECONNECTING-HINT: arm the long-load timer whenever the loading
  // state is up; a load that outlives it surfaces the "Reconnecting…" hint.
  // So does a first start that has no session yet.
  const loadingShown = detailIsHydrating || !session;
  useEffect(() => {
    if (!loadingShown || !isFocused) {
      setLoadingRunningLong(false);
      return;
    }
    const timer = setTimeout(() => setLoadingRunningLong(true), 6000);
    return () => clearTimeout(timer);
  }, [loadingShown, isFocused, streamId]);

  useEffect(() => {
    setQuestionSubmitting(false);
    setQuestionSubmitError(null);
  }, [session?.question]);

  useEffect(() => {
    if (!questionOverlayOpen || canonicalQuestionEntries.length === 0) return;
    const optionCounts = canonicalQuestionEntries.map((entry) => entry.question.options.filter((option) => !option.meta).length);
    logTelemetry(TELEMETRY_EVENTS.QUESTION_CARD_RENDERED, {
      stream_id: streamId,
      option_count: optionCounts[activeQuestionPageIndex] || 0,
      question_count: canonicalQuestionEntries.length,
      option_counts: optionCounts,
      free_text_count: canonicalQuestionEntries.filter((entry) => entry.question.free_text === true).length,
      scan_incomplete: canonicalQuestionEntries.some((entry) => !!entry.source.kind && !!entry.locked),
      locked_count: canonicalQuestionEntries.filter((entry) => entry.locked).length,
    });
  }, [activeQuestionPageIndex, canonicalQuestionEntries, questionOverlayOpen, streamId]);

  useEffect(() => {
    if (!streamId || !isFocused) return undefined;
    return registerFocusedPentacleStream(streamId);
  }, [isFocused, streamId]);

  useEffect(() => {
    if (!streamId || !isFocused || !detail?.transcriptItems.length) return;
    pentacleStreamRuntime.markPentacleStreamRendered?.(streamId);
  }, [detail?.transcriptItems, isFocused, streamId]);

  function probeFocusedLiveness(reason: 'interaction' | 'send' | 'scroll' | 'tap' | 'pull' = 'interaction') {
    if (!isFocused) return;
    requestFocusedPentacleLivenessProbe(reason);
  }

  // The end of a pause, or a tap on Retry before it.
  const retryHistoryNow = useCallback(() => {
    if (historyRetryTimerRef.current) clearTimeout(historyRetryTimerRef.current);
    historyRetryTimerRef.current = null;
    historyAttemptsRef.current.due = true;
    setHistoryRetryToken((current) => current + 1);
  }, []);

  // The bucket owns both coverage and in-flight identity. A completed fresh
  // prefetch is already authoritative for this mount; stale coverage gets one
  // revalidation, and a matching in-flight prefetch is left to settle rather
  // than duplicated by screen-local fetch bookkeeping.
  useEffect(() => {
    const idle = !streamId || !isFocused || !connectionSlice.connected || historyLoadState.fresh;
    if (idle || historyAttemptsRef.current.streamId !== streamId) {
      if (historyRetryTimerRef.current) clearTimeout(historyRetryTimerRef.current);
      historyRetryTimerRef.current = null;
      historyAttemptsRef.current = { streamId, count: 0, due: true };
    }
    if (idle) return;
    const attempts = historyAttemptsRef.current;
    if (historyFetchInFlight || historyRetryTimerRef.current) return;
    if (!attempts.due) {
      historyRetryTimerRef.current = setTimeout(retryHistoryNow, newestReadPause(attempts.count - 1));
      return;
    }
    attempts.due = false;
    attempts.count += 1;
    let cancelled = false;
    const requestCycleId = `${streamId}:${Date.now()}:${++historyRequestCycleSequence}`;
    const reopenTelemetry = {
      stream_id: streamId,
      subsystem: QUESTION_FLOW_SUBSYSTEM,
      bug_ref: TRACKD_BUG2_REOPEN,
      fetch_limit: MOUNT_FETCH_LIMIT,
      request_purpose: 'mount-fetch',
      request_cycle_id: requestCycleId,
    };
    invalidateSessionDetailCache(streamId);
    logTelemetry(QUESTION_REOPEN_FETCH_ATTEMPT, reopenTelemetry);
    void requestStreamEvents(streamId, MOUNT_FETCH_LIMIT, {
      purpose: 'mount-fetch',
      entrySource: openEntrySourceRef.current,
    })
	      .then((events) => {
	        if (cancelled) return;
	        const fetchedCount = Array.isArray(events) ? events.length : 0;
	        historyBackfillRenderedRef.current.delete(streamId);
	        if (fetchedCount > INITIAL_TRANSCRIPT_ROWS) {
	          setVisibleRows((current) => Math.max(current, fetchedCount));
	        }
	        setHistoryBackfillReadyKey(`${streamId}:${Date.now()}:${fetchedCount}`);
	        logTelemetry(QUESTION_REOPEN_FETCH_READY, reopenTelemetry);
	      })
      .catch((err) => {
        if (cancelled) return;
        const message = String(err?.message || err);
        logTelemetry(QUESTION_REOPEN_FETCH_FAILED, {
          ...reopenTelemetry,
          error: message,
        });
        // Non-fatal: live broadcast events still populate state. Log so it
        // shows up in harness applogs without crashing the screen.
        // eslint-disable-next-line no-console
        console.warn('[session] requestStreamEvents failed', { streamId, error: message });
        setHistoryRetryToken((current) => current + 1);
      })
      .finally(() => {
        if (!cancelled) {
          invalidateSessionDetailCache(streamId);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [connectionSlice.connected, historyFetchInFlight, historyLoadState.fresh, historyRetryToken, isFocused, streamId]);

  useEffect(() => {
    if (!emptyStateVisible || !streamId) return;
    logTelemetry(CHAT_EMPTY_STATE_RENDERED, {
      stream_id: streamId,
      transcript_count: detail?.transcriptItems.length ?? 0,
      has_hydrated: detailHasHydrated,
      history_fetch_in_flight: historyFetchInFlight,
      subsystem: CHAT_OPEN_LOADING_SUBSYSTEM,
      bug_ref: REMAINING_CHAT_BUG2_LOADING,
    });
  }, [detail?.transcriptItems.length, detailHasHydrated, emptyStateVisible, historyFetchInFlight, streamId]);

  useEffect(() => {
    if (connectionSlice.connected) return;
    recoveryFetchStreamsRef.current.clear();
    historyBackfillRenderedRef.current.clear();
    if (recoveryTimerRef.current) {
      clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }
    recoveryLastDispatchRef.current = 0;
    recoveryAnsweredRef.current = { have: '', count: 0 };
  }, [connectionSlice.connected]);

  // FEAT-LOAD-RECOVERY: when the resilient session summary (`last_event_at`) has
  // outrun the newest event we actually hold, a live `chat.event` frame was
  // dropped on the lossy link. Refetch this stream's recent history to backfill
  // it. Debounced + min-interval cooled down, and re-armed via `recoveryTick`
  // after each attempt so it keeps trying (without storming) until we catch up.
  // The summary also counts events the phone never gets as rows, and no read can
  // catch up with those: every answer without a newer event doubles the wait.
  // It is short again once the summary names another message, which is one the
  // phone shows, and when the chat comes back to the front.
  // While the chat is behind, the stream service reads it.
  const recoveryInFront = isFocused && appState !== 'background';
  useEffect(() => {
    if (!recoveryInFront) { recoveryAnsweredRef.current = { have: '', count: 0 }; return; }
    if (!streamId || !connectionSlice.connected || chatBehind) return;
    const RECOVERY_DEBOUNCE_MS = 800;
    const have = `${detail?.latestEventAt ?? ''}\n${session?.last_text ?? ''}`;
    if (recoveryAnsweredRef.current.have !== have) recoveryAnsweredRef.current = { have, count: 0 };
    const answered = recoveryAnsweredRef.current;
    const RECOVERY_MIN_INTERVAL_MS = Math.min(4000 * 2 ** answered.count, 60_000);
    const summaryAtMs = session?.last_event_at ? Date.parse(session.last_event_at) : NaN;
    if (!Number.isFinite(summaryAtMs)) return;
    const haveAtMs = detail?.latestEventAt ? Date.parse(detail.latestEventAt) : NaN;
    const behind = !Number.isFinite(haveAtMs) || summaryAtMs > haveAtMs;
    if (!behind) return;
    if (recoveryTimerRef.current) return;
    if (recoveryFetchStreamsRef.current.has(streamId)) return;
    const sinceLast = Date.now() - recoveryLastDispatchRef.current;
    const delay = sinceLast >= RECOVERY_MIN_INTERVAL_MS
      ? RECOVERY_DEBOUNCE_MS
      : Math.max(RECOVERY_DEBOUNCE_MS, RECOVERY_MIN_INTERVAL_MS - sinceLast);
    recoveryTimerRef.current = setTimeout(() => {
      recoveryTimerRef.current = null;
      if (recoveryFetchStreamsRef.current.has(streamId)) return;
      recoveryLastDispatchRef.current = Date.now();
      recoveryFetchStreamsRef.current.add(streamId);
      logTelemetry(CHAT_HISTORY_RECOVERY_REFETCH, {
        stream_id: streamId,
        summary_at: session?.last_event_at ?? null,
        local_at: detail?.latestEventAt ?? null,
        fetch_limit: MOUNT_FETCH_LIMIT,
        subsystem: CHAT_OPEN_LOADING_SUBSYSTEM,
        bug_ref: REMAINING_CHAT_BUG2_LOADING,
      });
      logHarnessBPrimeTelemetry(CHAT_OPEN_FRESHNESS_REFETCH as Parameters<typeof logTelemetry>[0], {
        stream_id: streamId,
        entry_source: openEntrySourceRef.current,
        summary_last_event_at: session?.last_event_at ?? null,
        detail_latest_event_at: detail?.latestEventAt ?? null,
        delta_ms: summaryAtMs - (Number.isFinite(haveAtMs) ? haveAtMs : 0),
      });
      void requestStreamEvents(streamId, MOUNT_FETCH_LIMIT, {
        purpose: 'freshness-guard',
        entrySource: openEntrySourceRef.current,
      })
        .then(() => {
          answered.count += 1;
          invalidateSessionDetailCache(streamId);
        })
        .catch((err) => {
          // Non-fatal: the bumped tick re-runs this effect and retries under the
          // cooldown. Log so it shows up in harness applogs without crashing.
          // eslint-disable-next-line no-console
          console.warn('[session] recovery refetch failed', { streamId, error: String(err?.message || err) });
        })
        .finally(() => {
          recoveryFetchStreamsRef.current.delete(streamId);
          // Re-evaluate: still behind -> reschedule under the cooldown; caught up -> no-op.
          setRecoveryTick((current) => current + 1);
        });
    }, delay);
    return () => {
      if (recoveryTimerRef.current) {
        clearTimeout(recoveryTimerRef.current);
        recoveryTimerRef.current = null;
      }
    };
  }, [streamId, recoveryInFront, connectionSlice.connected, !!chatBehind, session?.last_event_at, session?.last_text, detail?.latestEventAt, recoveryTick]);

  useEffect(() => () => {
    if (historyRetryTimerRef.current) {
      clearTimeout(historyRetryTimerRef.current);
      historyRetryTimerRef.current = null;
    }
  }, []);

	  useEffect(() => {
	    if (!historyBackfillReadyKey || !streamId || historyBackfillRenderedRef.current.has(streamId)) return;
	    const firstContent = transcriptData.find((item) => isBackfillRenderContent(item));
	    if (!firstContent) return;
	    historyBackfillRenderedRef.current.add(streamId);
    logTelemetry(CHAT_HISTORY_BACKFILL_RENDERED, {
      stream_id: streamId,
      row_id: firstContent.id,
      display_rule: firstContent.displayRule,
      fetch_limit: MOUNT_FETCH_LIMIT,
	      transcript_count: transcriptData.length,
	    });
	    if (isAtBottomRef.current) {
	      queueBottomScroll(isAtBottomRef, gestureRef, () => {
	        transcriptRef.current?.scrollToOffset({ offset: 0, animated: false });
	        logHarnessUiTrace('transcript_history_bottom_aligned', {
	          stream_id: streamId,
	          transcript_count: transcriptData.length,
	        });
	      });
	    }
	  }, [historyBackfillReadyKey, streamId, transcriptData]);

  const { linkReturn } = history;
  useLayoutEffect(() => { transcriptVisibleAnchorRef.current = null; }, [linkReturn]);
  // Rows that come below must not push the ones being read out of the window. It grows before the list renders without
  // them, so that the list keeps its anchor.
  const readWindowRef = useRef({ streamId, oldest: undefined as string | undefined, remaining: 0 });
  const readWindow = readWindowRef.current;
  if (reader.holding() && readWindow.streamId === streamId && readWindow.oldest && loadedEarlierRemaining > readWindow.remaining
    && !detail?.transcriptItems.some(item => item.id === readWindow.oldest)) {
    setVisibleRows(visibleRows + loadedEarlierRemaining - readWindow.remaining);
  }
  useLayoutEffect(() => {
    readWindowRef.current = { streamId, oldest: detail?.transcriptItems[0]?.id, remaining: loadedEarlierRemaining };
  }, [streamId, detail?.transcriptItems, loadedEarlierRemaining]);
  // New arrivals can push the anchor outside the first render window. Include
  // already retained history before positioning without requesting older pages.
  useLayoutEffect(() => {
    const id = linkReturn.away && linkReturn.anchor?.id;
    if (!id || !shouldRenderTranscript || !loadedEarlierRemaining || transcriptData.some(row => row.id === id)) return;
    setVisibleRows(visibleRows + loadedEarlierRemaining);
  }, [linkReturn, shouldRenderTranscript, loadedEarlierRemaining, transcriptData, visibleRows]);
  useEffect(() => {
    if (!isFocused) {
      setTranscriptReady(false);
      setLoadingEarlier(false);
      setLinkTarget(undefined);
      linkReturn.away = !isAtBottomRef.current && linkReturn.offset > NEAR_BOTTOM_OFFSET;
      linkReturn.anchor = linkReturn.away ? transcriptVisibleAnchorRef.current ?? linkReturn.partial : null;
      if (linkReturn.away) setAtBottom(false);
      return;
    }

    setTranscriptReady(false);
    if (process.env.EXPO_PUBLIC_HARNESS !== '1' || !harnessRuntime?.isArmed()) {
      const interaction = InteractionManager.runAfterInteractions(() => {
        requestAnimationFrame(() => setTranscriptReady(true));
      });
      return () => {
        interaction.cancel();
      };
    }

    logTelemetry(TELEMETRY_EVENTS.HARNESS_SESSION_SCREEN_MOUNT, { stream_id: streamId });
    let cancelled = false;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const settleTranscriptReady = (branch: 'interactions' | 'harness_timeout') => {
      if (cancelled || settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      setTranscriptReady(true);
      logTelemetry(TELEMETRY_EVENTS.HARNESS_TRANSCRIPT_READY_SETTLED, {
        stream_id: streamId,
        branch,
        subsystem: QUESTION_FLOW_SUBSYSTEM,
        bug_ref: TRACKD_BUG2_REOPEN,
      });
      // One bucket_cost_sample per open, keyed to this open's paint
      // correlationId, emitted exactly once right after the settle predicate.
      emitBucketCostOpenSettle(chatOpenCorrelationIdRef.current, streamId);
    };
    const interaction = InteractionManager.runAfterInteractions(() => {
      requestAnimationFrame(() => settleTranscriptReady('interactions'));
    });
    timer = setTimeout(() => settleTranscriptReady('harness_timeout'), 250);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      interaction.cancel();
    };
  }, [isFocused, setAtBottom, streamId, linkReturn, isAtBottomRef]);

  useEffect(() => {
    if (!detail || animatedRowIds.size <= 600) return;
    const visibleIds = new Set(detail.transcriptItems.map((item) => item.id));
    for (const id of animatedRowIds) {
      if (!visibleIds.has(id)) {
        animatedRowIds.delete(id);
      }
    }
  }, [detail]);

  useEffect(() => {
    const inputs = {
      isFocused,
      isReady,
      hasToken: Boolean(token),
      hasSession: Boolean(session),
      hasHydrated: Boolean(hasHydrated),
      connecting,
    };
    if (embedded || !shouldArmRedirectTimer(inputs)) return;
    const timer = setTimeout(() => {
      if (shouldArmRedirectTimer(inputs)) {
        router.replace(HOME_ROUTE as any);
      }
    }, MISSING_SESSION_REDIRECT_MS);
    return () => clearTimeout(timer);
  }, [connecting, embedded, hasHydrated, isFocused, isReady, router, session, token]);

  const registration = useMemo(() => address.target?.registration ?? (threadBinding && ({
    threadId: threadBinding.threadId, streamId: threadBinding.stream_id, generation: threadBinding.generation,
  })), [threadBinding, address.target]);
  const replyStreamId = registration?.streamId ?? streamId;

  const sendComposerText = useCallback(async (
    text: string,
    optimisticAttachments: ChatAttachment[] | undefined,
    thumbs: RenderAttachment[] | undefined,
    upload: StagedUpload | undefined,
    onAdmitted: (() => void) | undefined,
    current: DraftCheck | undefined,
    submitted: string | undefined,
    owner: {settle: boolean},
  ) => {
    const showSent = afterAdmission();
    const typed = !!onAdmitted && !upload && !optimisticAttachments?.length;
    if (!typed && address.target && (!registration || !address.current())) throw new Error('Choose the thread again.');
    if (registration && !typed) {
      try {
        const check = address.target ? address.checkDestination : orderedDestination;
        const verified = await check(registeredDraftKey(registration), () => pentacleStreamRuntime.verifyChatRegistration(registration));
        if (!verified && address.target) return;
      } catch (error) {
        // In the thread itself only another agent stops it. The outbox checks again before anything is written.
        if (!address.target && (error as {code?: string})?.code === 'chat_agent_changed') throw error;
        if (address.target) {
          address.lock();
          return;
        }
      }
      if ((current && !current('destination')) || (address.target && !address.current())) return;
    }
    if (!typed && address.replyTo && address.held()) return;
    const live = pentacleStreamRuntime.getPentacleStreamState();
    const streamId = replyStreamId;
    const liveSession = live.sessions
      .find((item) => item.stream_id === streamId);
    const target = address.target ? liveSession : session;
    if (!typed && (!target || !isPentacleSessionSendEligible(liveSession))) {
      throw new Error('Chat session is not ready');
    }
    if (!address.target) probeFocusedLiveness('send');
    const hasAttachments = Boolean(optimisticAttachments?.length);
    const optimisticRowAttachments = withRenderUris(optimisticAttachments, thumbs);
    logHarnessUiTrace('send_submit_started', {
      stream_id: streamId,
      text_length: text.length,
      attachment_count: optimisticAttachments?.length ?? 0,
      working: isWorkingRef.current,
    });
    const afterSend = () => {
      if (!typed) onAdmitted?.();
      if (address.target) address.taken(optimisticId);
      else {
        actions.clearDraft(streamId);
        if (address.replyTo) address.taken(optimisticId);
        showSent();
      }
    };
    const markFailedAndThrow = (optimisticId: string, error: unknown) => {
      logHarnessUiTrace('send_mark_failed', {
        stream_id: streamId,
        optimistic_id: optimisticId,
        error: error instanceof Error ? error.message : String(error),
      });
      actions.markOptimisticFailed(
        optimisticId,
        error instanceof Error ? error.message : 'send_error',
      );
      throw error;
    };
    const isRetryableTransportError = (error: unknown) => (
      error instanceof Error &&
      /Pentacle stream (?:disconnected|is not connected)/.test(error.message)
    );
    const isRpcTimeoutError = (error: unknown) => (
      error instanceof Error && /Pentacle command timed out/.test(error.message)
    );
    // Keep an upload failure on the row after admission, in the box before it.
    // A text-only send goes straight to the outbox.
    const settleUpload = async (optimisticId: string) => {
      try {
        return await settleUploadLeg({ optimisticId, optimisticAttachments, thumbs, upload, actions: onAdmitted ? { ...actions,
          markOptimisticFailed: (id, reason) => { if (!giveBack(id)) actions.markOptimisticFailed(id, reason); } } : actions });
      } catch (error) {
        logHarnessUiTrace('send_mark_failed', {
          stream_id: streamId,
          optimistic_id: optimisticId,
          leg: 'upload',
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    };
    setComposerNotice(null);
    address.dismiss();
    const replyMetadata = address.replyTo ? { replyToMessageId: address.replyTo } : undefined;
    // Only an attachment still in the box can reclaim a failed save.
    const giveBack = (id: string) => {
      if (!onAdmitted || !pentacleStreamRuntime.dropUnsavedComposer(id)) return false;
      owner.settle = true;
      return true;
    };
    let queued = address.target
      ? ['pending', 'working'].includes(selectStreamSlice(live, streamId, { visibleCount: 1, includeDraft:false }).turn.phase)
      : isWorkingRef.current;
    const enqueue = () => registration ? actions.enqueueTurn(streamId, text, optimisticRowAttachments, undefined, { registration })
      : replyMetadata ? actions.enqueueTurn(streamId, text, optimisticRowAttachments, replyMetadata)
        : actions.enqueueTurn(streamId, text, optimisticRowAttachments);
    let optimisticId = queued ? enqueue() : registration ? actions.sendTurn(streamId, text, optimisticRowAttachments, undefined, registration)
        : replyMetadata ? actions.sendTurn(streamId, text, optimisticRowAttachments, replyMetadata)
          : hasAttachments ? actions.sendTurn(streamId, text, optimisticRowAttachments) : actions.sendTurn(streamId, text);
    // The turn can start between the last render and the tap.
    if (!queued && typed && !optimisticId) {
      queued = true;
      optimisticId = enqueue();
    }
    if (!optimisticId) return;
    // A text row owns the tap immediately. The socket and storage never read or edit the next input.
    if (typed) {
      onAdmitted();
      if (address.target) address.started(optimisticId);
      // A label that is no longer valid has nothing else to do here.
      if (address.target && !address.valid) address.taken(optimisticId);
    }
    if (!address.target) isWorkingRef.current = true;
    const trace = {stream_id: streamId, optimistic_id: optimisticId, attachment_count: optimisticRowAttachments?.length ?? 0};
    logHarnessUiTrace(queued ? 'send_optimistic_queued' : 'send_optimistic_inserted', trace);
    const inBox = typed ? () => false : upload || replyMetadata ? undefined : current;
    if (registration) pentacleStreamRuntime.onRegisteredAdmission(optimisticId, afterSend, submitted, inBox,
      typed && address.target ? address.chosen : undefined);
    else {
      if (submitted) pentacleStreamRuntime.onTextAdmission(optimisticId, submitted);
      if (onAdmitted) pentacleStreamRuntime.onComposerSaved(optimisticId, afterSend, inBox);
      else afterSend();
    }
    owner.settle = false;
    let wireAttachments = optimisticAttachments;
    try { if (upload) wireAttachments = await settleUpload(optimisticId); }
    catch (error) {
      if (waitsForConnection(error)) return;
      throw error;
    }
    // A submitted revision needs the result of its own write, even while
    // working. The fire-and-forget dispatcher cannot return a failed save.
    if (queued && !registration && !replyMetadata && !submitted) {
      actions.dispatchQueuedSendsByOptimisticId(streamId, optimisticId);
      logHarnessUiTrace('send_queued_dispatched', {...trace, attachment_count: upload ? wireAttachments?.length : 0});
      return;
    }
    if (upload && wireAttachments?.length) {
      logHarnessUiTrace('send_attachments_replaced', {
        stream_id: streamId,
        optimistic_id: optimisticId,
        attachment_count: wireAttachments.length,
      });
    }
    try {
      await actions.sendMessage({streamId, text,
        ...((registration || upload || replyMetadata || submitted) && { optimisticId }), ...(wireAttachments?.length && { attachments: wireAttachments })});
      logHarnessUiTrace('send_rpc_resolved', {
        stream_id: streamId,
        optimistic_id: optimisticId,
      });
    } catch (error) {
      if (giveBack(optimisticId)) throw error;
      if (typed && address.replyTo) address.taken(optimisticId);
      if (typed && address.target) {
        address.failed(optimisticId);
        if ((error as {code?: string})?.code === 'chat_agent_changed') address.lock();
      }
      // Send leg only (the upload leg settled above): a transport rejection is
      // either pre-dispatch — the row is still `queued`, registered by
      // sendPentacleMessage, and `dispatchOfflineQueuedSends` resubmits it once
      // on the next socket — or post-dispatch, reconciled by the stamped echo.
      if (isRetryableTransportError(error)) {
        logHarnessUiTrace('send_rpc_disconnect_kept_pending', {
          stream_id: streamId,
          optimistic_id: optimisticId,
        });
        return;
      }
      if (isRpcTimeoutError(error)) {
        logHarnessUiTrace('send_rpc_timeout_kept_pending', {
          stream_id: streamId,
          optimistic_id: optimisticId,
        });
        if (address.target) address.timedOut(optimisticId);
        return;
      }
      if (typed) {
        actions.markOptimisticFailed(optimisticId, error instanceof Error ? error.message : 'send_error');
        return;
      }
      markFailedAndThrow(optimisticId, error);
    }
  }, [actions, isFocused, afterAdmission, session, replyStreamId, registration, address]);

  const handleComposerSend = useCallback(async (
    text: string,
    optimisticAttachments?: ChatAttachment[],
    thumbs?: RenderAttachment[],
    upload?: StagedUpload,
    onAdmitted?: () => void,
    current?: DraftCheck,
    submitted?: string,
  ) => {
    // Only staged media still owns a provisional caption before admission.
    const owner = {settle: !!submitted && !!upload};
    try { await sendComposerText(text, optimisticAttachments, thumbs, upload, onAdmitted, current, submitted, owner); }
    finally { if (owner.settle && submitted) settleDraft(submitted); }
  }, [sendComposerText]);

  const handleHarnessSend = useCallback(async (request: HarnessSendRequest) => {
    const text = typeof request === 'string' ? request : request.text ?? '';
    const trimmed = String(text || '').trim();
    const fixtureRequest = typeof request === 'string' ? null : request;
    if (!trimmed && !fixtureRequest) return;
    try {
      if (!fixtureRequest) {
        await handleComposerSend(trimmed);
        return;
      }
      const staged = [await fixtureImageToProcessedAsset(fixtureRequest)];
      const thumbs: RenderAttachment[] = staged.map((asset) => ({
        uri: asset.uri,
        width: asset.width ?? undefined,
        height: asset.height ?? undefined,
      }));
      const optimisticAttachments = optimisticAttachmentsForStaged(staged);
      await handleComposerSend(trimmed, optimisticAttachments, thumbs, beginStagedUpload(staged));
    } catch (error) {
      presentSendError(error);
      throw error;
    }
  }, [handleComposerSend, presentSendError]);

  useEffect(() => {
    logHarnessUiTrace('session_send_eligibility', {
      stream_id: streamId,
      focused: isFocused,
      session_present: Boolean(session),
      bootstrap_state: session?.bootstrap_state ?? null,
      shell_bootstrap_state: shellSlice.session?.bootstrap_state ?? null,
      selected_bootstrap_state: selectedSession?.bootstrap_state ?? null,
      eligible: sessionSendEligible,
      registrar_present: Boolean(harnessSendHandlerRegistrar),
    });
    if (!isFocused || !harnessSendHandlerRegistrar || !session || !sessionSendEligible) return undefined;
    harnessSendHandlerRegistrar(handleHarnessSend);
    return () => {
      harnessSendHandlerRegistrar(null);
    };
  }, [handleHarnessSend, harnessSendHandlerRegistrar, isFocused, session, sessionSendEligible]);

  if (reportViewerHarnessRoute) {
    return (
      <View style={styles.container}>
        <PinnedTheme theme={cosmic}>
          <ReportViewerModal
            visible
            streamId={streamId}
            accent={reportViewerAccent(chrome.machineName)}
            e2eTableTargets
            onClose={() => undefined}
            onShow={() => {
              const currentRuntime = getHarnessRuntime();
              if (
                !currentRuntime?.isArmed() ||
                currentRuntime.getParam('scenario_run_id') !== reportViewerHarnessRunId ||
                !currentRuntime.hasAction('open_report_viewer')
              ) return;
              logTelemetry(MOBILE_TELEMETRY_EVENTS.HARNESS_REPORT_VIEWER_READY as Parameters<typeof logTelemetry>[0], {
                stream_id: streamId,
                scenario_run_id: reportViewerHarnessRunId,
                block_id: `wide-matrix--${reportViewerHarnessRunId}`,
              });
            }}
          />
        </PinnedTheme>
      </View>
    );
  }

  if (!isReady) {
    return (
      <View style={[styles.center, styles.container]}>
        <Starfield />
        <Text {...NON_SELECTABLE_TEXT} style={styles.centerText}>Unlocking Pentacle…</Text>
      </View>
    );
  }

  if (!token) {
    return (
      <View style={[styles.center, styles.container]}>
        <Starfield />
        <Text {...NON_SELECTABLE_TEXT} style={styles.centerText}>Pentacle access is unavailable on this device.</Text>
        <CredentialRetry onRetry={reloadToken} />
      </View>
    );
  }

  if (!session) {
    // An embedded chat stays where it is and waits.
    const leaving = !embedded && hasHydrated && !connecting;
    return (
      <View style={[styles.center, styles.container]}>
        <Starfield />
        {leaving ? <ActivityIndicator color={P.accent} /> : <Spinner size={34} color={P.accent} />}
        <Text {...NON_SELECTABLE_TEXT} style={styles.centerText}>
          {leaving ? 'Returning to chats...' : 'LOADING CHAT…'}
        </Text>
        {!leaving && loadingRunningLong && !connectionSlice.connected
          ? <Text {...NON_SELECTABLE_TEXT} style={styles.centerText} testID="transcript-reconnecting-hint">Reconnecting…</Text> : null}
      </View>
    );
  }

  const hostTitle = detail?.hostTitle || chrome.title;
  const returnToChats = () => {
    Keyboard.dismiss();
    router.replace(HOME_ROUTE as any);
  };
  const handleComposerFocus = () => {
    probeFocusedLiveness('tap');
  };
  const currentTitle = title || session.session_name;
  const assistantRole = getAssistantRole();
  const assistantProtected = Boolean(assistantRole) && session.role === assistantRole;
  const compositeChat = session.session_kind === 'assistant_composite';
  const threadManagementProtected = assistantProtected || compositeChat;
  const pendingClose = (session as PentacleSessionSummary & { pending_close?: PendingSessionClose }).pending_close;
  const showDeleteActionError = (error: unknown) => {
    Alert.alert('Pentacle', error instanceof Error ? error.message : 'Delete action failed');
  };
  const handleDelete = () => {
    setMenuVisible(false);
    if (threadManagementProtected) return;
    if (pendingClose) {
      const hostOffline = pendingClose.errorCode === 'host_offline';
      const exhausted = pendingClose.state === 'exhausted' || pendingClose.state === 'failed';
      Alert.alert(
        hostOffline
          ? (pendingClose.errorMessage || 'Host is offline')
          : exhausted ? 'Delete stalled' : 'Delete pending',
        hostOffline
          ? `${title} can't be reached on its host. Force delete?`
          : exhausted
            ? (pendingClose.errorMessage || 'Automatic retries were exhausted. Choose how to continue.')
            : `${title} will be removed when its active work finishes.`,
        exhausted
          ? [
            { text: 'Retry', onPress: () => void actions.retryPendingClose(streamId).catch(showDeleteActionError) },
            { text: 'Cancel delete', style: 'cancel', onPress: () => void actions.cancelPendingClose(streamId).catch(showDeleteActionError) },
            { text: 'Force delete', style: 'destructive', onPress: () => void actions.forcePendingClose(streamId).catch(showDeleteActionError) },
          ]
          : [
            { text: 'Keep waiting', style: 'cancel' },
            { text: 'Cancel delete', onPress: () => void actions.cancelPendingClose(streamId).catch(showDeleteActionError) },
            { text: 'Force delete', style: 'destructive', onPress: () => void actions.forcePendingClose(streamId).catch(showDeleteActionError) },
          ],
      );
      return;
    }
    Alert.alert('Delete chat?', `Remove ${title} from ${hostTitle}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await actions.closeSession({
              host: session.host,
              sessionName: session.session_name,
              streamId,
            });
            returnToChats();
          } catch (error) {
            const code = (error as { errorCode?: string })?.errorCode;
            if (code === 'ssh_unreachable' || code === 'host_offline') {
              // Offline host: surface the honest state and offer Force delete on the FIRST
              // rejection, rather than a raw error the operator must dismiss and re-tap.
              Alert.alert(
                `${hostTitle} is offline`,
                `${title} can't be reached on its host. Force delete?`,
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Force delete', style: 'destructive', onPress: () => void actions.forcePendingClose(streamId).catch(showDeleteActionError) },
                ],
              );
              return;
            }
            Alert.alert('Pentacle', error instanceof Error ? error.message : 'Failed to delete chat');
          }
        },
      },
    ]);
  };
  const openRename = () => {
    if (threadManagementProtected) return;
    setMenuVisible(false);
    setRenameVisible(true);
  };
  const submitRename = async (value: string) => {
    if (threadManagementProtected) return;
    setRenameVisible(false);
    const displayName = value.trim();
    if (!displayName || displayName === currentTitle) return;
    try {
      await actions.renameSession({
        host: session.host,
        sessionName: session.session_name,
        displayName,
      });
    } catch (error) {
      Alert.alert('Pentacle', error instanceof Error ? error.message : 'Failed to rename chat');
    }
  };
  return (
    <View style={styles.container} testID="session-shell" onLayout={recordChatOpenShellLayout}>
      {embedded ? null : <Stack.Screen
        options={{
          headerShown: false,
        }}
      />}
      <Starfield />
      {embedded ? header : <View
        style={[
          styles.combinedHeader,
          {
            paddingTop: Math.max(insets.top + 6, TOP_INSET),
            backgroundColor: chrome.header,
            borderBottomColor: `${chrome.accent}33`,
          },
        ]}
        testID="combined-session-header"
      >
        <Pressable style={styles.headerBackButton} onPress={returnToChats} hitSlop={10} accessibilityLabel="Back to chats" accessibilityRole="button">
          <Text {...NON_SELECTABLE_TEXT} style={styles.headerBackGlyph}>‹</Text>
        </Pressable>
        <View style={styles.headerStatusTrigger}>
          <Pressable accessible={false} onPress={() => setStatusOverlayOpen(true)}>
            <ArcaneRingFrame identity={session?.session_kind === 'assistant_composite'} machine={chrome.machineName} size={42} sigilSize={26} />
          </Pressable>
          <Pressable testID="session-status-overlay-trigger" onPress={() => setStatusOverlayOpen(true)} accessibilityRole="button" accessibilityLabel="Open session status"
            accessibilityValue={{ text: `${title}, ${session.provider}, ${headerStatusLabel ?? headerStatus}${headerStatus === 'working' && fluidWorkingSeconds !== null ? `, ${formatElapsedSeconds(fluidWorkingSeconds)}` : ''}` }} style={styles.headerTitleBlock}>
            <Text {...NON_SELECTABLE_TEXT} style={styles.headerTitle} numberOfLines={1}>{title}</Text>
            <View style={styles.headerMetaRow}>
              <ProviderTag provider={session.provider} color={chrome.accent} />
              <StatusTag
                status={headerStatus}
                elapsedSeconds={fluidWorkingSeconds}
                sendingDelayMs={0}
                label={headerStatusLabel}
                onVisibleStatusCommit={
                  process.env.EXPO_PUBLIC_HARNESS === '1' && isFocused && appState === 'active' && !statusOverlayShown
                    ? handleVisibleHeaderStatusCommit
                    : undefined
                }
              />
            </View>
          </Pressable>
          <HeaderVoiceMic testID="session-header-voice-mic" />
        </View>
        <Pressable
          testID="session-header-menu-button"
          style={styles.headerMoreButton}
          onPress={() => setMenuVisible(true)}
          hitSlop={10}
          accessibilityLabel="Chat options"
          accessibilityRole="button"
        >
          <Text {...NON_SELECTABLE_TEXT} style={styles.headerMoreGlyph}>⋯</Text>
        </Pressable>
      </View>}
      <ChatActionSheet
        visible={menuVisible}
        title={currentTitle}
        onSelectText={() => {
          setMenuVisible(false);
          setSelectionOverlayOpen(true);
        }}
        onRename={threadManagementProtected ? undefined : openRename}
        onDelete={threadManagementProtected ? undefined : handleDelete}
        onClose={() => setMenuVisible(false)}
      />
      <ConversationSelectionOverlay
        visible={selectionOverlayOpen}
        text={selectionText.current}
        copied={copiedTargetId === CONVERSATION_COPY_TARGET_ID}
        onCopyAll={copyConversation}
        onClose={() => setSelectionOverlayOpen(false)}
      />
      <RenameChatModal
        visible={renameVisible}
        initialName={currentTitle}
        onSubmit={submitRename}
        onClose={() => setRenameVisible(false)}
      />
      {/* A1 (photo/camera send): full-screen viewer for a tapped attachment. */}
      <PinnedTheme theme={cosmic}>
        <ReportViewerModal visible={reportsVisible || (process.env.EXPO_PUBLIC_SCREENSHOT_HARNESS === '1' && params.reportHarness === '1')} streamId={streamId} accent={reportViewerAccent(chrome.machineName)} onClose={() => setReportsVisible(false)} />
      </PinnedTheme>
      {statusOverlayShown ? <StatusOverlay
        active={isFocused}
        session={session}
        card={statusOverlayCard}
        specStatuses={specStatuses}
        loadLog={requestStatusLog}
        onBackToChats={returnToChats}
        onClose={() => setStatusOverlayOpen(false)}
        renderHeader={({ close, backToChats, viewingUpdates }) => (
          <View
            style={[
              styles.combinedHeader,
              {
                paddingTop: Math.max(insets.top + 6, TOP_INSET),
                backgroundColor: chrome.header,
                borderBottomColor: `${chrome.accent}33`,
              },
            ]}
            testID="status-overlay-header"
          >
            <Pressable testID="status-overlay-back" style={styles.headerBackButton} onPress={backToChats} hitSlop={10} accessibilityLabel="Back to chats" accessibilityRole="button">
              <Text {...NON_SELECTABLE_TEXT} style={styles.headerBackGlyph}>‹</Text>
            </Pressable>
            <View style={styles.headerStatusTrigger}>
              <ArcaneRingFrame identity={session?.session_kind === 'assistant_composite'} machine={chrome.machineName} size={42} sigilSize={26} />
              <View style={styles.headerTitleBlock}>
                <Text {...NON_SELECTABLE_TEXT} style={styles.headerTitle} numberOfLines={1}>{title}</Text>
                <View style={styles.headerMetaRow}>
                  <ProviderTag provider={session.provider} color={chrome.accent} />
                  <StatusTag
                    status={headerStatus}
                    elapsedSeconds={fluidWorkingSeconds}
                    sendingDelayMs={sendingImmediate ? 0 : SESSION_SENDING_VISIBLE_AFTER_MS}
                    label={headerStatusLabel}
                  />
                </View>
              </View>
              <HeaderVoiceMic testID="status-header-voice-mic" />
            </View>
            <Pressable testID="status-overlay-close" style={styles.statusOverlayCloseButton} onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel={viewingUpdates ? 'Back to status card' : 'Close session status'}>
              <Text {...NON_SELECTABLE_TEXT} style={styles.statusOverlayCloseGlyph}>✕</Text>
            </Pressable>
          </View>
        )}
      >
        {session.role === 'nexus' ? <NexusStatusAgentRows
          agents={session.agents ?? []}
          onOpenThread={(child) => setAgentThreadTarget({
            parentStreamId: streamId,
            parentGeneration: session.session_generation ?? null,
            child,
          })}
        /> : null}
      </StatusOverlay> : null}
      <OriginContext.Provider value={showOrigins ? links : null}>
      <ChatPane
        history={history} streamId={streamId} ready={!!detail} visibleRows={visibleRows}
        chrome={chrome} transcriptData={transcriptData} sourceNavigation={sourceNavigation} threadSources={threadSources}
        promises={compositeSession ? {kind: 'home', id: streamId} : threadBinding && {kind: 'thread', id: threadBinding.threadId}}
        inlineSecretViews={inlineSecretViews} secretViewChatTitle={currentTitle}
        secretViewsActive={confirmed && conversationVisible && isFocused && connectionSlice.connected && !connectionSlice.connecting
          && !questionOverlayOpen && !statusOverlayShown && !menuVisible && !renameVisible && !reportsVisible
          && !viewerGallery && !agentThreadTarget && !selectionOverlayOpen}
        native={{ actions, quoteTarget: quoteTarget ?? linkTarget, harnessExpandedRowId, latestThinkingRowId, showTurnDuration, sendNowVersion,
          directChildForTranscript, ...(confirmed && { retryFromChat, discardFromChat }), onTranscriptViewableItemsChanged, threadBinding,
          openChild: child => setAgentThreadTarget({parentStreamId: streamId, parentGeneration: session?.session_generation ?? null, child}) }}
        loadingNewer={loadingNewer} waitingCount={waitingCount}
        emptyStateVisible={emptyStateVisible && !hasAddedRows} loadedEarlierRemaining={loadedEarlierRemaining}
        loadEarlier={paging.loadEarlier} dragEarlier={paging.dragEarlier}
        loadingEarlier={loadingEarlier || !!linked.loading}
        onTouch={() => probeFocusedLiveness('tap')}
        onDrag={(active) => {
          if (active) probeFocusedLiveness('scroll');
        }}
        onOffset={(y, atBottom) => {
          transcriptScrollOffsetRef.current = y;
          const telemetryKey = `${atBottom}:${isDragging}`;
          if (lastScrollTelemetryRef.current !== telemetryKey) {
            lastScrollTelemetryRef.current = telemetryKey;
            logTelemetry(TELEMETRY_EVENTS.CHAT_USER_SCROLLED, {
              stream_id: streamId,
              offset: y,
              autoscroll_enabled: atBottom,
              is_dragging: isDragging,
              near_bottom_offset: NEAR_BOTTOM_OFFSET,
            });
          }
        }}
        onLatest={() => probeFocusedLiveness('tap')}
        homeQuestions={streamId === ASSISTANT_STREAM_ID && questionsInHeader}
        bottomContent={<>
          {confirmed && threadBinding && <PriorChatTexts threadId={threadBinding.threadId} destination={{
            threadId:threadBinding.threadId, streamId:threadBinding.stream_id, generation:threadBinding.generation,
          }} />}
          {earlierLocalScope && earlierLocalMessageIds ? (
          <Pressable
            testID="earlier-local-messages"
            accessibilityRole="button"
            accessibilityState={{ expanded: expandedEarlierLocalScope === earlierLocalScope }}
            onPress={() => setExpandedEarlierLocalScope(current => current === earlierLocalScope
              ? undefined : earlierLocalScope)}
            style={[historyStyles.loadEarlierButton, { borderColor: chrome.border, backgroundColor: chrome.surface }]}
          >
            <Text style={[historyStyles.loadEarlierText, { color: chrome.accent }]}>
              {'Earlier local messages (' + earlierLocalMessageIds.size + ')'}
            </Text>
          </Pressable>
        ) : null}</>}
        renderPlaceholder={shouldRenderTranscript || hasAddedRows || linkedEarlier ? undefined : () => chatOpenLoadState.shell === 'preview' && shellSlice.preview ? (
            <View
              key={shellSlice.preview.key}
              style={styles.transcriptLoading}
              testID="session-shell-preview"
            >
              {shellSlice.preview.label ? <Text {...NON_SELECTABLE_TEXT} style={styles.loadingLabel}>{shellSlice.preview.label}</Text> : null}
              <Text {...SELECTABLE_TEXT} style={styles.loadingLabel} testID="session-shell-preview-text">
                {shellSlice.preview.text}
              </Text>
              {chatOpenLoadState.status === 'syncing' ? <Text {...NON_SELECTABLE_TEXT} style={styles.loadingLabel}>Syncing chat…</Text> : null}
            </View>
          ) : earlierButton ? (
            <View style={styles.transcriptLoading} testID="session-shell-earlier">{earlierButton}</View>
          ) : chatOpenLoadState.spinner || chatOpenLoadState.list === 'authoritative' ? (
            // Retained rows whose transcript is still deferred to the interaction
            // flush are loading, never "No messages yet."
            <View style={styles.transcriptLoading} testID="transcript-loading">
              <Spinner size={34} color={chrome.accent} />
              <Text {...NON_SELECTABLE_TEXT} style={styles.loadingLabel}>LOADING CHAT…</Text>
              {reconnectingHintVisible ? (
                <Text
                  {...NON_SELECTABLE_TEXT}
                  style={styles.loadingLabel}
                  testID="transcript-reconnecting-hint"
                >
                  Reconnecting…
                </Text>
              ) : null}
            </View>
          ) : (
            <View
              style={styles.transcriptLoading}
              testID={`session-shell-${chatOpenLoadState.status}`}
            >
              {isLoadedEmpty && loadingNewer ? null : <Text {...NON_SELECTABLE_TEXT} style={styles.loadingLabel}>
                {chatOpenLoadState.status === 'offline'
                  ? 'Offline. Reconnect to load this chat.'
                  : chatOpenLoadState.status === 'error'
                    ? 'Could not load this chat.'
                    : 'No messages yet.'}
              </Text>}
              {chatOpenLoadState.status === 'error' ? (
                <Pressable onPress={retryHistoryNow} accessibilityRole="button" accessibilityLabel="Retry loading chat">
                  <Text {...NON_SELECTABLE_TEXT} style={styles.loadingLabel}>Retry</Text>
                </Pressable>
              ) : null}
            </View>)}
        composer={{
          streamId: address.record ? undefined : replyStreamId, registration,
          record: address.record,
          threadVoiceDestination: address.record && address.target ? {threadId:address.target.id} : undefined,
          voiceSurfaceId: address.target ? undefined : voiceSurfaceId,
          voiceOriginLabel: address.target?.title ?? title, host: hostTitle, conversationVisible,
          disabled: false, locked: !!(address.target || address.replyTo) && !address.valid,
          submissionDisabled: !address.target && !sessionSendEligible,
          refocusToken: 0, onFocus: handleComposerFocus,
          onSend: handleComposerSend, onError: presentSendError,
          onRecording: address.recording, secondTap: address.secondTap, replyTo: address.replyTo,
        }}
        questions={{count: questionOverlayOpen || questionsInHeader ? 0 : visibleQuestionFlow.unansweredCount,
          onPress: () => {
            setQuestionPageIndex(0);
            setQuestionSubmitError(null);
            setQuestionOverlayOpen(true);
          }}}
        working={showWorking ? {onCancel: confirmed ? handleInterruptPress : undefined, streamId, workingIdentity, elapsedSeconds: fluidWorkingSeconds,
          retryNotice: interruptRetryIdentity === workingIdentity ? 'Stop did not take. Tap again to retry.' : null} : undefined}
      >
        {quoteJump && <Pressable onPress={leaveQuote} accessibilityRole="button" accessibilityLabel="Back to reply"
          style={{minHeight:44, justifyContent:'center'}}><Text style={styles.composerNotice}>
          {quoteJump.missing ? 'Original message unavailable · ' : ''}‹ Back to reply</Text></Pressable>}
        {address.banner}
        {composerNotice && (showWorking || hasQueuedRows) && !compositeSession ? (
          <Text {...NON_SELECTABLE_TEXT} testID="composer-notice" style={styles.composerNotice}>
            {composerNotice}
          </Text>
        ) : null}
      </ChatPane>
      </OriginContext.Provider>
      {questionOverlayOpen ? (
        <View testID="question-card" style={styles.questionOverlayHost}>
          <QuestionOverlay
            entries={canonicalQuestionEntries}
            activeIndex={activeQuestionPageIndex}
            flow={visibleQuestionFlow}
            accent={chrome.accent}
            identity={session?.session_kind === 'assistant_composite'}
            machineName={chrome.machineName}
            title={currentTitle}
            headerAccessory={<HeaderVoiceMic testID="session-questions-header-voice-mic" />}
            overlayAccessory={<VoiceRecordingOverlay visible={isFocused} priority={1} hostName="session-questions" />}
            onFooterTop={(windowY) => setQuestionVoiceFooterBottom(windowDimensions.height - windowY + 12)}
            submitting={questionSubmitting}
            error={questionSubmitError}
            onIndexChange={setQuestionPageIndex}
            onCancel={() => {
              questionFlow.resetDrafts();
              setQuestionPageIndex(0);
              if (process.env.EXPO_PUBLIC_HARNESS === '1') require('../../../src/utils/m1Diagnostic').m1Diagnostic('close_request', { origin: 'cancel', stream_id: streamId });
              setQuestionOverlayOpen(false);
            }}
            onSend={() => { void submitAllQuestionAnswers(); }}
            onSkip={() => { void skipCurrentQuestion(); }}
          />
        </View>
      ) : null}
      <AgentThreadHistoryModal
        target={agentThreadTarget}
        connected={connectionSlice.connected}
        readThread={actions.readThread}
        onClose={() => setAgentThreadTarget(null)}
        onBackToChats={returnToChats}
        onRowsRendered={({ parentStreamId, childStreamId, rows, nextCursor }) => logHarnessUiTrace('nexus_agents_history_rendered', {
          parent_stream_id: parentStreamId,
          child_stream_id: childStreamId,
          row_ids: rows.map((row) => row.row_id),
          row_texts: rows.map((row) => row.text),
          next_cursor: nextCursor,
        })}
      />
    </View>
  );
}

// iOS body containers leave UIKit's text recognizers in charge of the gesture.
function MessageBodyContainer({ onLongPress, delayLongPress, ...props }: React.ComponentProps<typeof View> & {
  onLongPress?: () => void; delayLongPress?: number;
}) {
  return Platform.OS === 'ios' ? <View {...props} /> : <Pressable {...props} onLongPress={onLongPress} delayLongPress={delayLongPress} />;
}

// Renders an Option-B answer message as a human-friendly structured block:
// per question, the header label, the chosen answer (option label(s) or free
// text), and the optional note. Presentation only — the underlying event text
// is unchanged; native selection copies the displayed selected substring.
function AnswerBubble({ answer }: { answer: PentacleQuestionAnswerDisplay }) {
  return (
    <View style={styles.answerBlock} testID="answer-bubble">
      {answer.items.map((item, index) => {
        const labels = item.selectedLabels ?? [];
        return (
          <View key={index} style={index > 0 ? styles.answerItemSpacing : undefined}>
            <MessageSelectableText shrinkToFit fallbackSelectable={false} style={styles.answerHeader}>{item.header}</MessageSelectableText>
            {labels.length > 1
              ? labels.map((label, labelIndex) => (
                  <View key={labelIndex} style={styles.answerBulletRow}>
                    <Text {...NON_SELECTABLE_TEXT} style={styles.answerBullet}>•</Text>
                    <MessageSelectableText shrinkToFit style={styles.answerValue}>{label}</MessageSelectableText>
                  </View>
                ))
              : labels.length === 1
                ? <MessageSelectableText shrinkToFit style={styles.answerValue}>{labels[0]}</MessageSelectableText>
                : item.text !== undefined
                  ? <MessageSelectableText shrinkToFit style={styles.answerValue}>{item.text}</MessageSelectableText>
                  : null}
            {item.note !== undefined
              ? <MessageSelectableText shrinkToFit style={styles.answerNote}>{item.note}</MessageSelectableText>
              : null}
          </View>
        );
      })}
    </View>
  );
}

function AgentMessageCard({
  item,
  chrome,
  onCopy,
  directChild,
  onOpenDirectChildThread,
}: {
  item: PentacleTranscriptItem;
  chrome: HostChrome;
  onCopy?: CopyHandler;
  directChild?: ChildAgent | null;
  onOpenDirectChildThread?: (child: ChildAgent) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const longPressed = useRef(false);
  const disclosure = item.disclosure;
  const expandedText = disclosure?.expandedText ?? item.text;
  const previewText = disclosure?.previewText || item.text.trim();
  const collapsible = Boolean(disclosure?.expandable);
  const label = item.eventCase === 'subagent-report'
    ? 'Subagent activity'
    : item.eventCase === 'daemon-notice'
      ? 'Daemon'
      : item.label ? `Subagent · ${item.label}` : 'Subagent';

  return (
    <View
      testID={`agent-message-shell-${item.id}`}
      style={[styles.agentCard, { borderColor: `${chrome.accent}66` }]}
    >
      <View testID={`agent-message-header-${item.id}`} style={styles.agentHeaderRow}>
        <Text {...NON_SELECTABLE_TEXT} numberOfLines={1} testID={`agent-message-label-${item.id}`} style={[styles.agentLabel, styles.plumbingSender, { color: chrome.accent }]}>
          {label}
        </Text>
        {directChild ? (
          <Pressable
            testID={`direct-child-history-${item.id}`}
            accessibilityRole="button"
            accessibilityLabel={`Open history for direct child ${directChild.display_name}`}
            hitSlop={8}
            onPress={() => onOpenDirectChildThread?.(directChild)}
          >
            <Text {...NON_SELECTABLE_TEXT} style={[styles.agentLabel, { color: chrome.accent }]}>HISTORY</Text>
          </Pressable>
        ) : null}
      </View>
      <Pressable
        testID={`agent-message-card-${item.id}`}
        style={styles.agentDisclosureToggle}
        accessible
        accessibilityRole={collapsible ? 'button' : undefined}
        accessibilityLabel={collapsible
          ? expanded
            ? `Collapse ${label}`
            : `Expand ${label}. ${previewText}`
          : `${label}. ${previewText}`}
        accessibilityState={collapsible ? { expanded } : undefined}
        hitSlop={6}
        onPressIn={() => { longPressed.current = false; }}
        onPress={() => {
          if (longPressed.current) {
            longPressed.current = false;
            return;
          }
          if (collapsible) setExpanded((current) => !current);
        }}
        onLongPress={() => {
          longPressed.current = true;
          void onCopy?.({ targetId: messageCopyTargetId(item.id), copyKind: 'message', text: expandedText });
        }}
        delayLongPress={350}
      >
        {!expanded ? (
          <Text
            accessible={false}
            {...SELECTABLE_TEXT}
            numberOfLines={1}
            ellipsizeMode="tail"
            testID={`agent-message-preview-${item.id}`}
            style={[styles.agentText, styles.plumbingPreviewText]}
          >
            {previewText}
          </Text>
        ) : (
          <Text accessible={false} {...NON_SELECTABLE_TEXT} style={[styles.agentLabel, { color: chrome.accent }]}>COLLAPSE</Text>
        )}
        {collapsible ? <FontAwesome name={expanded ? 'chevron-up' : 'chevron-down'} size={11} color={chrome.accent} /> : null}
      </Pressable>
      {expanded ? <Text {...SELECTABLE_TEXT} testID={`agent-message-expanded-${item.id}`} style={styles.agentText}>{expandedText}</Text> : null}
    </View>
  );
}

function NexusStatusAgentRows({
  agents,
  onOpenThread,
}: {
  agents: readonly ChildAgent[];
  onOpenThread: (child: ChildAgent) => void;
}) {
  useEffect(() => {
    logHarnessUiTrace('nexus_agents_roster_rendered', {
      child_stream_ids: agents.map((child) => child.stream_id),
      child_names: agents.map((child) => child.display_name),
      child_objectives: agents.map((child) => child.objective),
      child_states: agents.map((child) => child.state),
      child_models: agents.map((child) => child.model),
    });
  }, [agents]);
  if (!agents.length) {
    return <Text testID="nexus-status-childless" {...NON_SELECTABLE_TEXT} style={styles.nexusStatusUnavailable}>No direct child agents are active.</Text>;
  }
  return (
    <View testID="nexus-status-agents" style={styles.nexusStatusAgents}>
      <Text {...NON_SELECTABLE_TEXT} style={styles.nexusStatusHeading}>SUB-AGENTS</Text>
      {agents.map((child) => (
        <View key={`${child.stream_id}:${child.session_generation}`} style={styles.nexusStatusAgent}>
          <View style={styles.nexusStatusAgentCopy}>
            <Text {...NON_SELECTABLE_TEXT} style={styles.nexusStatusName}>{child.display_name}</Text>
            <Text {...NON_SELECTABLE_TEXT} style={styles.nexusStatusMeta}>{child.state.toUpperCase()} · {child.model || 'MODEL UNAVAILABLE'}</Text>
            <Text {...NON_SELECTABLE_TEXT} style={styles.nexusStatusObjective}>{child.objective || 'Objective unavailable.'}</Text>
          </View>
          <Pressable testID={`nexus-status-history-${nexusHistoryRowId(child.stream_id)}`} accessibilityRole="button" accessibilityLabel={`Open history for ${child.display_name}`} onPress={() => onOpenThread(child)}>
            <Text {...NON_SELECTABLE_TEXT} style={styles.nexusStatusHistory}>HISTORY</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

function nexusHistoryRowId(streamId: string) {
  return streamId.replace(/[^a-zA-Z0-9_-]/g, '-');
}

function ToolResultCard({
  item,
  text,
  chrome,
}: {
  item: PentacleTranscriptItem;
  text: string;
  chrome: HostChrome;
}) {
  const [expanded, setExpanded] = useState(false);
  const disclosure = item.disclosure;
  const expandedText = disclosure?.expandedText ?? text;
  const previewText = disclosure?.previewText || text.trim();
  const previewTail = disclosure?.previewTail || '';
  const collapsible = Boolean(disclosure?.expandable);

  return (
    <Pressable
      testID={`tool-result-card-${item.id}`}
      style={styles.toolResultRow}
      accessible
      accessibilityRole={collapsible ? 'button' : undefined}
      accessibilityLabel={`Tool result. ${expanded ? expandedText : [previewText, previewTail].filter(Boolean).join('. ')}`}
      accessibilityState={collapsible ? { expanded } : undefined}
      onPress={() => { if (collapsible) setExpanded((current) => !current); }}
    >
      <Text accessible={false} {...NON_SELECTABLE_TEXT} style={styles.toolResultGlyph}>⎿</Text>
      <View accessible={false} style={styles.toolResultBody}>
        <View style={styles.plumbingPreviewRow}>
          {!expanded ? <Text {...SELECTABLE_TEXT} numberOfLines={1} style={[styles.toolResultText, styles.plumbingPreviewText]}>{previewText}</Text> : null}
          {!expanded && previewTail ? <Text {...NON_SELECTABLE_TEXT} numberOfLines={1} style={styles.toolResultTail}>{previewTail}</Text> : null}
          {collapsible ? <FontAwesome name={expanded ? 'chevron-up' : 'chevron-down'} size={11} color={chrome.accent} /> : null}
        </View>
        {expanded ? <Text {...SELECTABLE_TEXT} style={styles.toolResultText}>{expandedText}</Text> : null}
      </View>
    </Pressable>
  );
}

type UserSendAffordance = 'queued' | 'sending' | 'sent' | 'failed' | 'approval_waiting' | 'cancelled' | 'none';

function userSendAffordance(
  item: Pick<PentacleTranscriptItem, 'receiptCaption' | 'sendState'>,
  sendNowPending = false,
): UserSendAffordance {
  if (item.sendState === 'cancelled') return 'cancelled';
  // A terminal optimistic failure takes precedence over a stale receipt caption.
  // The daemon can retain its prior "sending" receipt while publishing the
  // failed optimistic state, and the retry affordance must remain reachable.
  if (item.sendState === 'failed') return 'failed';
  // Send now covers this queued row: it reads as the ordinary Sending state until it lands.
  if (item.receiptCaption) return item.receiptCaption === 'queued' && sendNowPending ? 'sending' : item.receiptCaption;
  if (item.sendState === 'queued' || item.sendState === 'sending') return 'sending';
  return 'none';
}

// How TranscriptRow draws a row. rowSelectionBlocks uses the same function, so the
// blocks that take part in a selection follow the rendered branch.
export const TRANSCRIPT_ROW_KINDS = ['hidden', 'user', 'lane-update', 'agent', 'divider', 'turn-summary', 'compacted',
  'tool-preview', 'tool-result', 'code-row', 'tool-batch', 'tool-card', 'activity', 'assistant'] as const;
export type TranscriptRowKind = typeof TRANSCRIPT_ROW_KINDS[number];

export function transcriptRowKind(item: PentacleTranscriptItem, showTurnDuration = true): TranscriptRowKind {
  if (!showTurnDuration && (item.displayRule === 'terminal:divider' || item.displayRule === 'activity:turn-summary')) return 'hidden';
  if (item.isUser) return 'user';
  if (item.laneUpdate) return 'lane-update';
  if (item.displayRule === 'bubble:agent' || item.tone === 'agent') return 'agent';
  if (item.displayRule === 'terminal:divider') return 'divider';
  if (item.displayRule === 'activity:turn-summary') return 'turn-summary';
  if (item.displayRule === 'system:compacted') return 'compacted';
  if (item.disclosure?.mode === 'collapsed-preview' && item.tone === 'tool') return 'tool-preview';
  if ((item.kind === 'TOOL_RESULT' || item.displayRule === 'activity:tool-output') && item.displayRule !== 'activity:question') return 'tool-result';
  if (item.displayRule === 'activity:code-block') return 'code-row';
  if (item.displayRule.startsWith('activity:')) {
    if (item.displayRule === 'activity:tool-batch') return 'tool-batch';
    return shouldRenderClaudePaneToolCard(item) ? 'tool-card' : 'activity';
  }
  return 'assistant';
}

// A newly arrived summary must not shrink an already mounted row below
// the reader. The model continues to receive the latest revision.
const ReadingHistory = React.createContext(false);

export const TranscriptRow = memo(function TranscriptRow({
  item,
  chrome,
  streamId = '',
  isLatestThinking = false,
  onCopy,
  showTurnDuration = true,
  attachments,
  queuedWhileWorking = false,
  waitingForConnection = false,
  onPressAttachment,
  onOpenDesign,
  onOpenDashboard,
  onAttachmentError,
  onRetry,
  onDiscard,
  canSendNow = false,
  sendNowPending = false,
  onSendNow,
  directChild,
  onOpenDirectChildThread,
  selectionRowPosition,
  readOnly = false,
  still = false,
}: {
  item: PentacleTranscriptItem;
  readOnly?: boolean;
  // The row of a saved chat: drawn at once and as the live one, it asks the stream nothing and reports nothing.
  still?: boolean;
  chrome: HostChrome;
  streamId?: string;
  isLatestThinking?: boolean;
  onCopy?: CopyHandler;
  showTurnDuration?: boolean;
  // Image thumbs to render in this transcript row, FIFO. This is populated for
  // both operator USER rows and agent ASSIST rows. Tapping one opens the viewer.
  attachments?: RenderAttachment[];
  // Positive provider queue receipt, never inferred from a busy/origin hint.
  queuedWhileWorking?: boolean;
  waitingForConnection?: boolean;
  onPressAttachment?: (uri: string, attachmentIndex: number) => void;
  onOpenDesign?: (target?: DesignTarget) => void;
  // A link to a catalog dashboard the app can open: its catalog id and target path.
  onOpenDashboard?: (dashboard: string, path: string[]) => void;
  onAttachmentError?: () => void;
  // FEAT-SEND-RETRY: tap-to-retry a "failed sending" row (re-arm → re-transmit).
  onRetry?: (optimisticId: string) => void;
  onDiscard?: (optimisticId: string) => void;
  canSendNow?: boolean;
  // The row is covered by a pending Send now request (service state, survives remounts).
  sendNowPending?: boolean;
  onSendNow?: (optimisticId: string) => void;
  directChild?: ChildAgent | null;
  onOpenDirectChildThread?: (child: ChildAgent) => void;
  // Position in the transcript counted from the oldest loaded row (spec rule 2).
  selectionRowPosition?: number;
}) {
  const voiceState = useVoiceDelivery();
  const timeZone = useChatTimeZone();
  // A catalog dashboard link draws its card only while the catalog holds a board the app opens.
  const linkedBoard = useInAppDashboard(Platform.OS === 'ios' && onOpenDashboard && item.dashboardLink && !isDesignLink(item.dashboardLink)
    ? item.dashboardLink.dashboard : undefined);
  const selectionOrder = useMemo(() => selectionRowPosition === undefined ? null : {
    rowPosition: selectionRowPosition,
    blockPositions: new Map(rowSelectionBlocks(item).map((block, index) => [block.blockId, index] as const)),
  }, [item, selectionRowPosition, timeZone]);
  // The acknowledged row keeps the cell ID but owns its own delivery caption.
  const voiceTake = readOnly || still || item.source !== 'voice' ? undefined
    : voiceState.takes.find(t => voiceTakeRowId(t) === item.id);
  const rowKind = transcriptRowKind(item, showTurnDuration);
  const hidesTurnDuration = rowKind === 'hidden';
  // A thread history row is named by its own stream and message; a preview or missing source shows none.
  const { ledgerKey, notice: sourceNotice } = item as ThreadRow;
  const summaryKey = !still && item.isUser && !sourceNotice ? ledgerKey : undefined;
  const pushed = usePentacleStreamSelectorWhen(!!summaryKey, state => summaryKey ? state.messageSummaries?.[summaryKey[3]]?.[summaryKey[1]] : undefined);
  const latestSummary = pushed && (!item.summary || pushed.revision > item.summary.revision) ? pushed : item.summary;
  const reading = React.useContext(ReadingHistory);
  const lastShown = useRef({ id: item.id, text: item.text, summary: latestSummary });
  // Never retain a withdrawn summary or use a previous row's words.
  const summary = latestSummary && reading && lastShown.current.id === item.id && lastShown.current.text === item.text
    ? lastShown.current.summary : latestSummary;
  useLayoutEffect(() => {
    lastShown.current = { id: item.id, text: item.text, summary };
  }, [item.id, item.text, summary]);
  const shouldAnimate = !still && !animatedRowIds.has(item.id);
  const fade = useRef(new Animated.Value(shouldAnimate ? 0 : 1)).current;
  const lift = useRef(new Animated.Value(shouldAnimate ? 6 : 0)).current;
  // Earlier history is read from the ledger, so its rows look up their own result.
  const earlierKey = readOnly && !still && item.isUser ? ledgerKey : undefined;
  const earlierResult = usePentacleStreamSelectorWhen(!!earlierKey, state => earlierKey ? state.workingStates?.[earlierKey[3]]?.assistant_input_results?.[earlierKey[1]] : undefined);
  const localAffordance = userSendAffordance(item, sendNowPending);
  const namedResult = item.inputResult ?? earlierResult;
  // Our own failed or canceled send says enough. A result this version does not know says nothing.
  const inputResult = localAffordance !== 'failed' && localAffordance !== 'cancelled'
    && (namedResult === 'queued' || namedResult === 'failed' || namedResult === 'uncertain') ? namedResult : undefined;
  // The service took a message it names, whatever the local receipt still says.
  const deskQueued = inputResult === 'queued';
  const sendAffordance = deskQueued ? 'queued'
    : inputResult && (localAffordance === 'queued' || localAffordance === 'sending') ? 'sent'
    : waitingForConnection && localAffordance === 'sending' ? 'queued' : localAffordance;
  // The item carries no reason. The send itself does, and a new failure renders the item again.
  const droppedVideo = item.source === 'thread-timeline' && !item.optimisticId && hasChatVideo(item.attachments);
  const failedLabel = usePentacleStreamSelectorWhen(false, state => failedSendLabel(state.optimisticSends?.[item.optimisticId ?? '']));
  const rowTelemetry = {
    streamId,
    rowId: item.id,
    rowKind: item.kind,
    displayRule: item.displayRule,
    text: item.text,
    eventKey: item.eventKey,
    optimisticId: item.optimisticId,
    correlatedDaemonSeq: typeof item.correlatedDaemonSeq === 'number' ? item.correlatedDaemonSeq : undefined,
    receiptCaption: item.receiptCaption,
    sendState: item.sendState,
    queuedOrigin: queuedWhileWorking,
    sendAffordance,
    attachmentCount: item.attachments?.length ?? 0,
    componentName: 'TranscriptRow',
    viewportVisible: !hidesTurnDuration,
  };

  useHarnessRowRenderTelemetry(rowTelemetry, still);

  useEffect(() => {
    if (still || harnessRuntime?.hasAction('composite_chat_load_probe') && !item.optimisticId) return;
    const mountGeneration = (transcriptItemMountGenerations.get(item.id) || 0) + 1;
    transcriptItemMountGenerations.set(item.id, mountGeneration);
    logTelemetry(TELEMETRY_EVENTS.HARNESS_TRANSCRIPT_ITEM_MOUNTED, {
      id: item.id,
      mount_generation: mountGeneration,
      stream_id: streamId,
    });
  }, [item.id, streamId, still]);

  useEffect(() => {
    if (!shouldAnimate) return;
    animatedRowIds.add(item.id);
    Animated.parallel([
      Animated.timing(fade, {
        toValue: 1,
        duration: item.isUser ? 110 : 150,
        useNativeDriver: true,
      }),
      Animated.timing(lift, {
        toValue: 0,
        duration: item.isUser ? 110 : 150,
        useNativeDriver: true,
      }),
    ]).start();
  }, [fade, item.id, item.isUser, lift, shouldAnimate]);

  const animatedStyle = {
    opacity: fade,
    transform: [{ translateY: lift }],
  };

  const { completed, answered } = item as ThreadRow & { answered?: SavedAnswered };
  if (completed) return <CompletedQuestionCard key={item.id} {...completed} />;
  if (answered) return <StillAnsweredCard key={item.id} answered={answered} />;

  if (hidesTurnDuration) {
    return null;
  }

  if (rowKind === 'user') {
    const targetId = messageCopyTargetId(item.id);
    // Parser-primary, uniform detection: a USER row whose text is an Option-B
    // answer message (`Answering your question(s):` …) renders as a clean
    // structured block instead of the raw AI-targeted grammar. Works for
    // optimistic, ingested, and history rows alike; malformed / non-answer
    // text returns null and falls back to the plain bubble below.
    const answer = parsePentacleQuestionAnswerText(item.text);
    // B3 (chat_send_turn_lifecycle_batch2): drive the user-send affordance off
    // the chat-core optimistic lifecycle (`sendState`) rather than only the
    // event's pending flag. A CANCELLED send (user interrupted it before it
    // landed) shows an explicit "Canceled" caption so it never reads as "sent".
    const canceled = sendAffordance === 'cancelled';
    // B1 (send-while-working queue): a row queued behind a working turn shows a
    // native-CC-style `❯ Queued` affordance before by-id dispatch; after dispatch
    // it reads as "Sending" until acked, then flips to "Sent" on delivery. The
    // captions show ONLY on queued-origin rows, never on ordinary idle sends.
    // Cancelled wins (an interrupted queued row reads "Canceled").
    const isQueuedAffordance = sendAffordance === 'queued';
    const isSentAffordance = sendAffordance === 'sent';
    const isSendingAffordance = sendAffordance === 'sending';
    const isFailedAffordance = sendAffordance === 'failed';
    // Receipt gap 6: an approval prompt may have discarded the committed body.
    // Show it as not delivered with X only; Retry could send the body twice.
    const isApprovalWaitingAffordance = sendAffordance === 'approval_waiting';
    // A1 (photo/camera send): a photo-only message has no text — render just the
    // image bubble(s), no empty text Bevel. Otherwise the text/answer bubble
    // sits below the thumbs (iMessage-style: photos above the caption).
    const hasTextBody = Boolean(answer) || item.text.trim().length > 0;
    // An in-flight image send offers a small close control on its status line.
    const photoDiscardAllowed = !deskQueued && !readOnly && !voiceTake && Boolean(item.optimisticId) && !isSentAffordance && !isFailedAffordance && !isApprovalWaitingAffordance && !canceled;
    const photoDiscard = photoDiscardAllowed ? <PhotoDiscardControl optimisticId={item.optimisticId as string} /> : null;
    return (
      <Animated.View style={[styles.userRow, animatedStyle]}>
        {attachments?.length ? (
          <View style={styles.userAttachments} testID={`message-attachments-${item.id}`}>
            {attachments.map((att, i) => (
              <AttachmentBubble
                key={i}
                kind={att.kind}
                attachment={att.attachment}
                // Save only once the daemon's copy is there: only it carries the upload id.
                pending={Boolean(item.sendState) || (att.kind === 'file' && !att.attachment?.upload_id)}
                uri={att.uri}
                width={att.width}
                height={att.height}
                borderColor={P.userBorder}
                testID={`message-image-${i}`}
                still={still}
                onPress={() => onPressAttachment?.(att.uri, att.attachmentIndex ?? i)}
                onError={onAttachmentError}
              />
            ))}
          </View>
        ) : null}
        {!voiceTake && item.voice ? <View style={styles.voiceCaptionRow} testID="voice-message-caption" accessibilityLabel="Transcribed from voice"><View style={styles.voiceDurationTag}><MicGlyph color={Tokens.palette.green} size={10} /><Text style={[styles.voiceCaptionText, styles.voiceDurationText]}>{formatDuration(item.voice.duration_s)}</Text></View></View> : null}
        {hasTextBody ? (() => {
          const copyWords = () => onCopy?.({ targetId, copyKind: 'message', text: item.text });
          const bubble = (content: React.ReactNode, short = false) => {
            const Body = short ? Pressable : MessageBodyContainer;
            return <Body
              testID={`message-bubble-${item.id}`}
              // The summary is not selectable, so a long press gives the exact words on every phone.
              onLongPress={!short && Platform.OS === 'ios' ? undefined : copyWords}
              delayLongPress={350}
            >
              <OwnBubble summary={!!summary} failed={isFailedAffordance || isApprovalWaitingAffordance || canceled}>{content}</OwnBubble>
            </Body>;
          };
          const words = (
            <MessageTextRow.Provider value={item.id}>
              <MessageSelectionOrder.Provider value={selectionOrder}>
                <OwnWords text={item.text} timestamp={item.timestamp} />
              </MessageSelectionOrder.Provider>
            </MessageTextRow.Provider>
          );
          return summary ? <SummarizedMessage rowId={item.id} wordsBubble={bubble(words)}
            summaryBubble={bubble(<OwnWords text={item.text} timestamp={item.timestamp} points={summary.text} />, true)} />
            : bubble(words);
        })() : null}
        {voiceTake ? <VoiceMessageStatus take={voiceTake} showWave={!hasTextBody} accent={chrome.accent}
          answerCount={voiceTake.manifest.frozenAnswers?.length ?? voiceAnswersItemCount(voiceTake.recordingId)} /> : null}
        {item.voiceAnswersStatus ? <VoiceAnswersStatusNote status={item.voiceAnswersStatus} /> : null}
        {canceled ? (
          <View style={styles.userSendStatusRow} testID="user-send-canceled">
            <FontAwesome name="ban" size={10} color={P.warning} />
            <Text {...NON_SELECTABLE_TEXT} style={styles.userSendStatusText}>Canceled</Text>
          </View>
        ) : null}
        {isQueuedAffordance ? (
          <View style={styles.userSendStatusRow} testID="queued-message-row">
            <Text {...NON_SELECTABLE_TEXT} style={styles.queuedChevron}>❯</Text>
            <Text {...NON_SELECTABLE_TEXT} style={styles.queuedSentText}>Queued</Text>
            {!deskQueued && !waitingForConnection && item.optimisticId && onSendNow ? (
              <Pressable testID="queued-send-now" accessibilityRole="button" accessibilityLabel="Send now"
                accessibilityState={{ disabled: !canSendNow }} disabled={!canSendNow} hitSlop={8}
                onPress={() => onSendNow(item.optimisticId as string)}>
                <Text {...NON_SELECTABLE_TEXT} style={[styles.userSendStatusText, { color: canSendNow ? chrome.accent : P.muted }]}>Send now</Text>
              </Pressable>
            ) : null}
            {photoDiscard}
          </View>
        ) : null}
        {isSendingAffordance ? (
          <View style={styles.userSendStatusRow} testID="user-send-sending">
            <SendingIndicator />
            <Text {...NON_SELECTABLE_TEXT} style={styles.queuedSentText}>Sending</Text>
            {photoDiscard}
          </View>
        ) : null}
        {isFailedAffordance ? (
          <SendFailedRow
            testID="user-send-failed"
            retryTestID="user-send-retry"
            discardTestID="user-send-discard"
            label={droppedVideo ? 'Retry' : failedLabel}
            retryDisabled={droppedVideo}
            accent={chrome.accent}
            onRetry={item.optimisticId && onRetry ? () => onRetry(item.optimisticId as string) : undefined}
            onDiscard={item.optimisticId && onDiscard ? () => onDiscard(item.optimisticId as string) : undefined}
          />
        ) : null}
        {isApprovalWaitingAffordance ? (
          <SendFailedRow
            testID="user-send-approval-waiting"
            retryTestID="user-send-retry"
            discardTestID="user-send-discard"
            label="Not delivered: approval prompt waiting"
            onDiscard={item.optimisticId && onDiscard ? () => onDiscard(item.optimisticId as string) : undefined}
          />
        ) : null}
        {sendAffordance === 'none' && photoDiscardAllowed ? <PhotoDiscardControl optimisticId={item.optimisticId as string} ownLine={styles.userSendStatusRow} /> : null}
        {inputResult === 'failed' ? <SendFailedRow testID="user-input-failed" label="Could not get a reply" /> : null}
        {isSentAffordance && inputResult !== 'failed' ? <SentCaption /> : null}
      </Animated.View>
    );
  }

  if (rowKind === 'lane-update' && item.laneUpdate) {
    return (
      <Animated.View testID={`lane-update-row-${item.id}`} style={[styles.agentRow, animatedStyle]}>
        <LaneUpdateCard update={item.laneUpdate} />
      </Animated.View>
    );
  }

  if (rowKind === 'agent') {
    return (
      <Animated.View testID={`agent-message-row-${item.id}`} style={[styles.agentRow, animatedStyle]}>
        <AgentMessageCard item={item} chrome={chrome} onCopy={onCopy} directChild={directChild} onOpenDirectChildThread={onOpenDirectChildThread} />
      </Animated.View>
    );
  }

  if (rowKind === 'divider') {
    const hasLabel = Boolean(item.text.trim());
    return (
      <Animated.View testID="terminal-divider-row" style={[styles.terminalDividerRow, animatedStyle]}>
        <View style={styles.terminalDividerLine} />
        {hasLabel ? <Text {...NON_SELECTABLE_TEXT} style={styles.terminalDividerText}>{item.text}</Text> : null}
        <View style={styles.terminalDividerLine} />
      </Animated.View>
    );
  }

  if (rowKind === 'turn-summary') {
    return (
      <Animated.View testID="turn-summary-divider-row" style={[styles.terminalDividerRow, animatedStyle]}>
        <View style={styles.terminalDividerLine} />
        <Text {...NON_SELECTABLE_TEXT} style={styles.terminalDividerText}>{item.text}</Text>
        <View style={styles.terminalDividerLine} />
      </Animated.View>
    );
  }

  if (rowKind === 'compacted') {
    return (
      <Animated.View style={[styles.compactedRow, animatedStyle]}>
        <View style={styles.compactedCard}>
          <FontAwesome name="compress" size={11} color={P.warning} />
          <Text {...NON_SELECTABLE_TEXT} style={styles.compactedText}>{item.text}</Text>
        </View>
      </Animated.View>
    );
  }

  if (rowKind === 'tool-preview') {
    return (
      <Animated.View style={animatedStyle}>
        <ToolResultCard item={item} text={item.text} chrome={chrome} />
      </Animated.View>
    );
  }

  if (rowKind === 'tool-result') {
    const toolResultText = stripClaudeExpandHint(item.text);
    if (!toolResultText || !toolResultText.trim()) return null;
    if (item.displayRule === 'activity:code-block') return null;
    return (
      <Animated.View style={animatedStyle}>
        <ToolResultCard item={item} text={toolResultText} chrome={chrome} />
      </Animated.View>
    );
  }

  if (rowKind === 'code-row') {
    return (
      <Animated.View style={[styles.assistantRow, animatedStyle]}>
        <View style={styles.assistantCard}>
          <View style={styles.codeBlock}>
            <PreformattedScrollBlock text={item.text} textStyle={styles.codeText} nativeSelection={false} />
          </View>
        </View>
      </Animated.View>
    );
  }

  if (rowKind === 'tool-batch' || rowKind === 'tool-card' || rowKind === 'activity') {
    if (rowKind === 'tool-batch') {
      return (
        <Animated.View style={[styles.toolBatchRow, animatedStyle]}>
          <Text {...NON_SELECTABLE_TEXT} style={[styles.toolBatchText, { color: chrome.accent }]}>
            {item.text}
          </Text>
        </Animated.View>
      );
    }
    if (rowKind === 'tool-card') {
      const invocation = parseToolInvocation(item.text);
      return (
        <Animated.View style={[styles.toolUseRow, animatedStyle]}>
          <ToolInvocationCard invocation={invocation} chrome={chrome} renderTelemetry={rowTelemetry} still={still} />
        </Animated.View>
      );
    }
    const activity = splitActivityText(item.text);
    const isThinking = item.displayRule === 'activity:thinking';
    return (
      <Animated.View style={[styles.activityRow, animatedStyle]}>
        <View style={[styles.activityPill, { backgroundColor: chrome.surface, borderColor: chrome.border }]}>
          {isThinking ? (
            isLatestThinking ? (
              <AnimatedSpinnerGlyph style={[styles.activityThinkingGlyph, { color: chrome.accent }]} />
            ) : (
              <Text {...NON_SELECTABLE_TEXT} style={[styles.activityThinkingGlyph, { color: chrome.accent }]}>✻</Text>
            )
          ) : null}
          <View style={styles.activityBody}>
            <Text {...NON_SELECTABLE_TEXT} style={[styles.activityTitle, { color: chrome.accent }]}>
              {activity.title}
            </Text>
            {activity.detail ? (
              <Text {...SELECTABLE_TEXT} style={styles.activityText}>
                {activity.detail}
              </Text>
            ) : null}
          </View>
        </View>
      </Animated.View>
    );
  }

  const messageTargetId = messageCopyTargetId(item.id);
  const link = Platform.OS === 'ios' ? item.dashboardLink : undefined;
  const designLink = link && (onOpenDesign || still) && isDesignLink(link) ? link : undefined;
  // Any other link opens only a board the catalog holds; a hosted view takes no target. Otherwise it is an ordinary message.
  const catalogLink = link && !isDesignLink(link) && linkedBoard?.id === link.dashboard
    && !(linkedBoard.kind === 'hosted-view' && link.target) ? link : undefined;
  // The sender pairs a targeted Design link, or any catalog link, with at most one recorded picture.
  const previewIndex = designLink?.target || catalogLink
    ? (attachments?.findIndex(attachment => !attachment.kind && Boolean(attachment.uri)) ?? -1)
    : -1;
  const hasOrdinaryAttachments = (attachments?.length ?? 0) > (previewIndex < 0 ? 0 : 1);
  const response = item.assistantPublication?.responseState;
  return (
    <Animated.View style={[styles.assistantRow, animatedStyle]}
      accessibilityHint={response === 'acknowledged' ? 'Acknowledgment' : response === 'final' ? 'Final reply' : undefined}>
      {designLink ? <DashboardLinkPreview
        link={designLink}
        caption={item.text}
        imageUri={attachments?.[previewIndex]?.uri}
        onOpen={() => onOpenDesign?.(designLink.target && designLink.revision_id
          ? { ...designLink.target, revision_id: designLink.revision_id }
          : designLink.target)}
        onImageError={onAttachmentError}
      /> : catalogLink && linkedBoard && onOpenDashboard ? <DashboardLinkPreview
        link={catalogLink}
        name={linkedBoard.name}
        caption={item.text}
        imageUri={attachments?.[previewIndex]?.uri}
        onOpen={() => onOpenDashboard(catalogLink.dashboard, catalogLink.target?.path ?? [])}
        onImageError={onAttachmentError}
      /> : null}
      {hasOrdinaryAttachments ? (
        <View style={styles.assistantAttachments} testID={`assistant-message-attachments-${item.id}`}>
          {attachments?.map((att, i) => i === previewIndex ? null : (
            <AttachmentBubble
              key={i}
              kind={att.kind}
              attachment={att.attachment}
              uri={att.uri}
              width={att.width}
              height={att.height}
              borderColor={chrome.border}
              testID={`assistant-message-image-${i}`}
              still={still}
              onPress={() => onPressAttachment?.(att.uri, att.attachmentIndex ?? i)}
              onError={onAttachmentError}
            />
          ))}
        </View>
      ) : null}
      <MessageBodyContainer
        testID={`message-card-${item.id}`}
        accessible={false}
        style={styles.assistantCard}
        onLongPress={Platform.OS === 'ios' ? undefined : () => onCopy?.({ targetId: messageTargetId, copyKind: 'message', text: item.text })}
        delayLongPress={350}
      >
        <MessageSelectionOrder.Provider value={selectionOrder}>
          <AssistantWords id={item.id} text={item.text} timestamp={item.timestamp} chrome={chrome} onCopy={onCopy} />
        </MessageSelectionOrder.Provider>
      </MessageBodyContainer>
    </Animated.View>
  );
});

/**
 * A row of a saved chat, drawn by the row of the live chat. It is only a picture: it takes no tap, asks the stream
 * nothing, reports nothing, and shows a photo from the copy that the phone kept when it was fetched.
 */
export function StillRow({ item, chrome }: { item: SavedItem; chrome: HostChrome }) {
  const attachments = useMemo(() => renderAttachmentsFromCache(item.attachments), [item.attachments]);
  return <TranscriptRow still item={item as PentacleTranscriptItem} chrome={chrome} attachments={attachments} />;
}

export function SentCaption() {
  return <View style={styles.userSendStatusRow} testID="user-send-sent">
    <FontAwesome name="check" size={10} color={P.muted} />
    <Text {...NON_SELECTABLE_TEXT} style={styles.queuedSentText}>Sent</Text>
  </View>;
}

/** The box of the person's own message, in the live chat and in the saved one. */
export function OwnBubble({ children, failed = false, summary = false }: { children: React.ReactNode; failed?: boolean; summary?: boolean }) {
  return <Bevel cut={10} fill={P.userBubble} stroke={failed ? P.warning : P.userBorder}
    style={[summary ? styles.summaryBubble : styles.userBubble, failed && styles.userBubbleFailed]} contentStyle={styles.userBubbleContent}>
    {children}
  </Bevel>;
}

/** The person's own saved message. `summaryId` names the row when it shows the short points of a long message. */
export function SavedOwnRow({ children, summaryId }: { children: React.ReactNode; summaryId?: string }) {
  return <View style={styles.userRow} testID="own-bubble">{summaryId
    ? <SummarizedMessage rowId={summaryId} summaryBubble={<OwnBubble summary>{children}</OwnBubble>} wordsBubble={null} />
    : <OwnBubble>{children}</OwnBubble>}</View>;
}

/** The clock over a row whose minute differs from the row before, in the live chat and in the saved one. */
export function RowTimestamp({ label }: { label: string }) {
  return label ? <Text {...NON_SELECTABLE_TEXT} style={styles.machineTimestamp}>{label}</Text> : null;
}

/** The words of the person's own message, or its short points, in the live chat and in the saved one. */
export function OwnWords({ text: words, timestamp, points }: { text: string; timestamp?: string; points?: string }) {
  if (points) return <SummaryPoints text={points} timestamp={timestamp} style={styles.userText} />;
  const answer = parsePentacleQuestionAnswerText(words);
  if (answer) return <AnswerBubble answer={answer} />;
  return <>{userTextBlocks({ text: words, timestamp }).map(({ blockId, text, code }) => code
    ? <View key={blockId} style={styles.codeBlock}>
        <PreformattedScrollBlock text={text} textStyle={styles.codeText} nativeSelection blockId={blockId} literal inSentBubble />
      </View>
    : <MessageSelectableText key={blockId} shrinkToFit style={styles.userText} blockId={blockId} nodes={messageLinkNodes(text)}>{text}</MessageSelectableText>)}</>;
}

/** Whether something in a message moves sideways: code, or a table. */
export const movesSideways = (text: string, mine: boolean) => mine ? userTextBlocks({ text }).some(({ code }) => code)
  : assistantRenderUnits(text).some(({ type }) => type === 'text-block' || type === 'md-block');

/** The words of an agent's message, in the live chat and in the saved one. */
export function AssistantWords({ id, text, timestamp, chrome, onCopy }: { id: string; text: string; timestamp?: string; chrome: HostChrome; onCopy?: CopyHandler }) {
  return <MessageTextRow.Provider value={id}>
    {/* iOS draws consecutive prose of the row in one native view, so a selection can cross blocks. */}
    {Platform.OS === 'ios' ? assistantRenderUnits(text, timestamp).map((unit) => {
      if (unit.type === 'prose') return <ProseGroupText key={unit.blockId} blocks={unit.blocks} blockId={unit.blockId} />;
      if (unit.type === 'text-block') return renderTextBlockBreaker(unit.block, unit.index, unit.prefix, unit.key);
      if (unit.type === 'md-block') return renderMdBlock(unit.block, unit.key);
      return <StillPart key={`card-${unit.chunk}`}>{renderAssistantCard(unit.block, unit.chunk, id, chrome, onCopy)}</StillPart>;
    }) : parseAssistantBlocks(text).map((block, index) => block.type === 'edit' || block.type === 'command'
      ? renderAssistantCard(block, index, id, chrome, onCopy)
      : <FormattedAssistantText key={`${id}-text-${index}`} text={block.text} rowId={id} blockId={`text-${index}`} onCopy={onCopy} />)}
  </MessageTextRow.Provider>;
}

function renderAssistantCard(
  block: Extract<AssistantBlock, { type: 'edit' | 'command' }>,
  index: number,
  rowId: string,
  chrome: HostChrome,
  onCopy?: CopyHandler,
) {
  if (block.type === 'edit') {
    return (
      <FileActionCard
        key={`${rowId}-edit-${index}`}
        title={block.title}
        meta={block.meta}
        body={block.body}
        chrome={chrome}
        rowId={rowId}
        blockId={`edit-${index}`}
        onCopy={onCopy}
      />
    );
  }
  return (
    <View key={`${rowId}-cmd-${index}`} style={[styles.commandCard, { backgroundColor: chrome.surface, borderColor: chrome.border }]}>
      <MessageSelectableText style={[styles.commandTitle, { color: chrome.accent }]}>{block.command}</MessageSelectableText>
      {block.output ? <MessageSelectableText style={styles.commandOutput}>{block.output}</MessageSelectableText> : null}
    </View>
  );
}

function sameAttachments(before?: ChatAttachment[], after?: ChatAttachment[]): boolean {
  return !!after?.length && before?.length === after.length &&
    after.every(({ key, mime }, index) => !!key && key === before[index]?.key && mime === before[index]?.mime);
}

function TranscriptRowWithFetchedAttachments({
  item,
  ...props
}: Omit<React.ComponentProps<typeof TranscriptRow>, 'attachments'>) {
  const localAttachments = useMemo(
    () => renderAttachmentsWithLocalUris(item.attachments),
    [item.attachments],
  );
  const [fetchedAttachments, setFetchedAttachments] = useState<RenderAttachment[] | undefined>(localAttachments);
  const [retryFromBlob, setRetryFromBlob] = useState(false);
  const shownFor = useRef(item.attachments);

  useEffect(() => { setRetryFromBlob(false); }, [item.attachments]);

  useEffect(() => {
    let cancelled = false;
    // Every reread of a chat brings its rows anew. What is drawn for the same attachments stays
    // until their sources are looked up again.
    const same = sameAttachments(shownFor.current, item.attachments);
    shownFor.current = item.attachments;
    const fallBack = () => setFetchedAttachments(current => (same && current) || localAttachments);
    if (!item.attachments?.length) {
      setFetchedAttachments(localAttachments);
      return () => {
        cancelled = true;
      };
    }
    fallBack();
    fetchRenderAttachments(item.attachments, { ignoreLocalUri: retryFromBlob })
      .then((next) => {
        if (!cancelled) setFetchedAttachments(next);
      })
      .catch(() => {
        if (!cancelled) fallBack();
      });
    return () => {
      cancelled = true;
    };
  }, [item.attachments, localAttachments, retryFromBlob]);

  return <TranscriptRow item={item} {...props} attachments={fetchedAttachments}
    onAttachmentError={() => setRetryFromBlob(true)} />;
}

function ToolInvocationCard({
  invocation,
  chrome,
  renderTelemetry,
  still = false,
}: {
  invocation: ToolInvocation;
  chrome: HostChrome;
  renderTelemetry?: HarnessRowTelemetryInput;
  still?: boolean;
}) {
  const isBash = invocation.title === 'Bash';
  const bodyPreview = truncateTranscriptLines(invocation.body, isBash ? 2 : 6);
  const hasBody = Boolean(bodyPreview.text);

  useHarnessRowRenderTelemetry({
    streamId: renderTelemetry?.streamId || '',
    rowId: renderTelemetry ? `${renderTelemetry.rowId}:tool_invocation_card` : '',
    displayRule: 'component:tool-invocation-card',
    text: `${invocation.title}\n${invocation.body}`,
    eventKey: renderTelemetry?.eventKey,
    optimisticId: renderTelemetry?.optimisticId,
    componentName: 'ToolInvocationCard',
    componentKey: renderTelemetry ? `${renderTelemetry.streamId}:ToolInvocationCard:${renderTelemetry.rowId}` : undefined,
    viewportVisible: renderTelemetry?.viewportVisible,
  }, still);

  return (
    <View style={[styles.toolInvocationCard, { backgroundColor: chrome.surface, borderColor: chrome.border }]}>
      <Text {...NON_SELECTABLE_TEXT} style={[styles.toolInvocationTitle, { color: chrome.accent }]}>
        {invocation.title}
      </Text>
      {hasBody ? (
        <>
          <Text
            {...SELECTABLE_TEXT}
            style={styles.toolInvocationBody}
            numberOfLines={isBash ? 2 : undefined}
            ellipsizeMode={isBash ? 'tail' : undefined}
          >
            {bodyPreview.text}
          </Text>
          {bodyPreview.hiddenLines > 0 ? <Text {...SELECTABLE_TEXT} style={styles.toolResultTail}>{bodyPreview.tail}</Text> : null}
        </>
      ) : null}
    </View>
  );
}

function CopyConfirmationToast({
  streamId,
  targetId,
}: {
  streamId: string;
  targetId: string | null;
}) {
  useHarnessRowRenderTelemetry({
    streamId,
    rowId: targetId ? `copy_confirmation:${targetId}` : '',
    displayRule: 'component:copy-confirmation',
    text: targetId ? 'Copied' : '',
    eventKey: targetId ? `${streamId}:copy_confirmation:${targetId}` : undefined,
    componentName: 'CopyConfirmation',
    componentKey: targetId ? `${streamId}:CopyConfirmation:${targetId}` : undefined,
    viewportVisible: Boolean(targetId),
    emitUnmount: true,
  });
  if (!targetId) return null;
  return (
    <View
      testID="chat-copy-confirmation"
      accessibilityLabel="Copied"
      style={styles.copyToast}
      pointerEvents="none"
    >
      <FontAwesome name="check" size={10} color={P.bg} />
      <Text {...NON_SELECTABLE_TEXT} style={styles.copyToastText}>Copied</Text>
    </View>
  );
}

export function FileActionCard({
  title,
  meta,
  body,
  chrome,
}: {
  title: string;
  meta: string;
  body: string;
  chrome: HostChrome;
  rowId?: string;
  blockId?: string;
  onCopy?: CopyHandler;
}) {
  const [expanded, setExpanded] = useState(false);
  const bodyPreview = truncateTranscriptLines(body, expanded ? Number.POSITIVE_INFINITY : 6);
  const hasBody = Boolean(body.trim());
  const hasHiddenLines = bodyPreview.hiddenLines > 0;

  return (
    <View style={[styles.fileCard, { backgroundColor: chrome.surface, borderColor: chrome.border }]}>
      <Pressable
        style={styles.fileHeader}
        onPress={() => {
          if (hasBody) setExpanded((current) => !current);
        }}
        accessibilityRole="button"
        accessibilityLabel={`${expanded ? 'Collapse' : 'Expand'} ${title}`}
        accessibilityState={{ expanded }}
        testID="file-action-header"
      >
        <View style={styles.fileHeaderText}>
          <Text {...NON_SELECTABLE_TEXT} style={[styles.fileTitle, { color: chrome.accent }]}>{title}</Text>
          {meta ? <Text {...NON_SELECTABLE_TEXT} style={[styles.fileMeta, { color: chrome.accent }]}>{meta}</Text> : null}
        </View>
        {hasBody ? (
          <FontAwesome name={expanded ? 'chevron-up' : 'chevron-down'} size={11} color={chrome.accent} />
        ) : null}
      </Pressable>
      {hasBody ? (
        <View style={styles.codeBlock}>
          <Text {...SELECTABLE_TEXT} style={styles.codeText}>{bodyPreview.text}</Text>
          {hasHiddenLines ? <Text {...SELECTABLE_TEXT} style={styles.toolResultTail}>{bodyPreview.tail}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

type QuestionKeyFields = {
  active_index?: number;
  id?: string;
  max?: number;
  max_select?: number;
  max_selected?: number;
  maxSelections?: number;
  min?: number;
  min_select?: number;
  min_selected?: number;
  minSelections?: number;
  multiSelect?: boolean;
  question_id?: string;
  question_key?: string;
  questionId?: string;
  questionKey?: string;
  scan_incomplete?: boolean;
};

function buildQuestionKey(question: PentacleQuestion) {
  const parent = question as PentacleQuestion & QuestionKeyFields;
  return JSON.stringify({
    multi: !!question.multi,
    multiSelect: !!parent.multiSelect,
    active_index: parent.active_index,
    scan_incomplete: !!parent.scan_incomplete,
    questions: mobileQuestionItems(question).map((item) => {
      const fields = item as MobileQuestionItem & QuestionKeyFields;
      return {
        id: String(fields.question_id || fields.questionId || fields.id || item.index),
        index: item.index,
        header: item.header || '',
        prompt: item.prompt || '',
        free_text: !!item.free_text,
        multiSelect: !!item.multiSelect,
        min: fields.min_select ?? fields.min_selected ?? fields.minSelections ?? fields.min,
        max: fields.max_select ?? fields.max_selected ?? fields.maxSelections ?? fields.max,
        options: (item.options || [])
          .filter((option) => !option.meta)
          .map((option) => [option.index, option.label]),
      };
    }),
  });
}

function serverQuestionKey(question: PentacleQuestion) {
  const fields = question as PentacleQuestion & QuestionKeyFields;
  const key = fields.question_key ?? fields.questionKey;
  return typeof key === 'string' && key ? key : '';
}

export function WorkingIndicatorRow({
  chrome, onHeight,
  onCancel,
  pendingCount, startedAt,
  streamId = '',
  workingIdentity = '',
  elapsedSeconds = null,
  retryNotice = null,
}: {
  chrome: HostChrome;
  onCancel?: () => void;
  onHeight?: (height: number) => void;
  pendingCount?: number;
  startedAt?: number;
  streamId?: string;
  workingIdentity?: string;
  elapsedSeconds?: number | null;
  retryNotice?: string | null;
}) {
  // Remote pending records have no clock. Count from the first observation of this turn.
  const [start] = useState(() => startedAt ?? Date.now());
  const [initial] = useState(() => Math.max(0, Math.floor((Date.now() - start) / 1000)));
  const seconds = useFluidWorkingSeconds(pendingCount ? initial : null, start);
  elapsedSeconds ??= seconds;
  const displayElapsedSeconds = typeof elapsedSeconds === 'number' && Number.isFinite(elapsedSeconds)
    ? Math.max(0, elapsedSeconds)
    : 0;
  const hasPositiveElapsed = displayElapsedSeconds > 0;
  const [showRow, setShowRow] = useState(() => hasPositiveElapsed);
  const prefersReducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    if (hasPositiveElapsed) {
      setShowRow(true);
      return;
    }
    setShowRow(false);
    const timer = setTimeout(() => setShowRow(true), SESSION_SENDING_VISIBLE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [streamId, workingIdentity, hasPositiveElapsed]);

  const label = `Working · ${formatElapsedSeconds(displayElapsedSeconds)}`;
  const componentKey = `${streamId}:WorkingDock:${workingIdentity}`;
  useHarnessRowRenderTelemetry({
    streamId,
    rowId: `working_dock:${streamId}`,
    displayRule: 'component:working-dock',
    text: label,
    eventKey: componentKey,
    componentName: 'WorkingDock',
    componentKey,
    viewportVisible: true,
    emitUnmount: true,
  });

  useEffect(() => {
    if (process.env.EXPO_PUBLIC_HARNESS !== '1') return;
    logHarnessDockLabelRender(streamId, label, displayElapsedSeconds, componentKey);
  }, [componentKey, displayElapsedSeconds, label, streamId]);

  if (!showRow && !pendingCount) return null;

  const spinnerDurationMs = prefersReducedMotion ? 3200 : 800;

  return (
    <View
      testID="working-dock"
      onLayout={event => onHeight?.(event.nativeEvent.layout.height)}
      style={styles.workingIndicatorRow}
      collapsable={false}
    >
      <View testID="working-indicator-spinner" style={styles.workingIndicatorSpinner}>
        <Spinner
          size={13}
          color={chrome.accent}
          strokeWidth={3}
          durationMs={spinnerDurationMs}
          trackOpacity={0.15}
          segmentFraction={0.25}
        />
      </View>
      <Text
        {...NON_SELECTABLE_TEXT}
        testID="working-indicator-timer"
        accessibilityLabel={pendingCount ? `Working on ${pendingCount} ${pendingCount === 1 ? 'message' : 'messages'}` : undefined}
        style={[styles.workingIndicatorTimer, { color: chrome.accent }]}
      >
        {pendingCount && elapsedSeconds === null ? 'Working' : formatElapsedSeconds(displayElapsedSeconds)}
      </Text>
      {retryNotice ? (
        <Text
          {...NON_SELECTABLE_TEXT}
          testID="interrupt-retry-affordance"
          style={styles.workingIndicatorRetryText}
          numberOfLines={2}
        >
          {retryNotice}
        </Text>
      ) : null}
      {onCancel ? <Pressable
        testID="esc-interrupt-button"
        accessibilityLabel="Cancel"
        accessibilityRole="button"
        onPress={onCancel}
        hitSlop={9}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
          styles.workingIndicatorCancel,
          {
            borderColor: `${chrome.accent}54`,
            backgroundColor: pressed || hovered ? `${chrome.accent}1f` : 'transparent',
          },
        ]}
      >
        <View
          testID="working-indicator-cancel-glyph"
          style={[styles.workingIndicatorCancelGlyph, { backgroundColor: chrome.accent }]}
        />
      </Pressable> : null}
    </View>
  );
}

// Only a stop that reached no pane did not take. `interrupt_unconfirmed` is the
// daemon's answer for an Escape it did deliver but cannot see land.
function shouldRetryInterrupt(result: InterruptSendResult | boolean | null | undefined): boolean {
  return Boolean(result && typeof result === 'object' && (result.confirm === 'pane_unavailable' || result.confirm === 'not_working'));
}

function wasEscapeDeliveredUnconfirmed(result: InterruptSendResult | boolean | null | undefined): boolean {
  return Boolean(
    result &&
    typeof result === 'object' &&
    result.confirm === 'interrupt_unconfirmed' &&
    result.interrupted
  );
}


export function AnimatedSpinnerGlyph({ style }: { style: any }) {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setIndex((current) => (current + 1) % SPINNER_GLYPHS.length);
    }, SPINNER_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  return <Text {...NON_SELECTABLE_TEXT} style={style}>{SPINNER_GLYPHS[index]}</Text>;
}


/** Session and thread data have different owners. Their chat UI has one implementation. */
export function useChatScroll() {
  const [isAtBottom, setIsAtBottom] = useState(true);
  const transcriptRef = useRef<FlatList<PentacleTranscriptItem> | null>(null);
  // Synchronous mirror of isAtBottom. onScroll updates React state asynchronously,
  // so a message arriving immediately after the user scrolls up could read a
  // stale isAtBottom=true and yank the view back to the bottom. The autoscroll
  // effect reads this ref (kept in sync via setAtBottom) for its keep-position
  // decision, while the state still drives rendering (the scroll-to-bottom pill).
  const isAtBottomRef = useRef(true);
  // True from a drag's first touch to the end of its momentum. Every automatic scroll to the
  // bottom checks it when it fires, because isAtBottomRef still reads true until the first onScroll.
  // isDragging is its rendered copy and trails it by a commit.
  const gestureRef = useRef(false);
  // True from a tap on the arrow, or a send, until the list is at the newest message or the reader touches it. On
  // the way the list reports the positions above, and no gesture belongs to its arrival.
  const jumpRef = useRef(false);
  const [isDragging, setIsDragging] = useState(false);
  // The view's hold on the rows it shows, for as long as it does not rest at the newest one.
  const [reader] = useState(createChatReaderHold);
  const setAtBottom = useCallback((value: boolean) => {
    isAtBottomRef.current = value;
    setIsAtBottom(value);
    reader.set('above', !value);
  }, [reader]);
  // An explicit action only belongs to the interaction which started it.
  // A finger on the transcript wins even if an earlier save completes later.
  const interaction = useRef(0);
  const phase = useRef<'drag' | 'momentum' | null>(null);
  // Only a drag arms paging. Its momentum shares the same request.
  const earlierFrom = useRef<{ y: number; gap: number | null } | null>(null);
  const fingers = useRef(0);
  const handoff = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const jumpDeadline = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const resetGesture = useCallback(() => {
    interaction.current++;
    clearTimeout(handoff.current);
    handoff.current = undefined;
    clearTimeout(jumpDeadline.current);
    phase.current = null;
    earlierFrom.current = null;
    fingers.current = 0;
    gestureRef.current = false;
    jumpRef.current = false;
    setIsDragging(false);
  }, []);
  const interrupt = useCallback(() => {
    interaction.current++;
    earlierFrom.current = null;
    if (jumpRef.current) setAtBottom(false);
    jumpRef.current = false;
    clearTimeout(jumpDeadline.current);
    clearTimeout(handoff.current);
    handoff.current = undefined;
    gestureRef.current = true;
  }, [setAtBottom]);
  // What lay above the reader's screen when a tap opened the questions. Newer rows do not change it.
  const beforeCard = useRef<{ above: number; closed?: boolean } | null>(null);
  // Ends a jump to a far row that still tries to arrive.
  const cancelRow = useRef<(() => void) | undefined>(undefined);
  const jumpToLatest = useCallback((requested = interaction.current) => {
    if (requested !== interaction.current) return;
    resetGesture();
    cancelRow.current?.();
    beforeCard.current = null;
    jumpRef.current = !isAtBottomRef.current;
    reader.jumpStarted();
    setAtBottom(true);
    jumpDeadline.current = setTimeout(() => {
      if (jumpRef.current) setAtBottom(false);
      jumpRef.current = false;
    }, JUMP_HOLD_MS);
    transcriptRef.current?.scrollToOffset({ offset: 0, animated: true });
  }, [resetGesture, setAtBottom, reader]);
  const afterAdmission = useCallback(() => {
    const requested = interaction.current;
    return () => jumpToLatest(requested);
  }, [jumpToLatest]);
  // The header of an inverted list is its newest edge. A short card
  // rests there. A taller one starts at the top of the usable viewport.
  const card = useRef({ height: 0, viewport: 0, requested: -1, until: 0, target: -1 });
  const placeCard = useCallback(() => {
    const state = card.current;
    if (state.requested !== interaction.current || Date.now() > state.until) return;
    const offset = state.viewport > 0
      ? Math.max(0, state.height + styles.transcriptContent.paddingTop - state.viewport) : 0;
    if (state.target === offset) return;
    state.target = offset;
    if (offset > NEAR_BOTTOM_OFFSET) setAtBottom(false);
    transcriptRef.current?.scrollToOffset({ offset, animated: false });
  }, [setAtBottom]);
  const revealCard = useCallback((inThread: boolean) => {
    resetGesture();
    const state = card.current;
    state.requested = interaction.current;
    state.until = Date.now() + 600;
    state.target = -1;
    // A thread source has its own Back target. Only Home can resume follow.
    setAtBottom(!inThread);
    requestAnimationFrame(placeCard);
  }, [resetGesture, setAtBottom, placeCard]);
  const cardLayout = useCallback((dimension: 'height' | 'viewport', value: number) => {
    card.current[dimension] = value;
    if (value > 0) placeCard();
  }, [placeCard]);
  const cancelCard = useCallback(() => { card.current.requested = -1; }, []);
  // A list in the background never sends the end of a gesture it was in. Inactive is not enough: a system
  // overlay makes the app inactive while the drag goes on, and one that takes the pan ends it natively.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'background') return;
      resetGesture();
      reader.endGesture();
    });
    return () => subscription.remove();
  }, [resetGesture, reader]);
  return { reader, phase, earlierFrom, fingers, handoff, interrupt, afterAdmission, revealCard, cardLayout, cancelCard, beforeCard, cancelRow, isAtBottom, isAtBottomRef, gestureRef, jumpRef, isDragging, setIsDragging, resetGesture, setAtBottom, transcriptRef, jumpToLatest };
}

const inputKey = threadInputRowId;
const NO_THREAD_TAKES: readonly VoiceTake[] = [];
const OVERDUE = 'Overdue';

type ThreadRow = PentacleTranscriptItem & {
  completed?: CompletedQuestion;
  linkedHome?: boolean;
  threadSourcePointer?: Readonly<Record<string, unknown>>;
  sourceKey?: string;
  threadRequestId?: string;
  localIntent?: boolean;
  ledgerKey?: ThreadTimelineKey;
  replyToInputId?: string;
  notice?: string;
  /** The tap of an accepted send whose entry has not arrived. For the clock above it, never for its place. */
  tappedAt?: string;
};

function visibleMedia(entry: ThreadTimelineEntry): ThreadMedia {
  try {
    // An operator message handed over from Home can include documents.
    // Direct thread submissions still use the image/voice contract.
    const files = entry.attachments;
    if (entry.subject_kind === 'operator_message' && !entry.subject_stream.startsWith('thread:')
        && entry.voice === undefined && Array.isArray(files) && files.length > 0 && files.length <= MAX_CHAT_ATTACHMENTS
        && files.some(file => fileType(file?.mime))) {
      const attachments: ChatAttachment[] = [];
      for (const file of files) {
        if (isImageAttachment(file?.mime)) {
          attachments.push(...threadMedia({attachments: [file]}).attachments!);
          continue;
        }
        const {key, mime, size, filename, upload_id} = file;
        if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) || typeof mime !== 'string' || !fileType(mime)
            || !Number.isSafeInteger(size) || size <= 0 || size > FILE_ATTACHMENT_MAX_BYTES
            || typeof filename !== 'string' || !filename.trim() || typeof upload_id !== 'string' || !upload_id.trim()) return {};
        attachments.push({key, mime, size, filename, upload_id});
      }
      return {attachments};
    }
    return threadMedia(entry as ThreadMedia);
  } catch { return threadFilmMedia(entry); }
}

// A missing source never shows the title it was saved with.
function renameActivity(entry: ThreadTimelineEntry, title: string): string {
  return !entry.source_missing && title.trim() ? `Renamed to ${title}` : 'Thread renamed';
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

// Keep only the identity and geometry of the row, never its contents.
// In the inverted list, inset is the gap from the viewport's newest edge.
type ReadingAnchor = { id: string | null; index: number | null; inset?: number } | null;
type ReadingPosition = {
  scope: number | undefined; streamId: string; offset: number; following: boolean; anchor: ReadingAnchor;
};
export const ThreadPosition = React.createContext<{ current?: ReadingPosition } | null>(null);
export const ThreadQuestions = React.createContext<ThreadDeck | null>(null);

export function useChatQuestions(links?: OpenThreadQuestion[], threadId?: string | null) {
  const deck = usePentacleStreamSelectorWhen(!!links?.length, state => links?.length ? selectQuestionDeck(state) : undefined);
  // What was entered outlasts a loss of connection, when the thread has no links.
  const store = useMemo(() => createQuestionCardStore(), [threadId]);
  return useMemo(() => {
    const questions: OpenThreadQuestion[] = [];
    const entries = (links ?? []).flatMap(link => {
      const matches = deck?.filter(item => item.questionId === link.questionId && item.action.id === link.notificationId);
      const { title, ...binding } = link;
      const entry = matches?.length === 1 && threadQuestionEntry(matches[0], binding);
      if (!entry) return [];
      questions.push(link);
      return [entry];
    });
    return { questions, threadDeck: {entries, store, links: links ?? []} };
  }, [links, deck, store]);
}

function chatRows<T extends PentacleTranscriptItem>(items: T[], timestamp?: (row: T) => string | undefined) {
  const ordered = orderTranscriptRows(items, timestamp, !timestamp);
  const minuteOf = (row: T) => Math.floor(Date.parse((timestamp ? timestamp(row) : row.timestamp) ?? (row as ThreadRow).tappedAt ?? '') / 60000);
  // A send that waits keeps no clock older than the rows above it. Its minute can have been the first of its kind.
  const moved = new Set<number>();
  for (const row of timestamp ? ordered : []) if (waitsForService(row) && row.timestampLabel) moved.add(minuteOf(row));
  let lastMinute: number | undefined;
  for (let index = ordered.length - 1; index >= 0; index--) {
    const row = ordered[index];
    const minute = minuteOf(row);
    if (!Number.isFinite(minute)) continue;
    if ((waitsForService(row) || (!row.timestamp && (row as ThreadRow).tappedAt)) && lastMinute !== undefined && minute <= lastMinute) {
      if (row.timestampLabel) ordered[index] = {...row, timestampLabel: ''};
      continue;
    }
    // Preserve clocks already assigned by the session reader. It never saw an inserted receipt.
    if (lastMinute !== minute && (!timestamp || isPromiseReceipt(row) || (moved.has(minute) && !row.timestampLabel)))
      ordered[index] = {...row, timestampLabel: answerClock(row.timestamp ?? (row as ThreadRow).tappedAt)};
    lastMinute = minute;
  }
  return ordered;
}

type LedgerSource = {
  conversationVisible?: boolean;
  threadId?: string;
  messages: readonly ThreadMessageView[];
  pages?: readonly ThreadTimeline[];
  intents?: readonly ThreadTurn[];
  remote?: readonly ThreadTurn[];
  readOnly?: boolean;
  sourceDetail?: boolean;
  inlineHome?: ReadonlySet<string>;
  sourceNavigation?: ThreadSourceNavigation;
  coveredConfirmed?: ReadonlySet<string>;
  loadingEarlier?: boolean;
  draft?: string;
  mediaDraft?: ThreadMediaDraft;
  delivery?: Delivery['source'];
  canSend?: boolean;
};
export type Conversation = {
  source: LedgerSource;
  actions: {
    onLoadEarlier?: (cursor: unknown) => void;
    onDraftChange?: (text: string) => void;
    delivery?: Delivery['actions'];
    onSource?: (id: string) => void;
    onSend?: RecordSend;
  };
  extras: { chrome: HostChrome };
} | {
  source: Pick<SessionScreenProps, 'streamId' | 'threadBinding' | 'linkedHistory' | 'promiseReceipts' | 'sourceNavigation'>;
  actions: Pick<SessionScreenProps, 'onHomeAnchorMissing'>;
  extras: Pick<SessionScreenProps, 'conversationVisible' | 'header' | 'questionsInHeader'>;
};

type LedgerConversation = Extract<Conversation, {source: LedgerSource}>;
const isLedger = (chat: Conversation): chat is LedgerConversation => 'messages' in chat.source;
export function Chat(chat: Conversation) {
  const history = useChatHistory(isLedger(chat) ? chat.source.threadId ?? 'history' : chat.source.streamId);
  return isLedger(chat) ? <LedgerChat {...chat} history={history} />
    : <SessionChat {...chat.source} {...chat.extras} {...chat.actions} history={history} />;
}

type HistoryProps = { history: ReturnType<typeof useChatHistory> };

// A cursor can continue a drag on older services. The button requires evidence of older rows.
// Prefer native rows, then the linked timeline when it has its own evidence.
function earlierHistory(page?: ThreadTimeline, read?: () => void,
  native?: { load: () => void; remaining: number; cursor: boolean; confirmed?: boolean }) {
  const ledger = page?.next_key && page.entries.length && page.has_more !== false ? read : undefined;
  const stream = native && (native.remaining > 0 || native.cursor) ? native.load : undefined;
  const loadEarlier = native && (native.remaining > 0 || native.confirmed) ? stream
    : page?.has_more === true ? ledger : undefined;
  return { loadEarlier, dragEarlier: stream ?? ledger };
}

function LedgerChat({source, actions, extras, history}: LedgerConversation & HistoryProps) {
  const {threadId, messages, pages, coveredConfirmed, loadingEarlier = false, intents, readOnly,
    sourceDetail, sourceNavigation, draft = '', mediaDraft, canSend} = source;
  const {onLoadEarlier, onDraftChange, onSend} = actions;
  const {chrome} = extras;
  const [preview, setPreview] = useState<ThreadMessageView>();
  const {scroll} = history;
  const voice = useVoiceDelivery();
  const retainedTakes = useMemo(() => {
    if (readOnly || !threadId) return NO_THREAD_TAKES;
    const takes = voice.takes.filter(take => take.manifest.threadDestination?.threadId === threadId && voiceRecorder.isOwnedByCurrentScope(take.recordingId));
    return takes.length ? takes : NO_THREAD_TAKES;
  }, [voice, threadId, readOnly]);
  const home = usePentacleStreamSelectorWhen(!!source.inlineHome, state => source.inlineHome
    ? selectSessionDetail(state, ASSISTANT_STREAM_ID, {visibleCount: 'all', includeDraft: false})?.transcriptItems : undefined);
  const answerRows = useMemo(() => (pages ?? []).flatMap(page => page.entries.flatMap(entry => {
    const notificationId = threadAnswerId(entry);
    return notificationId ? [{ eventCase: 'agent-question-answer', notificationId }] : [];
  })), [pages]);
  const connected = usePentacleStreamSelectorWhen(answerRows.length > 0, state => state.connected);
  useTranscriptQuestionBackfill(threadId || '', !!connected && !!answerRows.length, answerRows);
  const records = usePentacleStreamSelectorWhen(answerRows.length > 0, state =>
    (state.notifications ?? []).filter(record => isAgentQuestionNotification(record) &&
      answerRows.some(row => row.notificationId === record.notification_id)), sameNotificationIds);
  const threadAnswers = useMemo(() => new Map(records.map(record => [record.notification_id, record])), [records]);
  const submitting = source.delivery?.submitting;
  const feed = useMemo<ChatFeed>(() => ({
    ledger: {pages, messages, home, preview, submitting, inlineHome:source.inlineHome, readOnly, sourceDetail, intents, coveredConfirmed},
    threadAnswers,
    takes:retainedTakes,
  }), [threadAnswers, pages, messages, home, preview, submitting, source.inlineHome, retainedTakes, readOnly, sourceDetail, intents, coveredConfirmed]);
  const transcriptData = useChatTranscript(feed, sourceNavigation?.exact);
  const nextKey = pages?.at(-1)?.next_key;
  const paging = earlierHistory(pages?.at(-1), nextKey && onLoadEarlier ? () => onLoadEarlier(nextKey) : undefined);
  return <ChatPane history={history} newestEntry={pages?.[0]?.entries[0]} chrome={chrome} streamId={threadId}
      sourceNavigation={sourceNavigation} transcriptData={transcriptData} loadingEarlier={loadingEarlier}
      promises={source.inlineHome ? {kind: 'home', id: ASSISTANT_STREAM_ID} : threadId ? {kind: 'thread', id: threadId} : undefined}
      loadEarlier={paging.loadEarlier} dragEarlier={paging.dragEarlier}
      bottomContent={!readOnly && source.delivery && actions.delivery
        ? <>
          {threadId && actions.delivery.retryText && <PriorChatTexts threadId={threadId} destination={actions.delivery.retryText} />}
          <DeliveryControls source={source.delivery} actions={actions.delivery} navigate={actions.onSource} />
        </> : null}
      intents={readOnly ? undefined : intents} remote={readOnly ? undefined : source.remote}
      composer={readOnly ? null : {
        host: chrome.title, conversationVisible: source.conversationVisible,
        record: {value: draft, edit: onDraftChange, media: mediaDraft, setPreview,
          send: (text, consumed, media, claim) => {
            const showSent = scroll.afterAdmission();
            return onSend?.(text, () => { consumed?.(); showSent(); }, media, claim);
          }},
        // Delivery decides from the thread it reads, or from the saved record of this recording.
        ...(threadId && { threadVoiceDestination: { threadId } }),
        disabled: !onDraftChange, submissionDisabled: !canSend || !onSend, refocusToken: 0,
        onError: (message) => Alert.alert(message),
      }}
    />;
}

function ledgerMessage(message: ThreadMessageView): ThreadRow {
  const user = message.kind === 'input', event = message.kind === 'event';
  return {id: message.id, messageId: message.messageId, text: message.text, timestamp: message.timestamp, timestampLabel: '',
    label: message.author || (event ? 'Thread event' : 'Unknown'), provider:'', source:'thread-timeline',
    kind: user ? 'USER' : event ? 'SYSTEM' : 'ASSIST', tone: user ? 'user' : event ? 'system' : 'assistant',
    eventCase: user ? 'user-message' : event ? 'unknown' : 'assistant-message', isUser:user,
    displayRule: user ? 'bubble:user' : event ? 'activity:system' : 'bubble:assistant',
    sourceKey: message.sourceKey, threadSourcePointer: message.source, ledgerKey:message.ledgerKey,
    localIntent: message.localIntent, threadRequestId: message.requestId, notice:message.label,
    ...(message.dashboardLink && {dashboardLink:message.dashboardLink}), ...(message.voice && {voice:message.voice}),
    ...(message.attachments && {attachments: [...message.attachments]}), ...(message.summary && {summary:message.summary})};
}

function ledgerEvent(entry: ThreadTimelineEntry & {delivery?: string}, inline: Set<string>, seen: Set<string>, readOnly: boolean, exact: boolean) {
  const identity = entry.subject_kind === 'publication' ? 'publication:' + entry.subject_id : entry.subject_id;
  if (entry.subject_stream === ASSISTANT_STREAM_ID && inline.has(identity)) return;
  const {text, full, sourceMissing} = threadEntryBody(entry);
  const kind = threadEntryPresentation(entry);
  const words = sourceMissing ? entry.opening_words : text;
  const event = entry.subject_kind === 'thread_event' && entry.entry_kind === 'thread_event';
  // A rename is worded before the empty-row filter, and in a read-only chat too.
  const body = event && entry.detail === 'renamed' ? renameActivity(entry, words)
    : !readOnly && event ? conversationActivity(entry, seen, words) : words;
  if (body === undefined || (!readOnly && kind === 'activity' && (!/[\p{L}\p{N}]/u.test(body) || /^activity$/i.test(body.trim())))) return;
  const accessible = full && !sourceMissing;
  const dashboardLink = accessible && kind === 'reply' && parseDashboardLinkEvent({raw:{dashboard_link:entry.dashboard_link}});
  const row = ledgerMessage({id: JSON.stringify([entry.subject_kind, entry.subject_id, entry.subject_stream]),
    messageId: entry.subject_kind === 'publication' && !sourceMissing ? identity : undefined,
    kind:kind === 'activity' ? 'event' : kind, text:body, author:entry.author, requestId:entry.request_id,
    timestamp:entry.happened_at, ledgerKey:timelineEntryKey(entry), source:entry.pointer,
    sourceKey: accessible ? sourceIdentity(entry) : undefined,
    label:sourceMissing ? 'Source unavailable' : undefined,
    ...(dashboardLink && {dashboardLink}),
    ...((dashboardLink || (accessible && kind === 'input' && (!readOnly || exact))) && visibleMedia(entry)),
    ...(!dashboardLink && accessible && kind === 'reply' && threadFilmMedia(entry)),
    // A summary needs his full words behind it, so a preview or missing source shows none.
    ...(accessible && kind === 'input' && { summary: decodeMessageSummary(entry.summary) })});
  if (threadHistorySent(entry)) return { ...row, receiptCaption: 'sent' as const };
  return entry.delivery === 'not_delivered' && row.isUser && hasChatVideo(row.attachments)
    ? {...row, sendState: 'failed' as const} : row;
}

const LINKED_ROW = 'linked:';

// Keep native order, including untimed rows. The viewport is newest first.
// The service cursor orders linked ties by identity, even across a page break.
function withLinkedHistory(native: ThreadRow[], entries: readonly ThreadTimelineEntry[]): ThreadRow[] {
  const linked: ThreadRow[] = [];
  const inline = new Set<string>(), seen = new Set<string>();
  for (const entry of entries) {
    const row = ledgerEvent(entry, inline, seen, true, true);
    if (row) linked.push({ ...row, id: LINKED_ROW + row.id, linkedHome: true, threadRequestId: undefined });
  }
  if (!linked.length) return native;
  const rows: ThreadRow[] = [];
  for (const row of native) {
    const time = Date.parse(row.timestamp ?? '');
    while (linked.length && Date.parse(linked[linked.length - 1].timestamp!) > time) rows.push(linked.pop()!);
    rows.push(row);
  }
  return rows.concat(linked.reverse());
}

function ledgerReceipts(turns: readonly ThreadTurn[], submitting?: Delivery['source']['submitting']) {
  const superseded = new Set(turns.map(turn => turn.intent.retryOf));
  const receipts: {row: ThreadRow; confirmed: boolean}[] = [];
  for (const turn of turns) {
    if (turn.kind !== 'thread_intent') continue;
    const {intent, state, createdAt} = turn, id = intent.requestId;
    const typed = !!intent.draftRevision && !intent.attachments && !intent.voice;
    if (!typed && (!turn.transportStarted || turn.refusalCode)) continue;
    if (superseded.has(id) || (isThreadVoiceRequestId(id) && !state)) continue;
    if (intent.protocol !== 'composite_v2' && state && state !== 'admitted' && state !== 'delivered') continue;
    const saved = threadTurnAccepted(turn);
    const time = new Date(createdAt);
    const row = ledgerMessage({kind:'input', id:inputKey(id), requestId:id, author:'You',
      text:intent.input, localIntent:true, ...threadMedia(intent),
      timestamp: !saved && Number.isFinite(time.getTime()) ? time.toISOString() : undefined});
    if (saved && Number.isFinite(time.getTime())) row.tappedAt = time.toISOString();
    // A saved record has reached the thread even while its answer is pending.
    // A held send is queued only until transport starts. The voice player owns uploads.
    const active = !intent.voice && submitting?.find(send => send.requestId === id);
    if (saved && state !== 'dropped') row.receiptCaption = 'sent';
    else if (active && !state && !turn.refusalCode) row.receiptCaption = active.held && !turn.transportStarted ? 'queued' : 'sending';
    receipts.push({confirmed:saved, row});
  }
  return receipts;
}

type PaneProps = Omit<ChatSurfaceProps, 'sourceRows'> & Pick<LedgerSource, 'intents' | 'remote'> & {
  threadSources?: Parameters<typeof nativeSourceRows>[0];
};
function ChatPane({intents, remote, threadSources, ...props}: PaneProps) {
  const {sourceNavigation, transcriptData, native} = props;
  const binding = native?.threadBinding;
  const sources = useMemo(() => {
    if (!sourceNavigation) return EMPTY_SOURCE_ROWS;
    if (threadSources && binding) return nativeSourceRows(threadSources, transcriptData, binding.stream_id,
      binding.generation, sourceNavigation.records.flatMap(record => record.source ? [record.source] : []));
    return new Map(transcriptData.flatMap(row => row.sourceKey ? [[row.sourceKey, row.id] as const] : []));
  }, [sourceNavigation, threadSources, binding, transcriptData]);
  const { scroll, linkReturn } = props.history;
  const waiting = useFirstStatusWait(sourceNavigation, !props.renderPlaceholder);
  const reading = linkReturn.away || !followingBottom(scroll.isAtBottomRef, scroll.gestureRef);
  const display = useThreadFactDisplay(sourceNavigation, sources, transcriptData, !props.dragEarlier, reading);
  // Momentum can end after the bottom state has already rendered. Recheck the
  // held display when the viewport reports that the gesture has settled.
  const [, refreshFacts] = React.useReducer((value: number) => value + 1, 0);
  const onDrag = (active: boolean) => {
    props.onDrag?.(active);
    if (!active && reading && !linkReturn.away && followingBottom(scroll.isAtBottomRef, scroll.gestureRef)) refreshFacts();
  };
  const active = [...intents ?? [], ...remote ?? []].filter(threadTurnWorking);
  const first = active[0];
  return <ChatViewport {...props} sourceRows={sources} sourceNavigation={display} onDrag={sourceNavigation ? onDrag : props.onDrag}
    renderPlaceholder={waiting ? () => <ActivityIndicator accessibilityLabel="Opening messages" /> : props.renderPlaceholder}
    working={props.working ?? (first && {
    workingIdentity:first.intent.requestId, pendingCount:active.length, startedAt:first.kind === 'remote' ? undefined : first.createdAt,
  })} />;
}

/** The conversation whose promises are read. */
type PromiseOwner = { kind: 'thread' | 'home'; id: string };

function useOverdueRows(rows: ThreadRow[], {kind = 'thread', id}: Partial<PromiseOwner> = {}) {
  const publication = useCallback((row: ThreadRow) => {
    // A key belongs to its stream. The same key from another one is not this promise.
    const foreign = row.linkedHome || (kind === 'home' && row.ledgerKey && row.ledgerKey[3] !== id);
    return !foreign && row.messageId?.startsWith('publication:') ? row.messageId.slice(12) : undefined;
  }, [kind, id]);
  const overdue = usePromiseCheckins(kind, id, useMemo(() => rows.flatMap(row => publication(row) ?? []), [rows, publication]));
  // `read` says whether the service has answered for these rows.
  return useMemo(() => Object.assign((row: ThreadRow) => overdue.has(publication(row) ?? ''), { read: overdue !== CHECKINS_UNREAD }), [overdue, publication]);
}

type ChatListProps = React.ComponentProps<typeof FlatList<PentacleTranscriptItem>>;
type ChatSurfaceProps = HistoryProps & {
  newestEntry?: ThreadTimelineEntry;
  questions?: Pick<React.ComponentProps<typeof QuestionFab>, 'count' | 'onPress'>;
  working?: Omit<React.ComponentProps<typeof WorkingIndicatorRow>, 'chrome'>;
  streamId?: string;
  ready?: boolean;
  visibleRows?: number;
  sourceRows: ReadonlyMap<string,string>;
  sourceNavigation?: ThreadSourceNavigation;
  emptyStateVisible?: boolean;
  loadEarlier?: () => void;
  dragEarlier?: () => void;
  loadedEarlierRemaining?: number;
  native?: {
    actions: ReturnType<typeof usePentacleStreamActions>;
    threadBinding?: ThreadLead & { threadId: string };
    quoteTarget?: QuoteTarget;
    onTranscriptViewableItemsChanged: NonNullable<ChatListProps['onViewableItemsChanged']>;
    harnessExpandedRowId: string | null;
    latestThinkingRowId?: string | null;
    showTurnDuration: boolean;
    sendNowVersion: number;
    retryFromChat?: (id: string) => void;
    discardFromChat?: (id: string) => void;
    directChildForTranscript: (item: PentacleTranscriptItem) => ChildAgent | null;
    openChild: (child: ChildAgent) => void;
  };
  chrome: HostChrome;
  transcriptData: ThreadRow[];
  promises?: PromiseOwner;
  bottomContent?: React.ReactElement | null;
  /** Said below the newest message while newer ones may be missing, and how many of them wait. */
  loadingNewer?: boolean;
  waitingCount?: number;
  homeQuestions?: boolean;
  inlineSecretViews?: InlineSecretView[];
  secretViewChatTitle?: string;
  secretViewsActive?: boolean;
  renderPlaceholder?: () => React.ReactNode;
  children?: React.ReactNode;
  composer: Omit<React.ComponentProps<typeof ComposerBar>, 'chrome' | 'dismissToken' | 'onFocus'> & {onFocus?: () => void} | null;
  loadingEarlier: boolean;
  onTouch?: () => void;
  onDrag?: (active: boolean) => void;
  onOffset?: (y: number, atBottom: boolean) => void;
  onLatest?: () => void;
};

// The rows loaded when the reader was last at the bottom. A confirmed copy can
// carry a new row ID, so an input is also known by its request.
type ReadRows = { ids: Set<string>; at: number };
const rowIdentities = (row: ThreadRow) => [row.id, receiptKey(row) ?? row.id];

function useChatHistory(streamId: string) {
  const scroll = useChatScroll();
  const { setAtBottom, isDragging, setIsDragging, resetGesture } = scroll;
  const [unreadCount, setUnreadCount] = useState(0);
  const [copiedTargetId, setCopiedTargetId] = useState<string | null>(null);
  const [viewerGallery, setViewerGallery] = useState<ImageGallery | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSeenKeyRef = useRef<ThreadTimelineKey | null>(null);
  const readRowsRef = useRef<ReadRows | null>(null);
  const hasInitializedLastSeenRef = useRef(false);
  const previousLengthRef = useRef(0);
  const timeZone = useChatTimeZone();
  const scope = voiceTransportSnapshot?.()?.scopeGeneration;
  // A pushed link unmounts the list on blur. Only the same account and
  // conversation can restore the tap-time offset when the list lays out again.
  const position = React.useContext(ThreadPosition);
  const linkReturn = useMemo(() => {
    const saved = position?.current;
    const same = saved && saved.scope === scope && saved.streamId === streamId ? saved : undefined;
    const anchor: ReadingAnchor = same?.anchor ?? null;
    return {offset: same?.offset ?? 0, away: same?.following === false, anchor,
      partial: null as ReadingAnchor, cells: position ? new Map<string, number>() : null};
  }, [scope, streamId, position]);
  useLayoutEffect(() => () => {
    if (!position) return;
    const following = scroll.isAtBottomRef.current;
    const { offset, partial, cells } = linkReturn;
    const row = linkReturn.away ? linkReturn.anchor : partial;
    const y = row?.id ? cells?.get(row.id) : undefined;
    const anchor = row && y !== undefined && !linkReturn.away ? { ...row, inset: y - offset } : row;
    position.current = { scope, streamId, following, offset: following ? 0 : offset, anchor: following ? null : anchor };
  }, [scope, streamId, position, linkReturn, scroll.isAtBottomRef]);
  useLayoutEffect(() => {
    setViewerGallery(null);
    setCopiedTargetId(null);
    resetGesture();
    setAtBottom(!linkReturn.away);
    setUnreadCount(0);
    lastSeenKeyRef.current = null;
    readRowsRef.current = null;
    hasInitializedLastSeenRef.current = false;
    previousLengthRef.current = 0;
  }, [streamId, scope, linkReturn, setAtBottom, resetGesture]);
  const copyFromChat = useCallback(async ({ targetId, copyKind, text }: CopyRequestInput) => {
    await handleChatCopy({
      streamId,
      targetId,
      copyKind,
      text,
    });
    setCopiedTargetId(targetId);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      setCopiedTargetId((current) => (current === targetId ? null : current));
      copiedTimerRef.current = null;
    }, COPY_CONFIRMATION_MS);
  }, [streamId]);
  useEffect(() => () => {
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, []);

  return { scroll, linkReturn, timeZone, viewerGallery, setViewerGallery, copyFromChat, copiedTargetId, isDragging, setIsDragging,
    unreadCount, setUnreadCount, lastSeenKeyRef, readRowsRef, previousLengthRef, hasInitializedLastSeenRef };
}

function ChatViewport({
  history, streamId, native, chrome, newestEntry, transcriptData, promises, sourceNavigation, sourceRows, ready = true, visibleRows = transcriptData.length,
  loadingNewer = false, waitingCount = 0, emptyStateVisible, loadedEarlierRemaining, loadEarlier, dragEarlier, bottomContent, renderPlaceholder, children,
  questions, homeQuestions, inlineSecretViews, secretViewChatTitle, secretViewsActive = false, working, composer, loadingEarlier, onTouch, onDrag, onOffset, onLatest,
}: ChatSurfaceProps) {
  const threadDeck = React.useContext(ThreadQuestions);
  const confirmed = React.useContext(ChatConfirmed);
  const restore = React.useContext(ReviewReturn);
  useEffect(() => {
    const link = restore?.inline;
    if (!link || !restore || !threadDeck?.entries.length) return;
    const page = threadDeck.entries.find(entry => entry.thread && sameThreadQuestion(link, entry.thread));
    if (page) threadDeck.store.setPageKey(page.key);
    restore.inline = undefined;
  }, [restore, threadDeck]);
  const inspecting = !!sourceNavigation?.exact;
  const ordinaryCards = !inspecting && composer && (threadDeck ? threadDeck.links.length > 0 : homeQuestions);
  const secretCards = !inspecting && composer !== null && !!inlineSecretViews?.length;
  // A card or a turn in progress ends the quiet for good. A source or an empty chat only has no place for the recap.
  const recap = React.useContext(QuietRecap);
  const disturbed = !!working || !!threadDeck?.links.length || !!inlineSecretViews?.length;
  useEffect(() => { if (disturbed) recap?.end(); }, [disturbed, recap]);
  const quiet = !disturbed && !inspecting && composer && !emptyStateVisible ? recap : undefined;
  // What the saved picture showed below the newest message stays there, as a picture, until this chat has read its
  // questions and knows its recap. Then the live part has its place, or it goes.
  const place = React.useContext(SavedPlace);
  const atHome = place?.thread === 'home';
  const homeDeck = usePentacleStreamSelectorWhen(atHome, state => atHome && state.hasHydrated && state.connected ? selectQuestionDeck(state) : undefined);
  // A thread places its questions with its status, so its card is known only when both are read.
  const questionsRead = atHome ? !!homeDeck : !!place?.questionsRead && !sourceNavigation?.pending;
  const deck = threadDeck ? threadDeck.entries : homeDeck;
  const deckShown = useQuestionCardVisibility(threadDeck?.store ?? questionCardStore).shown;
  // A nonempty thread deck becomes visible one commit after its entries arrive.
  const visibleThreadCard = !!threadDeck?.entries.length && deckShown;
  if (visibleThreadCard || (questionsRead && !threadDeck?.entries.length)) place?.spent.add('questions');
  if (atHome || place?.recapRead || quiet || disturbed) place?.spent.add('recap');
  // A thread knows its questions before it can draw their card, and the live card draws itself one step after it
  // has its questions. The picture's card stands until the live one does.
  const shownBelow = !inspecting && composer && !visibleThreadCard ? place?.shown?.below : undefined;
  const stillQuestion = place?.spent.has('questions') ? undefined : shownBelow?.question;
  const stillRecap = stillQuestion || place?.spent.has('recap') ? undefined : shownBelow?.recap;
  const cards = ordinaryCards || secretCards || quiet || stillQuestion || stillRecap ? (
    <View testID="transcript-bottom-item" onLayout={event => history.scroll.cardLayout('height', event.nativeEvent.layout.height)}>
      {ordinaryCards ? <QuestionDeckCard embedded threadDeck={threadDeck ?? undefined}
        onDesignOpen={link => { if (restore) restore.inline = link; }} /> : null}
      {secretCards ? <InlineSecretViewCards key={JSON.stringify([streamId, native?.threadBinding?.threadId])} cards={inlineSecretViews!} chatTitle={secretViewChatTitle || streamId || 'Chat'}
        active={secretViewsActive && history.scroll.isAtBottom && !history.isDragging} accent={Tokens.palette.green}
        sourceMark={<SourceMark isAssistant={streamId === ASSISTANT_STREAM_ID} assistantSigil="djinni"
          machineName={chrome.machineName ?? getChatMachineName('')} accent={Tokens.palette.green} />} /> : null}
      {quiet ? <ThreadRecapNote recap={quiet.recap} /> : null}
      {stillQuestion ? <View testID="saved-below" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <StillQuestionCard card={stillQuestion} /></View> : null}
      {stillRecap ? <RecapWords recap={stillRecap} next={shownBelow?.next} /> : null}
    </View>
  ) : null;
  const { scroll, timeZone, viewerGallery, setViewerGallery, copyFromChat, copiedTargetId, isDragging, setIsDragging,
    unreadCount, setUnreadCount, lastSeenKeyRef, readRowsRef, previousLengthRef, hasInitializedLastSeenRef } = history;
  const { actions, harnessExpandedRowId, latestThinkingRowId, showTurnDuration, sendNowVersion,
    retryFromChat, discardFromChat, directChildForTranscript, openChild, onTranscriptViewableItemsChanged } = native ?? {};
  const { reader, isAtBottom, isAtBottomRef, gestureRef, jumpRef, resetGesture, setAtBottom, transcriptRef } = scroll;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const placeholderShown = !inspecting && !!renderPlaceholder && !secretCards && !(cards && emptyStateVisible);
  // A blurred, unmounted or replaced list never sends the end of a gesture it was in.
  useEffect(() => () => { resetGesture(); reader.endGesture(); }, [isFocused, placeholderShown, resetGesture, reader]);
  // Leaving the screen ends the hold. A return to a link's place that is still pending stands above, so it holds again.
  const readsStream = !!native && !!streamId && isFocused;
  useLayoutEffect(() => {
    if (!readsStream) return;
    reader.open(() => holdPentacleChatRows?.(streamId!));
    reader.set('above', !isAtBottomRef.current);
    return () => reader.close();
  }, [readsStream, streamId, reader, isAtBottomRef]);
  // The inverted list can stop past the newest reply after an iOS bounce or resize.
  // Keep the raw edge separate from the clamped reading position. Give native
  // scrolling time to rebound, including the handoff from drag to momentum.
  const pastNewest = useRef(false);
  const edgeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLayoutEffect(() => () => {
    clearTimeout(edgeTimer.current);
    pastNewest.current = false;
  }, [isFocused, placeholderShown, history.linkReturn]);
  const checkNewest = (raw?: number) => {
    if (Platform.OS !== 'ios') return;
    if (raw !== undefined) pastNewest.current = raw < 0;
    clearTimeout(edgeTimer.current);
    if (!isFocused || !pastNewest.current || scroll.phase.current === 'drag' || scroll.fingers.current) return;
    edgeTimer.current = setTimeout(() => {
      if (scroll.fingers.current || scroll.phase.current === 'drag' || history.linkReturn.away) return;
      // A native layout change can interrupt the rebound without a momentum end.
      // Each scroll sample restarts the wait, so a moving list keeps its gesture.
      if (scroll.phase.current === 'momentum') endGesture({ nativeEvent: { contentOffset: { y: 0 } } }, 'momentum');
      if (!followingBottom(isAtBottomRef, gestureRef)) return;
      pastNewest.current = false;
      transcriptRef.current?.scrollToOffset({ offset: 0, animated: false });
    }, RETURN_LAYOUT_QUIET_MS);
  };
  const finishTouch = (remaining: number) => {
    reader.touchEnded(remaining);
    if (remaining === 0) {
      scroll.fingers.current = 0;
      if (!scroll.phase.current && !scroll.handoff.current) gestureRef.current = false;
      checkNewest();
    }
  };
  const endGesture = (event: { nativeEvent?: { contentOffset?: { y: number }; targetContentOffset?: { y: number } } },
    phase: 'drag' | 'momentum' | 'top') => {
    // A late end after a passive clamp is not a request to resume following.
    if (phase !== 'top' && scroll.phase.current !== phase) return;
    const raw = event.nativeEvent?.contentOffset?.y;
    if (typeof raw === 'number') {
      const y = Math.max(0, raw);
      const atBottom = y <= NEAR_BOTTOM_OFFSET;
      measuredOffset.current = y;
      if (isFocused && !linkReturn.away) linkReturn.offset = y;
      setAtBottom(atBottom);
      reader.moved(y);
      sourceAdapter.onOffset(y, atBottom);
      onOffset?.(y, atBottom);
    }
    if (phase === 'drag') reader.dragEnded();
    else reader.runOutEnded();
    scroll.phase.current = null;
    if (scroll.fingers.current <= 1) scroll.fingers.current = 0;
    const target = event.nativeEvent?.targetContentOffset?.y;
    const continues = phase === 'drag' && target !== undefined && Math.abs(target - (raw ?? 0)) > NEAR_BOTTOM_OFFSET;
    if (!continues) scroll.earlierFrom.current = null;
    gestureRef.current = scroll.fingers.current > 0 || continues;
    if (continues) {
      scroll.handoff.current = setTimeout(() => {
        scroll.handoff.current = undefined;
        scroll.earlierFrom.current = null;
        if (!scroll.phase.current && !scroll.fingers.current) gestureRef.current = false;
      }, DRAG_RUN_OUT_WAIT_MS);
    }
    checkNewest(raw);
    setIsDragging(false);
    onDrag?.(false);
  };
  const sourceAdapter = useThreadSourceNavigation(sourceNavigation, sourceRows, transcriptData, transcriptRef, setAtBottom, link => {
    const page = threadDeck?.entries.find(entry => entry.thread && sameThreadQuestion(link, entry.thread));
    if (!threadDeck || !page) return false;
    threadDeck.store.setPageKey(page.key);
    threadDeck.store.show();
    return true;
  }, native?.quoteTarget, () => scroll.revealCard(true), scroll.cancelCard);
  scroll.cancelRow.current = sourceAdapter.cancelPending;
  // Only the iOS host reports an extended selection, so Android and web skip the block lists.
  const selectionRows = useMemo(() => Platform.OS === 'ios' ? transcriptSelectionRows(transcriptData) : NO_SELECTION_ROWS, [transcriptData, timeZone]);
  const extendedSelection = useTranscriptExtendedSelection(selectionRows);
  const openImageViewer = useCallback((rowId: string, attachmentIndex: number) => {
    setViewerGallery(createImageGallery(transcriptData, rowId, attachmentIndex));
  }, [transcriptData]);
  // Galleries snapshot all image occurrences, including adjacent rows. A
  // withdrawn photo must also disappear from an already open swipe gallery.
  const visibleGallery = viewerGallery?.images.some(image => image.rowId.startsWith(LINKED_ROW)
    && !transcriptData.some(row => row.id === image.rowId && row.attachments?.[image.attachmentIndex]?.key === image.attachment.key))
    ? null : viewerGallery;
  useLayoutEffect(() => {
    if (viewerGallery && !visibleGallery) setViewerGallery(null);
  }, [viewerGallery, visibleGallery, setViewerGallery]);
  const openDesign = useCallback((target?: DesignTarget) => {
    router.push(designDashboardHref(target));
  }, [router]);
  const openDashboard = useCallback((dashboard: string, path: string[]) => {
    router.push(catalogDashboardHref(dashboard, path));
  }, [router]);
  // Link rows read the dashboard catalog again whenever this chat gains focus.
  useEffect(() => { if (isFocused) refreshDashboardCatalog(); }, [isFocused]);
  const openFiling = useCallback(({ laneId, goalId, specId }: FilingTarget) => {
    router.push({ pathname: '/pentacle/lanes', params: { lane: laneId, ...(goalId && { goal: goalId }), ...(specId && { spec: specId }) } });
  }, [router]);
  // A card is placed among the loaded rows; one older than all of them waits until no earlier history is left.
  const rowFilings = useMemo(() => filingRows(inspecting || !ready ? undefined : sourceNavigation?.filings, transcriptData, !dragEarlier),
    [inspecting, ready, sourceNavigation?.filings, transcriptData, dragEarlier]);
  const isOverdue = useOverdueRows(transcriptData, promises);
  // What the saved picture showed at a row keeps its place until the service has answered about it: the lines and
  // cards of a thread until its status is read, a note above a message until the overdue ones are.
  const shownRows = useMemo(() => new Map((place?.shown?.rows ?? []).flatMap(row => {
    const id = row.id ?? row.row?.id;
    return id && (row.lines || row.filings || row.notice || row.reply) ? [[id, row] as const] : [];
  })), [place?.shown]);
  // The labels of the threads that messages came from are read after the rows. Until then none is known to take a reply.
  const labels = React.useContext(OriginContext)?.labels;
  // The status of a thread is read, or refused, once it is no longer on its way. The front desk has none.
  const statusRead = sourceNavigation ? !sourceNavigation.pending : place?.thread === 'home';
  if (statusRead) place?.spent.add('lines');
  if (isOverdue.read) place?.spent.add('notes');
  if (labels?.size) place?.spent.add('labels');
  const statusWaits = !!place && !place.spent.has('lines'), notesWait = !!place && !place.spent.has('notes'), labelsWait = !!place && !place.spent.has('labels');
  const shownAt = useCallback((id: string): SavedRowParts | undefined => {
    const row = (statusWaits || notesWait || labelsWait) && shownRows.get(id);
    return row ? { ...(statusWaits && { lines: row.lines, filings: row.filings }), ...(notesWait && { notice: row.notice }), ...(labelsWait && { reply: row.reply }) } : undefined;
  }, [shownRows, statusWaits, notesWait, labelsWait]);
  // The copy for the next opening gets what stands at the rows besides their words. What the service has not
  // answered about is left out, so the copy keeps what it has.
  useEffect(() => {
    if (!place || inspecting || !ready) return;
    const lines = new Map<string, SavedLine[]>(), cards = new Map<string, NonNullable<SavedRowParts['filings']>>(), notices = new Map<string, string>();
    const replies = new Set<string>();
    let fromThreads = false;
    for (const row of transcriptData) {
      if (row.threadOrigin?.direction === 'from') { fromThreads = true; if (labels?.get(row.threadOrigin.threadId)?.writable) replies.add(row.id); }
      const own = sourceAdapter.markers.get(row.id)?.flatMap(entry => entry.kind !== 'held' && (entry.kind === 'check' || threadFactLabel(entry)) ? [factLine(entry)] : []);
      if (own?.length) lines.set(row.id, own);
      const placed = rowFilings.get(row.id), above = savedFilings(placed?.above), below = savedFilings(placed?.below);
      if (above || below) cards.set(row.id, { ...(above && { above }), ...(below && { below }) });
      const notice = isOverdue(row) ? OVERDUE : row.notice;
      if (notice) notices.set(row.id, notice);
    }
    // A card the person closed is not on the screen, and is not kept.
    const question = ordinaryCards && deckShown && deck?.length ? savedQuestionCard(deck) : undefined;
    const below = questionsRead && (atHome || place.recapRead) ? { ...(question && { question }), ...(quiet && recapWords(quiet.recap)), ...(atHome && homeDeck?.length && { asked: homeDeck.length }) } : undefined;
    savedThreads.holdParts(place.thread, { ...(statusRead && !sourceNavigation?.refused && { lines, filings: cards }), ...(isOverdue.read && { notices }), ...((labels?.size || !fromThreads) && { replies }),
      added: transcriptData, ...(below && { below }) }, place.chat);
  }, [place, inspecting, ready, transcriptData, sourceAdapter.markers, rowFilings, isOverdue, statusRead, ordinaryCards, deckShown, deck, questionsRead, atHome, quiet, labels, sourceNavigation?.refused]);
  const readOnly = inspecting || composer === null;
  // A registered thread shares Chat's outbox. Only an undispatched local
  // message is waiting offline. A lost connection cannot undo a send.
  const registered = !!native?.threadBinding;
  const offlineQueue = usePentacleStreamSelectorWhen(registered && isFocused,
    state => registered && !state.connected ? state.optimisticSends : undefined);
  const renderTranscriptItem = useCallback(({ item, index }: { item: ThreadRow; index: number }) => (
    <ChatMessageRow readOnly={readOnly || !!item.linkedHome} expanded={harnessExpandedRowId === item.id}
      item={item} notice={isOverdue(item) ? OVERDUE : item.notice}
      statusMarkers={sourceAdapter.markers.get(item.id)}
      laneColor={sourceAdapter.color}
      filings={rowFilings.get(item.id)}
      shown={shownAt(item.id)}
      onOpenFiling={openFiling}
      sourceHighlighted={sourceAdapter.highlighted === item.id}
      chrome={chrome}
      streamId={native ? streamId : undefined}
      isLatestThinking={item.id === latestThinkingRowId}
      onCopy={copyFromChat}
      showTurnDuration={showTurnDuration}
      queuedWhileWorking={item.queuedWhileWorking === true}
      waitingForConnection={!!item.optimisticId && offlineQueue?.[item.optimisticId]?.status === 'queued'
        && offlineQueue[item.optimisticId].dispatched_at == null}
      onPressAttachment={(_uri, attachmentIndex) => openImageViewer(item.id, attachmentIndex)}
      onOpenDesign={openDesign}
      onOpenDashboard={openDashboard}
      onRetry={retryFromChat}
      onDiscard={discardFromChat}
      canSendNow={confirmed && item.queuedWhileWorking === true && Boolean(item.optimisticId) && (actions?.canSendQueuedNow?.(streamId!, item.optimisticId as string) ?? false)}
      sendNowPending={Boolean(item.optimisticId) && (actions?.isQueuedSendNowPending?.(streamId!, item.optimisticId as string) ?? false)}
      onSendNow={async (id) => {
        // No notice: a covered row reads Sending, and a refused or failed request leaves it Queued.
        try { await actions?.sendQueuedNow(streamId!, id); } catch { /* the row stays Queued */ }
      }}
      directChild={directChildForTranscript?.(item)}
      selectionRowPosition={transcriptData.length - 1 - index}
      onOpenDirectChildThread={openChild}
    />
	  ), [openImageViewer, openDesign, openDashboard, chrome, copyFromChat, directChildForTranscript, discardFromChat, harnessExpandedRowId, latestThinkingRowId, retryFromChat, openChild, showTurnDuration, streamId, actions, sendNowVersion, transcriptData.length, sourceAdapter.markers, sourceAdapter.color, sourceAdapter.highlighted, rowFilings, shownAt, openFiling, isOverdue, readOnly, confirmed, offlineQueue]);
  // The inverted list ends just below the fixed header. Native accessibility
  // can still find a clipped button behind it. Keep its space while it is out
  // of reach so exposing the button cannot itself change the scroll offset.
  // Allow a full button of layout drift between native scroll and size
  // events. Only hide it from accessibility once it is beyond the header.
  // Short conversations and exact source views keep their usual spacing.
  const paged = !inspecting && !!loadEarlier && transcriptData.length >= INITIAL_TRANSCRIPT_ROWS;
  const earlierPadding = paged ? PAGED_EDGE_PADDING : OLDEST_EDGE_PADDING;
  const earlierHeight = useRef(33);
  const edge = useRef({ content: 0, viewport: 0, offset: 0, clipped: false });
  const [earlierClipped, setEarlierClipped] = useState(false);
  const measureEarlier = (offset?: number, content?: number, viewport?: number) => {
    const size = edge.current;
    if (offset != null) size.offset = offset;
    if (content != null) size.content = content;
    if (viewport != null) size.viewport = viewport;
    if (size.viewport > 0 && size.content > 0) {
      const clipped = size.content - size.viewport - size.offset >= earlierPadding + earlierHeight.current;
      if (clipped !== size.clipped) {
        size.clipped = clipped;
        setEarlierClipped(clipped);
      }
    }
  };
  // A callback used as a component type remounts the active paging button
  // whenever its props change. Keep the element mounted through refreshes.
  const transcriptFooter = useMemo(() => (
    <>
      {emptyStateVisible && !secretCards && !loadEarlier && !loadingNewer ? (
        <View style={styles.emptyWrap}>
          <Text {...NON_SELECTABLE_TEXT} style={styles.emptyText}>No messages yet.</Text>
        </View>
      ) : null}
      {loadEarlier ? (
        <View
          onLayout={({ nativeEvent }) => {
            if (nativeEvent.layout.height > 0) earlierHeight.current = nativeEvent.layout.height;
            measureEarlier();
          }}
          accessibilityElementsHidden={earlierClipped}
          importantForAccessibility={earlierClipped ? 'no-hide-descendants' : 'auto'}
        >
          <LoadEarlierButton chrome={chrome} loading={loadingEarlier} onPress={loadEarlier}
            count={loadedEarlierRemaining === undefined ? undefined : Math.min(TRANSCRIPT_PAGE_ROWS, loadedEarlierRemaining)} />
        </View>
      ) : null}
    </>
  ), [emptyStateVisible, secretCards, loadEarlier, loadedEarlierRemaining, loadingEarlier, earlierClipped, earlierPadding, loadingNewer, chrome]);

  // Below the newest message, where the rows it speaks of will come. It takes no tap.
  const newerSpinner = loadingNewer
    ? <ActivityIndicator accessibilityLabel="Loading newer messages" color={chrome.accent} size="small" style={styles.newerSpinner} /> : null;
  const newCount = unreadCount + waitingCount;

  useEffect(() => {
    if (!isFocused || !ready || loadingEarlier) return;
    const inputs = {hasInitialized: hasInitializedLastSeenRef.current, isAtBottom: isAtBottomRef.current,
      isDragging: gestureRef.current, transcriptLength: transcriptData.length, previousLength: previousLengthRef.current};
    const scrollPlan = planScroll(inputs);
    logTelemetry(TELEMETRY_EVENTS.CHAT_AUTOSCROLL_DECISION, {
      stream_id: streamId, enabled: scrollPlan.kind !== 'none', reason: autoscrollTelemetryReason(inputs, scrollPlan),
      transcript_length: transcriptData.length,
      previous_length: previousLengthRef.current,
      visible_rows: visibleRows,
    });
    previousLengthRef.current = transcriptData.length;

    const schedulePlannedScroll = () => {
      if (scrollPlan.kind === 'none') return undefined;

      let chaser: ReturnType<typeof setTimeout> | undefined;
      const frame = requestAnimationFrame(() => {
        if (!followingBottom(isAtBottomRef, gestureRef)) return;
        const animated = scrollPlan.kind === 'growth';
        transcriptRef.current?.scrollToOffset({ offset: 0, animated });
        if (scrollPlan.kind === 'cold-start') {
          chaser = setTimeout(() => {
            if (followingBottom(isAtBottomRef, gestureRef)) transcriptRef.current?.scrollToOffset({ offset: 0, animated: true });
          }, 120);
        }
      });

      return () => {
        cancelAnimationFrame(frame);
        if (chaser) clearTimeout(chaser);
      };
    };


    // Linked Home messages are read in their own stream.
    const counted = native?.threadBinding ? transcriptData.filter(row => !row.linkedHome) : transcriptData;
    // Session windows count all arrivals. A saved page instead has a stable
    // cursor, so backfill and local confirmations never increase its count.
    if (!hasInitializedLastSeenRef.current || isAtBottomRef.current) {
      hasInitializedLastSeenRef.current = true;
      lastSeenKeyRef.current = newestEntry ? timelineEntryKey(newestEntry) : null;
      readRowsRef.current = !newestEntry && counted.length
        ? { ids: new Set(counted.flatMap(rowIdentities)), at: Date.parse(counted[0].timestamp ?? '') } : null;
      setUnreadCount(0);
      return schedulePlannedScroll();
    }
    const boundary = lastSeenKeyRef.current, read = readRowsRef.current;
    if (read) {
      const seen = counted.map(row => rowIdentities(row).some(id => read.ids.has(id)));
      // Follow a read input through each replacement.
      counted.forEach((row, index) => { if (seen[index]) rowIdentities(row).forEach(id => read.ids.add(id)); });
      // Confirmation can move a read input above an unread reply, so only another read row marks the place.
      const place = counted.findIndex((row, index) => seen[index] && !receiptKey(row));
      setUnreadCount(counted.filter((row, index) => !seen[index]
        && (place >= 0 ? index < place : !(Date.parse(row.timestamp ?? '') <= read.at))).length);
    } else if (!native) {
      setUnreadCount(transcriptData.filter(row => row.eventCase === 'assistant-message' &&
        (!boundary || row.ledgerKey && compareTimelineKeys(row.ledgerKey, boundary) < 0)).length);
    }
  }, [ready, streamId, isAtBottom, isDragging, isFocused, loadingEarlier, newestEntry, transcriptData, visibleRows]);
  const transcriptViewabilityConfig = useMemo(() => ({ itemVisiblePercentThreshold: 100 }), []);
  const ledgerVisibility = useMemo(() => ({ viewAreaCoveragePercentThreshold: 20 }), []);
  // Thread source jumps need a positive visible row even when a long message
  // cannot fit in the viewport. Keep the existing 100% anchor probe separate.
  const positionRef = useRef(history.linkReturn);
  positionRef.current = history.linkReturn;
  // FlatList measures its cell wrapper in content coordinates. Forward the
  // same layout and focus events, retaining only mounted thread positions.
  // The gap above a row belongs to its cell, so that the height of a row is all
  // the room it takes, also while the list does not draw it.
  const cells = history.linkReturn.cells;
  const places = useMemo(() => createRowPlaces(() => !isAtBottomRef.current), [isAtBottomRef]);
  const readingCell = useMemo<ChatListProps['CellRendererComponent']>(() => {
    type Cell = React.ComponentProps<NonNullable<ChatListProps['CellRendererComponent']>>;
    return function ReadingCell({ cellKey, index, item, onLayout, style, ...view }: Cell) {
      useLayoutEffect(() => () => { cells?.delete(cellKey); }, [cellKey]);
      return <View {...view} style={[style, styles.transcriptCell]} onLayout={event => {
        cells?.set(cellKey, event.nativeEvent.layout.y);
        places.measured(cellKey, index, event.nativeEvent.layout);
        onLayout?.(event);
      }} />;
    };
  }, [cells, places]);
  useLayoutEffect(() => places.serve(transcriptRef.current));
  const reportVisible = useRef((info: {viewableItems: ViewToken[]}) => {
    const row = info.viewableItems.find(token => token.isViewable && token.item && !token.item.linkedHome);
    positionRef.current.partial = row ? {id: row.item.id, index: row.index} : null;
    sourceAdapter.onViewable(info);
  }).current;
  const sourceViewabilityPairs = useRef([
    { viewabilityConfig: transcriptViewabilityConfig, onViewableItemsChanged: onTranscriptViewableItemsChanged! },
    { viewabilityConfig: { viewAreaCoveragePercentThreshold: 20 }, onViewableItemsChanged: reportVisible },
  ]).current;
  const onViewableItemsChanged = native ? undefined : reportVisible;
  const viewabilityConfig = native ? undefined : ledgerVisibility;
  const viewabilityConfigCallbackPairs = native ? sourceViewabilityPairs : undefined;
  // During a linked return the list can resize after the first successful scroll.
  // Give the explicit return sole control until the measured layout settles.
  const [, refreshAnchor] = React.useReducer((n: number) => n + 1, 0);
  const settleReturn = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const measuredOffset = useRef(0);
  const { scroll: summaryScroll, spacer: summarySpacer } = useSummaryScroll(transcriptRef, measuredOffset, isAtBottomRef, NEAR_BOTTOM_OFFSET, setAtBottom);
  const newestRow = transcriptData[0]?.id, arrivedRow = useRef(newestRow);
  useLayoutEffect(() => {
    if (arrivedRow.current === newestRow) return;
    arrivedRow.current = newestRow;
    if (!isAtBottomRef.current) summaryScroll.arrives();
  }, [newestRow, summaryScroll, isAtBottomRef]);
  const stripShown = !inspecting && !isAtBottom;
  useEffect(() => { if (!stripShown) summaryScroll.cover(0); }, [stripShown, summaryScroll]);
  const { revealCard, cancelCard, beforeCard } = scroll;
  useEffect(() => {
    if (!homeQuestions || !isFocused || inspecting || threadDeck) return;
    const stop = [questionCardStore.onToggle(shown => {
      if (!shown) { cancelCard(); return; }
      beforeCard.current = isAtBottomRef.current ? null : { above: edge.current.content - measuredOffset.current - edge.current.viewport };
      summaryScroll.cancel();
      revealCard(false);
    }), questionCardStore.subscribe(() => {
      if (beforeCard.current && !questionCardStore.getSnapshot().shown) beforeCard.current.closed = true;
    })];
    return () => {
      stop.forEach(end => end());
      beforeCard.current = null;
    };
  }, [homeQuestions, isFocused, inspecting, threadDeck, revealCard, cancelCard, summaryScroll]);
  useLayoutEffect(() => cancelCard, [cancelCard, isFocused, history.linkReturn]);
  const cancelReturn = useRef<(() => void) | undefined>(undefined);
  const { linkReturn } = history;
  const stopReturn = useCallback((settled = false) => {
    if (!linkReturn.away) return;
    clearTimeout(settleReturn.current);
    linkReturn.away = false;
    linkReturn.offset = measuredOffset.current;
    // An actual short transcript has nowhere else to rest. An offset of
    // zero in a long list can instead be an unacknowledged restoration.
    const { viewport, content } = edge.current;
    setAtBottom(settled && viewport > 0 && content > 0 && content <= viewport && linkReturn.offset <= NEAR_BOTTOM_OFFSET);
    cancelReturn.current?.();
    cancelReturn.current = undefined;
    refreshAnchor();
  }, [linkReturn, setAtBottom]);
  useLayoutEffect(() => {
    // A shorter transcript may never reach the saved offset. Allow the exact
    // row search to finish, but never extend this deadline on further resizes.
    const deadline = isFocused && linkReturn.away ? setTimeout(() => stopReturn(true), RETURN_LIMIT_MS) : undefined;
    return () => {
      clearTimeout(deadline);
      clearTimeout(settleReturn.current);
      measuredOffset.current = 0;
      cancelReturn.current?.();
      cancelReturn.current = undefined;
    };
  }, [isFocused, linkReturn, stopReturn]);
  const confirmReturn = () => {
    clearTimeout(settleReturn.current);
    settleReturn.current = setTimeout(() => stopReturn(true), RETURN_LAYOUT_QUIET_MS);
  };
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [dismissComposerToken, setDismissComposerToken] = useState(0);
  const [composerHeight, setComposerHeight] = useState(82);
  // The inverted list grows down when the working controls disappear.
  // Reserve only their measured space until the reader returns to the end.
  const [dockHeight, setDockHeight] = useState(0);
  const statusRow = React.useContext(ComposerStatusRow);
  useLayoutEffect(() => {
    if (!working && isAtBottom && !isDragging) setDockHeight(0);
  }, [working, isAtBottom, isDragging]);
  const composerInset = keyboardHeight > 0
    ? COMPOSER_KEYBOARD_BOTTOM_INSET
    : COMPOSER_CLOSED_BOTTOM_INSET;
  const dismissComposer = () => {
    setDismissComposerToken((current) => current + 1);
    Keyboard.dismiss();
  };
  useEffect(() => {
    if (!isFocused) return;
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const onShow = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(Math.max(0, event.endCoordinates.height));
    });
    const onHide = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, [isFocused]);
  return (
    <View style={styles.screenContent} onTouchStart={() => stopReturn()} testID={inspecting ? 'thread-status-source-reader' : undefined}>
      <ImageViewerModal gallery={visibleGallery} onClose={() => setViewerGallery(null)} />
      <View style={styles.sessionBody}>
        {placeholderShown ? (
          <View style={[styles.transcript, {marginBottom: composerHeight + keyboardHeight}]}>
            {renderPlaceholder!()}
            {newerSpinner}
            {threadDeck && cards}
          </View>
        ) : (
          <ReadingHistory.Provider value={!isAtBottom || isDragging}>
          <SummaryScrollContext.Provider value={summaryScroll}>
          <TranscriptSelectionHost
            style={styles.transcript}
            clearRequest={extendedSelection.clearRequest}
            onExtendedSelection={extendedSelection.onExtendedSelection}
            onExtendedSelectionCopy={extendedSelection.onExtendedSelectionCopy}
          >
          <FlatList
            ref={transcriptRef}
            testID="transcript-list"
            CellRendererComponent={readingCell}
            style={[styles.transcript, { marginBottom: !readOnly ? composerHeight + keyboardHeight : 0 }]}
            data={transcriptData}
            keyExtractor={(item) => item.id}
            renderItem={renderTranscriptItem}
            onScrollToIndexFailed={({ index, averageItemLength, highestMeasuredFrameIndex }) => {
              if (sourceAdapter.onIndexFailure(highestMeasuredFrameIndex)) return;
              transcriptRef.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
            }}
            // The room above the oldest row lets a short chat hold an opened bubble's top.
            // The exact source reader holds a bubble's top too, without the ordinary footer.
            ListFooterComponent={<>{inspecting ? null : transcriptFooter}<View testID="summary-spacer" style={{ height: summarySpacer }} /></>}
            ListHeaderComponent={inspecting ? null : cards || newerSpinner ? <>{newerSpinner}{bottomContent}{cards}</> : bottomContent}
            inverted
            keyboardShouldPersistTaps="always"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            // React Native lets the list take a touch from a button on any scroll event, also on the move that
            // an arrival makes. The tap is then lost. Only a drag may take it, from its first scroll event on:
            // a quick flick is over before the next render.
            disableScrollViewPanResponder
            onScrollShouldSetResponderCapture={() => scroll.phase.current === 'drag'}
            ListHeaderComponentStyle={styles.transcriptEnd}
            contentContainerStyle={paged ? styles.pagedTranscriptContent : styles.transcriptContent}
            // Anchored ONLY while the user is scrolled up. The list is inverted, so a new
            // row is data index 0 at content-layout y=0 and grows the content at its
            // START — exactly what position maintenance holds still. Scrolled up that is
            // the point (an incoming message must not yank the viewport). Pinned to the
            // bottom it is the bug: the list bumps contentOffset by the new row's height,
            // undoing the follow after layout, leaving the row off-screen and raising the
            // scroll-to-bottom arrow the user never asked for. Un-anchored, an inverted
            // list follows new content for free.
            //
            // Reads the REF, not `isAtBottom` state, and deliberately so. Native position
            // maintenance captures its anchor child before mounting new children, so the
            // prop must already be correct in the very commit that mounts a new row. The
            // ref flips synchronously inside onScroll; the state trails it by a commit. If
            // a scroll-up and a websocket append land in the SAME commit, a state-driven
            // prop would still read "at bottom", no anchor would be captured, and the
            // append would yank the viewport the user just scrolled — contract point 4.
            // The state is still what re-renders us (it drives the pill below), so the ref
            // read here always lands on a render the state change also schedules.
            onLayout={event => {
              measureEarlier(undefined, undefined, event.nativeEvent.layout.height);
              summaryScroll.resized(event.nativeEvent.layout.height);
              scroll.cardLayout('viewport', event.nativeEvent.layout.height);
            }}
            maintainVisibleContentPosition={isAtBottomRef.current || linkReturn.away ? undefined : TRANSCRIPT_BOTTOM_ANCHOR}
            onContentSizeChange={(_width, height) => {
              measureEarlier(undefined, height);
              summaryScroll.contentResized(height);
              const position = linkReturn;
              const back = beforeCard.current;
              if (back?.closed) {
                beforeCard.current = null;
                setAtBottom(false);
                transcriptRef.current?.scrollToOffset({ offset: Math.max(0, height - back.above - edge.current.viewport), animated: false });
                return;
              }
              if (position.away) clearTimeout(settleReturn.current);
              if (position.away && (height <= 0 || cancelReturn.current)) return;
              if (isFocused && position.away && transcriptData.length) {
                const {offset, anchor} = position;
                const index = anchor?.id ? transcriptData.findIndex(row => row.id === anchor.id && !row.linkedHome) : -1;
                if (anchor?.id && index < 0 && loadedEarlierRemaining) return;
                const restoreOffset = () => {
                  if (Math.abs(measuredOffset.current - offset) <= NEAR_BOTTOM_OFFSET) return confirmReturn();
                  transcriptRef.current?.scrollToOffset({offset, animated: false});
                };
                // The inverted list remounts after a push. Newer rows move the
                // previous visible message even when the saved offset is valid.
                if (anchor?.id && index >= 0 && (index !== anchor.index || anchor.inset !== undefined)) {
                  cancelReturn.current = sourceAdapter.restoreReading(anchor.id, visibleOffset => {
                    cancelReturn.current = undefined;
                    if (visibleOffset === null) { position.anchor = null; restoreOffset(); }
                    else { position.offset = visibleOffset; confirmReturn(); }
                  }, anchor.inset);
                } else restoreOffset();
              } else if (followingBottom(isAtBottomRef, gestureRef) && !loadingEarlier) {
                transcriptRef.current?.scrollToOffset({ offset: 0, animated: false });
              }
            }}
            onTouchStart={event => {
              stopReturn();
              summaryScroll.cancel();
              scroll.interrupt();
              scroll.fingers.current = event?.nativeEvent?.touches?.length ?? 1;
              reader.touchStarted(scroll.fingers.current);
              onTouch?.();
            }}
            onTouchEnd={event => finishTouch(event.nativeEvent?.touches?.length ?? 0)}
            onTouchCancel={() => finishTouch(0)}
            onScrollBeginDrag={event => {
              scroll.interrupt();
              const y = Math.max(0, event?.nativeEvent?.contentOffset?.y ?? measuredOffset.current);
              const content = event?.nativeEvent?.contentSize?.height ?? edge.current.content;
              const viewport = event?.nativeEvent?.layoutMeasurement?.height ?? edge.current.viewport;
              scroll.earlierFrom.current = { y, gap: content && viewport ? content - viewport - y : null };
              summaryScroll.cancel();
              sourceAdapter.cancelPending();
              beforeCard.current = null;
              scroll.phase.current = 'drag';
              reader.dragStarted();
              stopReturn();
              setIsDragging(true); onDrag?.(true);
              dismissComposer();
            }}
            onScroll={(event) => {
              // iOS can report negative offsets during a resize or bounce.
              // Never reuse that overscroll as a destination for Back to reply.
              checkNewest(event.nativeEvent.contentOffset.y);
              const y = Math.max(0, event.nativeEvent.contentOffset.y);
              const previous = measuredOffset.current;
              const content = event.nativeEvent.contentSize?.height;
              const viewport = event.nativeEvent.layoutMeasurement?.height;
              measureEarlier(y, content, viewport);
              measuredOffset.current = y;
              // A remounted list can clamp to zero until the labels have height.
              // While restoring, keep bottom follow off until landing or cancellation.
              const position = linkReturn;
              if (isFocused && !position.away) position.offset = y;
              if (position.away && !cancelReturn.current) {
                clearTimeout(settleReturn.current);
                if (Math.abs(y - position.offset) <= NEAR_BOTTOM_OFFSET) confirmReturn();
              }
              // Rows that lose height, as when captions go, can bring the list here by itself. A position alone does
              // not start following: a gesture does, or a jump that arrives. Outside this handler so do a bubble that
              // lands here, the end of a return from a link or a source, and the end of any scroll the app commands.
              const atBottom = !position.away && y <= NEAR_BOTTOM_OFFSET
                && (isAtBottomRef.current || scroll.phase.current !== null || jumpRef.current);
              if (atBottom) jumpRef.current = false;
              setAtBottom(atBottom);
              reader.moved(y);
              sourceAdapter.onOffset(y, atBottom); onOffset?.(y, atBottom);
              summaryScroll.emit();

              // Use the current native geometry. A layout notification, link return or
              // programmatic animation cannot request history on its own.
              const from = scroll.earlierFrom.current;
              if (!from || !scroll.phase.current || !(viewport > 0 && content > viewport)) return;
              // An arrival can increase both content height and native offset. Compare
              // consecutive scroll samples, even if a size callback ran between them.
              const gap = content - viewport - y;
              const approaching = from.gap === null || gap < from.gap;
              from.gap = gap;
              if (approaching && y > Math.max(previous, from.y, NEAR_BOTTOM_OFFSET) && gap <= viewport / 2
                  && isFocused && ready && !position.away && !inspecting && transcriptData.length
                  && dragEarlier && !loadingEarlier) {
                scroll.earlierFrom.current = null;
                dragEarlier();
              }
            }}
            onViewableItemsChanged={onViewableItemsChanged}
            viewabilityConfig={viewabilityConfig}
            viewabilityConfigCallbackPairs={viewabilityConfigCallbackPairs}
            scrollEventThrottle={32}
            onScrollEndDrag={event => endGesture(event, 'drag')}
            onMomentumScrollBegin={event => {
              clearTimeout(scroll.handoff.current);
              scroll.handoff.current = undefined;
              scroll.phase.current = 'momentum';
              gestureRef.current = true;
              reader.runOutStarted();
              checkNewest(event?.nativeEvent?.contentOffset?.y);
            }}
            onMomentumScrollEnd={event => endGesture(event, 'momentum')}
            // A tap on the status bar is the reader's own way to the newest message, and sends no drag.
            onScrollToTop={event => { beforeCard.current = null; sourceAdapter.cancelPending(); endGesture(event, 'top'); }}
            maxToRenderPerBatch={TRANSCRIPT_RENDER_BATCH_ROWS}
            initialNumToRender={INITIAL_RENDERED_TRANSCRIPT_ROWS}
            windowSize={Platform.OS === 'ios' ? 21 : 3}
            // On iOS the position keeper indexes the attached native children.
            // Detaching them again inside the virtualized window can change which
            // row that index denotes during a drag. Keep the window attached.
            removeClippedSubviews={Platform.OS !== 'ios'}
          />
          </TranscriptSelectionHost>
          </SummaryScrollContext.Provider>
          </ReadingHistory.Provider>
        )}
        {streamId && <CopyConfirmationToast streamId={streamId} targetId={copiedTargetId} />}
        {stripShown ? (
          // One-tap scroll-to-bottom shown whenever the user has scrolled up.
          // When new messages have arrived while scrolled up, it also shows a
          // minimal unread count; otherwise it is just the jump-to-latest arrow.
          // The strip hides the text behind the button. Only the button takes touches.
          // A list without a composer has text down to its edge. There the strip goes on to it, below the button.
          <View
            style={[styles.newMessagesStrip, { backgroundColor: chrome.header, bottom: composerHeight + keyboardHeight },
              readOnly && { bottom: 0, paddingBottom: insets.bottom + 8 }]}
            pointerEvents="box-none"
            onLayout={event => summaryScroll.cover(event.nativeEvent.layout.height)}
            testID="new-messages-strip"
          >
            <Pressable
              style={styles.newMessagesPill}
              onPress={() => {
                stopReturn();
                summaryScroll.cancel();
                onLatest?.();
                scroll.jumpToLatest();
              }}
              accessibilityLabel={newCount > 0
                ? `Scroll to ${newCount} new message${newCount === 1 ? '' : 's'}`
                : 'Scroll to latest messages'}
              accessibilityRole="button"
              testID="new-messages-pill"
            >
              <FontAwesome name="arrow-down" size={11} color={chrome.accent} />
              {newCount > 0 ? (
                <Text
                  {...NON_SELECTABLE_TEXT}
                  style={[styles.newMessagesPillText, { color: chrome.accent }]}
                  testID="new-messages-count"
                >
                  {newCount} new message{newCount === 1 ? '' : 's'}
                </Text>
              ) : null}
            </Pressable>
          </View>
        ) : null}
      </View>
      {composer ? <View
        style={[styles.composerWrap, { bottom: keyboardHeight, paddingBottom: composerInset }, inspecting && { display: 'none' }]}
        accessibilityElementsHidden={inspecting} importantForAccessibility={inspecting ? 'no-hide-descendants' : 'auto'}
        testID="composer-wrap"
        collapsable={false}
        onLayout={(event) => {
          const nextHeight = Math.ceil(event.nativeEvent.layout.height);
          setComposerHeight((current) => (Math.abs(current - nextHeight) > 1 ? nextHeight : current));
        }}
      >
        {!threadDeck && questions && <QuestionFab {...questions} accent={chrome.accent} />}
        {statusRow ? <View onLayout={event => setDockHeight(event.nativeEvent.layout.height)}>{statusRow}</View>
          : working ? <WorkingIndicatorRow key={working.workingIdentity} chrome={chrome} {...working}
          onHeight={setDockHeight} /> : (!isAtBottom || isDragging) && dockHeight > 0
            ? <View pointerEvents="none" testID="held-work-space" style={{height: dockHeight}} /> : null}
        {children}
        <ComposerBar key={composer.registration?.addressed ? registeredDraftKey(composer.registration) : composer.threadVoiceDestination?.threadId ?? composer.streamId} {...composer} onFocus={() => { extendedSelection.clear(); composer.onFocus?.(); }} chrome={chrome} dismissToken={dismissComposerToken} />
      </View> : null}
    </View>
  );
}

export function ChatMessageRow({ expanded, notice, statusMarkers, laneColor, filings, onOpenFiling, sourceHighlighted, shown, ...props }: React.ComponentProps<typeof TranscriptRowWithFetchedAttachments> & { expanded?: boolean; notice?: string; statusMarkers?: readonly ChatMarker[]; laneColor?: string; filings?: RowFilings; onOpenFiling?: (target: FilingTarget) => void; sourceHighlighted?: boolean;
  /** What the saved picture showed at this row and the service has not answered about yet. It keeps its place, as a picture. */ shown?: SavedRowParts }) {
  // Saved facts read as lines after their source message.
  const lines = statusMarkers?.filter(entry => entry.kind === 'check' || entry.kind === 'held' || threadFactLabel(entry));
  const content = <TranscriptRowWithFetchedAttachments {...props} />;
  const waiting = React.useContext(WaitingForAgent);
  return (
    <View style={[styles.machineGroup, expanded && styles.harnessExpandedRow,
      sourceHighlighted && { borderColor: props.chrome.accent, borderWidth: 1, borderRadius: 5 }]}
      testID={sourceHighlighted ? 'thread-status-source-highlight' : `transcript-row-${props.item.id}`}>
      {!!filings?.above && !!onOpenFiling && <ThreadFilingCards cards={filings.above} onOpen={onOpenFiling} />}
      {!filings?.above && !!shown?.filings?.above && <StillFilingCards cards={shown.filings.above} />}
      <RowTimestamp label={props.item.timestampLabel ?? ''} />
      {!notice && <RowTimestamp label={shown?.notice ?? ''} />}
      {notice ? <Text {...NON_SELECTABLE_TEXT} testID={notice === OVERDUE ? `check-in-${props.item.id}` : undefined}
        style={styles.machineTimestamp}>{notice}</Text> : null}
      {props.item.threadOrigin ? <ThreadOriginRow origin={props.item.threadOrigin} messageId={props.item.messageId} duty={props.item.duty} shownReply={shown?.reply}>{content}</ThreadOriginRow> : content}
      {waiting && props.item.isUser && waiting.requests.has((props.item as ThreadRow).threadRequestId ?? '')
        ? <Text {...NON_SELECTABLE_TEXT} style={[styles.machineTimestamp, styles.waitingForAgent]}>Waiting for {waiting.name}</Text> : null}
      {lines?.map(entry => <ThreadEventLine key={markerKey(entry)}
        entry={entry} color={laneColor ?? props.chrome.accent} words={props.item.text} />)}
      {!lines?.length && !!shown?.lines && <View pointerEvents="none"><StillEventLines lines={shown.lines} color={laneColor ?? props.chrome.accent} /></View>}
      {!!filings?.below && !!onOpenFiling && <ThreadFilingCards cards={filings.below} onOpen={onOpenFiling} />}
      {!filings?.below && !!shown?.filings?.below && <StillFilingCards cards={shown.filings.below} />}
    </View>
  );
}

function ThreadEventLine({ entry, color, words }: { entry: ChatMarker; color: string; words: string }) {
  const { row, hold, settle } = useHeldTop();
  const held = entry.kind === 'held';
  return <View ref={row} onLayout={event => {
    if (!held) entry.size.height = event.nativeEvent.layout.height;
    settle();
  }} collapsable={false} style={[styles.eventLine, held && { height: entry.size.height }]}
    testID={held ? 'thread-event-space' : `thread-event-line-${entry.sequence}`}>
    {entry.kind === 'held' ? null : <RecordRow entry={entry} color={color} line={{ words, hold }} />}
  </View>;
}

/** The lines under a saved message, in the place and form of the live ones. */
export function StillEventLines({ lines, color }: { lines: readonly SavedLine[]; color: string }) {
  return <>{lines.map(line => <View key={line.key} style={styles.eventLine} testID={`thread-event-line-${line.key}`}><FactLine line={line} color={color} /></View>)}</>;
}

function RestoredPhoto({ image, index }: { image: NonNullable<ThreadMedia['attachments']>[number]; index: number }) {
  const [uri, setUri] = useState<string>();
  useEffect(() => {
    let active = true;
    void resolveImageAttachment(image).then(value => { if (active) setUri(value); }).catch(() => {});
    return () => { active = false; };
  }, [image]);
  return uri ? <Image source={{uri}} style={styles.attachmentThumb} /> : <Text style={{color: P.text}}>Photo {index+1}</Text>;
}

type RecordDraft = {
  value: string;
  edit?: (text: string) => void;
  send: RecordSend;
  media?: ThreadMediaDraft;
  setPreview?: (row?: ThreadMessageView) => void;
};
type DraftCheck = (purpose?: 'destination') => boolean;
type Send = (text: string, attachments?: ChatAttachment[], thumbs?: RenderAttachment[], upload?: StagedUpload,
  onAdmitted?: () => void, current?: DraftCheck, submitted?: string) => Promise<void>;
const claimedRecords = new Set<string>();

// The outboxes have different admission boundaries. Stream photos are durable
// before upload. Record photos claim their original draft after upload.
function useChatDraft(streamId?: string, record?: RecordDraft, send?: Send) {
  const [value, edit] = useComposerDraft(streamId);
  const media = record?.media;
  const staging = useStagedAttachments(media?.stagingKey ?? streamId, !!media?.stagingKey);
  const [selected, setSelected, selection] = staging;
  const submit = async (admitted: () => void, cancelled: () => boolean, saved?: () => void, destination?: VideoDestination) => {
    const revision = streamId ? draftRevision(streamId) : 0;
    const epoch = stagingGeneration();
    const current = () => epoch === stagingGeneration() && (!streamId || draftRevision(streamId) === revision)
      && media?.currentRevision() === media?.revision && selection() === selected;
    if (!current() || (streamId && draftText(streamId) !== value)) return;
    const claim = !record && streamId ? submitSelection(streamId, revision, selected) : undefined;
    if (!record && streamId && !claim) return;
    const assets = claim?.assets ?? selected;
    if (assets.some(asset => asset.video)) {
      const key = record && JSON.stringify([epoch, media?.stagingKey, assets[0]?.uri]);
      if (key && claimedRecords.has(key)) return;
      if (key) claimedRecords.add(key);
      try {
        const video = assets[0]?.video;
        if (assets.length !== 1 || !video || media?.saved?.attachments?.length || media?.saved?.voice) return;
        if (cancelled() || !destination) return;
        const caption = claim?.ownsWords === false ? '' : record?.value ?? value;
        await sendVideo(video, caption, () => {
          claim?.release();
          saved?.();
          if (current() && claim?.ownsWords !== false) {
            if (streamId) takeTypedDraft(streamId);
            else if (typeof media?.revision === 'string') media.take?.(media.revision);
            admitted();
          }
          if (epoch === stagingGeneration()) setSelected(now => now.filter(asset => !assets.includes(asset)));
          // The saved message has its own copy.
          for (const asset of assets) void releaseRecording(asset, true);
        }, typeof media?.revision === 'string' ? media.revision || undefined : undefined, destination);
      } finally { if (key) claimedRecords.delete(key); claim?.release(); }
      return;
    }
    // A document's row carries no local path; only photos keep their thumb.
    const thumbs = assets.map((asset) => isDocumentAsset(asset) ? {uri: ''} : {uri: asset.uri, width: asset.width ?? undefined, height: asset.height ?? undefined});
    const optimistic = assets.length ? optimisticAttachmentsForStaged(assets) : undefined;
    if (!record) {
      const text = claim?.ownsWords === false ? '' : value.trim();
      const sameWords = () => epoch === stagingGeneration() && (!streamId || draftRevision(streamId) === revision);
      // Only media still depends on the selected files and caption during validation.
      const authorized: DraftCheck = purpose => epoch === stagingGeneration()
        && (sameWords() || (purpose === 'destination' && (claim?.ownsWords === false || !!claim?.followed())))
        && assets.every(asset => selection().includes(asset));
      try {
        const submitted = streamId && send && text
          ? assets.length ? submitDraft(streamId, text) : savedDraftRevision(streamId) : undefined;
        await send?.(text, optimistic, assets.length ? thumbs : undefined, assets.length ? beginStagedUpload(assets) : undefined, () => {
          claim?.release();
          if (!assets.length) {
            if (streamId) takeTypedDraft(streamId); else edit('');
            admitted();
          } else if (claim?.ownsWords !== false && sameWords()) { edit(''); admitted(); }
          if (epoch === stagingGeneration() && assets.length) setSelected(now => now.filter(asset => !assets.includes(asset)));
          saved?.();
        }, authorized, submitted);
      } finally { claim?.release(); }
      return;
    }
    if (!assets.length) {
      const key = JSON.stringify([epoch, media?.stagingKey, media?.revision ?? record.value]);
      if (claimedRecords.has(key)) return;
      claimedRecords.add(key);
      try { await record.send(record.value, admitted, media?.saved); }
      finally { claimedRecords.delete(key); }
      return;
    }
    const scope = voiceTransportSnapshot();
    if (!scope.ready || !scope.credentialId || !scope.serverIdentity) throw new Error('Thread unavailable');
    const changed = () => {
      const now = voiceTransportSnapshot();
      return cancelled() || !current() || !now.ready || now.scopeGeneration !== scope.scopeGeneration
        || now.serverIdentity !== scope.serverIdentity || now.credentialId !== scope.credentialId;
    };
    const requestId = `thread-${uuid.v4()}`;
    record.setPreview?.({ id: inputKey(requestId), requestId, text: record.value, kind: 'input',
      author: 'You', localIntent: true, attachments: withRenderUris(optimistic, thumbs) });
    const uploaded = await uploadStagedAttachments(assets, {
      scope: {...scope, credentialId:scope.credentialId, serverIdentity:scope.serverIdentity}, isCancelled: changed,
    });
    if (changed()) return;
    if (uploaded.length !== assets.length) throw new Error('Unable to upload all photos.');
    return record.send(record.value, admitted, threadMedia({attachments: [...(media?.saved?.attachments ?? []), ...uploaded]}),
      {requestId, onPersisted: () => consumeStagedAttachments(staging)});
  };
  return {composer: record?.value ?? value, setComposer: record?.edit ?? edit, staging, submit};
}

/**
 * The text field as the live chat draws it, for the saved picture of a chat: nothing can be touched,
 * focused or read out. A direct chat passes its stream and shows its own draft. The draft of a thread
 * is not under a stream, so a thread passes none.
 */
export function StillComposer({ streamId, chrome, onHeight }: { streamId?: string; chrome: HostChrome; /** A long draft, a photo or a waiting video makes it higher than an empty field. */ onHeight: (height: number) => void }) {
  const nothing = () => undefined;
  return <View testID="saved-composer" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    onLayout={event => { const { height } = event.nativeEvent.layout; if (height > 0) onHeight(height); }}
    style={[styles.composerWrap, { paddingBottom: COMPOSER_CLOSED_BOTTOM_INSET }]}>
    <ComposerBar streamId={streamId} conversationVisible={false} host="" chrome={chrome} disabled dismissToken={0} refocusToken={0}
      onFocus={nothing} onError={nothing} />
  </View>;
}

export function ComposerBar({
  record, registration, threadVoiceDestination,
  streamId,
  voiceSurfaceId,
  conversationVisible = true,
  voiceOriginLabel,
  host,
  chrome,
  disabled,
  submissionDisabled = false,
  locked = false,
  dismissToken,
  refocusToken,
  onFocus,
  onSend,
  onError,
  onRecording,
  secondTap,
  replyTo,
  offerDocuments = true,
}: {
  record?: RecordDraft;
  registration?: pentacleStreamRuntime.ChatRegistration;
  threadVoiceDestination?: ThreadVoiceDestination;
  streamId?: string;
  voiceSurfaceId?: string;
  conversationVisible?: boolean;
  voiceOriginLabel?: string;
  host: string;
  chrome: HostChrome;
  disabled: boolean;
  /** The reply label in the box is no longer valid: its words can only be sent, and their row then has Retry. */
  locked?: boolean;
  submissionDisabled?: boolean;
  dismissToken: number;
  refocusToken: number;
  onFocus: () => void;
  onSend?: Send;
  onError: (message: string) => void;
  onRecording?: (recordingId: string) => void;
  /** This press is the second half of a double tap that closed a reply label. */
  secondTap?: () => boolean;
  /** The assistant line a recording started here replies to. */
  replyTo?: string;
  /** False where the send path is not the durable outbox's (All Chats): Files stays images only. */
  offerDocuments?: boolean;
}) {
  const inputKey = registration ? registeredDraftKey(registration) : streamId;
  const {composer, setComposer, staging, submit} = useChatDraft(inputKey, record, onSend);
  const mediaDraft = record?.media;
  const opening = !!record && !threadVoiceDestination;
  const focused = useIsFocused();
  const voiceSessions = getPentacleStreamState?.()?.sessions ?? [];
  const visibleVoiceSession = voiceSessions.find(session => session.stream_id === streamId);
  const voiceDestinationId = opening ? OPENING_VOICE_ID : threadVoiceDestination?.threadId ?? streamId;
  const visibleVoiceTitle = record ? chrome.title : streamId === ASSISTANT_STREAM_ID ? selectAssistantIdentity({ sessions: voiceSessions }).name : visibleVoiceSession?.display_name || visibleVoiceSession?.title || 'Chat';
  const ownVoiceSurfaceId = useVoiceSurface({ page_id: voiceDestinationId === ASSISTANT_STREAM_ID ? 'assistant' : 'chat', title: visibleVoiceTitle, ...(voiceDestinationId === ASSISTANT_STREAM_ID ? {} : { entity_id: voiceDestinationId }) }, conversationVisible && !voiceSurfaceId && focused && !!voiceDestinationId, { chat: true });
  const surfaceId = voiceSurfaceId ?? ownVoiceSurfaceId;
  const voiceBarVisible = useVoiceBarVisible(surfaceId);
  const [composerSlotHeight, setComposerSlotHeight] = useState<number | null>(null);
  const [processRecording, setRecording] = useState<RecordingSnapshot | null>(() => voiceRecorder.snapshot());
  const recording = processRecording && voiceRecorder.isOwnedByCurrentScope(processRecording.recordingId) ? processRecording : null;
  const voiceBarOccupies = useVoiceBarOccupiesComposer(surfaceId);
  const [microphoneDenied, setMicrophoneDenied] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const voiceBusyRef = useRef(false);
  useEffect(() => voiceRecorder.subscribe(setRecording), []);
  const mediaEnabled = (!record || mediaDraft?.enabled) && focused && !disabled && !locked && !submissionDisabled;
  const voiceHidesComposer = voiceBarOccupies || !!recording;
  const voiceBarDocked = voiceBarVisible && !voiceHidesComposer;
  const [uploading, setUploading] = useState(false);
  const savedImages = mediaDraft?.saved?.attachments;
  const savedCount = savedImages?.length ?? 0;
  const [stagedAttachments, setStagedAttachments] = staging;
  const stagedVideo = stagedAttachments.some(asset => !!asset.video);
  const [retrySelection, setRetrySelection] = useState<typeof stagedAttachments>();
  // Waiting videos stay listed while their thread takes no new ones.
  const videoComposer: VideoDestination | undefined = registration?.addressed || replyTo || !offerDocuments ? undefined
    : registration ? {streamId:registration.streamId, thread:registration.threadId}
    : record ? threadVoiceDestination && {threadId:threadVoiceDestination.threadId}
    : streamId ? {streamId} : undefined;
  const videoDestination = record && (threadVoiceDestination?.closedDecision || !mediaDraft?.enabled) ? undefined : videoComposer;
  const mediaEpoch = useRef(0);
  useLayoutEffect(() => () => { mediaEpoch.current++; }, [mediaEnabled, mediaDraft?.target, mediaDraft?.revision, setStagedAttachments]);
  const [moreExpanded, setMoreExpanded] = useState(false);
  const [picking, beginPick] = useMakingAttachment(staging, mediaDraft?.stagingKey ?? inputKey, !!mediaDraft?.stagingKey);
  const mediaSending = useRef(false);
  // Shared by the composer mic, the header mic and the action itself: a voice message cannot carry a document.
  const captureBlocked = stagedVideo || !mediaEnabled || !voiceDestinationId || picking || uploading ||
    !!record && !!(stagedAttachments.length || savedCount || composer.trim()) || stagedAttachments.some(isDocumentAsset);
  const handleVoicePress = async () => {
    if (voiceBusyRef.current) return;
    voiceBusyRef.current = true;
    setVoiceBusy(true);
    try {
      if (voiceRecorder.isActive()) {
        await voiceRecorder.send();
      } else {
        const captureStreamId = record ? ASSISTANT_STREAM_ID : streamId;
        if (captureBlocked || !captureStreamId || mediaSending.current) return;
        setMicrophoneDenied(false);
        Keyboard.dismiss();
        setMoreExpanded(false);
        const origin = getPentacleStreamState().sessions.find(session => session.stream_id === captureStreamId);
        const transport = voiceTransportSnapshot();
        const capturedOrigin = transport.origins.find(session => session.stream_id === captureStreamId);
        if (!transport.ready || transport.authNeeded || !capturedOrigin?.session_generation || voiceOriginStatus(captureStreamId, capturedOrigin.session_generation) !== 'available') {
          onError('The original chat is not ready for recording. Check your connection and sign-in.');
          return;
        }
        const revision = record ? undefined : draftRevision(inputKey ?? captureStreamId);
        // The header mic can start while the visible words and files are being saved.
        const available = record ? undefined : unclaimedDraft(inputKey ?? captureStreamId, revision!, stagedAttachments);
        const capturedImages = available?.assets ?? stagedAttachments;
        const textPrefix = available?.ownsWords === false ? '' : composer.trim();
        const capturedEpoch = stagingGeneration();
        if (process.env.EXPO_PUBLIC_HARNESS === '1') require('../../../src/utils/m1Diagnostic').m1Diagnostic('recorder_start', { origin: 'composer_or_chat_delegation', stream_id: captureStreamId, operation_kind: 'voice_chat' });
        try { await voiceRecorder.start(captureStreamId, {
          originGeneration: capturedOrigin.session_generation,
          originLabel: record ? voiceOriginLabel ?? chrome.title : captureStreamId === ASSISTANT_STREAM_ID ? selectAssistantIdentity(getPentacleStreamState()).name : voiceOriginLabel || (origin?.title || origin?.display_name ? displayTitleForShell(origin) : 'Chat'),
          textPrefix,
          ...(textPrefix && {revision:savedDraftRevision(inputKey ?? captureStreamId)}),
          images: capturedImages.slice(),
          threadDestination: threadVoiceDestination, registration, replyToMessageId: replyTo,
          ...(opening && {opening: {linkedFrom: typeof mediaDraft?.target === 'string' ? mediaDraft.target : undefined}}),
        }, record ? undefined : () => {
          if (capturedEpoch !== stagingGeneration()) return;
          if (textPrefix) restoreDraft(inputKey ?? captureStreamId, revision!, '');
          if (capturedImages.length) setStagedAttachments(current => current.filter(asset => !capturedImages.includes(asset)));
        }); }
        finally {
          // A start that could not be saved keeps its recording, and Send can still follow.
          const id = voiceRecorder.snapshot()?.recordingId;
          if (id) onRecording?.(id);
        }
      }
    } catch (error) {
      if (error instanceof CaptureUnsupportedError) onError(error.message);
      else if (error instanceof PermissionDeniedError) setMicrophoneDenied(true);
      else onError(error instanceof Error && /storage|save|take_limit|origin|auth_needed/i.test(error.message) ? 'Could not safely save this recording. Check storage and the original signed-in chat.' : 'Could not record audio. Try again.');
    } finally { voiceBusyRef.current = false; setVoiceBusy(false); }
  };
  const inputRef = useRef<TextInputInstance | null>(null);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (!conversationVisible) {
      if (inputRef.current?.isFocused?.()) { restoreFocus.current = true; inputRef.current.blur(); }
    } else if (restoreFocus.current) {
      restoreFocus.current = false;
      if (focused) inputRef.current?.focus();
    }
  }, [conversationVisible, focused]);
  const inputEpochRef = useRef(0);
  const [inputEpoch, setInputEpoch] = useState(0);
  const retireInput = useCallback(() => {
    if (inputEpochRef.current !== inputEpoch) return;
    // A delayed IME commit cannot resurrect a submitted draft.
    setInputEpoch(++inputEpochRef.current);
    inputRef.current?.clear();
    Keyboard.dismiss();
    inputRef.current?.clear();
  }, [inputEpoch]);
  // The editor can reopen while the file is being copied. Retire the
  // mounted input only when the outbox owns its exact thread revision.
  useLayoutEffect(() => {
    const revision = mediaDraft?.revision;
    if (!stagedVideo || !threadVoiceDestination || !mediaDraft?.take || typeof revision !== 'string' || !revision) return;
    const refresh = () => {
      if (revision !== mediaDraft.currentRevision()) return;
      if (!outboxStore.snapshot().entries.some(row => row.kind === 'video' && row.target.kind === 'thread'
          && row.target.id === threadVoiceDestination.threadId && row.draftRevision === revision)) return;
      mediaDraft.take?.(revision);
      retireInput();
    };
    refresh();
    return outboxStore.subscribe(refresh);
  }, [stagedVideo, threadVoiceDestination, mediaDraft, retireInput]);
  useEffect(() => { if (voiceHidesComposer) inputRef.current?.blur(); }, [voiceHidesComposer]);
  useVoiceChatStart(conversationVisible ? surfaceId : undefined, handleVoicePress, voiceBusy || captureBlocked || mediaSending.current);

  useEffect(() => {
    inputRef.current?.blur();
  }, [dismissToken]);

  useEffect(() => {
    if (refocusToken > 0) {
      inputRef.current?.focus();
    }
  }, [refocusToken]);

  const pick = async (source: 'camera' | 'library' | 'files') => {
    if (stagedVideo || !mediaEnabled || picking || mediaSending.current) return;
    const remaining = MAX_CHAT_ATTACHMENTS - stagedAttachments.length - savedCount;
    if (remaining <= 0) return onError(`You can attach up to ${MAX_CHAT_ATTACHMENTS} photos.`);
    const epoch = mediaEpoch.current, scope = stagingGeneration();
    const making = beginPick();
    // A Files image is the picker's copy; it is released once compressed.
    let release: (() => Promise<void>) | undefined;
    // Documents only in a direct chat whose connection shows the ability now; a record, a registration or a reply is a thread.
    const documents = record || registration || replyTo ? 'thread' as const : offerDocuments && operatorDocumentsOffered() ? 'offered' as const : undefined;
    const documentsEpoch = operatorDocumentsEpoch();
    try {
      let picked: (ProcessedAsset | null)[];
      if (source === 'files') {
        // A document picker is told what the message has left, so it refuses before copying.
        const file = documents === 'offered'
          ? await pickImageFromFiles(documents, MESSAGE_MAX_BYTES - messageBytes(stagedAttachments)) : await pickImageFromFiles(documents);
        release = file?.release;
        picked = [file?.asset ?? null];
      } else {
        const offer = videoDestination && !stagedAttachments.length && !savedCount && !mediaDraft?.saved?.voice
          ? await videoOffer(videoDestination).catch(() => undefined) : undefined;
        if (scope !== stagingGeneration() || epoch !== mediaEpoch.current) return;
        picked = source === 'camera' ? [offer ? await captureImageFromCamera(offer) : await captureImageFromCamera()]
          : offer ? await pickImagesFromLibrary(remaining,offer) : await pickImagesFromLibrary(remaining);
        const asset = picked.find(item => item?.video);
        if (asset?.video) {
          // Words typed, a tab left or a connection renewed meanwhile do not touch it: it goes to the draft it was made for.
          const ours = recordingStays(asset.video.offer) && scope === stagingGeneration();
          if (!ours || making.staged().length) {
            void releaseRecording(asset);
            return onError(ours ? ONE_VIDEO : recordingRefusal(asset.video.offer));
          }
          const raw = asset.recording?.raw;
          making.stage([raw ? {...asset, recording:{kept:false}} : asset]);
          if (raw) void removeRecordingFile(raw);
          setMoreExpanded(false);
          return;
        }
      }
      const photos: ProcessedAsset[] = [];
      for (const asset of picked) {
        if (!asset) continue;
        if (isDocumentAsset(asset)) {
          // The connection the pick began on must still offer documents when Files returns.
          if (documents === 'offered' && operatorDocumentsOffered() && operatorDocumentsEpoch() === documentsEpoch) photos.push(asset);
          else { onError('Only images can be attached.'); await releaseStagedDocument(asset); }
          continue;
        }
        try { photos.push(await compressForUpload(asset)); }
        catch (error) {
          // A Files source that measured but will not decode is not an image.
          onError(error instanceof MediaTooLargeError ? 'That photo is too large to send.'
            : source === 'files' ? documents === 'offered' ? FILE_TYPE_REFUSED : 'Only images can be attached.'
            : 'Could not process that photo.');
        }
      }
      // Photos after compression plus documents: one message is at most 20 MiB, refused before staging.
      const tooLarge = photos.length ? messageLimitRefusal(stagedAttachments, photos) : undefined;
      if (tooLarge) onError(tooLarge);
      if (!tooLarge && photos.length && scope === stagingGeneration())
        making.stage(prev => prev.some(a => a.video) ? prev : [...prev, ...photos].slice(0, MAX_CHAT_ATTACHMENTS));
      // A document copy that is not staged is not kept.
      else await Promise.all(photos.map(releaseStagedDocument));
    } catch (error) {
      if (error instanceof ImageFileRefusedError && error.message === ONE_VIDEO) return;
      onError(error instanceof ImageFileRefusedError ? error.message
        : source === 'camera' ? 'Could not open the camera.'
        : source === 'files' ? 'Could not open Files.' : 'Could not open the photo library.');
    } finally { await release?.(); making.end(); }
  };

  const removeStagedAttachment = useCallback((index: number) => {
    setStagedAttachments((prev) => {
      const removed = prev[index];
      if (inputKey && removed && assetLeaving(inputKey, removed)) return prev;
      if (removed) { void releaseStagedDocument(removed); void releaseRecording(removed, true); }
      return prev.filter((_, i) => i !== index);
    });
  }, [inputKey, setStagedAttachments]);

  const collapseMore = useCallback(() => setMoreExpanded(false), []);
  const toggleMore = useCallback(() => setMoreExpanded(open => !open), []);
  const filesOffered = filesPickerOffered();
  const hasPhotos = !!(savedCount || stagedAttachments.length);
  const requiresMedia = hasPhotos || !!mediaDraft?.saved?.voice;
  const mediaBusy = picking || uploading || voiceBusy;
  const plusDisabled = stagedVideo || !mediaEnabled || mediaBusy || !!mediaDraft?.saved?.voice;
  // A voice message cannot carry a document.
  const micDisabled = stagedVideo || mediaBusy || voiceHidesComposer || !voiceDestinationId || !mediaEnabled || (!!record && hasPhotos)
    || stagedAttachments.some(isDocumentAsset);
  // A chat takes a message at any time. Its row says Sending until the connection and the agent are there.
  const sendInactive = (!composer.trim() && !hasPhotos) || disabled || (locked && requiresMedia) || voiceHidesComposer || mediaBusy
    || (!!record && (submissionDisabled || (!mediaEnabled && requiresMedia)));
  const handleSend = async () => {
    if (sendInactive || voiceBusyRef.current || inputEpoch !== inputEpochRef.current || secondTap?.()) return;
    if (mediaSending.current) return;
    // A thread takes images only: a document staged elsewhere is refused before anything is admitted.
    if ((record || registration || replyTo) && stagedAttachments.some(isDocumentAsset)) return onError(THREAD_DOCUMENT_REFUSED);
    if (!offerDocuments && stagedAttachments.some(isDocumentAsset)) return onError('Only images can be attached.');
    const ownsMedia = stagedVideo || (!!record && (requiresMedia || opening));
    if (ownsMedia) mediaSending.current = true;
    // An admitted send may still be awaiting its receipt when the next upload begins.
    let released = false;
    const release = () => {
      if (released || !ownsMedia) return;
      released = true;
      mediaSending.current = false;
      record?.setPreview?.();
      setUploading(false);
    };
    const epoch = mediaEpoch.current;
    if (stagedVideo) setRetrySelection(undefined);
    if ((record || stagedVideo) && stagedAttachments.length) setUploading(true);
    try {
      await submit(() => {
        if (inputEpochRef.current !== inputEpoch) return;
        release();
        retireInput();
      }, () => mediaEpoch.current !== epoch, release, videoDestination);
    } catch (error) {
      // A local save failed. Keep this selection and the editable caption together.
      if (!stagedVideo) onError(error instanceof Error ? error.message : `Failed to send message to ${host}`);
      else if (error instanceof Error && (error.message === VIDEO_FORMAT || error.message.startsWith('This video is ')))
        onError(error.message);
      else if (!released && epoch === mediaEpoch.current) setRetrySelection(stagedAttachments);
    }
    finally { release(); }
  };

  // Measure the real draft layout even on a cold chat handoff. The retained
  // layout is inert and inaccessible while the single bar occupies its slot;
  // multiline/attachment heights never fall back to a guessed recording height.
  return (
    <View
      style={[styles.composerShell, voiceHidesComposer && composerSlotHeight !== null ? { height: composerSlotHeight } : null]}
      testID="composer-bar"
      accessibilityLabel="Message composer"
      accessible={false}
      collapsable={false}
    >
      {voiceBarDocked ? <View style={styles.voiceDock}><GlobalVoiceBar anchored docked surfaceId={surfaceId} /></View> : null}
      <View testID="composer-draft-layout" pointerEvents={voiceHidesComposer ? 'none' : 'auto'}
        accessibilityElementsHidden={voiceHidesComposer} importantForAccessibility={voiceHidesComposer ? 'no-hide-descendants' : 'auto'}
        style={voiceHidesComposer ? { opacity: 0 } : undefined}
        onLayout={(event) => { const height = event.nativeEvent.layout.height; if (height > 0) setComposerSlotHeight(height); }}>
      {videoComposer && <VideoSendRows destination={videoComposer} accent={chrome.accent} />}
      {savedImages?.length ? <View style={styles.attachmentStrip}>
        {savedImages.map((image, index) => <View key={image.key + index} style={styles.attachmentThumbWrap}>
          <RestoredPhoto image={image} index={index} />
          <Pressable accessibilityRole="button" accessibilityLabel="Remove saved photo" hitSlop={8}
            disabled={mediaBusy || submissionDisabled} onPress={() => mediaDraft?.remove(index)} style={styles.attachmentRemove}>
            <FontAwesome name="close" size={11} color={Tokens.palette.onMedia} />
          </Pressable>
        </View>)}
      </View> : null}
      {stagedAttachments.length ? (
        // A1: in-draft preview strip — each staged photo with a per-photo remove
        // affordance. The user can keep typing in the composer-input alongside.
        <View style={styles.attachmentStrip} testID="composer-attachment-strip">
          {stagedAttachments.map((asset, index) => (
            <View key={`${asset.uri}-${index}`} style={styles.attachmentThumbWrap}>
              {asset.video || isDocumentAsset(asset) ? (
                <View style={styles.attachmentFileChip} testID={`composer-attachment-file-${index}`}
                  accessibilityLabel={`${asset.fileName}, ${formatFileSize(asset.bytes)}`}>
                  <FontAwesome name={asset.video ? 'film' : 'file-o'} size={14} color={Tokens.palette.attachmentText} />
                  <View style={styles.attachmentFileText}>
                    <Text numberOfLines={1} style={styles.attachmentFileName}>{asset.fileName}</Text>
                    {asset.video && uploading ? <View style={styles.userSendStatusRow}>
                      <SendingIndicator /><Text style={styles.attachmentFileSize}>Sending</Text>
                    </View> : asset.video && retrySelection === stagedAttachments ? (
                      <Pressable accessibilityRole="button" accessibilityLabel="Retry sending" onPress={handleSend}>
                        <Text style={styles.attachmentFileSize}>Retry</Text>
                      </Pressable>
                    ) : <Text style={styles.attachmentFileSize}>{asset.video ? videoDetails(asset.video.file) : formatFileSize(asset.bytes)}</Text>}
                  </View>
                </View>
              ) : <Image
                source={{ uri: asset.uri }}
                style={styles.attachmentThumb}
                testID={`composer-attachment-thumb-${index}`}
              />}
              <Pressable
                testID={`composer-attachment-remove-${index}`}
                accessibilityLabel={asset.video ? 'Cancel and delete' : isDocumentAsset(asset) ? 'Remove file' : 'Remove photo'}
                accessibilityRole="button"
                disabled={mediaBusy || submissionDisabled || (!!inputKey && assetLeaving(inputKey, asset))}
                onPress={() => removeStagedAttachment(index)}
                style={styles.attachmentRemove}
                hitSlop={8}
              >
                <FontAwesome name="close" size={11} color={Tokens.palette.onMedia} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      {microphoneDenied ? <View testID="voice-permission-recovery" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ color: P.muted }}>Microphone permission is denied.</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Open Settings" onPress={() => { void Linking.openSettings().catch(() => onError('Could not open Settings.')); }}>
          <Text style={{ color: chrome.accent }}>Open Settings</Text>
        </Pressable>
      </View> : null}
      <View
        testID="composer-capsule"
        collapsable={false}
        style={[
          styles.composerCapsule,
          {
            borderColor: `${chrome.accent}54`,
            shadowColor: chrome.accent,
          },
        ]}
      >
        <View
          pointerEvents="none"
          testID="composer-capsule-hairline"
          style={[StyleSheet.absoluteFill, styles.composerCapsuleHairline, { borderColor: `${chrome.accent}0f` }]}
        />
        <View style={[styles.composerBar, moreExpanded ? filesOffered ? styles.composerBarExpandedFiles : styles.composerBarExpanded : null]}>
        {moreExpanded ? (
          // Tap-away: catches presses on the bar background (the gaps not
          // covered by the input or the on-top action buttons) and collapses
          // the menu. First child ⇒ lowest in the sibling stack, so the input
          // and buttons rendered after it stay hittable.
          <Pressable
            testID="composer-tap-away"
            accessibilityLabel="Dismiss attachment menu"
            accessibilityRole="button"
            onPress={collapseMore}
            style={styles.composerTapAway}
          />
        ) : null}
        <TextInput
          key={inputEpoch}
          testID="composer-input"
          accessibilityLabel={opening ? 'First message' : 'Message input'}
          ref={inputRef}
          style={styles.composerInput}
          value={composer}
          onChangeText={(text) => {
            if (inputEpoch !== inputEpochRef.current) return;
            if (moreExpanded) {
              collapseMore();
            }
            setComposer(text);
          }}
          placeholder=""
          placeholderTextColor={P.muted}
          multiline
          textAlignVertical="center"
          keyboardAppearance={getActiveTheme().scheme}
          editable={!disabled && !locked && !voiceHidesComposer}
          returnKeyType="default"
          blurOnSubmit={false}
          onFocus={() => {
            collapseMore();
            onFocus();
          }}
          onPressIn={collapseMore}
        />
        {picking ? (
          <View testID="composer-picker-progress" accessibilityRole="progressbar" style={styles.plusButton}>
            <Spinner size={18} />
          </View>
        ) : !moreExpanded ? (
          <Pressable
            testID="composer-plus-button"
            accessibilityLabel="More actions"
            accessibilityRole="button"
            disabled={plusDisabled}
            accessibilityState={{ expanded: moreExpanded, disabled: plusDisabled }}
            onPress={toggleMore}
            style={styles.plusButton}
            hitSlop={8}
          >
            <Svg width={18} height={18} viewBox="0 0 24 24">
              <Path
                d="M12 5v14M5 12h14"
                fill="none"
                stroke={Tokens.palette.green}
                strokeWidth={2}
                strokeLinecap="round"
              />
            </Svg>
          </Pressable>
        ) : null}
        {moreExpanded ? (
          <Pressable
            testID="composer-camera-button"
            accessibilityLabel="Take photo"
            accessibilityRole="button"
            onPress={() => {
              collapseMore();
              void pick('camera');
            }}
            style={styles.cameraButton}
            hitSlop={8}
          >
            <Svg width={18} height={18} viewBox="0 0 24 24">
              <Path
                d="M4 8h3l1.5-2h7L17 8h3v11H4z"
                fill="none"
                stroke={Tokens.palette.green}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <Circle cx={12} cy={13} r={3} fill="none" stroke={Tokens.palette.green} strokeWidth={2} />
            </Svg>
          </Pressable>
        ) : null}
        {moreExpanded ? (
          <Pressable
            testID="composer-photo-button"
            accessibilityLabel="Choose photo"
            accessibilityRole="button"
            onPress={() => {
              collapseMore();
              void pick('library');
            }}
            style={styles.photoButton}
            hitSlop={8}
          >
            <Svg width={18} height={18} viewBox="0 0 24 24">
              <Path
                d="M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5"
                fill="none"
                stroke={Tokens.palette.green}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <Circle cx={9} cy={9} r={1.5} fill="none" stroke={Tokens.palette.green} strokeWidth={2} />
            </Svg>
          </Pressable>
        ) : null}
        {moreExpanded && filesOffered ? (
          <Pressable
            testID="composer-file-button"
            accessibilityLabel="Choose file"
            accessibilityRole="button"
            onPress={() => {
              collapseMore();
              void pick('files');
            }}
            style={styles.fileButton}
            hitSlop={8}
          >
            <Svg width={18} height={18} viewBox="0 0 24 24">
              <Path
                d="M6 3h8l4 4v14H6zM14 3v4h4"
                fill="none"
                stroke={Tokens.palette.green}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </Svg>
          </Pressable>
        ) : null}
        {(!composer.trim() || hasPhotos) ? (
          <Pressable testID="composer-mic-button" accessibilityRole="button" accessibilityLabel="Voice mode" accessibilityState={{ disabled: micDisabled }} disabled={micDisabled} onPress={() => { if (process.env.EXPO_PUBLIC_HARNESS === '1') require('../../../src/utils/m1Diagnostic').m1Diagnostic('voice_press', { origin: 'composer', stream_id: streamId }); if (!secondTap?.()) void handleVoicePress(); }} style={[styles.sendButton, hasPhotos && { right: 50 }]} hitSlop={8}>
            <VoiceRecordFace recording={false} />
          </Pressable>
        ) : null}
        {(composer.trim() || hasPhotos) ? <Pressable
          testID="composer-send-button"
          accessibilityLabel={opening ? 'Send first message' : 'Send message'}
          accessibilityRole="button"
          accessibilityState={{ disabled: sendInactive }}
          disabled={sendInactive}
          onPress={() => {
            collapseMore();
            handleSend();
          }}
          style={[styles.sendButton, sendInactive && styles.sendButtonDisabled]}
          hitSlop={8}
        >
          <WandCastSendIcon color={Tokens.palette.green} size={20} />
        </Pressable> : null}
        </View>
      </View>
      </View>
      {voiceHidesComposer && voiceBarVisible ? <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { justifyContent: 'center' }]}>
        <GlobalVoiceBar anchored surfaceId={surfaceId} />
      </View> : null}
    </View>
  );
}

type AssistantBlock =
  | { type: 'text'; text: string }
  | { type: 'edit'; title: string; meta: string; body: string }
  | { type: 'command'; command: string; output: string };

const ACTION_PREFIX = /^(Edited|Added|Wrote|Created|Updated)\s+(.+?)(?:\s+\((.+)\))?$/;

// Render a shared chat-core markdown inline token tree to RN <Text> children.
// RN <Text> nests styles, so strong/em/code/link compose by nesting. Leaf
// strings are passed straight to <Text> (inert — no escaping needed on RN).
function MessageInlineText({ nodes, style, blockId, onNaturalWidth }: {
  nodes: MdInline[]; style: any; blockId: string; onNaturalWidth?: (width: number) => void;
}) {
  return <MessageSelectableText nodes={nodes} style={style} blockId={blockId} onNaturalWidth={onNaturalWidth}
    inlineStyles={{ strong: styles.mdStrong, em: styles.mdEm, code: styles.mdCode, link: styles.mdLink }}>
    {renderMdInline(nodes, blockId)}
  </MessageSelectableText>;
}

function renderMdInline(nodes: MdInline[], keyPrefix: string): React.ReactNode[] {
  return nodes.map((node, i) => {
    const key = `${keyPrefix}-${i}`;
    switch (node.type) {
      case 'text':
        return node.value;
      case 'strong':
        return <Text key={key} style={styles.mdStrong}>{renderMdInline(node.children, key)}</Text>;
      case 'em':
        return <Text key={key} style={styles.mdEm}>{renderMdInline(node.children, key)}</Text>;
      case 'code':
        return <Text key={key} style={styles.mdCode}>{node.value}</Text>;
      case 'link':
        return (
          <Text
            key={key}
            style={styles.mdLink}
            onPress={() => openMessageLink(node.href)}
          >
            {renderMdInline(node.children, key)}
          </Text>
        );
      case 'break':
        return '\n';
      default:
        return null;
    }
  });
}

function mdInlinePlainText(nodes: unknown): string {
  if (!Array.isArray(nodes)) return '';
  return nodes.map((node) => {
    if (!node || typeof node !== 'object') return '';
    const n = node as { type?: string; value?: unknown; children?: unknown };
    switch (n.type) {
      case 'text':
      case 'code':
        return typeof n.value === 'string' ? n.value : '';
      case 'strong':
      case 'em':
      case 'link':
        return mdInlinePlainText(n.children);
      case 'break':
        return '\n';
      default:
        return '';
    }
  }).join('');
}

function mdCellPlainText(cell: unknown): string {
  return mdInlinePlainText(cell);
}

function mdTablePlainText(block: unknown): string {
  if (!block || typeof block !== 'object') return '';
  const table = block as { header?: unknown; rows?: unknown };
  const lines: string[] = [];
  if (Array.isArray(table.header)) {
    lines.push(table.header.map(mdCellPlainText).join(' | '));
  }
  if (Array.isArray(table.rows)) {
    for (const row of table.rows) {
      if (Array.isArray(row)) lines.push(row.map(mdCellPlainText).join(' | '));
    }
  }
  return lines.filter((line) => line.length > 0).join('\n');
}

type MdTableAlign = 'left' | 'center' | 'right' | null;

export type MdTableGridColumn = {
  align: MdTableAlign;
  minWidth: number;
};

export type MdTableGrid = {
  columns: MdTableGridColumn[];
  header: MdInline[][];
  rows: MdInline[][][];
  totalMinWidth: number;
};

const TABLE_CELL_MIN_WIDTH = 76;
const TABLE_CELL_MAX_WIDTH = 220;
const TABLE_CELL_CHAR_WIDTH = 7.5;
const TABLE_CELL_HORIZONTAL_PADDING = 20;
const TABLE_CELL_DIVIDER = 1;

function isMdInlineCell(cell: unknown): cell is MdInline[] {
  return Array.isArray(cell);
}

function normalizeMdInlineCell(cell: unknown): MdInline[] {
  return isMdInlineCell(cell) ? cell : [];
}

function tableColumnTextWidth(cell: MdInline[] | undefined): number {
  const text = mdInlinePlainText(cell ?? []);
  const longestLine = text.split('\n').reduce((max, line) => Math.max(max, line.trim().length), 0);
  return Math.min(
    TABLE_CELL_MAX_WIDTH,
    Math.max(TABLE_CELL_MIN_WIDTH, Math.ceil(longestLine * TABLE_CELL_CHAR_WIDTH) + TABLE_CELL_HORIZONTAL_PADDING),
  );
}

export function deriveMdTableGrid(block: unknown): MdTableGrid | null {
  if (!block || typeof block !== 'object') return null;
  const table = block as { align?: unknown; header?: unknown; rows?: unknown };
  const header = Array.isArray(table.header) ? table.header.map(normalizeMdInlineCell) : [];
  const rows = Array.isArray(table.rows)
    ? table.rows
        .filter((row): row is unknown[] => Array.isArray(row))
        .map((row) => row.map(normalizeMdInlineCell))
    : [];
  const columnCount = Math.max(
    header.length,
    rows.reduce((max, row) => Math.max(max, row.length), 0),
  );
  if (columnCount === 0 || (header.length === 0 && rows.length === 0)) return null;

  const align = Array.isArray(table.align) ? table.align : [];
  const columns = Array.from({ length: columnCount }, (_, index): MdTableGridColumn => {
    const cells = [header[index], ...rows.map((row) => row[index])];
    const minWidth = cells.reduce((max, cell) => Math.max(max, tableColumnTextWidth(cell)), TABLE_CELL_MIN_WIDTH);
    const rawAlign = align[index];
    return {
      align: rawAlign === 'left' || rawAlign === 'center' || rawAlign === 'right' ? rawAlign : null,
      minWidth,
    };
  });

  return {
    columns,
    header,
    rows,
    totalMinWidth: columns.reduce((sum, column) => sum + column.minWidth, 0),
  };
}

function textAlignForTableCell(align: MdTableAlign): 'left' | 'center' | 'right' {
  return align === 'center' || align === 'right' ? align : 'left';
}

function renderMdTableGrid(block: unknown, key: string): React.ReactNode {
  const grid = deriveMdTableGrid(block);
  if (!grid) return null;
  return <MarkdownTable key={key} grid={grid} blockKey={key} />;
}

function MarkdownTable({ grid, blockKey }: { grid: MdTableGrid; blockKey: string }) {
  const [viewport, setViewport] = useState(0);
  const [headers, setHeaders] = useState<number[]>([]);
  const rows = [grid.header, ...grid.rows];

  // Body cells can wrap. Give headers their measured text width, then share
  // any spare viewport space in the same proportions across every row.
  const widths = grid.columns.map((column, index) => Math.max(column.minWidth,
    (headers[index] ?? 0) + TABLE_CELL_HORIZONTAL_PADDING + (index < grid.columns.length - 1 ? TABLE_CELL_DIVIDER : 0)));
  const minimum = widths.reduce((sum, width) => sum + width, 0);
  const gridWidth = Math.max(minimum, viewport);

  function measureHeader(index: number, width: number) {
    if (!Number.isFinite(width) || width <= 0) return;
    setHeaders(previous => {
      if (previous[index] === width) return previous;
      const next = previous.slice();
      next[index] = width;
      return next;
    });
  }

  return (
    <View style={styles.tableBlock}>
      <GestureScrollView
        horizontal
        onLayout={event => setViewport(event.nativeEvent.layout.width)}
        showsHorizontalScrollIndicator
        nestedScrollEnabled
        directionalLockEnabled={false}
        keyboardShouldPersistTaps="always"
      >
        <View style={[styles.tableGrid, { width: gridWidth }]}>
          {rows.map((row, rowIndex) => (
            <View key={`${blockKey}-r${rowIndex}`} style={[styles.tableRow, rowIndex === 0 && styles.tableHeaderRow]}>
              {grid.columns.map((column, columnIndex) => (
                <View
                  key={`${blockKey}-r${rowIndex}-c${columnIndex}`}
                  style={[
                    styles.tableCell,
                    rowIndex === 0 && styles.tableHeaderCell,
                    columnIndex === grid.columns.length - 1 && styles.tableCellLast,
                    { width: widths[columnIndex] * gridWidth / minimum },
                  ]}
                >
                  <MessageInlineText
                    style={[
                      styles.assistantText,
                      styles.tableCellText,
                      rowIndex === 0 && styles.tableHeaderText,
                      { textAlign: textAlignForTableCell(column.align) },
                    ]}
                    nodes={row[columnIndex] ?? []}
                    blockId={tableCellBlockId(blockKey, rowIndex, columnIndex)}
                    onNaturalWidth={rowIndex === 0 ? width => measureHeader(columnIndex, width) : undefined}
                  />
                </View>
              ))}
            </View>
          ))}
        </View>
      </GestureScrollView>
    </View>
  );
}

function parsedBlocksContainTable(text: string): boolean {
  return parseMarkdown(text).some((block) => block.type === 'table');
}

function mdBlockPlainText(block: unknown): string {
  if (!block || typeof block !== 'object') return '';
  const b = block as {
    type?: string;
    children?: unknown;
    items?: unknown;
    text?: unknown;
    header?: unknown;
    rows?: unknown;
  };
  if (b.type === 'table') return mdTablePlainText(b);
  if (Array.isArray(b.children)) return mdInlinePlainText(b.children);
  if (typeof b.text === 'string') return b.text;
  if (Array.isArray(b.items)) {
    return b.items.map((item) => mdInlinePlainText(item)).filter(Boolean).join('\n');
  }
  return '';
}

type RenderableMdBlock = {
  type: string;
  level?: 1 | 2 | 3 | 4 | 5 | 6;
  children?: MdInline[];
  text?: string;
  lang?: string | null;
  ordered?: boolean;
  items?: MdInline[][];
  header?: unknown;
  rows?: unknown;
};

function mdHeadingStyle(level: number) {
  if (level <= 1) return styles.mdH1;
  if (level === 2) return styles.mdH2;
  return styles.mdH3;
}

// Render markdown block tokens (from a prose chunk) to RN elements. Mirrors the
// desktop block renderer so both surfaces share the parser; mobile-specific
// block parsing (parseTextBlocks) still extracts code/list/divider upstream, so
// here we mostly see headings + paragraphs, but all block kinds are handled.
function renderMdBlocks(
  text: string,
  keyPrefix: string,
): React.ReactNode[] {
  return parseMarkdown(text).map((rawBlock: MdBlock, i) => renderMdBlock(rawBlock as unknown as RenderableMdBlock, `${keyPrefix}-b${i}`));
}

function renderMdBlock(block: RenderableMdBlock, key: string): React.ReactNode {
    switch (block.type) {
      case 'heading':
        return (
          <MessageInlineText key={key} style={[styles.assistantText, styles.mdHeading, mdHeadingStyle(block.level ?? 3)]} nodes={block.children ?? []} blockId={key} />
        );
      case 'paragraph':
        return (
          <MessageInlineText key={key} style={styles.assistantText} nodes={block.children ?? []} blockId={key} />
        );
      case 'code_block':
        {
          const codeText = block.text ?? '';
          return (
            <View key={key} style={styles.codeBlock}>
              {block.lang ? <Text {...NON_SELECTABLE_TEXT} style={styles.codeLabel}>{block.lang}</Text> : null}
              <PreformattedScrollBlock text={codeText} textStyle={styles.codeText} nativeSelection blockId={key} />
            </View>
          );
        }
      case 'list':
        return (
          <View key={key} style={styles.bulletGroup}>
            {(block.items ?? []).map((item, j) => (
              <View key={`${key}-i${j}`} style={styles.bulletRow}>
                <Text {...NON_SELECTABLE_TEXT} style={[styles.bulletGlyph, block.ordered && styles.numberGlyph]}>
                  {block.ordered ? `${j + 1}.` : '◦'}
                </Text>
                <View style={styles.bulletBody}>
                  <MessageInlineText style={styles.assistantText} nodes={item} blockId={`${key}-i${j}`} />
                </View>
              </View>
            ))}
          </View>
        );
      case 'blockquote': {
        const quoteText = mdBlockPlainText(block);
        return quoteText ? (
          <View key={key} style={styles.mdQuote}>
            <MessageInlineText style={[styles.assistantText, styles.mdQuoteText]} nodes={parseInline(quoteText)} blockId={key} />
          </View>
        ) : null;
      }
      case 'hr':
        return (
          <View key={key} style={styles.inlineDividerWrap}>
            <View style={styles.inlineDividerLine} />
            <View style={styles.inlineDividerAccent} />
            <View style={styles.inlineDividerLine} />
          </View>
        );
      case 'table': {
        return renderMdTableGrid(block, key);
      }
      default:
        {
          const fallbackText = mdBlockPlainText(block);
          return fallbackText ? (
            <MessageSelectableText key={key} style={styles.assistantText} blockId={key}>{fallbackText}</MessageSelectableText>
          ) : null;
        }
    }
}

export function FormattedAssistantText({
  text,
  blockId,
}: {
  text: string;
  rowId?: string;
  blockId?: string;
  onCopy?: CopyHandler;
}) {
  const localBlockId = useId();
  const selectionPrefix = blockId ?? localBlockId;
  const blocks = parseTextBlocks(text);

  return (
    <View style={styles.textBlock}>
      {blocks.map((block, index) => {
        if (block.type === 'list') {
          return (
            <View key={`list-${index}`} style={styles.bulletGroup}>
              {block.items.map((entry, bulletIndex) => {
                return (
                  <View key={`bullet-${bulletIndex}`} style={styles.bulletRow}>
                    <Text {...NON_SELECTABLE_TEXT} style={[styles.bulletGlyph, entry.ordered && styles.numberGlyph]}>
                      {entry.ordered ? entry.marker : '◦'}
                    </Text>
                    <View style={styles.bulletBody}>
                      <MessageInlineText style={styles.assistantText} nodes={parseInline(entry.content)} blockId={`${selectionPrefix}:li-${index}-${bulletIndex}`} />
                    </View>
                  </View>
                );
              })}
            </View>
          );
        }

        if (block.type === 'divider' || block.type === 'code') {
          return renderTextBlockBreaker(block, index, selectionPrefix, `${block.type}-${index}`);
        }

        if (block.type === 'paragraph' && isPreformattedText(block.text)) {
          if (parsedBlocksContainTable(block.text)) {
            return <React.Fragment key={`pre-table-${index}`}>{renderMdBlocks(block.text, `${selectionPrefix}:pre-table-${index}`)}</React.Fragment>;
          }
          return renderTextBlockBreaker(block, index, selectionPrefix, `pre-${index}`);
        }

        // Prose paragraph: render markdown (headings + inline emphasis/code/
        // links) via the shared chat-core parser. Returns one or more block
        // elements (each keyed) instead of a single literal <Text>.
        return <React.Fragment key={`para-${index}`}>{renderMdBlocks(block.text, `${selectionPrefix}:para-${index}`)}</React.Fragment>;
      })}
    </View>
  );
}

// A divider, a fenced code block or a preformatted paragraph from parseTextBlocks.
function renderTextBlockBreaker(block: Exclude<FormattedTextBlock, { type: 'list' }>, index: number, selectionPrefix: string, key: string) {
  if (block.type === 'divider') {
    return (
      <View key={key} style={styles.inlineDividerWrap}>
        <View style={styles.inlineDividerLine} />
        <View style={styles.inlineDividerAccent} />
        <View style={styles.inlineDividerLine} />
      </View>
    );
  }
  return (
    <View key={key} style={styles.codeBlock}>
      {block.type === 'code' && block.language ? <Text {...NON_SELECTABLE_TEXT} style={styles.codeLabel}>{block.language}</Text> : null}
      <PreformattedScrollBlock text={block.text} textStyle={styles.codeText} nativeSelection blockId={preformattedBlockId(selectionPrefix, index)} literal={block.type === 'code'} />
      {block.type === 'code' && block.alarmSuggestion && <PhoneAlarms key={block.text} suggestion={block.text} />}
    </View>
  );
}

// Block id of a code or preformatted block of parseTextBlocks.
export function preformattedBlockId(prefix: string, index: number): string {
  return `${prefix}:pre-${index}`;
}

// Block id of one table cell; row 0 is the header.
export function tableCellBlockId(key: string, row: number, column: number): string {
  return `${key}-r${row}-c${column}`;
}

// The text a native preformatted block draws.
export function preformattedBlockText(text: string): string {
  return normalizePipeTable(String(text || '')) || ' ';
}

export type AssistantProseBlock =
  | { kind: 'paragraph'; nodes: MdInline[] }
  | { kind: 'heading'; nodes: MdInline[]; level: number }
  | { kind: 'item'; nodes: MdInline[]; marker: string; ordered: boolean; list: string };

export type AssistantRenderUnit =
  | { type: 'prose'; blockId: string; blocks: AssistantProseBlock[] }
  | { type: 'edit' | 'command'; chunk: number; block: Extract<AssistantBlock, { type: 'edit' | 'command' }> }
  | { type: 'text-block'; key: string; index: number; prefix: string; block: Exclude<FormattedTextBlock, { type: 'list' }> }
  | { type: 'md-block'; key: string; block: RenderableMdBlock };

// Flattens one assistant row across its chunks (parseAssistantBlocks), their blocks
// (parseTextBlocks) and markdown blocks (parseMarkdown). Consecutive paragraphs,
// headings and list items form one prose group; every other block ends the group and
// renders as FormattedAssistantText draws it. A group's id is its first chunk and
// block, so it stays the same while text is appended. Prose shows UTC times in the
// device zone when the message timestamp is given; other blocks keep what was written.
export function assistantRenderUnits(text: string, contextTimestamp?: string): AssistantRenderUnit[] {
  const units: AssistantRenderUnit[] = [];
  let group: Extract<AssistantRenderUnit, { type: 'prose' }> | undefined;
  const prose = (blockId: string, block: AssistantProseBlock) => {
    if (!group) units.push(group = { type: 'prose', blockId, blocks: [] });
    group.blocks.push({ ...block, nodes: localizeInlineNodes(block.nodes, contextTimestamp) });
  };
  const other = (unit: AssistantRenderUnit) => {
    group = undefined;
    units.push(unit);
  };
  parseAssistantBlocks(text).forEach((chunk, chunkIndex) => {
    if (chunk.type !== 'text') return other({ type: chunk.type, chunk: chunkIndex, block: chunk });
    const prefix = `text-${chunkIndex}`;
    const markdown = (source: string, keyPrefix: string, index: number) => {
      parseMarkdown(source).forEach((rawBlock: MdBlock, mdIndex) => {
        const block = rawBlock as unknown as RenderableMdBlock;
        const groupId = `${prefix}:group-${index}-${mdIndex}`;
        if (block.type === 'heading') prose(groupId, { kind: 'heading', nodes: block.children ?? [], level: block.level ?? 3 });
        else if (block.type === 'paragraph') prose(groupId, { kind: 'paragraph', nodes: block.children ?? [] });
        else if (block.type === 'list') {
          (block.items ?? []).forEach((nodes, item) => prose(groupId, {
            kind: 'item', nodes, marker: block.ordered ? `${item + 1}.` : '◦', ordered: Boolean(block.ordered), list: `${keyPrefix}-b${mdIndex}` }));
        } else other({ type: 'md-block', key: `${keyPrefix}-b${mdIndex}`, block });
      });
    };
    parseTextBlocks(chunk.text).forEach((block, index) => {
      if (block.type === 'list') {
        block.items.forEach((entry) => prose(`${prefix}:group-${index}-0`, {
          kind: 'item', nodes: parseInline(entry.content), marker: entry.ordered ? entry.marker : '◦', ordered: entry.ordered, list: `${prefix}:list-${index}` }));
      } else if (block.type === 'paragraph' && !isPreformattedText(block.text)) {
        markdown(block.text, `${prefix}:para-${index}`, index);
      } else if (block.type === 'paragraph' && parsedBlocksContainTable(block.text)) {
        markdown(block.text, `${prefix}:pre-table-${index}`, index);
      } else {
        other({ type: 'text-block', key: `${prefix}:${block.type === 'paragraph' ? 'pre' : block.type}-${index}`, index, prefix, block });
      }
    });
  });
  return units;
}

// Blocks of a row that take part in a selection across messages (spec rule 1), in reading
// order: the native text views with explicit block ids that TranscriptRow mounts on iOS.
// joinBefore is what a copy puts before the block when it follows another block.
export type RowSelectionBlock = { blockId: string; text: string; joinBefore: string };

const inlineText = (nodes: MdInline[]) => messageTextRuns(nodes, undefined).map(run => run.text).join('');

function mdSelectionBlocks(block: RenderableMdBlock, key: string): Omit<RowSelectionBlock, 'joinBefore'>[] {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
      return [{ blockId: key, text: inlineText(block.children ?? []) }];
    case 'code_block':
      return [{ blockId: key, text: preformattedBlockText(block.text ?? '') }];
    case 'list':
      return (block.items ?? []).map((item, j) => ({ blockId: `${key}-i${j}`, text: inlineText(item) }));
    case 'blockquote': {
      const quoteText = mdBlockPlainText(block);
      return quoteText ? [{ blockId: key, text: inlineText(parseInline(quoteText)) }] : [];
    }
    case 'hr':
      return [];
    case 'table': {
      const grid = deriveMdTableGrid(block);
      if (!grid) return [];
      return [grid.header, ...grid.rows].flatMap((row, rowIndex) => grid.columns.map((_, columnIndex) => ({
        blockId: tableCellBlockId(key, rowIndex, columnIndex), text: inlineText(row[columnIndex] ?? []), tableRow: rowIndex })));
    }
    default: {
      const fallbackText = mdBlockPlainText(block);
      return fallbackText ? [{ blockId: key, text: fallbackText }] : [];
    }
  }
}

const NO_SELECTION_ROWS: { rowId: string; blocks: RowSelectionBlock[] }[] = [];

// Selection rows of the transcript, oldest loaded row first (the list's data is newest first).
export function transcriptSelectionRows(newestFirst: PentacleTranscriptItem[]): { rowId: string; blocks: RowSelectionBlock[] }[] {
  return [...newestFirst].reverse().map((item) => ({ rowId: item.id, blocks: rowSelectionBlocks(item) }));
}

function userTextBlocks(item: Pick<PentacleTranscriptItem, 'text' | 'timestamp'>) {
  return splitFencedText(item.text).map(({ source, code }, index) => ({
    blockId: index ? `user-body-${index}` : 'user-body',
    text: code === null ? localizeUtcInText(source, item.timestamp, undefined, undefined, { dayWordBlocks: true }) : code || ' ',
    code: code !== null,
    joinBefore: index ? '\n' : '\n\n',
  }));
}

export function rowSelectionBlocks(item: PentacleTranscriptItem): RowSelectionBlock[] {
  const kind = transcriptRowKind(item);
  if (kind === 'user') {
    if (!item.text.trim() || parsePentacleQuestionAnswerText(item.text)) return [];
    return userTextBlocks(item).map(({ blockId, text, joinBefore }) => ({ blockId, text, joinBefore }));
  }
  if (kind !== 'assistant') return [];
  return assistantSelectionBlocks(item.text, item.timestamp);
}

// The row's selection blocks as one text, or '' for a row without any.
export function rowShownText(item: PentacleTranscriptItem): string {
  return rowSelectionBlocks(item).map(({ text, joinBefore }, index) => index ? joinBefore + text : text).join('');
}

// Assistant blocks depend on the text, its timestamp and the device zone. The list data
// changes on every streaming update, so the parse is kept per message and only a changed
// message is parsed again.
const assistantBlocksByText = new Map<string, RowSelectionBlock[]>();
const ASSISTANT_BLOCKS_CACHE_SIZE = 512;

function assistantSelectionBlocks(text: string, contextTimestamp?: string): RowSelectionBlock[] {
  const cacheKey = `${Intl.DateTimeFormat().resolvedOptions().timeZone}\u0000${contextTimestamp ?? ''}\u0000${text}`;
  const cached = assistantBlocksByText.get(cacheKey);
  if (cached) return cached;
  const blocks: (Omit<RowSelectionBlock, 'joinBefore'> & { tableRow?: number; table?: string })[] = [];
  for (const unit of assistantRenderUnits(text, contextTimestamp)) {
    if (unit.type === 'prose') {
      blocks.push({ blockId: unit.blockId, text: assistantProseRuns(unit.blocks).map(run => run.text).join('') });
    } else if (unit.type === 'text-block') {
      if (unit.block.type !== 'divider') blocks.push({ blockId: preformattedBlockId(unit.prefix, unit.index), text: unit.block.type === 'code' ? unit.block.text || ' ' : preformattedBlockText(unit.block.text) });
    } else if (unit.type === 'md-block') {
      blocks.push(...mdSelectionBlocks(unit.block, unit.key).map(block => ({ ...block, table: unit.key })));
    }
  }
  const joined = blocks.map(({ blockId, text: blockText, tableRow, table }, index) => {
    const previous = blocks[index - 1];
    const sameTableRow = tableRow !== undefined && previous?.table === table && previous?.tableRow === tableRow;
    return { blockId, text: blockText, joinBefore: index === 0 ? '\n\n' : sameTableRow ? '\t' : '\n' };
  });
  if (assistantBlocksByText.size >= ASSISTANT_BLOCKS_CACHE_SIZE) assistantBlocksByText.delete(assistantBlocksByText.keys().next().value!);
  assistantBlocksByText.set(cacheKey, joined);
  return joined;
}

// JetBrains Mono advances 0.6 em per character, so a marker's width follows its length.
const MONO_ADVANCE_EM = 0.6;
// The text of a list item never starts closer than this to its marker.
const MARKER_MIN_GAP = 4;

// Runs of one prose group with today's block spacing as paragraph attributes:
// textBlock and assistantCard gaps between blocks, bulletGroup gap between items,
// heading margins, and the bullet column plus row gap as the list indent.
export function assistantProseRuns(blocks: AssistantProseBlock[], fontScale = 1): MessageTextRun[] {
  const glyph = StyleSheet.flatten(styles.bulletGlyph);
  const heading = StyleSheet.flatten(styles.mdHeading);
  const blockGap = Number(StyleSheet.flatten(styles.textBlock).gap ?? 0);
  const itemGap = Number(StyleSheet.flatten(styles.bulletGroup).gap ?? 0);
  const column = Number(glyph.width ?? 0) + Number(StyleSheet.flatten(styles.bulletRow).gap ?? 0);
  const indents = new Map<string, number>();
  for (const block of blocks) {
    if (block.kind !== 'item') continue;
    const width = block.marker.length * MONO_ADVANCE_EM * (glyph.fontSize ?? 14) * fontScale;
    indents.set(block.list, Math.max(indents.get(block.list) ?? column, width + MARKER_MIN_GAP));
  }
  return proseGroupRuns(blocks.map((block, index) => {
    const previous = blocks[index - 1];
    const sameList = block.kind === 'item' && previous?.kind === 'item' && previous.list === block.list;
    return {
      nodes: block.nodes,
      style: block.kind === 'heading' ? [styles.assistantText, styles.mdHeading, mdHeadingStyle(block.level)] : styles.assistantText,
      marker: block.kind === 'item' ? { text: block.marker, style: [styles.bulletGlyph, block.ordered && styles.numberGlyph] } : undefined,
      spacingBefore: (sameList ? itemGap : blockGap) + (block.kind === 'heading' ? Number(heading.marginTop ?? 0) : 0),
      spacingAfter: block.kind === 'heading' ? Number(heading.marginBottom ?? 0) : 0,
      headIndent: block.kind === 'item' ? indents.get(block.list) ?? column : 0,
    };
  }), { strong: styles.mdStrong, em: styles.mdEm, code: styles.mdCode, link: styles.mdLink }, fontScale);
}

function ProseGroupText({ blocks, blockId }: { blocks: AssistantProseBlock[]; blockId: string }) {
  const { fontScale } = useWindowDimensions();
  const heading = StyleSheet.flatten(styles.mdHeading);
  const first = blocks[0];
  // Spacing outside the group stays in layout, as a heading's margins at either end.
  return <MessageSelectableText
    runs={assistantProseRuns(blocks, fontScale)}
    blockId={blockId}
    style={[first?.kind === 'heading' ? [styles.assistantText, mdHeadingStyle(first.level)] : styles.assistantText, {
      marginTop: first?.kind === 'heading' ? heading.marginTop : 0,
      marginBottom: blocks[blocks.length - 1]?.kind === 'heading' ? heading.marginBottom : 0,
    }]}
  />;
}

export function parseAssistantBlocks(text: string): AssistantBlock[] {
  return splitFencedText(text)
    .flatMap(({ source, code }) => code === null ? source.split(/\n{2,}/) : [source])
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const lines = chunk.split('\n');
      const first = lines[0] || '';
      const rest = lines.slice(1).join('\n').trim();

      const actionMatch = first.match(ACTION_PREFIX);
      if (actionMatch) {
        return {
          type: 'edit',
          title: `${actionMatch[1]} ${actionMatch[2]}`,
          meta: actionMatch[3] || '',
          body: rest,
        };
      }

      if (first.startsWith('Ran ')) {
        return {
          type: 'command',
          command: first.replace(/^Ran\s+/, ''),
          output: summarizeCommandOutput(rest.replace(/^└\s*/gm, '').trim()),
        };
      }

      return { type: 'text', text: chunk };
    });
}

function findCopyTargetId(
  items: readonly PentacleTranscriptItem[],
  copyKind: ChatCopyKind,
  text: string,
): string | null {
  if (copyKind === 'message') {
    const row = items.find((item) => item.text === text && (item.isUser || item.displayRule === 'bubble:assistant' || item.displayRule === 'bubble:agent'));
    return row ? messageCopyTargetId(row.id) : null;
  }

  for (const item of items) {
    if (item.displayRule === 'activity:code-block' && item.text === text) {
      return codeCopyTargetId(item.id, 'activity');
    }
    const blocks = parseAssistantBlocks(item.text);
    for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
      const block = blocks[blockIndex];
      if (block.type === 'edit' && block.body === text) {
        return codeCopyTargetId(item.id, `edit-${blockIndex}`);
      }
      if (block.type === 'command') {
        const commandText = [block.command, block.output].filter(Boolean).join('\n');
        if (commandText === text) return codeCopyTargetId(item.id, `cmd-${blockIndex}`);
      }
      if (block.type === 'text') {
        const formattedBlocks = parseTextBlocks(block.text);
        for (let formattedIndex = 0; formattedIndex < formattedBlocks.length; formattedIndex += 1) {
          const formatted = formattedBlocks[formattedIndex];
          if (formatted.type === 'code' && formatted.text === text) {
            return codeCopyTargetId(item.id, `text-${blockIndex}-code-${formattedIndex}`);
          }
          if (formatted.type === 'paragraph' && isPreformattedText(formatted.text) && formatted.text === text) {
            return codeCopyTargetId(item.id, `text-${blockIndex}-pre-${formattedIndex}`);
          }
        }
      }
    }
  }
  return null;
}

const BOX_DRAWING_CHAR = /[─│┌┐└┘├┤┬┴┼━┃┏┓┗┛┣┫┳┻╋]/;

export function isPreformattedText(text: string): boolean {
  if (BOX_DRAWING_CHAR.test(text)) return true;
  const lines = String(text || '').split('\n');
  let pipeRows = 0;
  for (const line of lines) {
    if (/^\s*\|.*\|\s*$/.test(line)) {
      pipeRows += 1;
      if (pipeRows >= 2) return true;
    }
  }
  return false;
}

export function computeActiveThinkingRowId(items: readonly PentacleTranscriptItem[] | null | undefined): string | null {
  if (!items || items.length === 0) return null;
  const last = items[items.length - 1];
  return last && last.kind === 'THINKING' ? last.id : null;
}

export function normalizePipeTable(text: string): string {
  const lines = String(text || '').split('\n');
  const output: string[] = [];
  let index = 0;

  const isPipeRow = (line: string) => /^\s*\|.*\|\s*$/.test(line);

  while (index < lines.length) {
    if (!isPipeRow(lines[index])) {
      output.push(lines[index]);
      index += 1;
      continue;
    }

    const run: string[] = [];
    while (index < lines.length && isPipeRow(lines[index])) {
      run.push(lines[index]);
      index += 1;
    }
    output.push(...(run.length >= 2 ? normalizePipeTableRun(run) : run));
  }

  return output.join('\n');
}

function normalizePipeTableRun(lines: string[]): string[] {
  const rows = lines.map(parsePipeTableRow);
  const columnCount = rows.reduce((max, row) => Math.max(max, row.cells.length), 0);
  const widths = Array.from({ length: columnCount }, () => 0);

  for (const row of rows) {
    for (let index = 0; index < columnCount; index += 1) {
      const cell = row.cells[index] || '';
      widths[index] = Math.max(widths[index], row.isSeparator ? 3 : cell.length);
    }
  }

  return rows.map((row) => {
    const segments = widths.map((width, index) => {
      if (row.isSeparator) return '-'.repeat(width + 2);
      const cell = row.cells[index] || '';
      return ` ${cell.padEnd(width, ' ')} `;
    });
    return `|${segments.join('|')}|`;
  });
}

function parsePipeTableRow(line: string) {
  const trimmed = line.trim();
  const cells = trimmed.slice(1, -1).split('|').map((cell) => cell.trim());
  const isSeparator = cells.length > 0 && cells.every((cell) => /^:?-{1,}:?$/.test(cell));
  return { cells, isSeparator };
}

export function PreformattedScrollBlock({ text, textStyle, nativeSelection = false, blockId, literal = false, inSentBubble = false }: { literal?: boolean; text: string; textStyle: any; nativeSelection?: boolean; blockId?: string; inSentBubble?: boolean }) {
  const normalizedText = literal ? text : normalizePipeTable(String(text || ''));
  const lines = normalizedText.split('\n');
  const contentWidth = Math.max(
    1,
    ...lines.map((line) => Math.ceil(Math.max(line.length, 1) * TABLE_CELL_CHAR_WIDTH) + TABLE_CELL_HORIZONTAL_PADDING),
  );
  return (
    <GestureScrollView
      horizontal
      showsHorizontalScrollIndicator
      nestedScrollEnabled
      directionalLockEnabled={false}
      keyboardShouldPersistTaps="always"
      // The default scroll growth inflates a sent bubble beyond its measured content.
      style={inSentBubble ? { flexGrow: 0 } : undefined}
      contentContainerStyle={styles.preformattedContent}
    >
      <View style={[styles.preformattedLines, { width: contentWidth }]}>
        {Platform.OS === 'ios' && nativeSelection ? (
          <MessageSelectableText style={[textStyle, styles.preformattedLineText]} blockId={blockId}>
            {normalizedText || ' '}
          </MessageSelectableText>
        ) : lines.map((line, index) => (
          <Text key={`pre-line-${index}`} {...SELECTABLE_TEXT} numberOfLines={1} style={[textStyle, styles.preformattedLineText]}>
            {line.length > 0 ? line : ' '}
          </Text>
        ))}
      </View>
    </GestureScrollView>
  );
}

function isBulletLine(line: string) {
  return /^([-*•]|\d+\.)\s+/.test(line.trim());
}

function parseBulletLine(line: string) {
  const trimmed = line.trim();
  const match = trimmed.match(/^([-*•]|\d+\.)\s+(.*)$/);
  return {
    marker: match?.[1] || '•',
    content: match?.[2] || trimmed,
  };
}

type FormattedTextBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'code'; text: string; language: string; alarmSuggestion?: boolean }
  | { type: 'list'; items: { marker: string; content: string; ordered: boolean }[] }
  | { type: 'divider' };

export function parseTextBlocks(text: string): FormattedTextBlock[] {
  const lines = text.split('\n');
  const blocks: FormattedTextBlock[] = [];
  let paragraph: string[] = [];
  let listItems: { marker: string; content: string; ordered: boolean }[] = [];

  const flushParagraph = () => {
    const value = paragraph.join('\n').trim();
    if (value) blocks.push({ type: 'paragraph', text: value });
    paragraph = [];
  };

  const flushList = () => {
    if (listItems.length) blocks.push({ type: 'list', items: listItems });
    listItems = [];
  };

  for (let index = 0; index < lines.length;) {
    const fence = readMarkdownFence(lines, index);
    if (fence) {
      flushParagraph();
      flushList();
      blocks.push({ type: 'code', text: fence.block.text, language: fence.block.lang || '',
        ...(fence.block.lang === 'pentacle-alarm' && lines[fence.next - 1].trim() === '```' ? { alarmSuggestion: true } : {}),
      });
      index = fence.next;
      continue;
    }
    const rawLine = lines[index++];
    const line = rawLine.trimEnd();
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }

    if (/^[_\-─━═]{6,}\s*$/.test(line.trim())) {
      flushParagraph();
      flushList();
      blocks.push({ type: 'divider' });
      continue;
    }

    if (isBulletLine(line.trim())) {
      flushParagraph();
      const parsed = parseBulletLine(line);
      listItems.push({
        marker: parsed.marker,
        content: parsed.content,
        ordered: /\d+\./.test(parsed.marker),
      });
      continue;
    }

    if (listItems.length && /^\s{2,}\S/.test(rawLine)) {
      const last = listItems[listItems.length - 1];
      last.content = `${last.content}\n${line.trim()}`;
      continue;
    }

    if (listItems.length) {
      flushList();
    }
    paragraph.push(line);
  }

  flushParagraph();
  flushList();
  return blocks;
}

function summarizeCommandOutput(output: string) {
  if (!output) return '';
  const lines = output.split('\n').map((line) => line.trimEnd());
  if (lines.length <= 3) {
    return lines.join('\n').trim();
  }
  const visible = lines.slice(0, 3).join('\n').trim();
  const hiddenCount = lines.length - 3;
  return `${visible}\n+${hiddenCount} more line${hiddenCount === 1 ? '' : 's'}`;
}

function parseToolInvocation(text: string): ToolInvocation {
  const value = String(text || '').trim();
  if (!value) return { title: 'Tool', body: '' };

  const parenMatch = value.match(/^([A-Za-z][A-Za-z0-9_-]*)\(([\s\S]*)\)$/);
  if (parenMatch) {
    return {
      title: parenMatch[1],
      body: parenMatch[2].trim(),
    };
  }

  const colonMatch = value.match(/^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*([\s\S]*)$/);
  if (colonMatch) {
    return {
      title: colonMatch[1],
      body: colonMatch[2].trim(),
    };
  }

  const bodyMatch = value.match(/^([A-Za-z][A-Za-z0-9_-]*)\s+([\s\S]+)$/);
  if (bodyMatch) {
    return {
      title: bodyMatch[1],
      body: bodyMatch[2].trim(),
    };
  }

  return { title: 'Tool', body: value };
}

function shouldRenderClaudePaneToolCard(item: PentacleTranscriptItem) {
  if (!TOOL_ACTIVITY_RULES.has(item.displayRule)) return false;
  if (String(item.provider || '').toLowerCase() !== 'claude') return false;
  if (String(item.source || '') === 'claude-jsonl') return false;
  return PANE_CLAUDE_TOOL_INVOCATION.test(item.text.trim());
}

function truncateTranscriptLines(text: string, maxLines: number) {
  const lines = String(text || '').split('\n');
  if (lines.length <= maxLines) {
    return { text: lines.join('\n').trim(), hiddenLines: 0, tail: '' };
  }
  const hiddenLines = lines.length - maxLines;
  return {
    text: lines.slice(0, maxLines).join('\n').trim(),
    hiddenLines,
    tail: `… +${hiddenLines} line${hiddenLines === 1 ? '' : 's'}`,
  };
}

function splitActivityText(text: string) {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const title = lines[0] || 'Activity';
  const detail = lines.slice(1).join('\n');
  return {
    title,
    detail: detail.length <= 220 ? detail : `${detail.slice(0, 217).trim()}...`,
  };
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    let mounted = true;
    if (typeof AccessibilityInfo.isReduceMotionEnabled === 'function') {
      void AccessibilityInfo.isReduceMotionEnabled()
        .then((enabled) => {
          if (mounted) setReduced(Boolean(enabled));
        })
        .catch(() => undefined);
    }
    const subscription = typeof AccessibilityInfo.addEventListener === 'function'
      ? AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced)
      : undefined;
    return () => {
      mounted = false;
      subscription?.remove?.();
    };
  }, []);

  return reduced;
}

function formatElapsedSeconds(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** The text field without a word in it, with its edge and the room around it. */
export const EMPTY_COMPOSER_HEIGHT = 10 + 9 + 28 + 36 + 2 + COMPOSER_CLOSED_BOTTOM_INSET;
export const transcriptSpacing = { paddingHorizontal: SCREEN_PAD, paddingTop: 14, gap: 16 };
const styles = themedStyles(() => ({
  nexusStatusAgents: { gap: 10, marginTop: 6 },
  nexusStatusHeading: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 10, letterSpacing: 1.4 },
  nexusStatusAgent: { flexDirection: 'row', alignItems: 'center', gap: 10, borderLeftWidth: 2, borderColor: `${Tokens.palette.green}88`, paddingLeft: 10 },
  nexusStatusAgentCopy: { flex: 1, gap: 2 },
  nexusStatusName: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 15 },
  nexusStatusMeta: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 10 },
  nexusStatusObjective: { color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.medium, fontSize: 13, lineHeight: 18 },
  nexusStatusHistory: { color: Tokens.palette.green, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 10 },
  nexusStatusUnavailable: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 14 },
  container: {
    flex: 1,
    backgroundColor: P.bg,
    position: 'relative',
  },
  screenContent: {
    flex: 1,
    minHeight: 0,
    position: 'relative',
    zIndex: 1,
  },
  center: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    gap: 12,
  },
  centerText: {
    color: P.muted,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
    letterSpacing: 1,
    fontFamily: MONO,
  },
  combinedHeader: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    paddingHorizontal: 14,
    paddingBottom: 12,
    gap: 11,
    position: 'relative',
    zIndex: 2,
  },
  headerStatusTrigger: {
    ...compactHeaderLayout.identity,
    gap: 10,
  },
  headerTitleBlock: {
    ...compactHeaderLayout.copy,
    flex: 1,
    minHeight: 44,
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: 3,
  },
  headerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    maxWidth: '100%',
  },
  headerTitle: {
    maxWidth: '100%',
    color: P.text,
    fontSize: 18,
    lineHeight: 20,
    fontFamily: RAJ_BOLD,
  },
  headerBackButton: {
    width: 24,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  headerBackGlyph: {
    color: P.text,
    fontFamily: RAJ,
    fontSize: 30,
    lineHeight: 36,
  },
  headerMoreButton: {
    width: 30,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
    position: 'relative',
  },
  headerMoreGlyph: {
    color: P.muted,
    fontFamily: RAJ,
    fontSize: 22,
    lineHeight: 24,
  },
  statusOverlayCloseButton: {
    width: 34,
    height: 34,
    borderWidth: 1,
    borderColor: Tokens.palette.line,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusOverlayCloseGlyph: {
    color: Tokens.palette.dim,
    fontFamily: RAJ_BOLD,
    fontSize: 15,
    lineHeight: 18,
  },
  transcript: {
    flex: 1,
    minHeight: 0,
    flexShrink: 1,
  },
  transcriptLoading: {
    flex: 1,
    minHeight: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  loadingLabel: {
    color: P.muted,
    fontFamily: MONO,
    fontSize: 13,
    lineHeight: 18,
    letterSpacing: 1,
  },
  transcriptContent: { ...transcriptSpacing, gap: 0, paddingBottom: OLDEST_EDGE_PADDING },
  pagedTranscriptContent: { ...transcriptSpacing, gap: 0, paddingBottom: PAGED_EDGE_PADDING },
  transcriptCell: { paddingTop: transcriptSpacing.gap },
  // In the inverted list the space towards the rows is below this block.
  transcriptEnd: { marginBottom: transcriptSpacing.gap },
  sessionBody: {
    flex: 1,
    minHeight: 0,
    flexShrink: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  newerSpinner: { marginTop: 4, marginBottom: 8 },
  emptyWrap: {
    paddingTop: 16,
  },
  emptyText: {
    color: P.muted,
    fontSize: 14,
    lineHeight: 20,
  },
  timeline: {
    gap: 7,
  },
  machineGroup: {
    alignSelf: 'stretch',
  },
  harnessExpandedRow: {
    paddingBottom: 180,
  },
  machineTimestamp: {
    alignSelf: 'center',
    color: P.muted,
    fontSize: 9,
    lineHeight: 12,
    fontFamily: MONO,
    letterSpacing: 1,
    paddingTop: 7,
    paddingBottom: 1,
  },
  assistantRow: {
    alignSelf: 'stretch',
  },
  assistantAttachments: {
    alignItems: 'flex-start',
  },
  agentRow: {
    alignSelf: 'stretch',
    alignItems: 'flex-start',
    paddingVertical: 1,
  },
  agentCard: {
    alignSelf: 'stretch',
    width: '100%',
    maxWidth: '100%',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
    backgroundColor: P.panelAlt,
  },
  agentLabel: {
    fontSize: 10,
    lineHeight: 14,
    fontFamily: MONO,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  agentText: {
    color: P.soft,
    fontSize: 14,
    lineHeight: 20,
    fontFamily: RAJ,
  },
  plumbingPreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  plumbingSender: {
    flexShrink: 1,
  },
  agentHeaderRow: {
    minHeight: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  agentDisclosureToggle: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  plumbingPreviewText: {
    flex: 1,
    minWidth: 0,
  },
  activityRow: {
    alignSelf: 'stretch',
    paddingVertical: 1,
  },
  activityPill: {
    maxWidth: '94%',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: P.commandBorder,
    backgroundColor: Tokens.palette.activityFill,
  },
  activityBody: {
    flex: 1,
    gap: 2,
  },
  activityThinkingGlyph: {
    color: P.accent,
    fontSize: 11,
    lineHeight: 15,
    fontFamily: MONO,
    paddingRight: 6,
  },
  activityTitle: {
    color: P.accent,
    fontSize: 11,
    lineHeight: 15,
    fontFamily: MONO,
    fontWeight: '800',
  },
  activityText: {
    color: P.muted,
    fontSize: 11,
    lineHeight: 15,
    fontFamily: MONO,
  },
  toolUseRow: {
    maxWidth: '94%',
    alignSelf: 'flex-start',
    paddingVertical: 1,
  },
  toolInvocationCard: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    backgroundColor: P.commandBg,
    borderWidth: 1,
    borderColor: P.commandBorder,
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 7,
    gap: 4,
  },
  toolInvocationTitle: {
    color: P.accent,
    fontSize: 12,
    lineHeight: 16,
    fontFamily: MONO,
    fontWeight: '800',
  },
  toolInvocationBody: {
    color: P.muted,
    fontSize: 11,
    lineHeight: 15,
    fontFamily: MONO,
  },
  toolResultRow: {
    maxWidth: '94%',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    paddingLeft: 14,
    paddingVertical: 1,
  },
  toolBatchRow: {
    maxWidth: '94%',
    alignSelf: 'flex-start',
    paddingLeft: 18,
    paddingVertical: 4,
  },
  toolBatchText: {
    color: P.accent,
    fontSize: 11,
    lineHeight: 15,
    fontFamily: MONO,
  },
  toolResultGlyph: {
    color: P.soft,
    fontSize: 13,
    lineHeight: 17,
    fontFamily: MONO,
  },
  toolResultBody: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  toolResultText: {
    color: P.muted,
    fontSize: 11,
    lineHeight: 16,
    fontFamily: MONO,
  },
  toolResultTail: {
    color: P.soft,
    fontSize: 11,
    lineHeight: 15,
    fontFamily: MONO,
  },
  terminalDividerRow: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
  },
  terminalDividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: P.borderStrong,
  },
  terminalDividerText: {
    color: P.soft,
    fontSize: 10,
    lineHeight: 13,
    fontFamily: MONO,
  },
  compactedRow: {
    alignSelf: 'stretch',
    alignItems: 'center',
    paddingVertical: 5,
  },
  compactedCard: {
    maxWidth: '92%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: Tokens.palette.compactedBorder,
    backgroundColor: P.warningBg,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  compactedText: {
    color: P.warning,
    fontSize: 11,
    lineHeight: 15,
    fontFamily: MONO,
    fontWeight: '700',
  },
  assistantCard: {
    gap: 6,
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
  textBlock: {
    gap: 6,
  },
  assistantText: {
    color: P.soft,
    fontSize: 14.5,
    lineHeight: 22,
    fontFamily: RAJ,
  },
  // Markdown inline + heading styles (chat UI hardening batch 1).
  mdStrong: {
    fontFamily: RAJ_BOLD,
    color: P.text,
  },
  mdEm: {
    fontStyle: 'italic',
  },
  mdCode: {
    fontFamily: MONO,
    fontSize: 12,
    color: Tokens.palette.green,
    backgroundColor: `${Tokens.palette.green}1c`,
  },
  mdLink: {
    color: Tokens.palette.green,
    textDecorationLine: 'underline',
  },
  mdHeading: {
    fontFamily: RAJ_BOLD,
    color: P.text,
    marginTop: 6,
    marginBottom: 1,
  },
  mdH1: {
    fontSize: 17,
    lineHeight: 23,
  },
  mdH2: {
    fontSize: 15,
    lineHeight: 21,
  },
  mdH3: {
    fontSize: 14,
    lineHeight: 20,
  },
  codeBlock: {
    borderWidth: 1,
    borderColor: P.commandBorder,
    borderRadius: 4,
    backgroundColor: P.commandBg,
    paddingHorizontal: 13,
    paddingVertical: 12,
    gap: 6,
  },
  copyToast: {
    position: 'absolute',
    top: 12,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: P.accent,
    zIndex: 10,
  },
  copyToastText: {
    color: P.bg,
    fontSize: 11,
    lineHeight: 14,
    fontFamily: MONO,
    fontWeight: '900',
  },
  preformattedContent: {
    paddingRight: 16,
    alignItems: 'flex-start',
  },
  preformattedLines: {
    alignItems: 'flex-start',
  },
  preformattedLineText: {
    flexShrink: 0,
  },
  codeLabel: {
    color: Tokens.palette.green,
    fontSize: 10,
    lineHeight: 12,
    fontFamily: Fonts.jetBrainsMono.bold,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  codeText: {
    color: P.soft,
    fontSize: 12,
    lineHeight: 19,
    fontFamily: MONO,
  },
  tableBlock: {
    borderWidth: 1,
    borderColor: P.commandBorder,
    borderRadius: 4,
    backgroundColor: P.commandBg,
    overflow: 'hidden',
  },
  tableGrid: {
    alignSelf: 'flex-start',
  },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: `${P.commandBorder}99`,
  },
  tableHeaderRow: {
    backgroundColor: `${Tokens.palette.green}10`,
  },
  tableCell: {
    borderRightWidth: TABLE_CELL_DIVIDER,
    borderRightColor: `${P.commandBorder}99`,
    paddingHorizontal: TABLE_CELL_HORIZONTAL_PADDING / 2,
    paddingVertical: 8,
    justifyContent: 'center',
  },
  tableCellLast: {
    borderRightWidth: 0,
  },
  tableHeaderCell: {
    paddingVertical: 9,
  },
  tableCellText: {
    lineHeight: 18,
  },
  tableHeaderText: {
    fontFamily: RAJ_BOLD,
    color: P.text,
  },
  bulletGroup: {
    gap: 4,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
  },
  bulletBody: {
    flex: 1,
  },
  inlineDividerWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  inlineDividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: P.borderStrong,
  },
  inlineDividerAccent: {
    width: 10,
    height: 10,
    borderRadius: 999,
    backgroundColor: P.accentDim,
    opacity: 0.85,
  },
  bulletGlyph: {
    color: Tokens.palette.green,
    fontSize: 14,
    lineHeight: 19,
    fontFamily: MONO,
    width: 14,
  },
  mdQuote: {
    borderLeftWidth: 2,
    borderLeftColor: Tokens.palette.green,
    paddingLeft: 11,
    marginVertical: 4,
  },
  mdQuoteText: {
    color: P.muted,
    fontStyle: 'italic',
  },
  numberGlyph: {
    color: P.accent,
  },
  fileCard: {
    backgroundColor: P.fileBg,
    borderWidth: 1,
    borderColor: P.fileBorder,
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 7,
    gap: 8,
  },
  fileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  fileHeaderText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  fileTitle: {
    color: P.accent,
    fontSize: 12,
    lineHeight: 16,
    fontFamily: MONO,
  },
  fileMeta: {
    color: P.accentDim,
    fontSize: 10,
    lineHeight: 14,
    fontFamily: MONO,
  },
  commandCard: {
    backgroundColor: P.commandBg,
    borderWidth: 1,
    borderColor: P.commandBorder,
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 7,
    gap: 4,
  },
  commandTitle: {
    color: P.accent,
    fontSize: 11,
    lineHeight: 15,
    fontFamily: MONO,
  },
  commandOutput: {
    color: P.muted,
    fontSize: 11,
    lineHeight: 15,
    fontFamily: MONO,
  },
  userRow: {
    alignItems: 'flex-end',
  },
  userAttachments: {
    alignItems: 'flex-end',
  },
  userBubble: {
    maxWidth: '84%',
  },
  // The summary row already limits the width beside its icon.
  summaryBubble: {
    maxWidth: '100%',
  },
  // Clears the log row's marker overhang.
  eventLine: {
    marginLeft: 10,
  },
  userBubbleContent: {
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  userBubbleFailed: {
    opacity: 0.72,
  },
  userSendStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 3,
    paddingHorizontal: 2,
  },
  userSendStatusText: {
    color: P.warning,
    fontSize: 10,
    lineHeight: 14,
    fontFamily: MONO,
  },
  // Voice captions (design original user-row caption: mono 9, muted, spacing 1).
  voiceCaptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
    gap: 6,
    marginBottom: 4,
    paddingHorizontal: 2,
  },
  voiceCaptionText: {
    color: Tokens.palette.muted,
    fontSize: 9,
    lineHeight: 12,
    letterSpacing: 1,
    fontFamily: MONO,
  },
  voiceDurationTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  voiceDurationText: {
    color: Tokens.palette.green,
    fontVariant: ['tabular-nums'],
  },
  // C (working indicator): chrome-less row above the composer.
  waitingForAgent: { alignSelf: 'flex-end' },
  workingIndicatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 4,
  },
  workingIndicatorSpinner: {
    width: 13,
    height: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  workingIndicatorTimer: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: MONO,
    letterSpacing: 1,
    fontVariant: ['tabular-nums'],
  },
  workingIndicatorRetryText: {
    flex: 1,
    minWidth: 0,
    color: P.warning,
    fontSize: 11,
    lineHeight: 14,
    fontFamily: MONO,
  },

  composerNotice: {
    color: P.muted,
    fontSize: 11,
    lineHeight: 14,
    fontFamily: MONO,
    paddingHorizontal: 4,
  },
  workingIndicatorCancel: {
    marginLeft: 'auto',
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  workingIndicatorCancelGlyph: {
    width: 9,
    height: 9,
    borderRadius: 1,
  },
  // B1 (send-while-working queue): queued/sent captions are neutral (not the
  // amber "Canceled" warning) — queued is in-flight, sent is success.
  queuedSentText: {
    color: P.muted,
    fontSize: 10,
    lineHeight: 14,
    fontFamily: MONO,
  },
  queuedChevron: {
    color: P.muted,
    fontSize: 11,
    lineHeight: 14,
    fontFamily: MONO,
  },
  userText: {
    color: P.text,
    fontSize: 13,
    lineHeight: 20,
    fontFamily: MONO,
  },
  answerBlock: {
    gap: 8,
  },
  answerItemSpacing: {
    marginTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: P.userBorder,
    paddingTop: 8,
  },
  answerHeader: {
    color: P.muted,
    fontSize: 11,
    lineHeight: 16,
    fontFamily: MONO,
    marginBottom: 2,
  },
  answerValue: {
    color: P.text,
    fontSize: 13,
    lineHeight: 20,
    fontFamily: MONO,
  },
  answerBulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  answerBullet: {
    color: P.accent,
    fontSize: 13,
    lineHeight: 20,
    fontFamily: MONO,
  },
  answerNote: {
    color: P.muted,
    fontSize: 12,
    lineHeight: 18,
    fontFamily: MONO,
    marginTop: 4,
  },
  composerWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 3,
    backgroundColor: 'transparent',
    paddingHorizontal: SCREEN_PAD,
    paddingTop: 10,
    gap: 10,
  },
  newMessagesStrip: {
    position: 'absolute',
    left: 0,
    right: 0,
    paddingVertical: 8,
    zIndex: 5,
  },
  newMessagesPill: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: P.borderStrong,
    backgroundColor: P.panelAlt,
  },
  newMessagesPillText: {
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '600',
  },
  questionOverlayHost: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 190,
  },
  composerShell: {
    alignSelf: 'stretch',
  },
  voiceDock: {
    marginBottom: 6,
  },
  composerCapsule: {
    minHeight: 46,
    borderWidth: 1,
    borderRadius: 12,
    backgroundColor: Tokens.palette.composer,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 22,
    elevation: 6,
  },
  composerCapsuleHairline: {
    borderWidth: 1,
    borderRadius: 12,
  },
  attachmentStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 14,
    paddingBottom: 8,
  },
  attachmentThumbWrap: {
    position: 'relative',
  },
  attachmentThumb: {
    width: 56,
    height: 56,
    borderRadius: 10,
    backgroundColor: Tokens.palette.attachmentFill,
  },
  attachmentFileChip: {
    height: 56,
    maxWidth: 180,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: Tokens.palette.attachmentFill,
  },
  attachmentFileText: { flexShrink: 1 },
  attachmentFileName: { color: Tokens.palette.attachmentText, fontSize: 13, fontWeight: '600' },
  attachmentFileSize: { color: Tokens.palette.attachmentDim, fontSize: 11 },
  attachmentRemove: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: Tokens.palette.shadeDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // S0 redesign: the bar is a relative box so the "+" (top-right) and send
  // (bottom-right) anchor to corners; right/bottom padding reserves their lanes
  // so typed text never runs under them.
  composerBar: {
    position: 'relative',
    minHeight: 62,
    paddingLeft: 14,
    paddingRight: 44,
    paddingTop: 9,
    paddingBottom: 36,
  },
  composerBarExpanded: {
    minHeight: 108,
  },
  // iPhone adds the Files row under photo; the extra height keeps its touch
  // area clear of the mic and Send at the bottom right.
  composerBarExpandedFiles: {
    minHeight: 152,
  },
  composerInput: {
    minHeight: 28,
    maxHeight: 120,
    paddingHorizontal: 0,
    paddingVertical: 0,
    color: P.text,
    fontSize: 12,
    lineHeight: 17,
    fontFamily: MONO,
    letterSpacing: 1,
  },
  composerTapAway: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  plusButton: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  cameraButton: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  photoButton: {
    position: 'absolute',
    top: 40,
    right: 6,
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  fileButton: {
    position: 'absolute',
    top: 74,
    right: 6,
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  sendButton: {
    position: 'absolute',
    bottom: 6,
    right: 6,
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  sendButtonDisabled: {
    opacity: 0.45,
  },
}));
