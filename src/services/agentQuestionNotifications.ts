import {
  futureQuestionSnooze, localizeQuestionCard, localizeQuestionOptions, QUESTION_SKIP_TEXT, questionSnoozeSupported, utcLocalizer,
} from 'pentacle-chat-core';
import type {
  PentacleAgentQuestionPayload,
  PentacleNotification,
  PentacleQuestion,
} from 'pentacle-chat-core';
import { isSecretViewCardEnvelope, parseQuestionCard, type PentacleQuestionCardSecretView, type ReadQuestionCard } from './typedQuestionCard';

export const AGENT_QUESTION_PRODUCER = 'agent_question.v1';

export type DurableQuestionItemModel = {
  question: PentacleQuestion;
  questionId: string;
  optionValues: Map<number, string>;
  allowCustom: boolean;
  responseMode: string;
};

export type DurableQuestionCardModel = {
  notification: PentacleNotification;
  question: PentacleQuestion;
  items: DurableQuestionItemModel[];
  optionValues: Map<number, string>;
  allowCustom: boolean;
  responseMode: string;
};

export type DurableQuestionAnswerDisplayInput = {
  notificationId: string;
  actionKind: string;
  questionId?: string;
  text?: string;
  selections?: string[];
  customText?: string;
  note?: string;
};

export type DurableQuestionAnswerInput = {
  text?: string;
  selectedOptionIndex?: number;
  selectedOptionIndices?: readonly number[];
  customText?: string;
  note?: string;
};

export type DurableQuestionResolution = {
  notification_id: string;
  action_kind: PentacleNotification['actions'][number]['kind'];
  question_id?: string;
  text?: string;
  selections?: string[];
  custom_text?: string;
  note?: string;
};

export function buildDurableQuestionResolution(
  model: DurableQuestionCardModel,
  item: DurableQuestionItemModel,
  answer: DurableQuestionAnswerInput,
): DurableQuestionResolution {
  const actionKind = model.notification.actions[0]?.kind || 'ack';
  const questionId = item.questionId;
  const note = typeof answer.note === 'string' && answer.note.trim() ? answer.note : undefined;
  const text = typeof answer.text === 'string' && answer.text.trim() ? answer.text : undefined;
  const card = (item.question as { typed_card?: ReadQuestionCard }).typed_card;
  if (card?.input?.type === 'code' && note && (text || answer.customText?.trim())) {
    throw new Error('Send a code separately from a reply.');
  }
  if (item.responseMode === 'free_text' || (questionId && text === QUESTION_SKIP_TEXT)) {
    if (!text) throw new Error('Enter an answer before submitting.');
    return {
      notification_id: model.notification.notification_id,
      action_kind: actionKind,
      ...(questionId ? { question_id: questionId } : {}),
      text: note && text !== QUESTION_SKIP_TEXT ? [text, note].join('\n') : text,
    };
  }

  const selectedIndices = Array.isArray(answer.selectedOptionIndices)
    ? answer.selectedOptionIndices
    : (typeof answer.selectedOptionIndex === 'number' ? [answer.selectedOptionIndex] : []);
  const selections = selectedIndices
    .map((optionIndex) => item.optionValues.get(optionIndex))
    .filter((value): value is string => typeof value === 'string' && value.length > 0);
  const customText = item.allowCustom && typeof answer.customText === 'string' && answer.customText.trim()
    ? answer.customText
    : undefined;
  if (selections.length > 0 && customText) {
    throw new Error('Choose a predefined answer or Custom, not both.');
  }
  if (selections.length === 0 && !customText) {
    throw new Error('Choose an answer before submitting.');
  }
  return {
    notification_id: model.notification.notification_id,
    action_kind: actionKind,
    ...(questionId ? { question_id: questionId } : {}),
    ...(selections.length > 0 ? { selections } : {}),
    ...(customText ? { custom_text: customText } : {}),
    ...(!customText && note ? { note } : {}),
  };
}

export function durableQuestionDisplaySelections(
  item: DurableQuestionItemModel,
  answer: DurableQuestionAnswerInput,
) {
  const selectedIndices = Array.isArray(answer.selectedOptionIndices)
    ? answer.selectedOptionIndices
    : (typeof answer.selectedOptionIndex === 'number' ? [answer.selectedOptionIndex] : []);
  return selectedIndices.map((selectedIndex) => (
    item.question.options?.find((option) => option.index === selectedIndex)?.label ||
    item.optionValues.get(selectedIndex) ||
    ''
  )).filter(Boolean);
}

