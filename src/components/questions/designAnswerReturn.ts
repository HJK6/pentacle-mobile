import React from 'react';
import type { OpenThreadQuestion, ThreadQuestionBinding } from '../../services/threadStatusContext';

export const ReviewReturn = React.createContext<{current?: OpenThreadQuestion; inline?: ThreadQuestionBinding} | null>(null);

// Design's answer bar stored an answer and went back. The questions screen that opened Design for that
// review closes when the answer left it empty, as a send from the deck does; every other screen ignores it.
let answered: string | null = null;

// A review can be reissued with the same screen names and different content.
const selected = new Map<string, string>();
const identity = (question: string, manifest: string) => JSON.stringify([question, manifest]);
export const rememberReviewView = (question: string, manifest: string, view: string) => selected.set(identity(question, manifest), view);
export const reviewView = (question: string, manifest: string) => selected.get(identity(question, manifest));
export const resetReviewIndexForTests = () => selected.clear();

export function noteDesignAnswer(key: string) { answered = key; }

// Read once by the next questions screen to gain focus, then cleared.
export function consumeDesignAnswerReturn(): string | null {
  const key = answered;
  answered = null;
  return key;
}
