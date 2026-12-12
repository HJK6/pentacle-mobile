import fs from 'fs';
import path from 'path';

// Every colour in app/ and src/ comes from the active theme (constants/themes).
// Exceptions: `transparent`; ReportViewerModal.tsx, which keeps its own Cosmic
// palette (docs/THEMES.md); and the image viewer's media chrome constants.
const ROOT = path.join(__dirname, '../..');
const EXEMPT_FILES = new Set(['src/components/ReportViewerModal.tsx']);
const MEDIA_CHROME = /^const MEDIA_(BACKDROP|CONTROL) = /;
const HEX = /(['"`])#[0-9a-fA-F]{3,8}\b/;
const RGB = /\b(rgba?|hsla?)\(/;
const NAMED = /\b(?:color|Color|fill|stroke|tint|background)\w*\s*[:=]\s*\{?\s*['"](white|black|red|green|blue|gray|grey|yellow|orange|purple|pink|silver|gold|cyan|magenta)['"]/;

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(tsx?|jsx?)$/.test(entry.name) ? [full] : [];
  });
}

export function colourLiterals(file: string, text: string) {
  const found: string[] = [];
  text.split('\n').forEach((line, index) => {
    const code = line.replace(/\/\/.*$/, '');
    if (file === 'src/components/ImageViewerModal.tsx' && MEDIA_CHROME.test(code)) return;
    if (HEX.test(code) || RGB.test(code) || NAMED.test(code)) found.push(`${file}:${index + 1}: ${line.trim()}`);
  });
  return found;
}

test('app and src contain no colour literals outside the theme modules', () => {
  const offenders = [...sourceFiles(path.join(ROOT, 'app')), ...sourceFiles(path.join(ROOT, 'src'))]
    .map((file) => path.relative(ROOT, file))
    .filter((file) => !EXEMPT_FILES.has(file))
    .flatMap((file) => colourLiterals(file, fs.readFileSync(path.join(ROOT, file), 'utf8')));
  expect(offenders).toEqual([]);
});

test('the scan catches hex, rgb and named colours', () => {
  expect(colourLiterals('x.tsx', "  color: '#fff',")).toHaveLength(1);
  expect(colourLiterals('x.tsx', "  backgroundColor: 'rgba(0,0,0,0.5)',")).toHaveLength(1);
  expect(colourLiterals('x.tsx', '<Icon color="white" />')).toHaveLength(1);
  expect(colourLiterals('x.tsx', "  backgroundColor: 'transparent',")).toHaveLength(0);
  expect(colourLiterals('x.tsx', '  // was #3dff66')).toHaveLength(0);
});
