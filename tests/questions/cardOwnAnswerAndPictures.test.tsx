import React from 'react';
import { answerIds } from './fixtures';
import { Keyboard } from 'react-native';
import { within } from '@testing-library/react-native';
import * as Sharing from 'expo-sharing';
import QuestionDeckCard from '../../src/components/questions/QuestionDeckCard';
import secrets from '../fixtures/secret_card_v1.json';
import { clone } from './typedFixture';
import { act, checked, deckOf, fireEvent, fixtureCard, flush, harness, press, render, resetHarness, screen } from './typedHarness';

jest.mock('expo-constants', () => require('../helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => ({ useRouter: () => require('./typedHarness').harness.router }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@expo/vector-icons', () => ({ FontAwesome: 'FontAwesome' }));
jest.mock('../../src/services/chatOpenNavigation', () => ({ performChatOpenNavigation: jest.fn() }));
jest.mock('../../src/services/voicePresentation', () => ({ useVoiceSurface: jest.fn() }));
jest.mock('../../src/components/voice/HeaderVoiceMic', () => ({ __esModule: true, default: () => null }));
jest.mock('../../src/components/voice/VoiceRecordingOverlay', () => ({ __esModule: true, default: () => null, useSharedVoiceControlsActive: () => false }));
jest.mock('../../src/services/pentacleStream', () => {
  // typedHarness is still loading when this factory first runs: read it at call time.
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

const answered = () => harness.actions.answerPrompt.mock.calls.map(([args]) => args);
// The viewer reads, stores and then draws a picture: more steps than one flush.
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await flush(); }); };
const show = async (...cards: any[]) => {
  deckOf(cards);
  render(<QuestionDeckCard embedded />);
  await settle();
};
const sha = (n: number) => n.toString(16).padStart(64, 'a');
const picture = (n: number, mime = 'image/png') => ({ type: 'image', blob: { sha: sha(n), mime, bytes: 1 }, alt: `Mock ${n}`, title: `Screen ${n}` });
const withBlocks = (card: any, blocks: unknown[]) => { card.card.blocks = blocks; return card; };
const large = (alt: string) => screen.queryByRole('button', { name: `${alt}. Open large` });
const tapLarge = async (alt: string) => {
  await settle();
  const button = large(alt);
  expect(button).toBeTruthy();
  fireEvent.press(button!);
  await settle();
};
const viewer = () => screen.queryByTestId('image-viewer-modal');
const file = (n: number, extension = 'png') => `file:///cache/pentacle-chat-attachments/${sha(n)}.${extension}`;

describe('a routine approval takes his own words', () => {
  it('shows the own-answer field with its two buttons while nothing is typed', async () => {
    await show(fixtureCard('routine'));
    expect(screen.getByTestId('questions-own').props.placeholder).toBe('Or type your answer…');
    expect(screen.getByTestId('questions-option-1')).toHaveTextContent('Start print');
    expect(screen.getByTestId('questions-option-2')).toHaveTextContent('Don’t start');
    expect(screen.getByTestId('questions-typed-send')).toBeDisabled();
  });
  it('sends the typed words alone, once, and neither option', async () => {
    await show(fixtureCard('routine'));
    fireEvent.changeText(screen.getByTestId('questions-own'), 'Print it tomorrow at 8');
    expect(checked('questions-option-1')).toBe(false);
    expect(checked('questions-option-2')).toBe(false);
    const send = screen.getByTestId('questions-typed-send');
    expect(send).toHaveTextContent('Send');
    await act(async () => { fireEvent.press(send); fireEvent.press(send); await flush(); });
    expect(answered()).toEqual([{ ...answerIds('routine'), text: 'Print it tomorrow at 8' }]);
  });
  it('clearing text leaves both options available for an answer without a note', async () => {
    await show(fixtureCard('routine'));
    fireEvent.changeText(screen.getByTestId('questions-own'), 'Not now');
    fireEvent.changeText(screen.getByTestId('questions-own'), ' ');
    expect(screen.getByTestId('questions-typed-send')).toBeDisabled();
    await press('questions-option-1');
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('routine'), selections: ['start'] }]);
  });
});

