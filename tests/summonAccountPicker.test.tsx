// The New chat sheet's Account choice (spec spawn_account_picker_2026_12).
import React from 'react';
import { Modal, Pressable, Text } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { useNewSessionFlow } from '../src/components/useNewSessionFlow';
import type { SummonMachine } from '../src/components/SummonModal';

const mockActions = { spawnSessionV2: jest.fn(), getSpawnCatalog: jest.fn(), getAccountStatus: jest.fn() };
jest.mock('../src/services/pentacleStream', () => ({ usePentacleStreamActions: () => mockActions }));

let mockSettings: { preferredAccount?: string; accountLabels: Record<string, Record<string, string>> };
jest.mock('../src/config/local', () => ({
  ...jest.requireActual('../src/config/local'),
  getSpawnAccountSettings: () => mockSettings,
}));

const spawnCatalog = {
  schema_version: 'CatalogV1',
  catalog_version: 'spawn-catalog-v1',
  profiles: { desktop_manual: { claude: ['claude-opus-4-8', 'high'], codex: ['gpt-5.6-sol', 'high'] } },
  models: {
    claude: { 'claude-opus-4-8': { aliases: ['opus'], efforts: ['low', 'high'] } },
    codex: { 'gpt-5.6-sol': { aliases: ['sol'], efforts: ['low', 'high'] } },
  },
};

const row = (over: Record<string, unknown> = {}) => ({
  host: 'hostc', provider: 'claude', alias: 'ours', active: true, enabled: true, health: 'healthy', pool_id: 'p', ...over,
});
const fleet = (over: { accounts?: unknown[]; defaults?: unknown[] } = {}) => ({
  accounts: over.accounts ?? [
    row({ alias: 'ours' }), row({ alias: 'sai' }),
    row({ alias: 'ours', provider: 'codex' }), row({ alias: 'sai', provider: 'codex' }),
  ],
  defaults: over.defaults ?? [
    { host: 'hostc', provider: 'claude', alias: 'sai' }, { host: 'hostc', provider: 'codex', alias: 'sai' },
  ],
});

const machines: SummonMachine[] = [
  { host: 'hostc', title: 'Host C', online: true },
  { host: 'hostb', title: 'Host B', online: true },
];

function Chats({ onOpened = jest.fn() }: { onOpened?: (id: string) => void }) {
  const flow = useNewSessionFlow({ machines, onOpened });
  return <>
    <Pressable testID="new" disabled={!flow.canStart} onPress={flow.start}><Text>+</Text></Pressable>
    {flow.modal}
  </>;
}

const disabled = () => screen.getByTestId('summon-submit').props.accessibilityState?.disabled;
const selected = (testID: string) => screen.getByTestId(testID).props.accessibilityState?.selected;
const refused = () => Object.assign(new Error('named accounts are unavailable'), { errorCode: 'account_feature_off' });

async function openSheet(host = 'hostc') {
  render(<Chats />);
  fireEvent.press(screen.getByTestId('new'));
  await waitFor(() => expect(mockActions.getSpawnCatalog).toHaveBeenCalled());
  fireEvent.press(screen.getByTestId(`summon-machine-${host}`));
  await screen.findByTestId('summon-model-gpt-5.6-sol');
}

const start = async () => { await act(async () => { fireEvent.press(screen.getByTestId('summon-submit')); }); };
const spawnArg = () => mockActions.spawnSessionV2.mock.calls.at(-1)?.[0];

beforeEach(() => {
  jest.clearAllMocks();
  mockSettings = { preferredAccount: 'ours', accountLabels: {} };
  mockActions.getSpawnCatalog.mockResolvedValue(spawnCatalog);
  mockActions.getAccountStatus.mockResolvedValue(fleet());
  mockActions.spawnSessionV2.mockResolvedValue({ session: { stream_id: 'hostc:claude:new' } });
});

test('opening the sheet requests account status alongside the catalog', async () => {
  render(<Chats />);
  fireEvent.press(screen.getByTestId('new'));
  expect(mockActions.getSpawnCatalog).toHaveBeenCalledTimes(1);
  expect(mockActions.getAccountStatus).toHaveBeenCalledTimes(1);
  await act(async () => undefined);
});

