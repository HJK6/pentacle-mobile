import { logTelemetry } from 'pentacle-chat-core';
import { MOBILE_TELEMETRY_EVENTS } from '../../services/mobileTelemetryEvents';

/** Scenario evidence contains only synthetic row identities and geometry. */
export function traceThreadStatus(kind: string, data: Record<string, unknown>) {
  if (process.env.EXPO_PUBLIC_HARNESS !== '1') return;
  try {
    const runtime = require('../../utils/harnessRuntime') as typeof import('../../utils/harnessRuntime');
    if (runtime.getScenario() !== 'thread_status_navigation' || !runtime.isArmed()) return;
    logTelemetry(MOBILE_TELEMETRY_EVENTS.HARNESS_UI_TRACE as Parameters<typeof logTelemetry>[0], {
      kind, timestamp_emitter_wall: Date.now(), ...data,
    });
  } catch { /* Evidence collection does not alter navigation. */ }
}
