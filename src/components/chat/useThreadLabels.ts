import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { uuid } from 'expo-modules-core';
import { canWriteThreadRecord, type ThreadOrigin } from 'pentacle-chat-core';
import { useActiveTheme } from '../../../constants/themes';
import { threadLaneDecoration, threadOverviewViews } from '../../services/threadViewModels';
import { decodeThreadList, decodeThreadShow, hasThreadAppendTarget, threadBrowseRequest,
  threadReadAccessDenied, threadShowRequest, type ThreadLead, type ThreadOverview, type ThreadShow } from '../../services/threadLedger';
import * as stream from '../../services/pentacleStream';
import type { ThreadLabel } from './ThreadOriginRow';

export type Destination = ThreadLabel & { show: ThreadShow; registration?: stream.ChatRegistration; key: string };
const idle = () => () => {};
const empty = () => null;
export const readDestination = async (id: string) =>
  decodeThreadShow(await stream.readThreadLedger(threadShowRequest(id), 'thread-' + uuid.v4()), id);

// The association is evidence for display only. The independently read show
// and live session inventory must identify exactly one send destination.
export function writable(show: ThreadShow, home: string) {
  const id = show.thread_id;
  if (show.chat === undefined) return canWriteThreadRecord(show, id, true) || hasThreadAppendTarget(show, id, true);
  if (show.merged_into !== null || show.canonical_thread_id !== id || show.state !== 'open') return false;
  const chat = show.chat as ThreadLead | null;
  const lead = show.lead as ThreadLead | null;
  if (!chat || typeof chat.stream_id !== 'string' || !chat.stream_id || chat.stream_id === home ||
      typeof chat.generation !== 'string' || !chat.generation || !show.lead_qualifies ||
      chat.stream_id !== lead?.stream_id || chat.generation !== lead.generation) return false;
  return stream.getPentacleStreamState().sessions.some(s => s.stream_id === chat.stream_id &&
    s.session_generation === chat.generation && s.bootstrap_state === 'ready' && !('status' in s && s.status === 'closed'));
}

export function destinationKey(show: ThreadShow) {
  const lead = show.lead as ThreadLead | null;
  const target = (show.chat ?? show.append_target) as ThreadLead | null;
  return JSON.stringify([show.thread_id, show.chat ? 'registered' : show.append_protocol,
    lead?.stream_id, lead?.generation, target?.stream_id, target?.generation]);
}

type LabelsRead = {
  scope: object; rows: readonly ThreadOverview[]; shows: Map<string, ThreadShow>;
  readOnly?: ReadonlySet<string>;
};
// A linked thread's record and the list row it was read against (null: outside the list).
type HeldRecord = { show: ThreadShow; row: string | null; readOnly?: boolean };
// What a record depends on in the list: a change here, or the row leaving the list, reads the record again.
const rowSignature = (row: ThreadOverview) => JSON.stringify([row.title, row.state, row.merged_into,
  row.canonical_thread_id, row.filing ?? null, row.last_visible_at ?? null]);
const LIST_INTERVAL_MS = 120_000;
const proven = (show: ThreadShow, id: string) => show.merged_into === null && show.canonical_thread_id === id &&
  show.state !== 'unregistered';
