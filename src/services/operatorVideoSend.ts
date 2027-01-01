import { uuid } from 'expo-modules-core';
import { isPentacleAssistantCompositeSession, threadVideoTarget } from 'pentacle-chat-core';
import { sameThreadIntent, videoThreadIntent } from './threadSendProtocol';
import { readPieceBase64 } from './documentSend';
import { outboxStore, type OutboxVideo } from './outboxStore';
import { checkVideoSize, uploadVideo, videoError, type PickedVideo, type VideoOffer, type VideoTarget } from './operatorVideoUpload';
import { decodeThreadShow, threadShowRequest } from './threadLedger';
import { isPentacleSessionSendEligible } from './sessionInputReadiness';
import * as stream from './pentacleStream';

export type VideoDestination = {streamId:string} | {threadId:string};
const denied = 'operator_video_sender_unverified';
const disabled = 'operator_videos_disabled';

function directTarget(id:string): VideoTarget | undefined {
  const session = stream.getPentacleStreamState().sessions.find(s => s.stream_id === id);
  if (!session || !isPentacleSessionSendEligible(session) || session.online === false) return;
  if (isPentacleAssistantCompositeSession(session)) return {kind:'home',id,
    threadHome:session.capabilities?.thread_home_v2 === true,protectedHome:session.capabilities?.protected_home_v1 === true};
  if (session.host && session.session_name && session.session_generation)
    return {kind:'agent',id,host:session.host,session:session.session_name,generation:session.session_generation};
}
function current(offer: Omit<VideoOffer,'target'|'maxBytes'>) {
  const now = stream.operatorVideoSession();
  if (!now || now.scope !== offer.scope) throw videoError(stream.voiceTransportSnapshot().authNeeded ? denied : disabled);
  if (now.socket !== offer.socket || now.epoch !== offer.epoch) throw videoError(disabled);
}
function guardTarget(target:VideoTarget) {
  if (target.kind === 'thread') return;
  const now = directTarget(target.id);
  if (!now || (target.kind === 'agent'
    ? now.kind !== 'agent' || now.generation !== target.generation || now.host !== target.host || now.session !== target.session
    : now.kind !== 'home' || now.threadHome !== target.threadHome || now.protectedHome !== target.protectedHome))
    throw videoError('stale_session_generation');
}

export function matchesVideoDestination({target}:VideoOffer, where?:VideoDestination) {
  return !!where && ('threadId' in where ? target.kind === 'thread' && where.threadId === target.id
    : target.kind !== 'thread' && where.streamId === target.id);
}

async function recipientLimits(target:VideoTarget) {
  const {kind,id} = target;
  const recipient = target.kind === 'agent' ? {kind,id,generation:target.generation}
    : target.kind === 'thread' ? {kind,id,assignment:target.assignment} : {kind,id};
  return stream.videoRpc('limits',{recipient});
}

export async function videoSelectionCurrent(offer:VideoOffer, where?:VideoDestination) {
  if (!matchesVideoDestination(offer, where)) return false;
  try {
    current(offer);
    await recheck(offer.scope, offer.target);
    current(offer);
    return true;
  } catch { return false; }
}

async function freshThread(id:string) {
  const show = decodeThreadShow(await stream.readThreadLedger(threadShowRequest(id),'thread-'+uuid.v4()),id);
  const assignment = threadVideoTarget(show,id);
  if (!show || show.chat || !assignment) throw videoError('chat_video_other_chat');
  return {show,assignment};
}

async function currentTarget(where:VideoDestination): Promise<VideoTarget | undefined> {
  return 'streamId' in where ? directTarget(where.streamId)
    : {kind:'thread',id:where.threadId,assignment:(await freshThread(where.threadId)).assignment};
}

