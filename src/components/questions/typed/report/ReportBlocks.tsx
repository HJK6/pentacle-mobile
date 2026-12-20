import React, { useRef, useState } from 'react';
import { Animated, Linking, Pressable, Text, View } from 'react-native';
import { Fonts, livePalette as p, themedStyles } from '../../../../../constants/themes';
import { reportRunText, type ReportRun } from '../../../../services/pentacleAssets';
import type { Anchor, Block, Cell, Tone } from '../../../../services/reportV2';
import ReportChart, { Bar, numberText } from './ReportCharts';
import { Comments, Hold, useTableExpanded } from './ReportParts';

export function toneColor(tone?: Tone) {
  return tone === 'add' ? p.green : tone === 'attention' ? p.amber : tone === 'change' ? p.partner : p.dim;
}

function Runs({ runs }: { runs: ReportRun[] }) {
  return <Text style={s.text} selectable={false}>{runs.map((run, i) => {
    if (typeof run === 'string') return run;
    const href = run.href && /^https?:\/\//i.test(run.href) ? run.href : undefined;
    const chip = run.chip || run.type === 'chip';
    const color = run.status === 'ok' ? p.green : run.status === 'warn' ? p.amber : run.status === 'stop' ? p.red : p.partner;
    return <Text key={i} style={[run.type === 'code' && s.code, !!chip && { color, backgroundColor: color + '14' }, !!href && s.link]}
      onPress={href ? () => void Linking.openURL(href) : undefined}>{reportRunText(run)}{href ? ' ↗' : ''}</Text>;
  })}</Text>;
}

function cellKey(cell: Cell) {
  if (cell === null || typeof cell === 'number') return cell;
  if (Array.isArray(cell)) return cell.map(reportRunText).join('').toLowerCase() || null;
  return cell.text.toLowerCase();
}

function cellContent(cell: Cell, max?: number) {
  if (cell === null) return null;
  if (Array.isArray(cell)) return <Runs runs={cell} />;
  if (typeof cell === 'number') return <>
    {max !== undefined ? <Bar value={cell} max={max} /> : null}
    <Text style={s.number}>{numberText(cell)}</Text>
  </>;
  const color = toneColor(cell.tone);
  return <Text style={[s.pill, { color, backgroundColor: color + '18' }]}>{cell.text}</Text>;
}

function Table({ block, anchor }: { block: Extract<Block, { type: 'table' }>; anchor: Anchor }) {
  const [sort, setSort] = useState<{ col: number; reverse: boolean }>();
  const [all, showAll] = useState(false);
  const [viewport, layout] = useState(300);
  const offset = useRef(new Animated.Value(0)).current;
  const { rows, columns, column_types } = block;
  const maxima = columns.map((_, i) => column_types?.[i] === 'bar'
    ? rows.reduce((max, row) => Math.max(max, Number(row[i])), 0) : undefined);
  const widths = columns.map((_, i) => Math.max(viewport / columns.length,
    column_types?.[i] === 'bar' ? 208 : column_types?.[i] === 'number' ? 116 : 150));
  const ordered = rows.map((cells, part) => ({ cells, part }));
  if (sort) ordered.sort((a, b) => {
    const left = cellKey(a.cells[sort.col]), right = cellKey(b.cells[sort.col]);
    if (left === null || right === null) return left === right ? a.part - b.part : left === null ? 1 : -1;
    const cmp = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right));
    return (sort.reverse ? -cmp : cmp) || a.part - b.part;
  });
  const first = ordered.slice(0, 20);
  const reveal = useTableExpanded(anchor, new Set(first.map(row => row.part)));
  const visible = all || reveal ? ordered : first;
  return <View onLayout={e => layout(e.nativeEvent.layout.width)}>
    <Animated.ScrollView horizontal testID={'table-' + block.id} keyboardShouldPersistTaps="handled" scrollEventThrottle={16}
      onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: offset } } }], { useNativeDriver: true })}>
      <View>
        <View style={s.tableRow}>
          {columns.map((name, i) => <Hold key={i} anchor={anchor} style={[s.cell, { width: widths[i] }]}
            testID={'sort-' + block.id + '-' + i}
            onPress={() => setSort({ col: i, reverse: sort?.col === i && !sort.reverse })}>
            <Text style={s.head}>{name}{sort?.col === i ? sort.reverse ? ' ↓' : ' ↑' : ''}</Text>
          </Hold>)}
        </View>
        {visible.map(({ cells, part }) => {
          const target = { ...anchor, part };
          return <View key={part}>
            <Hold testID={'part-' + block.id + '-' + part} anchor={target}>
              <View style={s.tableRow}>
                {cells.map((cell, i) => <View key={i} style={[s.cell, { width: widths[i] }]}>{cellContent(cell, maxima[i])}</View>)}
              </View>
            </Hold>
            {/* Keep the editor in the viewport even when holding the rightmost column. */}
            <Animated.View style={{ width: viewport, transform: [{ translateX: offset }] }}>
              <Comments anchor={target} />
            </Animated.View>
          </View>;
        })}
      </View>
    </Animated.ScrollView>
    {visible.length < rows.length ? <Pressable testID={'all-' + block.id} onPress={() => showAll(true)} style={s.more}>
      <Text style={s.link}>Show all</Text>
    </Pressable> : null}
  </View>;
}

