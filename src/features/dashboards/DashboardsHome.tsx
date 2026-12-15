import React from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import type { PentacleQuestionBlob } from 'pentacle-chat-core';
import { Fonts, Tokens } from '../../../constants/Colors';
import { themedStyles } from '../../../constants/themes';
import { useQuestionPicture } from '../../components/questions/typed/useQuestionPicture';
import type { DesignGlance } from './designGlance';
import type { SnowGlance } from './snowGlance';
import { ageLabel, type ReviewTile } from './reviewTiles';

// The iPhone Dashboards tab home (design library project pentacle, board mobile, section
// "Future: Dashboards home"; sizes and colours from mobile/dashboards/dash.css).

// The mock's own snow palette (theme tokens snow*, the same in every theme, like a picture).
const SNOW = {
  get top() { return Tokens.palette.snowTop; }, get bottom() { return Tokens.palette.snowBottom; },
  get label() { return Tokens.palette.snowLabel; }, get dim() { return Tokens.palette.snowDim; },
  get total() { return Tokens.palette.snowTotal; }, get bar() { return Tokens.palette.snowBar; },
  get barZero() { return Tokens.palette.snowBarZero; }, get rule() { return Tokens.palette.snowRule; },
};

export type GlanceState<T> = { status: 'loading' } | { status: 'ready'; glance: T } | { status: 'failed' };

export function GroupLabel({ children, needs, testID }: { children: string; needs?: boolean; testID?: string }) {
  return <Text testID={testID} style={[styles.group, needs && styles.groupNeeds]}>{children}</Text>;
}

// Top-aligned cover: the picture keeps its proportions inside the frame and is cut at the bottom.
function Shot({ uri, aspect, style, testID }: { uri: string | null; aspect: number; style: object; testID?: string }) {
  return (
    <View testID={testID} style={[styles.shot, style]}>
      {uri ? <Image source={{ uri }} resizeMode="stretch" style={{ width: '100%', aspectRatio: aspect }} /> : null}
    </View>
  );
}

function TilePicture({ blob, aspect, phone, testID }: { blob: PentacleQuestionBlob; aspect: number; phone: boolean; testID: string }) {
  const { uri } = useQuestionPicture(blob);
  return <Shot uri={uri} aspect={aspect} style={phone ? styles.tilePhone : styles.tileWide} testID={testID} />;
}

