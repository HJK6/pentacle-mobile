import { resolveThreadLane, type ThreadOverview } from './threadLedger';
import laneHues from './lane_hues.json';

export type LaneInventory = { lanes: readonly { lane_id: string; title: string }[] } | null;
type Filing = NonNullable<ThreadOverview['filing']>;
type FilingRead = {
  token: number;
  filing: Filing | undefined;
  sequence: number | undefined;
  lastValid?: { sequence: number; home: string | null };
};
type ThreadReads = { highest: number; conflictSequence?: number; list?: FilingRead; show?: FilingRead };

// Exact keys from the pinned public palette; no CSS supplied by a thread is painted.
const hues = new Map(laneHues.palette.map(({ key, hex }) => [key, hex]));

export function laneHue(filing: Filing | undefined, inventory: LaneInventory, current: boolean): string | undefined {
  return swatchHue(laneSwatch(filing, inventory, current));
}

/** The palette key of a verified lane colour. A theme turns it into paint. */
export function laneSwatch(filing: Filing | undefined, inventory: LaneInventory, current: boolean): string | undefined {
  if (!filing || filingSequence(filing) === undefined || filing.home_lane === null) return undefined;
  if (resolveThreadLane(filing.home_lane, inventory, current).kind !== 'resolved') return undefined;
  return hues.has(filing.color_key) ? filing.color_key : undefined;
}

export const swatchHue = (key: string | undefined): string | undefined => key === undefined ? undefined : hues.get(key);

export function filingSequence(filing: Filing | undefined): number | undefined {
  const sequence = filing?.sequence;
  if (typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence < 0) return undefined;
  const home = filing?.home_lane;
  if (home === null) return sequence;
  return typeof home === 'string' && home.length > 0 && home.trim() === home && sequence > 0 ? sequence : undefined;
}

/** One recorded filing: the same sequence, lane and colour. */
export const sameFiling = (a: Filing | undefined, b: Filing | undefined) => filingSequence(a) !== undefined
  && filingSequence(a) === filingSequence(b) && a?.home_lane === b?.home_lane && a?.color_key === b?.color_key;

/** Opaque sRGB mix for the accessible light-theme lane mark. */
export function blendLaneColor(base: string, hue: string, weight: number): string {
  const channels = [1, 3, 5].map(index => Math.round(
    parseInt(base.slice(index, index + 2), 16) * (1 - weight)
    + parseInt(hue.slice(index, index + 2), 16) * weight,
  ));
  return '#' + channels.map(channel => channel.toString(16).padStart(2, '0')).join('');
}

/** One instance per authorized account and connection. Request order
 * breaks ties, but a response can never lower a thread's accepted sequence. */
export class ThreadFilingReads {
  private records = new Map<string, ThreadReads>();
  private listeners = new Set<() => void>();
  private version = 0;
  private request = 0;
  private listSettled = 0;
  private listFailure = 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.version;
  beginShow = () => ++this.request;
  beginList = () => ++this.request;

  private publish() {
    this.version += 1;
    this.listeners.forEach(listener => listener());
  }

  private accept(id: string, source: 'list' | 'show', token: number, filing?: Filing) {
    const record = this.records.get(id) ?? { highest: -1 };
    const sequence = filingSequence(filing);
    if (token < (record[source]?.token ?? 0) || (sequence !== undefined && sequence < record.highest)) return;
    const previous = record[source]?.lastValid;
    if (sequence !== undefined && filing) {
      record.highest = Math.max(record.highest, sequence);
      if (previous?.sequence === sequence && previous.home !== filing.home_lane)
        record.conflictSequence = sequence;
    }
    const lastValid = sequence === undefined || !filing ? previous
      : { sequence, home: filing.home_lane };
    record[source] = { token, filing, sequence, lastValid };
    this.records.set(id, record);
  }

  acceptList(token: number, rows: readonly ThreadOverview[]): boolean {
    if (token < this.listSettled) return false;
    this.listSettled = token;
    const ids = new Set<string>();
    const duplicates = new Set<string>();
    for (const row of rows) {
      if (ids.has(row.thread_id)) duplicates.add(row.thread_id);
      ids.add(row.thread_id);
    }
    for (const row of rows) {
      this.accept(row.thread_id, 'list', token, duplicates.has(row.thread_id) ? undefined : eligibleFiling(row));
    }
    // The attention view may omit a valid link. Only returned thread records
    // update filing evidence for that thread.
    this.publish();
    return true;
  }

  failList(token: number) {
    if (token < this.listSettled) return;
    this.listSettled = token;
    this.listFailure = token;
    for (const id of this.records.keys()) this.accept(id, 'list', token);
    this.publish();
  }

  acceptShow(id: string, token: number, show?: ThreadOverview) {
    this.accept(id, 'show', token, show?.thread_id === id ? eligibleFiling(show) : undefined);
    this.publish();
  }

  /** A new selection must prove a contextual show again, even for the same ID. */
  invalidateShow(id: string) {
    this.acceptShow(id, this.beginShow());
  }

  /** Whether a read on this connection already contradicts a filing kept from an earlier one. */
  supersedes(id: string, kept: Filing | undefined): boolean {
    const record = this.records.get(id);
    const sequence = filingSequence(kept);
    if (!kept || sequence === undefined) return true;
    if (!record || record.highest < sequence) return false;
    return record.highest > sequence || record.conflictSequence === sequence
      || [record.list, record.show].some(read => read?.lastValid?.sequence === sequence && read.lastValid.home !== kept.home_lane);
  }

  filing(id: string, source: 'list' | 'show'): Filing | undefined {
    const record = this.records.get(id);
    const read = record?.[source];
    if (!record || !read || read.sequence === undefined || read.sequence !== record.highest
        || record.conflictSequence === record.highest) return undefined;
    const { list, show } = record;
    if (list?.lastValid?.sequence === record.highest && show?.lastValid?.sequence === record.highest
        && list.lastValid.home !== show.lastValid.home) return undefined;
    if (source === 'list') return read.filing;
    if (this.listFailure > read.token) return undefined;
    if (list && list.token > read.token) {
      // Equal-sequence changes can reflect a newly resolved lane hue. An invalid
      // newer read cannot provide authority, and a newer sequence needs a show.
      if (list.sequence === undefined) return undefined;
      if (list.sequence === read.sequence) return list.filing;
    }
    return read.filing;
  }
}

let connection: { scope: string; reads: ThreadFilingReads; holders: number } | null = null;

/** The filing evidence of the connection in use: one for all the surfaces mounted on it, so none falls behind another. */
export function connectionFilingReads(scope: string): ThreadFilingReads {
  if (connection?.scope !== scope) connection = { scope, reads: new ThreadFilingReads(), holders: 0 };
  return connection.reads;
}

/** Held by each mounted surface. The last one to leave takes the evidence with it. */
export function holdFilingReads(scope: string, reads: ThreadFilingReads): () => void {
  const held = connection ??= { scope, reads, holders: 0 };
  if (held.reads !== reads) return () => {};
  held.holders += 1;
  return () => { if (!--held.holders && connection === held) connection = null; };
}

function eligibleFiling(row: ThreadOverview): Filing | undefined {
  return row.canonical_thread_id === row.thread_id && row.merged_into === null && row.state !== 'unregistered'
    ? row.filing : undefined;
}
