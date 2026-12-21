import React, { useEffect, useMemo, useState } from 'react';
import { Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';
import { MicGlyph } from '../voice/VoiceGlyphs';
import { ThreadTranscript } from './ThreadTranscript';
import type { ThreadTimeline } from '../../services/threadLedger';
import type { ThreadIntentEntry } from '../../services/outboxStore';

/** View data is supplied by the caller. It is not an authorization or wire contract. */
export type ThreadMessageView = { id: string; text: string; kind: 'input' | 'reply' | 'event'; label?: string; author?: string; source?: Readonly<Record<string, unknown>>; requestId?: string; localIntent?: boolean };
export type ThreadView = {
  id: string;
  title: string;
  lane: string | null;
  mark: string;
  color: string;
  lightColor: string;
  preview: string;
  activity: string;
  activityOrder: number;
  unread?: boolean;
  unavailable?: boolean;
  messages: readonly ThreadMessageView[];
  pages?: readonly ThreadTimeline[];
};

type Props = { threads: readonly ThreadView[]; selectedThreadId?: string | null; onSelectThread?: (threadId: string | null) => void; loadingEarlier?: boolean; onLoadEarlier?: (threadId: string, cursor: unknown) => void; drafts?: Readonly<Record<string, string>>; onDraftChange?: (threadId: string, text: string) => void; onSend?: (threadId: string, text: string) => void; sendEnabled?: boolean; sendPending?: boolean; intents?: readonly ThreadIntentEntry[]; recovery?: React.ReactNode };

function ThreadMark({ path, color }: { path: string; color: string }) {
  return <Svg width={20} height={20} viewBox="0 0 16 16" accessible={false}>
    <Path testID="thread-mark-path" d={path} stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </Svg>;
}

/** The base view deliberately performs no network requests or sends. */
export function ThreadBrowser({ threads, selectedThreadId, onSelectThread, onLoadEarlier, loadingEarlier, drafts, onDraftChange, onSend, sendEnabled = false, sendPending = false, intents = [], recovery }: Props) {
  const { palette: p, scheme } = useActiveTheme();
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [composerHeight, setComposerHeight] = useState(64);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (event) => setKeyboardHeight(Math.max(0, event.endCoordinates.height)));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardHeight(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const [order, setOrder] = useState<'lane' | 'recent'>('lane');
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const selectedId = selectedThreadId === undefined ? localSelectedId : selectedThreadId;
  const select = (id: string | null) => { if (selectedThreadId === undefined) setLocalSelectedId(id); onSelectThread?.(id); };
  const selected = threads.find((thread) => thread.id === selectedId);
  const groups = useMemo(() => {
    const sorted = [...threads].sort((a, b) => b.activityOrder - a.activityOrder || a.id.localeCompare(b.id));
    if (order === 'recent') return [{ title: 'RECENT', threads: sorted }];
    const grouped = new Map<string, ThreadView[]>();
    for (const thread of sorted) {
      const label = thread.lane || 'No lane';
      const group = grouped.get(label) || [];
      group.push(thread);
      grouped.set(label, group);
    }
    return [...grouped.entries()]
      .sort(([a], [b]) => a === 'No lane' ? -1 : b === 'No lane' ? 1 : a.localeCompare(b))
      .map(([title, rows]) => ({ title: title.toUpperCase(), threads: rows }));
  }, [threads, order]);
  const color = (thread: ThreadView) => scheme === 'light' ? thread.lightColor : thread.color;
  const mark = (thread: ThreadView) => <View style={[styles.mark, { backgroundColor: color(thread) }]}><ThreadMark path={thread.mark} color={p.onAccent} /></View>;

  if (selected) return <View style={[styles.screen, { backgroundColor: p.ink }]}>
    <View style={[styles.header, { borderBottomColor: p.line }]}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to threads" onPress={() => select(null)} style={[styles.back, { borderColor: p.lineStrong }]}><Text style={[styles.backText, { color: p.dim }]}>‹</Text></Pressable>
      {mark(selected)}
      <View style={styles.headerTitle}><Text style={[styles.title, { color: p.text }]}>{selected.title}</Text><Text style={[styles.meta, { color: p.muted }]}>{(selected.lane || 'No lane').toUpperCase()}</Text></View>
    </View>
    {selected.unavailable ? <Text accessibilityRole="alert" style={{ color: p.muted, padding: 14 }}>Thread unavailable</Text> : null}
    <View style={{ flex: 1, marginBottom: composerHeight + keyboardHeight }}><ThreadTranscript key={selected.id} recovery={recovery} intents={intents} messages={selected.messages} pages={selected.pages} loadingEarlier={loadingEarlier} onLoadEarlier={onLoadEarlier ? (cursor) => onLoadEarlier(selected.id, cursor) : undefined} chrome={{ header: p.ink, accent: p.green, surface: p.panel, border: p.line, title: selected.title }} /></View>
    <View testID="thread-composer-wrap" onLayout={(event) => { const height = Math.ceil(event.nativeEvent.layout.height); setComposerHeight((old) => Math.abs(old - height) > 1 ? height : old); }} style={[styles.composer, { borderTopColor: p.line, bottom: keyboardHeight, paddingBottom: keyboardHeight > 0 ? 8 : 24 }]}>
      <View style={[styles.composerBox, { borderColor: p.greenBorder, backgroundColor: p.composer }]}>
        <ThreadMark path={selected.mark} color={color(selected)} />
        <TextInput accessibilityLabel={`Message ${selected.title}`} accessibilityState={{ disabled: !onDraftChange }} editable={!!onDraftChange} value={drafts?.[selected.id] ?? ''} onChangeText={(text) => onDraftChange?.(selected.id, text)} placeholder={`Message ${selected.title}...`} placeholderTextColor={p.muted} multiline style={[styles.composerText, { color: p.text }]} />
      </View>
      {onSend && (drafts?.[selected.id] ?? '').trim() ? <Pressable accessibilityRole="button" accessibilityLabel="Send message" accessibilityState={{ disabled: !sendEnabled || sendPending }} disabled={!sendEnabled || sendPending} onPress={() => onSend(selected.id, drafts?.[selected.id] ?? '')} style={[styles.voice, { borderColor: p.greenBorder, opacity: sendEnabled && !sendPending ? 1 : 0.45 }]}><Text style={{ color: p.green, fontSize: 20 }}>↑</Text></Pressable> : <View accessibilityLabel="Voice unavailable" accessibilityState={{ disabled: true }} style={[styles.voice, { borderColor: p.greenBorder }]}><MicGlyph color={p.green} /></View>}
    </View>
  </View>;

  return <View style={[styles.screen, { backgroundColor: p.ink }]}>
    <View style={[styles.header, { borderBottomColor: p.line }]}>
      <Text accessibilityRole="header" style={[styles.heading, { color: p.text }]}>Threads</Text>
      <View style={[styles.toggle, { borderColor: p.lineStrong }]}>
        {(['lane', 'recent'] as const).map((value) => <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: order === value }} onPress={() => setOrder(value)} style={[styles.toggleButton, order === value && { backgroundColor: p.greenWash }]}><Text style={[styles.toggleText, { color: order === value ? p.green : p.muted }]}>{value === 'lane' ? 'BY LANE' : 'RECENT'}</Text></Pressable>)}
      </View>
    </View>
    <ScrollView contentContainerStyle={styles.list}>
      {groups.map((group) => <View key={group.title}>
        <Text style={[styles.group, { color: p.muted }]}>{group.title}</Text>
        {group.threads.map((thread) => <Pressable key={thread.id} accessibilityRole="button" accessibilityLabel={`Open ${thread.title}`} onPress={() => select(thread.id)} style={[styles.row, { borderBottomColor: p.rowLine }]}>
          {mark(thread)}
          <View style={styles.rowText}><Text numberOfLines={1} style={[styles.title, { color: p.text }]}>{thread.title}</Text><Text numberOfLines={2} style={[styles.preview, { color: p.dim }]}>{thread.preview}</Text></View>
          <View style={styles.rowEnd}><Text style={[styles.meta, { color: p.muted }]}>{thread.activity}</Text>{thread.unread ? <View accessibilityLabel="Unread" style={[styles.dot, { backgroundColor: color(thread) }]} /> : null}</View>
        </Pressable>)}
      </View>)}
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 }, header: { minHeight: 64, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: StyleSheet.hairlineWidth }, heading: { fontFamily: Fonts.rajdhani.bold, fontSize: 21, flex: 1 }, headerTitle: { flex: 1 }, title: { fontFamily: Fonts.rajdhani.bold, fontSize: 17 }, meta: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 9, letterSpacing: 0.3 }, toggle: { flexDirection: 'row', borderWidth: 1, borderRadius: 3 }, toggleButton: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 10 }, toggleText: { fontFamily: Fonts.jetBrainsMono.bold, fontSize: 9 }, list: { paddingHorizontal: 14, paddingBottom: 24 }, group: { fontFamily: Fonts.jetBrainsMono.bold, fontSize: 10, letterSpacing: 1.5, marginTop: 20, marginBottom: 4 }, row: { flexDirection: 'row', alignItems: 'center', minHeight: 68, gap: 11, borderBottomWidth: StyleSheet.hairlineWidth }, mark: { width: 36, height: 36, justifyContent: 'center', alignItems: 'center', borderTopLeftRadius: 6, borderBottomRightRadius: 6 }, rowText: { flex: 1 }, preview: { fontFamily: Fonts.rajdhani.medium, fontSize: 14, lineHeight: 17 }, rowEnd: { alignSelf: 'stretch', alignItems: 'flex-end', justifyContent: 'center', gap: 9 }, dot: { width: 7, height: 7, borderRadius: 4 }, back: { width: 40, height: 40, borderWidth: 1, borderRadius: 4, alignItems: 'center', justifyContent: 'center' }, backText: { fontSize: 28, lineHeight: 30 }, history: { paddingHorizontal: 20, paddingVertical: 16, gap: 15 }, message: { alignSelf: 'stretch' }, messageText: { fontFamily: Fonts.rajdhani.medium, fontSize: 16, lineHeight: 22 }, input: { alignSelf: 'flex-end', maxWidth: '88%', borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10 }, inputText: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 12, lineHeight: 19 }, composer: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth }, composerBox: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 4, paddingHorizontal: 10 }, composerText: { flex: 1, fontFamily: Fonts.rajdhani.medium, fontSize: 15, paddingVertical: 0 }, voice: { width: 44, height: 44, borderWidth: 1, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
