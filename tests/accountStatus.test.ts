// Account picker helpers for the New chat sheet. Mirrors the web helpers in
// renderer/next/new_chat.js and renderer/spawn_catalog_loader.js.
import {
  accountChipLabel,
  accountDisplayName,
  accountForRequest,
  offeredAccounts,
  preselectAccount,
  savedDefaultAlias,
  validateAccountStatus,
} from '../src/services/accountStatus';

const row = (over: Record<string, unknown> = {}) => ({
  host: 'hostc', provider: 'claude', alias: 'ours', active: true, enabled: true, health: 'healthy',
  pool_id: 'pool-a', ...over,
});

const status = (accounts: unknown[], defaults: unknown[] = []) =>
  validateAccountStatus({ type: 'account.ok', accounts, defaults, quota_pools: [] });

describe('validateAccountStatus', () => {
  test('keeps accounts and defaults and ignores unknown fields', () => {
    const result = validateAccountStatus({
      type: 'account.ok', request_id: 'r1', quota_pools: [{ x: 1 }], seat_overrides: [],
      accounts: [{ ...row(), extra: 'ignored' }],
      defaults: [{ host: 'hostc', provider: 'claude', alias: 'sai', other: 1 }],
    });
    expect(result.accounts).toHaveLength(1);
    expect(result.accounts[0]).toMatchObject({ host: 'hostc', provider: 'claude', alias: 'ours', health: 'healthy' });
    expect(result.defaults).toEqual([{ host: 'hostc', provider: 'claude', alias: 'sai' }]);
  });

  test('an empty inventory is valid', () => {
    expect(validateAccountStatus({ type: 'account.ok', accounts: [], defaults: [] })).toEqual({ accounts: [], defaults: [] });
  });

  test.each([
    ['not an object', 'nope'],
    ['null', null],
    ['accounts missing', { defaults: [] }],
    ['accounts not an array', { accounts: {}, defaults: [] }],
    ['defaults missing', { accounts: [] }],
    ['defaults not an array', { accounts: [], defaults: 'x' }],
  ])('rejects a malformed reply: %s', (_name, reply) => {
    expect(() => validateAccountStatus(reply)).toThrow(/account/i);
  });

  test('drops rows without a host, provider and alias', () => {
    const result = status([row(), { host: 'hostc' }, null, 'x', row({ alias: '' })]);
    expect(result.accounts.map((account) => account.alias)).toEqual(['ours']);
  });
});

describe('offeredAccounts', () => {
  const inventory = status([
    row({ alias: 'sai' }),
    row({ alias: 'ours' }),
    row({ alias: 'off', enabled: false }),
    row({ alias: 'idle', active: false }),
    row({ alias: 'sick', health: 'degraded' }),
    row({ alias: 'other-host', host: 'hostb' }),
    row({ alias: 'codex-one', provider: 'codex' }),
  ]);

  test('filters by host, provider, active, enabled and health, in alias order', () => {
    expect(offeredAccounts(inventory, 'hostc', 'claude').map((account) => account.alias)).toEqual(['ours', 'sai']);
    expect(offeredAccounts(inventory, 'hostc', 'codex').map((account) => account.alias)).toEqual(['codex-one']);
    expect(offeredAccounts(inventory, 'hostb', 'claude').map((account) => account.alias)).toEqual(['other-host']);
  });

  test('offers accounts only for Claude and Codex', () => {
    const odd = status([row({ provider: 'gemini', alias: 'g' }), row({ provider: 'cursor', alias: 'c' })]);
    expect(offeredAccounts(odd, 'hostc', 'gemini')).toEqual([]);
    expect(offeredAccounts(odd, 'hostc', 'cursor')).toEqual([]);
  });

  test('nothing is offered without a status', () => {
    expect(offeredAccounts(null, 'hostc', 'claude')).toEqual([]);
  });
});

