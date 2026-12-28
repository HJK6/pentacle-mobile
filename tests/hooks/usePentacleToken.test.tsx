import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';

const mockPlatform = { OS: 'ios' };
const mockAppStateListeners = new Set<(state: string) => void>();
const mockAppState = {
  currentState:'active',
  addEventListener:jest.fn((_event,listener) => {
    mockAppStateListeners.add(listener);
    return {remove:() => mockAppStateListeners.delete(listener)};
  }),
};
function emitAppState(state: string) {
  mockAppState.currentState = state;
  mockAppStateListeners.forEach(listener => listener(state));
}

const mockSetPentacleAuthToken = jest.fn();
const mockSetPentacleWsUrl = jest.fn();
const mockGetPentacleWsUrl = jest.fn(() => 'ws://stored.example/ws');
let mockBackendWsUrl = 'ws://default.example/ws';
let mockHarnessArmed = false;
let mockHarnessActions = new Set<string>();
let mockHarnessParams = new Map<string, string>();
const mockClearSavedThreads = jest.fn();
const mockSavedThreads = { start: jest.fn(), signOut: jest.fn() };
jest.mock('../../src/services/savedThreads', () => ({ savedThreads: mockSavedThreads }));
jest.mock('../../src/services/threadListCache', () => ({ threadListCache: { clear: () => mockClearSavedThreads() } }));

// Signing out leaves a marker and restarts; the next start deletes.
let mockMarker: boolean | 'unknown' = false;
jest.mock('expo-file-system', () => ({
  File: class { create() { mockMarker = true; } },
  Directory: class {
    list() {
      if (mockMarker === 'unknown') throw new Error('synthetic failure of the listing');
      return mockMarker ? [{ name: 'sign-out-v1' }] : [];
    }
  },
}));
jest.mock('expo-notifications', () => ({ dismissAllNotificationsAsync: async () => undefined, clearLastNotificationResponseAsync: async () => undefined }));
jest.mock('expo', () => ({ ...jest.requireActual('expo'), reloadAppAsync: async () => undefined }));
const finishSignOut = async () => {
  const files = require('expo-file-system/legacy');
  files.deleteAsync.mockImplementation(async (uri: string) => { if (uri.endsWith('sign-out-v1')) mockMarker = false; });
  await (require('../../src/services/signOut') as typeof import('../../src/services/signOut')).finishSignOut();
};

jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return new Proxy(actual, {
    get(target, prop) {
      if (prop === 'Platform') return mockPlatform;
      if (prop === 'AppState') return mockAppState;
      return target[prop as keyof typeof target];
    },
  });
});

jest.mock('../../src/config/local', () => ({
  getBackendWsUrl: () => mockBackendWsUrl,
}));

jest.mock('../../src/services/pentacleStream', () => ({
  getPentacleWsUrl: mockGetPentacleWsUrl,
  setPentacleAuthToken: mockSetPentacleAuthToken,
  setPentacleWsUrl: mockSetPentacleWsUrl,
  voiceTransportSnapshot: () => ({ serverIdentity: 'ws://stored.example/ws', credentialId: 'enrolled' }),
}));

function loadHook() {
  jest.resetModules();
  jest.doMock('react', () => React);
  jest.doMock('../../src/utils/harnessRuntime', () => ({
    isArmed: jest.fn(() => mockHarnessArmed),
    hasAction: jest.fn((action: string) => mockHarnessActions.has(action)),
    getParam: jest.fn((name: string) => mockHarnessParams.get(name)),
  }));
  const hook = require('../../src/hooks/usePentacleToken').default as typeof import('../../src/hooks/usePentacleToken').default;
  const secureStore = require('expo-secure-store');
  // Keychain stand-in keyed by service, with per-key one-shot read failures.
  keychain = {};
  readFailures = {};
  secureStore.getItemAsync.mockImplementation(async (key: string) => {
    const failure = readFailures[key]?.shift();
    if (failure) throw failure;
    return keychain[key] ?? null;
  });
  secureStore.setItemAsync.mockImplementation(async (key: string, value: string) => { keychain[key] = value; });
  secureStore.deleteItemAsync.mockImplementation(async (key: string) => { delete keychain[key]; });
  return hook;
}

