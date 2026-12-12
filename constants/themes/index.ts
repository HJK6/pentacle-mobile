import { createContext, createElement, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { cosmic } from './cosmic';
import { dark } from './dark';
import { light } from './light';
import type { LegacyColorKey, MachineName, SeverityKey, StatusKey, ThemeDefinition, ThemeName, ThemePalette } from './types';

export * from './types';
export { Fonts, SCREEN_PAD, Spacing, TOP_INSET, TypeScale } from './shared';
export { cosmic, dark, light };

// Registry in display order. Adding a theme is adding its definition here.
const registry: ThemeDefinition[] = [cosmic, dark, light];

export const DEFAULT_THEME_NAME = cosmic.name;

let active: ThemeDefinition = cosmic;
const listeners = new Set<() => void>();

export function listThemes(): readonly ThemeDefinition[] {
  return registry;
}

export function findTheme(name: unknown): ThemeDefinition | undefined {
  return registry.find((theme) => theme.name === name);
}

export function themeByName(name: ThemeName): ThemeDefinition {
  return findTheme(name) ?? cosmic;
}

/** Adds a definition to the registry (tests register extra themes through this). */
export function registerTheme(theme: ThemeDefinition): () => void {
  const index = registry.findIndex((entry) => entry.name === theme.name);
  if (index >= 0) registry[index] = theme;
  else registry.push(theme);
  return () => {
    const at = registry.indexOf(theme);
    if (at >= 0) registry.splice(at, 1);
    if (active === theme) setActiveTheme(DEFAULT_THEME_NAME);
  };
}

export function getActiveTheme(): ThemeDefinition {
  return active;
}

/** Unknown names fall back to Cosmic. Listeners run only when the theme changes. */
export function setActiveTheme(name: unknown): ThemeDefinition {
  const next = findTheme(name) ?? cosmic;
  if (next !== active) {
    active = next;
    listeners.forEach((listener) => listener());
  }
  return active;
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * ReportViewerModal keeps its Cosmic surfaces in every theme (it is not themed),
 * so its callers pass the Cosmic host accent, which stays legible on that ground.
 */
export function reportViewerAccent(machine: MachineName | undefined): string {
  return cosmic.machines[machine ?? 'Unknown'];
}

export function useActiveTheme(): ThemeDefinition {
  return useSyncExternalStore(subscribeTheme, getActiveTheme, getActiveTheme);
}

/**
 * Stroke props that fade ornaments by the theme's ornamentOpacity. Cosmic draws
 * them at full opacity and gets no prop, so its render tree is unchanged.
 */
export function ornamentStroke(): { strokeOpacity?: number } {
  const { ornamentOpacity } = active;
  return ornamentOpacity === 1 ? {} : { strokeOpacity: ornamentOpacity };
}

const PinnedThemeContext = createContext<ThemeDefinition | null>(null);

/** Shared controls inside draw with `theme` (read through `useHostTheme`), whatever theme is active. */
export function PinnedTheme({ theme, children }: { theme: ThemeDefinition; children: ReactNode }) {
  return createElement(PinnedThemeContext.Provider, { value: theme }, children);
}

/** The theme its host pins, else the active theme. */
export function useHostTheme(): ThemeDefinition {
  const pinned = useContext(PinnedThemeContext);
  const current = useActiveTheme();
  return pinned ?? current;
}

const resolveFor = Symbol('resolveFor');

/** What a `themedValue` or `themedStyles` object resolves to under `theme`. */
export function themedFor<T extends object>(value: T, theme: ThemeDefinition): T {
  const resolve = (value as Record<symbol, unknown>)[resolveFor];
  return typeof resolve === 'function' ? resolve(theme) : value;
}

/**
 * A stable object whose properties resolve to `factory(activeTheme)`, built
 * once per theme. Keys enumerate and spread like the resolved object.
 */
export function themedValue<T extends object>(factory: (theme: ThemeDefinition) => T): T {
  const cache = new WeakMap<ThemeDefinition, T>();
  const resolve = (theme: ThemeDefinition = active) => {
    let value = cache.get(theme);
    if (!value) {
      value = factory(theme);
      cache.set(theme, value);
    }
    return value;
  };
  return new Proxy({} as T, {
    get: (_target, key) => (key === resolveFor ? resolve : Reflect.get(resolve(), key)),
    has: (_target, key) => Reflect.has(resolve(), key),
    ownKeys: () => Reflect.ownKeys(resolve()),
    getOwnPropertyDescriptor: (_target, key) => {
      const descriptor = Reflect.getOwnPropertyDescriptor(resolve(), key);
      return descriptor ? { ...descriptor, configurable: true } : undefined;
    },
  });
}

/** `StyleSheet.create` for module-level styles that read theme tokens. */
export function themedStyles<T extends StyleSheet.NamedStyles<T> | StyleSheet.NamedStyles<any>>(
  factory: (theme: ThemeDefinition) => T & StyleSheet.NamedStyles<any>,
): T {
  return themedValue((theme) => StyleSheet.create(factory(theme)));
}

function liveRecord<K extends string>(keys: readonly K[], read: (key: K) => string): Record<K, string> {
  const record = {} as Record<K, string>;
  for (const key of keys) {
    Object.defineProperty(record, key, { enumerable: true, get: () => read(key) });
  }
  return record;
}

const keysOf = <T extends object>(value: T) => Object.keys(value) as Array<keyof T & string>;

/** Live views of the active theme; a kept reference stays current after a switch. */
export const livePalette: ThemePalette = liveRecord(keysOf(cosmic.palette), (key) => active.palette[key]);

const statusKeys = keysOf(cosmic.status);
export const liveStatus = liveRecord(
  [...statusKeys, ...statusKeys.map((key) => key.toUpperCase() as Uppercase<StatusKey>)],
  (key) => active.status[key.toLowerCase() as StatusKey],
);

const severityKeys = keysOf(cosmic.severity);
export const liveSeverity = liveRecord(
  [...severityKeys, ...severityKeys.map((key) => key.toUpperCase() as Uppercase<SeverityKey>)],
  (key) => active.severity[key.toLowerCase() as SeverityKey],
);

export const liveMachineAccents: Record<MachineName, string> = liveRecord(
  keysOf(cosmic.machines),
  (key) => active.machines[key],
);

export const liveLegacyColors: Record<LegacyColorKey, string> = liveRecord(
  keysOf(cosmic.legacy),
  (key) => active.legacy[key],
);
