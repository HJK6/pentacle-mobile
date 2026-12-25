// A start that finds the sign-out marker only deletes. The disk, the key store and the key-value store are
// in memory and shared by every start; all other modules are the real ones and are loaded anew each time.
import type React from 'react';

type End = { step: number; how: 'before' | 'after' | 'error' };
const mockPhone = {
  files: new Map<string, string>(),
  dirs: new Set<string>(),
  keys: new Map<string, string>(),
  settings: new Map<string, string>(),
  log: [] as string[],
  steps: 0,
  end: null as End | null,
  /** Key-store entries whose deletion answers without deleting, as iOS can. */
  stuckKeys: new Set<string>(),
  unreadable: false,
  documents: 'file:///documents/' as string | null,
  /** The documents folder cannot be listed. */
  unlisted: false,
  /** Notifications on the lock screen, and the one tapped last. */
  delivered: [] as string[],
  tapped: null as string | null,
  /** What the picker of Files answers. */
  pick: null as (() => { uri: string }) | null,
};
/** One native call. The app can end before or after it, or the call can fail. */
const mockStep = async <T,>(name: string, effect: () => T): Promise<T> => {
  const step = mockPhone.steps++;
  const end = mockPhone.end?.step === step ? mockPhone.end.how : null;
  if (end === 'before') return new Promise(() => undefined);
  if (end === 'error') throw new Error('synthetic failure of ' + name);
  mockPhone.log.push(name);
  const result = effect();
  if (end === 'after') return new Promise(() => undefined);
  return result;
};
const mockReload = jest.fn(async () => undefined);
const mockHideSplash = jest.fn(async () => undefined);
const mockUnder = (path: string) => {
  const root = path.endsWith('/') ? path : path + '/';
  return (key: string) => key === path || key === root || key.startsWith(root);
};
jest.mock('expo', () => ({ ...jest.requireActual('expo'), reloadAppAsync: () => mockReload() }));
jest.mock('expo-file-system', () => ({
  // The synchronous interface serves only the marker.
  Directory: class {
    uri: string;
    constructor(uri: string) { this.uri = uri; }
    list() {
      if (mockPhone.unlisted) throw new Error('synthetic failure of the listing');
      return [...new Set([...mockPhone.files.keys()].filter((key) => key.startsWith(this.uri))
        .map((key) => key.slice(this.uri.length).split('/')[0]))].map((name) => ({ name }));
    }
  },
  File: class {
    static async pickFileAsync() { return mockPhone.pick!(); }
    uri: string;
    constructor(uri: string) { this.uri = uri; }
    // Answers false without an error when it cannot look, as iOS does.
    get exists() { return !mockPhone.unlisted && mockPhone.files.has(this.uri); }
    // A failed creation does not throw.
    create() { if (!mockPhone.unlisted) mockPhone.files.set(this.uri, ''); }
    delete() { throw new Error('must not be used'); }
  },
}));
jest.mock('expo-file-system/legacy', () => ({
  get documentDirectory() { return mockPhone.documents; }, cacheDirectory: 'file:///app/Library/Caches/', EncodingType: { Base64: 'base64', UTF8: 'utf8' },
  getInfoAsync: (path: string) => mockStep('look ' + path, () => {
    const directory = [...mockPhone.dirs, ...mockPhone.files.keys()].some((key) => key !== path && mockUnder(path)(key));
    return { exists: directory || mockPhone.files.has(path), isDirectory: directory, size: mockPhone.files.get(path)?.length ?? 0 };
  }),
  readDirectoryAsync: (path: string) => mockStep('list ' + path, () => [...new Set([...mockPhone.files.keys(), ...mockPhone.dirs]
    .filter((key) => key.startsWith(path) && key !== path).map((key) => key.slice(path.length).split('/')[0]))]),
  makeDirectoryAsync: (path: string) => mockStep('mkdir ' + path, () => { mockPhone.dirs.add(path); }),
  readAsStringAsync: (path: string) => mockStep('read ' + path, () => {
    if (!mockPhone.files.has(path)) throw new Error('ENOENT');
    return mockPhone.files.get(path)!;
  }),
  writeAsStringAsync: (path: string, text: string) => mockStep('write ' + path, () => { mockPhone.files.set(path, text); }),
  moveAsync: () => mockStep('move', () => undefined), copyAsync: () => mockStep('copy', () => undefined),
  deleteAsync: (path: string, options?: { idempotent?: boolean }) => mockStep('delete ' + path, () => {
    const gone = [...mockPhone.files.keys(), ...mockPhone.dirs].filter(mockUnder(path));
    if (!gone.length && !options?.idempotent) throw new Error('path does not exist');
    for (const key of gone) { mockPhone.files.delete(key); mockPhone.dirs.delete(key); }
  }),
  getFreeDiskStorageAsync: async () => 1024 ** 3,
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: (key: string) => mockStep('key read ' + key, () => {
    if (mockPhone.unreadable) throw new Error('locked');
    return mockPhone.keys.get(key) ?? null;
  }),
  setItemAsync: (key: string, value: string) => mockStep('key write ' + key, () => { mockPhone.keys.set(key, value); }),
  deleteItemAsync: (key: string) => mockStep('key delete ' + key, () => { if (!mockPhone.stuckKeys.has(key)) mockPhone.keys.delete(key); }),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (key: string) => { mockPhone.log.push('setting read ' + key); return mockPhone.settings.get(key) ?? null; },
    setItem: async (key: string, value: string) => { mockPhone.log.push('setting write ' + key); mockPhone.settings.set(key, value); },
    getAllKeys: () => mockStep('settings list', () => [...mockPhone.settings.keys()]),
    multiRemove: (keys: string[]) => mockStep('settings delete', () => { keys.forEach((key) => mockPhone.settings.delete(key)); }),
  },
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { wsUrl: 'ws://default.example/ws' } } } }));
jest.mock('expo-router', () => ({ ...require('./helpers/mocks/expoRouter').makeMock(), SplashScreen: { hideAsync: () => mockHideSplash() } }));
jest.mock('expo-notifications', () => ({
  setBadgeCountAsync: jest.fn(),
  dismissAllNotificationsAsync: () => mockStep('notifications dismiss', () => { mockPhone.delivered = []; }),
  clearLastNotificationResponseAsync: () => mockStep('notification tap forget', () => { mockPhone.tapped = null; }),
}));
jest.mock('expo-updates', () => ({ checkForUpdateAsync: jest.fn(), fetchUpdateAsync: jest.fn(), reloadAsync: jest.fn() }));
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true, DarkTheme: { colors: {} }, DefaultTheme: { colors: {} },
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('../src/hooks/useBiometricLock', () => () => ({ locked: false, authenticate: jest.fn() }));
jest.mock('../src/hooks/usePushNotifications', () => jest.fn());

