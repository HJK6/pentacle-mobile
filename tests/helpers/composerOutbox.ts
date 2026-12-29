// Run mounted composers with a real outbox. Give each test its own scope so a
// previous test's unconfirmed messages cannot replay into the next transcript.
jest.mock('../../src/services/outboxStore', () => {
  const actual = jest.requireActual('../../src/services/outboxStore');
  return {...actual, outboxStore: new actual.OutboxStore(require('./threadDisk').disk().io)};
});

let account = 0;
export function composerCredential() {
  const credential_id = '123e4567-e89b-12d3-a456-' + String(++account).padStart(12, '0');
  return 'pentacle-auth-v2:' + Buffer.from(JSON.stringify({ client_kind: 'pentacle-mobile',
    credential_id, proof_key: Buffer.alloc(32, 7).toString('base64url'), version: 2 })).toString('base64url');
}

export const composerWelcome = () => ({ type: 'welcome', auth: { operator: {
  protocol_version: 2, scheme: 'hmac-sha256-v2',
  nonce: 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8', expires_at: Date.now() / 1000 + 10,
} } });