export function buildDurableQuestionAnswerText(input: DurableQuestionAnswerDisplayInput) {
  const displayText = String(input.text || input.customText || '').trim();
  const note = String(input.note || '').trim();
  return JSON.stringify({
    type: 'notification.answer',
    notification_id: input.notificationId,
    ...(input.questionId ? { question_id: input.questionId } : {}),
    answer: {
      action_kind: input.actionKind,
      ...(displayText ? { text: displayText } : {}),
      ...(input.selections?.length ? { selections: input.selections } : {}),
      ...(note ? { note } : {}),
    },
  });
}

export function isAgentQuestionNotification(notification: Pick<PentacleNotification, 'producer'> | null | undefined) {
  return notification?.producer === AGENT_QUESTION_PRODUCER;
}

const QUESTION_IDENTITY_FIELDS = ['question_id', 'request_id', 'tool_use_id', 'question_key', 'question_nonce'] as const;

function questionIdentitySets(value: unknown) {
  const identities = new Map<string, Set<string>>();
  const seen = new Set<object>();
  const visit = (candidate: unknown) => {
    if (!candidate || typeof candidate !== 'object' || seen.has(candidate as object)) return;
    seen.add(candidate as object);
    const row = candidate as Record<string, unknown>;
    for (const field of QUESTION_IDENTITY_FIELDS) {
      const identity = typeof row[field] === 'string' ? row[field].trim() : '';
      if (!identity) continue;
      const values = identities.get(field) ?? new Set<string>();
      values.add(identity);
      identities.set(field, values);
    }
    visit(row.envelope);
    visit(row.question);
    if (Array.isArray(row.questions)) row.questions.forEach(visit);
  };
  visit(value);
  return identities;
}

export function agentQuestionMatchesSessionQuestion(
  notification: PentacleNotification,
  sessionQuestion: PentacleQuestion | null | undefined,
) {
  if (!isAgentQuestionNotification(notification) || !sessionQuestion) {
    return false;
  }
  const durable = questionIdentitySets(notification.question);
  const pane = questionIdentitySets(sessionQuestion);
  let matched = false;
  for (const field of QUESTION_IDENTITY_FIELDS) {
    const durableValues = durable.get(field);
    const paneValues = pane.get(field);
    if (!durableValues?.size || !paneValues?.size) continue;
    if (durableValues.size > 1 || paneValues.size > 1) {
      if (
        durableValues.size !== paneValues.size ||
        [...durableValues].some((value) => !paneValues.has(value))
      ) return false;
    } else if (![...durableValues].some((value) => paneValues.has(value))) {
      return false;
    }
    matched = true;
  }
  return matched;
}

export function terminalAgentQuestionMatchesSessionQuestion(
  notification: PentacleNotification,
  sessionQuestion: PentacleQuestion | null | undefined,
) {
  return !isOpenAgentQuestionNotification(notification) &&
    agentQuestionMatchesSessionQuestion(notification, sessionQuestion);
}

export function fullyCoveredOptimisticQuestionNotificationIds(
  notifications: readonly PentacleNotification[],
  optimisticAnswers: readonly { notificationId: string; questionId?: string }[],
  zone = deviceTimeZone(),
) {
  const answersByNotification = new Map<string, Set<string>>();
  for (const answer of optimisticAnswers) {
    const questionIds = answersByNotification.get(answer.notificationId) ?? new Set<string>();
    if (answer.questionId) questionIds.add(answer.questionId);
    answersByNotification.set(answer.notificationId, questionIds);
  }
  const covered = new Set<string>();
  for (const notification of notifications) {
    if (!isAgentQuestionNotification(notification) || isSecretViewQuestionNotification(notification) || !isOpenAgentQuestionNotification(notification)) continue;
    const model = durableQuestionCardModel(notification, zone);
    if (!model) continue;
    const optimisticQuestionIds = answersByNotification.get(notification.notification_id);
    const clientPending = (notification as PentacleNotification & { client_resolution_pending?: boolean })
      .client_resolution_pending === true;
    if (model.items.length === 1 && (clientPending || optimisticQuestionIds)) {
      covered.add(notification.notification_id);
      continue;
    }
    const expectedQuestionIds = model.items.map((item) => item.questionId).filter(Boolean);
    if (
      expectedQuestionIds.length === model.items.length &&
      new Set(expectedQuestionIds).size === model.items.length &&
      expectedQuestionIds.every((questionId) => optimisticQuestionIds?.has(questionId))
    ) {
      covered.add(notification.notification_id);
    }
  }
  return covered;
}