const DURABLE_KEY = 'pentacle-stream-token-durable';
const LEGACY_KEY = 'pentacle-stream-token';
let keychain: Record<string, string | undefined> = {};
let readFailures: Record<string, Error[]> = {};
// Every credential read attempt starts with exactly one durable-copy read.
const credentialReads = () => secureStore().getItemAsync.mock.calls.filter(([key]: [string]) => key === DURABLE_KEY).length;

function secureStore() {
  return require('expo-secure-store');
}

beforeEach(() => {
  jest.clearAllMocks();
  mockMarker = false;
  mockPlatform.OS = 'ios';
  mockAppState.currentState = 'active';
  mockAppStateListeners.clear();
  mockGetPentacleWsUrl.mockReturnValue('ws://stored.example/ws');
  mockBackendWsUrl = 'ws://default.example/ws';
  mockHarnessArmed = false;
  mockHarnessActions = new Set();
  mockHarnessParams = new Map();
  delete process.env.EXPO_PUBLIC_HARNESS;
});

test('harness ws_url param overrides stored ws url while preserving auth flow', async () => {
  process.env.EXPO_PUBLIC_HARNESS = '1';
  mockHarnessArmed = true;
  mockHarnessParams = new Map([['ws_url', 'ws://127.0.0.1:9123']]);
  mockGetPentacleWsUrl.mockReturnValue('ws://127.0.0.1:9123');
  const usePentacleToken = loadHook();
  secureStore().getItemAsync
    .mockResolvedValueOnce('token-123')
    .mockResolvedValueOnce('ws://saved.example/ws');

  const { result } = renderHook(() => usePentacleToken());

  await waitFor(() => expect(result.current.token).toBe('token-123'));
  expect(mockSetPentacleAuthToken).toHaveBeenCalledWith('token-123');
  expect(mockSetPentacleWsUrl).toHaveBeenCalledWith('ws://127.0.0.1:9123');
  expect(result.current.wsUrl).toBe('ws://127.0.0.1:9123');
});

test('harness pentacle_token param overrides stored token for local daemon auth', async () => {
  process.env.EXPO_PUBLIC_HARNESS = '1';
  mockHarnessArmed = true;
  mockHarnessParams = new Map([
    ['ws_url', 'ws://127.0.0.1:9123'],
    ['pentacle_token', 'scratch-token-123'],
  ]);
  mockGetPentacleWsUrl.mockReturnValue('ws://127.0.0.1:9123');
  const usePentacleToken = loadHook();
  secureStore().getItemAsync
    .mockResolvedValueOnce('stored-token')
    .mockResolvedValueOnce('ws://saved.example/ws');

  const { result } = renderHook(() => usePentacleToken());

  await waitFor(() => expect(result.current.token).toBe('scratch-token-123'));
  expect(mockSetPentacleAuthToken).toHaveBeenCalledWith('scratch-token-123');
  expect(mockSetPentacleWsUrl).toHaveBeenCalledWith('ws://127.0.0.1:9123');
});

test('explicit harness token wins over the auth-disabled action for authenticated local daemons', async () => {
  process.env.EXPO_PUBLIC_HARNESS = '1';
  mockHarnessArmed = true;
  mockHarnessActions = new Set(['disable_pentacle_auth']);
  mockHarnessParams = new Map([
    ['ws_url', 'ws://127.0.0.1:9123'],
    ['pentacle_token', 'scratch-token-123'],
  ]);
  mockGetPentacleWsUrl.mockReturnValue('ws://127.0.0.1:9123');
  const usePentacleToken = loadHook();

  const { result } = renderHook(() => usePentacleToken());

  await waitFor(() => expect(result.current.token).toBe('scratch-token-123'));
  expect(mockSetPentacleAuthToken).toHaveBeenCalledWith('scratch-token-123');
  expect(mockSetPentacleWsUrl).toHaveBeenCalledWith('ws://127.0.0.1:9123');
});