describe('a card picture opens large', () => {
  const secret = () => clone((secrets.cards as any[]).find((card) => card.id === 'secret'));
  it.each(['spend', 'routine', 'decision', 'action', 'action-code', 'input', 'check', 'review', 'secret'])('an image block of a %s card', async (id) => {
    await show(withBlocks(id === 'secret' ? secret() : fixtureCard(id), [picture(1)]));
    expect(viewer()).toBeNull();
    await tapLarge('Mock 1');
    expect(viewer()).toBeTruthy();
    expect(screen.getByTestId('image-viewer-image').props.source.uri).toBe(file(1));
    expect(answered()).toEqual([]);
    expect(harness.router.push).not.toHaveBeenCalled();
  });
  it('opens at the tapped picture among the card’s image blocks, with the keyboard down', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    await show(withBlocks(fixtureCard('routine'), [picture(1), { type: 'flag', text: 'Look at all three' }, picture(2), picture(3)]));
    await tapLarge('Mock 2');
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('image-viewer-image').props.accessibilityLabel).toBe('Chat image 2 of 3');
    expect(screen.getByTestId('image-viewer-image').props.source.uri).toBe(file(2));
    dismiss.mockRestore();
  });
  it('shares the picture as a file of its own type', async () => {
    await show(withBlocks(fixtureCard('routine'), [picture(4, 'image/jpeg')]));
    await tapLarge('Mock 4');
    fireEvent(screen.getByTestId('image-viewer-image'), 'load', { nativeEvent: { source: { width: 640, height: 960 } } });
    fireEvent.press(screen.getByTestId('image-viewer-share'));
    await settle();
    expect(jest.mocked(Sharing.shareAsync).mock.calls).toEqual([[file(4, 'jpg'), expect.objectContaining({ mimeType: 'image/jpeg' })]]);
  });
  it('keeps the typed words and the card he is on when it closes', async () => {
    await show(fixtureCard('spend'), withBlocks(fixtureCard('routine'), [picture(1)]));
    await press('questions-next');
    fireEvent.changeText(screen.getByTestId('questions-own'), 'Use the second mock');
    await tapLarge('Mock 1');
    await press('image-viewer-close');
    expect(viewer()).toBeNull();
    expect(screen.getByTestId('questions-typed-position')).toHaveTextContent('2 / 2');
    expect(screen.getByTestId('questions-own').props.value).toBe('Use the second mock');
    await press('questions-typed-send');
    expect(answered()).toEqual([{ ...answerIds('routine'), text: 'Use the second mock' }]);
  });
  it('does not open while it loads, when it failed, or when it cannot be drawn', async () => {
    harness.blobs.mockImplementation((key: string) => key === sha(1) ? new Promise(() => undefined)
      : key === sha(2) ? Promise.reject(new Error('no blob')) : Promise.resolve({ content_b64: 'AAAA' }));
    await show(withBlocks(fixtureCard('routine'), [picture(1), picture(2), picture(3)]));
    expect(large('Mock 1')).toBeNull();
    expect(large('Mock 2')).toBeNull();
    expect(large('Mock 3')).toBeTruthy();
    fireEvent(screen.getByTestId('questions-block-2-picture-image'), 'error');
    expect(large('Mock 3')).toBeNull();
  });
  it('a picture option is only picked by a tap; the larger one below opens', async () => {
    const card = fixtureCard('decision-pictures');
    card.options.forEach((option: any, index: number) => { option.image = { blob: { sha: sha(index + 1), mime: 'image/png', bytes: 1 }, alt: `Layout ${index + 1}` }; });
    await show(card);
    expect(within(screen.getByTestId('questions-option-3')).queryByRole('button')).toBeNull();
    await press('questions-option-3');
    expect(checked('questions-option-3')).toBe(true);
    expect(viewer()).toBeNull();
    await tapLarge('Layout 3');
    expect(screen.getByTestId('image-viewer-image').props.source.uri).toBe(file(3));
    expect(screen.getByTestId('image-viewer-image').props.accessibilityLabel).toBe('Chat image 1 of 1');
    expect(checked('questions-option-3')).toBe(true);
  });
  it('a review’s screens keep Design and the strip', async () => {
    await show(fixtureCard('review'));
    expect(screen.queryAllByRole('button', { name: /Open large$/ })).toHaveLength(0);
    await press('questions-review-thumb-1');
    expect(viewer()).toBeNull();
    expect(harness.router.push).not.toHaveBeenCalled();
    await press('questions-review-picture');
    expect(viewer()).toBeNull();
    expect(harness.router.push).toHaveBeenCalledTimes(1);
  });
});
