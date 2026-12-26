import { answerBody, draftOf, fixtureCard, itemFor } from './typedFixture';
import { serializeMobileQuestionAnswer, mobileQuestionAnswered } from '../../src/components/MobileQuestions';
import {
  laterChips, ownFieldPlaceholder, recommendedIndex, stepEntry, typedCanSend, typedCardOf, typedFooter, typedSelection, entryOption,
} from '../../src/components/questions/typed/typedAnswer';

const send = (id: string, draft = draftOf(), hasDraft = true) => {
  const card = fixtureCard(id);
  const { item } = itemFor(card);
  return answerBody(card, serializeMobileQuestionAnswer(item, draft, hasDraft, true));
};

describe('recommended option', () => {
  it('is shown selected without a draft, and is not an answer', () => {
    const { item } = itemFor(fixtureCard('spend'));
    expect(recommendedIndex(item)).toBe(1);
    expect(typedSelection(item, draftOf(), false)).toEqual([1]);
    expect(mobileQuestionAnswered(item, draftOf(), true)).toBe(false);
    expect(typedCanSend(item, draftOf(), false)).toBe(true);
  });
  it('is not shown again once the card has a draft', () => {
    const { item } = itemFor(fixtureCard('spend'));
    expect(typedSelection(item, draftOf(), true)).toEqual([]);
    expect(typedCanSend(item, draftOf(), true)).toBe(false);
  });
  it('sends the pristine recommendation on Send of that card', () => {
    expect(send('spend', draftOf(), false)).toEqual({ selections: ['approve'] });
  });
  it('is never preselected on a check, a review or a routine, and a check starts unsendable', () => {
    for (const id of ['check', 'review', 'routine']) {
      const { item } = itemFor(fixtureCard(id));
      expect(typedSelection(item, draftOf(), false)).toEqual([]);
    }
    const { item } = itemFor(fixtureCard('check'));
    expect(typedCanSend(item, draftOf(), false)).toBe(false);
  });
  it('selects the first chip of the recommended group option', () => {
    const { item } = itemFor(fixtureCard('permission'));
    expect(typedSelection(item, draftOf(), false)).toEqual([1]);
  });
});

describe('answers per card', () => {
  it('an option alone', () => {
    expect(send('send', draftOf({ selectedIndices: [2] }))).toEqual({ selections: ['new_only'] });
    expect(send('check', draftOf({ selectedIndices: [3] }))).toEqual({ selections: ['unsure'] });
    expect(send('permission', draftOf({ selectedIndices: [2] }))).toEqual({ selections: ['read_always'] });
  });
  it('an option with a note', () => {
    expect(send('send', draftOf({ selectedIndices: [1], note: 'and cc Matt' }))).toEqual({ selections: ['full'], text: 'and cc Matt' });
  });
  it('an own answer typed over the recommendation carries no selection', () => {
    expect(send('spend', draftOf({ note: 'Buy it, but the .com' }))).toEqual({ text: 'Buy it, but the .com' });
  });
  it('an entry number with its unit, with and without a note', () => {
    expect(send('limit', draftOf({ selectedIndices: [3], entry: 85 }))).toEqual({ selections: ['other_cap'], text: '85%' });
    expect(send('limit', draftOf({ selectedIndices: [3] }))).toEqual({ selections: ['other_cap'], text: '85%' });
    expect(send('limit', draftOf({ selectedIndices: [3], entry: 90, note: 'until Friday' }))).toEqual({ selections: ['other_cap'], text: '90%\nuntil Friday' });
  });
  it('an input value with its unit, with a note on a second line', () => {
    expect(send('input', draftOf({ text: '8' }))).toEqual({ text: '8 mm' });
    expect(send('input', draftOf({ text: '0.3', unit: 'in', note: 'from the drill bit' }))).toEqual({ text: '0.3 in\nfrom the drill bit' });
  });
  it('the code as text, and the no-code option alone', () => {
    expect(send('action-code', draftOf({ text: ' ab-12 ' }))).toEqual({ text: 'ab-12' });
    expect(send('action-code', draftOf({ selectedIndices: [1] }))).toEqual({ selections: ['no_code'] });
  });
  it('routine, action and review choices can send an option alone', () => {
    expect(send('routine', draftOf({ selectedIndices: [1] }))).toEqual({ selections: ['start'] });
    expect(send('routine', draftOf({ selectedIndices: [2] }))).toEqual({ selections: ['refuse'] });
    expect(send('action', draftOf({ selectedIndices: [1] }))).toEqual({ selections: ['done'] });
    expect(send('review', draftOf({ selectedIndices: [1] }))).toEqual({ selections: ['approve'] });
  });
  it('feedback on a review is text alone', () => {
    expect(send('review', draftOf({ note: 'Hide Price to beat.' }))).toEqual({ text: 'Hide Price to beat.' });
  });
  it('a picture decision selects the picked option', () => {
    expect(send('decision-pictures', draftOf({ selectedIndices: [3] }))).toEqual({ selections: ['compact'] });
  });
});

