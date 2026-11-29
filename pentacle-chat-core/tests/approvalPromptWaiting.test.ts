import assert from 'node:assert/strict';
import test from 'node:test';

import {
  initialPentacleStreamState,
  markOptimisticAckedByRequestId,
  markOptimisticApprovalWaitingByRequestId,
  markOptimisticFailedByRequestId,
  markOptimisticIndeterminateByRequestId,
  recordOptimisticSendAcceptanceByRequestId,
  retryOptimisticSend,
  selectSessionDetail,
  sendOptimisticMessage,
  type PentacleSessionSummary,
  type PentacleStreamState,
} from '../src/index.ts';

// Receipt gap 6: a send whose approval prompt interrupted it after the body may
// have been pasted comes back committed pending proof with reason
// provider_prompt_waiting. It stays unresolved as "Not delivered: approval
// prompt waiting" with no Retry; a later landed or not_landed receipt resolves it.

const STREAM_ID = 'host_c:codex:one';
const OPTIMISTIC_ID = 'optimistic_host_c_codex_one_1';
const REQUEST_ID = 'send-req-1';
const CREATED_AT = Date.parse('2026-05-16T12:00:00.000Z');

function session(): PentacleSessionSummary {
  return {
    stream_id: STREAM_ID,
    host: 'host_c',
    provider: 'codex',
    session_name: 'one',
    last_event_at: '2026-05-16T12:00:00.000Z',
    last_text: '',
    last_kind: '',
    draft: '',
    pending: false,
    working: false,
    online: true,
  };
}

function created(): PentacleStreamState {
  return sendOptimisticMessage({ ...initialPentacleStreamState, connected: true, sessions: [session()] }, {
    streamId: STREAM_ID,
    text: 'hello',
    optimisticId: OPTIMISTIC_ID,
    requestId: REQUEST_ID,
    createdAt: CREATED_AT,
    windowStartedAt: CREATED_AT,
  });
}

function waiting(): PentacleStreamState {
  return markOptimisticApprovalWaitingByRequestId(created(), REQUEST_ID, CREATED_AT + 1);
}

function item(state: PentacleStreamState) {
  return selectSessionDetail(state, STREAM_ID, { visibleCount: 'all' })
    ?.transcriptItems.find((row) => row.optimisticId === OPTIMISTIC_ID);
}

test('approval-prompt committed send shows approval waiting, never Sent', () => {
  const state = waiting();
  assert.equal(state.optimisticSends?.[OPTIMISTIC_ID]?.status, 'indeterminate');
  assert.equal(state.optimisticSends?.[OPTIMISTIC_ID]?.approval_prompt_waiting, true);
  assert.equal(item(state)?.receiptCaption, 'approval_waiting');
  assert.notEqual(item(state)?.sendState, 'failed');
  // A later pending receipt without a definitive outcome keeps it unresolved.
  const repeated = markOptimisticIndeterminateByRequestId(state, REQUEST_ID, CREATED_AT + 1_800_001);
  assert.equal(item(repeated)?.receiptCaption, 'approval_waiting');
});

test('approval-prompt committed send refuses Retry', () => {
  const state = waiting();
  assert.equal(retryOptimisticSend(state, OPTIMISTIC_ID, CREATED_AT + 2), state);
});

test('a later landed receipt resolves approval waiting to Sent', () => {
  // The client records the landed receipt's provider-queue answer, then acks.
  const landed = recordOptimisticSendAcceptanceByRequestId(waiting(), REQUEST_ID, { provider_queued: false });
  const state = markOptimisticAckedByRequestId(landed, REQUEST_ID, CREATED_AT + 2);
  assert.equal(state.optimisticSends?.[OPTIMISTIC_ID]?.status, 'acked');
  assert.equal(item(state)?.receiptCaption, 'sent');
});

test('a later not_landed receipt fails it, and its Retry starts a clean attempt', () => {
  const failed = markOptimisticFailedByRequestId(waiting(), REQUEST_ID, 'not_landed', CREATED_AT + 2);
  assert.equal(item(failed)?.sendState, 'failed');
  assert.notEqual(item(failed)?.receiptCaption, 'approval_waiting');
  // The client rotates the request id for the retried attempt.
  const retried = retryOptimisticSend(failed, OPTIMISTIC_ID, CREATED_AT + 3);
  const send = retried.optimisticSends?.[OPTIMISTIC_ID];
  assert.equal(send?.status, 'dispatched');
  assert.notEqual(send?.approval_prompt_waiting, true);
  const pending = markOptimisticIndeterminateByRequestId(retried, REQUEST_ID, CREATED_AT + 4);
  assert.equal(item(pending)?.receiptCaption, 'sending');
});

test('committed pending for other reasons keeps Sending', () => {
  const state = markOptimisticIndeterminateByRequestId(created(), REQUEST_ID, CREATED_AT + 1);
  assert.equal(state.optimisticSends?.[OPTIMISTIC_ID]?.approval_prompt_waiting, undefined);
  assert.equal(item(state)?.receiptCaption, 'sending');
});

test('approval waiting never demotes a resolved send', () => {
  for (const resolve of [
    (state: PentacleStreamState) => markOptimisticAckedByRequestId(state, REQUEST_ID, CREATED_AT + 1),
    (state: PentacleStreamState) => markOptimisticFailedByRequestId(state, REQUEST_ID, 'not_landed', CREATED_AT + 1),
  ]) {
    const resolved = resolve(created());
    assert.equal(markOptimisticApprovalWaitingByRequestId(resolved, REQUEST_ID, CREATED_AT + 2), resolved);
  }
  const unknown = created();
  assert.equal(markOptimisticApprovalWaitingByRequestId(unknown, 'unknown-request', CREATED_AT + 2), unknown);
});
