import React, { useMemo, useRef } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { parseMarkdown, type MdBlock, type MdInline } from 'pentacle-chat-core';
import { Fonts } from '../../../../constants/Colors';
import { themedStyles, useActiveTheme } from '../../../../constants/themes';
import { PlanFrame } from './PlanFrame';
import type { PlanReview } from './usePlanReview';

// Generic lists delegate to the existing question route. Their quick answers
// cannot present an attachment or carry its verified identity.
export function OpenPlanCard({ title, notificationId, onClose }: {
  title: string; notificationId: string; onClose?: () => void;
}) {
  const router = useRouter();
  return <Pressable accessibilityRole="button" style={s.link} onPress={() => {
    onClose?.();
    router.push({ pathname: '/pentacle/questions', params: { notificationId } });
  }}>
    <Text style={s.body}>{title}</Text><Text style={s.action}>Open card</Text>
  </Pressable>;
}

export function PlanLink({ plan }: { plan: PlanReview }) {
  return <>
    <Pressable testID="questions-plan-open" accessibilityRole="button" disabled={!plan.ready}
      accessibilityState={{ disabled: !plan.ready }} onPress={plan.open} style={s.link}>
      <Text style={s.action}>Read full plan</Text>
      <Text style={[s.meta, s.name]} numberOfLines={1}>{plan.heading ? `${plan.heading}  ›` : '›'}</Text>
    </Pressable>
    {plan.error ? <View style={s.failure}>
      <Text testID="questions-plan-error" accessibilityLiveRegion="polite" style={s.error}>{plan.error}</Text>
      <Pressable testID="questions-plan-retry" accessibilityRole="button" onPress={plan.retry} hitSlop={8}>
        <Text style={s.action}>Retry</Text>
      </Pressable>
    </View> : null}
  </>;
}

// Markdown is display-only. No link activation, remote assets or report actions.
function inline(nodes: MdInline[]): React.ReactNode {
  return nodes.map((node, i) => {
    switch (node.type) {
      case 'text': return node.value;
      case 'break': return '\n';
      case 'code': return <Text key={i} style={s.code}>{node.value}</Text>;
      case 'strong': return <Text key={i} style={s.bold}>{inline(node.children)}</Text>;
      case 'em': return <Text key={i} style={s.em}>{inline(node.children)}</Text>;
      case 'link': return <Text key={i}>{inline(node.children)} ({node.href})</Text>;
    }
  });
}

function Table({ block, index }: { block: Extract<MdBlock, { type: 'table' }>; index: number }) {
  const { width, fontScale } = useWindowDimensions();
  const id = 'questions-plan-table-' + index;
  const cols = block.header.length;
  const unit = Math.max((width - 28) / Math.max(cols, 1), 126 * fontScale);
  return <ScrollView horizontal testID={id} directionalLockEnabled showsHorizontalScrollIndicator>
    <View>
      {[block.header, ...block.rows].map((row, r) => <View key={r} style={s.row}>
        {row.map((cell, c) => <Text key={c} testID={r ? undefined : id + '-head-' + c}
          style={[s.cell, !r && s.bold, { width: unit, textAlign: block.align[c] ?? 'left' }]}>{inline(cell)}</Text>)}
      </View>)}
    </View>
  </ScrollView>;
}

function documentBlocks(markdown: string) {
  const blocks = parseMarkdown(markdown);
  let table = 0, heading = 0;
  return blocks.map((block, i) => {
    let body: React.ReactNode;
    switch (block.type) {
      case 'heading':
        body = <Text testID={'questions-plan-heading-' + heading++} accessibilityRole="header"
          style={block.level === 1 ? s.title : s.heading}>{inline(block.children)}</Text>;
        break;
      case 'paragraph': body = <Text style={s.body}>{inline(block.children)}</Text>; break;
      case 'hr': body = <View style={s.rule} />; break;
      case 'code_block': body = <Text style={s.code}>{block.text}</Text>; break;
      case 'table': body = <Table block={block} index={table++} />; break;
      case 'list':
        body = block.items.map((item, j) => <View key={j} style={s.item}>
          <Text style={s.body}>{block.ordered ? (j + 1) + '.' : '•'}</Text>
          <Text style={[s.body, s.flex]}>{inline(item)}</Text>
        </View>);
        break;
    }
    return <View key={i} testID={i === 0 ? 'questions-plan-first' : i === blocks.length - 1 ? 'questions-plan-last' : undefined}>
      {body}
    </View>;
  });
}

