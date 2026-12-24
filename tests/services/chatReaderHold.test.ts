import { createChatReaderHold } from '../../src/services/chatReaderHold';

const release = jest.fn();
const hold = jest.fn(() => release);
let reader: ReturnType<typeof createChatReaderHold>;
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  reader = createChatReaderHold();
  reader.open(hold);
});
afterEach(() => jest.useRealTimers());

const holds = () => hold.mock.calls.length - release.mock.calls.length === 1;
const wait = (ms: number) => { jest.advanceTimersByTime(ms); return holds(); };
/** One hold from the first reason to the last: no gap between two of them. */
const once = () => expect([hold.mock.calls.length, release.mock.calls.length]).toEqual([1, 1]);

test('a view above the newest message holds until it is back', () => {
  expect(holds()).toBe(false);
  reader.set('above', true);
  reader.set('above', true);
  expect(wait(60_000)).toBe(true);
  reader.set('above', false);
  once();
});

test('a finger that rests holds until it lifts', () => {
  reader.touchStarted();
  expect(wait(60_000)).toBe(true);
  reader.touchEnded(0);
  once();
});

test('a drag with a run-out is one hold from its start to the end of the run-out', () => {
  reader.touchStarted();
  reader.dragStarted();
  reader.touchEnded(0);
  reader.dragEnded();
  expect(wait(149)).toBe(true);
  reader.runOutStarted();
  expect(wait(60_000)).toBe(true);
  reader.runOutEnded();
  once();
});

test('a drag without a run-out ends its hold after 150 milliseconds', () => {
  reader.dragStarted();
  expect(wait(60_000)).toBe(true);
  reader.dragEnded();
  expect(wait(149)).toBe(true);
  expect(wait(1)).toBe(false);
  once();
});

describe('a jump to the newest message', () => {
  beforeEach(() => {
    reader.moved(480);
    reader.set('above', true);
    reader.jumpStarted();
    reader.set('above', false);
    expect(holds()).toBe(true);
  });

  test('holds until the view is within 2 points of the end', () => {
    reader.moved(3);
    expect(holds()).toBe(true);
    reader.moved(2);
    once();
  });

  test('gives up after 2 seconds; a view that did not arrive still stands above', () => {
    expect(wait(1999)).toBe(true);
    reader.moved(100);
    expect(wait(1)).toBe(true);
    reader.set('above', false);
    once();
    expect(wait(5000)).toBe(false);
  });

  test('ends when a touch begins, which holds where it stopped the view', () => {
    reader.touchStarted();
    reader.touchEnded(0);
    expect(wait(5000)).toBe(true);
    reader.set('above', false);
    once();
  });
});

test('a jump from the end itself holds nothing: it makes no scroll event that could end it', () => {
  reader.moved(1);
  reader.jumpStarted();
  expect(hold).not.toHaveBeenCalled();
});

test('a new touch ends a gesture whose end never came', () => {
  reader.dragStarted();
  reader.touchStarted();
  reader.touchEnded(0);
  once();
});

test.each([
  ['a drag', () => { reader.dragStarted(); reader.dragEnded(); wait(150); }],
  ['the start of a run-out', () => { reader.runOutStarted(); reader.set('runOut', false); }],
  ['the end of a run-out', () => { reader.runOutEnded(); }],
])('%s proves that the finger is up when the end of the touch never came', (_, gesture) => {
  reader.touchStarted();
  gesture();
  once();
});

test.each([
  ['the drag ends first', () => { reader.dragEnded(); reader.touchEnded(1); }],
  ['the touch ends first', () => { reader.touchEnded(1); reader.dragEnded(); }],
  ['a run-out follows', () => { reader.dragEnded(); reader.runOutStarted(); reader.runOutEnded(); reader.touchEnded(1); }],
])('of two fingers one ends its drag and the other rests: held until it lifts too, %s', (_, lift) => {
  reader.touchStarted(1);
  reader.touchStarted(2);
  reader.dragStarted();
  lift();
  expect(wait(60_000)).toBe(true);
  reader.touchEnded(0);
  once();
});

test('a view that comes back to the front above the end holds through a jump', () => {
  reader.moved(480);
  reader.set('above', true);
  reader.close();
  reader.open(hold);
  reader.set('above', true);
  reader.jumpStarted();
  reader.set('above', false);
  expect(holds()).toBe(true);
  reader.moved(200);
  expect(holds()).toBe(true);
  reader.moved(0);
  expect(holds()).toBe(false);
});

test('closing ends the hold whatever is pending, and a closed reader holds nothing', () => {
  reader.set('walk', true);
  reader.dragEnded();
  reader.close();
  once();
  reader.set('above', true);
  reader.touchStarted();
  expect(wait(5000)).toBe(false);
  once();
});
