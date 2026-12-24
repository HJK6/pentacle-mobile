import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyPentacleEvent,
  applyPentacleSessionInventory,
  applyPentacleSessionSummary,
  applyPentacleSnapshotMessage,
  endUncheckedWorking,
  initialPentacleStreamState,
  UNCHECKED_WORKING_LIMIT_MS,
  type PentacleEvent,
  type PentacleSessionSummary,
  type PentacleStreamState,
  type TurnState,
} from '../src/index';

const STREAM = 'hosta:worker';
const T0 = Date.parse('2026-12-20T12:00:00.000Z');

function session(over: Partial<PentacleSessionSummary> = {}): PentacleSessionSummary {
  return {
    stream_id: STREAM, host: 'hosta', provider: 'claude', session_name: 'worker', session_generation: 'g1',
    last_event_at: '2026-12-20T12:00:00.000Z', last_text: '', last_kind: '', draft: '',
    pending: false, working: false, online: true, pane_status: 'pane_alive', capture_liveness: 'idle', ...over,
  };
}
const unchecked = (over: Partial<PentacleSessionSummary> = {}) => session({ capture_liveness: 'transport_unknown', ...over });

function active(turn: TurnState | undefined = { phase: 'working' }, working = true): PentacleStreamState {
  return {
    ...initialPentacleStreamState,
    connected: true,
    sessions: [session({ working, working_label: 'Working 106s' })],
    workingByStream: turn ? { [STREAM]: turn } : {},
  };
}

const RESYNC: Record<string, (state: PentacleStreamState, row: PentacleSessionSummary, now?: number) => PentacleStreamState> = {
  snapshot: (state, row, now = T0) => applyPentacleSnapshotMessage(state, { sessions: [row] }, undefined, now),
  inventory: (state, row, now = T0) => applyPentacleSessionInventory(state, [row], now),
};

for (const [via, resync] of Object.entries(RESYNC)) {
  test(`${via}: an unchecked row keeps the running turn, its label and its start time`, () => {
    const once = resync(active(), unchecked());
    assert.equal(once.workingByStream?.[STREAM]?.phase, 'working');
    assert.equal(once.sessions[0].working, true);
    assert.equal(once.sessions[0].working_label, 'Working 106s');
    assert.deepEqual(resync(once, unchecked(), T0 + 5000).workingKeptSince, { [STREAM]: T0 });
  });

  test(`${via}: a running turn is kept although the last row had not caught up`, () => {
    const next = resync(active({ phase: 'working' }, false), unchecked());
    assert.equal(next.workingByStream?.[STREAM]?.phase, 'working');
    assert.equal(next.sessions[0].working, true);
  });

  test(`${via}: a pending turn or no turn is kept when the row said working`, () => {
    assert.equal(resync(active({ phase: 'pending' }), unchecked()).sessions[0].working, true);
    assert.equal(resync(active(undefined), unchecked()).sessions[0].working, true);
    assert.equal(resync(active({ phase: 'pending' }, false), unchecked()).sessions[0].working, false);
    assert.equal(resync(active({ phase: 'idle' }), unchecked()).sessions[0].working, false);
  });

  test(`${via}: checked idle, no capture report, a dead pane and a new generation end it`, () => {
    for (const row of [
      session(),
      session({ capture_liveness: undefined }),
      unchecked({ pane_status: 'pane_dead' }),
      unchecked({ session_generation: 'g2' }),
      unchecked({ session_generation: undefined }),
    ]) {
      const next = resync(active(), row);
      assert.notEqual(next.workingByStream?.[STREAM]?.phase, 'working');
      assert.equal(next.sessions[0].working, false);
      assert.deepEqual(next.workingKeptSince, {});
    }
  });

  test(`${via}: a working successor does not inherit the turn`, () => {
    const next = resync(active(), session({ session_generation: 'g2', working: true }));
    assert.equal(next.workingByStream?.[STREAM], undefined);
    assert.equal(next.sessions[0].working, true);
  });

  test(`${via}: a resync after the limit no longer keeps it`, () => {
    const next = resync(resync(active(), unchecked()), unchecked(), T0 + UNCHECKED_WORKING_LIMIT_MS);
    assert.equal(next.sessions[0].working, false);
    assert.equal(next.workingByStream?.[STREAM]?.phase, 'idle');
  });
}

test('the limit ends only what no checked report confirmed', () => {
  const kept = RESYNC.inventory(active(), unchecked());
  assert.equal(endUncheckedWorking(kept, T0 + UNCHECKED_WORKING_LIMIT_MS - 1), kept);
  const ended = endUncheckedWorking(kept, T0 + UNCHECKED_WORKING_LIMIT_MS);
  assert.equal(ended.sessions[0].working, false);
  assert.equal(ended.workingByStream?.[STREAM]?.phase, 'idle');
  assert.deepEqual(ended.workingKeptSince, {});
});

test('a checked row or a working event takes the limit away, ordinary output does not', () => {
  const kept = RESYNC.inventory(active(), unchecked());
  const event = (kind: string, raw: Record<string, unknown>): PentacleEvent => ({
    daemon_seq: 5, kind, text: kind, stream_id: STREAM, host: 'hosta', provider: 'claude', session_name: 'worker',
    session_id: STREAM, timestamp: '2026-12-20T12:00:05.000Z', raw,
  });
  const later = T0 + UNCHECKED_WORKING_LIMIT_MS;
  assert.equal(endUncheckedWorking(applyPentacleSessionSummary(kept, session({ working: true })), later).sessions[0].working, true);
  assert.equal(endUncheckedWorking(applyPentacleEvent(kept, event('WORKING', { working: true })), later).sessions[0].working, true);
  assert.equal(endUncheckedWorking(applyPentacleEvent(kept, event('ASSIST_TEXT', {})), later).sessions[0].working, false);
});

test('an assistant composite follows its own working source', () => {
  const state = active();
  state.sessions = [{ ...state.sessions[0], session_kind: 'assistant_composite' }];
  assert.equal(RESYNC.snapshot(state, unchecked({ session_kind: 'assistant_composite' })).sessions[0].working, false);
});