describe('labels', () => {
  test('uses the configured label cut at the first @, trimmed', () => {
    const labels = { claude: { ours: '  Team Name@example.test ' } };
    expect(accountDisplayName('claude', 'ours', labels)).toBe('Team Name');
  });

  test('falls back to the alias when no label is configured or the result is empty', () => {
    expect(accountDisplayName('claude', 'ours', {})).toBe('ours');
    expect(accountDisplayName('claude', 'ours', { claude: { ours: '   ' } })).toBe('ours');
    expect(accountDisplayName('claude', 'ours', { claude: { ours: '@example.test' } })).toBe('ours');
    expect(accountDisplayName('codex', 'ours', { claude: { ours: 'Name' } })).toBe('ours');
  });

  test.each([
    'account_pool_blocked',
    'account_pool_cap_reached',
    'account_pool_meter_unavailable',
    'something_else',
  ])('pool_ineligible %s adds no suffix: the chip shows the name only', (code) => {
    const [account] = status([row({ pool_ineligible: code })]).accounts;
    expect(accountChipLabel(account, { claude: { ours: 'Name' } })).toBe('Name');
    expect(accountChipLabel(account, {})).toBe('ours');
  });

  test('an eligible account shows the name only', () => {
    const [account] = status([row()]).accounts;
    expect(accountChipLabel(account, {})).toBe('ours');
  });
});

describe('preselectAccount', () => {
  const two = (over: Record<string, unknown> = {}, defaults: unknown[] = [{ host: 'hostc', provider: 'claude', alias: 'sai' }]) =>
    status([row({ alias: 'ours', ...over }), row({ alias: 'sai' })], defaults);

  test('prefers the configured alias over the saved default', () => {
    expect(preselectAccount(two(), 'hostc', 'claude', 'ours')).toBe('ours');
  });

  test('falls to the saved default when there is no preferred alias or it is not offered', () => {
    expect(preselectAccount(two(), 'hostc', 'claude', undefined)).toBe('sai');
    expect(preselectAccount(two(), 'hostc', 'claude', 'missing')).toBe('sai');
  });

  test('a pool-restricted preferred account is preselected exactly as an eligible one', () => {
    expect(preselectAccount(two({ pool_ineligible: 'account_pool_blocked' }), 'hostc', 'claude', 'ours')).toBe('ours');
  });

  test('a pool-restricted saved default is preselected', () => {
    const restrictedDefault = status(
      [row({ alias: 'ours' }), row({ alias: 'sai', pool_ineligible: 'account_pool_cap_reached' })],
      [{ host: 'hostc', provider: 'claude', alias: 'sai' }],
    );
    expect(preselectAccount(restrictedDefault, 'hostc', 'claude', undefined)).toBe('sai');
    expect(preselectAccount(restrictedDefault, 'hostc', 'claude', 'missing')).toBe('sai');
  });

  test('nothing is preselected when neither the preferred alias nor the saved default is offered', () => {
    expect(preselectAccount(two({}, []), 'hostc', 'claude', undefined)).toBeNull();
    expect(preselectAccount(two({}, []), 'hostc', 'claude', 'missing')).toBeNull();
    expect(preselectAccount(null, 'hostc', 'claude', 'ours')).toBeNull();
  });

  test('a saved default that is eligible but not offered is not preselected', () => {
    const notOffered = status([row({ alias: 'ours' }), row({ alias: 'sai', enabled: false })],
      [{ host: 'hostc', provider: 'claude', alias: 'sai' }]);
    expect(preselectAccount(notOffered, 'hostc', 'claude', undefined)).toBeNull();
  });

  test('uses the default for the selected host and provider only', () => {
    const defaults = [
      { host: 'hostb', provider: 'claude', alias: 'ours' },
      { host: 'hostc', provider: 'codex', alias: 'ours' },
    ];
    expect(preselectAccount(two({}, defaults), 'hostc', 'claude', undefined)).toBeNull();
    expect(savedDefaultAlias(two({}, defaults), 'hostc', 'codex')).toBe('ours');
  });
});

describe('accountForRequest', () => {
  const inventory = (poolIneligible?: string) => status(
    [row({ alias: 'ours' }), row({ alias: 'sai', ...(poolIneligible ? { pool_ineligible: poolIneligible } : {}) })],
    [{ host: 'hostc', provider: 'claude', alias: 'sai' }],
  );

  test('omits the account when it equals an eligible saved default', () => {
    expect(accountForRequest(inventory(), 'hostc', 'claude', 'sai')).toBeUndefined();
  });

  test('sends a non-default pick', () => {
    expect(accountForRequest(inventory(), 'hostc', 'claude', 'ours')).toBe('ours');
  });

  test('sends a deliberately picked default whose pool is ineligible', () => {
    expect(accountForRequest(inventory('account_pool_blocked'), 'hostc', 'claude', 'sai')).toBe('sai');
  });

  test('sends nothing when nothing is selected', () => {
    expect(accountForRequest(inventory(), 'hostc', 'claude', null)).toBeUndefined();
  });
});