describe('send rules', () => {
  it('an input needs a number', () => {
    const { item } = itemFor(fixtureCard('input'));
    expect(typedCanSend(item, draftOf(), false)).toBe(false);
    expect(typedCanSend(item, draftOf({ text: 'abc' }), true)).toBe(false);
    expect(typedCanSend(item, draftOf({ text: '8' }), true)).toBe(true);
    expect(mobileQuestionAnswered(item, draftOf({ text: '8' }), true)).toBe(true);
  });
  it('the footer repeats the value, and the action with a code says Send code', () => {
    const input = typedCardOf(itemFor(fixtureCard('input')).item)!;
    expect(typedFooter(input, draftOf())).toEqual({ variant: 'default', sendLabel: 'Send' });
    expect(typedFooter(input, draftOf({ text: '8' }))).toEqual({ variant: 'default', sendLabel: 'Send 8 mm' });
    expect(typedFooter(input, draftOf({ text: '8', unit: 'in' }))).toEqual({ variant: 'default', sendLabel: 'Send 8 in' });
    expect(typedFooter(typedCardOf(itemFor(fixtureCard('action-code')).item)!, draftOf())).toEqual({ variant: 'default', sendLabel: 'Send code' });
    expect(typedFooter(typedCardOf(itemFor(fixtureCard('routine')).item)!, draftOf())).toEqual({ variant: 'default', sendLabel: 'Send' });
  });
  it('the own field and its placeholder', () => {
    const placeholder = (id: string, selected: boolean) => ownFieldPlaceholder(typedCardOf(itemFor(fixtureCard(id)).item)!, selected);
    expect(placeholder('spend', true)).toBe('Add a note…');
    expect(placeholder('spend', false)).toBe('Or type your answer…');
    expect(placeholder('input', false)).toBe('Or type your answer…');
    expect(placeholder('check', false)).toBe('Say what you saw…');
    expect(placeholder('routine', false)).toBe('Or type your answer…');
    expect(placeholder('review', false)).toBeNull();
    expect(placeholder('action-code', false)).toBe('Or reply without a code…');
    expect(placeholder('action', false)).toBe('Or type your answer…');
  });
  it('the stepper is bounded by its limits', () => {
    const { item } = itemFor(fixtureCard('limit'));
    const option = entryOption(item)!;
    expect(stepEntry(option, draftOf({ entry: 85 }), 1)).toBe(90);
    expect(stepEntry(option, draftOf({ entry: 100 }), 1)).toBe(100);
    expect(stepEntry(option, draftOf({ entry: 80 }), -1)).toBe(80);
    expect(stepEntry(option, draftOf(), -1)).toBe(80);
  });
  it('a fine step is not rounded away', () => {
    const { item } = itemFor(fixtureCard('limit'));
    const option = { ...entryOption(item)!, entry: { type: 'number' as const, unit: '', min: 0, max: 1, step: 1e-7, initial: 0 } };
    expect(stepEntry(option, draftOf({ entry: 0 }), 1)).toBe(1e-7);
    expect(stepEntry(option, draftOf({ entry: 1e-7 }), 1)).toBe(2e-7);
    const tenth = { ...option, entry: { ...option.entry, step: 0.1, max: 10 } };
    expect(stepEntry(tenth, draftOf({ entry: 0.1 }), 1)).toBe(0.2);
    expect(stepEntry(tenth, draftOf({ entry: 0.7 }), 1)).toBe(0.8);
  });
});

describe('later chips', () => {
  const at = (iso: string) => laterChips(new Date(iso));
  it('offers an hour, tonight at 9 PM and tomorrow at 8 AM local', () => {
    const now = new Date(2026, 11, 12, 15, 10, 0);
    const chips = laterChips(now);
    expect(chips.map((chip) => chip.label)).toEqual(['In 1 hour', 'Tonight', 'Tomorrow morning']);
    expect(chips[0].at.getTime()).toBe(now.getTime() + 3600_000);
    expect(chips[1].at).toEqual(new Date(2026, 11, 12, 21, 0, 0));
    expect(chips[2].at).toEqual(new Date(2026, 11, 13, 8, 0, 0));
  });
  it('hides tonight from 8 PM', () => {
    expect(laterChips(new Date(2026, 11, 12, 19, 59)).map((chip) => chip.id)).toContain('tonight');
    expect(laterChips(new Date(2026, 11, 12, 20, 0)).map((chip) => chip.id)).toEqual(['hour', 'tomorrow']);
    expect(at('2026-12-12T12:00:00').length).toBeGreaterThan(1);
  });
});
