import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));

test('Chat keeps ticking clocks outside its parent render', () => {
  const source = readFileSync(resolve('src/components/chat/Chat.tsx'), 'utf8');
  expect(source).not.toMatch(/\buseTicker\s*\(/);
});

test('session screen renders core-owned disclosure and code-block branches', () => {
  const source = readFileSync(resolve('src/components/chat/Chat.tsx'), 'utf8');

  expect(source.includes("item.displayRule === 'activity:code-block'")).toBe(true);
  expect(source.includes("item.disclosure?.mode === 'collapsed-preview'")).toBe(true);
  expect(source.includes('styles.toolInvocationCard')).toBe(true);
  expect(source.includes('const isBash = invocation.title === \'Bash\';')).toBe(true);
  expect(source.includes('numberOfLines={isBash ? 2 : undefined}')).toBe(true);
  expect(source.includes('ellipsizeMode={isBash ? \'tail\' : undefined}')).toBe(true);
  expect(source.includes('shouldRenderClaudePaneToolCard(item)')).toBe(true);
  expect(source.includes("item.kind === 'TOOL_RESULT'")).toBe(true);
  expect(source.includes('const disclosure = item.disclosure;')).toBe(true);
  expect(source.includes('disclosure?.expandedText')).toBe(true);
  expect(source.includes('truncateTranscriptLines(toolResultText, 1)')).toBe(false);
  expect(source.includes('styles.toolResultGlyph')).toBe(true);
  expect(source.includes("styles.codeBlock")).toBe(true);
  expect(source.includes("item.displayRule.startsWith('activity:')")).toBe(true);
  expect(source.includes("item.displayRule === 'activity:tool-batch'")).toBe(true);
  expect(source.includes('styles.toolBatchRow')).toBe(true);
});

test('session screen has Claude JSONL turn-summary divider branch', () => {
  const source = readFileSync(resolve('src/components/chat/Chat.tsx'), 'utf8');

  expect(source.includes("item.displayRule === 'activity:turn-summary'")).toBe(true);
  expect(source.includes('styles.terminalDividerLine')).toBe(true);
});

test('session screen uses one combined chat header instead of an in-content hero', () => {
  const source = readFileSync(resolve('src/components/chat/Chat.tsx'), 'utf8');

  expect(source.includes('headerShown: false')).toBe(true);
  expect(source.includes('testID="combined-session-header"')).toBe(true);
  expect(source.includes('testID="session-hero"')).toBe(false);
  expect(source.includes('<ProviderTag provider={session.provider}')).toBe(true);
  expect(source.includes('status={headerStatus}')).toBe(true);
});

test('session screen keeps preformatted and thinking polish helpers wired', () => {
  const source = readFileSync(resolve('src/components/chat/Chat.tsx'), 'utf8');

  expect(source.includes('export function normalizePipeTable')).toBe(true);
  expect(source.includes('normalizePipeTableRun')).toBe(true);
  expect(source.includes('const normalizedText = literal ? text : normalizePipeTable(')).toBe(true);
  expect(source.includes('export function computeActiveThinkingRowId')).toBe(true);
  expect(source.includes('latestThinkingRowId')).toBe(true);
  expect(source.includes('isLatestThinking={item.id === latestThinkingRowId}')).toBe(true);
  expect(source.includes('item.displayRule === \'activity:thinking\'')).toBe(true);
});

test('session screen delegates reconnect redirect and bounded scroll decisions to helpers', () => {
  const source = readFileSync(resolve('src/components/chat/Chat.tsx'), 'utf8');

  expect(source.includes("from '../../../src/services/sessionScreenRedirect'")).toBe(true);
  expect(source.includes("from '../../../src/services/sessionScreenScroll'")).toBe(true);
  expect(source.includes('shouldArmRedirectTimer(inputs)')).toBe(true);
  expect(source.includes('MISSING_SESSION_REDIRECT_MS')).toBe(true);
  expect(source.includes('planScroll(inputs)')).toBe(true);
  expect(source.includes('previousLengthRef.current = 0;')).toBe(true);
  expect(source.includes('previousLengthRef.current = transcriptData.length;')).toBe(true);
  expect(source.includes("scrollPlan.kind === 'cold-start'")).toBe(true);
  expect(source.includes("scrollPlan.kind === 'growth'")).toBe(true);
  expect(source.includes('}, 120);')).toBe(true);
  expect(source.includes('}, 260);')).toBe(false);
  expect(source.includes('[0, 120, 360, 720]')).toBe(false);
});
