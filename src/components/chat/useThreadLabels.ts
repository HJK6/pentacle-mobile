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

type LabelsRead = { scope: object; rows: readonly ThreadOverview[]; shows: Map<string, ThreadShow> };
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
  const scope = useMemo(() => ({}), [ready, transport?.scopeGeneration, transport?.socketGeneration]);
  const [data, setData] = useState<LabelsRead>();
  const account = transport?.scopeGeneration;
  const last = useRef<{ account?: number; labels: Map<string, Destination> }>(undefined);
  useEffect(() => {
    if (!ready || !members) return;
    let live = true, busy = false;
    const linked = members.split(',');
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const result = decodeThreadList(await stream.readThreadLedger(threadBrowseRequest(), 'thread-' + uuid.v4()));
        if (!live) return;
        if (!result) throw new Error('Invalid thread inventory');
        const shows = new Map<string, ThreadShow>();
        const pending = linked.values();
        async function readLinked() {
          for (const id of pending) {
            if (!live) return;
            try {
              const show = await readDestination(id);
              if (show && show.merged_into === null && show.canonical_thread_id === id && show.state !== 'unregistered') shows.set(id, show);
            } catch (error) {
              if (threadReadAccessDenied(error)) throw error;
            }
          }
        }
        await Promise.all(Array.from({length:Math.min(4, linked.length)}, readLinked));
        if (live) setData({scope, rows:result.threads, shows});
      } catch (error) {
        if (!live) return;
        setData(undefined);
        if (threadReadAccessDenied(error)) stream.invalidateAssistantThreadOrigins();
      } finally { busy = false; }
    };
    const off = stream.subscribeChatDenial(id => {
      if (linked.includes(id)) { live = false; setData(undefined); }
    });
    void load();
    const timer = setInterval(load, 15_000);
    return () => { live = false; off(); clearInterval(timer); };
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
      // stay. A denial or failed read (no data) and another account clear them at once.
      const held = last.current;
      if (!data || !held || held.account !== account) return labels;
      for (const [id, label] of held.labels) if (linked.has(id)) labels.set(id, label);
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
        show, key:destinationKey(show), writable:writable(show, home),
        registration:chat ? {addressed:true, threadId:id, streamId:chat.stream_id, generation:chat.generation} : undefined});
    }
    last.current = {account, labels};
    return labels;
  }, [members, scope, ready, data, account, inventory, current, sessions, home, scheme, palette.muted]);
}
