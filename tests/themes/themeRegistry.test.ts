import fs from 'fs';
import path from 'path';
import { cosmic, listThemes } from '../../constants/themes';

const HEX6 = /^#[0-9a-f]{6}$/i;
const ROOT = path.join(__dirname, '../..');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

// Palette tokens that call sites append an alpha byte to, e.g. `${Tokens.palette.green}14`.
function alphaAppendedPaletteTokens() {
  const names = new Set<string>();
  const appended = /\$\{(?:Tokens\.palette|palette|p|P)\.(\w+)\}[0-9a-fA-F]{2}\b/g;
  for (const file of [...sourceFiles(path.join(ROOT, 'app')), ...sourceFiles(path.join(ROOT, 'src'))]) {
    for (const match of fs.readFileSync(file, 'utf8').matchAll(appended)) names.add(match[1]);
  }
  return [...names].filter((name) => name in cosmic.palette);
}

test('the registry lists Cosmic first', () => {
  expect(listThemes()[0]).toBe(cosmic);
  expect(new Set(listThemes().map((theme) => theme.name)).size).toBe(listThemes().length);
});

test.each(listThemes().map((theme) => [theme.name, theme] as const))('%s defines every token', (_name, theme) => {
  for (const group of ['palette', 'status', 'severity', 'machines', 'legacy'] as const) {
    expect(Object.keys(theme[group]).sort()).toEqual(Object.keys(cosmic[group]).sort());
    for (const value of Object.values(theme[group])) expect(typeof value).toBe('string');
  }
  expect(theme.ornamentOpacity).toBeGreaterThan(0);
  expect(theme.ornamentOpacity).toBeLessThanOrEqual(1);
});

test.each(listThemes().map((theme) => [theme.name, theme] as const))(
  '%s keeps alpha-appended tokens as six-digit hex',
  (_name, theme) => {
    const appended = alphaAppendedPaletteTokens();
    expect(appended).toEqual(expect.arrayContaining(['green', 'amber', 'red']));
    for (const name of appended) expect([name, theme.palette[name as keyof typeof theme.palette]]).toEqual([name, expect.stringMatching(HEX6)]);
    // Host accents, status and severity colours are suffixed through variables (`${accent}14`).
    for (const value of [...Object.values(theme.machines), ...Object.values(theme.status), ...Object.values(theme.severity)]) {
      expect(value).toMatch(HEX6);
    }
  },
);

test('Cosmic keeps the colours the original palette defined', () => {
  expect(cosmic.palette).toEqual(expect.objectContaining({
    ink: '#080b0a', panel: '#0d1411', text: '#e6fff2', dim: '#9dc4b3', muted: '#7fa896',
    line: 'rgba(120,255,160,0.16)', green: '#3dff66', amber: '#ffb53d', yellow: '#ffe93d',
    faint: '#557567', red: '#ff2e3e', star: '#bdffe0', codePanel: '#04100a', backdrop: 'rgba(3,7,5,0.8)',
  }));
  expect(cosmic.machines).toEqual({
    hosta: '#1fbf4a', hostb: '#ff2e3e', hostc: '#1f5bff', hostd: '#a377a1', hoste: '#ffd60a', Unknown: '#90aaa0',
  });
  expect(cosmic.starfield).toBe(true);
  expect(cosmic.ornamentOpacity).toBe(1);
});