test('armed reload applies after an in-flight pre-arm SecureStore load', async () => {
  process.env.EXPO_PUBLIC_HARNESS = '1';
  let resolveStoredToken: ((value: string | null) => void) | undefined;
  const storedToken = new Promise<string | null>((resolve) => {
    resolveStoredToken = resolve;
  });
  const usePentacleToken = loadHook();
  secureStore().getItemAsync
    .mockImplementationOnce(() => storedToken)
    .mockResolvedValueOnce('ws://saved.example/ws');
  renderHook(() => usePentacleToken());
  await waitFor(() => expect(secureStore().getItemAsync).toHaveBeenCalledTimes(1));

  mockHarnessArmed = true;
  mockHarnessActions = new Set(['disable_pentacle_auth']);
  mockHarnessParams = new Map([['ws_url', 'ws://127.0.0.1:9123']]);
  const { reloadPentacleToken } = require('../../src/hooks/usePentacleToken') as typeof import('../../src/hooks/usePentacleToken');
  await act(async () => {
    const reload = reloadPentacleToken();
    resolveStoredToken?.('stored-token');
    await reload;
  });

  expect(mockSetPentacleAuthToken).toHaveBeenLastCalledWith(null);
  expect(mockSetPentacleWsUrl).toHaveBeenLastCalledWith('ws://127.0.0.1:9123');
});

test('treats an absent token as ready but unenrolled', async () => {
  const usePentacleToken = loadHook();

  const { result } = renderHook(() => usePentacleToken());

  await waitFor(() => expect(result.current.isReady).toBe(true));
  expect(result.current.token).toBeNull();
  expect(mockSetPentacleAuthToken).toHaveBeenCalledWith(null);
});

test('resolves a present token from SecureStore', async () => {
  mockGetPentacleWsUrl.mockReturnValueOnce('ws://saved.example/ws');
  const usePentacleToken = loadHook();
  keychain[DURABLE_KEY] = 'token-123';
  keychain['pentacle-stream-ws-url'] = 'ws://saved.example/ws';

  const { result } = renderHook(() => usePentacleToken());

  await waitFor(() => expect(result.current.token).toBe('token-123'));
  expect(mockSetPentacleWsUrl).toHaveBeenCalledWith('ws://saved.example/ws');
  // The credential lives in a copy with no biometry binding, so a Face ID set change cannot
  // make it unreadable; the app keeps its own Face ID lock for the UI.
  expect(secureStore().getItemAsync).toHaveBeenCalledWith(
    DURABLE_KEY,
    expect.objectContaining({
      requireAuthentication: false,
      keychainAccessible: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
    }),
  );
});

test('cold start connects an active subscriber only to the enrolled endpoint', async () => {
  const useToken = loadHook();
  const saved = 'ws://enrolled.example/ws';
  keychain[DURABLE_KEY] = 'synthetic-token';
  keychain['pentacle-stream-ws-url'] = saved;
  // Either stream setter can reconnect. With a subscriber, the first socket
  // opens as soon as the stream has a credential.
  let endpoint = mockBackendWsUrl;
  let signedIn = false;
  const sockets: string[] = [];
  const reconnect = () => { if (signedIn) sockets.push(endpoint); };
  mockSetPentacleWsUrl.mockImplementationOnce((url: string) => { endpoint = url; reconnect(); });
  mockSetPentacleAuthToken.mockImplementationOnce((token: string | null) => { signedIn = !!token; reconnect(); });
  mockGetPentacleWsUrl.mockImplementationOnce(() => endpoint);
  const { result } = renderHook(() => useToken());
  await waitFor(() => expect(result.current.isReady).toBe(true));
  expect(result.current.wsUrl).toBe(saved);
  expect(sockets).toEqual([saved]);
});

