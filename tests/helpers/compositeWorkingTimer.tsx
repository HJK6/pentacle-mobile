import React from 'react';
import { act, render, screen } from '@testing-library/react-native';
import {
  applyPentacleSessionInventory, applyPentacleWorkingState, initialPentacleStreamState, SESSION_SENDING_VISIBLE_AFTER_MS,
  type PentacleStreamState,
} from 'pentacle-chat-core';

export const timerStreamId = 'fixture:composite:assistant';

// Replay mobile summaries on one mount. The list and open chat must agree
// even when the local draft and optimistic turn still say "working".
export function replayCompositeTimer(
  Screen: React.ComponentType,
  update: (state: PentacleStreamState) => void,
  timerIds: string[],
) {
  const stream_id = timerStreamId;
  const identity = { stream_id, provider: 'composite', host: 'fixture', session_name: 'assistant' };
  const timestamp = new Date().toISOString();
  let state: PentacleStreamState = {
    ...initialPentacleStreamState, connected: true, connecting: false,
    drafts: { [stream_id]: {
      ...identity, session_id: 'sample', daemon_seq: 1, kind: 'DRAFT',
      text: '', timestamp, raw: { working: true },
    } },
  };
  function sample(elapsed_ms: number, start?: number | null, inventory = true) {
    const turn = start === undefined ? {} : { working_turn_started_ms: start };
    if (inventory) {
      state = applyPentacleSessionInventory(state, [{
        ...identity, session_kind: 'assistant_composite', online: true,
        last_event_at: '', last_kind: '', last_text: '', draft: '',
        pending: false, working: start !== null, ...turn,
      }]);
    }
    state = applyPentacleWorkingState(state, {
      stream_id, timestamp: new Date().toISOString(), elapsed_ms, ...turn,
      tokens_input: 0, tokens_output: 0, tokens_cache_read: 0, tokens_cache_creation: 0,
      tokens_phase: 'down', shell_count_started: 0, tasks: [],
      task_summary: { total: 0, done: 0, in_progress: 0, open: 0 },
    });
    update({ ...state, workingByStream: { [stream_id]: { phase: 'working' } } });
  }
  const read = () => timerIds.map(id => screen.queryByTestId(id)?.props.children ?? null);
  const advance = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });

  sample(12_000, Date.now() - 12_000);
  const ui = render(<Screen />);
  const readings = [read()];
  advance(500);
  const second = Date.now() - 1_000;
  sample(1_000, second);
  ui.rerender(<Screen />);
  readings.push(read());
  advance(1_000);
  readings.push(read());
  sample(0, second, false); // Rounded sample on the same turn cannot rewind the clock.
  ui.rerender(<Screen />);
  readings.push(read());
  sample(0, Date.now(), false); // Only the start changes, including an active zero.
  ui.rerender(<Screen />);
  advance(SESSION_SENDING_VISIBLE_AFTER_MS); // The row debounces a zero-second start.
  readings.push(read());
  sample(0, null, false);
  ui.rerender(<Screen />);
  readings.push(read());
  const idleIndicators = screen.queryAllByTestId(/^(status-tag-working|working-dock)$/).length;
  sample(3_000); // Legacy inventory and frame omit the field.
  ui.rerender(<Screen />);
  readings.push(read());
  ui.unmount();
  expect(readings).toEqual(['00:12', '00:01', '00:02', '00:02', '00:00', null, '00:03']
    .map(value => timerIds.map(() => value)));
  expect(idleIndicators).toBe(0);
}
