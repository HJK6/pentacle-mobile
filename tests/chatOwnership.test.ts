import { resolve } from 'node:path';
import ts from 'typescript';

// Page readers may validate cursors. Only Chat may join or present conversation rows.
const adapters = [
  'app/pentacle/session/[streamId].tsx', 'app/pentacle/thread/[threadId].tsx',
  'app/(tabs)/assistant.tsx', 'app/(tabs)/threads.tsx',
  ...['ThreadBrowser', 'ThreadFixtureBrowser', 'ThreadStatusDetail', 'ThreadChat']
    .map(name => `src/components/threads/${name}.tsx`),
];
const threadList = 'src/components/threads/ThreadList.tsx';
const owned = new Set(['FlatList', 'SectionList', 'VirtualizedList', 'FlashList', 'TranscriptRow',
  'ChatMessageRow', 'TranscriptRowWithFetchedAttachments', 'ChatViewport', 'WorkingIndicatorRow',
  'QuestionDeckCard', 'orderTranscriptRows', 'orderSessionTranscriptRows', 'assembleSessionTranscriptRows',
  'ComposerBar', 'DeliveryControls', 'threadIntentDetail', 'threadIntentStatus', 'TextInput', 'useThreadVoice', 'useStagedAttachments',
  'ChatPane', 'useChatTranscript', 'assembleChatRows', 'orderChatRows', 'chatRows', 'mergeThreadTimelinePages', 'ul', 'ol', 'li', 'div']);

// Use the compiler's scoped bindings and re-export resolution, without loading the
// native package graph. The same resolver reads synthetic files in the negative tests.
function bind(paths: string[], files: Record<string, string> = {}) {
  const sources = new Map(Object.entries(files).map(([name, value]) => [resolve(name), value]));
  const options: ts.CompilerOptions = {
    noLib: true, types: [], allowJs: true, jsx: ts.JsxEmit.Preserve, moduleResolution: ts.ModuleResolutionKind.Node10,
    paths: { '@/*': ['./*'], '~/*': ['./src/*'] }, baseUrl: process.cwd(),
  };
  const host = ts.createCompilerHost(options, true);
  host.fileExists = name => sources.has(resolve(name)) || ts.sys.fileExists(name);
  host.readFile = name => sources.get(resolve(name)) ?? ts.sys.readFile(name);
  host.resolveModuleNames = (names, from) => names.map(name => /^(\.|[@~]\/)/.test(name)
    ? ts.resolveModuleName(name, from, options, host).resolvedModule : undefined);
  const program = ts.createProgram(paths.map(path => resolve(path)), options, host);
  return { file: (path: string) => program.getSourceFile(resolve(path))!, checker: program.getTypeChecker(),
    files: () => program.getSourceFiles().map(file => file.fileName) };
}

function originalName(checker: ts.TypeChecker, node: ts.Node, seen = new Set<ts.Symbol>()): string {
  if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression)) return node.argumentExpression.text;
  if (ts.isPropertyAccessExpression(node)) node = node.name;
  let symbol = checker.getSymbolAtLocation(node);
  while (symbol && !seen.has(symbol)) {
    seen.add(symbol);
    if (owned.has(symbol.name)) return symbol.name;
    const decl = symbol.declarations?.[0];
    if (decl && ts.isVariableDeclaration(decl) && decl.initializer) return originalName(checker, decl.initializer, seen);
    if (decl && ts.isExportAssignment(decl)) return originalName(checker, decl.expression, seen);
    if (!(symbol.flags & ts.SymbolFlags.Alias)) break;
    const next = checker.getImmediateAliasedSymbol(symbol);
    if (!next?.declarations && decl) {
      if (ts.isImportSpecifier(decl) || ts.isExportSpecifier(decl)) return (decl.propertyName ?? decl.name).text;
      if (ts.isImportClause(decl) && ts.isStringLiteral(decl.parent.moduleSpecifier))
        return decl.parent.moduleSpecifier.text.split('/').pop()!;
    }
    symbol = next;
  }
  return symbol?.name === 'default' || !symbol?.declarations ? node.getText() : symbol.name;
}