export function InReviewRow({ tiles, now, onOpen }: { tiles: ReviewTile[]; now: number; onOpen: (tile: ReviewTile) => void }) {
  if (!tiles.length) return null;
  return (
    <View testID="dashboards-in-review">
      <GroupLabel needs testID="dashboards-in-review-label">{`IN REVIEW · ${tiles.length}`}</GroupLabel>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.asksScroll} contentContainerStyle={styles.asks} testID="dashboards-in-review-row">
        {tiles.map((tile, index) => (
          <Pressable key={tile.key} accessibilityRole="button" accessibilityLabel={`${tile.title}, ${tile.count} screens`}
            onPress={() => onOpen(tile)} style={styles.ask} testID={`dashboards-review-tile-${index}`}>
            <View style={styles.pic}>
              {tile.pictures.map((picture, at) => (
                <TilePicture key={at} blob={picture.blob} aspect={picture.aspect} phone={tile.phone} testID={`dashboards-review-tile-${index}-picture-${at}`} />
              ))}
              <Text style={styles.badge} testID={`dashboards-review-tile-${index}-count`}>{String(tile.count)}</Text>
            </View>
            <Text numberOfLines={1} style={styles.askTitle} testID={`dashboards-review-tile-${index}-title`}>{tile.title}</Text>
            <Text numberOfLines={1} style={styles.small} testID={`dashboards-review-tile-${index}-meta`}>{`${tile.boardId.toUpperCase()} · ${ageLabel(tile.createdAt, now)}`}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

function Chevron() {
  return (
    <Svg width={14} height={14} viewBox="0 0 16 16" fill="none">
      <Path d="m6 3 5 5-5 5" stroke={Tokens.palette.muted} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function DashboardCard({ id, name, line, mark, glance, onOpen }: {
  id: string;
  name: string;
  line?: string;
  mark?: string;
  glance?: React.ReactNode;
  onOpen: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={name} onPress={onOpen} style={styles.card} testID={`dashboard-selector-${id}`}>
      {glance}
      <View style={styles.foot}>
        <View style={styles.footText}>
          <View style={styles.nameRow}>
            <Text style={styles.name} testID={`dashboard-card-${id}-name`}>{name}</Text>
            {mark ? (
              <View style={styles.newMark} testID={`dashboard-card-${id}-changed`}>
                <View style={styles.newDot} />
                <Text style={styles.newText}>{mark}</Text>
              </View>
            ) : null}
          </View>
          {line ? <Text numberOfLines={1} style={styles.small} testID={`dashboard-card-${id}-line`}>{line}</Text> : null}
        </View>
        <Chevron />
      </View>
    </Pressable>
  );
}

// While a glance has not arrived its area is an empty panel of the same height.
export function GlancePending({ height, testID }: { height: number; testID: string }) {
  return <View testID={testID} style={[styles.glance, { height }]} />;
}

export const DESIGN_GLANCE_HEIGHT = 124;
export const SNOW_GLANCE_HEIGHT = 112;

export function DesignGlanceView({ glance }: { glance: DesignGlance }) {
  return (
    <View style={[styles.glance, styles.designGlance]} testID="dashboard-card-design-glance">
      {glance.boards.map((board, index) => (
        <Shot key={board.key} uri={board.uri} aspect={board.aspect} style={board.phone ? styles.designPhone : styles.designWide} testID={`design-glance-board-${index}`} />
      ))}
    </View>
  );
}

const oneDecimal = (value: number) => (Math.round(value * 10) / 10).toFixed(1);

export function SnowGlanceView({ glance }: { glance: SnowGlance }) {
  const peak = Math.max(0, ...glance.resorts.flatMap((resort) => resort.days));
  return (
    <View style={[styles.glance, styles.snowGlance]} testID="dashboard-card-snow-report-glance">
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id="snow" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={SNOW.top} />
            <Stop offset="1" stopColor={SNOW.bottom} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#snow)" />
      </Svg>
      {glance.resorts.map((resort, index) => (
        <View key={`${resort.name}-${index}`} style={[styles.resort, index < glance.resorts.length - 1 && styles.resortRule]} testID={`snow-glance-resort-${index}`}>
          <Text numberOfLines={1} style={styles.resortName}>{resort.name.toUpperCase()}</Text>
          <Text style={styles.resortTotal} testID={`snow-glance-resort-${index}-total`}>
            {resort.season == null ? '—' : String(Math.round(resort.season))}
            {resort.season == null ? null : <Text style={styles.resortUnit}>″</Text>}
          </Text>
          {resort.days.length ? (
            <>
              <View style={styles.bars} testID={`snow-glance-resort-${index}-bars`}>
                {resort.days.map((day, at) => (
                  <View key={at} style={[styles.bar, day > 0 && peak > 0
                    ? { height: `${Math.max(6, Math.round((day / peak) * 100))}%`, backgroundColor: SNOW.bar }
                    : { height: '4%', backgroundColor: SNOW.barZero }]} />
                ))}
              </View>
              <Text numberOfLines={1} style={styles.resortWeek} testID={`snow-glance-resort-${index}-week`}>{`${oneDecimal(resort.week ?? 0)}″ this week`}</Text>
            </>
          ) : null}
        </View>
      ))}
    </View>
  );
}

// "8:40 PM" in the phone's zone.
export function clockTime(at: string): string {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return '';
  const hours = date.getHours();
  return `${hours % 12 || 12}:${String(date.getMinutes()).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`;
}

const styles = themedStyles(() => ({
  group: { marginTop: 14, marginBottom: 9, color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 10, letterSpacing: 1.6 },
  groupNeeds: { color: Tokens.palette.amber },
  asksScroll: { marginHorizontal: -14 },
  asks: { gap: 10, paddingHorizontal: 14 },
  ask: { width: 158 },
  pic: { height: 100, borderRadius: 8, borderWidth: 1, borderColor: Tokens.palette.line, backgroundColor: Tokens.palette.panel, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, overflow: 'hidden' },
  shot: { overflow: 'hidden', backgroundColor: Tokens.palette.panelAlt, borderWidth: StyleSheet.hairlineWidth, borderColor: Tokens.palette.chipBorder },
  tileWide: { width: '84%', aspectRatio: 16 / 10, borderRadius: 3 },
  tilePhone: { height: '82%', aspectRatio: 440 / 956, borderRadius: 5 },
  badge: { position: 'absolute', right: 6, bottom: 6, minWidth: 22, height: 20, paddingHorizontal: 6, borderRadius: 4, overflow: 'hidden', backgroundColor: Tokens.palette.amber, color: Tokens.palette.onAccent, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 11, lineHeight: 20, textAlign: 'center' },
  askTitle: { marginTop: 8, color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 15.5 },
  small: { marginTop: 1, color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 9.5, letterSpacing: 0.4 },
  card: { borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 8, backgroundColor: Tokens.palette.panel, overflow: 'hidden', marginBottom: 12 },
  glance: { height: DESIGN_GLANCE_HEIGHT, backgroundColor: Tokens.palette.codePanel, borderBottomWidth: 1, borderBottomColor: Tokens.palette.rowLine },
  designGlance: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  designWide: { width: '36%', aspectRatio: 16 / 10, borderRadius: 3 },
  designPhone: { height: '82%', aspectRatio: 440 / 956, borderRadius: 6 },
  snowGlance: { height: SNOW_GLANCE_HEIGHT, flexDirection: 'row', alignItems: 'stretch', overflow: 'hidden' },
  resort: { flex: 1, paddingTop: 11, paddingHorizontal: 12, paddingBottom: 9, gap: 1 },
  resortRule: { borderRightWidth: 1, borderRightColor: SNOW.rule },
  resortName: { color: SNOW.label, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 9, letterSpacing: 1 },
  resortTotal: { marginTop: 2, color: SNOW.total, fontFamily: Fonts.rajdhani.bold, fontSize: 27, lineHeight: 27 },
  resortUnit: { color: SNOW.label, fontSize: 17 },
  bars: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 3, marginTop: 3, marginBottom: 4 },
  bar: { flex: 1, borderTopLeftRadius: 1.5, borderTopRightRadius: 1.5 },
  resortWeek: { color: SNOW.dim, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 9, letterSpacing: 0.2 },
  foot: { flexDirection: 'row', alignItems: 'center', paddingTop: 10, paddingRight: 12, paddingBottom: 11, paddingLeft: 14 },
  footText: { flex: 1, minWidth: 0 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 19 },
  newMark: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  newDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: Tokens.palette.green },
  newText: { color: Tokens.palette.green, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 9.5, letterSpacing: 0.4 },
}));
