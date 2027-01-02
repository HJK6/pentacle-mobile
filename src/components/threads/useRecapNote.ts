import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getPentacleStreamState, observePentacleStream } from '../../services/pentacleStream';
import { ASSISTANT_STREAM_ID } from '../../services/assistantIdentity';
import { decodeThreadShow, type ThreadLead, type ThreadShow } from '../../services/threadLedger';
import type { ThreadTurn } from '../../services/threadTurnPresentation';
import { quietRecap, type ThreadRecap } from '../../services/threadRecap';

type StreamState = ReturnType<typeof getPentacleStreamState>;
type Given = { threadId: string; key: string; recap: ThreadRecap; quiet: readonly string[] };
/** One opening of a thread. `moved` holds every stream and thread in which something happened since. */
type Visit = { state: 'undecided' | 'over' | Given; moved: Set<string>; turns: Set<string> };
/** The recap an opened thread shows. Whatever interrupts the quiet ends it. */
export type RecapNote = { recap: ThreadRecap; end: () => void };

const NO_TURNS: readonly ThreadTurn[] = [];
const REMOTE = 'remote';
const requests = (turns: readonly ThreadTurn[]) => turns.map(turn => turn.intent.requestId);
const agentState = (row?: StreamState['sessions'][number]) => JSON.stringify([row?.session_generation, row?.last_event_at, !!row?.working]);

/** The streams whose agent did something, or asked something, between two states of the connection. */
function movedStreams(before: StreamState, after: StreamState) {
  const moved: string[] = [];
  if (before.sessions !== after.sessions) {
    const old = new Map(before.sessions.map(row => [row.stream_id, row]));
    for (const row of after.sessions) {
      const prior = old.get(row.stream_id);
      old.delete(row.stream_id);
      if (prior !== row && agentState(prior) !== agentState(row)) moved.push(row.stream_id);
    }
    moved.push(...old.keys());
  }
  if (before.notifications !== after.notifications) {
    const known = new Set(before.notifications.map(item => item.notification_id));
    // An answered question that is read again on a new start was asked before, and is no sign of life.
    for (const { notification_id, question, state } of after.notifications)
      if (state === 'open' && question?.producer_stream_id && !known.has(notification_id)) moved.push(question.producer_stream_id);
  }
  return moved;
}

/** Whose activity ends the recap. The desk also works elsewhere, and what it saves here arrives with an answer. */
function quietParts(show: ThreadShow) {
  const lead = (show.chat ?? show.lead) as Partial<ThreadLead> | null | undefined;
  return [show.thread_id, REMOTE, ...(lead?.stream_id && (show.chat || lead.stream_id !== ASSISTANT_STREAM_ID) ? [lead.stream_id] : [])];
}

/**
 * Each time a thread is opened it has one note: undecided, given or over. The first answer decides, and over is final
 * until the thread is opened again. So an old recap has no way back, whatever the order of answers and activity.
 */
export function useRecapNote(reader: { show: (threadId: string) => Promise<unknown> }, intents: readonly ThreadTurn[] = NO_TURNS, remote: readonly ThreadTurn[] = NO_TURNS) {
  const current = useRef<Visit | undefined>(undefined);
  const stop = useRef<(() => void) | undefined>(undefined);
  const [given, setGiven] = useState<Given>();
  // Whether this opening has its answer: a recap, or none.
  const [decided, setDecided] = useState(false);
  const quit = useCallback(() => { stop.current?.(); stop.current = undefined; }, []);
  const decide = useCallback((visit: Visit, state: 'over' | Given) => {
    visit.state = state;
    if (visit !== current.current) return;
    setDecided(true);
    if (state === 'over') quit();
    setGiven(state === 'over' ? undefined : state);
  }, [quit]);
  const end = useCallback(() => { if (current.current) decide(current.current, 'over'); }, [decide]);
  const happened = useCallback((visit: Visit, parts: readonly string[]) => {
    for (const part of parts) visit.moved.add(part);
    if (typeof visit.state !== 'string' && visit.state.quiet.some(part => visit.moved.has(part))) decide(visit, 'over');
  }, [decide]);

  const turns = useRef<readonly ThreadTurn[]>(NO_TURNS);
  useLayoutEffect(() => {
    turns.current = [...intents, ...remote];
    const visit = current.current;
    if (!visit) return;
    const fresh = turns.current.filter(turn => !visit.turns.has(turn.intent.requestId));
    for (const id of requests(fresh)) visit.turns.add(id);
    if (fresh.length) happened(visit, fresh.map(turn => turn.kind === 'thread_intent' ? turn.intent.threadId : REMOTE));
  }, [intents, remote, happened]);

  // From here on every change is seen as it arrives. Two moments compared later would miss what ended in between.
  const open = useCallback(() => {
    quit();
    const visit: Visit = current.current = { state: 'undecided', moved: new Set(), turns: new Set(requests(turns.current)) };
    setGiven(undefined);
    setDecided(false);
    let before = getPentacleStreamState?.();
    stop.current = observePentacleStream?.(() => {
      const after = getPentacleStreamState();
      const moved = movedStreams(before, after);
      before = after;
      if (moved.length) happened(visit, moved);
    });
  }, [quit, happened]);
  useEffect(() => quit, [quit]);

  /** Reads the thread. Every answer or failure counts for the visit that asked, in the order they arrive. */
  const readShow = useCallback(async (threadId: string) => {
    const visit = current.current;
    const answer = (row: ThreadShow | null) => {
      if (!visit || visit.state === 'over') return;
      const recap = quietRecap(row);
      const key = row && JSON.stringify([threadId, row.chat, row.lead, recap]);
      if (!row || !recap || !key || (visit.state !== 'undecided' && visit.state.key !== key)) decide(visit, 'over');
      else if (visit.state === 'undecided') {
        const quiet = quietParts(row);
        decide(visit, quiet.some(part => visit.moved.has(part)) ? 'over' : { threadId, key, recap, quiet });
      }
    };
    try {
      const row = decodeThreadShow(await reader.show(threadId), threadId);
      answer(row);
      return row;
    } catch (error) {
      answer(null);
      throw error;
    }
  }, [reader, decide]);
  const note = useMemo<RecapNote | undefined>(() => given && { recap: given.recap, end }, [given, end]);
  return { open, end, readShow, threadId: given?.threadId, note, decided };
}