export function agentQuestionStreamId(notification: PentacleNotification) {
  return notification.question?.producer_stream_id || notification.answer_to_stream_id || '';
}

const QUESTION_PROVIDERS = ['claude', 'codex', 'cursor'];

// A v2 seat ID carries no provider. Prefer explicit metadata, then the provider
// segment in legacy three-part IDs; missing metadata stays unknown.
export function agentQuestionProvider(notification: PentacleNotification) {
  const question = notification.question as ExtendedAgentQuestionPayload | null | undefined;
  const explicit = String(question?.producer_provider || '').trim().toLowerCase();
  if (QUESTION_PROVIDERS.includes(explicit)) return explicit;
  const parts = agentQuestionStreamId(notification).split(':');
  const legacy = parts.length >= 3 ? parts[1].toLowerCase() : '';
  return QUESTION_PROVIDERS.includes(legacy) ? legacy : '';
}

// The chat a question card is shown in. The daemon names it when the producer
// has no chat of its own for the operator (a hidden bound assistant asking on
// behalf of its composite chat); otherwise it is the producer's chat. This never
// changes who is answered: answers go by notification/question id.
export function agentQuestionSurfaceStreamId(notification: PentacleNotification) {
  const surfaced = typeof notification.surfaced_to_stream_id === 'string'
    ? notification.surfaced_to_stream_id.trim()
    : '';
  return surfaced || agentQuestionStreamId(notification);
}

export function isSecretViewQuestionNotification(notification: PentacleNotification) {
  const question = notification.question as ExtendedAgentQuestionPayload | null | undefined;
  return isSecretViewCardEnvelope(question?.card)
    || (Array.isArray(question?.questions) && question.questions.some(item => isSecretViewCardEnvelope(item?.card)));
}

// A settled secret view record is final. A late open record for the same
// notification cannot reopen it, in any chat and after a chat is reopened.
export function keepSettledSecretViews(
  held: readonly PentacleNotification[], next: PentacleNotification[],
): PentacleNotification[] {
  const pending = (record: PentacleNotification) =>
    record.state === 'open' && record.question?.state === 'open' && record.question?.answer == null;
  let kept = next;
  for (let index = 0; index < next.length; index += 1) {
    const record = next[index];
    if (!pending(record) || !isSecretViewQuestionNotification(record)) continue;
    const settled = held.find(item => item.notification_id === record.notification_id);
    if (!settled || pending(settled) || !isSecretViewQuestionNotification(settled)) continue;
    if (kept === next) kept = next.slice();
    kept[index] = settled;
  }
  return kept;
}

export type InlineSecretView = PentacleQuestionCardSecretView & {
  request_id: string;
  status: 'pending' | 'shown' | 'failed' | 'expired' | 'declined';
  resolvedAt: string | null;
};

export function inlineSecretViewForChat(
  notification: PentacleNotification,
  { streamId, generation, threadId, assistantHome = false }: {
    streamId: string;
    generation?: string | null;
    threadId?: string;
    assistantHome?: boolean;
  },
): InlineSecretView | null {
  if (!isAgentQuestionNotification(notification) || agentQuestionSurfaceStreamId(notification) !== streamId) return null;
  const question = notification.question as ExtendedAgentQuestionPayload | null | undefined;
  if (!question || typeof question.question_id !== 'string' || !question.question_id.trim()
    || !isSecretViewCardEnvelope(question.card) || (Array.isArray(question.questions) && question.questions.length)) return null;
  const view = parseQuestionCard(question.card, { responseMode: question.response_mode, options: question.options })?.secret_view;
  if (!view || view.asker_stream_id !== question.producer_stream_id) return null;
  const surfacedHome = assistantHome && question.assistant_home === true && notification.surfaced_to_stream_id === streamId;
  if (view.asker_stream_id === streamId ? view.asker_generation !== generation : !surfacedHome) return null;
  if (question.origin_thread_id != null && question.origin_thread_id !== threadId
    && !(surfacedHome && question.assistant_home === true && !threadId)) return null;

  const expired = notification.state === 'expired' || question.state === 'expired';
  const pending = notification.state === 'open' && question.state === 'open' && question.answer == null;
  const selections = question.answer?.selections;
  const status = expired ? 'expired' : pending ? 'pending'
    : question.answer?.text === 'Shown' ? 'shown'
    : question.answer?.text === 'Failed' ? 'failed'
    : Array.isArray(selections) && selections.length === 1 && selections[0] === 'not_shown' ? 'declined' : null;
  if (!status) return null;
  return {
    ...view,
    request_id: question.question_id,
    status,
    resolvedAt: notification.resolved_at ?? notification.resolution?.at ?? null,
  };
}

