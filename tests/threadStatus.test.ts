import { decodeThreadStatus, statusSourceKey, threadStatusRequest } from '../src/services/threadStatus';
import { decodeExactThreadSource, decodeSelectedTimeline, threadSourceRequest, threadMilestoneRequest } from '../src/services/threadLedger';
import { approvedReviews, catalogRevisions, matchesThreadQuestion, decodeOpenThreadQuestions, decodeReviewCard, milestoneEvents, retainedReview } from '../src/services/threadStatusContext';
import { nativeSourceRows, sourceIdentity } from '../src/components/threads/threadSourceNavigation';
import { selectSessionDetail, type PentacleEvent, type PentacleStreamState } from 'pentacle-chat-core';

const current = require('./fixtures/thread-status/status-current.json');
const older = require('./fixtures/thread-status/status-log-page.json');
const decisions = require('./fixtures/thread-status/status-decisions.json');
const empty = require('./fixtures/thread-status/status-empty.json');
const unknown = require('./fixtures/thread-status/status-unknown-freshness.json');
const requests = require('./fixtures/thread-status/status-requests.json');
const socketStatus = require('./fixtures/thread-status/socket-status.json');
const socketAnchors = require('./fixtures/thread-status/socket-anchors.json');
const nativeEvents = require('./fixtures/thread-status/socket-native-events.json');
const reviewPages = require('./fixtures/thread-status/review-pages.json');
const filingPages = require('./fixtures/thread-status/filing-pages.json');
const promptList = require('./fixtures/thread-status/prompt-list.json');
const promptStatus = require('./fixtures/thread-status/prompt-status.json');
const designCard = require('./fixtures/thread-status/design-card.json');
const threadId = current.thread_id;
const decode = (value: any, filter = false, before?: number) =>
  decodeThreadStatus(value, value.thread_id, value.request_id, filter, before);

test('all six frozen shared fixtures obey the correlated request, cursor and current fold contract', () => {
  for (const [name, response] of Object.entries({ current, log_page: older, decisions, empty, unknown_freshness: unknown })) {
    const request = requests[name];
    expect({ ...threadStatusRequest(threadId, request.decisions, request.before), request_id: request.request_id }).toEqual(request);
    expect(decodeThreadStatus(response, threadId, request.request_id, request.decisions, request.before)).not.toBeNull();
  }
  expect(decode(current)?.events.map(item => item.sequence)).toEqual(Array.from({ length: 25 }, (_, index) => 30 - index));
  expect(decode(current)?.next_before).toBe(6);
  expect(decode(older, false, 6)?.events.map(item => item.sequence)).toEqual([5, 4, 3, 2, 1]);
  expect(decode(older, false, 6)?.next_before).toBeNull();
  expect(decode(decisions, true)?.events.map(item => [item.sequence, item.kind === 'decision' && item.active]))
    .toEqual([[28, true], [20, true], [7, false], [4, false]]);
  expect(decode(older, false, 6)?.current).toEqual(decode(current)?.current);
  expect(decode(decisions, true)?.current).toEqual(decode(current)?.current);
  expect(decode(empty)?.freshness.objective_present).toBe(false);
  expect(decode(unknown)?.freshness.operator_messages_since_save).toBeNull();
});

test('actual authenticated socket reads and exact voice anchor decode unchanged', () => {
  for (const response of socketStatus) expect(decode(response)).not.toBeNull();
  const { request, response } = socketAnchors[0];
  expect(threadSourceRequest(request.thread, request.anchor_key)).toEqual(request);
  const row = decodeExactThreadSource(response, request.thread, response.request_id, request.anchor_key);
  expect(row?.voice).toEqual({ duration_s: 4 });
  expect(row?.text).toBe('Build the composer');
  for (const failed of socketAnchors.slice(1)) {
    expect(decodeExactThreadSource(failed.response, failed.request.thread, failed.response.request_id, failed.request.anchor_key)).toBeNull();
  }
});

