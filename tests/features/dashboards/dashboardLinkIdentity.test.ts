import {
  applyPentacleEvent,
  initialPentacleStreamState,
  selectSessionDetail,
  type PentacleEvent,
  type PentacleSessionSummary,
} from 'pentacle-chat-core';

// The shared model reuses an unchanged transcript row object across rebuilds; a changed link must not be reused.
const time = '2026-12-23T00:00:00.000Z';
let streamCount = 0;

function rows(stream: string, links: unknown[]) {
  const session: PentacleSessionSummary = {
    stream_id: stream, host: 'fixture', provider: 'codex', session_name: 'links',
    last_event_at: time, last_text: '', last_kind: '', draft: '', pending: false, working: false, online: true,
  };
  let state = { ...initialPentacleStreamState, connected: true, sessions: [session] };
  links.forEach((link, index) => {
    const event: PentacleEvent = {
      stream_id: stream, session_id: stream, host: 'fixture', provider: 'codex', session_name: 'links',
      timestamp: time, daemon_seq: 7 + index, kind: 'ASSIST', text: `Message ${index}`, raw: link ? { dashboard_link: link } : {},
    };
    state = applyPentacleEvent(state, event);
  });
  return selectSessionDetail(state, stream, { visibleCount: 'all' })!.transcriptItems;
}

const catalogLink = { dashboard: 'sample-models', target: { path: ['sample-project', 'sample-model'] }, title: 'Sample model' };
const designLink = { dashboard: 'design', target: { project_id: 'delivery', design_id: 'delivery-board', view_id: 'prototype' }, title: 'Prototype' };

test.each([
  ['a changed catalog target', catalogLink, { ...catalogLink, target: { path: ['sample-project', 'other-model'] } }],
  ['a catalog target added', { dashboard: 'sample-models' }, { dashboard: 'sample-models', target: { path: ['sample-project'] } }],
  ['a changed Design view', designLink, { ...designLink, target: { ...designLink.target, view_id: 'review' } }],
  ['another board', catalogLink, { ...catalogLink, dashboard: 'sample-other' }],
])('%s counts as a different row', (_case, before, after) => {
  const stream = `fixture:links-${++streamCount}`;
  const [first] = rows(stream, [before]);
  // A second event changes the content version so the transcript is rebuilt with the first row's id kept.
  const [second] = rows(stream, [after, null]);
  expect(second.id).toBe(first.id);
  expect(second).not.toBe(first);
  expect(second.dashboardLink).toEqual(after);
});

test.each([
  ['an identical catalog link', catalogLink],
  ['an identical Design link', designLink],
])('%s keeps the same row', (_case, link) => {
  const stream = `fixture:links-${++streamCount}`;
  const [first] = rows(stream, [link]);
  const [second] = rows(stream, [{ ...link }, null]);
  expect(second).toBe(first);
});
