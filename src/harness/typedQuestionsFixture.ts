import { Asset } from 'expo-asset';
import type { PentacleNotification, PentacleSessionSummary } from 'pentacle-chat-core';
import type { HarnessFixture } from './screenshotFixtures';
import { ASSISTANT_STREAM_ID } from '../services/assistantIdentity';
import cards from '../../tests/fixtures/typed_cards_v1.json';

// The twelve approved typed question cards, as the daemon would deliver them, with synthetic
// pictures standing in for their blobs. Open one with /pentacle/questions?notificationId=typed-<id>.
const SCREENS = [
  require('../../assets/harness/question-screen-1.png'), require('../../assets/harness/question-screen-2.png'),
  require('../../assets/harness/question-screen-3.png'), require('../../assets/harness/question-screen-4.png'),
  require('../../assets/harness/question-screen-5.png'), require('../../assets/harness/question-screen-6.png'),
  require('../../assets/harness/question-screen-7.png'), require('../../assets/harness/question-screen-8.png'),
];
const LAYOUTS = [
  require('../../assets/harness/question-layout-1.png'), require('../../assets/harness/question-layout-2.png'),
  require('../../assets/harness/question-layout-3.png'),
];
const PLATE = require('../../assets/harness/question-plate.png');

const hex = (n: number) => `${'c'.repeat(62)}${n.toString(16).padStart(2, '0')}`;
const SOURCES: Record<string, string> = {
  spend: 'Bulletproofing', send: 'Foreclosure lists', limit: 'Front desk', permission: 'Proposals', routine: 'P2S',
  decision: 'Lanes', 'decision-pictures': 'Lanes', action: 'Voice-text fix', 'action-code': 'Claude sign-in',
  input: 'Coupling nut', check: 'Daemon alerts', review: 'GovCon', secret: 'Client site domains', 'secret-login': 'Bid portal',
};

export function typedQuestionsFixture(sources: readonly unknown[] = cards.cards): HarnessFixture {
  const now = new Date().toISOString();
  const pictures: Record<string, string> = {};
  let serial = 0;
  const blob = (source: unknown) => {
    const sha = hex(++serial);
    pictures[sha] = Asset.fromModule(source as number).uri;
    return { sha, mime: 'image/png', bytes: 1 };
  };
  const session = (id: string, title: string): PentacleSessionSummary => ({
    stream_id: id, host: 'hosta', provider: id === ASSISTANT_STREAM_ID ? 'composite' : 'codex',
    session_name: id === ASSISTANT_STREAM_ID ? 'assistant' : id.split(':')[1], title,
    online: true, working: false, draft: '', pending: false, last_event_at: now, last_kind: 'ASSIST_TEXT', last_text: 'Waiting for you.',
  });
  const sessions = [session(ASSISTANT_STREAM_ID, 'Assistant')];
  const notifications = (sources as any[]).map((source): PentacleNotification => {
    const card = JSON.parse(JSON.stringify(source.card));
    const options = JSON.parse(JSON.stringify(source.options));
    if (source.id === 'routine') card.blocks[0].blob = blob(PLATE);
    if (source.id === 'decision-pictures') options.forEach((option: any, index: number) => { option.image.blob = blob(LAYOUTS[index]); });
    if (source.id === 'review') card.design.screens.forEach((screen: any, index: number) => { screen.blob = blob(SCREENS[index % SCREENS.length]); });
    const stream = `hosta:${source.id}`;
    sessions.push(session(stream, SOURCES[source.id] ?? source.id));
    return {
      notification_id: `typed-${source.id}`, created_at: now, updated_at: now, producer: 'agent_question.v1',
      answer_to_stream_id: stream, severity: 'info', title: source.title, body: source.body,
      dedup_key: `typed-${source.id}`, state: 'open', actions: [{ kind: 'ack', action_id: 'answer' }],
      question: { question_id: `q-typed-${source.id}`, producer_stream_id: stream, state: 'open', answer: null,
        response_mode: source.response_mode, options, card, snoozed_until: null },
      resolution: null, ttl_seconds: 3600, expires_at: now, resolved_at: null,
    } as unknown as PentacleNotification;
  });
  return {
    snapshot: {
      sessions,
      hosts: { hosta: { host: 'hosta', online: true, checked_at: now, session_count: sessions.length } },
      notifications,
      events: [],
    },
    opts: { hasHydrated: true, connected: true, connecting: false },
    questionPictures: pictures,
    // The input card starts with the original's typed 8.
    ...(sources === cards.cards ? { questionDrafts: { 'typed-input:0': { selectedIndices: [], note: '', customText: '', text: '8', customOpen: false } } } : {}),
  };
}
