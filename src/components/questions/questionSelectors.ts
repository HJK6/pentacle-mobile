import { selectSmartChatList } from '../../../app/(tabs)/chats';
import { designManifest, type ThreadQuestionBinding } from '../../services/threadStatusContext';
import { isSecretQuestion, typedCardOf } from './typed/typedAnswer';
import type { PentacleStreamState } from 'pentacle-chat-core';

import { MACHINES, Tokens, type MachineName } from '../../../constants/Colors';
import { selectOptimisticQuestionAnswerIdentities } from '../../services/pentacleStream';
import { questionForAction, type SmartQuestionAction } from '../../services/questionSubmit';
import { mobileQuestionItems, type MobileQuestionItem } from '../MobileQuestions';
import { ASSISTANT_STREAM_ID } from '../../services/assistantIdentity';
import { hasPlan, planRevisionOf } from '../../services/questionPlan';
import { agentQuestionSurfaceStreamId, durableQuestionCardModel, snoozedAgentQuestionUntil } from '../../services/agentQuestionNotifications';
import { getHostMachineName } from '../../config/local';

// One page of the Questions overlay: one question item of one open question (docs/QUESTIONS_OVERLAY.md).
export type QuestionDeckEntry = {
  // `${action.id}:${itemIndex}` — the Chats QuestionPanel key.
  key: string;
  thread?: ThreadQuestionBinding;
  // Scoped to the visible card for the duration of a single submit.
  planCurrent?: () => boolean;
  streamId: string;
  isAssistant: boolean;
  machineLabel: string;
  machineName: MachineName;
  sessionTitle: string;
  accent: string;
  action: SmartQuestionAction;
  itemIndex: number;
  question: MobileQuestionItem;
  // The durable item's resolver id (P6 binds a recording to it); null for legacy questions.
  questionId: string | null;
  // A scan-incomplete legacy item that cannot be answered yet; counts as answered like on Chats.
  locked: boolean;
};

export function threadQuestionEntry(entry: QuestionDeckEntry, thread: ThreadQuestionBinding) {
  if (entry.locked || entry.action.kind !== 'durable' || entry.action.id !== thread.notificationId
    || entry.questionId !== thread.questionId || isSecretQuestion(entry.question)) return null;
  const design = typedCardOf(entry.question)?.design;
  if ((design ? designManifest(design) : undefined) !== thread.design) return null;
  const planRevision = planRevisionOf(entry.question);
  if (thread.planRevision !== undefined && thread.planRevision !== planRevision) return null;
  return {...entry, thread: planRevision ? { ...thread, planRevision } : thread};
}

// Opening a deferred plan uses the same gated deck without cancelling its snooze.
export function laterPlanEntry(state: PentacleStreamState, notificationId: string): QuestionDeckEntry | undefined {
  const row = state.notifications.find(n => n.notification_id === notificationId);
  if (!row || !snoozedAgentQuestionUntil(row)) return;
  const model = durableQuestionCardModel(row);
  if (!model || model.items.length !== 1 || !hasPlan(model.question)) return;
  const questionId = model.items[0].questionId;
  if (selectOptimisticQuestionAnswerIdentities(state).some(i => i.notificationId === notificationId && i.questionId === questionId)) return;
  const streamId = agentQuestionSurfaceStreamId(row);
  const session = state.sessions.find(s => s.stream_id === streamId);
  const host = session?.host || streamId.split(':')[0];
  return {
    key: notificationId + ':0', questionId, streamId, isAssistant: streamId === ASSISTANT_STREAM_ID,
    machineName: getHostMachineName(host), machineLabel: host, sessionTitle: session?.title || row.title,
    accent: Tokens.palette.green, action: { kind: 'durable', id: notificationId, model }, itemIndex: 0,
    question: mobileQuestionItems(model.question)[0], locked: !planRevisionOf(model.question),
  };
}

type RawQuestionItem = { state?: unknown; answer?: unknown };

