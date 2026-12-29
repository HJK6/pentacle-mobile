// Question cards show UTC times in the device zone, with the same vendored converter chat uses
// (spec_pentacle__chat_date_phrase_utc_convert_2026_12, reopened). The card's own created_at is the
// context, and the answer value sent back stays raw. withDeviceZone stands in for the phone's zone.
import React from 'react';
import { answerIds } from './fixtures';
import { localizeUtcInText } from 'pentacle-chat-core';
import QuestionDeckCard from '../../src/components/questions/QuestionDeckCard';
import { durableQuestionCardModel } from '../../src/services/agentQuestionNotifications';
import { withDeviceZone as inZone } from '../helpers/deviceZone';
import {
  deckOf, harness, joined, notificationFor, press, render, resetHarness,
} from './typedHarness';

jest.mock('expo-constants', () => require('../helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => ({ useRouter: () => require('./typedHarness').harness.router }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../../src/services/chatOpenNavigation', () => ({ performChatOpenNavigation: jest.fn() }));
jest.mock('../../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(async () => 'ZX-9942') }));
jest.mock('../../src/services/pentacleStream', () => {
  const h = () => require('./typedHarness').harness;
  return {
    ...jest.requireActual('../../src/services/pentacleStream'),
    fetchBlobBase64: (...args: unknown[]) => h().blobs(...args),
    usePentacleStreamActions: () => h().actions,
    usePentacleStreamSelector: (selector: (state: any) => unknown) => {
      const ReactActual = require('react');
      const [, update] = ReactActual.useReducer((n: number) => n + 1, 0);
      ReactActual.useEffect(() => { h().listeners.add(update); return () => { h().listeners.delete(update); }; }, []);
      return selector(h().state);
    },
    usePentacleStreamSelectorWhen: (_enabled: boolean, selector: (state: any) => unknown) => selector(h().state),
  };
});

beforeEach(() => resetHarness());
afterEach(() => { delete (globalThis as any).__PENTACLE_EXPO_CONFIG__; });

const CHICAGO = 'America/Chicago';
const KOLKATA = 'Asia/Kolkata';
const CREATED = '2026-12-15T10:17:01.000Z';
const WANT: Record<string, Record<string, string>> = {
  [CHICAGO]: { at: '7:30 AM CST', reset: '10:00 AM CST', range: '9:00 AM CST–10:00 AM CST', drill: '10:25 AM CST-11:45 AM CST' },
  [KOLKATA]: { at: '7:00 PM GMT+5:30', reset: '9:30 PM GMT+5:30', range: '8:30 PM GMT+5:30–9:30 PM GMT+5:30', drill: '9:55 PM GMT+5:30-11:15 PM GMT+5:30' },
};

const typed = () => ({
  ...notificationFor({
    id: 'times', title: 'Our Claude hits 90% around 13:30 UTC', body: 'Body words 13:30 UTC', response_mode: 'single_choice',
    options: [
      { label: 'Wait until 16:00 UTC', value: 'wait-16:00 UTC', description: 'Back at 13:30Z' },
      { label: 'Stop now', value: 'stop' },
    ],
    card: {
      v: 1, kind: 'decision', deadline: 'by 16:00 UTC',
      blocks: [
        { type: 'text', text: 'No heavy work 15:00–16:00Z' },
        { type: 'facts', rows: [{ label: 'Drill', value: '16:25-17:45 UTC' }] },
      ],
      blocks_after: [{ type: 'text', text: 'Resumes 16:00 UTC' }],
    },
  }),
  created_at: CREATED, updated_at: CREATED,
});

describe.each([CHICAGO, KOLKATA])('question card times in %s', (zone) => {
  const want = WANT[zone];

  it('the model carries every drawn text in the device zone and keeps the option values raw', () => inZone(zone, () => {
    const model = durableQuestionCardModel(typed())!;
    const question = model.question as any;
    expect(question.header).toBe(`Our Claude hits 90% around ${want.at}`);
    expect(question.prompt).toBe(`Body words ${want.at}`);
    expect(question.options.map((option: any) => [option.label, option.description])).toEqual([
      [`Wait until ${want.reset}`, `Back at ${want.at}`], ['Stop now', undefined],
    ]);
    expect(model.optionValues.get(1)).toBe('wait-16:00 UTC');
    const card = question.typed_card;
    expect(card.deadline).toBe(`by ${want.reset}`);
    expect(card.blocks[0].text).toBe(`No heavy work ${want.range}`);
    expect(card.blocks[1].rows[0].value).toBe(want.drill);
    expect(card.blocks_after[0].text).toBe(`Resumes ${want.reset}`);
    // The very same words read the same in chat.
    expect(question.header).toBe(localizeUtcInText('Our Claude hits 90% around 13:30 UTC', CREATED));
  }));

  it('the typed card on the deck draws them and sends the raw value', async () => {
    await inZone(zone, async () => {
      deckOf([typed()]);
      render(<QuestionDeckCard embedded />);
      const all = joined();
      for (const part of [`Our Claude hits 90% around ${want.at}`, `by ${want.reset}`, `No heavy work ${want.range}`, want.drill, `Resumes ${want.reset}`, `Wait until ${want.reset}`, `Back at ${want.at}`]) {
        expect(all).toContain(part);
      }
      expect(all).not.toMatch(/\bUTC\b|\d{2}:\d{2}Z/);
      const { fireEvent, screen } = require('@testing-library/react-native');
      fireEvent.press(screen.getByTestId('questions-option-1'));
      await press('questions-typed-send');
      expect(harness.actions.answerPrompt.mock.calls.map(([args]: any) => args)).toEqual([{ ...answerIds('times'), selections: ['wait-16:00 UTC'] }]);
    });
  });
});
