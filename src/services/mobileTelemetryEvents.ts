import { TELEMETRY_EVENTS, TELEMETRY_EVENT_BUG_REFS } from 'pentacle-chat-core';

export const MOBILE_TELEMETRY_EVENTS = {
  HOUSEHOLD_CALENDAR_DUE_OPENED: 'household:calendar_due_opened',
  SPAWN_PICKER_VISIBILITY: 'spawn:picker_visibility',
  CHAT_SEND_COMMITTED_PENDING: 'chat:send_committed_pending',
  OUTBOX_DELIVERY_LIFECYCLE: 'outbox:delivery_lifecycle',
  OUTBOX_EARLIER_LOCAL_MESSAGES: 'outbox:earlier_local_messages',
  VOICE_DELIVERY_LIFECYCLE: 'voice_delivery:lifecycle',
  COMPOSER_INTERRUPT: 'chat:composer_interrupt',
  CHAT_MESSAGE_SELECTION_CHANGED: 'chat:message_selection_changed',
  CHAT_MESSAGE_SELECTION_FONT_ERROR: 'chat:message_selection_font_error',
  CHAT_MESSAGE_SELECTION_EXTENDED: 'chat:message_selection_extended',
  CHAT_MESSAGE_SELECTION_COPIED: 'chat:message_selection_copied',
  QUESTION_REOPEN_FETCH_ATTEMPT: TELEMETRY_EVENTS.QUESTION_REOPEN_FETCH_ATTEMPT,
  QUESTION_REOPEN_FETCH_FAILED: TELEMETRY_EVENTS.QUESTION_REOPEN_FETCH_FAILED,
  QUESTION_REOPEN_FETCH_READY: TELEMETRY_EVENTS.QUESTION_REOPEN_FETCH_READY,
  QUESTION_ANSWER_SUBMIT_ATTEMPT: TELEMETRY_EVENTS.QUESTION_ANSWER_SUBMIT_ATTEMPT,
  QUESTION_ANSWER_SUBMIT_FAILED: TELEMETRY_EVENTS.QUESTION_ANSWER_SUBMIT_FAILED,
  QUESTION_ANSWER_SUBMIT_SENT: TELEMETRY_EVENTS.QUESTION_ANSWER_SUBMIT_SENT,
  QUESTION_INPUT_FOCUSED: TELEMETRY_EVENTS.QUESTION_INPUT_FOCUSED,
  CHAT_HISTORY_BACKFILL_RENDERED: TELEMETRY_EVENTS.CHAT_HISTORY_BACKFILL_RENDERED,
  CHAT_EMPTY_STATE_RENDERED: TELEMETRY_EVENTS.CHAT_EMPTY_STATE_RENDERED,
  CHAT_QUESTION_RENDERED: TELEMETRY_EVENTS.CHAT_QUESTION_RENDERED,
  CHAT_TRANSCRIPT_ROW_RENDERED: TELEMETRY_EVENTS.CHAT_TRANSCRIPT_ROW_RENDERED,
  CHAT_TURN_PHASE_DERIVED: TELEMETRY_EVENTS.CHAT_TURN_PHASE_DERIVED,
  // FEAT-LOAD-RECOVERY: emitted when the session screen detects the resilient
  // summary has outrun the newest event we hold and refetches to backfill a
  // live frame dropped on a lossy link.
  CHAT_HISTORY_RECOVERY_REFETCH: 'chat:history_recovery_refetch',
  HARNESS_OPEN_CHAT_WHILE_WS_DOWN_SCHEDULED: TELEMETRY_EVENTS.HARNESS_OPEN_CHAT_WHILE_WS_DOWN_SCHEDULED,
  HARNESS_OPEN_CHAT_WHILE_WS_DOWN_DONE: TELEMETRY_EVENTS.HARNESS_OPEN_CHAT_WHILE_WS_DOWN_DONE,
  HARNESS_OPEN_CHAT_WHILE_WS_DOWN_ABORTED: TELEMETRY_EVENTS.HARNESS_OPEN_CHAT_WHILE_WS_DOWN_ABORTED,
  HARNESS_DISCONNECT_BEFORE_SEND_SCHEDULED: 'harness:disconnect_before_send_scheduled',
  HARNESS_DISCONNECT_BEFORE_SEND_CLOSED: 'harness:disconnect_before_send_closed',
  HARNESS_DISCONNECT_BEFORE_SEND_ABORTED: 'harness:disconnect_before_send_aborted',
  HARNESS_SELECTION_APPEND_APPLIED: 'harness:selection_append_applied',
  HARNESS_SEND_FIXTURE_IMAGE_SENT: TELEMETRY_EVENTS.HARNESS_SEND_FIXTURE_IMAGE_SENT,
  HARNESS_RETRY_FAILED_SEND_SCHEDULED: TELEMETRY_EVENTS.HARNESS_RETRY_FAILED_SEND_SCHEDULED,
  HARNESS_RETRY_FAILED_SEND_SENT: TELEMETRY_EVENTS.HARNESS_RETRY_FAILED_SEND_SENT,
  HARNESS_RETRY_FAILED_SEND_SKIPPED: TELEMETRY_EVENTS.HARNESS_RETRY_FAILED_SEND_SKIPPED,
  TABS_SCREEN_FOCUSED: 'tabs:screen_focused',
  TABS_TAB_PRESSED: 'tabs:tab_pressed',
  HARNESS_TAB_NAVIGATION_SCHEDULED: 'harness:tab_navigation_scheduled',
  HARNESS_TAB_NAVIGATION_DONE: 'harness:tab_navigation_done',
  HARNESS_ALL_CHATS_NAVIGATION_ATTEMPT: 'harness:all_chats_navigation_attempt',
  HARNESS_ALL_CHATS_NAVIGATION_RESULT: 'harness:all_chats_navigation_result',
  HARNESS_ALL_CHATS_READY: 'harness:all_chats_ready',
  HARNESS_ALL_CHATS_ACTION_STARTED: 'harness:all_chats_action_started',
  HARNESS_ALL_CHATS_ROW_COMMITTED: 'harness:all_chats_row_committed',
  HARNESS_ALL_CHATS_ACTION_SETTLED: 'harness:all_chats_action_settled',
  HARNESS_TRANSCRIPT_ORDER_DUMP: TELEMETRY_EVENTS.HARNESS_TRANSCRIPT_ORDER_DUMP,
  HARNESS_DISMISS_QUESTION_SCHEDULED: 'harness:dismiss_question_scheduled',
  HARNESS_DISMISS_QUESTION_SENT: 'harness:dismiss_question_sent',
  HARNESS_DISMISS_QUESTION_SKIPPED: 'harness:dismiss_question_skipped',
  HARNESS_UI_TRACE: 'harness:ui_trace',
  HARNESS_REPORT_VIEWER_READY: 'harness:report_viewer_ready',
  HARNESS_RUNTIME_ERROR: 'harness:runtime_error',
  HARNESS_RUNTIME_SENTINEL_READY: 'harness:runtime_sentinel_ready',
  HARNESS_RUNTIME_SENTINEL_RELEASED: 'harness:runtime_sentinel_released',
  REPORT_TABLE_METRICS: 'report:table_metrics',
  REPORT_TABLE_SCROLLED: 'report:table_scrolled',
  REPORT_TABLE_GESTURE: 'report:table_gesture',
  REPORT_COMMENT_KEYBOARD: 'report:comment_keyboard',
  REPORT_COMMENT_CONFIRMED: 'report:comment_confirmed',
  REPORT_COMMENT_FAILED: 'report:comment_failed',
  REPORT_COMMENTS_SENT: 'report:comments_sent_to_chat',
  REPORT_COMMENTS_SEND_FAILED: 'report:comments_send_failed',
  CHAT_ROW_SWIPE_SETTLED: 'chat:row_swipe_settled',
  INTENT_PREFETCH_ENQUEUED: 'chat.intent_prefetch.enqueued',
  INTENT_PREFETCH_STARTED: 'chat.intent_prefetch.started',
  INTENT_PREFETCH_COALESCED: 'chat.intent_prefetch.coalesced',
  INTENT_PREFETCH_SUPERSEDED_DROPPED: 'chat.intent_prefetch.superseded_dropped',
  INTENT_PREFETCH_SESSION_DEDUP_SKIP: 'chat.intent_prefetch.session_dedup_skip',
  INTENT_PREFETCH_LATE_MERGED: 'chat.intent_prefetch.late_merged',
  CHAT_OPEN_SPINNER_ON_OPEN: 'chat.open.spinner_on_open',
  CHAT_OPEN_INSTANT_OPEN: 'chat.open.instant_open',
  CHAT_OPEN_FRESHNESS_REFETCH: 'chat.open.freshness_refetch',
} as const;

