import { parseQuestionCard } from '../src/services/typedQuestionCard';
import { cards } from './fixtures/typed_cards_report_v1.json';

const { card, options } = cards[0];
const read = (raw: unknown, choices = options, responseMode = 'single_choice') =>
  parseQuestionCard(raw, { responseMode, options: choices });

it('reads the shared report fixture and counts title code points', () => {
  expect(read(card)).toEqual(card);
  const title = '🌍'.repeat(79) + '…';
  const titled = { ...card, report: { ...card.report, title } };
  expect(read(titled)).toEqual(titled);
  expect(read({ ...card, report: { ...card.report, title: title + 'x' } })).toBeNull();
});

it('falls back for malformed identities and conflicting card forms', () => {
  for (const patch of [{ revision: 0 }, { revision: 1.5 }, { revision: '1' }, { title: '' },
    { asset_id: '' }, { stream_id: 'missing' }, { stream_id: 'host:other:seat' }, { extra: true }]) {
    expect(read({ ...card, report: { ...card.report, ...patch } })).toBeNull();
  }
  for (const patch of [{ recommended: 'accept' }, { design: {} }, { kind: 'action' },
    { subkind: undefined }, { secret: {} }, { report: undefined }]) expect(read({ ...card, ...patch })).toBeNull();
  expect(read(card, options, 'multi_choice')).toBeNull();
  expect(read(card, options.slice(1))).toBeNull();
  expect(read(card, [...options].reverse())).toBeNull();
});
