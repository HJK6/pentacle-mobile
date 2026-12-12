import React, { useEffect, useRef } from 'react';
import { Appearance } from 'react-native';
import { setStatusBarStyle } from 'expo-status-bar';
import { DarkTheme, DefaultTheme, ThemeProvider, type NavigationState } from '@react-navigation/native';
import { useNavigationContainerRef } from 'expo-router';
import { Colors } from '../../constants/Colors';
import { getActiveTheme, subscribeTheme, useActiveTheme, type ThemeDefinition } from '../../constants/themes';

// Built per render so the navigator takes the active theme's colours.
export function navigationTheme(theme: ThemeDefinition) {
  const base = theme.scheme === 'light' ? DefaultTheme : DarkTheme;
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: Colors.primary,
      background: Colors.background,
      card: Colors.surface,
      text: Colors.text,
      border: Colors.border,
    },
  };
}

// The status bar, alerts, keyboards and native switches follow the theme's scheme.
// react-native-web has no setColorScheme.
function applySystemChrome(theme: ThemeDefinition) {
  Appearance.setColorScheme?.(theme.scheme);
  setStatusBarStyle(theme.scheme === 'light' ? 'dark' : 'light');
}

// Applied when the theme changes, before anything renders with it: a stored
// theme applied at hydration has its status bar before the first screen paints.
subscribeTheme(() => applySystemChrome(getActiveTheme()));

/**
 * Keyed by the active theme: a switch re-mounts everything inside, so every
 * themed style and colour is read again. Stream, voice and drafts are module
 * singletons and survive. Nested navigators drop their state when they
 * unmount, so the navigation state is taken before the switch and restored
 * once the new tree has mounted.
 */
export default function ThemeBoundary({ children }: { children: React.ReactNode }) {
  const theme = useActiveTheme();
  const navigation = useNavigationContainerRef();
  const pending = useRef<NavigationState | undefined>(undefined);

  useEffect(() => subscribeTheme(() => {
    pending.current = navigation.isReady() ? navigation.getRootState() : undefined;
  }), [navigation]);

  useEffect(() => {
    applySystemChrome(theme);
  }, [theme]);

  useEffect(() => {
    const state = pending.current;
    pending.current = undefined;
    if (state && navigation.isReady()) navigation.resetRoot(state);
  }, [navigation, theme.name]);

  return (
    <ThemeProvider key={theme.name} value={navigationTheme(theme)}>
      {children}
    </ThemeProvider>
  );
}