const MARKER = 'file:///documents/sign-out-v1';
const SETTINGS_KEY = 'pentacle-mobile:user-preferences:v1';
const ADDRESS = 'pentacle-stream-ws-url', DURABLE = 'pentacle-stream-token-durable', OLDER = 'pentacle-stream-token';
const scope = 'a'.repeat(64), recording = '123e4567-e89b-42d3-a456-426614174000';
const account = {
  files: {
    [`file:///documents/outbox-v1/${scope}/text-1/manifest.json`]: '{"kind":"text"}',
    [`file:///documents/voice-takes-v1/${scope}/${recording}/manifest.json`]: '{"version":1}',
    [`file:///documents/voice-takes-v1/${scope}/${recording}/audio.m4a`]: 'sound',
    'file:///app/Library/Caches/pentacle-chat-attachments/a.jpg': 'x', 'file:///app/Library/Caches/pentacle-image-share/1/a.jpg': 'x',
    'file:///app/Library/Caches/pentacle-file-delivery/1/a.pdf': 'x', 'file:///app/Library/Caches/composer-documents/a.pdf': 'x',
    'file:///app/Library/Caches/ImagePicker/a.jpg': 'x', 'file:///app/Library/Caches/ImageManipulator/a.jpg': 'x',
    'file:///app/Library/Caches/pentacle-voice-5B1C.m4a': 'sound',
    'file:///app/tmp/org.example-Inbox/scan.png': 'x',
  },
  settings: {
    'pentacle-mobile:question-card:v1:assistant': '{"shown":true,"seen":["q"]}', 'pentacle-mobile:question-card:v1:lane:a': '{}',
    'dashboard-catalog:a': '{}', 'pentacle.dashboards.designOpenedAt': '1', 'pentacle-mobile:pending-session-closes:v1': '{"version":1,"records":[]}',
  },
  keys: { [ADDRESS]: 'ws://enrolled.example/ws', [DURABLE]: 'credential', [OLDER]: 'credential' },
};
// Not of the account, or not in the plan: stays.
const other = {
  files: { 'file:///documents/other.txt': 'x', 'file:///app/Library/Caches/other/a': 'x', 'file:///app/Library/Caches/pentacle-voice.txt': 'x',
    'file:///provider/scan.png': 'x', 'file:///app/tmp/other.png': 'x', 'file:///app/tmp/other/a': 'x' },
  settings: { [SETTINGS_KEY]: '{"showToolActions":true,"showTurnDuration":false,"theme":"cosmic"}' },
  keys: { 'another-key': 'x' },
};
const seed = ({ files, settings, keys }: typeof account | typeof other) => {
  Object.entries(files).forEach(([key, value]) => mockPhone.files.set(key, value));
  Object.entries(settings).forEach(([key, value]) => mockPhone.settings.set(key, value));
  Object.entries(keys).forEach(([key, value]) => mockPhone.keys.set(key, value));
  mockPhone.delivered = ['old chat']; mockPhone.tapped = 'old chat';
};
const kept = () => [
  ...Object.keys(account.files).filter((key) => mockPhone.files.has(key)),
  ...Object.keys(account.settings).filter((key) => mockPhone.settings.has(key)),
  ...Object.keys(account.keys).filter((key) => mockPhone.keys.has(key)),
];
const all = [...Object.keys(account.files), ...Object.keys(account.settings), ...Object.keys(account.keys)];
const expectOnlyTheRest = () => {
  expect(Object.fromEntries(mockPhone.files)).toEqual(other.files);
  expect(Object.fromEntries(mockPhone.settings)).toEqual(other.settings);
  expect(Object.fromEntries(mockPhone.keys)).toEqual(other.keys);
  expect([mockPhone.delivered, mockPhone.tapped]).toEqual([[], null]);
};