const chatPath = 'src/components/chat/Chat.tsx';
const product = bind([...adapters, threadList, chatPath]);
function inspect(path: string, source?: string, files: Record<string, string> = {}) {
  const graph = source === undefined ? product : bind([path], { ...files, [path]: source });
  const file = graph.file(path);
  const { checker } = graph;
  const problems: string[] = [];
  const nameOf = (node: ts.Node) => originalName(checker, node);
  const check = (node: ts.Node, name: string) => {
    if (owned.has(name)) problems.push(`${path}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${name}`);
  };

  // Trace the feed back through local bindings, spreads and helpers. Checking
  // every flatMap would also reject unrelated list grouping and recovery UI.
  const joins = new Set(['sort', 'toSorted', 'concat', 'flat', 'flatMap', 'reduce', 'reduceRight']);
  const feeds = new Set(['pages', 'messages', 'entries', 'intents', 'remote', 'transcript']);
  const visited = new Set<ts.Node>();
  const field = (prop: ts.PropertyName) => ts.isStringLiteralLike(prop) ? prop.text : prop.getText();
  function combines(node: ts.Node) {
    if (ts.isCallExpression(node)) return joins.has(nameOf(node.expression));
    if (!ts.isArrayLiteralExpression(node) || node.elements.length < 2 || !node.elements.some(ts.isSpreadElement)) return false;
    // A page reader may append one intact page at its cursor.
    return !(ts.isPropertyAssignment(node.parent) && field(node.parent.name) === 'pages'
      && node.elements.length === 2 && ts.isSpreadElement(node.elements[0]) && !ts.isSpreadElement(node.elements[1]));
  }

  function feed(node: ts.Node) {
    if (visited.has(node)) return;
    visited.add(node);
    if (combines(node)) {
      const source = node.getSourceFile();
      problems.push(`adapter join ${source.fileName}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
    }
    if (ts.isBlock(node)) {
      // Follow returned values and their declarations, not unrelated effects in a reader.
      const returns = (child: ts.Node) => {
        if (ts.isReturnStatement(child) && child.expression) feed(child.expression);
        else if (!ts.isFunctionLike(child)) ts.forEachChild(child, returns);
      };
      ts.forEachChild(node, returns);
      return;
    }
    if (ts.isObjectLiteralExpression(node)) {
      for (const prop of node.properties) {
        if (ts.isSpreadAssignment(prop)) feed(prop.expression);
        else if (prop.name && (feeds.has(field(prop.name)) || ['source', 'rows', 'page'].includes(field(prop.name)))) feed(prop);
      }
      return;
    }
    if (ts.isIdentifier(node)) {
      const ref = ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
      const decl = ref && (ref.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(ref) : ref).valueDeclaration;
      if (decl && (ts.isVariableDeclaration(decl) || ts.isPropertyAssignment(decl)) && decl.initializer) feed(decl.initializer);
      if (decl && ts.isFunctionDeclaration(decl) && decl.body) feed(decl.body);
    }
    ts.forEachChild(node, feed);
  }
  function visit(node: ts.Node) {
    if (ts.isImportClause(node) && node.name) check(node, nameOf(node.name));
    if (ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) check(node, nameOf(node.name));
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent))
      check(node, nameOf(node.propertyName ?? node.name));
    if (ts.isPropertyAssignment(node) && feeds.has(field(node.name))) feed(node.initializer);
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const name = nameOf(node.tagName);
      check(node, name);
      for (const prop of node.attributes.properties) {
        if (name === 'Chat' && ts.isJsxSpreadAttribute(prop)) feed(prop.expression);
        if (ts.isJsxAttribute(prop) && prop.initializer && (name === 'Chat' && prop.name.getText() === 'source'
          || feeds.has(prop.name.getText()))) feed(prop.initializer);
      }
      if (name === 'ScrollView')
        problems.push('detail scroll view');
    }
    if (ts.isCallExpression(node)) {
      const call = nameOf(node.expression);
      check(node, call);
      if (call === 'Chat' && node.arguments[0]) feed(node.arguments[0]);
      if (['createElement', 'jsx', 'jsxs'].includes(call) && node.arguments[0]) {
        const first = node.arguments[0];
        const tag = ts.isStringLiteral(first) ? first.text : nameOf(first);
        check(node, tag);
        if (tag === 'Chat' && node.arguments[1]) feed(node.arguments[1]);
      }
      if (joins.has(call) && ts.isPropertyAccessExpression(node.expression)) {
        const receiver = node.expression.expression;
        if (ts.isPropertyAccessExpression(receiver) && feeds.has(receiver.name.text)) feed(node);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return problems;
}

test.each(adapters)('%s delegates conversation rendering and assembly to Chat', path => {
  expect(inspect(path)).toEqual([]);
});

test('the thread list scrolls its rows and its lane menu, and nothing of a conversation', () => {
  expect(inspect(threadList)).toEqual(['detail scroll view', 'detail scroll view']);
});

test.each([
  ['delivery controls', "import {DeliveryControls as Retry} from './Delivery'; const pane = <Retry />;"],
  ['delivery status', "import {threadIntentStatus as label} from './presentation'; label(entry);"],
  ['composer mount', "import { ComposerBar as Entry } from './Chat'; const pane = <Entry />;"],
  ['aliased mount', "import {ChatMessageRow as Bubble} from './Chat'; const pane = <Bubble />;"],
  ['re-export', "export {ChatMessageRow as Bubble} from './Chat';"],
  ['destructured row', "const {TranscriptRow: Bubble} = require('./Chat'); const pane = <Bubble />;"],
  ['raw list', "import * as UI from 'react-native'; const pane = <UI.FlatList data={rows} />;"],
  ['DOM bypass', "React.createElement('ul', {}, rows)"],
  ['adapter join', "const rows = source.pages.flatMap(page => page.entries);"],
  ['ordering bypass', "import {orderChatRows as sortRows} from './Chat'; sortRows(events);"],
  ['aliased join', "import {mergeThreadTimelinePages as collect} from './threadLedger'; collect(pages);"],
])('rejects %s', (_, source) => {
  expect(inspect('adapter.tsx', source).length).toBeGreaterThan(0);
});

test('rejects a joined feed hidden behind renamed pages and an intermediate object', () => {
  const source = `
    const history = selected.pages;
    const merged = history?.length
      ? [{...history[0], entries: history.flatMap(page => page.entries), next_key: history.at(-1).next_key}]
      : history;
    const pane = <Chat source={{messages: [], pages: merged}} />;
  `;
  expect(inspect('adapter.tsx', source)).toEqual(expect.arrayContaining([expect.stringContaining('adapter join')]));
});

test('rejects a second list re-exported through a local module, even on later pages', () => {
  const source = `
    import { EarlierList } from './qaReexport';
    const pane = <>{pages.length > 1 && <EarlierList data={pages[1].entries} renderItem={render} />}
      <Chat source={{readOnly: true, messages: [], pages}} /></>;
  `;
  expect(inspect('adapter.tsx', source, {
    'qaReexport.ts': "export { FlatList as EarlierList } from 'react-native';",
  })).toEqual(expect.arrayContaining([expect.stringContaining('FlatList')]));
});

test.each([
  'const history = selected.pages; const combined = [...history, ...older];',
  'const collect = data => data.flatMap(group => group.items); const combined = collect(selected.history);',
  'const result = {bundle: first.flatMap(group => group.items)}; const combined = result.bundle;',
  'const combined = [...older, live];',
  'function join(a, b) { return a.concat(b); } const combined = join(received, pending);',
  "import { collect } from './helper'; const combined = collect(received);",
])('rejects the adapter helper feeding Chat through a spread %s', setup => {
  expect(inspect('adapter.tsx', setup + ' const props = {source: {pages: combined}}; const pane = <Chat {...props} />;', {
    'helper.ts': 'export function collect(stream) { return stream.flatMap(item => item.values); }',
  })).toEqual(expect.arrayContaining([expect.stringContaining('adapter join')]));
});

test('keeps cursor extension and non-conversation work outside row assembly', () => {
  const source = `
    const titles = threads.flatMap(group => group.threads).sort(compare);
    const recoverable = intents.flatMap(record => record.retryOf ? [record] : []);
    setRead({...latest, pages: [...latest.pages, page]});
    const pane = <Chat source={{pages: selected.pages, messages: [], intents}} extras={{titles, recoverable}} />;
  `;
  expect(inspect('adapter.tsx', source)).toEqual([]);
});

test('rejects local declarations and namespace accesses behind a chain of re-exports', () => {
  const source = "import * as UI from './ui'; const pane = <UI.Older data={history} />;";
  expect(inspect('adapter.tsx', source, {
    'ui.ts': "export { Earlier as Older } from './list';",
    'list.ts': "import { FlatList as Native } from 'react-native'; export const Earlier = Native;",
  })).toEqual(expect.arrayContaining([expect.stringContaining('FlatList')]));
});

// The live question card and its saved picture draw the same parts, and the picture can do nothing.
const questionLooks = 'src/components/questions/QuestionCardStill.tsx';
const acts = (files: string[]) => files.filter(file => /\/(pentacleStream|secretEntry|QuestionLaterAction|questionCardStore|MobileQuestions|submitDeckAnswers)\.tsx?$/.test(file));
test('what a question looks like reaches no stream, no secret and no action, not even through another file', () => {
  const reached = bind([questionLooks]).files();
  expect(reached).toContain(resolve(questionLooks));
  expect(acts(reached)).toEqual([]);
});

test('rejects a question part that reaches the stream through another file', () => {
  const reached = bind(['part.tsx'], { 'part.tsx': "import { mark } from './mark';",
    'mark.ts': "import { useSecretSaving } from './src/components/questions/typed/secretEntry'; export const mark = useSecretSaving;" }).files();
  expect(acts(reached).length).toBeGreaterThan(0);
});

// Follow the value from the shared assembler to the list. The two source
// components and their common wrapper are identified by their use sites.
test('Chat owns one row assembly and one viewport mount', () => {
  const { checker } = product;
  type Site = { node: ts.JsxOpeningElement | ts.JsxSelfClosingElement | ts.CallExpression; owner?: ts.FunctionDeclaration };
  const sites = new Map<string, Site[]>();
  const nameOf = (node: ts.Node) => originalName(checker, node);
  function visit(node: ts.Node, owner?: ts.FunctionDeclaration) {
    if (ts.isFunctionDeclaration(node)) owner = node;
    if (ts.isCallExpression(node) || ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const call = ts.isCallExpression(node) ? nameOf(node.expression) : nameOf(node.tagName);
      const name = ts.isCallExpression(node) && ['createElement', 'jsx', 'jsxs'].includes(call) && node.arguments[0]
        ? nameOf(node.arguments[0]) : call;
      if (!sites.has(name)) sites.set(name, []);
      sites.get(name)!.push({node, owner});
    }
    ts.forEachChild(node, child => visit(child, owner));
  }
  visit(product.file(chatPath));
  function only(name: string) {
    const matches = sites.get(name) ?? [];
    if (matches.length !== 1) throw Error(`Expected one ${name}, found ${matches.length}`);
    return matches[0];
  }
  function input({node}: Site, key: string, forwarded = false) {
    if (ts.isCallExpression(node)) throw Error('Expected a direct JSX mount');
    const props = node.attributes.properties;
    const values = props.filter(ts.isJsxAttribute).filter(prop => prop.name.getText() === key);
    const spreads = props.filter(ts.isJsxSpreadAttribute);
    expect(values.length).toBe(forwarded ? 0 : 1);
    expect(spreads.length).toBe(forwarded ? 1 : 0);
    const attr = values[0]?.initializer;
    const value = forwarded ? spreads[0].expression : attr && ts.isJsxExpression(attr) && attr.expression;
    if (!value || !ts.isIdentifier(value)) throw Error(`${key} must forward the unmodified transcript`);
    return checker.getSymbolAtLocation(value)?.valueDeclaration;
  }
  const [composer, still, ...others] = sites.get('ComposerBar') ?? [];
  expect(others).toEqual([]);
  expect(composer.owner?.name?.text).toBe('ChatViewport');
  // The saved picture of a chat draws the same text field, and it can do nothing.
  expect(still.owner?.name?.text).toBe('StillComposer');
  const inert = ts.isCallExpression(still.node) ? [] : still.node.attributes.properties.map(prop => prop.getText());
  expect(inert).toEqual(expect.arrayContaining(['disabled', 'conversationVisible={false}', 'onFocus={nothing}', 'onError={nothing}']));
  expect(inert.filter(prop => /^(onSend|onRecording|record|registration|threadVoiceDestination|\{)/.test(prop))).toEqual([]);
  // A saved row is the live row told to be a picture. It gets its words, its colours and the photos the phone
  // still holds: no stream, no handler, and it fetches nothing.
  const pictures = (sites.get('TranscriptRow') ?? []).filter(site => site.owner?.name?.text === 'StillRow');
  expect(pictures.length).toBe(1);
  const given = ts.isCallExpression(pictures[0].node) ? [] : pictures[0].node.attributes.properties.map(prop => prop.getText().split('=')[0]);
  expect(given.sort()).toEqual(['attachments', 'chrome', 'item', 'still']);
  const inPicture = [...sites].filter(([, found]) => found.some(site => site.owner?.name?.text === 'StillRow')).map(([name]) => name);
  expect(inPicture.sort()).toEqual(['TranscriptRow', 'renderAttachmentsWithLocalUris', 'useMemo']);
  expect(only('useChatDraft').owner?.name?.text).toBe('ComposerBar');
  expect(only('useStagedAttachments').owner?.name?.text).toBe('useChatDraft');
  expect(only('DeliveryControls').owner?.name?.text).toBe('LedgerChat');
  const assembly = only('assembleChatRows');
  const ordered = only('orderChatRows');
  expect(ordered.owner?.name?.text).toBe('assembleChatRows');
  expect(ts.isReturnStatement(ordered.node.parent)).toBe(true);
  const hook = assembly.owner;
  if (!hook?.body || !hook.name || !ts.isCallExpression(assembly.node)) throw Error('Missing shared hook');
  const returns = hook.body.statements.filter(ts.isReturnStatement);
  const memo = returns.length === 1 && returns[0].expression;
  const callback = memo && ts.isCallExpression(memo) && nameOf(memo.expression) === 'useMemo' && memo.arguments[0];
  if (!callback || !ts.isArrowFunction(callback) || callback.body !== assembly.node)
    throw Error('The memo must return the shared assembly directly');
  expect(checker.getSymbolAtLocation(assembly.node.arguments[0])?.valueDeclaration === hook.parameters[0]).toBe(true);

  const viewport = only('ChatViewport');
  const wrapper = viewport.owner;
  const rest = input(viewport, 'transcriptData', true);
  if (!wrapper?.name || !rest || !ts.isBindingElement(rest) || !rest.dotDotDotToken || rest.parent.parent !== wrapper.parameters[0])
    throw Error('Viewport must forward the incoming props');
  const panes = sites.get(wrapper.name.text) ?? [];
  const hooks = sites.get(hook.name.text) ?? [];
  expect(panes.length).toBe(2);
  expect(hooks.length).toBe(2);
  expect(new Set(panes.map(pane => pane.owner)).size).toBe(2);
  for (const pane of panes) {
    const rows = input(pane, 'transcriptData');
    if (!rows || !ts.isVariableDeclaration(rows) || !rows.initializer || !(rows.parent.flags & ts.NodeFlags.Const)
      || !hooks.some(site => site.owner === pane.owner && site.node === rows.initializer))
      throw Error(`${pane.owner?.name?.text} must pass the direct ${hook.name.text} result`);
  }
  const list = only('FlatList');
  const data = input(list, 'data');
  if (list.owner?.name?.text !== 'ChatViewport' || !data || !ts.isBindingElement(data)
    || data.parent.parent !== list.owner.parameters[0]) throw Error('The list must use the incoming rows');
  expect((data.propertyName ?? data.name).getText()).toBe('transcriptData');
});
