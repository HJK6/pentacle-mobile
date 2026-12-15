// Card text is converted to the device zone once per change of a question (or of the zone), not on
// every pass of the Chats list and the question deck (spec_pentacle__chat_date_phrase_utc_convert_2026_12).
import { selectQuestionDeck } from '../../src/components/questions/questionSelectors';
import { baseState, durableQuestion, session, SESSION_B } from './fixtures';
import { withDeviceZone } from '../helpers/deviceZone';

jest.mock('expo-constants', () => require('../helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('../helpers/mocks/expoRouter').makeMock());

function timed(id: string) {
  const record = durableQuestion(SESSION_B, id);
  return {
    ...record,
    title: `Restart before 16:00 UTC (${id})`,
    body: 'Our Claude hits 90% around 13:30 UTC; pick a window.',
    question: {
      ...record.question!,
      options: [
        { label: '15:00–16:00Z slot', value: 'a', description: 'Back by 17:45 UTC' },
        { label: '18:00–19:00Z slot', value: 'b' },
      ],
    },
  };
}

function counting<T>(run: () => T) {
  const Real = Intl.DateTimeFormat;
  let built = 0;
  Intl.DateTimeFormat = function (...args: ConstructorParameters<typeof Intl.DateTimeFormat>) { built += 1; return new Real(...args); } as unknown as typeof Intl.DateTimeFormat;
  try { return { result: run(), built }; } finally { Intl.DateTimeFormat = Real; }
}

test('a store pass that repeats the questions converts nothing; a changed question converts alone; a new zone redraws', () => {
  let lastChanged: ReturnType<typeof timed>[] = [];
  withDeviceZone('America/Chicago', () => {
    const sessions = [session(SESSION_B, 'Review')];
    // What a pass costs with no time on any card: the zone read and the list's own formatters.
    const plain = counting(() => selectQuestionDeck(baseState({ sessions, notifications: Array.from({ length: 20 }, (_, at) => durableQuestion(SESSION_B, `p${at}`)) }))).built;
    const notifications = Array.from({ length: 20 }, (_, at) => timed(`n${at}`));
    const first = counting(() => selectQuestionDeck(baseState({ sessions, notifications })));
    expect(first.result[0].question.header).toBe('Restart before 11:00 AM CDT (n0)');
    const perCard = (first.built - plain) / 20;
    expect(perCard).toBeGreaterThan(0);
    // The same notification objects in a new array (something else in the store changed): nothing converts.
    const repeat = counting(() => selectQuestionDeck(baseState({ sessions, notifications: [...notifications] })));
    expect(repeat.built).toBe(plain);
    // One question changed: only it converts.
    const changed = [{ ...notifications[0], title: 'Moved to 14:30 UTC' }, ...notifications.slice(1)];
    lastChanged = changed;
    const one = counting(() => selectQuestionDeck(baseState({ sessions, notifications: changed })));
    expect(one.built - plain).toBeLessThanOrEqual(perCard);
    expect(one.result[0].question.header).toBe('Moved to 9:30 AM CDT');
  });
  // A new device zone redraws every card, though no notification changed.
  withDeviceZone('Asia/Kolkata', () => {
    const moved = selectQuestionDeck(baseState({ sessions: [session(SESSION_B, 'Review')], notifications: lastChanged }));
    expect(moved[1].question.header).toBe('Restart before 9:30 PM GMT+5:30 (n1)');
  });
});
