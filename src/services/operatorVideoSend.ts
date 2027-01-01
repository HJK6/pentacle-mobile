import { uuid } from 'expo-modules-core';
import { isPentacleAssistantCompositeSession, threadVideoTarget } from 'pentacle-chat-core';
import { sameThreadIntent, videoDraftKey, videoThreadIntent } from './threadSendProtocol';
import { readPieceBase64 } from './documentSend';
import { outboxStore, type OutboxVideo } from './outboxStore';
import { checkVideoSize, uploadVideo, videoError, type PickedVideo, type VideoOffer, type VideoTarget } from './operatorVideoUpload';
import { decodeThreadShow, threadShowRequest, type ThreadLead } from './threadLedger';
import { isPentacleSessionSendEligible } from './sessionInputReadiness';
import * as stream from './pentacleStream';

/** `thread` names the thread whose own chat the agent has. */
export type VideoDestination = {streamId:string; thread?:string} | {threadId:string};
const denied = 'operator_video_sender_unverified';
const disabled = 'operator_videos_disabled';

const sessionOf = (id:string) => stream.getPentacleStreamState().sessions.find(s => s.stream_id === id);
function directTarget(id:string, thread?:string): VideoTarget | undefined {
  const session = sessionOf(id);
  return isPentacleSessionSendEligible(session) && session?.online !== false ? identity(id,thread) : undefined;
}
/** Who it is, also while it is offline or still starting. */
function identity(id:string, thread?:string): VideoTarget | undefined {
  const session = sessionOf(id);
  if (!session) return;
  if (isPentacleAssistantCompositeSession(session)) return thread ? undefined : {kind:'home',id,
    threadHome:session.capabilities?.thread_home_v2 === true,protectedHome:session.capabilities?.protected_home_v1 === true};
  if (session.host && session.session_name && session.session_generation)
    return {kind:'agent',id,host:session.host,session:session.session_name,generation:session.session_generation,...(thread && {thread})};
}
type Session = NonNullable<ReturnType<typeof stream.operatorVideoSession>>;
function current(offer: Session) {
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

/** The offer as it holds in this composer. An agent's own chat can have become the chat of its thread meanwhile. */
export function offerFor(offer:VideoOffer, where:VideoDestination): VideoOffer | undefined {
  const {target} = offer;
  if ('threadId' in where) return target.kind === 'thread' && where.threadId === target.id ? offer : undefined;
  if (target.kind === 'thread' || where.streamId !== target.id) return;
  if (target.kind === 'home') return where.thread ? undefined : offer;
  return target.thread === where.thread ? offer : target.thread ? undefined : {...offer,target:{...target,thread:where.thread}};
}
/** The waiting videos of a thread are the same in both of its composers. */
export function waitsIn({target}:OutboxVideo, where:VideoDestination) {
  const thread = 'threadId' in where ? where.threadId : where.thread;
  return !!thread && (target.kind === 'thread' ? target.id === thread : target.kind === 'agent' && target.thread === thread)
    || 'streamId' in where && target.kind !== 'thread' && target.id === where.streamId;
}

async function recipientLimits(target:VideoTarget) {
  const {kind,id} = target;
  const recipient = target.kind === 'agent' ? {kind,id,generation:target.generation}
    : target.kind === 'thread' ? {kind,id,assignment:target.assignment} : {kind,id};
  return stream.videoRpc('limits',{recipient});
}

async function freshThread(id:string) {
  const show = decodeThreadShow(await stream.readThreadLedger(threadShowRequest(id),'thread-'+uuid.v4()),id);
  const assignment = threadVideoTarget(show,id);
  if (!show || show.chat || !assignment) throw videoError('chat_video_other_chat');
  return {show,assignment};
}

/** Reading a missing capability never prevents an ordinary image selection. */
export async function videoOffer(where:VideoDestination): Promise<VideoOffer | undefined> {
  const session = stream.operatorVideoSession?.();
  if (!session) return;
  const target: VideoTarget | undefined = 'streamId' in where ? directTarget(where.streamId,where.thread)
    : {kind:'thread',id:where.threadId,assignment:(await freshThread(where.threadId)).assignment};
  if (!target) return;
  current(session);
  const limits = await recipientLimits(target);
  current(session);
  guardTarget(target);
  if (limits.receiver_ready === true && limits.upload === true && typeof limits.max_bytes === 'number' && Number.isSafeInteger(limits.max_bytes) && limits.max_bytes > 0)
    return {scope:session.scope,target,maxBytes:limits.max_bytes};
}

const readShow = (id:string) => stream.readThreadLedger(threadShowRequest(id),'thread-'+uuid.v4())
  .then(answer => decodeThreadShow(answer,id)).catch(() => null);
/** Whether another recipient has provably taken the place of this one. No answer, or one that names nobody, proves nothing. */
async function replaced(target:VideoTarget) {
  if (target.kind === 'home') return false;
  if (target.kind === 'agent') {
    const now = identity(target.id,target.thread);
    if (now && JSON.stringify(now) !== JSON.stringify(target)) return true;
    const show = target.thread ? await readShow(target.thread) : null, lead = (show?.chat ?? show?.lead) as Partial<ThreadLead> | null | undefined;
    return !!lead?.stream_id && !!lead.generation && (lead.stream_id !== target.id || lead.generation !== target.generation);
  }
  const show = await readShow(target.id);
  const assignment = show && threadVideoTarget(show,target.id);
  return !!show?.chat || !!assignment && assignment !== target.assignment;
}
/**
 * A video takes a while: the camera, Photos, the conversion, the library's own export. It belongs to the account and the
 * recipient it was made for, whatever the connection does. This asks once, and sending checks everything again.
 */
export async function recordingOffer(offer:VideoOffer): Promise<VideoOffer | undefined> {
  return outboxStore.scopeHash() !== offer.scope || await replaced(offer.target) || outboxStore.scopeHash() !== offer.scope
    ? undefined : offer;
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
  if (target.kind === 'agent' && target.thread)
    await stream.verifyChatRegistration({threadId:target.thread,streamId:target.id,generation:target.generation});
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
  const revision = target.kind === 'thread' ? threadRevision : outboxStore.draftRevision(videoDraftKey(target));
  const row = await outboxStore.putVideo(scope,target,pick.file,caption,pick.uri,revision);
  admitted();
  // Only the durable row crosses a network or recipient check.
  await drive(row);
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

async function drive(entry:OutboxVideo) {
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
    const session = await recheck(scopeHash,target,file.bytes);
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
