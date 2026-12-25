import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { placeThreadFilings, threadFilingLabel, threadFilingTarget, type ThreadFilingCard } from 'pentacle-chat-core';
import { useActiveTheme } from '../../../constants/themes';
import { Fonts } from '../../../constants/Colors';

export type FilingTarget = NonNullable<ReturnType<typeof threadFilingTarget>>;
export type RowFilings = { above?: ThreadFilingCard[]; below?: ThreadFilingCard[] };
export const NO_ROW_FILINGS: ReadonlyMap<string, RowFilings> = new Map();

/** The cards of each loaded row. `rows` are newest first, as the inverted list holds them. */
export function filingRows(cards: readonly ThreadFilingCard[] | undefined,
  rows: readonly { id: string; timestamp?: string }[], exhausted: boolean): ReadonlyMap<string, RowFilings> {
  if (!cards?.length) return NO_ROW_FILINGS;
  const shown = [...rows].reverse();
  const result = new Map<string, RowFilings>();
  for (const [index, group] of placeThreadFilings(cards, shown.map(row => row.timestamp), exhausted)) {
    const id = shown[Math.max(index, 0)].id;
    result.set(id, { ...result.get(id), [index < 0 ? 'above' : 'below']: group });
  }
  return result;
}

/** One card per status call: one mark, and a line for each spec, goal or lane it saved. */
export function ThreadFilingCards({ cards, stale, onOpen }: { cards: readonly ThreadFilingCard[]; stale?: boolean; onOpen: (target: FilingTarget) => void }) {
  const { palette: p } = useActiveTheme();
  return <>{cards.map(card => <View key={`${card.saved_at} ${card.order}`} style={styles.card} testID={`thread-filing-card-${card.order}`}>
    <View style={styles.mark} accessible={false} testID="thread-filing-mark"><View style={[styles.dot, { backgroundColor: p.muted }]} /></View>
    <View style={styles.rows}>
      {card.items.map(item => {
        const label = stale ? `${threadFilingLabel(item)} · not current` : threadFilingLabel(item), target = threadFilingTarget(item);
        const copy = <>
          <Text style={[styles.label, { color: p.muted }]}>{label}</Text>
          <Text style={[styles.name, { color: p.text }]}>{item.name}</Text>
          {!!target && <Text style={[styles.arrow, { color: p.muted }]} accessible={false}>›</Text>}
        </>;
        return target ? <Pressable key={`${item.kind} ${item.id}`} testID={`thread-filing-${item.kind}-${item.id}`}
          accessibilityRole="button" accessibilityLabel={`${label}: ${item.name}`} onPress={() => onOpen(target)}
          hitSlop={ROW_SLOP} style={styles.row}>{copy}</Pressable>
          : <View key={`${item.kind} ${item.id}`} testID={`thread-filing-${item.kind}-${item.id}`} accessible
            accessibilityLabel={`${label}: ${item.name}`} style={styles.row}>{copy}</View>;
      })}
    </View>
  </View>)}</>;
}

const ROW_SLOP = { top: 6, bottom: 6 };
const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 4 },
  mark: { width: 20, height: 28, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 5, height: 5, borderRadius: 3 },
  rows: { flex: 1, minWidth: 0 },
  row: { minHeight: 28, flexDirection: 'row', alignItems: 'center' },
  label: { width: 96, fontFamily: Fonts.rajdhani.medium, fontSize: 13, lineHeight: 14 },
  name: { flexShrink: 1, fontFamily: Fonts.rajdhani.bold, fontSize: 17 },
  arrow: { marginLeft: 8, fontFamily: Fonts.rajdhani.medium, fontSize: 17 },
});
