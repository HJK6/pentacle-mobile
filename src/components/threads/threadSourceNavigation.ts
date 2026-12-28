import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { FlatList, ViewToken } from 'react-native';
import type { PentacleEvent, PentacleTranscriptItem, ThreadFilingCard } from 'pentacle-chat-core';
import type { RowFilings } from './ThreadFilingCards';
import { traceThreadStatus } from './threadStatusTrace';
import type { ThreadTimelineEntry } from '../../services/threadLedger';
import type { OpenThreadQuestion } from '../../services/threadStatusContext';
import { statusSourceKey, type StatusEvent, type StatusSource } from '../../services/threadStatus';

export type QuoteTarget = { id: string; unavailable: () => void; landed?: () => void };
export type SourceNavigator = {
  has: (source: StatusSource) => boolean;
  jump: (source: StatusSource) => Promise<boolean>;
  jumpSource?: (source: StatusSource, row: ThreadTimelineEntry | null) => Promise<boolean>;
  jumpQuestion?: (question: OpenThreadQuestion) => Promise<boolean>;
  restore: () => void;
};
export type ChatMarker = (StatusEvent
  | { kind: 'updated'; sequence: number; check_id: string }
  | { kind: 'removed'; sequence: number; check_id?: string }) & { size: { height?: number } };
export type ThreadSourceNavigation = {
  navigator: MutableRefObject<SourceNavigator | null>;
  records: readonly StatusEvent[];
  /** The current status checks: the only ones Chat draws. */
  checks?: readonly StatusEvent[];
  /** The held facts outlived a failed status read. */
  stale?: boolean;
  /** The thread's lane colour. */
  color?: string;
  pending?: boolean;
  messagesReadyAt?: number;
  refused?: boolean;
  cards?: readonly ThreadFilingCard[];
  markers?: ReadonlyMap<string, ChatMarker[]>;
  filings?: ReadonlyMap<string, RowFilings>;
  scope: object;
  exact?: ThreadTimelineEntry;
};
export type SourceRows = ReadonlyMap<string, string>;
export const EMPTY_SOURCE_ROWS: SourceRows = new Map();
const EMPTY_MARKERS: ReadonlyMap<string, ChatMarker[]> = new Map();

export const sourceIdentity = (source: StatusSource) => JSON.stringify(statusSourceKey(source));

/** The event must carry server proof independently of any optimistic or message ID. */
export function nativeSourceRows(events: readonly PentacleEvent[], rows: readonly PentacleTranscriptItem[], stream: string, generation: string, sources: readonly StatusSource[]): SourceRows {
  const matches = new Map<string, string>();
  const ambiguous = new Set<string>();
  const seenSequence = new Map<string, number>();
  for (const event of events) {
    const eventGeneration = (event as PentacleEvent & { session_generation?: unknown }).session_generation;
    if (event.stream_id !== stream || event.pending || !event.timestamp
      || (eventGeneration != null && eventGeneration !== generation)
      || (event.raw?.session_generation != null && event.raw.session_generation !== generation)) continue;
    const sequence = Number.isSafeInteger(event.daemon_seq) && event.daemon_seq >= 0 ? event.daemon_seq
      : event.receiptDirectMatch && Number.isSafeInteger(event.correlatedDaemonSeq) ? event.correlatedDaemonSeq : null;
    if (sequence == null || sequence <= 0) continue;
    const user = event.kind === 'USER';
    if (!user && !['ASSIST', 'ASSIST_TEXT'].includes(event.kind)) continue;
    const rawRequest = typeof event.raw?.request_id === 'string' ? event.raw.request_id : undefined;
    if (user && event.request_id && rawRequest && event.request_id !== rawRequest) continue;
    const candidates = sources.filter(source => source.subject_stream === stream && (user
      ? source.subject_kind === 'direct_message' && !!event.request_id && source.subject_id === event.request_id
        || source.subject_kind === 'operator_message' && !!event.message_id && source.subject_id === event.message_id
      : source.subject_kind === 'direct_reply' && source.subject_id === String(sequence)));
    if (!candidates.length) continue;
    for (const source of candidates) {
      const identity = sourceIdentity(source);
      const previous = seenSequence.get(identity);
      if (previous !== undefined && previous !== sequence) ambiguous.add(identity);
      seenSequence.set(identity, sequence);
    }
    // eventKey uses the authoritative event sequence, including the reconciled
    // receipt's sequence. An optimistic ID alone can never identify a source.
    const key = `${stream}:${sequence}`;
    const rendered = rows.filter(row => row.eventKey === key && row.isUser === user && row.timestamp === event.timestamp);
    if (rendered.length !== 1) continue;
    for (const source of candidates) {
      const identity = sourceIdentity(source);
      if (matches.has(identity) && matches.get(identity) !== rendered[0].id) ambiguous.add(identity);
      matches.set(identity, rendered[0].id);
    }
  }
  for (const key of ambiguous) matches.delete(key);
  return matches;
}