export function snoozedAgentQuestionUntil(notification: PentacleNotification, now = Date.now()) {
  return isAgentQuestionNotification(notification) && notification.state === 'open' && notification.question?.state === 'open'
    ? futureQuestionSnooze(notification.question, now) : null;
}

export function isOpenAgentQuestionNotification(notification: PentacleNotification) {
  return notification.state === 'open' && (!notification.question || notification.question.state === 'open')
    && !snoozedAgentQuestionUntil(notification);
}

export function selectOpenAgentQuestionStreamIds(
  notifications: readonly PentacleNotification[] | null | undefined,
) {
  const streamIds = new Set<string>();
  for (const notification of notifications || []) {
    if (!isAgentQuestionNotification(notification) || isSecretViewQuestionNotification(notification) || !isOpenAgentQuestionNotification(notification)) continue;
    const streamId = agentQuestionSurfaceStreamId(notification);
    if (streamId) streamIds.add(streamId);
  }
  return streamIds;
}

export function selectOpenAgentQuestionNotificationsForStream(
  notifications: readonly PentacleNotification[] | null | undefined,
  streamId: string,
) {
  return (notifications || []).filter(
    (notification) =>
      isAgentQuestionNotification(notification) &&
      !isSecretViewQuestionNotification(notification) &&
      isOpenAgentQuestionNotification(notification) &&
      agentQuestionSurfaceStreamId(notification) === streamId &&
      !!notification.question,
  );
}

type ExtendedAgentQuestionPayload = PentacleAgentQuestionPayload & {
  producer_provider?: string;
  allow_custom?: boolean;
  header?: string;
  title?: string;
  prompt?: string;
  body?: string;
  questions?: ExtendedAgentQuestionPayload[];
  origin_thread_id?: string | null;
};

// Label and description are drawn in the device zone by the chat converter, against the time the
// question was asked; each `value` (what an answer selects) stays as delivered.
function optionsForQuestion(question: ExtendedAgentQuestionPayload, createdAt: string | undefined, typed = false) {
  if (String(question.response_mode) === 'free_text') {
    return { options: [], optionValues: new Map<number, string>() };
  }
  const sourceOptions = question.options.length > 0
    ? question.options
    : [{ label: 'Acknowledge', value: 'ack' }];
  const drawn = localizeQuestionOptions(sourceOptions, createdAt);
  const optionValues = new Map<number, string>();
  const options = sourceOptions.map((option, index) => {
    const typedOption = drawn[index] as typeof option & { description?: string };
    const cardIndex = index + 1;
    optionValues.set(cardIndex, option.value);
    return {
      index: cardIndex,
      label: typedOption.label || option.value,
      ...(typeof typedOption.description === 'string' && typedOption.description.trim()
        ? { description: typedOption.description }
        : {}),
      meta: false,
      // A typed card draws the group, number entry and picture of an option; its value
      // is what an answer selects.
      ...(typed ? {
        value: option.value,
        ...(option.group ? { group: option.group, chip: option.chip } : {}),
        ...(option.entry ? { entry: option.entry } : {}),
        ...(option.image ? { image: option.image } : {}),
      } : {}),
    };
  });
  return { options, optionValues };
}

// A typed question card is answered on the question deck card, where its own controls are drawn; other surfaces leave it there.
export const isTypedQuestionModel = (model: DurableQuestionCardModel) =>
  model.items.some((item) => !!(item.question as { typed_card?: unknown }).typed_card || Object.hasOwn(item.question, 'invalid_plan'));

// The device zone the drawn texts are in. A caller that builds many models reads it once per pass.
export function deviceTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

