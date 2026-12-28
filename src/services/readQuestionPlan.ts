import { uuid } from 'expo-modules-core';
import { readThreadLedger } from './pentacleStream';
import { PLAN_UNAVAILABLE, verifiedPlan, type PlanBinding } from './questionPlan';

export async function readQuestionPlan(binding: PlanBinding): Promise<string> {
  const id = 'plan-' + uuid.v4();
  const response = await readThreadLedger({ type: 'prompt.status', question_id: binding.questionId }, id)
    .catch(() => null);
  const markdown = verifiedPlan(response, id, binding);
  if (!markdown) throw new Error(PLAN_UNAVAILABLE);
  return markdown;
}
