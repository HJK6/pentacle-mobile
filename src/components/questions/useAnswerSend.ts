import { useEffect, useRef } from 'react';
import type { MobileQuestionAnswer } from '../MobileQuestions';
import { usePentacleStreamActions, usePentacleStreamSelector } from '../../services/pentacleStream';
import { submitDeckAnswers, type DeckSubmitResult } from './submitDeckAnswers';
import type { QuestionDeckEntry } from './questionSelectors';

// How long the review card's result line, or a secret card's "Saved" receipt, stays up before the card is let go.
export const RESULT_HOLD_MS = 1500;
export const FALLBACK_ERROR = 'Question answer could not be submitted.';

// What one answer's send reports, in order: sending, then stored (queued when this phone is not connected,
// so nobody has been told yet) or failed with the deck's error text.
export type AnswerSendReport =
  | { phase: 'sending' }
  | { phase: 'stored'; queued: boolean }
  | { phase: 'failed'; message: string };

// One deck entry's answer, sent alone: the path the deck's typed footer and Design's answer bar share
// (docs/QUESTIONS_OVERLAY.md § One answer sent alone). With `hold`, a stored answer keeps its result line up
// for RESULT_HOLD_MS before the send resolves; the hold is let go at once when its host unmounts.
export function useAnswerSend() {
  const actions = usePentacleStreamActions();
  const connected = usePentacleStreamSelector((state) => state.connected);
  const connectedRef = useRef(connected);
  connectedRef.current = connected;
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; release: () => void } | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => {
    mounted.current = false;
    if (hold.current) { clearTimeout(hold.current.timer); hold.current.release(); }
  }, []);

  return async (entry: QuestionDeckEntry, answer: MobileQuestionAnswer,
    options: { report?: (report: AnswerSendReport) => void; hold?: boolean } = {}): Promise<DeckSubmitResult> => {
    options.report?.({ phase: 'sending' });
    const result = await submitDeckAnswers({ actions, deck: [entry], answers: new Map([[entry.key, answer]]) });
    const failure = result.failed[0];
    if (failure || result.legacyFailed.length > 0) {
      options.report?.({ phase: 'failed', message: failure?.message || FALLBACK_ERROR });
      return result;
    }
    // Offline, the answer is in the outbox: it is stored, but nobody has been told yet.
    options.report?.({ phase: 'stored', queued: connectedRef.current === false });
    if (options.hold && mounted.current) {
      await new Promise<void>((resolve) => {
        hold.current = { timer: setTimeout(() => { hold.current = null; resolve(); }, RESULT_HOLD_MS), release: resolve };
      });
    }
    return result;
  };
}
