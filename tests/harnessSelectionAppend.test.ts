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
    const uninstall = installSelectionAppend(fixture, 100);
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
    uninstall();
  } finally {
    stop();
    jest.useRealTimers();
  }
});

test('an extended selection with an end in the streaming row fires its own append once', () => {
  jest.useFakeTimers();
  const seen: string[] = [];
  const stop = teeTelemetrySink(payload => seen.push(String(payload.message)));
  const extended = (start: string, active = true) => logTelemetry('chat:message_selection_extended' as Parameters<typeof logTelemetry>[0],
    { active, start_row_id: start, end_row_id: '99', start_block_id: 'b', end_block_id: 'b', start_offset: 0, end_offset: 1 });
  try {
    const uninstall = installSelectionAppend(getFixture('session', 'text_selection')!, 100);
    jest.advanceTimersByTime(0);
    selection(String(STREAMING_SELECTION_SEQ), 6);
    jest.advanceTimersByTime(100);
    expect(seen.filter(name => name === 'harness:selection_append_applied')).toHaveLength(1);
    extended('2');
    extended(String(STREAMING_SELECTION_SEQ), false);
    jest.advanceTimersByTime(500);
    expect(seen.filter(name => name === 'harness:selection_append_applied')).toHaveLength(1);
    extended(String(STREAMING_SELECTION_SEQ));
    jest.advanceTimersByTime(100);
    expect(streamingText()).toBe(`${STREAMING_SELECTION_TEXT}${STREAMING_SELECTION_APPEND}`);
    expect(seen.filter(name => name === 'harness:selection_append_applied')).toHaveLength(2);
    extended(String(STREAMING_SELECTION_SEQ));
    jest.advanceTimersByTime(500);
    expect(seen.filter(name => name === 'harness:selection_append_applied')).toHaveLength(2);
    uninstall();
  } finally {
    stop();
    jest.useRealTimers();
  }
});