// Converting a question's words to the device zone costs more than the Chats list and deck passes that
// ask for its model, so a model is built once per notification object and zone and reused until either changes.
const builtModels = new WeakMap<PentacleNotification, { zone: string; model: DurableQuestionCardModel | null }>();

export function durableQuestionCardModel(
  notification: PentacleNotification,
  zone = deviceTimeZone(),
): DurableQuestionCardModel | null {
  const held = builtModels.get(notification);
  if (held?.zone === zone) return held.model;
  const model = buildDurableQuestionCardModel(notification);
  builtModels.set(notification, { zone, model });
  return model;
}

function buildDurableQuestionCardModel(notification: PentacleNotification): DurableQuestionCardModel | null {
  const agentQuestion = notification.question;
  const localize = utcLocalizer(notification.created_at);
  if (!agentQuestion || isSecretViewQuestionNotification(notification)) return null;
  const contractQuestion = agentQuestion as ExtendedAgentQuestionPayload;
  const rawItems = Array.isArray(contractQuestion.questions) && contractQuestion.questions.length > 0
    ? contractQuestion.questions
    : [contractQuestion];
  const items = rawItems.map((raw, index): DurableQuestionItemModel => {
    const responseMode = String(raw.response_mode || contractQuestion.response_mode);
    const normalized = {
      ...raw,
      response_mode: responseMode,
      options: Array.isArray(raw.options) ? raw.options : contractQuestion.options,
    } as ExtendedAgentQuestionPayload;
    // The card of a question this build cannot read is dropped whole: the generic card shows.
    // Its text is converted after the card is read, so the reader's length limits apply to the words as delivered.
    const card = localizeQuestionCard(parseQuestionCard(raw.card, { responseMode, options: normalized.options }), notification.created_at);
    const { options, optionValues } = optionsForQuestion(normalized, notification.created_at, card !== null);
    // A secret question stays one when its card cannot be read here: it is never a plain answerable question.
    const rawCard = raw.card as { kind?: unknown; subkind?: unknown } | null | undefined;
    const secretKind = card?.subkind === 'secret' || (!!rawCard && typeof rawCard === 'object' && rawCard.kind === 'input' && rawCard.subkind === 'secret');
    // Ordinary choices accept an own answer even when older envelopes omit allow_custom.
    const allowCustom = !secretKind;
    const askedHeader = raw.header || raw.title || notification.title || 'Agent question';
    const question: PentacleQuestion = {
      header: localize(askedHeader),
      asked_header: askedHeader,
      prompt: localize(raw.prompt || raw.body || (rawItems.length === 1 ? notification.body : '') || `Question ${index + 1}`),
      options,
      multiSelect: responseMode === 'multi_choice',
      free_text: responseMode === 'free_text',
      response_mode: responseMode,
      allow_custom: allowCustom,
      // Older choice rows can accept ordinary replies but still refuse the reserved Skip text.
      can_skip: responseMode === 'free_text' || secretKind || raw.allow_custom === true,
      question_id: raw.question_id || contractQuestion.question_id,
      ...(questionSnoozeSupported(raw) ? { snoozed_until: raw.snoozed_until }
        : questionSnoozeSupported(contractQuestion) ? { snoozed_until: contractQuestion.snoozed_until } : {}),
      min_select: 1,
      ...(card ? { typed_card: card } : {}),
      ...(!card && rawCard && typeof rawCard === 'object' && Object.hasOwn(rawCard, 'plan') ? { invalid_plan: true } : {}),
      ...(secretKind ? { secret_kind: true } : {}),
    } as PentacleQuestion;
    return {
      question,
      questionId: String(raw.question_id || contractQuestion.question_id || ''),
      optionValues,
      allowCustom,
      responseMode,
    };
  });
  const first = items[0];
  const question: PentacleQuestion = items.length === 1
    ? first.question
    : ({
      header: localize(notification.title || 'Agent questions'),
      asked_header: notification.title || 'Agent questions',
      prompt: localize(notification.body || 'Answer each question.'),
      options: [],
      multi: true,
      questions: items.map((item, index) => ({ ...item.question, index })),
    } as PentacleQuestion);
  return {
    notification,
    question,
    items,
    optionValues: first.optionValues,
    allowCustom: first.allowCustom,
    responseMode: first.responseMode,
  };
}
