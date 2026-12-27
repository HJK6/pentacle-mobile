// Keep the real transport, history cursor and login lifecycle. Only the socket and disk are fake.
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
import { connect, flush } from './helpers/outboxTransport';
import { getAssistantStreamId } from '../src/config/local';

const home = getAssistantStreamId();

const session = {
  stream_id: home, session_kind: 'assistant_composite', host: 'home', provider: 'composite',
  session_name: 'assistant', session_generation: 'test-home', online: true, bootstrap_state: 'ready',
};
const profile = { name: 'Brook', primary: false, hidden_boards: [] as string[], first_seq: 4 };
const answer = (seq: number, name: string) => ({
  ...session, session_id: home, kind: 'ASSIST_TEXT', text: 'Answer ' + seq, daemon_seq: seq,
  timestamp: new Date(Date.UTC(2026, 11, 22, 0, 0, seq)).toISOString(),
  message_id: 'a' + seq, reply_to_message_id: 'outside-the-page',
  raw: { assistant_composite: true, home_people: [name] },
});
const original = global.WebSocket;
let journey: Awaited<ReturnType<typeof connect>>;
beforeEach(async () => {
  journey = await connect([session]);
  journey.socket.message({ type: 'snapshot', sessions: [session], events: [], home_profile: profile });
});
afterEach(() => {
  journey?.cleanup();
  journey?.stream.__resetPentacleStreamForTests();
  global.WebSocket = original;
});

test('mount crosses two hidden pages using the shared cursor and stops at the first visible answer', async () => {
  const { socket, stream } = journey;
  const reads = () => socket.frames('request_stream_events').filter(f => f.stream_id === home);
  const page = async (seq: number, recipient = 'River') => {
    socket.message({
      type: 'request_stream_events.ok', request_id: reads().at(-1)!.request_id, stream_id: home,
      session_generation: session.session_generation, events: [answer(seq, recipient), answer(seq - 1, 'River')],
    });
    await flush();
  };
  const mounted = stream.requestStreamEvents(home, 2, { purpose: 'mount-fetch' });
  await page(10);
  expect(reads().at(-1)?.before_daemon_seq).toBe(9);
  await page(8);
  expect(reads().at(-1)?.before_daemon_seq).toBe(7);
  await page(6, 'Brook');
  expect((await mounted).map(row => row.daemon_seq)).toEqual([6]);
  expect(reads().map(f => f.before_daemon_seq)).toEqual([undefined, 9, 7]);
  expect(stream.getPentacleStreamState().eventBucketsByStream?.[home].events.map(e => e.daemon_seq)).toEqual([6]);
  const older = stream.requestStreamEvents(home, 2, { purpose: 'older-page' });
  expect(reads().at(-1)?.before_daemon_seq).toBe(5);
  // The first accepted input was on a shared thread at 4. Its Home history skips that sequence.
  socket.message({ type: 'request_stream_events.ok', request_id: reads().at(-1)!.request_id,
    stream_id: home, session_generation: session.session_generation,
    events: [answer(3, 'Brook'), answer(2, 'River')] });
  expect(await older).toEqual([]);
  expect(reads()).toHaveLength(4);
  expect(stream.selectStreamSlice(stream.getPentacleStreamState(), home).hasOlderHistoryPage).toBe(false);
});

test('desk visibility events respect the snapshot revision and cannot restore a signed-out profile', async () => {
  const { socket, stream } = journey;
  const change = (boards_revision: number, hidden_boards: unknown) => socket.message({
    type: 'dashboard.visibility.changed', hidden_boards, boards_revision,
  });
  socket.message({ type: 'snapshot', sessions: [session], events: [],
    home_profile: { ...profile, hidden_boards: ['design'], boards_revision: 3 } });
  change(2, []);
  change(4, [false]);
  expect(stream.getPentacleStreamState().homeProfile?.hidden_boards).toEqual(['design']);
  change(4, ['weather']);
  expect(stream.getPentacleStreamState().homeProfile?.hidden_boards).toEqual(['weather']);
  expect(socket.frames('home.dashboards')).toHaveLength(0);
  stream.setPentacleAuthToken(null);
  change(5, ['music']);
  expect(stream.getPentacleStreamState().homeProfile).toBeUndefined();
  expect(stream.getPentacleStreamState().notifications).toEqual([]);
  expect(stream.getPentacleStreamState().events).toEqual([]);
});