class Socket {
  static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
  static all: Socket[] = [];
  readyState = 0; onopen?: () => void; onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number; reason: string; wasClean: boolean }) => void;
  constructor(readonly url: string) { Socket.all.push(this); mockPhone.log.push('connect'); }
  send() {}
  close() { this.readyState = 3; }
}
const settle = async () => { for (let i = 0; i < 300; i++) await Promise.resolve(); };
const finish = () => (require('../src/services/signOut') as typeof import('../src/services/signOut')).finishSignOut();

/** React and its test renderer belong to the process, too. */
let ui: typeof import('@testing-library/react-native');
/** A new process: nothing in memory, both layouts imported as in a release build. */
async function start() {
  ui?.cleanup();
  jest.resetModules();
  ui = require('@testing-library/react-native/pure');
  mockPhone.log.length = 0; mockPhone.steps = 0; mockReload.mockClear(); Socket.all = [];
  global.WebSocket = Socket as unknown as typeof WebSocket;
  const Root = require('../app/_layout').default;
  require('../app/(tabs)/_layout');
  ui.render(<Root />);
  await ui.act(settle);
}
async function openSettings() {
  const Settings = require('../app/(tabs)/settings').default;
  ui.render(<Settings />);
  await ui.act(settle);
}
const appIsDrawn = () => require('expo-router').__mock.stackRoot.mock.calls.length > 0;

