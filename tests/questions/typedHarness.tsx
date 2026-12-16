import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { questionCardStore } from '../../src/components/questions/questionCardStore';
import { baseState, session, SESSION_B, HOSTS_CONFIG } from './fixtures';
import { notificationFor, fixtureCard } from './typedFixture';

// Shared setup for the typed-card render tests. The caller's file mocks the stream with these
// helpers (jest.mock factories must live in the test file; see typedCards.test.tsx).
export const harness = {
  state: null as any,
  listeners: new Set<() => void>(),
  actions: {} as Record<string, jest.Mock>,
  blobs: jest.fn(),
  router: { push: jest.fn() },
};
export function notify() { harness.listeners.forEach((listener) => listener()); }
export async function flush() { for (let i = 0; i < 25; i++) await Promise.resolve(); }
export async function press(id: string) { await act(async () => { fireEvent.press(screen.getByTestId(id)); await flush(); }); }

export function deckOf(cards: any[]) {
  harness.state = baseState({ sessions: [session(SESSION_B, 'Review')], notifications: cards.map((card) => (card.notification_id ? card : notificationFor(card))) });
}
export function resetHarness() {
  require('../../src/components/questions/typed/useQuestionPicture').clearQuestionPictures();
  questionCardStore.reset();
  require('../../src/components/questions/typed/secretEntry').secretSaves.reset();
  harness.listeners.clear();
  (globalThis as any).__PENTACLE_EXPO_CONFIG__ = HOSTS_CONFIG;
  harness.router.push.mockReset();
  harness.blobs.mockReset();
  harness.blobs.mockImplementation(async (sha: string) => ({ blob_sha: sha, content_b64: 'AAAA' }));
  harness.actions.beginOptimisticQuestionAnswer = jest.fn(() => {
    harness.state = { ...harness.state, notifications: [] }; notify(); return 'optimistic';
  });
  harness.actions.answerPrompt = jest.fn().mockResolvedValue(undefined);
  harness.actions.queueOptimisticQuestionAnswer = jest.fn();
  harness.actions.discardOptimisticQuestionAnswer = jest.fn();
  harness.actions.snoozePrompt = jest.fn().mockResolvedValue(true);
  harness.actions.listNotifications = jest.fn().mockResolvedValue([]);
  harness.actions.dismissQuestion = jest.fn();
  harness.actions.sendMessage = jest.fn();
}

// Every visible string, in order, from the rendered tree.
export function texts(): string[] {
  const out: string[] = [];
  const visit = (node: any) => {
    if (node == null) return;
    if (typeof node === 'string') { out.push(node); return; }
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (node.props?.placeholder) out.push(String(node.props.placeholder));
    (node.children ?? []).forEach(visit);
  };
  visit(screen.toJSON());
  return out.map((text) => text.trim()).filter(Boolean);
}
export const joined = () => texts().join(' | ');
export function inOrder(parts: string[]) {
  const all = joined();
  let at = -1;
  for (const part of parts) {
    const found = all.indexOf(part, at + 1);
    if (found < 0) throw new Error(`"${part}" not found after position ${at} in: ${all}`);
    at = found;
  }
}
export const checked = (id: string) => screen.getByTestId(id).props.accessibilityState?.checked === true;
export { render, screen, fireEvent, act, fixtureCard, notificationFor };