describe('credential refusal clears named Home', () => {
  function populate() {
    const { socket, stream } = journey;
    const timestamp = answer(5, 'Brook').timestamp;
    socket.message({
      type: 'snapshot', events: [answer(5, 'Brook')],
      sessions: [{
        ...session, working: false, last_text: 'shared preview', last_event_at: timestamp, last_kind: 'ASSIST_TEXT',
        last_text_provenance: { schema_version: 1, kind: 'notification.answer', tell_id: 'fixture', injected_text: 'shared preview' },
        draft: 'shared draft',
      }],
      home_profile: { ...profile, hidden_boards: ['design'] },
      notifications: [{
        notification_id: 'card', title: 'Question', body: 'Detail', severity: 'info',
        producer: 'agent_question.v1', state: 'open', created_at: timestamp, updated_at: timestamp,
        home_people: ['Brook'], surfaced_to_stream_id: home,
      }],
    });
    const current = stream.getPentacleStreamState();
    expect(current.homeProfile?.hidden_boards).toEqual(['design']);
    expect(current.notifications.map(n => n.notification_id)).toEqual(['card']);
    expect(current.eventBucketsByStream?.[home]?.events.map(e => e.message_id)).toEqual(['a5']);
    return journey;
  }

  test.each(['operator_auth_invalid', 'authentication_required', 'operator_credential_revoked'])(
    'ends the cached view on %s', reason => {
      const { stream, socket } = populate();
      if (reason === 'operator_credential_revoked') {
        Reflect.apply(socket.onclose!, socket, [{ code: 1008, reason }]);
      } else {
        socket.message({ type: 'hello.error', error_code: reason });
      }
      socket.message({ type: 'dashboard.visibility.changed', hidden_boards: ['weather'], boards_revision: 9 });
      const current = stream.getPentacleStreamState();
      expect(current.lastError).toBe(reason);
      expect(current.homeProfile).toBeUndefined();
      expect(current.events).toEqual([]);
      expect(current.eventBucketsByStream?.[home]?.events ?? []).toEqual([]);
      expect(current.notifications).toEqual([]);
    },
  );

  test('refusal retires the shared preview in both list and transcript', () => {
    const { stream, socket } = populate();
    socket.message({ type: 'hello.error', error_code: 'operator_auth_invalid' });
    const current = stream.getPentacleStreamState();
    const summary = current.sessions.find(s => s.stream_id === home);
    const detail = stream.selectStreamSlice(current, home, { visibleCount: 'all' }).detail;
    expect({
      text: summary?.last_text, draft: summary?.draft, provenance: summary?.last_text_provenance,
      transcript: detail?.transcriptItems.map(item => item.text) ?? [],
    }).toEqual({ text: '', draft: '', provenance: undefined, transcript: [] });
  });

  test.each(['revoked', 'credential_revoked'])('retires the named view on auth.error %s', reason => {
    const { stream, socket } = populate();
    socket.message({ type: 'auth.error', error: reason });
    const current = stream.getPentacleStreamState();
    expect(current.lastError).toBe(reason);
    expect(current.homeProfile).toBeUndefined();
    expect(current.notifications).toEqual([]);
    expect(current.eventBucketsByStream?.[home]?.events ?? []).toEqual([]);
    expect(current.sessions.find(s => s.stream_id === home)?.last_text).toBe('');
    expect(current.events).toEqual([]);
  });

  test('revocation discards waiting Home rows through timer expiry and close', () => {
    const { stream, socket } = populate();
    socket.message({ type: 'chat.event', event: answer(6, 'Brook') });
    socket.message({ type: 'chat.event', event: answer(7, 'River') });
    const rows = () => stream.getPentacleStreamState().eventBucketsByStream?.[home]?.events.map(e => e.daemon_seq) ?? [];
    expect(rows()).toContain(6);
    socket.message({ type: 'auth.error', error: 'revoked' });
    const immediate = rows();
    jest.advanceTimersByTime(500);
    const expired = rows();
    socket.close();
    expect([immediate, expired, rows()]).toEqual([[], [], []]);
  });

  test('an ordinary socket drop keeps the same view', () => {
    const { stream, socket } = populate();
    socket.close();
    const current = stream.getPentacleStreamState();
    expect(current.homeProfile?.hidden_boards).toEqual(['design']);
    expect(current.notifications.map(n => n.notification_id)).toEqual(['card']);
    expect(current.eventBucketsByStream?.[home]?.events.map(e => e.message_id)).toEqual(['a5']);
  });
});

test('first admission unlocks a buried Home reply on the original socket', async () => {
  const { socket, stream } = journey;
  socket.message({ type: 'snapshot', sessions: [session], events: [],
    home_profile: { name: 'Brook', primary: false, hidden_boards: ['design'] } });
  const reads = () => socket.frames('request_stream_events').filter(f => f.stream_id === home);
  const page = async (...events: ReturnType<typeof answer>[]) => {
    socket.message({ type: 'request_stream_events.ok', request_id: reads().at(-1)!.request_id,
      stream_id: home, session_generation: session.session_generation, events });
    await flush();
  };
  const started = (name: string, first_seq: number) => socket.message({ type: 'home.started', name, first_seq });
  started('River', 1);
  started('Brook', 0);
  expect(stream.getPentacleStreamState().homeProfile?.first_seq).toBeUndefined();

  // A shared thread input at 4 may be accepted while a Home read is in flight.
  const mounted = stream.requestStreamEvents(home, 2, { purpose: 'mount-fetch' });
  started('Brook', 4);
  started('Brook', 9);
  await page(answer(10, 'River'), answer(9, 'River'));
  expect(reads().at(-1)?.before_daemon_seq).toBe(9);
  await page(answer(8, 'Brook'), answer(7, 'River'));
  expect((await mounted).map(event => event.daemon_seq)).toEqual([8]);
  expect(stream.getPentacleStreamState().homeProfile).toEqual({ ...profile, hidden_boards: ['design'] });
  const older = stream.requestStreamEvents(home, 2, { purpose: 'older-page' });
  await page(answer(5, 'River'), answer(3, 'Brook'));
  expect(await older).toEqual([]);
  expect(reads().map(frame => frame.before_daemon_seq)).toEqual([undefined, 9, 7]);
  expect(stream.selectStreamSlice(stream.getPentacleStreamState(), home).hasOlderHistoryPage).toBe(false);
});