beforeEach(() => {
  jest.useFakeTimers();
  for (const store of [mockPhone.files, mockPhone.dirs, mockPhone.keys, mockPhone.settings, mockPhone.stuckKeys]) store.clear();
  mockPhone.end = null; mockPhone.unreadable = false; mockPhone.unlisted = false; mockPhone.documents = 'file:///documents/';
  mockHideSplash.mockClear();
  seed(account); seed(other);
});
afterEach(() => ui?.cleanup());

test('a start with the marker only deletes, then restarts, and the next start is unpaired', async () => {
  mockPhone.files.set(MARKER, '');
  await start();
  expectOnlyTheRest();
  expect(mockReload).toHaveBeenCalledTimes(1);
  expect(ui.screen.getByText('Signing out')).toBeTruthy();
  expect(mockHideSplash).toHaveBeenCalled();
  expect(appIsDrawn()).toBe(false);
  expect(mockPhone.log.filter((entry) => !entry.includes('delete')).sort()).toEqual([
    // What importing the two layouts reads: the settings of the phone and which question cards were seen.
    'setting read ' + SETTINGS_KEY, 'setting read pentacle-mobile:question-card:v1:assistant',
    // Reading back proves the deletion.
    ...[ADDRESS, DURABLE, OLDER].map((key) => 'key read ' + key),
    ...['file:///app/Library/Caches/', 'file:///app/tmp/'].flatMap((folder) => ['look ' + folder, 'list ' + folder]), 'settings list',
    'notifications dismiss', 'notification tap forget',
  ].sort());
  const deletions = mockPhone.log.filter((entry) => entry.includes('delete'));
  expect(deletions.slice(0, 3)).toEqual([ADDRESS, DURABLE, OLDER].map((key) => 'key delete ' + key));
  expect(deletions.at(-1)).toBe('delete ' + MARKER);
  expect(mockPhone.log.at(-1)).toBe('delete ' + MARKER);

  await start();
  expect(appIsDrawn()).toBe(true);
  expect(mockPhone.log.filter((entry) => entry.includes('delete'))).toEqual([]);
  expect(mockReload).not.toHaveBeenCalled();
  await openSettings();
  expect(ui.screen.getByText('Pentacle settings are unavailable until this device is enrolled.')).toBeTruthy();
  expect(require('../src/services/userPreferences').getUserPreference('showToolActions')).toBe(true);
});

describe('the app can end or fail at every step', () => {
  // Counted once on a run that finishes.
  const steps = async () => { mockPhone.files.set(MARKER, ''); mockPhone.steps = 0; await finish(); return mockPhone.steps; };
  const again = () => { jest.resetModules(); mockPhone.end = null; mockPhone.steps = 0; mockReload.mockClear(); };

  test.each(['before', 'after', 'error'] as const)('%s', async (how) => {
    jest.resetModules();
    const count = await steps();
    expect(count).toBeGreaterThan(12);
    for (let step = 0; step < count; step++) {
      again();
      seed(account);
      mockPhone.files.set(MARKER, '');
      mockPhone.end = { step, how };
      void finish();
      await settle();
      const last = how === 'after' && step === count - 1;
      expect([step, mockReload.mock.calls.length]).toEqual([step, 0]);
      if (kept().length) expect([step, mockPhone.files.has(MARKER)]).toEqual([step, true]);
      expect([step, mockPhone.files.has(MARKER)]).toEqual([step, !last]);
      if (how === 'error') expect((require('../src/services/signOut') as typeof import('../src/services/signOut')).signOutPhase()).toBe('failed');
      if (last) continue;
      again();
      await finish();
      expectOnlyTheRest();
      expect(mockReload).toHaveBeenCalledTimes(1);
    }
  });

  test.each([ADDRESS, DURABLE, OLDER])('a deletion of %s that answers without deleting is no success', async (key) => {
    jest.resetModules();
    mockPhone.files.set(MARKER, '');
    mockPhone.stuckKeys.add(key);
    await finish();
    expect(mockPhone.files.has(MARKER)).toBe(true);
    expect(mockPhone.keys.has(key)).toBe(true);
    // The credential goes first: nothing else was touched.
    expect(kept()).toEqual(expect.arrayContaining([...Object.keys(account.files), ...Object.keys(account.settings)]));
    expect(mockReload).not.toHaveBeenCalled();
    mockPhone.stuckKeys.clear(); again();
    await finish();
    expectOnlyTheRest();
  });

  test('a listed folder that is missing is no failure', async () => {
    jest.resetModules();
    for (const path of [...mockPhone.files.keys()]) if (!(path in other.files)) mockPhone.files.delete(path);
    mockPhone.files.set(MARKER, '');
    mockReload.mockClear();
    await finish();
    expectOnlyTheRest();
    expect(mockReload).toHaveBeenCalledTimes(1);
  });
});

