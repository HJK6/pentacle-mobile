import { threadAppendFrame, threadStatusFrame } from '../src/services/threadSendProtocol';
const intent = { threadId: 'thread-a', requestId: 'send-a', input: 'First line\n second', expectedLead: { stream_id: 'fixture:lead', generation: 'gen-a' } };
test('append preserves immutable wire fields and status uses a different read request', () => {
  expect(threadAppendFrame(intent)).toEqual({ type: 'thread_ledger.thread.append.v1', thread_id: 'thread-a', request_id: 'send-a', input: intent.input, expected_lead: intent.expectedLead });
  expect(threadStatusFrame('thread-a', 'send-a', 'read-a')).toEqual({ type: 'thread_ledger.thread.append.status', thread_id: 'thread-a', original_request_id: 'send-a', request_id: 'read-a' });
  expect(() => threadStatusFrame('thread-a', 'send-a', 'send-a')).toThrow();
});
test('a retry frame requires matching explicit non-delivery evidence', () => {
  const retry = { ...intent, requestId: 'retry-a', retryOf: 'send-a' };
  const proof = { threadId: 'thread-a', originalRequestId: 'send-a', readRequestId: 'read-a', state: 'not_delivered', dispatchId: 'route-a' as const };
  expect(() => threadAppendFrame(retry)).toThrow();
  expect(() => threadAppendFrame(retry, { ...proof, state: 'unknown' })).toThrow();
  expect(() => threadAppendFrame(retry, { ...proof, threadId: 'thread-b' })).toThrow();
  expect(threadAppendFrame(retry, proof)).toMatchObject({ request_id: 'retry-a', retry_of: 'send-a', thread_id: 'thread-a', input: intent.input, expected_lead: intent.expectedLead });
});