type Props = NonNullable<PlanReview['reader']> & { title: string; source: string };

export function PlanReader({ title, source, markdown, offset, onOffset, onBack, onAnswer }: Props) {
  const { palette } = useActiveTheme();
  const blocks = useMemo(() => documentBlocks(markdown), [markdown]);
  const initial = useRef({ x: 0, y: offset });
  return <PlanFrame back={onBack}>
    <View testID="questions-plan-reader" style={s.frame}>
      <View style={s.header}>
        <Pressable testID="questions-plan-back" accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} style={s.back}>
          <Svg width={20} height={20} viewBox="0 0 24 24"><Path d="M15 5l-7 7 7 7" stroke={palette.dim} strokeWidth={1.6} fill="none" /></Svg>
        </Pressable>
        <View style={s.flex}>
          <Text style={s.heading} numberOfLines={1}>{title}</Text>
          <Text style={s.meta} numberOfLines={1}>{source} · Plan</Text>
        </View>
        <Pressable testID="questions-plan-answer" accessibilityRole="button" onPress={onAnswer} hitSlop={8}>
          <Text style={s.answer}>Answer</Text>
        </Pressable>
      </View>
      <ScrollView testID="questions-plan-scroll" contentContainerStyle={s.document}
        contentOffset={initial.current} scrollEventThrottle={16}
        onScroll={event => onOffset(Math.max(0, event.nativeEvent.contentOffset.y))}>
        {blocks}
      </ScrollView>
    </View>
  </PlanFrame>;
}

const s = themedStyles(({ palette: p }) => ({
  frame: { flex: 1, backgroundColor: p.ink },
  flex: { flex: 1, minWidth: 0 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, gap: 10, borderBottomWidth: 1, borderBottomColor: p.line },
  back: { height: 42, width: 40, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 4, borderColor: p.lineStrong },
  link: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 45, paddingHorizontal: 14, paddingVertical: 9, borderWidth: 1, borderColor: p.line, borderRadius: 4, backgroundColor: p.panel },
  action: { color: p.green, fontFamily: Fonts.rajdhani.bold, fontSize: 16 },
  meta: { color: p.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13 },
  name: { flexShrink: 1 },
  answer: { color: p.green, fontFamily: Fonts.rajdhani.semiBold, fontSize: 14 },
  failure: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  error: { flex: 1, color: p.amber, fontFamily: Fonts.rajdhani.medium, fontSize: 15 },
  document: { paddingHorizontal: 14, paddingTop: 20, paddingBottom: 40, gap: 13 },
  title: { color: p.text, fontFamily: Fonts.rajdhani.bold, fontSize: 22, lineHeight: 27 },
  heading: { color: p.text, fontFamily: Fonts.rajdhani.bold, fontSize: 17, lineHeight: 22 },
  body: { color: p.dim, fontFamily: Fonts.rajdhani.medium, fontSize: 17, lineHeight: 22 },
  bold: { color: p.text, fontFamily: Fonts.rajdhani.bold },
  em: { fontStyle: 'italic' },
  code: { color: p.text, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 14 },
  item: { flexDirection: 'row', gap: 8 },
  rule: { borderBottomWidth: 1, borderBottomColor: p.line },
  row: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: p.line },
  cell: { paddingVertical: 10, paddingHorizontal: 6, fontFamily: Fonts.rajdhani.medium, fontSize: 16, lineHeight: 21, color: p.text },
}));
