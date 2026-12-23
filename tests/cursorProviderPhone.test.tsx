// Cursor on the phone (spec_pentacle__cursor_cli_provider_2026_11, P1 to P4): the existing
// picker offers Cursor when the catalog does, the existing labels name it, and a daemon refusal
// reads as its sentence with the form left editable. Cursor is optional: a catalog without it,
// or with a Cursor entry this build cannot use, still serves Claude and Codex as before.
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import ChatsScreen from '../app/(tabs)/chats';
import ProviderTag from '../src/components/ProviderTag';
import usePentacleToken from '../src/hooks/usePentacleToken';
import { usePentacleStreamActions, usePentacleStreamSelectorWhen } from '../src/services/pentacleStream';
import { spawnPickerProviders, validateSpawnCatalog } from '../src/services/spawnCatalog';

let mockState: any;
const mockActions = {
  spawnSession: jest.fn(),
  spawnSessionV2: jest.fn(),
  getSpawnCatalog: jest.fn(),
  reconnect: jest.fn(),
  closeSession: jest.fn(),
  renameSession: jest.fn(),
  resolveNotification: jest.fn(),
  answerPrompt: jest.fn(),
  dismissQuestion: jest.fn(),
  prefetchStreamEvents: jest.fn(),
  prefetchSettledStreams: jest.fn(),
};

const EFFORTS = ['low', 'medium', 'high'];
// The two-provider catalog an older service sends to the phone.
const legacyCatalog = () => ({
  schema_version: 'CatalogV1',
  catalog_version: 'cursor-phone-v1',
  profiles: { desktop_manual: { claude: ['claude-opus-4-8', 'high'], codex: ['gpt-5.6-sol', 'high'] } },
  models: {
    claude: { 'claude-opus-4-8': { efforts: EFFORTS } },
    codex: { 'gpt-5.6-sol': { efforts: EFFORTS } },
  },
  available_models: {
    claude: { 'claude-opus-4-8': { efforts: EFFORTS } },
    codex: { 'gpt-5.6-sol': { efforts: EFFORTS } },
  },
});
// The shape the service sends once the phone asks for Cursor (catalog entry `auto`, effort `default`).
const cursorCatalog = () => {
  const catalog: any = legacyCatalog();
  catalog.profiles.desktop_manual.cursor = ['auto', 'default'];
  catalog.models.cursor = { auto: { aliases: ['auto', 'cursor-auto'], efforts: ['default'] } };
  catalog.available_models.cursor = { auto: { aliases: ['auto', 'cursor-auto'], efforts: ['default'] } };
  return catalog;
};

jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('../src/hooks/usePentacleToken', () => jest.fn());
jest.mock('../src/services/pentacleStream', () => ({
  usePentacleStreamActions: jest.fn(),
  usePentacleStreamSelectorWhen: jest.fn(),
  selectOptimisticQuestionAnswerIdentities: jest.fn(() => []),
}));
jest.mock('../src/services/pentacleAssets', () => ({
  useSessionReports: () => [],
  reportUnreadCount: () => 0,
  listReports: jest.fn(),
  isReportSessionClosed: () => false,
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockState = {
    connected: true, connecting: false, hasHydrated: true, lastError: undefined,
    hosts: { hostc: { host: 'hostc', online: true, checked_at: '', session_count: 0 } },
    sessions: [], drafts: {}, events: [], machineStats: {}, updates: [], notifications: [], workingStates: {},
  };
  (usePentacleToken as jest.Mock).mockReturnValue({ isReady: true, token: 'test' });
  (usePentacleStreamActions as jest.Mock).mockReturnValue(mockActions);
  (usePentacleStreamSelectorWhen as jest.Mock).mockImplementation((_enabled: boolean, selector: (state: unknown) => unknown) => selector(mockState));
  mockActions.spawnSessionV2.mockResolvedValue({ session: { stream_id: 'hostc:cursor:new' } });
});

async function openPicker() {
  render(<ChatsScreen />);
  fireEvent.press(screen.getByTestId('new-chat-button'));
  fireEvent.press(screen.getByTestId('summon-machine-hostc'));
  await screen.findByTestId('summon-provider-codex');
}

// P1: an older service, or a machine that hides Cursor.
test('a catalog without Cursor loads and starts Claude and Codex as today', async () => {
  mockActions.getSpawnCatalog.mockResolvedValue(legacyCatalog());
  await openPicker();
  expect(screen.getAllByTestId(/^summon-provider-/).map((node) => node.props.testID))
    .toEqual(['summon-provider-claude', 'summon-provider-codex']);
  expect(screen.getByTestId('summon-provider-codex').props.accessibilityState.selected).toBe(true);
  await act(async () => { fireEvent.press(screen.getByTestId('summon-submit')); });
  expect(mockActions.spawnSessionV2).toHaveBeenLastCalledWith(expect.objectContaining({ provider: 'codex', model: 'gpt-5.6-sol', effort: 'high' }));

  fireEvent.press(screen.getByTestId('new-chat-button'));
  fireEvent.press(screen.getByTestId('summon-machine-hostc'));
  fireEvent.press(await screen.findByTestId('summon-provider-claude'));
  await act(async () => { fireEvent.press(screen.getByTestId('summon-submit')); });
  expect(mockActions.spawnSessionV2).toHaveBeenLastCalledWith(expect.objectContaining({ provider: 'claude', model: 'claude-opus-4-8', effort: 'high' }));
});

// P1: Cursor offered by the catalog appears in the existing picker and starts like the others.
test('the picker lists Cursor with Cursor Auto and starts it like a Claude or Codex chat', async () => {
  mockActions.getSpawnCatalog.mockResolvedValue(cursorCatalog());
  await openPicker();
  const cursor = screen.getByTestId('summon-provider-cursor');
  expect(cursor).toHaveTextContent(/Cursor/);
  expect(cursor).not.toHaveTextContent(/Codex/);
  // Codex stays the default selection; Cursor is a choice, not a new default.
  expect(screen.getByTestId('summon-provider-codex').props.accessibilityState.selected).toBe(true);
  fireEvent.press(cursor);
  expect(await screen.findByTestId('summon-model-auto')).toHaveTextContent('Cursor Auto');
  expect(screen.getByTestId('summon-effort-default')).toBeTruthy();
  // Cursor uses the one account signed in on the machine: no account picker.
  expect(screen.queryByTestId(/^summon-account-/)).toBeNull();
  await act(async () => { fireEvent.press(screen.getByTestId('summon-submit')); });
  expect(mockActions.spawnSessionV2).toHaveBeenCalledWith(expect.objectContaining({
    host: 'hostc', provider: 'cursor', model: 'auto', effort: 'default',
    spawnProfile: 'desktop_manual', catalogVersion: 'cursor-phone-v1', resolutionSource: 'profile_default',
  }));
  expect(mockActions.spawnSessionV2.mock.calls[0][0]).not.toHaveProperty('account', expect.anything());
  await waitFor(() => expect(require('expo-router').router.push).toHaveBeenCalledWith('/pentacle/session/hostc%3Acursor%3Anew'));
});

// P1: Cursor is optional, so a Cursor entry this build cannot use drops Cursor only.
test.each([
  ['a profile default outside its models', (c: any) => { c.profiles.desktop_manual.cursor = ['missing', 'default']; }],
  ['no profile default', (c: any) => { delete c.profiles.desktop_manual.cursor; }],
  ['models that are not a map', (c: any) => { c.models.cursor = []; }],
  ['an offered model outside its models', (c: any) => { c.available_models.cursor = { other: { efforts: ['default'] } }; }],
  ['an empty offered map', (c: any) => { c.available_models.cursor = {}; }],
])('a Cursor entry with %s hides Cursor and keeps Claude and Codex', (_label, breakIt) => {
  const catalog = cursorCatalog();
  breakIt(catalog);
  expect(spawnPickerProviders(validateSpawnCatalog(catalog))).toEqual(['claude', 'codex']);
});

test('a full catalog without available_models offers a usable Cursor entry', () => {
  const catalog = cursorCatalog();
  delete catalog.available_models;
  expect(spawnPickerProviders(validateSpawnCatalog(catalog))).toEqual(['claude', 'codex', 'cursor']);
});

test('Gemini and other additive providers stay hidden next to Cursor', () => {
  const catalog = cursorCatalog();
  catalog.models.gemini = { pro: { efforts: ['default'] } };
  catalog.available_models.gemini = { pro: { efforts: ['default'] } };
  expect(spawnPickerProviders(validateSpawnCatalog(catalog))).toEqual(['claude', 'codex', 'cursor']);
});

// P2: the session header uses ProviderTag; the chats list uses its own muted label.
test('the session header tag names a Cursor session Cursor and leaves the others unchanged', () => {
  render(<>
    <ProviderTag provider="cursor" />
    <ProviderTag provider="CURSOR" />
    <ProviderTag provider="claude" />
    <ProviderTag provider="codex" />
  </>);
  expect(screen.getAllByText('Cursor')).toHaveLength(2);
  expect(screen.getAllByText('Claude')).toHaveLength(1);
  expect(screen.getAllByText('Codex')).toHaveLength(1);
});

test('the chats list names a Cursor session Cursor', async () => {
  mockActions.getSpawnCatalog.mockResolvedValue(cursorCatalog());
  mockState.sessions = [{
    stream_id: 'hostc:v2-cursor1', host: 'hostc', provider: 'cursor', session_name: 'v2-cursor1',
    title: 'Cursor chat', last_event_at: '2026-12-23T10:00:00.000Z', last_text: 'OK', last_kind: 'ASSIST', online: true,
  }];
  render(<ChatsScreen />);
  expect(await screen.findByText('Cursor')).toBeTruthy();
  expect(screen.queryByText('Agent')).toBeNull();
  expect(screen.queryByText('Codex')).toBeNull();
});

// P3: the daemon's sentence as received, the form editable, a retry a fresh attempt.
test('a Cursor refusal shows the daemon sentence, keeps the form editable, and retries under a fresh key', async () => {
  const sentence = 'Cursor is signed out on this machine. Sign in with the Cursor command line, then start again.';
  mockActions.getSpawnCatalog.mockResolvedValue(cursorCatalog());
  mockActions.spawnSessionV2
    .mockRejectedValueOnce(Object.assign(new Error(sentence), { errorCode: 'cursor_not_authenticated' }))
    .mockResolvedValueOnce({ session: { stream_id: 'hostc:cursor:new' } });
  await openPicker();
  fireEvent.press(screen.getByTestId('summon-provider-cursor'));
  await screen.findByTestId('summon-model-auto');
  await act(async () => { fireEvent.press(screen.getByTestId('summon-submit')); });

  expect(await screen.findByTestId('summon-submit-error')).toHaveTextContent(sentence);
  expect(screen.getByTestId('summon-provider-cursor').props.accessibilityState).toEqual({ selected: true, disabled: false });
  expect(screen.getByTestId('summon-provider-codex').props.accessibilityState.disabled).toBe(false);
  expect(screen.getByTestId('summon-submit').props.accessibilityState.disabled).toBe(false);

  await act(async () => { fireEvent.press(screen.getByTestId('summon-submit')); });
  expect(mockActions.spawnSessionV2).toHaveBeenCalledTimes(2);
  const [first, second] = mockActions.spawnSessionV2.mock.calls.map(([launch]) => launch);
  expect(second).toMatchObject({ provider: 'cursor', model: 'auto', effort: 'default' });
  expect(second.idempotencyKey).toEqual(expect.any(String));
  expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
  expect(screen.queryByTestId('summon-submit-error')).toBeNull();
});

test('after a Cursor refusal a changed selection starts the other provider', async () => {
  mockActions.getSpawnCatalog.mockResolvedValue(cursorCatalog());
  mockActions.spawnSessionV2
    .mockRejectedValueOnce(Object.assign(new Error('Cursor is not installed or not set up on this machine.'), { errorCode: 'provider_executable_missing' }))
    .mockResolvedValueOnce({ session: { stream_id: 'hostc:codex:new' } });
  await openPicker();
  fireEvent.press(screen.getByTestId('summon-provider-cursor'));
  await screen.findByTestId('summon-model-auto');
  await act(async () => { fireEvent.press(screen.getByTestId('summon-submit')); });
  expect(await screen.findByTestId('summon-submit-error')).toHaveTextContent('Cursor is not installed or not set up on this machine.');
  fireEvent.press(screen.getByTestId('summon-provider-codex'));
  await act(async () => { fireEvent.press(screen.getByTestId('summon-submit')); });
  expect(mockActions.spawnSessionV2).toHaveBeenLastCalledWith(expect.objectContaining({ provider: 'codex', model: 'gpt-5.6-sol' }));
});
