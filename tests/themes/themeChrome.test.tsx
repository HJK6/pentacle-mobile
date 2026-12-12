import fs from 'fs';
import path from 'path';
import React from 'react';
import { View } from 'react-native';
import { render } from '@testing-library/react-native';
import Starfield from '../../src/components/Starfield';
import { MACHINES } from '../../constants/Colors';
import { cosmic, light, ornamentStroke, reportViewerAccent, setActiveTheme } from '../../constants/themes';

afterEach(() => {
  setActiveTheme('cosmic');
});

test('Starfield draws stars only in themes that enable it', () => {
  expect(render(<Starfield />).UNSAFE_queryAllByType(View).length).toBeGreaterThan(40);
  setActiveTheme('light');
  expect(render(<Starfield />).toJSON()).toBeNull();
  setActiveTheme('dark');
  expect(render(<Starfield />).toJSON()).toBeNull();
});

test('the report viewer gets the Cosmic host accent in every theme', () => {
  setActiveTheme('light');
  expect(MACHINES.hostc.accent).toBe('#1a4fd0');
  expect(reportViewerAccent('hostc')).toBe(cosmic.machines.hostc);
  expect(reportViewerAccent(undefined)).toBe(cosmic.machines.Unknown);
});

test('every ReportViewerModal caller passes the pinned Cosmic accent', () => {
  const root = path.join(__dirname, '../..');
  const callers = ['app/(tabs)/chats.tsx', 'app/pentacle/session/[streamId].tsx'];
  const uses = callers.flatMap((file) => {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    return [...source.matchAll(/<ReportViewerModal[\s\S]*?\/>/g)].map((m) => m[0]);
  });
  expect(uses).toHaveLength(3);
  for (const use of uses) expect(use).toMatch(/accent=\{reportViewerAccent\(/);
});

test('every ReportViewerModal caller pins the Cosmic theme for the shared voice controls inside', () => {
  const root = path.join(__dirname, '../..');
  const callers = ['app/(tabs)/chats.tsx', 'app/pentacle/session/[streamId].tsx'];
  const sources = callers.map((file) => fs.readFileSync(path.join(root, file), 'utf8'));
  const viewers = sources.flatMap((source) => [...source.matchAll(/<ReportViewerModal\b/g)]).length;
  const pinned = sources.flatMap((source) => [...source.matchAll(/<PinnedTheme theme=\{cosmic\}>\s*<ReportViewerModal\b/g)]).length;
  expect(viewers).toBe(3);
  expect(pinned).toBe(viewers);
});

test('ornament strokes fade outside Cosmic and add no prop in Cosmic', () => {
  expect(ornamentStroke()).toEqual({});
  setActiveTheme('light');
  expect(ornamentStroke()).toEqual({ strokeOpacity: light.ornamentOpacity });
});
