import { connect, flush, MockWebSocket, mockDisk, originId } from './helpers/outboxTransport';
import fixture from './fixtures/plan_fixtures_v1.json';

const { first, replacement, conditional } = fixture;
const answer = {
  notificationId: first.notification_id,
  questionId: first.question_id,
  planRevision: first.envelope.card.plan.revision,
  selections: conditional.prompt_answer.selections,
  text: conditional.prompt_answer.text,
};
const outbox = () => require('../src/services/outboxStore').outboxStore as typeof import('../src/services/outboxStore').outboxStore;

async function queue() {
  const offline = await connect();
  try {
    offline.socket.close();
    await flush();
    await offline.stream.answerDaemonPrompt(answer);
    const saved = outbox().snapshot().entries.find(e => e.kind === 'prompt_answer');
    if (saved?.kind !== 'prompt_answer') throw new Error('Missing saved answer');
    expect(saved.frame).toMatchObject(conditional.prompt_answer);
    expect(saved.notificationId).toBe(first.notification_id);
    expect(offline.socket.frames('prompt.answer')).toEqual([]);
    expect([...mockDisk.values()].some(bytes => bytes.toString().includes('North loop'))).toBe(false);
    return saved;
  } finally { offline.cleanup(); }
}

test('offline answer replays the original request once before replacement', async () => {
  const saved = await queue();
  const restored = await connect();
  try {
    await flush();
    expect(restored.socket.frames('prompt.answer')).toEqual([saved.frame]);
    expect(outbox().get(saved.id)).toBeUndefined();
  } finally { restored.cleanup(); }
});

test('a retry after replacement stops on refusal and keeps the words under the old identity', async () => {
  const saved = await queue();
  // Lose the acknowledgement. The second restart sees only the replacement.
  const lost = await connect(undefined, false, [], async () => {
    MockWebSocket.instances.at(-1)!.holdAnswers = true;
  });
  try {
    await flush();
    expect(lost.socket.frames('prompt.answer')).toEqual([saved.frame]);
  } finally { lost.cleanup(); }
  const restored = await connect(undefined, false, [], async () => {
    const socket = MockWebSocket.instances.at(-1)!;
    socket.answerError = 'plan_stale';
    socket.message({ type: 'notification', notification: {
      state: 'open', producer: 'agent_question.v1', notification_id: replacement.notification_id,
      title: replacement.envelope.title, body: replacement.envelope.body, answer_to_stream_id: originId,
      question: { ...replacement.envelope, card: fixture.replacement_list_card, state: 'open',
        question_id: replacement.question_id, producer_stream_id: originId },
      actions: [{ kind: 'yes_no', action_id: 'choose' }],
    } });
  });
  try {
    await flush();
    expect(restored.stream.getPentacleStreamState().notifications.map(row => row.notification_id)).toContain(replacement.notification_id);
    expect(restored.socket.frames('prompt.answer')).toEqual([saved.frame]);
    expect(outbox().get(saved.id)).toMatchObject({
      error: 'plan_stale', notificationId: first.notification_id, frame: conditional.prompt_answer,
    });
    expect(restored.socket.sends()).toEqual([]);
  } finally { restored.cleanup(); }
  const again = await connect();
  try {
    await flush();
    expect(again.socket.frames('prompt.answer')).toEqual([]);
    expect(outbox().get(saved.id)).toMatchObject({ error: 'plan_stale', frame: saved.frame });
  } finally { again.cleanup(); }
});

test('a plain prompt keeps the original offline frame shape', async () => {
  const j = await connect();
  try {
    j.socket.close();
    await flush();
    await j.stream.answerDaemonPrompt({ questionId: first.question_id, text: answer.text });
    const saved = outbox().snapshot().entries.find(e => e.kind === 'prompt_answer');
    if (saved?.kind !== 'prompt_answer') throw new Error('Missing saved answer');
    expect(saved.frame).toEqual({ type: 'prompt.answer', request_id: saved.id, question_id: first.question_id, text: answer.text });
  } finally { j.cleanup(); }
});