(TELEMETRY_EVENT_BUG_REFS as Record<string, string>)[MOBILE_TELEMETRY_EVENTS.SPAWN_PICKER_VISIBILITY] = 'provider_visibility_followup_2026_10';
(TELEMETRY_EVENT_BUG_REFS as Record<string, string>)[MOBILE_TELEMETRY_EVENTS.CHAT_SEND_COMMITTED_PENDING] = 'committed_pending_transport_classification_2026_10';

export type MobileTelemetryEvent =
  (typeof MOBILE_TELEMETRY_EVENTS)[keyof typeof MOBILE_TELEMETRY_EVENTS];

export const MOBILE_TELEMETRY_EVENT_NAMES = Object.values(MOBILE_TELEMETRY_EVENTS);

// Register mobile-owned events with the existing telemetry channel.
(TELEMETRY_EVENT_BUG_REFS as Record<string, string>)[MOBILE_TELEMETRY_EVENTS.VOICE_DELIVERY_LIFECYCLE] = 'continuous_voice';

for (const event of [MOBILE_TELEMETRY_EVENTS.CHAT_MESSAGE_SELECTION_CHANGED, MOBILE_TELEMETRY_EVENTS.CHAT_MESSAGE_SELECTION_FONT_ERROR]) {
  (TELEMETRY_EVENT_BUG_REFS as Record<string, string>)[event] = 'message_native_text_selection_2026_10';
}

for (const event of [MOBILE_TELEMETRY_EVENTS.CHAT_MESSAGE_SELECTION_EXTENDED, MOBILE_TELEMETRY_EVENTS.CHAT_MESSAGE_SELECTION_COPIED]) {
  (TELEMETRY_EVENT_BUG_REFS as Record<string, string>)[event] = 'message_selection_across_messages_2026_12';
}

(TELEMETRY_EVENT_BUG_REFS as Record<string, string>)[MOBILE_TELEMETRY_EVENTS.COMPOSER_INTERRUPT] = 'composer_send_default_queue_state_2026_10';

(TELEMETRY_EVENT_BUG_REFS as Record<string, string>)[MOBILE_TELEMETRY_EVENTS.OUTBOX_DELIVERY_LIFECYCLE] = 'voice_server_side_send_after_upload';
(TELEMETRY_EVENT_BUG_REFS as Record<string, string>)[MOBILE_TELEMETRY_EVENTS.OUTBOX_EARLIER_LOCAL_MESSAGES] = 'stale_failed_outbox_on_load_2026_11';

(TELEMETRY_EVENT_BUG_REFS as Record<string, string>)[MOBILE_TELEMETRY_EVENTS.HOUSEHOLD_CALENDAR_DUE_OPENED] = 'household_due_reminders';
