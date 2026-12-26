import { readFileSync } from 'node:fs';
import { join } from 'node:path';

test('revisit the iOS transcript anchor adapter when upgrading React Native', () => {
  const root = join(__dirname, '..');
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  expect(manifest.dependencies['react-native']).toBe('0.81.5');
});
