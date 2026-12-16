import fixture from './fixtures/typed_cards_v1.json';
import secrets from './fixtures/secret_card_v1.json';
import { parseQuestionCard, SECRET_FIELD_ID_RESERVED } from '../src/services/typedQuestionCard';

// Secret entry cards (spec_pentacle__secure_input_question_card_2026_12 items 4, 5, 13 and 19), read with
// the rules of pentacle-chat-core/src/services/questionCard.ts. secret_card_v1.json is byte-identical to
// HJK6/pentacle services/agent-orch/tests/fixtures/secret_card_v1.json; every value in it is invented.

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const parse = (source: any) => parseQuestionCard(source.card, { responseMode: source.response_mode, options: source.options });
function secretCard(id = 'secret', change: (question: any) => void = () => {}) {
  const question = clone(secrets.cards.find((card) => card.id === id)) as any;
  change(question);
  return question;
}
const review = (fixture.cards as any[]).find((card) => card.id === 'review');

describe('parseQuestionCard: secret entry cards', () => {
  it('reads a secret card with one field or two', () => {
    const one = parse(secretCard());
    expect(one).not.toBeNull();
    expect(one?.kind).toBe('input');
    expect(one?.subkind).toBe('secret');
    expect(one?.secret).toEqual({ name: 'cloudflare/api-token', used_by: 'DNS updates for example.org',
      fields: [{ id: 'token', label: 'API token', secret: true, placeholder: 'Paste the token' }] });
    const two = parse(secretCard('secret-login'));
    expect(two?.secret?.fields.map((field) => [field.id, field.secret])).toEqual([['user', false], ['password', true]]);
    expect(parse(secretCard('secret', (q) => { q.card.secret.name = 'a/b/c/d'; }))).not.toBeNull();
  });

  const refused: [string, (q: any) => void][] = [
    ['secret without the subkind', (q) => { delete q.card.subkind; }],
    ['subkind without the secret', (q) => { delete q.card.secret; }],
    ['secret on another kind', (q) => { q.card.kind = 'decision'; }],
    ['secret subkind on approval', (q) => { q.card.kind = 'approval'; delete q.card.secret; }],
    ['an input beside the fields', (q) => { q.card.input = { type: 'text' }; }],
    ['a recommended answer', (q) => { q.card.recommended = 'none'; }],
    ['free text', (q) => { q.response_mode = 'free_text'; q.options = []; }],
    ['no decline', (q) => { q.options = []; }],
    ['a second option', (q) => { q.options.push({ label: 'Later', value: 'later' }); }],
    ['another decline value', (q) => { q.options[0].value = 'no'; }],
    ['another decline label', (q) => { q.options[0].label = 'No'; }],
    ['a decline with a description', (q) => { q.options[0].description = 'x'; }],
    ['a design beside it', (q) => { q.card.design = clone(review.card.design); }],
    ['an upper-case name', (q) => { q.card.secret.name = 'Cloudflare/token'; }],
    ['five name parts', (q) => { q.card.secret.name = 'a/b/c/d/e'; }],
    ['an empty name part', (q) => { q.card.secret.name = 'a//b'; }],
    ['a name part over 40', (q) => { q.card.secret.name = `a${'b'.repeat(40)}`; }],
    ['used_by over 60', (q) => { q.card.secret.used_by = 'x'.repeat(61); }],
    ['no fields', (q) => { q.card.secret.fields = []; }],
    ['three fields', (q) => { q.card.secret.fields.push({ id: 'b', label: 'B', secret: true }, { id: 'c', label: 'C', secret: true }); }],
    ['no secret field', (q) => { q.card.secret.fields[0].secret = false; }],
    ['secret as text', (q) => { q.card.secret.fields[0].secret = 'true'; }],
    ['a duplicate field id', (q) => { q.card.secret.fields.push({ ...q.card.secret.fields[0] }); }],
    ['a field id over 24', (q) => { q.card.secret.fields[0].id = 'a'.repeat(25); }],
    ['a field id every object already has', (q) => { q.card.secret.fields[0].id = 'constructor'; }],
    ['a label over 40', (q) => { q.card.secret.fields[0].label = 'x'.repeat(41); }],
    ['a placeholder over 40', (q) => { q.card.secret.fields[0].placeholder = 'x'.repeat(41); }],
    ['a value on the card', (q) => { q.card.secret.fields[0].value = 'x'; }],
    ['an unknown secret key', (q) => { q.card.secret.prefix = '/x/'; }],
  ];
  it.each(refused)('reads nothing from a secret card with %s', (_name, change) => {
    expect(parse(secretCard('secret', change))).toBeNull();
  });

  // Fix 5 (HJK6/pentacle 05968a4c): the same twelve names as the web reader and the daemon's checker.
  const RESERVED = ['constructor', '__proto__', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__',
    'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', 'toString', 'valueOf'];
  it('refuses exactly the twelve names every plain object already has', () => {
    expect([...SECRET_FIELD_ID_RESERVED].sort()).toEqual([...RESERVED].sort());
  });
  it.each(RESERVED)('refuses the field id %s', (id) => {
    // A field id the id pattern does not admit (upper case, a leading underscore) is refused by the pattern already;
    // the set refuses the names whatever the pattern says.
    expect(parse(secretCard('secret', (q) => { q.card.secret.fields[0].id = id; }))).toBeNull();
    expect(parse(secretCard('secret-login', (q) => { q.card.secret.fields[0].id = id; }))).toBeNull();
  });
  it('still reads a field id that only contains such a name', () => {
    expect(parse(secretCard('secret', (q) => { q.card.secret.fields[0].id = 'constructor-key'; }))).not.toBeNull();
  });

  // Lengths on a secret card count characters (code points) as the web reader and the daemon do.
  it('counts a secret card’s lengths in characters, not UTF-16 units', () => {
    const smile = '\u{1F600}';
    expect(parse(secretCard('secret', (q) => { q.card.secret.fields[0].label = smile.repeat(40); }))).not.toBeNull();
    expect(parse(secretCard('secret', (q) => { q.card.secret.fields[0].label = smile.repeat(41); }))).toBeNull();
    expect(parse(secretCard('secret', (q) => { q.card.secret.used_by = smile.repeat(60); }))).not.toBeNull();
    expect(parse(secretCard('secret', (q) => { q.card.secret.fields[0].placeholder = smile.repeat(40); }))).not.toBeNull();
  });
  it('leaves the other kinds’ length rules as they were', () => {
    const spend = clone((fixture.cards as any[]).find((card) => card.id === 'spend'));
    spend.card.blocks[0].value = '\u{1F600}'.repeat(13); // 13 characters, 26 UTF-16 units: over 24 as before
    expect(parse(spend)).toBeNull();
  });
});
