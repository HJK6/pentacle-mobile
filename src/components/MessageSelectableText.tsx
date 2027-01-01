import React, { createContext, useContext, useId, useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, View, useWindowDimensions, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { logTelemetry, type MdInline } from 'pentacle-chat-core';
import { openMessageLink } from '../services/messageLinks';
import { Tokens } from '../../constants/Colors';
import { MOBILE_TELEMETRY_EVENTS } from '../services/mobileTelemetryEvents';
import type { MessageTextNativeProps, MessageTextRun, SelectionHostNativeProps } from '../../modules/pentacle-message-text';

export const MessageTextRow = createContext('message');
// A transcript row's position (oldest loaded row is 0) and the positions of its blocks
// (rowSelectionBlocks). Absent outside the transcript, where text has no order.
export type MessageSelectionOrderValue = { rowPosition: number; blockPositions: ReadonlyMap<string, number> };
export const MessageSelectionOrder = createContext<MessageSelectionOrderValue | null>(null);
// Set around messages that open nothing. Their text needs no selection, and it stands at its full height in
// the first frame: the native view reports its own height only after that.
export const MessageTextStill = createContext(false);
/** Out of reach in such a message: whatever is no text and does not only move sideways. */
export function StillPart({ children }: { children: React.ReactNode }) {
  return useContext(MessageTextStill) ? <View pointerEvents="none">{children}</View> : <>{children}</>;
}
type InlineStyles = Partial<Record<'strong' | 'em' | 'code' | 'link', StyleProp<TextStyle>>>;

type Props = {
  children?: React.ReactNode;
  nodes?: MdInline[];
  // Prebuilt runs of a prose group (proseGroupRuns); nodes and children are then unused.
  runs?: MessageTextRun[];
  style?: StyleProp<TextStyle>;
  inlineStyles?: InlineStyles;
  testID?: string;
  blockId?: string;
  shrinkToFit?: boolean;
  onNaturalWidth?: (width: number) => void;
  fallbackSelectable?: boolean;
};

export function messageTextRuns(nodes: MdInline[], style: StyleProp<TextStyle>, inlineStyles: InlineStyles = {}, fontScale = 1): MessageTextRun[] {
  const runs: MessageTextRun[] = [];
  const walk = (items: MdInline[], inherited: TextStyle, href?: string) => {
    for (const node of items) {
      if (node.type === 'strong' || node.type === 'em' || node.type === 'link') {
        walk(node.children, { ...inherited, ...StyleSheet.flatten(inlineStyles[node.type]) }, node.type === 'link' ? node.href : href);
      } else {
        const leaf = node.type === 'code' ? { ...inherited, ...StyleSheet.flatten(inlineStyles.code) } : inherited;
        runs.push({
          text: node.type === 'break' ? '\n' : node.value,
          fontFamily: leaf.fontFamily,
          fontSize: (leaf.fontSize ?? 14.5) * fontScale,
          lineHeight: (leaf.lineHeight ?? 22) * fontScale,
          color: typeof leaf.color === 'string' ? leaf.color : Tokens.palette.messageRunFallback,
          backgroundColor: typeof leaf.backgroundColor === 'string' ? leaf.backgroundColor : undefined,
          italic: leaf.fontStyle === 'italic',
          underline: leaf.textDecorationLine?.includes('underline') ?? false,
          href,
          alignment: leaf.textAlign ?? 'left',
        });
      }
    }
  };
  walk(nodes, StyleSheet.flatten(style) ?? {});
  return runs;
}

// One block of a prose group. Spacing and indents are in points and do not follow the font scale.
export type ProseBlock = {
  nodes: MdInline[];
  style: StyleProp<TextStyle>;
  marker?: { text: string; style: StyleProp<TextStyle> };
  spacingBefore: number;
  spacingAfter: number;
  headIndent: number;
};

// Joins blocks into one run list for a single native view: a newline ends each
// block, a list marker is a literal followed by a tab, and every run of a
// paragraph carries that paragraph's line height and paragraph attributes. A
// line break inside a block starts a continuation paragraph at the head indent.
export function proseGroupRuns(blocks: ProseBlock[], inlineStyles: InlineStyles = {}, fontScale = 1): MessageTextRun[] {
  const runs: MessageTextRun[] = [];
  blocks.forEach((block, index) => {
    const base = StyleSheet.flatten(block.style) ?? {};
    const shared: Pick<MessageTextRun, 'lineHeight' | 'alignment'> = { lineHeight: (base.lineHeight ?? 22) * fontScale, alignment: base.textAlign ?? 'left' };
    const parts = [
      ...(block.marker ? messageTextRuns([{ type: 'text', value: `${block.marker.text}\t` }], block.marker.style, {}, fontScale) : []),
      ...messageTextRuns(block.nodes, block.style, inlineStyles, fontScale),
    ].map((run) => ({ ...run, ...shared }));
    if (!parts.length) parts.push(...messageTextRuns([{ type: 'text', value: '' }], block.style, {}, fontScale));
    if (index < blocks.length - 1) {
      parts.push({ ...parts[parts.length - 1], text: '\n', href: undefined, underline: false, backgroundColor: undefined });
    }
    const pieces = parts.flatMap((run) => run.text.split(/(?<=\n)/).map((text) => ({ ...run, text })));
    const last = pieces.reduce((count, run, at) => count + (run.text.endsWith('\n') && at < pieces.length - 1 ? 1 : 0), 0);
    let paragraph = 0;
    for (const piece of pieces) {
      const attributes = {
        spacingBefore: paragraph === 0 && index > 0 ? block.spacingBefore : 0,
        spacingAfter: paragraph === last && index < blocks.length - 1 ? block.spacingAfter : 0,
        firstLineHeadIndent: paragraph === 0 ? 0 : block.headIndent,
        headIndent: block.headIndent,
        tabStop: block.marker ? block.headIndent : 0,
      };
      // Zero attributes are omitted, so a single paragraph keeps today's runs.
      const set = Object.fromEntries(Object.entries(attributes).filter(([, value]) => value !== 0));
      if (piece.text) runs.push({ ...piece, ...set });
      if (piece.text.endsWith('\n')) paragraph += 1;
    }
  });
  return runs;
}

// At least one line per paragraph plus paragraph spacing, used until the native measurement.
export function estimatedRunsHeight(runs: MessageTextRun[]): number {
  let height = 0;
  let open = false;
  for (const run of runs) {
    // A plain run can contain the whole message. A style change can also
    // split one line across several runs. Count line starts, not runs.
    for (let i = 0; i < run.text.length; i++) {
      if (!open) height += run.lineHeight + (run.spacingBefore ?? 0) + (run.spacingAfter ?? 0);
      open = run.text[i] !== '\n';
    }
  }
  return height || 22;
}

// The runs of a message as the native view draws them, one text for each paragraph that has its own spacing or indent.
function StillText({ runs, shrinkToFit, style, testID, onNaturalWidth }: { runs: MessageTextRun[]; shrinkToFit: boolean; style?: StyleProp<ViewStyle>; testID?: string; onNaturalWidth?: (width: number) => void }) {
  const spaced = runs.some((run) => run.spacingBefore || run.spacingAfter || run.headIndent);
  const paragraphs = runs.reduce<MessageTextRun[][]>((all, run) => {
    all[all.length - 1].push(run);
    if (spaced && run.text.endsWith('\n')) all.push([]);
    return all;
  }, [[]]).filter((paragraph) => paragraph.length);
  // The runs have the font scale already.
  const draw = (paragraph: MessageTextRun[], own?: TextStyle) => <Text allowFontScaling={false}
    style={[{ lineHeight: paragraph[0]?.lineHeight, fontSize: paragraph[0]?.fontSize, textAlign: paragraph[0]?.alignment as TextStyle['textAlign'] }, own]}
    onTextLayout={onNaturalWidth && (({ nativeEvent: { lines } }) => onNaturalWidth(Math.ceil(lines.reduce((sum, line) => sum + line.width, 0))))}>
    {paragraph.map((run, index) => <Text key={index} allowFontScaling={false} style={{ fontFamily: run.fontFamily, fontSize: run.fontSize, lineHeight: run.lineHeight, color: run.color,
      backgroundColor: run.backgroundColor, fontStyle: run.italic ? 'italic' : 'normal', textDecorationLine: run.underline ? 'underline' : 'none' }}>
      {spaced && index === paragraph.length - 1 ? run.text.replace(/\n$/, paragraph.length > 1 ? '' : ' ') : run.text}
    </Text>)}
  </Text>;
  return <View testID={testID} pointerEvents="none" style={style}>
    {paragraphs.map((paragraph, index) => {
      const [first] = paragraph;
      const marker = !!first.tabStop && first.text.endsWith('\t');
      return <View key={index} style={{ flexDirection: 'row', marginTop: first.spacingBefore, marginBottom: first.spacingAfter,
        paddingLeft: marker ? 0 : first.firstLineHeadIndent }}>
        {marker ? draw([{ ...first, text: first.text.slice(0, -1) }], { width: first.headIndent }) : null}
        {draw(marker ? paragraph.slice(1) : paragraph, shrinkToFit ? { flexShrink: 1 } : { flex: 1 })}
      </View>;
    })}
  </View>;
}

// The transcript's selection host on iOS; elsewhere the children alone.
export function TranscriptSelectionHost({ style, children, clearRequest, onExtendedSelection, onExtendedSelectionCopy }: Pick<SelectionHostNativeProps, 'clearRequest' | 'onExtendedSelection' | 'onExtendedSelectionCopy'> & {
  style?: StyleProp<ViewStyle>; children?: React.ReactNode;
}) {
  // Android and web keep the list exactly as it was: no wrapper.
  if (Platform.OS !== 'ios') return <>{children}</>;
  const Host = (require('../../modules/pentacle-message-text') as typeof import('../../modules/pentacle-message-text')).selectionHostView();
  return <Host style={style} testID="transcript-selection-host" clearRequest={clearRequest}
    onExtendedSelection={onExtendedSelection} onExtendedSelectionCopy={onExtendedSelectionCopy}>{children}</Host>;
}

let nativeView: React.ComponentType<MessageTextNativeProps> | undefined;
function nativeMessageText(): React.ComponentType<MessageTextNativeProps> {
  // Web/Android must never require the Apple-only view manager.
  if (!nativeView) nativeView = require('../../modules/pentacle-message-text').default as React.ComponentType<MessageTextNativeProps>;
  return nativeView;
}

export default function MessageSelectableText({ children, nodes, runs: groupRuns, style, inlineStyles, testID, blockId, onNaturalWidth, shrinkToFit = false, fallbackSelectable = true }: Props) {
  const rowId = useContext(MessageTextRow);
  const order = useContext(MessageSelectionOrder);
  const still = useContext(MessageTextStill);
  const blockPosition = blockId === undefined ? undefined : order?.blockPositions.get(blockId);
  const { fontScale } = useWindowDimensions();
  const localId = useId();
  const identity = `${rowId}:${blockId ?? localId}`;
  const runs = useMemo(() => groupRuns ?? messageTextRuns(nodes ?? [{ type: 'text', value: String(children ?? '') }], style, inlineStyles, fontScale), [groupRuns, nodes, children, style, inlineStyles, fontScale]);
  const contentKey = `${identity}:${runs.map((run) => run.text).join('')}`;
  const [measurement, setMeasurement] = useState<{ identity: string; contentKey: string; height: number; width: number; naturalWidth?: number }>();
  if (Platform.OS !== 'ios') return (
    <Text selectable={fallbackSelectable} selectionColor={Tokens.palette.green} style={style} testID={testID}
      onTextLayout={onNaturalWidth && (({ nativeEvent: { lines } }) => {
        // Android reports the shaped text one line at a time.
        onNaturalWidth(Math.ceil(lines.reduce((sum, line) => sum + line.width, 0)));
      })}>
      {children}
    </Text>
  );
  const base = StyleSheet.flatten(style) ?? {};
  if (still) return <StillText runs={runs} shrinkToFit={shrinkToFit} testID={testID} onNaturalWidth={onNaturalWidth}
    style={[style, { minHeight: (base.lineHeight ?? 22) * fontScale, alignSelf: 'stretch' }]} />;
  const NativeText = nativeMessageText();
  // Changed text keeps the last measured height of this identity until it is measured
  // again; the estimate is used only when it is larger.
  const measured = measurement?.identity === identity ? measurement : undefined;
  const height = measured?.contentKey === contentKey ? measured.height : Math.max(measured?.height ?? 0, estimatedRunsHeight(runs));
  // The native view tells its size only after it is drawn. Until then the same words as plain text, unseen, hold
  // exactly that room, so a bubble has its final size in the first frame and no row changes its height afterwards.
  return <View style={[style as StyleProp<ViewStyle>, { minHeight: (base.lineHeight ?? 22) * fontScale, alignSelf: 'stretch' },
    shrinkToFit && { alignSelf: 'flex-start', minWidth: 1, maxWidth: '100%' },
    measured && { height, width: shrinkToFit && measured.contentKey === contentKey ? measured.naturalWidth : undefined }]}>
  {measured ? null : <View testID="unseen-words" style={styles.unseen} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <StillText runs={runs} shrinkToFit={shrinkToFit} />
  </View>}
  <NativeText
    runs={runs}
    contentIdentity={identity}
    textIdentifier={testID ?? `message-text-${identity}`}
    selectionRowId={blockPosition === undefined ? undefined : rowId}
    selectionRowPosition={blockPosition === undefined ? undefined : order?.rowPosition}
    selectionBlockPosition={blockPosition}
    testID={testID ?? `message-text-${identity}`}
    style={StyleSheet.absoluteFill}
    onContentSize={({ nativeEvent }) => {
      if (nativeEvent.contentIdentity !== identity || !Number.isFinite(nativeEvent.height) || nativeEvent.height <= 0 || nativeEvent.width <= 0) return;
      onNaturalWidth?.(nativeEvent.naturalWidth);
      // The first shrink-to-fit layout can be just the one-point minimum.
      // Use its natural width to lay out the text, never its wrapped height.
      setMeasurement(previous => {
        const measuredHeight = shrinkToFit && nativeEvent.width <= 1
          ? (previous?.contentKey === contentKey ? previous.height : height)
          : nativeEvent.height;
        return previous?.contentKey === contentKey && previous.height === measuredHeight
          && previous.width === nativeEvent.width && previous.naturalWidth === nativeEvent.naturalWidth
          ? previous : { identity, contentKey, height: measuredHeight, width: nativeEvent.width, naturalWidth: nativeEvent.naturalWidth };
      });
    }}
    onLinkPress={({ nativeEvent }) => {
      if (runs.some((run) => run.href === nativeEvent.href)) openMessageLink(nativeEvent.href);
    }}
    onSelectionChange={({ nativeEvent }) => {
      const { start, end, length } = nativeEvent;
      const textLength = runs.reduce((sum, run) => sum + run.text.length, 0);
      if (![start, end, length].every(Number.isInteger) || start < 0 || end < start || end > textLength || end - start !== length) return;
      logTelemetry(MOBILE_TELEMETRY_EVENTS.CHAT_MESSAGE_SELECTION_CHANGED as Parameters<typeof logTelemetry>[0], {
        subsystem: 'chat', bug_ref: 'message_native_text_selection_2026_10', row_id: rowId,
        block_id: blockId ?? localId, start, end, length,
      });
    }}
    onFontError={({ nativeEvent }) => {
      logTelemetry(MOBILE_TELEMETRY_EVENTS.CHAT_MESSAGE_SELECTION_FONT_ERROR as Parameters<typeof logTelemetry>[0], {
        subsystem: 'chat', bug_ref: 'message_native_text_selection_2026_10', font_family: nativeEvent.fontFamily,
      });
    }}
  />
  </View>;
}

const styles = StyleSheet.create({ unseen: { opacity: 0 } });