/** Reading a missing capability never prevents an ordinary image selection. */
export async function videoOffer(where:VideoDestination): Promise<VideoOffer | undefined> {
  const session = stream.operatorVideoSession?.();
  if (!session) return;
  const target = await currentTarget(where);
  if (!target) return;
  current(session);
  const limits = await recipientLimits(target);
  current(session);
  guardTarget(target);
  if (limits.receiver_ready === true && limits.upload === true && typeof limits.max_bytes === 'number' && Number.isSafeInteger(limits.max_bytes) && limits.max_bytes > 0)
    return {...session,target,maxBytes:limits.max_bytes};
}

function sameRecipient(a:VideoTarget, b:VideoTarget) {
  return a.kind === b.kind && a.id === b.id && (a.kind === 'home'
    || JSON.stringify(a) === JSON.stringify(b));
}
/**
 * A video takes a while: the camera, Photos, the conversion, the library's own export. Typing, another tab and a renewed or
 * lost connection change nothing about whose it is. Only another account or another recipient refuses it. When neither can be
 * told right now the first offer stays: nothing goes out under it, and its row offers Retry.
 */
export async function recordingOffer(offer:VideoOffer, where?:VideoDestination): Promise<VideoOffer | undefined> {
  if (!matchesVideoDestination(offer, where) || outboxStore.scopeHash() !== offer.scope) return;
  const session = stream.operatorVideoSession();
  if (!session) return offer;
  if (session.scope !== offer.scope) return;
  let target: VideoTarget | undefined;
  try { target = await currentTarget(where!); }
  catch (error) { if ((error as {code?:string})?.code === 'chat_video_other_chat') return; }
  if (target && !sameRecipient(target, offer.target)) return;
  const next = target && await videoOffer(where!).catch(() => undefined);
  return next?.scope === offer.scope && sameRecipient(next.target, offer.target) ? next : offer;
}
/** The known words for a video whose account or recipient is another one now. */
export function recordingRefusal(offer:VideoOffer) {
  return outboxStore.scopeHash() === offer.scope ? stream.chatRegistrationError('chat_agent_changed')!
    : 'Account or connection changed. Start recording again.';
}

async function recheck(scopeHash:string, target:VideoTarget, bytes?:number) {
  const session = stream.operatorVideoSession();
  if (!session || session.scope !== scopeHash) throw videoError(stream.voiceTransportSnapshot().authNeeded || session ? denied : disabled);
  guardTarget(target);
  if (target.kind === 'thread' && (await freshThread(target.id)).assignment !== target.assignment)
    throw videoError('thread_revision_conflict');
  current(session);
  const limits = await recipientLimits(target);
  current(session);
  guardTarget(target);
  if (limits.receiver_ready !== true || limits.upload !== true || typeof limits.max_bytes !== 'number') throw videoError(disabled);
  if (!Number.isSafeInteger(limits.max_bytes) || limits.max_bytes <= 0) throw videoError(disabled);
  if (bytes !== undefined) checkVideoSize(bytes,limits.max_bytes);
  return session;
}