export function useThreadSourceNavigation(navigation: ThreadSourceNavigation | undefined,
  identities: SourceRows = EMPTY_SOURCE_ROWS, rows: readonly PentacleTranscriptItem[],
  ref: MutableRefObject<FlatList<PentacleTranscriptItem> | null>, setAtBottom: (value: boolean) => void,
  selectQuestion?: (link: OpenThreadQuestion) => boolean, quote?: QuoteTarget,
  revealQuestion?: () => void, cancelQuestion?: () => void) {
  const latest = useRef({ navigation, identities, rows, setAtBottom, selectQuestion, revealQuestion, cancelQuestion });
  latest.current = { navigation, identities, rows, setAtBottom, selectQuestion, revealQuestion, cancelQuestion };
  const offset = useRef({ y: 0, atBottom: true });
  const visible = useRef(new Set<string>());
  // The covered chat replaces its list with a placeholder. A previous
  // viewport cannot certify a row in the remounted list.
  useLayoutEffect(() => { if (!ref.current) visible.current.clear(); });
  const previousOffset = useRef<{ y: number; atBottom: boolean } | null>(null);
  const restoreTarget = useRef<number | null>(null);
  const pending = useRef<{ id: string; retry: boolean; needsInset: boolean; placed: boolean; finish: (ok: boolean) => void; measured: (highest: number) => void } | null>(null);
  const [highlight, setHighlight] = useState<{ scope: object; id: string } | null>(null);
  const scope = navigation?.scope;
  const navigatorRef = navigation?.navigator;
  // An estimated offset only helps the list measure more cells. The same
  // visibility callback must prove the requested row for Status and quotes.
  const scrollToRow = useCallback((id: string, current: () => boolean, retry: boolean, inset?: number) => {
    pending.current?.finish(false);
    return new Promise<boolean>(resolve => {
      let frame: number, retryTimer: ReturnType<typeof setTimeout> | undefined;
      let retries = 0, furthest = -1;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const wait = () => { clearTimeout(timeout); timeout = setTimeout(() => finish(false), 1500); };
      const finish = (ok: boolean) => {
        clearTimeout(timeout);
        clearTimeout(retryTimer);
        cancelAnimationFrame(frame);
        if (pending.current?.finish !== finish) return;
        pending.current = null;
        resolve(ok && current());
      };
      const attempt = () => {
        if (!current() || !ref.current) return finish(false);
        const index = latest.current.rows.findIndex(row => row.id === id);
        if (index < 0) return finish(false);
        if (visible.current.has(id) && pending.current?.placed) return finish(true);
        latest.current.setAtBottom(false);
        try {
          if (pending.current?.finish === finish) pending.current.placed = true;
          ref.current.scrollToIndex({ index, animated: false,
            ...(inset === undefined ? { viewPosition: 0.5 } : { viewPosition: 0, viewOffset: inset }) });
        }
        catch { return finish(false); }
        if (retry && retries++ < 3 && pending.current?.finish === finish)
          retryTimer = setTimeout(attempt, 180);
      };
      // The list ends at the last row it has measured. As long as an attempt measures more, a far row comes nearer.
      const measured = (highest: number) => {
        if (furthest >= 0 && highest > furthest) {
          retries = 0;
          wait();
        }
        furthest = Math.max(furthest, highest);
      };
      wait();
      pending.current = { id, finish, measured, retry, needsInset: inset !== undefined, placed: inset === undefined };
      frame = requestAnimationFrame(attempt);
    });
  }, [ref]);
  useLayoutEffect(() => {
    if (!quote) return;
    let live = true;
    void scrollToRow(quote.id, () => live, true).then(ok => {
      if (live) (ok ? quote.landed : quote.unavailable)?.();
    });
    return () => { live = false; pending.current?.finish(false); };
  }, [quote, scrollToRow]);
  useLayoutEffect(() => {
    if (!scope || !navigatorRef) return;
    const reveal = (available: () => boolean, isQuestion = false) => {
      if (latest.current.navigation?.scope !== scope || !available()) return Promise.resolve(false);
      previousOffset.current ??= offset.current;
      return new Promise<boolean>(resolve => requestAnimationFrame(() => {
        if (!previousOffset.current || latest.current.navigation?.scope !== scope || !available()) return resolve(false);
        latest.current.setAtBottom(false);
        if (isQuestion && latest.current.revealQuestion) latest.current.revealQuestion();
        else ref.current?.scrollToOffset({ offset: 0, animated: false });
        resolve(true);
      }));
    };
    const adapter: SourceNavigator = {
      jumpQuestion: question => reveal(() => latest.current.selectQuestion?.(question) === true, true),
      jumpSource: (source, row) => reveal(() => !!row && row.full_text === true && row.source_missing === false
        && sourceIdentity(row) === sourceIdentity(source)),
      has: source => latest.current.identities.has(sourceIdentity(source)),
      jump: source => {
        const identity = sourceIdentity(source);
        const id = latest.current.identities.get(identity);
        if (!id || latest.current.navigation?.scope !== scope) return Promise.resolve(false);
        previousOffset.current = offset.current;
        const current = () => latest.current.navigation?.scope === scope && latest.current.identities.get(identity) === id;
        return scrollToRow(id, current, false).then(proven => {
          if (!proven || !current()) return false;
          setHighlight({ scope, id });
          traceThreadStatus('thread_status_source_landed', { row_id: id, source_id: source.subject_id, offset: offset.current.y });
          return true;
        });
      },
      restore: () => {
        latest.current.cancelQuestion?.();
        pending.current?.finish(false);
        const previous = previousOffset.current;
        previousOffset.current = null;
        setHighlight(null);
        if (previous !== null) {
          latest.current.setAtBottom(previous.atBottom);
          restoreTarget.current = previous.y;
          if (Math.abs(offset.current.y - previous.y) <= 2) {
            traceThreadStatus('thread_status_conversation_restored', { offset: offset.current.y });
            restoreTarget.current = null;
          }
          const scroll = () => {
            if (latest.current.navigation?.scope === scope) ref.current?.scrollToOffset({ offset: previous.y, animated: false });
          };
          if (latest.current.navigation?.exact) requestAnimationFrame(scroll);
          else scroll();
        }
      },
    };
    navigatorRef.current = adapter;
    return () => {
      pending.current?.finish(false);
      previousOffset.current = null;
      restoreTarget.current = null;
      if (navigatorRef.current === adapter) navigatorRef.current = null;
    };
  }, [scope, navigatorRef, ref, scrollToRow]);
  const onViewable = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    visible.current = new Set(viewableItems.filter(token => token.isViewable).map(token => token.item.id));
    if (pending.current?.placed && visible.current.has(pending.current.id)) pending.current.finish(true);
  }).current;
  return {
    cancelPending: () => pending.current?.finish(false),
    onOffset: (y: number, atBottom: boolean) => {
      offset.current = { y, atBottom };
      if (restoreTarget.current !== null && Math.abs(y - restoreTarget.current) <= 2) {
        traceThreadStatus('thread_status_conversation_restored', { offset: y });
        restoreTarget.current = null;
      }
    },
    onViewable,
    restoreReading: (id: string, finish: (visibleOffset: number | null) => void, inset?: number) => {
      const list = ref.current;
      let live = true;
      const current = () => live && ref.current === list;
      void scrollToRow(id, current, true, inset).then(ok => {
        if (current() && !pending.current) finish(ok ? offset.current.y : null);
      });
      const request = pending.current;
      return () => { live = false; request?.finish(false); };
    },
    onIndexFailure: (highest = -1) => {
      if (!pending.current) return false;
      if (pending.current.retry) {
        pending.current.measured(highest);
        // The estimate can reveal the row before the list has measured it.
        // Keep the saved inset pending until scrollToIndex can apply it.
        if (pending.current.needsInset) pending.current.placed = false;
        return false;
      }
      pending.current.finish(false);
      return true;
    },
    markers: navigation?.markers ?? EMPTY_MARKERS,
    stale: navigation?.stale,
    color: navigation?.color,
    highlighted: highlight && highlight.scope === scope && identitiesHasRow(identities, highlight.id) ? highlight.id : undefined,
  };
}

function identitiesHasRow(identities: SourceRows, id: string) {
  return [...identities.values()].includes(id);
}
