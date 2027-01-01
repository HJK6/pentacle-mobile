import React, { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';
import { ASSISTANT_STREAM_ID } from '../../services/assistantIdentity';
import { useChatTimeZone } from '../../services/chatTimeZone';
import { localizeUtcInText, peekEventsForStream, selectSessionDetail, splitFencedText, threadMarks, type PentacleStreamState } from 'pentacle-chat-core';
import { selectStreamEventsLoadState, usePentacleStreamSelectorWhen } from '../../services/pentacleStream';
import { confirmedRow, savedThreads, useSavedChat, type SavedChat as Saved, type SavedMessage } from '../../services/savedThreads';
import { chatSessionReady, type ThreadLead } from '../../services/threadLedger';
import Starfield from '../Starfield';
import { answerClock, AssistantWords, EMPTY_COMPOSER_HEIGHT, hostChrome, movesSideways, SavedOwnRow, OwnWords, RowTimestamp, SentCaption, StillComposer, StillEventLines, StillRow, transcriptSpacing } from '../chat/Chat';
import { StillFilingCards } from './ThreadFilingCards';
import { RecapWords } from './ThreadRecapNote';
import { StillQuestionCard } from '../questions/QuestionCardStill';
import { StillAnsweredCard } from '../questions/QuestionDeckCard';
import { OriginContext, ThreadOriginRow, type ThreadLabel } from '../chat/ThreadOriginRow';
import { SavedPlace } from '../chat/SavedPlace';
import { MessageTextStill } from '../MessageSelectableText';
import { plainInlineMarkdown } from '../../utils/plainInlineMarkdown';
import { OPEN_WAIT_MS } from './useThreadFactDisplay';

/** What a screen reader says for a message: its prose without Markdown signs, its code as written. */
function spokenWords(text: string) {
  return splitFencedText(text).map(({ source, code }) => code ?? plainInlineMarkdown(source)).filter(Boolean).join('\n');
}

type Row = SavedMessage & { note?: string };

const nothing = () => undefined;
/** Saved messages, drawn as in the live chat. Nothing can be sent, opened or answered from here: a finger only moves code and tables sideways. */
function SavedChat({ chat, streamId, direct, header, lineColor }: { chat: Saved; streamId?: string; /** The chat of one agent, whose draft stands under its stream. */ direct: boolean; header: React.ReactNode;
  /** The lane colour of a thread, for the marks of its lines. */ lineColor?: string }) {
  const { palette: p, scheme } = useActiveTheme();
  const zone = useChatTimeZone();
  const [field, setField] = useState(EMPTY_COMPOSER_HEIGHT);
  // What the person wrote since stands below the saved messages until the live chat shows it.
  const waiting = usePentacleStreamSelectorWhen(!!streamId, state => JSON.stringify((streamId && selectSessionDetail(state as PentacleStreamState, streamId,
    { includeDraft: false })?.transcriptItems || []).flatMap(row => row.isUser && row.optimisticId && !confirmedRow(row) && (row.text.trim() || row.attachments?.length)
    ? [{ mine: true, text: [...(row.attachments ?? []).map(file => file.filename ?? 'Photo'), row.text.trim()].filter(Boolean).join('\n'), note: row.sendState === 'failed' ? 'Failed sending' : 'Queued' }] : [])));
  const rows = useMemo<Row[]>(() => [...chat.rows, ...JSON.parse(waiting ?? '[]')], [chat.rows, waiting]);
  // The live list groups valid timestamps by minute, then displays the newest row first.
  let lastMinute: number | undefined;
  const data = rows.map((row, index) => {
    const at = row.at ?? row.row?.timestamp;
    const minute = Math.floor(Date.parse(at ?? '') / 60000);
    // An answered question stands between the messages with the clock of its answer, whatever minute they have.
    if (row.answered) return { row, label: answerClock(at), key: String(index + 1) };
    const label = Number.isFinite(minute) && minute !== lastMinute ? answerClock(at) : '';
    if (Number.isFinite(minute)) lastMinute = minute;
    return { row, label, key: String(index + 1) };
  }).reverse();
  // The colours of the live chat, whose session is not known yet.
  const chrome = hostChrome((streamId ?? '').split(':')[0], streamId === ASSISTANT_STREAM_ID ? 'assistant_composite' : undefined);
  // The thread labels of the live chat, from the saved titles and the saved origins. Nothing opens from them.
  const links = useMemo(() => {
    const labelled = new Map<string, ThreadLabel>();
    const titles = savedThreads.titles();
    for (const row of rows) {
      if (row.origin && !titles.has(row.origin.threadId)) titles.set(row.origin.threadId, row.origin.title);
      const from = row.row?.threadOrigin;
      if (from?.direction === 'from' && from.title && !titles.has(from.threadId)) titles.set(from.threadId, from.title);
      for (const id of row.to ?? []) if (!titles.has(id)) titles.set(id, '');
    }
    const marks = threadMarks([...titles.keys()]);
    for (const [id, title] of titles) if (title) labelled.set(id, { id, title, mark: marks.get(id)!, color: p.muted, writable: false });
    return { static: true, labels: labelled, open: nothing, quote: nothing, reply: nothing };
  }, [rows, p.muted]);
  const renderItem = ({ item: { row: item, label, key } }: { item: { row: Row; label: string; key: string } }) => {
    const origin = item.row ? item.row.threadOrigin
      : item.origin ? { direction: 'from' as const, threadId: item.origin.threadId, title: item.origin.title || undefined, colorKey: item.origin.colorKey }
      : item.to ? { direction: 'for' as const, threadIds: item.to } : undefined;
    // A row that is not a plain message is drawn by the row of the live chat, as a picture.
    const shown = <MessageTextStill.Provider value>{item.answered ? <StillAnsweredCard answered={item.answered} /> : item.row ? <StillRow item={item.row} chrome={chrome} /> : item.mine
      ? <SavedOwnRow summaryId={item.points && `saved-${key}`}><OwnWords text={item.text} timestamp={item.at} points={item.points} /></SavedOwnRow>
      : <AssistantWords id={`saved-${key}`} text={item.text} timestamp={item.at} chrome={chrome} />}</MessageTextStill.Provider>;
    // A screen reader takes an answer as one text, and finds no button beside the points of a long message.
    const spoken = item.row ? undefined : item.mine ? item.points : item.text;
    const words = !spoken ? shown : <View accessible accessibilityLabel={spokenWords(localizeUtcInText(spoken, item.at))}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={!item.mine && styles.words}>{shown}</View>
    </View>;
    return <View testID="saved-message" pointerEvents={!item.row && !item.points && movesSideways(item.text, item.mine) ? 'box-none' : 'none'} style={styles.row}>
      {item.filings?.above ? <StillFilingCards cards={item.filings.above} /> : null}
      <RowTimestamp label={label} />
      <RowTimestamp label={item.notice ?? ''} />
      <View testID="saved-words">{origin ? <ThreadOriginRow origin={origin} shownReply={item.reply} shownQuote={item.origin?.quote}>{words}</ThreadOriginRow> : words}</View>
      {item.sent && <View style={styles.sent}><SentCaption /></View>}
      {item.note ? <Text style={[styles.note, { color: p.muted }]}>{item.note}</Text> : null}
      {item.lines ? <StillEventLines lines={item.lines} color={lineColor ?? chrome.accent} /> : null}
      {item.filings?.below ? <StillFilingCards cards={item.filings.below} /> : null}
    </View>;
  };
  // The block below the newest message: the open question as its card, or the recap of a quiet thread.
  const below = chat.below?.question || chat.below?.recap ? <View testID="saved-below" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    {chat.below.question ? <StillQuestionCard card={chat.below.question} /> : <RecapWords recap={chat.below.recap!} next={chat.below.next} />}
  </View> : undefined;
  return <View testID="saved-chat" style={[StyleSheet.absoluteFill, { backgroundColor: p.ink }]}>
    <View pointerEvents="none" style={StyleSheet.absoluteFill}><Starfield /></View>
    {header}
    <OriginContext.Provider value={links}>
      <FlatList inverted data={data} extraData={`${zone}:${scheme}`} keyExtractor={entry => entry.key} renderItem={renderItem} ListHeaderComponent={below} contentContainerStyle={[styles.list, { paddingTop: styles.list.paddingTop + field }]} />
    </OriginContext.Provider>
    {/* The text field of the live chat, so it is there with the first message and the live one takes its place without a change. */}
    <StillComposer streamId={direct ? streamId : undefined} chrome={chrome} onHeight={setField} />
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
export function SavedCover({ thread, chat, streamId = chat?.stream_id, loading = false, off = false, header, lineColor, questionsRead, recapRead, children }: {
  thread: string; /** The agent whose chat this is. */ chat?: ThreadLead | null; streamId?: string; /** The live screen has nothing to show yet. */ loading?: boolean;
  /** The service has said something else about this thread. */ off?: boolean; header: React.ReactNode; /** The lane colour of the thread. */ lineColor?: string;
  /** What a thread has read of the block below its newest message. */ questionsRead?: boolean; recapRead?: boolean;
  children: (covered: boolean) => React.ReactNode;
}) {
  const saved = useSavedChat(thread);
  // What the picture held when it was up. The live chat keeps the parts of it that the service has not answered about.
  const shown = useRef<Saved | undefined>(undefined);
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
  // A copy that is deleted or refused takes the parts of it that still stand in the live chat along.
  if (!saved) shown.current = undefined;
  else if (covered) shown.current ??= saved;
  const spent = useRef<SavedPlace['spent']>(new Set()).current;
  const place = useMemo(() => ({ thread, chat, shown: shown.current, spent, questionsRead, recapRead }), [thread, chat?.stream_id, chat?.generation, shown.current, questionsRead, recapRead]);
  useEffect(() => {
    if (!covered || !ready) return;
    const timer = setTimeout(() => { passed.current = true; pass(); }, OPEN_WAIT_MS);
    return () => clearTimeout(timer);
  }, [covered, ready]);
  return <View style={styles.fill}>
    <View style={styles.fill} pointerEvents={covered ? 'none' : 'auto'} accessibilityElementsHidden={covered}
      importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}><SavedPlace.Provider value={place}>{children(covered)}</SavedPlace.Provider></View>
    {covered ? <SavedChat chat={saved} streamId={streamId} direct={thread === 'home'} header={header} lineColor={lineColor} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // As the live list lays out its rows. The height of the text field comes on top, and the place of the block below the newest message is kept, so the messages stay where they are.
  list: { ...transcriptSpacing, paddingTop: transcriptSpacing.paddingTop + transcriptSpacing.gap, paddingBottom: 10 },
  row: { alignSelf: 'stretch' },
  words: { gap: 6 },
  sent: { alignItems: 'flex-end' },
  note: { fontFamily: Fonts.rajdhani.medium, fontSize: 12, alignSelf: 'flex-end', marginTop: 4 },
});
