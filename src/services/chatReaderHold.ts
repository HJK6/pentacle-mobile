/**
 * Why the view of a chat does not rest at its newest message. While one of these is true a cut must wait
 * (docs/chat_surface.md, "After a dropped connection").
 */
export type ReadingReason = 'above' | 'touch' | 'drag' | 'runOut' | 'jump' | 'walk';

export const DRAG_RUN_OUT_WAIT_MS = 150;
export const JUMP_HOLD_MS = 2000;
export const AT_NEWEST_OFFSET = 2;

/** One reader's hold: it lasts from the first reason to the last, and closing ends it whatever is pending. */
export function createChatReaderHold() {
  let hold: (() => (() => void) | undefined) | undefined;
  let release: (() => void) | undefined;
  let offset = 0;
  // The most fingers that were down since the present touch began.
  let fingers = 0;
  const reasons = new Map<ReadingReason, ReturnType<typeof setTimeout> | undefined>();

  const endHold = () => {
    const ended = release;
    release = undefined;
    ended?.();
  };
  const set = (reason: ReadingReason, on: boolean, forMs?: number, then = () => set(reason, false)) => {
    if (!hold) return;
    clearTimeout(reasons.get(reason));
    if (on) reasons.set(reason, forMs === undefined ? undefined : setTimeout(then, forMs));
    else reasons.delete(reason);
    if (reasons.size) release ??= hold();
    else endHold();
  };
  // A jump that did not arrive leaves the view where the last scroll put it.
  const stopJump = () => {
    if (!reasons.has('jump')) return;
    set('above', offset > AT_NEWEST_OFFSET);
    set('jump', false);
  };

  const touchEnded = (left: number) => {
    if (left > 0) return;
    fingers = 0;
    set('touch', false);
  };
  // A list says that its drag ended or runs out, not that every finger is up: with two, one may still rest. With one it
  // is up, also when the end of the touch never came.
  const listEnded = () => { if (fingers <= 1) touchEnded(0); };

  return {
    set,
    holding: () => reasons.size > 0,
    open(next: () => (() => void) | undefined) {
      hold = next;
      offset = 0;
    },
    close() {
      hold = undefined;
      for (const timer of reasons.values()) clearTimeout(timer);
      reasons.clear();
      fingers = 0;
      endHold();
    },
    // A new touch also ends a gesture whose end the list never sent, as in the background.
    touchStarted(down = 1) {
      fingers = down > 1 ? Math.max(fingers, down) : 1;
      set('touch', true);
      set('drag', false);
      set('runOut', false);
      stopJump();
    },
    touchEnded,
    dragStarted() {
      set('drag', true);
      set('runOut', false);
      stopJump();
    },
    // The list says only afterwards whether a drag runs out.
    dragEnded() {
      set('runOut', true, DRAG_RUN_OUT_WAIT_MS);
      set('drag', false);
      listEnded();
    },
    runOutStarted() {
      set('runOut', true);
      listEnded();
    },
    runOutEnded() {
      listEnded();
      set('runOut', false);
    },
    /** The list went away without saying how the gesture ended. */
    endGesture() {
      touchEnded(0);
      set('drag', false);
      set('runOut', false);
    },
    moved(y: number) {
      offset = y;
      if (y <= AT_NEWEST_OFFSET) set('jump', false);
    },
    // A jump from the end itself moves nothing, so no scroll would end it. A view that came back to the front above the
    // end has not scrolled yet.
    jumpStarted() {
      if (offset > AT_NEWEST_OFFSET || reasons.has('above')) set('jump', true, JUMP_HOLD_MS, stopJump);
    },
  };
}
export type ChatReaderHold = ReturnType<typeof createChatReaderHold>;
