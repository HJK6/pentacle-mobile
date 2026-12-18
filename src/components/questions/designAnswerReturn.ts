// Design's answer bar stored an answer and went back. The questions screen that opened Design for that
// review closes when the answer left it empty, as a send from the deck does; every other screen ignores it.
let answered: string | null = null;

export function noteDesignAnswer(key: string) { answered = key; }

// Read once by the next questions screen to gain focus, then cleared.
export function consumeDesignAnswerReturn(): string | null {
  const key = answered;
  answered = null;
  return key;
}