describe('the Account row', () => {
  test('sits between Model and Effort for Claude with the preferred account selected', async () => {
    await openSheet();
    fireEvent.press(screen.getByTestId('summon-provider-claude'));
    await screen.findByTestId('summon-account-ours');
    const tree = JSON.stringify(screen.toJSON());
    const at = (id: string) => tree.indexOf(id);
    expect(at('summon-model-claude-opus-4-8')).toBeGreaterThan(-1);
    expect(at('summon-model-claude-opus-4-8')).toBeLessThan(at('summon-account-ours'));
    expect(at('summon-account-sai')).toBeLessThan(at('summon-effort-low'));
    expect(tree).toContain('"Account"');
    expect(screen.getByTestId('summon-account-ours').props.accessibilityRole).toBe('radio');
    expect(selected('summon-account-ours')).toBe(true);
    expect(selected('summon-account-sai')).toBe(false);
  });

  test('is offered for Codex too, per provider', async () => {
    await openSheet();
    await screen.findByTestId('summon-account-ours');
    expect(selected('summon-account-ours')).toBe(true);
    fireEvent.press(screen.getByTestId('summon-account-sai'));
    expect(selected('summon-account-sai')).toBe(true);
    fireEvent.press(screen.getByTestId('summon-provider-claude'));
    await screen.findByTestId('summon-account-ours');
    expect(selected('summon-account-ours')).toBe(true);
    fireEvent.press(screen.getByTestId('summon-provider-codex'));
    await screen.findByTestId('summon-account-sai');
    expect(selected('summon-account-sai')).toBe(true);
  });

  test('is absent when no account is offered, and the request carries no account', async () => {
    mockActions.getAccountStatus.mockResolvedValue(fleet({ accounts: [], defaults: [] }));
    await openSheet();
    await waitFor(() => expect(disabled()).toBe(false));
    expect(screen.queryByTestId('summon-account-ours')).toBeNull();
    expect(JSON.stringify(screen.toJSON())).not.toContain('"Account"');
    await start();
    expect(spawnArg().account).toBeUndefined();
  });

  test('chips show the configured label cut at @ or the bare alias, never a pool suffix', async () => {
    mockSettings = { preferredAccount: 'ours', accountLabels: { codex: { ours: 'Team Name@example.test' } } };
    mockActions.getAccountStatus.mockResolvedValue(fleet({
      accounts: [
        row({ alias: 'ours', provider: 'codex', pool_ineligible: 'account_pool_blocked' }),
        row({ alias: 'sai', provider: 'codex', pool_ineligible: 'account_pool_cap_reached' }),
      ],
    }));
    await openSheet();
    expect(await screen.findByText('Team Name')).toBeTruthy();
    expect(screen.getByText('sai')).toBeTruthy();
    expect(screen.queryByText(/Restricted|Usage limit|Unavailable|\(/)).toBeNull();
  });

  test('chips are disabled while a spawn is pending', async () => {
    let release: (value: unknown) => void = () => undefined;
    mockActions.spawnSessionV2.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    await openSheet();
    await screen.findByTestId('summon-account-ours');
    await start();
    expect(screen.getByTestId('summon-account-sai').props.accessibilityState?.disabled).toBe(true);
    await act(async () => { release({ session: { stream_id: 'hostc:codex:new' } }); });
  });
});

describe('preselection and Start', () => {
  test('without a preferred account the saved default is preselected and omitted from the request', async () => {
    mockSettings = { accountLabels: {} };
    await openSheet();
    await screen.findByTestId('summon-account-sai');
    expect(selected('summon-account-sai')).toBe(true);
    await waitFor(() => expect(disabled()).toBe(false));
    await start();
    expect(spawnArg().account).toBeUndefined();
  });

  test('the preferred account is sent when it differs from the saved default', async () => {
    await openSheet();
    await screen.findByTestId('summon-account-ours');
    await waitFor(() => expect(disabled()).toBe(false));
    await start();
    expect(spawnArg()).toMatchObject({ host: 'hostc', provider: 'codex', account: 'ours' });
  });

  test('picking the other account sends it', async () => {
    mockSettings = { accountLabels: {} };
    await openSheet();
    await screen.findByTestId('summon-account-ours');
    fireEvent.press(screen.getByTestId('summon-account-ours'));
    await start();
    expect(spawnArg().account).toBe('ours');
  });

  test('picking the eligible saved default omits the account', async () => {
    await openSheet();
    await screen.findByTestId('summon-account-sai');
    fireEvent.press(screen.getByTestId('summon-account-sai'));
    await start();
    expect(spawnArg().account).toBeUndefined();
  });

  test('a pool-restricted preferred account is preselected and its alias is on the request', async () => {
    mockActions.getAccountStatus.mockResolvedValue(fleet({
      accounts: [
        row({ alias: 'ours', provider: 'codex', pool_ineligible: 'account_pool_blocked' }),
        row({ alias: 'sai', provider: 'codex' }),
      ],
    }));
    await openSheet();
    await screen.findByTestId('summon-account-ours');
    expect(selected('summon-account-ours')).toBe(true);
    expect(selected('summon-account-sai')).toBe(false);
    await waitFor(() => expect(disabled()).toBe(false));
    await start();
    expect(spawnArg().account).toBe('ours');
  });

  test('a pool-restricted saved default is preselected and its alias is on the request', async () => {
    mockSettings = { accountLabels: {} };
    mockActions.getAccountStatus.mockResolvedValue(fleet({
      accounts: [
        row({ alias: 'ours', provider: 'codex' }),
        row({ alias: 'sai', provider: 'codex', pool_ineligible: 'account_pool_meter_unavailable' }),
      ],
    }));
    await openSheet();
    await screen.findByTestId('summon-account-sai');
    expect(selected('summon-account-sai')).toBe(true);
    expect(selected('summon-account-ours')).toBe(false);
    await waitFor(() => expect(disabled()).toBe(false));
    await start();
    // The daemon admits the operator on a restricted pool only when the request names the account.
    expect(spawnArg().account).toBe('sai');
  });

  test('nothing is preselected and Start is disabled until a pick when neither preferred nor default is offered', async () => {
    mockSettings = { preferredAccount: 'missing', accountLabels: {} };
    mockActions.getAccountStatus.mockResolvedValue(fleet({
      accounts: [row({ alias: 'ours', provider: 'codex' }), row({ alias: 'sai', provider: 'codex' })],
      defaults: [],
    }));
    await openSheet();
    await screen.findByTestId('summon-account-ours');
    expect(selected('summon-account-ours')).toBe(false);
    expect(selected('summon-account-sai')).toBe(false);
    expect(disabled()).toBe(true);
    fireEvent.press(screen.getByTestId('summon-account-sai'));
    await waitFor(() => expect(disabled()).toBe(false));
    await start();
    expect(spawnArg().account).toBe('sai');
  });

  test('Start waits for the account read for Claude and Codex', async () => {
    let resolveStatus: (value: unknown) => void = () => undefined;
    mockActions.getAccountStatus.mockReturnValue(new Promise((resolve) => { resolveStatus = resolve; }));
    await openSheet();
    expect(disabled()).toBe(true);
    await act(async () => { resolveStatus(fleet()); });
    await waitFor(() => expect(disabled()).toBe(false));
  });

  test('changing the machine recomputes the choice and nothing carries over', async () => {
    mockActions.getAccountStatus.mockResolvedValue(fleet({
      accounts: [
        row({ alias: 'ours', provider: 'codex' }), row({ alias: 'sai', provider: 'codex' }),
        row({ host: 'hostb', alias: 'ours', provider: 'codex' }), row({ host: 'hostb', alias: 'sai', provider: 'codex' }),
      ],
      defaults: [{ host: 'hostc', provider: 'codex', alias: 'sai' }, { host: 'hostb', provider: 'codex', alias: 'ours' }],
    }));
    mockSettings = { accountLabels: {} };
    await openSheet();
    await screen.findByTestId('summon-account-ours');
    expect(selected('summon-account-sai')).toBe(true);
    fireEvent.press(screen.getByTestId('summon-account-ours'));
    expect(selected('summon-account-ours')).toBe(true);
    fireEvent.press(screen.getByText('‹ back'));
    fireEvent.press(screen.getByTestId('summon-machine-hostb'));
    await screen.findByTestId('summon-account-ours');
    expect(selected('summon-account-ours')).toBe(true);
    fireEvent.press(screen.getByTestId('summon-account-sai'));
    fireEvent.press(screen.getByText('‹ back'));
    fireEvent.press(screen.getByTestId('summon-machine-hostc'));
    await screen.findByTestId('summon-account-sai');
    expect(selected('summon-account-sai')).toBe(true);
    expect(selected('summon-account-ours')).toBe(false);
  });

  test('nothing is kept after the sheet closes', async () => {
    await openSheet();
    await screen.findByTestId('summon-account-sai');
    fireEvent.press(screen.getByTestId('summon-account-sai'));
    expect(selected('summon-account-sai')).toBe(true);
    fireEvent(screen.UNSAFE_getByType(Modal), 'requestClose');
    fireEvent.press(screen.getByTestId('new'));
    await waitFor(() => expect(mockActions.getAccountStatus).toHaveBeenCalledTimes(2));
    fireEvent.press(screen.getByTestId('summon-machine-hostc'));
    await screen.findByTestId('summon-account-ours');
    expect(selected('summon-account-ours')).toBe(true);
    expect(selected('summon-account-sai')).toBe(false);
  });
});

describe('load failure', () => {
  test('a refusal shows one Retry line and blocks Start in both configurations', async () => {
    for (const settings of [{ preferredAccount: 'ours', accountLabels: {} }, { accountLabels: {} }]) {
      mockSettings = settings;
      mockActions.getAccountStatus.mockRejectedValueOnce(refused());
      const view = render(<Chats />);
      fireEvent.press(screen.getByTestId('new'));
      await waitFor(() => expect(mockActions.getSpawnCatalog).toHaveBeenCalled());
      fireEvent.press(screen.getByTestId('summon-machine-hostc'));
      expect(await screen.findByText('Accounts unavailable')).toBeTruthy();
      expect(screen.getByTestId('summon-account-retry')).toBeTruthy();
      expect(screen.queryByTestId('summon-account-ours')).toBeNull();
      expect(disabled()).toBe(true);
      view.unmount();
      jest.clearAllMocks();
      mockActions.getSpawnCatalog.mockResolvedValue(spawnCatalog);
    }
  });

  test('Retry reloads the accounts and a success restores the row and Start', async () => {
    mockActions.getAccountStatus.mockRejectedValueOnce(refused());
    await openSheet();
    await screen.findByText('Accounts unavailable');
    fireEvent.press(screen.getByTestId('summon-account-retry'));
    await screen.findByTestId('summon-account-ours');
    expect(mockActions.getAccountStatus).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Accounts unavailable')).toBeNull();
    await waitFor(() => expect(disabled()).toBe(false));
  });

  test('a malformed reply is a refusal', async () => {
    mockActions.getAccountStatus.mockRejectedValueOnce(Object.assign(new Error('malformed'), { errorCode: 'account_status_malformed' }));
    await openSheet();
    expect(await screen.findByText('Accounts unavailable')).toBeTruthy();
    expect(disabled()).toBe(true);
  });

  test('a timeout blocks Start only when a preferred account is configured', async () => {
    mockActions.getAccountStatus.mockRejectedValue(new Error('Pentacle command timed out'));
    await openSheet();
    expect(await screen.findByText('Accounts unavailable')).toBeTruthy();
    expect(disabled()).toBe(true);
  });

  test('a timeout without a preferred account behaves like web: no row, Start enabled, no account sent', async () => {
    mockSettings = { accountLabels: {} };
    mockActions.getAccountStatus.mockRejectedValue(new Error('Pentacle command timed out'));
    await openSheet();
    await waitFor(() => expect(disabled()).toBe(false));
    expect(screen.queryByText('Accounts unavailable')).toBeNull();
    expect(screen.queryByTestId('summon-account-ours')).toBeNull();
    await start();
    expect(spawnArg().account).toBeUndefined();
  });

  test('a transport failure follows the timeout rule', async () => {
    mockActions.getAccountStatus.mockRejectedValue(new Error('Pentacle stream is not connected'));
    await openSheet();
    expect(await screen.findByText('Accounts unavailable')).toBeTruthy();
    expect(disabled()).toBe(true);
  });
});

describe('spawn refusals and idempotency', () => {
  test('an account_ spawn refusal shows the daemon detail in the existing error line', async () => {
    mockActions.spawnSessionV2.mockRejectedValue(Object.assign(
      new Error('The ours pool has reached its usage limit'), { errorCode: 'account_pool_cap_reached' },
    ));
    await openSheet();
    await screen.findByTestId('summon-account-ours');
    await waitFor(() => expect(disabled()).toBe(false));
    await start();
    const line = await screen.findByTestId('summon-submit-error');
    expect(line.props.children).toBe('The ours pool has reached its usage limit');
  });

  test('changing only the account after an ambiguous attempt mints a new key; the same selection reuses it', async () => {
    mockActions.spawnSessionV2.mockRejectedValue(new Error('Pentacle command timed out'));
    await openSheet();
    await screen.findByTestId('summon-account-ours');
    await waitFor(() => expect(disabled()).toBe(false));
    await start();
    const first = spawnArg().idempotencyKey;
    await waitFor(() => expect(disabled()).toBe(false));
    await start();
    expect(spawnArg().idempotencyKey).toBe(first);
    fireEvent.press(screen.getByTestId('summon-account-sai'));
    await start();
    expect(spawnArg().idempotencyKey).not.toBe(first);
    expect(spawnArg().account).toBeUndefined();
  });
});
