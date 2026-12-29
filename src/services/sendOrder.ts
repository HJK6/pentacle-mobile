// Messages of one chat and account are written in the order they were sent. None holds the ones after it longer than this.
const SEND_TURN_MS = 10_000;
const sendTurns = new Map<string, Promise<unknown>>();
export function takeSendTurn(line: string) {
  const before = sendTurns.get(line);
  let over!: () => void;
  const own = new Promise<void>(resolve => {
    const limit = setTimeout(resolve, SEND_TURN_MS);
    over = () => { clearTimeout(limit); resolve(); };
  });
  // Over for the next one only when every turn before it is over too.
  const turn = Promise.all([before, own]);
  sendTurns.set(line, turn);
  void turn.then(() => { if (sendTurns.get(line) === turn) sendTurns.delete(line); });
  return { before, over, ended: own };
}

/** Read in parallel, then hand the results to the outbox in tap order. */
export async function orderedDestination<T>(key: string, check: () => Promise<T>) {
  const turn = takeSendTurn('destination:' + key);
  try {
    // The destination has no outgoing row yet. Retire a timed-out read and
    // return its draft for explicit retry. A late result must never send it.
    const result = await Promise.race([check().then(value => ({value})), turn.ended.then(() => undefined)]);
    if (turn.before) await turn.before;
    return result;
  } finally { turn.over(); }
}
