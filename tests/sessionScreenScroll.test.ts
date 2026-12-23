import { autoscrollTelemetryReason, planScroll, queueBottomScroll, type ScrollInputs } from '../src/services/sessionScreenScroll';
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));

const baseInputs: ScrollInputs = {
  hasInitialized: true,
  isAtBottom: true,
  isDragging: false,
  transcriptLength: 10,
  previousLength: 9,
};

test('planScroll preserves cold-start scroll when opening at bottom', () => {
  expect(planScroll({ ...baseInputs, hasInitialized: false })).toEqual({ kind: 'cold-start' });
});

test('planScroll returns growth for transcript length increases at bottom', () => {
  expect(planScroll({ ...baseInputs, previousLength: 9, transcriptLength: 10 })).toEqual({ kind: 'growth' });
  expect(planScroll({ ...baseInputs, previousLength: 10, transcriptLength: 11 })).toEqual({ kind: 'growth' });
  expect(planScroll({ ...baseInputs, previousLength: 11, transcriptLength: 12 })).toEqual({ kind: 'growth' });
});

test('planScroll suppresses every auto-scroll while dragging', () => {
  expect(planScroll({ ...baseInputs, hasInitialized: false, isDragging: true })).toEqual({ kind: 'none' });
  expect(planScroll({ ...baseInputs, hasInitialized: true, isDragging: true, previousLength: 1, transcriptLength: 20 })).toEqual({ kind: 'none' });
});

test('planScroll ignores identity changes without transcript growth', () => {
  expect(planScroll({ ...baseInputs, previousLength: 10, transcriptLength: 10 })).toEqual({ kind: 'none' });
});

test('planScroll leaves sticky-bottom pill behavior in control when not at bottom', () => {
  expect(planScroll({ ...baseInputs, isAtBottom: false, previousLength: 1, transcriptLength: 20 })).toEqual({ kind: 'none' });
});

test('autoscrollTelemetryReason explains every scroll decision branch', () => {
  expect(autoscrollTelemetryReason({ ...baseInputs, hasInitialized: false }, { kind: 'cold-start' })).toBe('cold-start');
  expect(autoscrollTelemetryReason(baseInputs, { kind: 'growth' })).toBe('growth');
  expect(autoscrollTelemetryReason({ ...baseInputs, isDragging: true }, { kind: 'none' })).toBe('user_dragging');
  expect(autoscrollTelemetryReason({ ...baseInputs, isAtBottom: false }, { kind: 'none' })).toBe('user_not_at_bottom');
  expect(autoscrollTelemetryReason({ ...baseInputs, previousLength: 10, transcriptLength: 10 }, { kind: 'none' })).toBe('no_transcript_growth');
  expect(autoscrollTelemetryReason({ ...baseInputs, previousLength: 11, transcriptLength: 10 }, { kind: 'none' })).toBe('no_transcript_growth');
  expect(autoscrollTelemetryReason(baseInputs, { kind: 'none' })).toBe('suppressed');
});

// The history backfill queues its bottom frame while pinned. The reader can drag before it runs.
describe('a queued bottom frame decides when it runs', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const queue = () => {
    const list = { atBottom: { current: true }, gesture: { current: false }, scroll: jest.fn() };
    queueBottomScroll(list.atBottom, list.gesture, list.scroll);
    return list;
  };

  test('a drag that ends away from the bottom before the frame keeps the reader there', () => {
    const list = queue();
    list.gesture.current = true;
    list.atBottom.current = false;
    list.gesture.current = false;
    jest.runOnlyPendingTimers();
    expect(list.scroll).not.toHaveBeenCalled();
  });

  test('a drag still under the finger when the frame runs is not scrolled', () => {
    const list = queue();
    list.gesture.current = true;
    jest.runOnlyPendingTimers();
    expect(list.scroll).not.toHaveBeenCalled();
  });

  test('with no drag the frame scrolls to the bottom', () => {
    const list = queue();
    jest.runOnlyPendingTimers();
    expect(list.scroll).toHaveBeenCalledTimes(1);
  });
});