test.each([
  ['wrong correlation', { request_id: 'other' }],
  ['wrong operation', { type: 'thread_ledger.timeline.ok' }],
  ['invalid cursor', { next_before: 7 }],
  ['duplicate record', { events: [current.events[0], current.events[0]] }],
  ['ascending events', { events: [...current.events].reverse() }],
  ['oversized page', { events: [...current.events, ...older.events] }],
  ['malformed record', { events: [{ ...current.events[0], owner: null }] }],
  ['non-ISO time', { freshness: { ...current.freshness, progress_at: 'yesterday' } }],
  ['negative freshness', { freshness: { ...current.freshness, operator_messages_since_save: -1 } }],
  ['contradictory objective', { freshness: { ...current.freshness, objective_present: null } }],
])('refuses %s', (_name, patch) => {
  expect(decodeThreadStatus({ ...current, ...patch }, threadId, current.request_id)).toBeNull();
});

test('does not accept another physical thread, a repeated sequence cursor or unfiltered decisions', () => {
  expect(decodeThreadStatus(current, 'other-thread', current.request_id)).toBeNull();
  expect(decode(current, false, 30)).toBeNull();
  expect(decode(current, true)).toBeNull();
  expect(() => threadStatusRequest(threadId, false, 0)).toThrow();
});

test('freshness retains explicit unknown, warning threshold and final outcome', () => {
  const outcome = { ...current.current.progress, result: undefined, next: undefined, owner: undefined, outcome: 'Done' };
  expect(decode({ ...current, current: { ...current.current, progress: outcome }, freshness: { ...current.freshness, operator_messages_since_save: 3 } })?.current.progress).toEqual(outcome);
  const inaccessible = { ...empty, freshness: { ...empty.freshness, objective_present: null } };
  expect(decode(inaccessible)?.freshness.objective_present).toBeNull();
});

test('one exact ordinary anchor refuses neighboring, compact, missing, ambiguous and stale responses', () => {
  const { request, response } = socketAnchors[0];
  const entry = response.entries[0];
  const key = request.anchor_key;
  for (const entries of [
    [{ ...entry, happened_at: '2026-01-01T00:00:00Z' }],
    [{ ...entry, subject_id: 'other' }],
    [{ ...entry, subject_stream: 'other' }],
    [{ ...entry, full_text: false }],
    [{ ...entry, source_missing: true }],
    [entry, entry],
    [],
  ]) {
    expect(decodeExactThreadSource({ ...response, entries }, request.thread, response.request_id, key)).toBeNull();
  }
  expect(decodeExactThreadSource(response, request.thread, 'other', key)).toBeNull();
  expect(decodeExactThreadSource({ ...response, thread_id: 'other' }, request.thread, response.request_id, key)).toBeNull();
});

test('full selected milestone pages carry the existing cursor, require correlation, and reject repetition', () => {
  const pages = reviewPages.opted_in;
  const id = pages[0].entries[0].pointer.thread_id;
  let previous: any;
  for (const [index, raw] of pages.entries()) {
    const request = threadMilestoneRequest(id, previous);
    expect(request).toEqual({ type: 'thread_ledger.timeline', thread: id, full: true, include_milestones: true, ...(previous ? { after_key: previous } : {}) });
    const value = { ...raw, type: 'thread_ledger.timeline.ok', request_id: String(index) };
    expect(decodeSelectedTimeline(value, id, String(index), previous)).not.toBeNull();
    expect(decodeSelectedTimeline(value, id, 'wrong', previous)).toBeNull();
    if (raw.next_key) expect(decodeSelectedTimeline(value, id, String(index), raw.next_key)).toBeNull();
    previous = raw.next_key;
  }
});

