import type { PentacleEvent, PentacleNotification, PentacleStreamState } from 'pentacle-chat-core';
import { getAssistantStreamId } from '../config/local';

// These are presentation hints from an authenticated snapshot, never credentials or a send target.
export interface HomeProfile {
  name: string;
  primary: boolean;
  first_seq?: number;
  hidden_boards: string[];
  boards_revision?: number;
}
export type PhoneState = PentacleStreamState & { homeProfile?: HomeProfile };

export function readHomeProfile(value: unknown): HomeProfile | undefined {
  const profile = value as Partial<HomeProfile> | null;
  if (!profile || typeof profile.name !== 'string' || !profile.name || typeof profile.primary !== 'boolean'
      || !Array.isArray(profile.hidden_boards) || !profile.hidden_boards.every(id => typeof id === 'string')) return;
  return { name: profile.name, primary: profile.primary, hidden_boards: profile.hidden_boards,
    ...(typeof profile.boards_revision === 'number' && Number.isSafeInteger(profile.boards_revision)
      && profile.boards_revision >= 0 ? { boards_revision: profile.boards_revision } : {}),
    ...(typeof profile.first_seq === 'number' && Number.isSafeInteger(profile.first_seq)
      ? { first_seq: profile.first_seq } : {}) };
}

function addressed(profile: HomeProfile, people: unknown) {
  return Array.isArray(people) ? people.includes(profile.name) : profile.primary;
}

export function showHomeEvent(profile: HomeProfile, event: PentacleEvent) {
  if (!profile.primary && profile.first_seq && !event.client_origin && event.daemon_seq < profile.first_seq) return false;
  if (event.kind === 'USER') {
    const sender = event.raw?.home_sender;
    return sender ? sender === profile.name : event.client_origin === true || profile.primary;
  }
  return addressed(profile, event.raw?.home_people);
}

function showNotification(profile: HomeProfile, row: PentacleNotification & { home_people?: string[] }) {
  if (!row.question || (row.surfaced_to_stream_id !== getAssistantStreamId()
      && row.question.assistant_home !== true && row.question.producer_stream_id !== getAssistantStreamId())) return true;
  return addressed(profile, row.home_people);
}

// Keep the shared transport inventory for reconciliation and the shared thread timeline.
// Project only the rendered Home bucket. Never renumber the history cursor or trim page coverage.
export function createHomeView() {
  let previous: PhoneState | undefined;
  let result: PhoneState;
  let sourceRows: PentacleEvent[] | undefined;
  let rows: PentacleEvent[] = [];
  let notifications: PentacleNotification[] = [];
  return (snapshot: PhoneState): PhoneState => {
    const profile = snapshot.homeProfile;
    if (!profile) {
      previous = undefined;
      result = snapshot;
      sourceRows = undefined;
      rows = [];
      notifications = [];
      return snapshot;
    }
    if (previous === snapshot) return result;
    const home = getAssistantStreamId();
    const bucket = snapshot.eventBucketsByStream?.[home];
    const changed = previous?.homeProfile?.name !== profile.name || previous?.homeProfile?.primary !== profile.primary
      || previous?.homeProfile?.first_seq !== profile.first_seq;
    if (changed || snapshot.notifications !== previous?.notifications) {
      notifications = snapshot.notifications.filter(n => showNotification(profile, n));
    }
    if (changed || bucket?.events !== sourceRows) {
      sourceRows = bucket?.events;
      rows = sourceRows?.filter(e => showHomeEvent(profile, e)) ?? [];
    }
    // A shared session preview cannot substitute for a page with no matching messages.
    const sessions = previous?.sessions === snapshot.sessions ? result.sessions : snapshot.sessions.map(session =>
      session.stream_id === home ? { ...session, last_text: '', last_text_provenance: undefined, draft: '' } : session);
    previous = snapshot;
    result = {
      ...snapshot, notifications, sessions,
      ...(bucket ? { eventBucketsByStream: { ...snapshot.eventBucketsByStream, [home]: { ...bucket, events: rows } } } : {}),
    };
    return result;
  };
}