// The account, connection and front desk identity a reply tap started on.
export type TapScope = { scopeGeneration: number; socketGeneration: number; home: number };
export function tapScope(): TapScope {
  const {scopeGeneration, socketGeneration} = stream.voiceTransportSnapshot();
  return {scopeGeneration, socketGeneration, home:stream.assistantHomeIdentity()};
}
// A record a reply tap has just read for its own check. It replaces the held one for that thread, so a refused
// tap corrects the label at once and nothing more is read; only while the tap's scope is the present one.
const freshRecords = new Set<(id: string, show: ThreadShow, from: TapScope) => void>();
export function noteThreadRecord(id: string, show: ThreadShow, from: TapScope) {
  for (const listener of freshRecords) listener(id, show, from);
}
export function useThreadLabels(home: string, active: boolean, rows: readonly {threadOrigin?:ThreadOrigin}[]) {
  const { palette, scheme } = useActiveTheme();
  const ids = new Set<string>();
  if (active) for (const {threadOrigin: origin} of rows) {
    if (origin?.direction === 'for') origin.threadIds.forEach(id => ids.add(id));
    else if (origin) ids.add(origin.threadId);
  }
  const members = [...ids].sort().join(',');
  const transport = useSyncExternalStore(members ? stream.subscribeVoiceTransport : idle,
    members ? stream.voiceTransportSnapshot : empty, empty);
  const current = stream.usePentacleStreamSelectorWhen(!!members, () => !!members && stream.threadLaneInventoryCurrent());
  const inventory = stream.usePentacleStreamSelectorWhen(!!members, s => s.workLanes ?? null);
  const sessions = stream.usePentacleStreamSelectorWhen(!!members, s => s.sessions);
  const ready = transport?.ready;
  const identity = stream.usePentacleStreamSelectorWhen(!!members, () => members ? stream.assistantHomeIdentity() : undefined);
  const scope = useMemo(() => ({}), [ready, transport?.scopeGeneration, transport?.socketGeneration, identity]);
  const [data, setData] = useState<LabelsRead>();
  const account = transport?.scopeGeneration;
  const last = useRef<{ account?: number; identity?: number; labels: Map<string, Destination> }>(undefined);
  // Records are proof held for one account and front desk identity, as the thread colours are: a plain drop
  // keeps them. An identity or account change retires them together. An exact refusal affects only that ID.
  // taps: per thread, how many records a reply tap has placed; a read begun before the latest one never commits.
  // listAt: when the held list was asked for; the 120 second clock counts from it, not from a new linked row.
  // listOwed: a list read is out or its answer was dropped (the effect ended first); the next effect reads one.
  const held = useRef<{ key: string; records: Map<string, HeldRecord>; taps: Map<string, number>;
    list?: readonly ThreadOverview[]; listAt?: number; listOwed?: boolean; scope?: object }>(undefined);
  useEffect(() => {
    if (!ready || !members) return;
    let live = true, busy = false, again = false;
    const linked = members.split(',');
    const keyNow = () => `${stream.voiceTransportSnapshot().scopeGeneration}:${stream.assistantHomeIdentity()}`;
    const heldFor = () => {
      const key = keyNow();
      if (held.current?.key !== key) held.current = {key, records:new Map(), taps:new Map()};
      return held.current;
    };
    const rowOf = (list: readonly ThreadOverview[], id: string) => {
      const row = list.find(overview => overview.thread_id === id);
      return row ? rowSignature(row) : null;
    };
    const publish = (proof: NonNullable<typeof held.current>, list: readonly ThreadOverview[]) => {
      proof.scope = scope;
      const shows = new Map<string, ThreadShow>();
      const readOnly = new Set<string>();
      for (const id of linked) {
        const record = proof.records.get(id);
        if (record) shows.set(id, record.show);
        if (record?.readOnly) readOnly.add(id);
      }
      setData({scope, rows:list, shows, readOnly});
    };
    // Reads the list (unless only new members need their records), then only the records that are new, whose
    // row changed, whose row left the list, or that were never in it.
    const load = async (withList: boolean) => {
      if (busy) { again ||= withList; return; }
      busy = true;
      try {
        const proof = heldFor();
        let list = proof.list;
        if (withList || !list) {
          const askedAt = Date.now();
          proof.listOwed = true;
          const result = decodeThreadList(await stream.readThreadLedger(threadBrowseRequest(), 'thread-' + uuid.v4()));
          if (!live) return;
          if (!result) throw new Error('Invalid thread inventory');
          list = proof.list = result.threads;
          proof.listAt = askedAt;
          proof.listOwed = false;
        }
        const rowsById = new Map(list.map(row => [row.thread_id, rowSignature(row)]));
        const due = linked.filter(id => {
          const record = proof.records.get(id);
          const row = rowsById.get(id) ?? null;
          return !record || record.readOnly || row === null || record.row !== row;
        });
        const pending = due.values();
        async function readLinked() {
          for (const id of pending) {
            if (!live) return;
            const taps = proof.taps.get(id) ?? 0;
            // A read commits only while this hook is live, on the same proof and identity, and only if no tap
            // placed a record for the thread since it began.
            const commits = () => live && held.current === proof && proof.key === keyNow() && (proof.taps.get(id) ?? 0) === taps;
            const began = stream.voiceTransportSnapshot().socketGeneration;
            try {
              const show = await readDestination(id);
              if (!commits()) continue;
              if (show && proven(show, id)) proof.records.set(id, {show, row:rowsById.get(id) ?? null});
              else proof.records.delete(id);
            } catch (error) {
              // Only a refusal withdraws a proven destination. A failed read
              // leaves the old signature, so the next list retries the lookup.
              if (!commits()) continue;
              const now = stream.voiceTransportSnapshot();
              if (threadReadAccessDenied(error)) proof.records.delete(id);
              else if (now.ready && now.socketGeneration === began) {
                const record = proof.records.get(id);
                if (record) proof.records.set(id, {...record, readOnly:true});
              }
            }
          }
        }
        await Promise.all(Array.from({length:Math.min(4, due.length)}, readLinked));
        if (!live || held.current !== proof) return;
        publish(proof, list);
      } catch (error) {
        if (!live) return;
        if (threadReadAccessDenied(error)) setData(undefined);
        else setData(previous => previous && {...previous, readOnly:new Set(previous.shows.keys())});
      } finally {
        busy = false;
        if (live && again) { again = false; void load(true); }
      }
    };
    const offDenial = stream.subscribeChatDenial(id => {
      const proof = held.current;
      if (!proof || proof.key !== keyNow()) return;
      proof.records.delete(id);
      if (!linked.includes(id)) return;
      proof.taps.set(id, (proof.taps.get(id) ?? 0) + 1);
      if (last.current?.labels.has(id)) {
        const labels = new Map(last.current.labels);
        labels.delete(id);
        last.current = {...last.current, labels};
      }
      setData(previous => {
        if (!previous?.shows.has(id)) return previous;
        const shows = new Map(previous.shows);
        shows.delete(id);
        return {...previous, shows};
      });
    });
    const offNotice = stream.subscribeAssistantOriginsChanged(() => { void load(true); });
    // Only a record a tap read on this account, connection and front desk identity, against the list held: a
    // changed row in the next list reads it again.
    const onFresh = (id: string, show: ThreadShow, from: TapScope) => {
      const proof = held.current, list = proof?.list, now = tapScope();
      if (!live || !linked.includes(id) || !proof || !list || proof.key !== keyNow() ||
          from.scopeGeneration !== now.scopeGeneration || from.socketGeneration !== now.socketGeneration ||
          from.home !== now.home || proof.key !== `${from.scopeGeneration}:${from.home}`) return;
      proof.taps.set(id, (proof.taps.get(id) ?? 0) + 1);
      if (proven(show, id)) proof.records.set(id, {show, row:rowOf(list, id)});
      else proof.records.delete(id);
      // During a reconnect, before this connection's list commits, the record waits in the proof for that list.
      if (proof.scope === scope) publish(proof, list);
    };
    freshRecords.add(onFresh);
    // A new linked row on the same connection reads only its own records against the list already read, and
    // leaves the list clock where it was; a list still owed (its answer dropped) is read again.
    const withList = held.current?.scope !== scope || !!held.current?.listOwed;
    void load(withList);
    const since = withList ? undefined : held.current?.listAt;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => { void load(true); timer = setTimeout(tick, LIST_INTERVAL_MS); };
    timer = setTimeout(tick, since === undefined ? LIST_INTERVAL_MS : Math.max(0, since + LIST_INTERVAL_MS - Date.now()));
    return () => { live = false; offDenial(); offNotice(); freshRecords.delete(onFresh); clearTimeout(timer); };
  }, [members, scope, ready]);
  // Leaving the chat (inactive, or no row with an origin) ends any hold, so a
  // return waits for its list as before. Only a committed departure does: a
  // render React abandons shares this ref and must not clear it.
  useLayoutEffect(() => { if (!members) last.current = undefined; }, [members]);
  return useMemo(() => {
    const labels = new Map<string, Destination>();
    if (!members) return labels;
    const linked = new Set(members.split(','));
    if (!ready || data?.scope !== scope) {
      // Through a plain drop while the chat stays active, and until the new
      // connection's first list answer, the last labels proven for this account
      // stay. A list denial and another account clear them at once.
      const held = last.current;
      if (!data || !held || held.account !== account || held.identity !== identity) return labels;
      for (const [id, label] of held.labels) if (linked.has(id))
        labels.set(id, data.readOnly?.has(id) ? {...label, writable:false} : label);
      return labels;
    }
    const project = (overviews: readonly ThreadOverview[]) => threadOverviewViews(overviews, inventory, current,
      row => threadLaneDecoration(row.filing, inventory, current, palette.muted), true);
    const browse = new Map(project(data.rows).map(row => [row.id, row]));
    for (const [id, show] of data.shows) {
      if (!linked.has(id)) continue;
      // An authorized exact lookup outside the browse set cannot change its collisions. This read replaces the
      // held labels: a linked thread keeps a label exactly when its exact show was authorized here.
      const row = browse.get(id) ?? project([show])[0];
      if (!row) continue;
      const chat = show.chat as ThreadLead | undefined;
      labels.set(id, {id, title:show.title, mark:row.mark, color:scheme === 'light' ? row.lightColor : row.color,
        show, key:destinationKey(show), writable:!data.readOnly?.has(id) && writable(show, home),
        registration:chat ? {addressed:true, threadId:id, streamId:chat.stream_id, generation:chat.generation} : undefined});
    }
    last.current = {account, identity, labels};
    return labels;
  }, [members, scope, ready, data, account, identity, inventory, current, sessions, home, scheme, palette.muted]);
}
