import { clone, fixtureCard, fixtureCards, itemFor, notificationFor } from './typedFixture';
import { durableQuestionCardModel } from '../../src/services/agentQuestionNotifications';

describe('durableQuestionCardModel with a card', () => {
  it('maps each of the twelve fixture cards to a typed question', () => {
    for (const source of fixtureCards) {
      const { item } = itemFor(clone(source));
      expect((item as any).typed_card?.kind).toBe(source.card.kind);
    }
  });

  it('carries option values and the group, entry and picture extras', () => {
    const { item: limit } = itemFor(fixtureCard('limit'));
    expect(limit.options.map((option: any) => option.value)).toEqual(['raise_90', 'keep_80', 'other_cap']);
    expect((limit.options[2] as any).entry).toMatchObject({ unit: '%', initial: 85 });
    const { item: permission } = itemFor(fixtureCard('permission'));
    expect((permission.options[0] as any)).toMatchObject({ group: 'Read and use it', chip: 'This bid only' });
    const { item: pictures } = itemFor(fixtureCard('decision-pictures'));
    expect((pictures.options[0] as any).image.alt).toBe('Each lane with its current steps listed');
  });

  it('shows the generic card for a question without a card', () => {
    const source = fixtureCard('spend');
    delete source.card;
    const { item } = itemFor(source);
    expect((item as any).typed_card).toBeUndefined();
    expect(item.options.map((option: any) => option.label)).toEqual(['Approve $14.93', 'Don’t buy']);
    expect((item.options[0] as any).value).toBeUndefined();
  });

  const malformed: [string, string, (card: any) => void][] = [
    ['an unknown version', 'spend', (card) => { card.card.v = 2; }],
    ['an unknown kind', 'spend', (card) => { card.card.kind = 'poll'; }],
    ['an unknown block type', 'spend', (card) => { card.card.blocks.push({ type: 'video' }); }],
    ['a missing required key', 'spend', (card) => { delete card.card.blocks[0].caption; }],
    ['a wrong value type', 'limit', (card) => { card.card.blocks[0].value = '79'; }],
  ];
  it.each(malformed)('falls back to the generic model for %s and stays answerable', (_name, id, mutate) => {
    const source = fixtureCard(id);
    mutate(source);
    const { model, item } = itemFor(source);
    expect((item as any).typed_card).toBeUndefined();
    expect(model.items[0].optionValues.size).toBe(source.options.length);
    expect(item.options.length).toBe(source.options.length);
  });

  it('does not read a card out of an unrelated notification', () => {
    const base = notificationFor(fixtureCard('spend'));
    delete base.question;
    expect(durableQuestionCardModel(base)).toBeNull();
  });
});
