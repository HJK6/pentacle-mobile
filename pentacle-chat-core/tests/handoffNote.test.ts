import assert from 'node:assert/strict';
import test from 'node:test';
import { interpretPentacleEvent } from '../src/services/pentacleEventInterpreter.ts';
import { applyPentacleEvent, initialPentacleStreamState, selectSessionDetail } from '../src/index.ts';
import type { PentacleEvent } from '../src/types/pentacle';

test('a handoff uses the Daemon card while an identical operator copy stays a user bubble', () => {
  const note: PentacleEvent = {
    daemon_seq: 1, host: 'hosta', provider: 'codex', session_id: 'successor',
    session_name: 'successor', stream_id: 'hosta:successor', timestamp: '2026-12-01T00:00:00Z',
    kind: 'SYSTEM', text: 'Resume here.', raw: { subtype: 'handoff-initial-prompt' },
  };
  const state = {
    ...initialPentacleStreamState,
    connected: true,
    sessions: [{
      stream_id: note.stream_id, host: note.host, provider: note.provider,
      session_name: note.session_name, last_event_at: note.timestamp,
      last_text: note.text, last_kind: note.kind, draft: '', pending: false,
      working: false, online: true,
    }],
  };
  const visible = selectSessionDetail(applyPentacleEvent(state, note), note.stream_id,
    { visibleCount: 'all' })?.transcriptItems;
  assert.equal(visible?.length, 1);
  assert.equal(visible?.[0].displayRule, 'bubble:agent');
  assert.equal(visible?.[0].label, 'Daemon');
  const result = interpretPentacleEvent(note);
  assert.equal(result.caseId, 'daemon-notice');
  assert.equal(result.label, 'Daemon');
  assert.equal(result.text, 'Handoff\nResume here.');
  assert.equal(interpretPentacleEvent({ ...note, kind: 'USER' }).displayRule, 'bubble:user');
});
