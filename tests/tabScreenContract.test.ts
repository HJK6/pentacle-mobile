import * as fs from 'fs';
import * as path from 'path';
import ts from 'typescript';

const tabs = path.join(__dirname, '../app/(tabs)');

test('every tab route exports the shared screen and leaves top spacing to it', () => {
  const routes = fs.readdirSync(tabs, { recursive: true }).map(String)
    .filter(file => /\.[jt]sx?$/.test(file) && !file.endsWith('_layout.tsx'));
  expect(routes).toContain('threads.tsx');
  const skipped = routes.filter(file => {
    const code = fs.readFileSync(path.join(tabs, file), 'utf8');
    const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest);
    const imported = source.statements.some(s => ts.isImportDeclaration(s)
      && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text.endsWith('/TabScreen')
      && s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings)
      && s.importClause.namedBindings.elements.some(e => e.name.text === 'withTabScreen'));
    const wrapped = source.statements.some(s => ts.isExportAssignment(s) && ts.isCallExpression(s.expression)
      && ts.isIdentifier(s.expression.expression) && s.expression.expression.text === 'withTabScreen');
    return !imported || !wrapped || /\binsets\.top\b|\bTOP_INSET\b/.test(code);
  });
  expect(skipped).toEqual([]);
});

test('the direct thread route uses the same wrapped screen once', () => {
  const code = fs.readFileSync(path.join(tabs, '../pentacle/thread/[threadId].tsx'), 'utf8');
  expect(code).toMatch(/import ThreadsScreen from ['"]\.\.\/\.\.\/\(tabs\)\/threads['"]/);
  expect(code).toMatch(/return <ThreadsScreen /);
  expect(code).not.toMatch(/withTabScreen|useSafeAreaInsets/);
});
