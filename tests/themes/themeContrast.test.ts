import fs from 'fs';
import path from 'path';
import { cosmic, listThemes, type ThemeDefinition } from '../../constants/themes';

const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;

function luminance(hex: string) {
  const n = parseInt(hex.slice(1, 7), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(foreground: string, background: string) {
  const [high, low] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

function foregrounds(theme: ThemeDefinition) {
  const { palette } = theme;
  return {
    text: palette.text, dim: palette.dim, muted: palette.muted, green: palette.green,
    amber: palette.amber, yellow: palette.yellow, red: palette.red,
    ...Object.fromEntries(Object.entries(theme.status).map(([key, value]) => [`status.${key}`, value])),
    ...Object.fromEntries(Object.entries(theme.severity).map(([key, value]) => [`severity.${key}`, value])),
    ...Object.fromEntries(Object.entries(theme.machines).map(([key, value]) => [`machines.${key}`, value])),
  } as Record<string, string>;
}

const GROUNDS = ['ink', 'panel', 'panelAlt', 'codePanel'] as const;

// Cosmic is documented, not changed: its mage accent measures about 3.5:1 today.
const COSMIC_ACCEPTED: Record<string, number> = { 'machines.hostc': 3.4 };

test.each(listThemes().map((theme) => [theme.name, theme] as const))('%s meets the contrast floor (WCAG)', (_name, theme) => {
  const failures: string[] = [];
  for (const [name, colour] of Object.entries(foregrounds(theme))) {
    const floor = theme === cosmic && COSMIC_ACCEPTED[name] ? COSMIC_ACCEPTED[name] : 4.5;
    for (const ground of GROUNDS) {
      const ratio = contrast(colour, theme.palette[ground]);
      if (ratio < floor) failures.push(`${name} on ${ground}: ${ratio.toFixed(2)}`);
    }
  }
  for (const ground of GROUNDS) {
    const ratio = contrast(theme.palette.faint, theme.palette[ground]);
    if (ratio < 3) failures.push(`faint on ${ground}: ${ratio.toFixed(2)}`);
  }
  const onAccent = contrast(theme.palette.onAccent, theme.palette.green);
  if (onAccent < 4.5) failures.push(`onAccent on green: ${onAccent.toFixed(2)}`);
  expect(failures).toEqual([]);
});

test('Cosmic keeps its documented mage accent ratio', () => {
  expect(contrast(cosmic.machines.hostc, cosmic.palette.ink)).toBeCloseTo(3.5, 0);
});

// The native message text module only parses six- or eight-digit hex run colours.
const SESSION = path.join(__dirname, '../../app/pentacle/session/[streamId].tsx');
const MESSAGE_STYLES = ['assistantText', 'userText', 'commandOutput', 'commandTitle', 'answerValue', 'answerHeader',
  'answerNote', 'answerBulletRow', 'preformattedLineText', 'mdStrong', 'mdEm', 'mdCode', 'mdLink'];

function messageRunTokens() {
  const source = fs.readFileSync(SESSION, 'utf8');
  const localPalette = source.slice(source.indexOf('const P = themedValue('), source.indexOf('}));', source.indexOf('const P = themedValue(')));
  const aliases = Object.fromEntries([...localPalette.matchAll(/^\s+(\w+): Tokens\.palette\.(\w+),$/gm)].map((m) => [m[1], m[2]]));
  const tokens = new Set<string>(['messageRunFallback']);
  for (const key of MESSAGE_STYLES) {
    const start = source.indexOf(`\n  ${key}: {`);
    expect(start).toBeGreaterThan(-1);
    const block = source.slice(start, source.indexOf('\n  },', start));
    for (const m of block.matchAll(/[cC]olor: `?\$?\{?(P|Tokens\.palette)\.(\w+)/g)) {
      const token = m[1] === 'P' ? aliases[m[2]] : m[2];
      expect([key, m[2], token]).toEqual([key, m[2], expect.any(String)]);
      tokens.add(token);
    }
  }
  return [...tokens];
}

test.each(listThemes().map((theme) => [theme.name, theme] as const))('%s message text run colours are hex', (_name, theme) => {
  const tokens = messageRunTokens();
  expect(tokens).toEqual(expect.arrayContaining(['text', 'dim', 'muted', 'green']));
  for (const token of tokens) {
    expect([token, theme.palette[token as keyof typeof theme.palette]]).toEqual([token, expect.stringMatching(HEX)]);
  }
  // Command titles take the host accent.
  for (const accent of Object.values(theme.machines)) expect(accent).toMatch(HEX);
});
