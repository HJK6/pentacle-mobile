import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { ReadQuestionCard } from './typedQuestionCard';

export type PlanBinding = {
  notificationId: string;
  questionId: string;
  planRevision: string;
  threadId?: string;
};

export const PLAN_UNAVAILABLE = 'Could not verify this plan. Try again.';
export const PLAN_CHANGED = 'This plan changed. Open the new question to answer.';

export function planRevisionOf(question: object | undefined) {
  return (question as { typed_card?: ReadQuestionCard } | undefined)?.typed_card?.plan?.revision;
}

export const hasPlan = (question: object | undefined) => !!planRevisionOf(question) || (!!question && Object.hasOwn(question, 'invalid_plan'));

export const validRevision = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

// Never expose Markdown to the notification model. Validate the bytes before parsing,
// including the original line endings and trailing newline.
export function verifiedPlan(value: unknown, requestId: string, binding: PlanBinding): string | null {
  if (!record(value) || value.type !== 'prompt.status.ok' || value.request_id !== requestId || value.ok !== true) return null;
  const q = value.question;
  if (!record(q) || q.state !== 'open' || !binding.questionId || !binding.notificationId
    || q.question_id !== binding.questionId || q.notification_id !== binding.notificationId
    || (binding.threadId !== undefined && q.current_thread_id !== binding.threadId)
    || !record(q.envelope) || q.envelope.question_id !== binding.questionId) return null;
  const card = q.envelope.card;
  if (!record(card) || card.v !== 1 || card.kind !== 'decision' || !record(card.plan)
    || card.plan.revision !== binding.planRevision || !validRevision(binding.planRevision)) return null;
  const text = card.plan.markdown;
  if (typeof text !== 'string' || !text.trim() || text.length > 65536 || /[\0\uD800-\uDFFF]/u.test(text)) return null;
  const bytes = utf8ToBytes(text);
  return bytes.length <= 65536 && bytesToHex(sha256(bytes)) === binding.planRevision ? text : null;
}
