import { logTelemetry, teeTelemetrySink } from 'pentacle-chat-core';
import { getPentacleStreamState } from '../src/services/pentacleStream';
import { getFixture, STREAMING_SELECTION_APPEND, STREAMING_SELECTION_SEQ, STREAMING_SELECTION_TEXT } from '../src/harness/screenshotFixtures';
import { installSelectionAppend } from '../src/harness/screenshotHarness';

const selection = (rowId: string, length: number) => logTelemetry('chat:message_selection_changed' as Parameters<typeof logTelemetry>[0],
  { row_id: rowId, block_id: 'b', start: 0, end: length, length });
const streamingText = () => getPentacleStreamState().events.find(event => event.daemon_seq === STREAMING_SELECTION_SEQ)?.text;

test('a selection in the streaming row appends its text once, without a socket', () => {
  jest.useFakeTimers();
  const seen: string[] = [];
  const stop = teeTelemetrySink(payload => seen.push(String(payload.message)));
  try {
    const fixture = getFixture('session', 'text_selection')!;
    installSelectionAppend(fixture, 100);
    jest.advanceTimersByTime(0);
    selection('2', 6);
    selection(String(STREAMING_SELECTION_SEQ), 0);
    jest.advanceTimersByTime(500);
    expect(seen).not.toContain('harness:selection_append_applied');
    selection(String(STREAMING_SELECTION_SEQ), 6);
    jest.advanceTimersByTime(100);
    expect(streamingText()).toBe(`${STREAMING_SELECTION_TEXT}${STREAMING_SELECTION_APPEND}`);
    expect(seen.filter(name => name === 'harness:selection_append_applied')).toHaveLength(1);
    selection(String(STREAMING_SELECTION_SEQ), 6);
    jest.advanceTimersByTime(500);
    expect(seen.filter(name => name === 'harness:selection_append_applied')).toHaveLength(1);
  } finally {
    stop();
    jest.useRealTimers();
  }
});
