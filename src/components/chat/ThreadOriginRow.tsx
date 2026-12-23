import React, { createContext, useContext, useId, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import type { ThreadOrigin } from 'pentacle-chat-core';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';
import { ThreadMark } from '../threads/ThreadMark';

export type ThreadLabel = { id: string; title: string; mark: string; color: string; writable: boolean };
export type Quote = NonNullable<Extract<ThreadOrigin, {direction:'from'}>['parent']>;
type Links = {
  labels: ReadonlyMap<string, ThreadLabel>;
  open: (id: string) => void;
  quote: (source: Quote, id: string) => void;
  reply: (id: string) => void;
};
export const OriginContext = createContext<Links | null>(null);

function Link({ label, open, named, outgoing }: {
  label: ThreadLabel; open: Links['open']; named: boolean; outgoing?: boolean;
}) {
  const [tip, setTip] = useState(false);
  const { palette } = useActiveTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={'Open ' + label.title}
    testID={outgoing ? 'thread-origin-' + label.id : undefined}
    onPress={() => open(label.id)} onLongPress={() => setTip(true)} onPressOut={() => setTip(false)}
    style={[styles.target, named && (outgoing ? styles.outgoingName : styles.named)]}>
    <ThreadMark path={label.mark} color={label.color} size={16} />
    {named && <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.meta, {color:palette.dim}]}>{label.title}</Text>}
    {tip && <Text numberOfLines={2} style={[styles.tip, {backgroundColor:palette.panel, color:palette.text}]}>{label.title}</Text>}
  </Pressable>;
}

export function ThreadOriginRow({ origin, children }: {origin: ThreadOrigin; children: React.ReactNode}) {
  const links = useContext(OriginContext);
  const { palette } = useActiveTheme();
  const gradient = 'origin' + useId().replace(/[^a-z0-9]/gi, '');
  if (!links) return <>{children}</>;
  if (origin.direction === 'for') {
    const labels = origin.threadIds.flatMap(id => links.labels.get(id) ?? []);
    return <>{children}{!!labels.length && <View style={styles.outgoing}>
      {labels.map(label => <Link key={label.id} label={label} open={links.open} named={origin.threadIds.length === 1} outgoing />)}
    </View>}</>;
  }
  const label = links.labels.get(origin.threadId);
  if (!label) return <>{children}</>;
  const parent = origin.parent;
  return <View testID={parent ? 'thread-quoted-answer-' + label.id : 'thread-named-answer-' + label.id} style={[styles.answer, {borderLeftColor:label.color}]}>
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%">
        <Defs><LinearGradient id={gradient} x1="0" x2="1" y1="0" y2="0">
          <Stop offset="0" stopColor={label.color} stopOpacity={0.1} />
          <Stop offset="1" stopColor={label.color} stopOpacity={0} />
        </LinearGradient></Defs>
        <Rect width="100%" height="100%" fill={'url(#' + gradient + ')'} />
      </Svg>
    </View>
    <View style={styles.header}>
      <Link label={label} open={links.open} named={!parent} />
      {parent && <Pressable accessibilityRole="button" accessibilityLabel={'Show original message in ' + label.title}
        onPress={() => links.quote(parent, label.id)} testID={'thread-quote-' + label.id} style={styles.quote}>
        <Text numberOfLines={1} ellipsizeMode="tail" style={[styles.meta, {color:palette.dim}]}>“{parent.preview}”</Text>
      </Pressable>}
      {label.writable && <Pressable accessibilityRole="button" accessibilityLabel={'Reply in ' + label.title}
        onPress={() => links.reply(label.id)} testID={'thread-reply-' + label.id} style={styles.target}>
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
  meta: { flexShrink:1, fontFamily:Fonts.rajdhani.medium, fontSize:14.5, lineHeight:19 },
  tip: { position:'absolute', bottom:38, maxWidth:160, minWidth:94, padding:6, borderRadius:5, zIndex:2 },
});