test('an unfinished deletion says so, allows no pairing and finishes on Try again', async () => {
  mockPhone.files.set(MARKER, '');
  mockPhone.stuckKeys.add(DURABLE);
  await start();
  expect(ui.screen.getByText('Signing out is not finished.')).toBeTruthy();
  expect(mockHideSplash).toHaveBeenCalled();
  expect(appIsDrawn()).toBe(false);
  await withTokenHook(async (hook) => {
    await expect(hook.setToken('new credential')).rejects.toThrow();
    await expect(hook.setWsUrl('ws://new.example/ws')).rejects.toThrow();
  });
  expect(mockPhone.keys.get(DURABLE)).toBe('credential');
  await start();
  mockPhone.stuckKeys.clear();
  ui.fireEvent.press(ui.screen.getByText('Try again'));
  await ui.act(settle);
  expectOnlyTheRest();
  expect(mockReload).toHaveBeenCalledTimes(1);
});
async function withTokenHook(use: (hook: ReturnType<typeof import('../src/hooks/usePentacleToken').default>) => Promise<void>) {
  const useToken = require('../src/hooks/usePentacleToken').default as typeof import('../src/hooks/usePentacleToken').default;
  let hook!: ReturnType<typeof useToken>;
  const Probe = () => { hook = useToken(); return null; };
  ui.render(<Probe />);
  await ui.act(settle);
  await use(hook);
}