test('saved endpoint survives a changed configured default with enrolled token intact', async () => {
  mockGetPentacleWsUrl.mockReturnValue('ws://127.0.0.3:7791');
  mockBackendWsUrl = 'ws://127.0.0.2:7791';
  const usePentacleToken = loadHook();
  secureStore().getItemAsync.mockResolvedValueOnce('enrolled-token').mockResolvedValueOnce('ws://127.0.0.3:7791');
  const { result } = renderHook(() => usePentacleToken());
  await waitFor(() => expect(result.current.token).toBe('enrolled-token'));
  expect(result.current.wsUrl).toBe('ws://127.0.0.3:7791');
  expect(mockSetPentacleAuthToken).toHaveBeenCalledWith('enrolled-token');
  expect(mockSetPentacleWsUrl).toHaveBeenCalledWith('ws://127.0.0.3:7791');
  expect(secureStore().deleteItemAsync).not.toHaveBeenCalled();
});

test('sign-out clears the SecureStore token key', async () => {
  const usePentacleToken = loadHook();
  secureStore().getItemAsync
    .mockResolvedValueOnce('token-123')
    .mockResolvedValueOnce(null);
  const { result } = renderHook(() => usePentacleToken());
  await waitFor(() => expect(result.current.isReady).toBe(true));

  // A refresh started before sign-out must not reconnect when its read finishes.
  secureStore().getItemAsync.mockResolvedValueOnce('synthetic-late-token').mockResolvedValueOnce(null);
  await act(async () => {
    const pending = result.current.reload();
    expect(result.current.clearToken()).toBe(true);
    await pending;
  });
  expect(mockSetPentacleAuthToken).toHaveBeenLastCalledWith(null);
  expect(mockSetPentacleAuthToken).not.toHaveBeenCalledWith('synthetic-late-token');
  expect(secureStore().deleteItemAsync).not.toHaveBeenCalled();
  await act(finishSignOut);

  expect(secureStore().deleteItemAsync).toHaveBeenCalledWith(
    'pentacle-stream-token',
    expect.objectContaining({ keychainService: 'pentacle-stream-token' }),
  );
  expect(result.current.token).toBeNull();
});

test('sign-out forgets the enrolled endpoint and a later load hydrates the default', async () => {
  const store = new Map<string, string>([
    ['pentacle-stream-token', 'token-123'],
    ['pentacle-stream-ws-url', 'ws://enrolled.example/ws'],
  ]);
  let streamWsUrl = 'ws://enrolled.example/ws';
  mockSetPentacleWsUrl.mockImplementation((value: string) => { streamWsUrl = value; });
  mockGetPentacleWsUrl.mockImplementation(() => streamWsUrl);
  const usePentacleToken = loadHook();
  secureStore().getItemAsync.mockImplementation(async (key: string) => store.get(key) ?? null);
  secureStore().deleteItemAsync.mockImplementation(async (key: string) => { store.delete(key); });
  const { result } = renderHook(() => usePentacleToken());
  await waitFor(() => expect(result.current.token).toBe('token-123'));
  expect(result.current.wsUrl).toBe('ws://enrolled.example/ws');

  act(() => { expect(result.current.clearToken()).toBe(true); });
  // The kept Threads list goes with the sign-in, in the turn of the tap.
  expect(mockClearSavedThreads).toHaveBeenCalledTimes(1);
  expect(mockSavedThreads.signOut).toHaveBeenCalledTimes(1);
  expect(mockClearSavedThreads.mock.invocationCallOrder[0]).toBeLessThan(mockSetPentacleAuthToken.mock.invocationCallOrder.at(-1)!);
  expect(mockSetPentacleAuthToken).toHaveBeenLastCalledWith(null);
  expect(result.current.token).toBeNull();
  expect(store.has('pentacle-stream-ws-url')).toBe(true);
  await act(finishSignOut);

  expect(secureStore().deleteItemAsync).toHaveBeenCalledWith(
    'pentacle-stream-ws-url',
    expect.objectContaining({ keychainService: 'pentacle-stream-ws-url' }),
  );

  await act(async () => {
    await result.current.reload();
  });

  expect(mockSetPentacleWsUrl).toHaveBeenLastCalledWith('ws://default.example/ws');
  expect(result.current.wsUrl).toBe('ws://default.example/ws');
});