function Content({ block, anchor }: { block: Block; anchor: Anchor }) {
  switch (block.type) {
    case 'chart': return <ReportChart chart={block} />;
    case 'table': return <Table block={block} anchor={anchor} />;
    case 'para': return <Runs runs={block.runs} />;
    case 'callout': return <View style={[s.tile, { borderLeftWidth: 2, borderColor: block.kind === 'warn' ? p.amber : p.partner }]}>
      {block.title ? <Text style={s.head}>{block.title}</Text> : null}
      <Runs runs={block.runs} />
    </View>;
    case 'change': return <View style={s.tile}>
      {block.label ? <Text style={s.link}>{block.label}</Text> : null}
      <Text style={s.head}>{block.from ? <><Text style={s.old}>{block.from}</Text> → </> : null}{block.to}</Text>
    </View>;
    case 'stats': return <View style={s.grid}>
      {block.items.map((item, i) => <View key={i} style={[s.tile, { width: '49%' }]}>
        <Text style={s.value}>{item.value}{item.delta ? <Text style={[s.label, { color: item.delta_tone === 'up' ? p.green
          : item.delta_tone === 'down' ? p.red : p.dim }]}>  {item.delta}</Text> : null}</Text>
        <Text style={s.label}>{item.label}</Text>
      </View>)}
    </View>;
    case 'facts':
    case 'list': {
      const rows = block.type === 'facts' ? block.rows : block.items.map(runs => ({ runs, label: '' }));
      return <View style={s.parts}>
        {rows.map(({ runs, label }, part) => {
          const target = { ...anchor, part };
          return <View key={part}>
            <Hold testID={'part-' + block.id + '-' + part} anchor={target}>
              {block.type === 'facts' ? <Text style={s.label}>{label}</Text> : null}
              <View style={s.item}>
                {block.type === 'list' ? <Text style={s.link}>{block.ordered ? (part + 1) + '.' : '•'}</Text> : null}
                <View style={{ flex: 1 }}><Runs runs={runs} /></View>
              </View>
            </Hold>
            <Comments anchor={target} />
          </View>;
        })}
      </View>;
    }
  }
}

export function Blocks({ blocks, section }: { blocks: Block[]; section: string }) {
  return <>{blocks.map(block => {
    const anchor = { section_id: section, block_id: block.id };
    return <View key={block.id} testID={'block-' + block.id}>
      <Hold testID={'hold-' + block.id} anchor={anchor}>
        <View style={{ paddingVertical: 5 }}><Content block={block} anchor={anchor} /></View>
      </Hold>
      <Comments anchor={anchor} />
    </View>;
  })}</>;
}

const s = themedStyles(({ palette }) => ({
  text: { color: palette.text, fontSize: 15, lineHeight: 22, flexShrink: 1 },
  code: { fontFamily: Fonts.jetBrainsMono.medium, backgroundColor: palette.codePanel, fontSize: 13 },
  link: { color: palette.partner, fontSize: 14, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 6 },
  tile: { padding: 11, gap: 4, borderRadius: 10, backgroundColor: palette.panelAlt },
  value: { fontSize: 22, fontWeight: '600', color: palette.text },
  label: { color: palette.muted, fontSize: 13, lineHeight: 18 },
  head: { color: palette.text, fontSize: 14, fontWeight: '600', lineHeight: 20 },
  old: { color: palette.muted, textDecorationLine: 'line-through' },
  parts: { gap: 9, paddingVertical: 4 },
  item: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, paddingVertical: 3 },
  tableRow: { flexDirection: 'row', borderBottomWidth: 1, borderColor: palette.line },
  cell: { flexDirection: 'row', alignItems: 'center', padding: 8, minHeight: 42, gap: 8 },
  number: { color: palette.text, fontSize: 13, fontVariant: ['tabular-nums'], flexShrink: 1 },
  pill: { borderRadius: 5, paddingVertical: 3, paddingHorizontal: 6, overflow: 'hidden', fontSize: 13 },
  more: { paddingVertical: 11 },
}));
