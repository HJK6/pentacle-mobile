// The operator wants a minimalist chat: the phrase "Remove local copy" and its
// variants must not reach any user-visible string, label or message in the app.
import { execFileSync } from 'child_process';
import path from 'path';

const PHRASE = /remove (the )?local( recording)? copy/i;

test('no source under app/ or src/ uses the Remove local copy wording', () => {
  const root = path.resolve(__dirname, '..');
  const files = execFileSync('git', ['ls-files', '--', 'app', 'src'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(Boolean).filter(file => /\.(tsx?|jsx?|json|md)$/.test(file));
  expect(files.length).toBeGreaterThan(100);
  const fs = require('fs') as typeof import('fs');
  const hits = files.flatMap(file => fs.readFileSync(path.join(root, file), 'utf8').split('\n')
    .flatMap((line, index) => PHRASE.test(line) ? [`${file}:${index + 1}`] : []));
  expect(hits).toEqual([]);
});