test('reads no credential while nobody can tell whether a sign-out is unfinished, and reads it on the next return', async () => {
  const usePentacleToken = loadHook();
  keychain[DURABLE_KEY] = 'token-123';
  mockMarker = 'unknown';
  const { result } = renderHook(() => usePentacleToken());
  await waitFor(() => expect(result.current.error).toBe('token_read_failed'));
  expect(secureStore().getItemAsync).not.toHaveBeenCalled();
  expect(result.current.token).toBeNull();

  mockMarker = false;
  await act(async () => { emitAppState('background'); emitAppState('active'); });
  await waitFor(() => expect(result.current.token).toBe('token-123'));
});

test('setToken writes SecureStore and updates stream auth state', async () => {
  const usePentacleToken = loadHook();
  const { result } = renderHook(() => usePentacleToken());
  await waitFor(() => expect(result.current.isReady).toBe(true));

  await act(async () => {
    await result.current.setToken('next-token');
  });

  expect(secureStore().setItemAsync).toHaveBeenCalledWith(
    DURABLE_KEY,
    'next-token',
    expect.objectContaining({ keychainService: DURABLE_KEY }),
  );
  expect(mockSetPentacleAuthToken).toHaveBeenCalledWith('next-token');
  expect(result.current.token).toBe('next-token');
});

test('setWsUrl stores non-empty values and clears blank values back to default', async () => {
  const usePentacleToken = loadHook();
  const { result } = renderHook(() => usePentacleToken());
  await waitFor(() => expect(result.current.isReady).toBe(true));

  await act(async () => {
    await result.current.setWsUrl('  ws://custom.example/ws  ');
  });

  expect(secureStore().setItemAsync).toHaveBeenCalledWith(
    'pentacle-stream-ws-url',
    'ws://custom.example/ws',
    expect.objectContaining({ keychainService: 'pentacle-stream-ws-url' }),
  );
  expect(mockSetPentacleWsUrl).toHaveBeenCalledWith('ws://custom.example/ws');

  await act(async () => {
    await result.current.setWsUrl('   ');
  });

  expect(secureStore().deleteItemAsync).toHaveBeenCalledWith(
    'pentacle-stream-ws-url',
    expect.objectContaining({ keychainService: 'pentacle-stream-ws-url' }),
  );
  expect(mockSetPentacleWsUrl).toHaveBeenCalledWith('ws://default.example/ws');
});

test('the saved threads open for the account that was read, go without one, and only hide while it cannot be read', async () => {
  const usePentacleToken = loadHook();
  const { result } = renderHook(() => usePentacleToken());
  await waitFor(() => expect(result.current.isReady).toBe(true));
  expect(mockSavedThreads.start.mock.calls).toEqual([[null]]);
  // An address without a sign-in opens nothing.
  await act(async () => { await result.current.setWsUrl('ws://custom.example/ws'); });
  expect(mockSavedThreads.start).toHaveBeenCalledTimes(1);

  await act(async () => { await result.current.setToken('next-token'); });
  const scope = mockSavedThreads.start.mock.lastCall![0];
  expect(scope).toMatch(/^[0-9a-f]{64}$/);
  expect(mockSavedThreads.start.mock.invocationCallOrder.at(-1)!).toBeGreaterThan(mockSetPentacleAuthToken.mock.invocationCallOrder.at(-1)!);
  await act(async () => { await result.current.setWsUrl('ws://other.example/ws'); });
  await act(async () => { await result.current.reload(); });
  expect(mockSavedThreads.start.mock.calls).toEqual([[null], [scope], [scope], [scope]]);

  readFailures['pentacle-stream-ws-url'] = [new Error('locked')];
  await act(async () => { await result.current.reload(); });
  readFailures[DURABLE_KEY] = [new Error('locked')];
  await act(async () => { await result.current.reload(); });
  expect(mockSavedThreads.start.mock.calls.slice(4)).toEqual([[undefined], [undefined]]);
});

