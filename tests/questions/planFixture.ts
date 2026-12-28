import fixture from '../fixtures/plan_fixtures_v1.json';
import { durableQuestion, SESSION_B } from './fixtures';

export const threadId = 'thr-' + '1'.repeat(32);
type Row = typeof fixture.first;

// The service fixture consists of fragments. Only the full status response
// contains Markdown. Both envelopes carry the question ID from the row.
export function delivery(row: Row, producer = SESSION_B) {
  const base = durableQuestion(producer, row.notification_id);
  const { title, body, card } = row.envelope;
  return { ...base, title, body, question: {
    ...base.question, ...row.envelope, question_id: row.question_id, snoozed_until: null,
    card: { ...card, plan: { revision: card.plan.revision } },
  } };
}
export function status(row: Row, requestId: string, currentThread = threadId) {
  return { type: 'prompt.status.ok', ok: true, request_id: requestId, question: {
    ...row, current_thread_id: currentThread, envelope: { ...row.envelope, question_id: row.question_id },
  } };
}