test('only positive paired approval and a unique retained complete revision make a review link', () => {
  const rows = reviewPages.opted_in.flatMap((page: any) => page.entries);
  const approved = rows.find((row: any) => row.milestone?.kind === 'design_result');
  const catalog = catalogRevisions({ schema: 'design-catalog.v1', projects: [{ id: 'fixture', sync: 'verified', revisions: [{ revision_id: approved.milestone.revision_id, complete: true }] }] });
  expect(approvedReviews([approved], catalog)).toEqual([]);
  expect(approvedReviews(rows, [])).toEqual([]);
  expect(approvedReviews(rows, [...catalog, { ...catalog[0], projectId: 'other' }])).toEqual([]);
  expect(approvedReviews(rows, catalog)).toEqual([{ questionId: 'q-review', projectId: 'fixture', revisionId: approved.milestone.revision_id, happenedAt: approved.happened_at, title: 'Review concept' }]);
  expect(approvedReviews(rows.map((row: any) => row === approved ? { ...row, milestone: { ...row.milestone, outcome: 'feedback' } } : row), catalog)).toEqual([]);
  expect(approvedReviews(reviewPages.default.flatMap((page: any) => page.entries), catalog)).toEqual([]);
  expect(catalogRevisions({ schema: 'design-catalog.v1', projects: [{ id: 'fixture', sync: 'pending', revisions: [{ revision_id: approved.milestone.revision_id, complete: true }] }] })).toEqual([]);
  const filed = filingPages.opted_in.flatMap((page: any) => page.entries);
  const id = filed[0].pointer.thread_id;
  expect(milestoneEvents(filed, id).filter(event => event.label === 'Filing changed')).toHaveLength(2);
});

test('untagged questions need exact live status, even after a handoff', () => {
  const response = promptList[0], threadId = 'thread-a';
  const link = decodeOpenThreadQuestions(response, response.request_id, threadId)!.find(q => q.questionId === 'q-one')!;
  const row = response.questions.find((q: any) => q.question_id === link.questionId);
  const matches = (patch = {}) => matchesThreadQuestion({type: 'prompt.status.ok', request_id: 'status', ok: true,
    question: {...row, current_thread_id: threadId, ...patch}}, 'status', link);
  expect(matches({handler: {stream_id:'new-lead'}})).toBe(true);
  for (const patch of [{state:'answered'}, {current_thread_id:null}, {current_thread_id:'other'}, {notification_id:'other'},
    {question_id:'other'}, {envelope:{...row.envelope, question_id:'other'}}]) expect(matches(patch)).toBe(false);
  expect(decodeOpenThreadQuestions(response, 'wrong', threadId)).toBeNull();
  expect(decodeOpenThreadQuestions({...response, questions:[row,row]}, response.request_id, threadId)).toEqual([]);
});

test('exact retained review requires original question, thread, project, board and all screens', () => {
  const response = promptStatus[0];
  const question = response.question;
  const link = { questionId: question.question_id, projectId: designCard.design.project_id,
    revisionId: designCard.design.revision_id, happenedAt: current.events[0].saved_at };
  const value = { ...response, question: { ...question, envelope: { ...question.envelope, card: designCard } } };
  const card = decodeReviewCard(value, response.request_id, question.current_thread_id, link)!;
  expect(card).toEqual({ designId: 'review', viewIds: ['overview'] });
  expect(decodeReviewCard(value, response.request_id, 'other', link)).toBeNull();
  expect(decodeReviewCard(value, response.request_id, question.current_thread_id, { ...link, projectId: 'other' })).toBeNull();
  expect(decodeReviewCard(value, response.request_id, question.current_thread_id, { ...link, revisionId: 'b'.repeat(64) })).toBeNull();
  const manifest = {
    project_id: link.projectId, revision_id: link.revisionId, complete: true,
    views: [{ id: 'overview', title: 'Overview', viewport: { width: 393, height: 852 }, screenshots: [{ path: 'screenshots/overview.png', sha256: 'b'.repeat(64) }] }],
    designs: [{ id: 'review', title: 'Review', nodes: [{ type: 'screen', view: 'overview' }] }],
  };
  const origin = 'https://fixture.example';
  expect(retainedReview(manifest, origin, link, card)?.screens[0].uri).toBe(`${origin}/design-media/fixture/${link.revisionId}/design-preview/review/overview`);
  expect(retainedReview({ ...manifest, designs: undefined }, origin, link, card)).toBeNull();
  expect(retainedReview({ ...manifest, revision_id: 'b'.repeat(64) }, origin, link, card)).toBeNull();
  expect(retainedReview({ ...manifest, designs: [{ ...manifest.designs[0], id: 'wrong-board' }] }, origin, link, card)).toBeNull();
  expect(retainedReview({ ...manifest, designs: [{ ...manifest.designs[0], nodes: [{ type: 'section', view: 'overview' }] }] }, origin, link, card)).toBeNull();
});