test('harness mode reads SecureStore without biometric gate when runtime is not armed', async () => {
  // Harness builds (EXPO_PUBLIC_HARNESS=1) MUST NOT trigger the iOS-level
  // "App wants to use Face ID" permission prompt — it blocks unattended e2e
  // device sweeps on first install. SecureStore.getItemAsync with
  // requireAuthentication=true on a protected keychain item is what fires
  // that prompt. The harness path uses the baked EXPO_PUBLIC_HARNESS_TOKEN
  // or auth-disabled sentinel and never needs biometric-protected reads, so
  // requireAuthentication is forced false in harness builds.
  process.env.EXPO_PUBLIC_HARNESS = '1';
  const usePentacleToken = loadHook();
  keychain[DURABLE_KEY] = 'token-123';

  const { result } = renderHook(() => usePentacleToken());

  await waitFor(() => expect(result.current.token).toBe('token-123'));
  expect(secureStore().getItemAsync).toHaveBeenCalledWith(
    DURABLE_KEY,
    expect.objectContaining({ requireAuthentication: false }),
  );
});

test('harness mode reads SecureStore without biometric gate when armed without disable auth action', async () => {
  process.env.EXPO_PUBLIC_HARNESS = '1';
  mockHarnessArmed = true;
  mockHarnessActions = new Set(['force_ws_reconnect']);
  const usePentacleToken = loadHook();
  keychain[DURABLE_KEY] = 'token-123';

  const { result } = renderHook(() => usePentacleToken());

  await waitFor(() => expect(result.current.token).toBe('token-123'));
  expect(secureStore().getItemAsync).toHaveBeenCalledWith(
    DURABLE_KEY,
    expect.objectContaining({ requireAuthentication: false }),
  );
});

test('harness mode exposes a sentinel token only when armed with disable auth action', async () => {
  process.env.EXPO_PUBLIC_HARNESS = '1';
  const usePentacleToken = loadHook();
  secureStore().getItemAsync
    .mockResolvedValueOnce('token-123')
    .mockResolvedValueOnce(null);
  const { result } = renderHook(() => usePentacleToken());

  await waitFor(() => expect(result.current.token).toBe('token-123'));

  mockHarnessArmed = true;
  mockHarnessActions = new Set(['disable_pentacle_auth']);
  await act(async () => {
    await result.current.reload();
  });

  await waitFor(() => expect(result.current.token).toBe('__auth_disabled__'));
  await act(async () => {
    await result.current.setToken('ignored');
    result.current.clearToken();
  });

  expect(secureStore().setItemAsync).not.toHaveBeenCalled();
  expect(secureStore().deleteItemAsync).not.toHaveBeenCalledWith(
    'pentacle-stream-token',
    expect.anything(),
  );
});

