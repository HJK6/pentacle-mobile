import type { AgentQuestionResponseMode, PentacleNotification } from 'pentacle-chat-core';

const producer = 'agent_question.v1';

export function isOpenDurableNotification(record: PentacleNotification): boolean {
  return record.producer === producer && record.state === 'open'
    && record.question?.state === 'open' && !!record.question.question_id;
}

export function mergeCappedNotificationRead(
  held: readonly PentacleNotification[],
  rows: readonly PentacleNotification[],
  frameAfterRead: (id: string) => boolean,
  lookup = false,
): PentacleNotification[] {
  const merged = new Map(rows.filter(row => !frameAfterRead(row.notification_id))
    .map(row => [row.notification_id, row]));
  for (const record of held) {
    if (frameAfterRead(record.notification_id)
      || ((lookup || isOpenDurableNotification(record)) && !merged.has(record.notification_id))) {
      merged.set(record.notification_id, record);
    }
  }
  return [...merged.values()];
}

export type OpenQuestionRow = {
  state?: string;
  question_id?: string;
  notification_id?: string;
  producer_stream_id?: string;
  producer_provider?: string;
  created_at?: string;
  updated_at?: string;
  dedup_key?: string;
  spec_id?: string | null;
  snoozed_until?: string | null;
  envelope?: {
    title?: string;
    body?: string;
    producer_stream_id?: string;
    response_mode?: AgentQuestionResponseMode;
    options?: NonNullable<PentacleNotification['question']>['options'];
    allow_custom?: boolean;
    spec_id?: string | null;
  };
};

export function mergeCompleteQuestionRead(
  held: readonly PentacleNotification[],
  rows: readonly OpenQuestionRow[],
  frameAfterRead: (id: string) => boolean,
  projections: readonly PentacleNotification[] = [],
): PentacleNotification[] {
  const merged = new Map(held.map(record => [record.notification_id, record]));
  const projected = new Map(projections.map(record => [record.notification_id, record]));
  const byQuestion = new Map(held.filter(isOpenDurableNotification)
    .map(record => [record.question!.question_id, record.notification_id]));
  const listed = new Set<string>();
  for (const row of rows) {
    if (!row || row.state !== 'open' || !row.question_id) continue;
    listed.add(row.question_id);
    const id = byQuestion.get(row.question_id) || row.notification_id;
    if (!id || frameAfterRead(id)) continue;
    const existing = merged.get(id);
    if (existing && !isOpenDurableNotification(existing)) continue;
    const projection = projected.get(id);
    if (projection) {
      merged.set(id, { ...existing, ...projection });
      continue;
    }
    const envelope = row.envelope;
    const asker = row.producer_stream_id || envelope?.producer_stream_id;
    const question = existing?.question ?? (asker && envelope?.response_mode ? {
      ...envelope,
      question_id: row.question_id,
      producer_stream_id: asker,
      producer_provider: row.producer_provider,
      spec_id: row.spec_id ?? envelope.spec_id,
      response_mode: envelope.response_mode,
      options: Array.isArray(envelope.options) ? envelope.options : [],
      state: 'open',
      answer: null,
    } : null);
    if (!question) continue;
    const nextQuestion: NonNullable<PentacleNotification['question']> = { ...question };
    if (Object.hasOwn(row, 'snoozed_until')) nextQuestion.snoozed_until = row.snoozed_until;
    else delete nextQuestion.snoozed_until;
    const record = existing ?? {
      notification_id: id,
      producer,
      answer_to_stream_id: asker,
      title: envelope?.title || 'Question',
      body: envelope?.body || '',
      created_at: row.created_at || '',
      updated_at: row.updated_at || row.created_at || '',
      dedup_key: row.dedup_key || '',
      severity: 'info' as const,
      state: 'open' as const,
      actions: [],
      resolution: null,
      ttl_seconds: 0,
      expires_at: '',
      resolved_at: null,
    };
    merged.set(id, { ...record, question: nextQuestion });
  }
  for (const [questionId, notificationId] of byQuestion) {
    if (!listed.has(questionId) && !frameAfterRead(notificationId)) merged.delete(notificationId);
  }
  return [...merged.values()];
}