test('native event and receipt proof map only exact rendered identities, independent of text or messageId', () => {
  const stream = Object.keys(nativeEvents)[0];
  const events = nativeEvents[stream] as PentacleEvent[];
  const state = {
    events, sessions: [{ stream_id: stream, host: 'localhost', provider: 'claude', session_name: stream.split(':')[1],
      title: 'Fixture', session_generation: 'generation', bootstrap_state: 'ready', last_event_at: events.at(-1)?.timestamp,
      online: true, working: false, pending: false }], connected: true, connecting: false, drafts: {}, hosts: {}, machineStats: {},
    updates: [], notifications: [],
  } as unknown as PentacleStreamState;
  const rows = selectSessionDetail(state, stream, { visibleCount: 40 })!.transcriptItems;
  const input = { subject_kind: 'direct_message', subject_stream: stream, subject_id: events[0].request_id!, happened_at: '2026-01-01T00:00:00Z' };
  const reply = { subject_kind: 'direct_reply', subject_stream: stream, subject_id: String(events[1].daemon_seq), happened_at: events[1].timestamp };
  const wrong = { ...input, subject_id: 'wrong-message-id' };
  const map = nativeSourceRows(events, rows.map(row => ({ ...row, messageId: wrong.subject_id })), stream, 'generation', [input, reply, wrong]);
  expect(map.get(sourceIdentity(input))).toBe(rows.find(row => row.isUser)?.id);
  expect(map.get(sourceIdentity(reply))).toBe(rows.find(row => row.eventKey === `${stream}:${events[1].daemon_seq}`)?.id);
  expect(map.has(sourceIdentity(wrong))).toBe(false);
  expect(nativeSourceRows(events.map(event => ({ ...event, session_generation: 'other' })), rows, stream, 'generation', [input, reply]).size).toBe(0);
  expect(nativeSourceRows(events, rows, 'other', 'generation', [input, reply]).size).toBe(0);
  expect(nativeSourceRows(events.map(event => ({ ...event, request_id: undefined, raw: { ...event.raw, request_id: input.subject_id } })), rows, stream, 'generation', [input]).size).toBe(0);
  const duplicate = { ...events[0], daemon_seq: 9000 };
  expect(nativeSourceRows([...events, duplicate], rows, stream, 'generation', [input]).size).toBe(0);
  expect(statusSourceKey(input)).toEqual([input.happened_at, input.subject_id, input.subject_kind, stream]);
});

test('a page with a scope fact is read, with or without it in the current values', () => {
  const scope = { ...current.current.objective, kind: 'scope', text: 'Web only' };
  const withScope = { ...current, current: { ...current.current, scope } };
  expect(decode(withScope)?.current.scope).toEqual(scope);
  expect(decode(current)?.current).not.toHaveProperty('scope');
  expect(decode({ ...current, current: { ...current.current, scope: current.current.objective } })).toBeNull();
  expect(decode({ ...current, current: { ...current.current, scope: { ...scope, source: null } } })).toBeNull();
  const events = current.events.map((entry: any, index: number) => index === 1 ? { ...scope, sequence: entry.sequence } : entry);
  expect(decode({ ...current, events })?.events[1].kind).toBe('scope');
});