test('harness install_device_token persists the credential and connects the real device path, outranking disable auth', async () => {
  // The simulator-enrollment path: a daemon-issued credential injected via the
  // -PentacleDeviceToken launch arg (surfaced as the install_device_token
  // harness param) is written to SecureStore and then used through the normal
  // device-credential connection path — so it authenticates against the live
  // daemon like a real phone, and it takes precedence over disable_pentacle_auth
  // even when the scenario also arms that action.
  process.env.EXPO_PUBLIC_HARNESS = '1';
  mockHarnessArmed = true;
  mockHarnessActions = new Set(['disable_pentacle_auth']);
  mockHarnessParams = new Map([
    ['ws_url', 'ws://127.0.0.2:7791'],
    ['install_device_token', 'pentacle-auth-v2:sim-envelope'],
  ]);
  mockGetPentacleWsUrl.mockReturnValue('ws://127.0.0.2:7791');
  const usePentacleToken = loadHook();

  const { result } = renderHook(() => usePentacleToken());

  await waitFor(() => expect(result.current.token).toBe('pentacle-auth-v2:sim-envelope'));
  // Persisted through the device-credential store (not the auth-disabled sentinel).
  expect(secureStore().setItemAsync).toHaveBeenCalledWith(
    DURABLE_KEY,
    'pentacle-auth-v2:sim-envelope',
    expect.objectContaining({ keychainService: DURABLE_KEY }),
  );
  expect(mockSetPentacleAuthToken).toHaveBeenCalledWith('pentacle-auth-v2:sim-envelope');
  expect(mockSetPentacleAuthToken).not.toHaveBeenCalledWith(null);
  expect(mockSetPentacleWsUrl).toHaveBeenCalledWith('ws://127.0.0.2:7791');
});

test('keeps a corrupt SecureStore read fail closed with a sanitized error', async () => {
  const usePentacleToken = loadHook();
  secureStore().getItemAsync.mockRejectedValueOnce(new Error('corrupt'));

  const { result } = renderHook(() => usePentacleToken());

  await waitFor(() => expect(result.current.isReady).toBe(true));
  expect(result.current.token).toBeNull();
  expect(mockSetPentacleWsUrl).toHaveBeenCalledWith('ws://default.example/ws');
});


test('saved URL read failure preserves the valid token and uses the default endpoint', async () => {
  const useToken = loadHook();
  keychain[DURABLE_KEY] = 'synthetic-valid-token';
  readFailures['pentacle-stream-ws-url'] = [new Error('synthetic URL failure')];
  const hook = renderHook(() => useToken());
  await waitFor(() => expect(hook.result.current.isReady).toBe(true));
  expect(hook.result.current.token).toBe('synthetic-valid-token');
  expect(mockSetPentacleAuthToken).toHaveBeenLastCalledWith('synthetic-valid-token');
  expect(mockSetPentacleWsUrl).toHaveBeenLastCalledWith('ws://default.example/ws');
  expect(hook.result.current.error).toBeNull();
  expect(secureStore().deleteItemAsync).not.toHaveBeenCalled();
});

