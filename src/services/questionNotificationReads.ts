import type { PentacleNotification } from 'pentacle-chat-core';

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
  snoozed_until?: string | null;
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
    if (projection?.producer === producer && projection.question?.question_id === row.question_id) {
      merged.set(id, { ...existing, ...projection });
      continue;
    }
    // An uncapped row is enough to update an already projected card. It is
    // not enough to place a newly recovered card after its lookup fails.
    if (!existing?.question) continue;
    const nextQuestion = { ...existing.question };
    if (Object.hasOwn(row, 'snoozed_until')) nextQuestion.snoozed_until = row.snoozed_until;
    else delete nextQuestion.snoozed_until;
    merged.set(id, { ...existing, question: nextQuestion });
  }
  for (const [questionId, notificationId] of byQuestion) {
    if (!listed.has(questionId) && !frameAfterRead(notificationId)) merged.delete(notificationId);
  }
  return [...merged.values()];
}
