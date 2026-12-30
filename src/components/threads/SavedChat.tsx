import React, { useEffect, useReducer, useRef } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';
import { ASSISTANT_STREAM_ID } from '../../services/assistantIdentity';
import { useChatTimeZone } from '../../services/chatTimeZone';
import { localizeUtcInText, peekEventsForStream, selectSessionDetail, splitFencedText, type PentacleStreamState } from 'pentacle-chat-core';
import { selectStreamEventsLoadState, usePentacleStreamSelectorWhen } from '../../services/pentacleStream';
import { confirmedRow, useSavedChat, type SavedChat as Saved, type SavedMessage } from '../../services/savedThreads';
import { chatSessionReady, type ThreadLead } from '../../services/threadLedger';
import Starfield from '../Starfield';
import { AssistantWords, hostChrome, movesSideways, OwnWords } from '../chat/Chat';
import { MessageTextStill } from '../MessageSelectableText';
import { plainInlineMarkdown } from '../../utils/plainInlineMarkdown';
import { OPEN_WAIT_MS } from './useThreadFactDisplay';

const DAY = 24 * 60 * 60_000;
/** The clock, and the day when it was not within the last one. */
function savedTime(at: number | string | undefined, now = Date.now()) {
  const date = new Date(at ?? NaN);
  if (!Number.isFinite(date.getTime())) return '';
  const clock = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return now - date.getTime() < DAY ? clock : `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${clock}`;
}

/** What a screen reader says for a message: its prose without Markdown signs, its code as written. */
function spokenWords(text: string) {
  return splitFencedText(text).map(({ source, code }) => code ?? plainInlineMarkdown(source)).filter(Boolean).join('\n');
}

/** Saved messages, drawn as in the live chat. Nothing can be sent, opened or answered from here: a finger only moves code and tables sideways. */
function SavedChat({ chat, streamId, header }: { chat: Saved; streamId?: string; header: React.ReactNode }) {
  const { palette: p } = useActiveTheme();
  const zone = useChatTimeZone();
  // What the person wrote since stands below the saved messages until the live chat shows it.
  const waiting = usePentacleStreamSelectorWhen(!!streamId, state => JSON.stringify((streamId && selectSessionDetail(state as PentacleStreamState, streamId,
    { includeDraft: false })?.transcriptItems || []).flatMap(row => row.isUser && row.optimisticId && !confirmedRow(row) && (row.text.trim() || row.attachments?.length)
    ? [{ mine: true, text: [...(row.attachments ?? []).map(file => file.filename ?? 'Photo'), row.text.trim()].filter(Boolean).join('\n'), note: row.sendState === 'failed' ? 'Failed sending' : 'Queued' }] : [])));
  const rows: (SavedMessage & { note?: string })[] = [...chat.rows, ...JSON.parse(waiting ?? '[]')];
  // The colours of the live chat, whose session is not known yet.
  const chrome = hostChrome((streamId ?? '').split(':')[0], streamId === ASSISTANT_STREAM_ID ? 'assistant_composite' : undefined);
  const renderItem = ({ item, index }: { item: SavedMessage & { note?: string }; index: number }) => <View testID="saved-message" pointerEvents={!item.points && movesSideways(item.text, item.mine) ? 'box-none' : 'none'} style={[styles.row, item.mine ? styles.mine : styles.theirs,
    item.mine && { backgroundColor: p.greenWash, borderColor: p.line }]}>
    {item.mine ? <MessageTextStill.Provider value><OwnWords text={item.text} timestamp={item.at} points={item.points} /></MessageTextStill.Provider>
      : <View accessible accessibilityLabel={spokenWords(localizeUtcInText(item.text, item.at))}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.words}><MessageTextStill.Provider value><AssistantWords id={`saved-${rows.length - index}`} text={item.text} timestamp={item.at} chrome={chrome} /></MessageTextStill.Provider></View>
      </View>}
    {item.note || item.at ? <Text style={[styles.time, { color: p.muted }]}>{item.note ?? savedTime(item.at)}</Text> : null}
  </View>;
  return <View testID="saved-chat" style={[StyleSheet.absoluteFill, { backgroundColor: p.ink }]}>
    <View pointerEvents="none" style={StyleSheet.absoluteFill}><Starfield /></View>
    {header}
    <FlatList inverted data={rows.reverse()} extraData={zone} keyExtractor={(_, index) => String(rows.length - index)}
      renderItem={renderItem} contentContainerStyle={styles.list} />
  </View>;
}

/**
 * Whether the chat of this agent has rows, or the answer that it has none. To replace saved text its agent has to
 * be ready, too, and the rows have to be ones that the chat draws and the service has confirmed: a message that
 * still waits for a connection stands alone in the chat.
 */
function useLiveRows(streamId: string | undefined, chat: ThreadLead | null | undefined, replaces: boolean, enabled: boolean) {
  return usePentacleStreamSelectorWhen(enabled && !!streamId, state => !!streamId && (!replaces || !chat || chatSessionReady(state.sessions, chat))
    && (selectStreamEventsLoadState(state, streamId).currentGenerationComplete || (peekEventsForStream(state as PentacleStreamState, streamId).length > 0
      && (!replaces || !!selectSessionDetail(state as PentacleStreamState, streamId, { includeDraft: false })?.transcriptItems.some(confirmedRow)))));
}

/**
 * Saved messages lie over the live screen while it loads behind them, out of reach, and leave with its first
 * rows. They do not come back in the same visit.
 */
export function SavedCover({ thread, chat, streamId = chat?.stream_id, loading = false, off = false, header, children }: {
  thread: string; /** The agent whose chat this is. */ chat?: ThreadLead | null; streamId?: string; /** The live screen has nothing to show yet. */ loading?: boolean;
  /** The service has said something else about this thread. */ off?: boolean; header: React.ReactNode; children: (covered: boolean) => React.ReactNode;
}) {
  const saved = useSavedChat(thread);
  // A chat whose rows the app still holds is live from its first frame.
  const passed = useRef<boolean | undefined>(undefined);
  const rows = useLiveRows(streamId, chat, !!saved, !passed.current);
  const ready = !loading && (!streamId || rows);
  passed.current ??= ready;
  const [, pass] = useReducer((count: number) => count + 1, 0);
  // With nothing saved there is nothing to replace. Otherwise the live screen first ends its own short wait
  // behind the saved text, so no loading sign comes between the two.
  if (off || (ready && !saved)) passed.current = true;
  const covered = !!saved && !passed.current;
  useEffect(() => {
    if (!covered || !ready) return;
    const timer = setTimeout(() => { passed.current = true; pass(); }, OPEN_WAIT_MS);
    return () => clearTimeout(timer);
  }, [covered, ready]);
  return <View style={styles.fill}>
    <View style={styles.fill} pointerEvents={covered ? 'none' : 'auto'} accessibilityElementsHidden={covered}
      importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}>{children(covered)}</View>
    {covered ? <SavedChat chat={saved} streamId={streamId} header={header} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { paddingHorizontal: 14, paddingVertical: 10, gap: 14 },
  row: { gap: 4 },
  // As wide as the live bubble with its edge, so the lines break at the same words.
  mine: { alignSelf: 'flex-end', maxWidth: '84%', borderWidth: 1, borderTopLeftRadius: 10, borderBottomRightRadius: 10, paddingHorizontal: 13, paddingVertical: 10 },
  theirs: { alignSelf: 'stretch' },
  words: { gap: 6 },
  time: { fontFamily: Fonts.rajdhani.medium, fontSize: 12 },
});
