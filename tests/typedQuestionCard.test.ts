import fixture from './fixtures/typed_cards_v1.json';
import { parseQuestionCard } from '../src/services/typedQuestionCard';

type FixtureCard = (typeof fixture.cards)[number];
const cards = fixture.cards as FixtureCard[];
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const byId = (id: string) => clone(cards.find((card) => card.id === id) as FixtureCard) as any;
const parse = (source: any) => parseQuestionCard(source.card, { responseMode: source.response_mode, options: source.options });

describe('parseQuestionCard', () => {
  it('reads each of the twelve fixture cards', () => {
    expect(cards).toHaveLength(12);
    for (const source of cards) {
      const parsed = parse(clone(source));
      expect(parsed).not.toBeNull();
      expect(parsed?.kind).toBe((source.card as any).kind);
    }
  });

  it('returns nothing for a question without a card', () => {
    expect(parseQuestionCard(undefined, { responseMode: 'single_choice', options: [] })).toBeNull();
    expect(parseQuestionCard(null, { responseMode: 'single_choice', options: [] })).toBeNull();
  });

  const malformed: [string, string, (card: any) => void][] = [
    ['unknown v', 'spend', (card) => { card.card.v = 2; }],
    ['boolean v', 'spend', (card) => { card.card.v = true; }],
    ['unknown kind', 'spend', (card) => { card.card.kind = 'poll'; }],
    ['unknown subkind', 'spend', (card) => { card.card.subkind = 'gift'; }],
    ['subkind on another kind', 'decision', (card) => { card.card.subkind = 'spend'; }],
    ['unknown top-level key', 'spend', (card) => { card.card.extra = 1; }],
    ['unknown block type', 'spend', (card) => { card.card.blocks.push({ type: 'video', url: 'https://x' }); }],
    ['missing required block key', 'spend', (card) => { delete card.card.blocks[0].caption; }],
    ['wrong block value type', 'limit', (card) => { card.card.blocks[0].value = '79'; }],
    ['boolean where a number is required', 'limit', (card) => { card.card.blocks[0].cap = true; }],
    ['meter out of range', 'limit', (card) => { card.card.blocks[0].proposed = 140; }],
    ['unknown block key', 'spend', (card) => { card.card.blocks[0].color = 'red'; }],
    ['over-long amount', 'spend', (card) => { card.card.blocks[0].value = 'x'.repeat(25); }],
    ['multi-line text', 'spend', (card) => { card.card.blocks[2].text = 'a\nb'; }],
    ['seven blocks', 'spend', (card) => { card.card.blocks = Array(7).fill({ type: 'flag', text: 'x' }); }],
    ['non-https link', 'send', (card) => { card.card.blocks[1].url = 'http://example.com'; }],
    ['recommended not an option', 'spend', (card) => { card.card.recommended = 'nope'; }],
    ['recommended on a check', 'check', (card) => { card.card.recommended = 'yes'; }],
    ['recommended on a routine', 'routine', (card) => { card.card.recommended = 'start'; }],
    ['routine with three options', 'routine', (card) => { card.options.push({ label: 'Later', value: 'later' }); }],
    ['option with two extras', 'permission', (card) => { card.options[0].entry = { type: 'number', unit: '%', min: 0, max: 1, step: 1, initial: 0 }; }],
    ['group of one', 'permission', (card) => { delete card.options[1].group; delete card.options[1].chip; }],
    ['group without chip', 'permission', (card) => { delete card.options[0].chip; }],
    ['two entry options', 'limit', (card) => { card.options[0].entry = clone(card.options[2].entry); }],
    ['entry initial out of range', 'limit', (card) => { card.options[2].entry.initial = 50; }],
    ['entry step zero', 'limit', (card) => { card.options[2].entry.step = 0; }],
    ['mixed option pictures', 'decision-pictures', (card) => { delete card.options[0].image; }],
    ['bad blob sha', 'decision-pictures', (card) => { card.options[0].image.blob.sha = 'ABC'; }],
    ['bad blob mime', 'decision-pictures', (card) => { card.options[0].image.blob.mime = 'image/gif'; }],
    ['input missing on input kind', 'input', (card) => { delete card.card.input; }],
    ['input on a decision', 'decision', (card) => { card.card.input = { type: 'text' }; }],
    ['empty units', 'input', (card) => { card.card.input.units = []; }],
    ['units on a text input', 'input', (card) => { card.card.input = { type: 'text', units: ['mm'] }; }],
    ['input with options', 'input', (card) => { card.options = [{ label: 'x', value: 'x' }]; }],
    ['design missing on review', 'review', (card) => { delete card.card.design; }],
    ['design on a decision', 'decision', (card) => { card.card.design = {}; }],
    ['design.current as the ask had it', 'review', (card) => { card.card.design.current = 'yes'; }],
    ['screen size fractional', 'review', (card) => { card.card.design.screens[0].w = 10.5; }],
    ['bad design id', 'review', (card) => { card.card.design.project_id = 'Bad Id'; }],
    ['review with two options', 'review', (card) => { card.options.push({ label: 'x', value: 'x' }); }],
    ['no screens', 'review', (card) => { card.card.design.screens = []; }],
    ['link url with whitespace', 'send', (card) => { card.card.blocks[1].url = 'https://example.com/a b'; }],
    ['link url with a tab', 'send', (card) => { card.card.blocks[1].url = 'https://example.com/a\tb'; }],
    ['repeated design screen view_id', 'review', (card) => { card.card.design.screens.push(clone(card.card.design.screens[0])); }],
    ['meter proposed null', 'limit', (card) => { card.card.blocks[0].proposed = null; }],
    ['unknown option key', 'spend', (card) => { card.options[0].color = 'red'; }],
    ['duplicate option values', 'spend', (card) => { card.options[1].value = card.options[0].value; }],
    ['recommended on multi choice', 'decision', (card) => { card.response_mode = 'multi_choice'; }],
  ];
  it.each(malformed)('reads nothing from a card with %s', (_name, id, mutate) => {
    const source = byId(id);
    mutate(source);
    expect(parse(source)).toBeNull();
  });

  it('accepts a boolean or null design.current on a review', () => {
    for (const current of [true, false, null]) {
      const source = byId('review');
      source.card.design.current = current;
      expect(parse(source)?.design?.current).toBe(current);
    }
  });

  it('keeps the validated option extras', () => {
    const source = byId('limit');
    const parsed = parse(source);
    expect(parsed?.recommended).toBe('raise_90');
    expect(parsed?.blocks?.[0]).toEqual(source.card.blocks[0]);
  });
});
