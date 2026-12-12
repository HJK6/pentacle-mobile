import React from 'react';
import { Text, TextInput, View } from 'react-native';
import { Stack, Tabs, router, useLocalSearchParams } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import ThemeBoundary from '../../src/components/ThemeBoundary';
import { cosmic, getActiveTheme, registerTheme, setActiveTheme, themedStyles, type ThemeDefinition } from '../../constants/themes';
import { Tokens } from '../../constants/Colors';
import { setDraft, useComposerDraft } from '../../src/services/composerDrafts';
import { __resetUserPreferencesForTests, setUserPreference } from '../../src/services/userPreferences';

jest.mock('expo-status-bar', () => ({ setStatusBarStyle: jest.fn() }));

const testTheme: ThemeDefinition = {
  ...cosmic,
  name: 'remount-test',
  label: 'Remount test',
  palette: { ...cosmic.palette, ink: '#123456', green: '#00aa00' },
};

const styles = themedStyles(() => ({ root: { flex: 1, backgroundColor: Tokens.palette.ink }, row: { color: Tokens.palette.green } }));
const MemoRow = React.memo(function MemoRow() {
  return <Text testID="memo-row" style={styles.row}>row</Text>;
});
let chatMounts = 0;

function RootLayout() {
  return (
    <ThemeBoundary>
      <Stack screenOptions={{ headerShown: false }} />
    </ThemeBoundary>
  );
}

function ChatScreen() {
  const { streamId } = useLocalSearchParams<{ streamId: string }>();
  const [draft] = useComposerDraft(streamId);
  React.useEffect(() => { chatMounts += 1; }, []);
  return (
    <View style={styles.root} testID="chat-screen">
      <Text>Chat {streamId}</Text>
      <TextInput testID="chat-draft" value={draft} onChangeText={(text) => setDraft(streamId, text)} />
    </View>
  );
}

function SettingsScreen() {
  return (
    <View style={styles.root} testID="settings-screen">
      <Text testID="settings-ink">{String(styles.root.backgroundColor)}</Text>
      <MemoRow />
    </View>
  );
}

let unregister: () => void;
beforeEach(() => {
  unregister = registerTheme(testTheme);
  __resetUserPreferencesForTests();
  chatMounts = 0;
});
afterEach(() => unregister());

let app: ReturnType<typeof renderRouter>;

function renderApp() {
  app = renderRouter(
    {
      _layout: RootLayout,
      '(tabs)/_layout': () => <Tabs screenOptions={{ headerShown: false }} />,
      '(tabs)/index': () => <Text>Chats</Text>,
      '(tabs)/settings': SettingsScreen,
      'pentacle/session/[streamId]': ChatScreen,
    },
    { initialUrl: '/' },
  );
  // A chat is open with a draft, then Settings is opened above it.
  act(() => router.push('/pentacle/session/abc'));
  fireEvent.changeText(screen.getByTestId('chat-draft'), 'half-written reply');
  act(() => router.push('/settings'));
  expect(screen.getByTestId('settings-screen')).toBeTruthy();
}

// Walks back until the chat shows, recording every path on the way.
function backToChat() {
  const trail: string[] = [];
  for (let i = 0; i < 3 && !screen.queryByTestId('chat-screen'); i += 1) {
    act(() => router.back());
    trail.push(app.getPathname());
  }
  return trail;
}

test('without a switch, back from Settings walks the tab history and then reaches the chat', () => {
  renderApp();
  expect(backToChat()).toEqual(['/', '/pentacle/session/abc']);
});

test('a theme switch made on Settings keeps the user there, keeps back navigation and the open chat draft', async () => {
  renderApp();
  expect(screen.getByTestId('settings-ink')).toHaveTextContent(cosmic.palette.ink);
  expect(screen.getByTestId('memo-row')).toHaveStyle({ color: cosmic.palette.green });

  await act(async () => {
    await setUserPreference('theme', 'remount-test');
  });

  expect(getActiveTheme()).toBe(testTheme);
  expect(app.getPathname()).toBe('/settings');
  expect(screen.getByTestId('settings-ink')).toHaveTextContent('#123456');
  // A memoised row rendered before the switch shows the new colour.
  expect(screen.getByTestId('memo-row')).toHaveStyle({ color: '#00aa00' });
  // The tree re-mounted: the chat beneath Settings mounted a second time.
  expect(chatMounts).toBe(2);

  expect(backToChat()).toEqual(['/', '/pentacle/session/abc']);
  expect(screen.getByTestId('chat-draft').props.value).toBe('half-written reply');
});

test('the boundary sets the system colour scheme and status bar style from the theme', async () => {
  const { Appearance } = jest.requireActual('react-native') as typeof import('react-native');
  const style = (require('expo-status-bar') as typeof import('expo-status-bar')).setStatusBarStyle as jest.Mock;
  const scheme = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined);
  try {
    renderApp();
    expect(scheme).toHaveBeenLastCalledWith('dark');
    expect(style).toHaveBeenLastCalledWith('light');

    await act(async () => {
      await setUserPreference('theme', 'light');
    });

    expect(scheme).toHaveBeenLastCalledWith('light');
    expect(style).toHaveBeenLastCalledWith('dark');
  } finally {
    scheme.mockRestore();
  }
});

test('a theme applied before anything renders, as at hydration, sets the status bar at once', () => {
  const { Appearance } = jest.requireActual('react-native') as typeof import('react-native');
  const style = (require('expo-status-bar') as typeof import('expo-status-bar')).setStatusBarStyle as jest.Mock;
  const scheme = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined);
  style.mockClear();
  try {
    setActiveTheme('light');
    expect(scheme).toHaveBeenLastCalledWith('light');
    expect(style).toHaveBeenLastCalledWith('dark');
  } finally {
    setActiveTheme('cosmic');
    scheme.mockRestore();
  }
});

test('the boundary renders where the platform cannot set the colour scheme (react-native-web)', () => {
  const { Appearance } = jest.requireActual('react-native') as typeof import('react-native');
  const original = Appearance.setColorScheme;
  (Appearance as { setColorScheme?: unknown }).setColorScheme = undefined;
  try {
    expect(() => renderApp()).not.toThrow();
  } finally {
    Appearance.setColorScheme = original;
  }
});
