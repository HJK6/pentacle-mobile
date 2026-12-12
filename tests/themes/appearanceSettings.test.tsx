import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { fireEvent } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import SettingsScreen from '../../app/(tabs)/settings';
import usePentacleToken from '../../src/hooks/usePentacleToken';
import useLimits from '../../src/hooks/useLimits';
import { usePentacleStreamActions, usePentacleStreamSelectorWhen } from '../../src/services/pentacleStream';
import {
  __resetUserPreferencesForTests,
  getUserPreference,
  USER_PREFERENCES_STORAGE_KEY,
} from '../../src/services/userPreferences';
import { Tokens } from '../../constants/Colors';
import { cosmic, getActiveTheme, registerTheme, themedStyles, type ThemeDefinition } from '../../constants/themes';

const mockStorage: Record<string, string> = {};


jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (key: string) => mockStorage[key] ?? null),
  setItem: jest.fn(async (key: string, value: string) => {
    mockStorage[key] = value;
  }),
}));
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('expo-router', () => require('../helpers/mocks/expoRouter').makeMock());
jest.mock('../../src/hooks/usePentacleToken', () => jest.fn());
jest.mock('../../src/hooks/useLimits', () => ({
  __esModule: true,
  default: jest.fn(),
  useLimitsHealth: jest.fn(),
}));
jest.mock('../../src/services/pentacleStream', () => ({
  usePentacleStreamActions: jest.fn(),
  useConsentEnrollmentReady: () => false,
  usePentacleStreamSelectorWhen: jest.fn(),
}));

const mockAsyncStorage = AsyncStorage as jest.Mocked<typeof AsyncStorage>;

beforeEach(() => {
  Object.keys(mockStorage).forEach((key) => delete mockStorage[key]);
  mockAsyncStorage.getItem.mockClear();
  mockAsyncStorage.setItem.mockClear();
  mockAsyncStorage.getItem.mockImplementation(async (key: string) => mockStorage[key] ?? null);
  mockAsyncStorage.setItem.mockImplementation(async (key: string, value: string) => {
    mockStorage[key] = value;
  });
  __resetUserPreferencesForTests();
  (usePentacleToken as jest.Mock).mockReturnValue({ isReady: true, token: 'test', clearToken: jest.fn() });
  (useLimits as jest.Mock).mockReturnValue([
    { id: 'claude', label: 'Claude', pct: 21, resets_at_iso: null, resets_text: 'Sunday' },
    { id: 'fable', label: 'Fable', pct: 31, resets_at_iso: null, resets_text: 'Sunday' },
    { id: 'codex', label: 'Codex', pct: 34, resets_at_iso: null, resets_text: 'Saturday' },
  ]);
  (usePentacleStreamActions as jest.Mock).mockReturnValue({ reconnect: jest.fn() });
  (usePentacleStreamSelectorWhen as jest.Mock).mockReturnValue([{
    host: 'hostc',
    title: 'hostc',
    online: true,
    sessionCount: 1,
    statusLabel: 'Online',
    stats: { ok: true, cpuPct: 10, memPct: 20, diskPct: 30, diskFreeGb: 40, load: '1.0', uptime: 'up 1 day, 1 user' },
  }]);
});


afterEach(() => {
  __resetUserPreferencesForTests();
});

async function renderHydratedSettings() {
  render(<SettingsScreen />);
  await act(async () => {});
}

test('Appearance shows one chip per registered theme with the active one selected', async () => {
  await renderHydratedSettings();

  expect(screen.getByText('Appearance')).toBeTruthy();
  const chips = screen.getAllByRole('radio').filter((chip) => String(chip.props.testID).startsWith('appearance-'));
  expect(chips.map((chip) => chip.props.testID)).toEqual(['appearance-cosmic', 'appearance-dark', 'appearance-light']);
  expect(screen.getByText('Cosmic')).toBeTruthy();
  expect(screen.getByTestId('appearance-cosmic')).toBeSelected();
  expect(screen.getByTestId('appearance-light')).not.toBeSelected();
});

test('pressing a chip switches the theme at once and persists it', async () => {
  await renderHydratedSettings();

  await act(async () => {
    fireEvent.press(screen.getByTestId('appearance-light'));
  });

  expect(getActiveTheme().name).toBe('light');
  expect(getUserPreference('theme')).toBe('light');
  expect(screen.getByTestId('appearance-light')).toBeSelected();
  expect(screen.getByTestId('appearance-cosmic')).not.toBeSelected();
  await waitFor(() => expect(JSON.parse(mockStorage[USER_PREFERENCES_STORAGE_KEY]).theme).toBe('light'));
});

test('a fourth theme needs only a definition: it gets a chip and themed styles read it', async () => {
  const ocean: ThemeDefinition = { ...cosmic, name: 'ocean', label: 'Ocean', palette: { ...cosmic.palette, ink: '#0a1f33' } };
  const styles = themedStyles(() => ({ screen: { backgroundColor: Tokens.palette.ink } }));
  const unregister = registerTheme(ocean);
  try {
    await renderHydratedSettings();
    expect(screen.getByText('Ocean')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByTestId('appearance-ocean'));
    });

    expect(getActiveTheme()).toBe(ocean);
    expect(styles.screen.backgroundColor).toBe('#0a1f33');
  } finally {
    unregister();
  }
});
