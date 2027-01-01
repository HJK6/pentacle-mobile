import React, { createContext, useContext, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { MESSAGE_DUTY_LABELS, threadMarks, type PentacleTranscriptItem, type ThreadOrigin } from 'pentacle-chat-core';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';
import { savedLaneDecoration } from '../../services/threadViewModels';
import { savedThreads, type SavedMessage } from '../../services/savedThreads';
import { SavedPlace } from './SavedPlace';
import { ThreadMark } from '../threads/ThreadMark';

export type ThreadLabel = { id: string; title: string; mark: string; color: string; writable: boolean };
export type Quote = NonNullable<Extract<ThreadOrigin, {direction:'from'}>['parent']>;
type Links = {
  static?: boolean;
  labels: ReadonlyMap<string, ThreadLabel>;
  open: (id: string) => void;
  quote: (source: Quote, id: string) => void;
  reply: (id: string, messageId?: string) => void;
};
export const OriginContext = createContext<Links | null>(null);

/**
 * The thread labels of a saved chat: names from the saved list and from the saved origins, in the colour the list
 * showed last. Nothing opens from them and none takes a reply.
 */
export function savedLabels(rows: readonly Pick<SavedMessage, 'origin' | 'row' | 'to'>[], muted: string, light: boolean): Map<string, ThreadLabel> {
  const labelled = new Map<string, ThreadLabel>();
  const titles = savedThreads.titles(), swatches = savedThreads.swatches();
  for (const row of rows) {
    if (row.origin && !titles.has(row.origin.threadId)) titles.set(row.origin.threadId, row.origin.title);
    const from = row.row?.threadOrigin;
    if (from?.direction === 'from' && from.title && !titles.has(from.threadId)) titles.set(from.threadId, from.title);
    for (const id of row.to ?? []) if (!titles.has(id)) titles.set(id, '');
  }
  const marks = threadMarks([...titles.keys()]);
  for (const [id, title] of titles) if (title) {
    const paint = savedLaneDecoration(swatches.get(id), muted);
    labelled.set(id, { id, title, mark: marks.get(id)!, color: light ? paint.lightColor : paint.color, writable: false });
  }
  return labelled;
}
/** Made once for a copy and a theme: every message of a chat asks for them. */
const kept = new WeakMap<object, { paint: string; labels: Map<string, ThreadLabel> }>();
function keptLabels(rows: readonly SavedMessage[], muted: string, light: boolean) {
  const paint = muted + light, before = kept.get(rows);
  if (before?.paint === paint) return before.labels;
  const labels = savedLabels(rows, muted, light);
  kept.set(rows, { paint, labels });
  return labels;
}

function Link({ label, open, named, outgoing }: {
  label: ThreadLabel; open: Links['open']; named: boolean; outgoing?: boolean;
}) {
  const [tip, setTip] = useState(false);
  const { palette } = useActiveTheme();
  const target = [styles.target, named && (outgoing ? styles.outgoingName : styles.named)];
  const content = <>
    <ThreadMark path={label.mark} color={label.color} size={16} />
    {named && <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.meta, {color:palette.dim}]}>{label.title}</Text>}
  </>;
  if (useContext(OriginContext)?.static) return <View style={target}>{content}</View>;
  return <Pressable accessibilityRole="button" accessibilityLabel={'Open ' + label.title}
    testID={outgoing ? 'thread-origin-' + label.id : undefined}
    onPress={() => open(label.id)} onLongPress={() => setTip(true)} onPressOut={() => setTip(false)}
    style={target}>
    {content}
    {tip && <Text numberOfLines={2} style={[styles.tip, {backgroundColor:palette.panel, color:palette.text}]}>{label.title}</Text>}
  </Pressable>;
}