describe('nobody can tell whether the marker is there', () => {
  const notFinished = () => {
    expect(ui.screen.getByText('Signing out is not finished.')).toBeTruthy();
    expect(appIsDrawn()).toBe(false);
    expect(Socket.all).toEqual([]);
    expect(kept()).toEqual(all);
    expect(mockReload).not.toHaveBeenCalled();
    expect(mockPhone.log.filter((entry) => !entry.startsWith('setting read '))).toEqual([]);
  };

  test.each([['there', true], ['absent', false]])('a start waits and Try again asks anew: %s', async (_name, marked) => {
    if (marked) mockPhone.files.set(MARKER, '');
    mockPhone.unlisted = true;
    await start();
    notFinished();
    expect(mockHideSplash).toHaveBeenCalled();
    ui.fireEvent.press(ui.screen.getByText('Try again'));
    await ui.act(settle);
    notFinished();

    mockPhone.unlisted = false;
    ui.fireEvent.press(ui.screen.getByText('Try again'));
    await ui.act(settle);
    expect(mockReload).toHaveBeenCalledTimes(1);
    if (marked) return expectOnlyTheRest();
    expect(kept()).toEqual(all);
    expect(mockPhone.log.filter((entry) => entry.includes('delete'))).toEqual([]);
    await start();
    expect(appIsDrawn()).toBe(true);
  });

  test('right after the tap: the app restarts, and with the marker proved absent it starts signed in', async () => {
    await start();
    const { signOut } = require('../src/services/signOut') as typeof import('../src/services/signOut');
    const drop = jest.fn();
    mockPhone.unlisted = true;
    ui.act(() => { expect(signOut(drop)).toBe(true); });
    await ui.act(settle);
    expect(drop).toHaveBeenCalledTimes(1);
    expect(mockReload).toHaveBeenCalledTimes(1);
    expect(mockPhone.files.has(MARKER)).toBe(false);

    mockPhone.unlisted = false;
    await start();
    expect(appIsDrawn()).toBe(true);
    await openSettings();
    expect(ui.screen.getByTestId('settings-sign-out')).toBeTruthy();
    await withTokenHook(async (hook) => { expect(hook.token).toBe('credential'); });
    expect(kept()).toEqual(all);
    expect(mockPhone.log.filter((entry) => entry.includes('delete'))).toEqual([]);
    expect(mockReload).not.toHaveBeenCalled();
  });

  test('no credential or address is loaded or stored', async () => {
    mockPhone.unlisted = true;
    await start();
    await withTokenHook(async (hook) => {
      expect(hook.token).toBeNull();
      await expect(hook.setToken('new credential')).rejects.toThrow();
      await expect(hook.setWsUrl('ws://new.example/ws')).rejects.toThrow();
    });
    expect(mockPhone.log.filter((entry) => entry.startsWith('key '))).toEqual([]);
    expect(kept()).toEqual(all);
  });

  test('the deletion ends only when the marker is proved absent', async () => {
    jest.resetModules();
    mockPhone.files.set(MARKER, ''); mockPhone.unlisted = true; mockReload.mockClear();
    const { finishSignOut, retrySignOut, signOutPhase } = require('../src/services/signOut') as typeof import('../src/services/signOut');
    await finishSignOut();
    expect(signOutPhase()).toBe('failed');
    expect(mockReload).not.toHaveBeenCalled();
    mockPhone.unlisted = false;
    retrySignOut();
    await settle();
    expect(mockReload).toHaveBeenCalledTimes(1);
    expectOnlyTheRest();
  });

  test('a platform without a documents folder has no marker', () => {
    jest.resetModules();
    mockPhone.documents = null; mockPhone.unlisted = true;
    expect((require('../src/services/signOut') as typeof import('../src/services/signOut')).signOutMarker()).toBe('absent');
  });
});

test('a file from Files whose import was interrupted goes, the original stays', async () => {
  const copy = 'file:///app/tmp/org.example-Inbox/scan.png';
  mockPhone.files.delete(copy);
  mockPhone.pick = () => { mockPhone.files.set(copy, 'x'); return { uri: copy }; };
  jest.resetModules();
  // The app ends in the first look at the copy, before anything releases it.
  mockPhone.steps = 0; mockPhone.end = { step: 0, how: 'before' };
  void (require('../src/services/imageCapture') as typeof import('../src/services/imageCapture')).pickImageFromFiles('offered');
  await settle();
  expect([mockPhone.steps, mockPhone.files.has(copy)]).toEqual([1, true]);
  mockPhone.end = null;
  mockPhone.files.set(MARKER, '');
  await start();
  expectOnlyTheRest();
});

test('a deletion that never answers asks to be closed after twenty seconds and is not started twice', async () => {
  mockPhone.files.set(MARKER, '');
  mockPhone.end = { step: 4, how: 'before' };
  await start();
  const log = [...mockPhone.log];
  await ui.act(async () => { jest.advanceTimersByTime(19_999); await settle(); });
  expect(ui.screen.getByText('Signing out')).toBeTruthy();
  await ui.act(async () => { jest.advanceTimersByTime(1); await settle(); });
  expect(ui.screen.getByText('Close Pentacle and open it again.')).toBeTruthy();
  expect(ui.screen.queryByText('Try again')).toBeNull();
  await ui.act(async () => { jest.advanceTimersByTime(60_000); await settle(); });
  expect([mockPhone.log, mockPhone.steps]).toEqual([log, 5]);
  expect(mockPhone.files.has(MARKER)).toBe(true);
  expect(mockReload).not.toHaveBeenCalled();
  mockPhone.end = null;
  await start();
  expectOnlyTheRest();
});