function notificationMarksItemAnswered(raw: RawQuestionItem | undefined) {
  if (!raw) return false;
  return (raw.state != null && raw.state !== 'open') || raw.answer != null;
}

function buildDeck(
  chats: ReturnType<typeof selectSmartChatList>,
  identities: ReturnType<typeof selectOptimisticQuestionAnswerIdentities>,
): QuestionDeckEntry[] {
  const covered = new Set(identities.map((identity) => `${identity.notificationId}\n${identity.questionId ?? ''}`));
  const deck: QuestionDeckEntry[] = [];
  for (const chat of chats) {
    const isAssistant = chat.streamId === ASSISTANT_STREAM_ID;
    const accent = isAssistant ? Tokens.palette.green : MACHINES[chat.machineName].accent;
    for (const action of chat.openQuestions) {
      const parent = questionForAction(action);
      const rawItems = action.kind === 'durable'
        ? (action.model.notification.question as { questions?: RawQuestionItem[] } | undefined)?.questions
        : undefined;
      mobileQuestionItems(parent).forEach((question, itemIndex) => {
        let questionId: string | null = null;
        if (action.kind === 'durable') {
          const modelItem = action.model.items[question.index];
          questionId = modelItem?.questionId ?? '';
          // A multi-item notification stays open after a partial answer: drop each item the
          // optimistic projection covers, and each item the notification itself marks answered.
          if (covered.has(`${action.id}\n${questionId}`)) return;
          if (Array.isArray(rawItems) && rawItems.length > 0 && notificationMarksItemAnswered(rawItems[question.index])) return;
        }
        deck.push({
          key: `${action.id}:${itemIndex}`,
          streamId: chat.streamId,
          isAssistant,
          machineLabel: chat.hostTitle,
          machineName: chat.machineName,
          sessionTitle: chat.title,
          accent,
          action,
          itemIndex,
          question,
          questionId,
          locked: Object.hasOwn(question, 'invalid_plan') || !!(parent.scan_incomplete && question.index !== Number(parent.active_index || 0)),
        });
      });
    }
  }
  return deck;
}

// Legacy actions are rebuilt on every Chats-list pass; compare them by their source question.
function sameAction(left: SmartQuestionAction, right: SmartQuestionAction) {
  if (left === right) return true;
  return left.kind === 'legacy' && right.kind === 'legacy'
    && left.id === right.id
    && left.question === right.question
    && left.host === right.host
    && left.sessionName === right.sessionName;
}

function sameDeck(left: readonly QuestionDeckEntry[], right: readonly QuestionDeckEntry[]) {
  return left.length === right.length && left.every((entry, index) => {
    const other = right[index];
    return entry.key === other.key
      && sameAction(entry.action, other.action)
      && entry.streamId === other.streamId
      && entry.sessionTitle === other.sessionTitle
      && entry.machineLabel === other.machineLabel
      && entry.accent === other.accent
      && entry.locked === other.locked;
  });
}

let cachedDeck: QuestionDeckEntry[] = [];

// Every open durable question item (the assistant and every session), in Chats order. Pure function of
// state. The result keeps its reference while its content is unchanged, so it is safe as a
// store selector (the Chats list rebuilds its rows more often than the deck changes).
// Who asked, as a card's source line and a review's result line name it.
export function questionSourceText(entry: QuestionDeckEntry, assistantName: string): string {
  return entry.isAssistant ? assistantName : `${entry.machineLabel} · ${entry.sessionTitle}`;
}

export function selectQuestionDeck(state: PentacleStreamState): QuestionDeckEntry[] {
  const next = buildDeck(selectSmartChatList(state), selectOptimisticQuestionAnswerIdentities(state));
  if (sameDeck(cachedDeck, next)) return cachedDeck;
  cachedDeck = next;
  return cachedDeck;
}

// The home `?` badge: exactly the number of pages the overlay shows (docs/assistant_home_contracts.md v1.5).
export function selectPendingQuestionCount(state: PentacleStreamState): number {
  return selectQuestionDeck(state).length;
}