test('token read errors expose only a fixed class and explicit reload retries', async () => {
  const useToken = loadHook();
  readFailures[LEGACY_KEY] = [Object.assign(new Error('synthetic-private-message'), {code:'synthetic-private-code'})];
  const hook = renderHook(() => useToken());
  await waitFor(() => expect(hook.result.current.isReady).toBe(true));
  expect(hook.result.current.token).toBeNull();
  expect(hook.result.current.error).toBe('token_read_failed');
  expect(credentialReads()).toBe(1);
  keychain[DURABLE_KEY] = 'synthetic-recovered-token';
  await act(async () => { await hook.result.current.reload(); });
  expect(hook.result.current.token).toBe('synthetic-recovered-token');
  expect(hook.result.current.error).toBeNull();
  // The old Face ID-bound item is still read with its biometric protection when no durable copy exists.
  expect(secureStore().getItemAsync).toHaveBeenCalledWith(LEGACY_KEY, expect.objectContaining({
    requireAuthentication:true, keychainService:LEGACY_KEY, keychainAccessible:'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  }));
  expect(secureStore().deleteItemAsync).not.toHaveBeenCalled();
});

test('foreground retries a failed token read once without a loop or remount retry', async () => {
  const useToken = loadHook();
  readFailures[LEGACY_KEY] = [new Error('synthetic read failure')];
  const first = renderHook(() => useToken());
  await waitFor(() => expect(first.result.current.isReady).toBe(true));
  first.unmount();
  const hook = renderHook(() => useToken());
  await act(async () => { await Promise.resolve(); });
  expect(credentialReads()).toBe(1);
  await act(async () => { emitAppState('inactive'); emitAppState('active'); });
  expect(credentialReads()).toBe(1);
  readFailures[LEGACY_KEY] = [new Error('synthetic retry failure')];
  await act(async () => {
    emitAppState('background'); emitAppState('active');
    for(let i=0;i<20;i++) await Promise.resolve();
  });
  expect(credentialReads()).toBe(2);
  expect(hook.result.current.error).toBe('token_read_failed');
  await act(async () => { emitAppState('active'); for(let i=0;i<20;i++) await Promise.resolve(); });
  expect(credentialReads()).toBe(2);
  keychain[DURABLE_KEY] = 'synthetic-foreground-token';
  await act(async () => { emitAppState('background'); emitAppState('inactive'); emitAppState('active'); });
  expect(hook.result.current.token).toBe('synthetic-foreground-token');
  expect(hook.result.current.error).toBeNull();
  expect(credentialReads()).toBe(3);
  await act(async () => { emitAppState('background'); emitAppState('active'); });
  expect(credentialReads()).toBe(3);
  expect(secureStore().deleteItemAsync).not.toHaveBeenCalled();
  hook.unmount();
  expect(mockAppStateListeners.size).toBe(0);
});

test('a missing token stays distinct from a read error, is never deleted, and is re-read on foreground', async () => {
  const useToken = loadHook();
  const hook = renderHook(() => useToken());
  await waitFor(() => expect(hook.result.current.isReady).toBe(true));
  expect(hook.result.current.token).toBeNull();
  expect(hook.result.current.error).toBeNull();
  const reads = credentialReads();
  // The credential becomes readable while the app is away (restored copy or unlock).
  keychain[DURABLE_KEY] = 'synthetic-restored-token';
  await act(async () => { emitAppState('background'); emitAppState('active'); });
  expect(credentialReads()).toBe(reads + 1);
  expect(hook.result.current.token).toBe('synthetic-restored-token');
  expect(secureStore().deleteItemAsync).not.toHaveBeenCalled();
});

test('foreground retry survives the biometric screen unmount without retrying an ordinary remount', async () => {
  const useToken = loadHook();
  readFailures[LEGACY_KEY] = [new Error('synthetic token read failure')];
  const first = renderHook(() => useToken());
  await waitFor(() => expect(first.result.current.isReady).toBe(true));
  act(() => emitAppState('background'));
  first.unmount();
  // RootLayout replaces the screens with its biometric lock while backgrounded.
  // The token hook is mounted again only after the normal local app unlock.
  act(() => { emitAppState('inactive'); emitAppState('active'); });
  keychain[DURABLE_KEY] = 'synthetic-unlocked-token';
  const second = renderHook(() => useToken());
  await waitFor(() => expect(second.result.current.token).toBe('synthetic-unlocked-token'));
  expect(second.result.current.error).toBeNull();
  expect(credentialReads()).toBe(2);
  expect(secureStore().deleteItemAsync).not.toHaveBeenCalled();
});

test('a slower foreground read cannot overwrite a credential stored by enrollment in the meantime', async () => {
  const useToken = loadHook();
  const hook = renderHook(() => useToken());
  await waitFor(() => expect(hook.result.current.isReady).toBe(true));
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  secureStore().getItemAsync.mockImplementationOnce(async () => { await gate; return null; });
  await act(async () => { emitAppState('background'); emitAppState('active'); });
  // Enrollment redeems a code while the foreground read is still in flight.
  await act(async () => { await hook.result.current.setToken('enrolled-token'); });
  await act(async () => { release(); for (let i = 0; i < 20; i++) await Promise.resolve(); });
  expect(hook.result.current.token).toBe('enrolled-token');
  expect(mockSetPentacleAuthToken).toHaveBeenLastCalledWith('enrolled-token');
});
