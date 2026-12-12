import React from 'react';
import { StyleSheet } from 'react-native';
import { Colors, MACHINES, SEV, STATUS, Tokens } from '../../constants/Colors';
import {
  cosmic,
  getActiveTheme,
  registerTheme,
  setActiveTheme,
  themedStyles,
  type ThemeDefinition,
} from '../../constants/themes';

const other: ThemeDefinition = {
  ...cosmic,
  name: 'runtime-test',
  label: 'Runtime test',
  palette: { ...cosmic.palette, ink: '#101010', green: '#00aa00' },
  status: { ...cosmic.status, working: '#00aa00' },
  severity: { ...cosmic.severity, critical: '#aa0000' },
  machines: { ...cosmic.machines, hosta: '#0000aa' },
  legacy: { ...cosmic.legacy, primary: '#00bb00' },
};

let unregister: () => void;
beforeEach(() => {
  unregister = registerTheme(other);
  setActiveTheme('cosmic');
});
afterEach(() => unregister());

test('token objects and kept references read the active theme', () => {
  const palette = Tokens.palette;
  const machine = MACHINES.hosta;
  expect(palette.ink).toBe('#080b0a');

  setActiveTheme('runtime-test');

  expect(Tokens.palette.ink).toBe('#101010');
  expect(palette.green).toBe('#00aa00');
  expect(machine.accent).toBe('#0000aa');
  expect(MACHINES.hosta.kind).toBe('djinni');
  expect(STATUS.working).toBe('#00aa00');
  expect(STATUS.WORKING).toBe('#00aa00');
  expect(SEV.CRITICAL).toBe('#aa0000');
  expect(Colors.primary).toBe('#00bb00');
});

test('token objects stay enumerable with their non-colour fields', () => {
  expect(Object.keys(MACHINES)).toEqual(['hosta', 'hostb', 'hostc', 'hostd', 'hoste', 'Unknown']);
  expect(Object.keys(Tokens.palette)).toEqual(Object.keys(cosmic.palette));
  expect({ ...STATUS }).toEqual(expect.objectContaining({ idle: '#ffb53d', IDLE: '#ffb53d' }));
  expect(MACHINES.Unknown.epithet).toBe('unknown host');
});

test('unknown theme names fall back to Cosmic', () => {
  expect(setActiveTheme('no-such-theme')).toBe(cosmic);
  expect(getActiveTheme()).toBe(cosmic);
});

test('themedStyles resolves per theme, builds each theme once and behaves like a stylesheet', () => {
  const factory = jest.fn(() => ({ row: { backgroundColor: Tokens.palette.ink, padding: 4 }, label: { color: Tokens.palette.green } }));
  const styles = themedStyles(factory);
  expect(factory).not.toHaveBeenCalled();

  expect(styles.row.backgroundColor).toBe('#080b0a');
  expect(styles.label.color).toBe('#3dff66');
  setActiveTheme('runtime-test');
  expect(styles.row.backgroundColor).toBe('#101010');
  expect(styles.label.color).toBe('#00aa00');
  setActiveTheme('cosmic');
  expect(styles.row.backgroundColor).toBe('#080b0a');
  setActiveTheme('runtime-test');
  void styles.row;
  expect(factory).toHaveBeenCalledTimes(2);

  expect(Object.keys(styles)).toEqual(['row', 'label']);
  expect('row' in styles).toBe(true);
  expect({ ...styles }.row).toEqual({ backgroundColor: '#101010', padding: 4 });
  expect(StyleSheet.flatten([styles.row, styles.label])).toEqual({ backgroundColor: '#101010', padding: 4, color: '#00aa00' });
});