test('an app that is still alive five seconds later asks to be closed', async () => {
  mockPhone.files.set(MARKER, '');
  await start();
  await ui.act(async () => { jest.advanceTimersByTime(4999); });
  expect(ui.screen.getByText('Signing out')).toBeTruthy();
  await ui.act(async () => { jest.advanceTimersByTime(1); });
  expect(ui.screen.getByText('Close Pentacle and open it again.')).toBeTruthy();
});

test('the tap covers the whole app at once', async () => {
  await start();
  expect(appIsDrawn()).toBe(true);
  const { signOut } = require('../src/services/signOut') as typeof import('../src/services/signOut');
  ui.act(() => { expect(signOut(() => undefined)).toBe(true); });
  expect(ui.screen.getByText('Signing out')).toBeTruthy();
  expect(ui.screen.queryByText('Enroll Device')).toBeNull();
  await ui.act(settle);
  // Only the next start deletes.
  expect(kept()).toEqual(all);
  await ui.act(async () => { jest.advanceTimersByTime(5000); });
  expect(ui.screen.getByText('Close Pentacle and open it again.')).toBeTruthy();
});

test('data of a new pairing is never deleted by the finished sign-out', async () => {
  mockPhone.files.set(MARKER, '');
  await start();
  expectOnlyTheRest();
  await start();
  await withTokenHook(async (hook) => {
    await ui.act(async () => { await hook.setWsUrl('ws://enrolled.example/ws'); await hook.setToken('credential'); });
    expect(mockPhone.keys.get(DURABLE)).toBe('credential');
  });
  seed({ ...account, keys: {} as typeof account.keys });
  await start();
  await openSettings();
  expect(kept()).toEqual(all.filter((key) => key !== OLDER));
  expect(mockReload).not.toHaveBeenCalled();
  expect(ui.screen.getByTestId('settings-sign-out')).toBeTruthy();
});

describe('without the marker nothing is deleted', () => {
  const unchanged = () => {
    expect(kept().filter((key) => !(key in account.keys))).toEqual(all.filter((key) => !(key in account.keys)));
    expect(mockReload).not.toHaveBeenCalled();
    expect(appIsDrawn()).toBe(true);
  };
  test('credential missing', async () => {
    mockPhone.keys.clear();
    await start(); await openSettings();
    unchanged();
  });
  test('credential unreadable', async () => {
    mockPhone.unreadable = true;
    await start(); await openSettings();
    unchanged();
    expect(mockPhone.keys.get(DURABLE)).toBe('credential');
  });
  test.each([
    ['the service closes with 1008', (socket: Socket) => socket.onclose?.({ code: 1008, reason: 'credential revoked', wasClean: true })],
    ['the service refuses the greeting', (socket: Socket) => {
      socket.onmessage?.({ data: JSON.stringify({ type: 'auth.error', error: 'operator_auth_failed', error_code: 'operator_auth_failed' }) });
      socket.onclose?.({ code: 1008, reason: 'operator_auth_failed', wasClean: true });
    }],
  ])('%s', async (_name, refuse) => {
    await start(); await openSettings();
    await ui.act(async () => { jest.advanceTimersByTime(0); await settle(); });
    const socket = Socket.all.at(-1)!;
    expect(socket).toBeTruthy();
    await ui.act(async () => { socket.readyState = 1; socket.onopen?.(); refuse(socket); await settle(); });
    await ui.act(async () => { jest.advanceTimersByTime(10_000); await settle(); });
    unchanged();
    expect(mockPhone.keys.get(DURABLE)).toBe('credential');
  });
});
