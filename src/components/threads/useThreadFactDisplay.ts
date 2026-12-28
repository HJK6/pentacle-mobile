import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { StatusEvent } from '../../services/threadStatus';
import { filingRows, type RowFilings } from './ThreadFilingCards';
import { sourceIdentity, type ChatMarker, type SourceRows, type ThreadSourceNavigation } from './threadSourceNavigation';
import { traceThreadStatus } from './threadStatusTrace';

export const OPEN_WAIT_MS = 250;

// The first usable list ends the wait for this pane, even if a later read
// changes scope. A covered or loading session already has its own placeholder.
export function useFirstStatusWait(navigation: ThreadSourceNavigation | undefined, ready: boolean) {
  const opened = useRef(false);
  const start = useRef<number | undefined>(undefined);
  const [expired, setExpired] = useState(false);
  const since = navigation?.messagesReadyAt ?? start.current ?? Date.now();
  const waiting = ready && !opened.current && navigation?.pending && !expired && Date.now() - since < OPEN_WAIT_MS;
  useLayoutEffect(() => {
    if (!ready || opened.current) return;
    if (!waiting) {
      opened.current = true;
      if (navigation) traceThreadStatus('thread_status_list_ready', { wait_ms: start.current === undefined ? 0 : Date.now() - start.current });
      return;
    }
    start.current = since;
    const timer = setTimeout(() => setExpired(true), Math.max(0, OPEN_WAIT_MS - (Date.now() - since)));
    return () => clearTimeout(timer);
  }, [ready, waiting, since, navigation?.scope]);
  return waiting;
}

type Display = {
  scope: object;
  markers: ReadonlyMap<string, ChatMarker[]>;
  filings: ReadonlyMap<string, RowFilings>;
};

// A neutral or empty line can become live again without another native layout.
// Its measurement follows the same key React uses within this message.
export function markerKey(entry: StatusEvent | ChatMarker) {
  return 'check_id' in entry && entry.check_id ? 'check-' + entry.check_id : entry.sequence;
}

function latestMarkers(navigation: ThreadSourceNavigation, sources: SourceRows, previous?: Display) {
  const markers = new Map<string, ChatMarker[]>();
  // Historical checks remain available to Status and source navigation.
  const current = new Set(navigation.checks?.map(check => check.sequence));
  for (const event of navigation.records) {
    if (event.kind === 'progress' || event.kind === 'check' && !current.has(event.sequence)) continue;
    const id = sources.get(sourceIdentity(event.source));
    if (!id) continue;
    const key = markerKey(event);
    const prior = previous?.markers.get(id)?.find(slot => markerKey(slot) === key);
    markers.set(id, [...(markers.get(id) ?? []), { ...event, size: prior?.size ?? {} }]);
  }
  for (const group of markers.values()) group.sort((a, b) => a.sequence - b.sequence);
  return markers;
}

// Only the live records can supply content. Match the committed positions,
// never a queue of intermediate revisions. An absent fact loses its content.
function keepPlaces(previous: Display, navigation: ThreadSourceNavigation, sources: SourceRows): Display {
  const markers = new Map<string, ChatMarker[]>();
  const filings = new Map<string, RowFilings>();
  const scope = navigation.scope;
  const bySequence = new Map(navigation.records.map(event => [event.sequence, event]));
  const checks = new Map(navigation.checks?.flatMap(check => check.kind === 'check' ? [[check.check_id, check] as const] : []));
  for (const [id, slots] of previous.markers) {
    const lines: ChatMarker[] = [];
    for (const slot of slots) {
      const { size } = slot;
      if (slot.kind === 'removed') lines.push(slot);
      else if (slot.kind === 'check' || slot.kind === 'updated') {
        const check = checks.get(slot.check_id);
        if (!check) lines.push({ kind: 'removed', check_id: slot.check_id, sequence: slot.sequence, size });
        else if (slot.kind === 'check' && check.text === slot.text && sourceIdentity(check.source) === sourceIdentity(slot.source)
          && sources.get(sourceIdentity(check.source)) === id) lines.push({ ...check, size });
        else lines.push({ kind: 'updated', check_id: slot.check_id, sequence: slot.sequence, size });
      } else {
        const event = bySequence.get(slot.sequence);
        if (event && event.kind === slot.kind && event.source && sources.get(sourceIdentity(event.source)) === id) lines.push({ ...event, size });
        else lines.push({ kind: 'removed', sequence: slot.sequence, size });
      }
    }
    if (lines.length) markers.set(id, lines);
  }
  const cards = new Set(navigation.cards?.map(card => JSON.stringify(card)));
  const retained = (group: RowFilings['above']) => group?.map(slot => {
    const { size, ...card } = slot;
    return cards.has(JSON.stringify(card)) ? slot : { saved_at: card.saved_at, order: card.order, items: [], size };
  });
  for (const [id, group] of previous.filings) filings.set(id, { above: retained(group.above), below: retained(group.below) });
  return { scope, markers, filings };
}

export function useThreadFactDisplay(navigation: ThreadSourceNavigation | undefined, sources: SourceRows,
  rows: readonly { id: string; timestamp?: string }[], exhausted: boolean, reading: boolean) {
  const committed = useRef<Display | undefined>(undefined);
  const display = useMemo(() => {
    if (!navigation || navigation.exact || navigation.refused) return;
    // Measured slots belong to this display even when an exact source unmounts its rows.
    const previous = committed.current?.scope === navigation.scope ? committed.current : undefined;
    if (reading) return previous && keepPlaces(previous, navigation, sources);
    return { scope: navigation.scope, markers: latestMarkers(navigation, sources, previous),
      filings: filingRows(navigation.cards, rows, exhausted, previous?.filings) };
  }, [navigation, sources, rows, exhausted, reading]);
  useLayoutEffect(() => {
    if (!navigation?.exact || navigation.refused || navigation.scope !== committed.current?.scope) committed.current = display;
  }, [navigation, display]);
  return useMemo(() => display && navigation ? { ...navigation, ...display } : navigation, [navigation, display]);
}
