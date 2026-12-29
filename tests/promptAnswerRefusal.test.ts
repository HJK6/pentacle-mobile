import {authenticate, connect, flush, MockWebSocket, origin, originId} from './helpers/outboxTransport';

test.each([
  ['prompt.error', 'plan_stale'],
  ['prompt.error', 'plan_revision_required'],
  ['prompt.error', 'notification_store_error'],
  ['prompt.answer.error', 'plan_stale'],
  ['prompt.answer.error', 'authentication_required'],
])('%s stops the matching answer on %s', async (type, error_code) => {
  const j = await connect();
  try {
    j.socket.holdAnswers = true;
    const result = j.stream.answerDaemonPrompt({
      questionId: 'current', selections: ['approve'],
      ...(error_code.startsWith('plan_') && {planRevision: 'a'.repeat(64)}),
    }).catch(error => error);
    await flush();
    const [answer] = j.socket.frames('prompt.answer');
    const store = require('../src/services/outboxStore').outboxStore;
    j.socket.message({type, request_id: 'another', error_code});
    await flush();
    expect(store.get(answer.request_id).error).toBeUndefined();
    j.socket.message({type, request_id: answer.request_id, ok: false, error_code});
    await flush();
    expect(store.get(answer.request_id)?.error).toBe(error_code);
    expect(await result).toMatchObject({errorCode: error_code});
    j.socket.message({type: 'session.inventory', sessions: [origin]});
    await flush();
    expect(j.socket.frames('prompt.answer')).toEqual([answer]);
  } finally {
    j.cleanup();
  }
});

test('a refused ordinary answer on replay removes only its own optimistic line', async () => {
  const j = await connect();
  try {
    j.socket.holdAnswers = true;
    const questionId = 'ordinary', notificationId = 'notice';
    const row = (text: string) => j.stream.beginOptimisticQuestionAnswer({
      streamId: originId, text, notificationId, questionId,
    });
    const optimisticId = row('First answer');
    const pending = j.stream.answerDaemonPrompt({questionId, notificationId, optimisticId, text: 'First answer'});
    await flush();
    const [answer] = j.socket.frames('prompt.answer');
    j.socket.close();
    await flush();
    await pending;
    j.stream.queueOptimisticQuestionAnswer(optimisticId);
    const later = row('Second answer');
    jest.advanceTimersByTime(1000);
    const next = MockWebSocket.instances.at(-1)!;
    next.answerError = 'notification_store_error';
    authenticate(next);
    await flush();
    next.message({type: 'snapshot', sessions: [origin], events: []});
    await flush();
    expect(next.frames('prompt.answer')).toEqual([answer]);
    const state = j.stream.getPentacleStreamState();
    expect(state.optimisticSends?.[optimisticId]).toBeUndefined();
    expect(state.optimisticSends?.[later]).toBeDefined();
  } finally {
    j.cleanup();
  }
});
