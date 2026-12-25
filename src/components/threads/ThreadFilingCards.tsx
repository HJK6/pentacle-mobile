import React from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { placeThreadFilings, threadFilingLabel, threadFilingTarget, type ThreadFilingCard } from 'pentacle-chat-core';
import { useActiveTheme } from '../../../constants/themes';
import { Fonts } from '../../../constants/Colors';

export type FilingTarget = NonNullable<ReturnType<typeof threadFilingTarget>>;
type PlacedCard = ThreadFilingCard & { size?: { height?: number; rows: Map<string, number> } };
export type RowFilings = { above?: PlacedCard[]; below?: PlacedCard[] };
export const NO_ROW_FILINGS: ReadonlyMap<string, RowFilings> = new Map();

const filingKey = (card: ThreadFilingCard) => `${card.saved_at} ${card.order}`;

/** The cards of each loaded row. `rows` are newest first, as the inverted list holds them. */
export function filingRows(cards: readonly ThreadFilingCard[] | ReadonlyMap<string, RowFilings> | undefined,
  rows: readonly { id: string; timestamp?: string }[], exhausted: boolean,
  previous?: ReadonlyMap<string, RowFilings>): ReadonlyMap<string, RowFilings> {
  if (cards && 'get' in cards) return cards;
  if (!cards?.length) return NO_ROW_FILINGS;
  const shown = [...rows].reverse();
  const result = new Map<string, RowFilings>();
  for (const [index, group] of placeThreadFilings(cards, shown.map(row => row.timestamp), exhausted)) {
    const id = shown[Math.max(index, 0)].id;
    const side = index < 0 ? 'above' : 'below';
    const prior = previous?.get(id)?.[side];
    const placed = group.map(card => {
      const key = filingKey(card);
      const slot = prior?.find(old => filingKey(old) === key);
      return { ...card, size: slot?.size ?? { rows: new Map<string, number>() } };
    });
    result.set(id, { ...result.get(id), [side]: placed });
  }
  return result;
}

/** One card per status call: one mark, and a line for each spec, goal or lane it saved. */
export function ThreadFilingCards({ cards, stale, onOpen }: { cards: readonly PlacedCard[]; stale?: boolean; onOpen: (target: FilingTarget) => void }) {
  return <>{cards.map(card => <FilingCard key={filingKey(card)} card={card} stale={stale} onOpen={onOpen} />)}</>;
}

function FilingCard({ card, stale, onOpen }: { card: PlacedCard; stale?: boolean; onOpen: (target: FilingTarget) => void }) {
  const { palette: p } = useActiveTheme();
  const { size } = card;
  if (!card.items.length) return <View style={{ height: size?.height }} />;
  return <View onLayout={event => { if (size) size.height = event.nativeEvent.layout.height; }} style={styles.card} testID={`thread-filing-card-${card.order}`}>
    <View style={styles.mark} accessible={false} testID="thread-filing-mark"><View style={[styles.dot, { backgroundColor: p.muted }]} /></View>
    <View style={styles.rows}>
      {card.items.map(item => {
        const label = stale ? `${threadFilingLabel(item)} · not current` : threadFilingLabel(item), target = threadFilingTarget(item);
        const key = item.kind + ' ' + item.id;
        const measure = ({ nativeEvent }: LayoutChangeEvent) => { if (!stale) size?.rows.set(key, nativeEvent.layout.height); };
        const copy = <>
          <Text adjustsFontSizeToFit={stale} numberOfLines={stale ? 2 : undefined}
            style={[styles.label, { color: p.muted }, stale && { maxHeight: size?.rows.get(key) }]}>{label}</Text>
          <Text style={[styles.name, { color: p.text }]}>{item.name}</Text>
          {!!target && <Text style={[styles.arrow, { color: p.muted }]} accessible={false}>›</Text>}
        </>;
        return target ? <Pressable key={key} onLayout={measure} testID={`thread-filing-${item.kind}-${item.id}`}
          accessibilityRole="button" accessibilityLabel={`${label}: ${item.name}`} onPress={() => onOpen(target)}
          hitSlop={ROW_SLOP} style={styles.row}>{copy}</Pressable>
          : <View key={key} onLayout={measure} testID={`thread-filing-${item.kind}-${item.id}`} accessible
            accessibilityLabel={`${label}: ${item.name}`} style={styles.row}>{copy}</View>;
      })}
    </View>
  </View>;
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