type Work = { percent:number; controller:AbortController; sending:boolean };
const active = new Map<string,Work>();
const listeners = new Set<() => void>();
const notify = () => { for (const fn of listeners) fn(); };
export function subscribeVideoWork(listener:()=>void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function videoProgress(id:string) {
  const work = active.get(id);
  return work?.sending ? 'sending' : work?.percent;
}

export async function sendVideo(pick:PickedVideo, caption:string, admitted:()=>void, threadRevision?:string) {
  const {target,scope} = pick.offer;
  const revision = target.kind === 'thread' ? threadRevision : outboxStore.draftRevision(target.id);
  const row = await outboxStore.putVideo(scope,target,pick.file,caption,pick.uri,revision);
  admitted();
  // Only the durable row crosses a network or recipient check.
  await drive(row,pick.offer);
}

export async function cancelVideo(entry:OutboxVideo) {
  const work = active.get(entry.id);
  if (work?.sending || entry.scopeHash !== outboxStore.scopeHash()) return;
  work?.controller.abort();
  await outboxStore.remove(entry.id);
}
export async function retryVideo(entry:OutboxVideo) {
  if (entry.scopeHash !== outboxStore.scopeHash()) return;
  const row = outboxStore.get(entry.id);
  if (row?.kind !== 'video' || row.scopeHash !== entry.scopeHash || active.has(row.id)) return;
  await drive(row);
}

async function append(entry:OutboxVideo, guard:()=>void) {
  const intent = videoThreadIntent(entry);
  const {target} = entry;
  if (!intent || target.kind !== 'thread') throw videoError('attachment_invalid');
  const prior = outboxStore.snapshot().threadIntents.find(e => e.intent.requestId === entry.id);
  if (prior) {
    if (!sameThreadIntent(prior.intent, intent)) throw videoError('thread_revision_conflict');
    // The durable thread intent already owns retry and status lookup.
    return;
  }
  const {show,assignment} = await freshThread(target.id);
  guard();
  if (target.assignment !== assignment) throw videoError('thread_revision_conflict');
  const {scopeGeneration,socketGeneration} = stream.voiceTransportSnapshot();
  const binding = await stream.createThreadSendBinding(() => ({show,scopeGeneration,socketGeneration}),target.id);
  guard();
  // From durable admission onwards the existing coordinator is the sole owner.
  await binding.coordinator.send(intent,undefined,() => { void outboxStore.remove(entry.id).catch(() => undefined); });
}

async function drive(entry:OutboxVideo, original?:VideoOffer) {
  const {id,scopeHash,target,file} = entry;
  if (active.has(id)) return;
  const work: Work = {controller:new AbortController(),percent:0,sending:false};
  active.set(id,work); notify();
  const owned = () => outboxStore.scopeHash() === scopeHash && outboxStore.get(id)?.kind === 'video';
  const save = async (fields:Partial<Pick<OutboxVideo,'video'|'error'|'dispatched'>>) => {
    if (!owned()) throw videoError(denied);
    return await outboxStore.update(id,e => {
      if (e.kind !== 'video' || e.scopeHash !== scopeHash) throw videoError(denied);
      return {...e,...fields};
    }) as OutboxVideo;
  };
  try {
    if (entry.dispatched && target.kind !== 'thread') {
      const proof = stream.videoEcho(entry) ? 'landed' : await stream.queryVideoReceipt(entry);
      if (!owned() || work.controller.signal.aborted) return;
      if (proof === 'landed' || stream.videoEcho(entry)) {
        await outboxStore.remove(id);
        return;
      }
      if (proof !== 'retry') throw videoError('video_unconfirmed');
    }
    if (original) current(original);
    const session = await recheck(scopeHash,target,file.bytes);
    if (original) current(original);
    const guard = () => {
      if (work.controller.signal.aborted || !owned()) throw videoError('cancelled');
      current(session);
      guardTarget(target);
    };
    guard();
    if (!entry.video) {
      const uri = outboxStore.videoPath(entry);
      const video = await uploadVideo(file,{
        signal:work.controller.signal,guard,
        rpc:async (verb,fields) => { current(session); return stream.videoRpc(verb,fields); },
        read:(offset,length) => readPieceBase64(uri,offset,length),
        progress:percent => { work.percent=percent; notify(); },
      });
      guard();
      entry = await save({video,error:undefined});
    }
    guard();
    await recheck(scopeHash,target,file.bytes);
    guard();
    work.sending = true; notify();
    entry = await save({dispatched:true,error:undefined});
    guard();
    if (target.kind === 'thread') await append(entry,guard);
    else await stream.sendPreparedVideo(entry);
    if (owned()) await outboxStore.remove(id);
  } catch (error) {
    if (!work.controller.signal.aborted && outboxStore.scopeHash() !== scopeHash) {
      await outboxStore.failVideoIdentity(scopeHash,id);
    } else if (owned() && !work.controller.signal.aborted) {
      const code = (error as {code?:string})?.code;
      const identityLost = stream.voiceTransportSnapshot().authNeeded || stream.operatorVideoSession()?.scope !== scopeHash && !!stream.operatorVideoSession();
      await save({error:identityLost ? denied : code || (entry.dispatched ? 'video_unconfirmed' : 'video_interrupted')});
    }
  } finally { active.delete(id); notify(); }
}