export function ThreadOriginRow({ origin, messageId, duty, shownReply, shownQuote, children }: {
  origin: ThreadOrigin; messageId?: string; duty?: PentacleTranscriptItem['duty']; children: React.ReactNode;
  /** The saved picture showed the Reply arrow here. It stands, and takes no tap, until the thread is read. */ shownReply?: boolean;
  shownQuote?: string;
}) {
  const links = useContext(OriginContext);
  const place = useContext(SavedPlace);
  const { palette, scheme } = useActiveTheme();
  if (!links) return <>{children}</>;
  if (origin.direction === 'for') {
    // The live labels are read after the rows. Until then a message keeps the label that the saved picture showed.
    const shown = !links.static && !links.labels.size && place?.shown && !place.spent.has('labels') ? keptLabels(place.shown.rows, palette.muted, scheme === 'light') : undefined;
    const labels = origin.threadIds.flatMap(id => links.labels.get(id) ?? shown?.get(id) ?? []);
    return <>{children}{!!labels.length && <View style={styles.outgoing}>
      {labels.map(label => <Link key={label.id} label={label} open={links.open} named={origin.threadIds.length === 1} outgoing />)}
      {duty && labels.length === 1 && labels[0].id === duty.threadId && <Text testID={'thread-duty-' + duty.threadId}
        style={[styles.meta, styles.duty, {color:palette.dim}]}>· {MESSAGE_DUTY_LABELS[duty.state]}</Text>}
    </View>}</>;
  }
  // The accepted publication owns its name and link. An independently read
  // record can decorate it and enable Reply, but may predate a rename.
  const id = origin.threadId;
  const record = links.labels.get(id);
  const swatch = origin.colorKey && savedLaneDecoration(origin.colorKey, palette.muted);
  const label = origin.title ? {
    id, title:origin.title, mark:record?.mark ?? threadMarks([id]).get(id)!,
    color:swatch ? (scheme === 'light' ? swatch.lightColor : swatch.color) : record?.color ?? palette.muted,
    writable:record?.writable ?? !!shownReply,
  } : record;
  if (!label) return <>{children}</>;
  // A message without words, such as a photo, leaves nothing to quote.
  const parent = origin.parent?.preview ? origin.parent : undefined;
  const preview = links.static ? shownQuote || parent?.preview : parent?.preview;
  // Paint on the same native bounds as the rail, even when a reply reflows.
  return <View testID={preview ? 'thread-quoted-answer-' + label.id : 'thread-named-answer-' + label.id}
    style={[styles.answer, {
      borderLeftColor: label.color,
      experimental_backgroundImage: `linear-gradient(to right, ${label.color}1a, ${label.color}00)`,
    }]}>
    <View style={styles.header}>
      <Link label={label} open={links.open} named={!preview} />
      {!!preview && <Pressable disabled={links.static} accessibilityRole="button" accessibilityLabel={'Show original message in ' + label.title}
        onPress={links.static || !parent ? undefined : () => links.quote(parent, label.id)} testID={'thread-quote-' + label.id} style={styles.quote}>
        <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.meta, {color:palette.dim}]}>“{preview}”</Text>
      </Pressable>}
      {(links.static ? shownReply : label.writable) && <Pressable accessibilityRole="button" accessibilityLabel={'Reply in ' + label.title} disabled={links.static || !record?.writable}
        onPress={links.static ? undefined : () => links.reply(label.id, messageId)} testID={'thread-reply-' + label.id} style={styles.target}>
        <Svg width={18} height={18} viewBox="0 0 18 18" accessible={false}>
          <Path d="M7 4L3 8L7 12M3 8H10Q15 8 15 14" stroke={palette.dim} strokeWidth={1.8} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </Pressable>}
    </View>
    {children}
  </View>;
}

const styles = StyleSheet.create({
  outgoing: { flexDirection:'row', flexWrap:'wrap', justifyContent:'flex-end', alignItems:'center' },
  answer: { borderLeftWidth:2, paddingHorizontal:12, paddingBottom:10 },
  header: { flexDirection:'row', alignItems:'center', marginLeft:-12 },
  quote: { flex:1, minWidth:0, minHeight:44, justifyContent:'center' },
  target: { minWidth:44, minHeight:44, flexDirection:'row', alignItems:'center', justifyContent:'center', gap:6 },
  named: { flex:1, justifyContent:'flex-start', paddingLeft:14 },
  outgoingName: { maxWidth:'100%', flexShrink:1, justifyContent:'flex-end' },
  duty: { flexShrink:0, marginLeft:6 },
  meta: { flexShrink:1, fontFamily:Fonts.rajdhani.medium, fontSize:14.5, lineHeight:19 },
  tip: { position:'absolute', bottom:38, maxWidth:160, minWidth:94, padding:6, borderRadius:5, zIndex:2 },
});
