import { THREAD_FACT_LABELS, threadFactLabel, type PentacleEvent, type PentacleTranscriptItem } from 'pentacle-chat-core';
import { nativeSourceRows, sourceIdentity } from '../src/components/threads/threadSourceNavigation';
import type { StatusSource } from '../src/services/threadStatus';

test('the phone and Web name a saved fact the same way', () => {
  expect(THREAD_FACT_LABELS).toEqual({ objective: 'Objective set', decision: 'Decision', superseded: 'Superseded', scope: 'Scope set',
    spec_created: 'Spec created', spec_updated: 'Spec updated', goal_created: 'Goal created', goal_updated: 'Goal updated',
    lane_created: 'Lane created', lane_updated: 'Lane updated' });
  expect([{ kind: 'objective' }, { kind: 'decision', active: true }, { kind: 'decision', active: false }, { kind: 'scope' }, { kind: 'check' }]
    .map(threadFactLabel)).toEqual(['Objective set', 'Decision', 'Superseded', 'Scope set', undefined]);
});

test('a fact from an operator message finds that message by its message ID', () => {
  const stream = 'host:claude:lead', timestamp = '2026-12-22T15:00:00Z';
  const event = { stream_id: stream, kind: 'USER', timestamp, daemon_seq: 4, message_id: 'input-1' } as unknown as PentacleEvent;
  const row = { id: 'row-1', eventKey: stream + ':4', isUser: true, timestamp } as unknown as PentacleTranscriptItem;
  const source = (subject_id: string): StatusSource => ({ happened_at: timestamp, subject_kind: 'operator_message', subject_stream: stream, subject_id });
  const found = nativeSourceRows([event], [row], stream, 'generation', [source('input-1'), source('input-2')]);
  expect(found.get(sourceIdentity(source('input-1')))).toBe('row-1');
  expect(found.size).toBe(1);
});
