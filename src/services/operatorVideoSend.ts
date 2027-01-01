import { uuid } from 'expo-modules-core';
import { isPentacleAssistantCompositeSession, threadVideoTarget } from 'pentacle-chat-core';
import { sameThreadIntent, videoComposer, videoDraftKey, videoThreadIntent } from './threadSendProtocol';
import { readPieceBase64 } from './documentSend';
import { outboxStore, type OutboxVideo } from './outboxStore';
import { checkVideoSize, uploadVideo, videoError, type PickedVideo, type VideoDestination, type VideoOffer, type VideoTarget } from './operatorVideoUpload';
import { decodeThreadShow, threadShowRequest, type ThreadShow } from './threadLedger';
import { isPentacleSessionSendEligible } from './sessionInputReadiness';
import * as stream from './pentacleStream';

export type { VideoDestination };
const CHANGED = 'chat_agent_changed';
// Another agent, generation or assignment can stand behind each of these.
const pinned = ['stale_session_generation','thread_revision_conflict','chat_video_other_chat'];
const denied = 'operator_video_sender_unverified';
const disabled = 'operator_videos_disabled';

const same = (a:unknown, b:unknown) => JSON.stringify(a) === JSON.stringify(b);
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

const threadOf = (target:VideoTarget) => target.kind === 'thread' ? target.id : target.kind === 'agent' ? target.thread : undefined;
/** A video goes with its draft. In a thread's composer it belongs to that thread from then on. */
function inComposer(target:VideoTarget, where:VideoDestination): VideoTarget | undefined {
  const thread = 'threadId' in where ? where.threadId : where.thread;
  if (thread && target.kind === 'agent' && !target.thread) return {...target,thread};
  return threadOf(target) === thread && (thread || 'streamId' in where && where.streamId === target.id) ? target : undefined;
}
/** A waiting video is listed in its own chat or thread, in both composers of a thread, and nowhere else. */
export function waitsIn({target}:OutboxVideo, where:VideoDestination) {
  const thread = threadOf(target);
  return 'threadId' in where ? thread === where.threadId : thread === where.thread && (!!thread || target.id === where.streamId);
}

async function recipientLimits(target:VideoTarget) {
  const {kind,id} = target;
  const recipient = target.kind === 'agent' ? {kind,id,generation:target.generation}
    : target.kind === 'thread' ? {kind,id,assignment:target.assignment} : {kind,id};
  return stream.videoRpc('limits',{recipient});
}

type Lead = NonNullable<Extract<VideoTarget,{kind:'thread'}>['lead']>;
function named(value:unknown): Lead | undefined {
  const {stream_id,generation} = (value ?? {}) as Partial<Lead>;
  return stream_id && generation ? {stream_id,generation} : undefined;
}
const readShow = (id:string) => stream.readThreadLedger(threadShowRequest(id),'thread-'+uuid.v4())
  .then(answer => decodeThreadShow(answer,id)).catch(() => null);
/** Where a thread takes a video now: the chat of its agent, or the thread itself. */
function threadTarget(id:string, show:ThreadShow): VideoTarget | undefined {
  const chat = named(show.chat), lead = named(show.lead);
  if (chat) {
    const target = directTarget(chat.stream_id,id);
    return target?.kind === 'agent' && target.generation === chat.generation ? target : undefined;
  }
  const assignment = threadVideoTarget(show,id);
  return show.chat || !assignment ? undefined : {kind:'thread',id,assignment,...(lead && {lead})};
}
async function freshThread(id:string) {
  const show = await readShow(id), target = show && threadTarget(id,show);
  if (!show || target?.kind !== 'thread') throw videoError('chat_video_other_chat');
  return {show,target};
}

/** Reading a missing capability never prevents an ordinary image selection. */
export async function videoOffer(where:VideoDestination): Promise<VideoOffer | undefined> {
  const session = stream.operatorVideoSession?.();
  if (!session) return;
  const target: VideoTarget | undefined = 'streamId' in where ? directTarget(where.streamId,where.thread)
    : (await freshThread(where.threadId)).target;
  if (!target) return;
  current(session);
  const limits = await recipientLimits(target);
  current(session);
  guardTarget(target);
  if (limits.receiver_ready === true && limits.upload === true && typeof limits.max_bytes === 'number' && Number.isSafeInteger(limits.max_bytes) && limits.max_bytes > 0)
    return {scope:session.scope,target,maxBytes:limits.max_bytes};
}

/**
 * Whether a video that took its time still fits the chat it was made for. The camera, Photos, the conversion or the
 * library's own export can take minutes. A thread is asked when the video is sent. An agent's direct chat is that one
 * agent's, and being ready or not says nothing about who it is.
 */
export function recordingStays({scope,target}:VideoOffer) {
  const who = target.kind === 'agent' && !target.thread ? identity(target.id) : undefined;
  return outboxStore.scopeHash() === scope && (!who || same(who,target));
}
/** The known words for a video whose account or agent is another one now. */
export function recordingRefusal(offer:VideoOffer) {
  return outboxStore.scopeHash() === offer.scope ? stream.chatRegistrationError(CHANGED)!
    : 'Account or connection changed. Start recording again.';
}
/**
 * Where the thread of a waiting video takes it now, and whether another agent has provably taken the place of the one it
 * was made for. No answer, or one that names nobody, proves nothing.
 */
async function aim(target:VideoTarget): Promise<{now?:VideoTarget; changed:boolean}> {
  const id = threadOf(target);
  if (!id || target.kind === 'home') return {now:target,changed:false};
  const show = await readShow(id);
  if (!show) return {changed:false};
  const now = threadTarget(id,show), lead = named(show.chat) ?? named(show.lead);
  const noted = target.kind === 'agent' ? {stream_id:target.id,generation:target.generation} : target.lead;
  return {now, changed:noted ? !!lead && !same(lead,noted) : !!now && !(now.kind === 'thread' && target.kind === 'thread' && now.assignment === target.assignment)};
}

async function recheck(scopeHash:string, target:VideoTarget, bytes?:number) {
  const session = stream.operatorVideoSession();
  if (!session || session.scope !== scopeHash) throw videoError(stream.voiceTransportSnapshot().authNeeded || session ? denied : disabled);
  guardTarget(target);
  if (target.kind === 'thread' && (await freshThread(target.id)).target.assignment !== target.assignment)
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

/** Saves the video with its words in one waiting message. Only that crosses a network or looks for the recipient. */
export async function sendVideo(pick:PickedVideo, caption:string, admitted:()=>void, threadRevision?:string,
  where:VideoDestination = videoComposer(pick.offer)) {
  const target = inComposer(pick.offer.target,where);
  if (!target) return;
  const revision = 'threadId' in where ? threadRevision : outboxStore.draftRevision(videoDraftKey(where));
  const row = await outboxStore.putVideo(pick.offer.scope,target,pick.file,caption,pick.uri,revision,where);
  admitted();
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
  await drive(row, entry.error === CHANGED && row.error === CHANGED);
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
  const {show,target:now} = await freshThread(target.id);
  guard();
  if (target.assignment !== now.assignment) throw videoError('thread_revision_conflict');
  const {scopeGeneration,socketGeneration} = stream.voiceTransportSnapshot();
  const binding = await stream.createThreadSendBinding(() => ({show,scopeGeneration,socketGeneration}),target.id);
  guard();
  // From durable admission onwards the existing coordinator is the sole owner.
  await binding.coordinator.send(intent,undefined,() => { void outboxStore.remove(entry.id).catch(() => undefined); });
}

async function drive(entry:OutboxVideo, seen = false) {
  const {id,scopeHash,file} = entry;
  let {target} = entry;
  if (active.has(id)) return;
  const work: Work = {controller:new AbortController(),percent:0,sending:false};
  active.set(id,work); notify();
  const owned = () => outboxStore.scopeHash() === scopeHash && outboxStore.get(id)?.kind === 'video';
  const save = async (fields:Partial<Pick<OutboxVideo,'target'|'video'|'error'|'dispatched'>>) => {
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
    if (stream.operatorVideoSession()?.scope === scopeHash) {
      const {now,changed} = await aim(target);
      if (!owned() || work.controller.signal.aborted) return;
      // The row says so first. Only a tap on Retry under those words sends to the agent there now, as with texts.
      if (changed && (!seen || !now)) throw videoError(CHANGED);
      if (!now && threadOf(target)) throw videoError('chat_agent_unknown');
      if (now && !same(now,target)) {
        if (entry.dispatched) {
          // Its name was given to the earlier recipient, and nothing landed there.
          const row = await outboxStore.putVideo(scopeHash,now,file,entry.caption,outboxStore.videoPath(entry),undefined,videoComposer(entry));
          await outboxStore.remove(id);
          return await drive(row);
        }
        entry = await save({target:now,error:undefined});
        target = now;
      }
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
    let code = (error as {code?:string})?.code;
    if (code && pinned.includes(code) && (await aim(target)).changed) code = CHANGED;
    if (!work.controller.signal.aborted && outboxStore.scopeHash() !== scopeHash) {
      await outboxStore.failVideoIdentity(scopeHash,id);
    } else if (owned() && !work.controller.signal.aborted) {
      const identityLost = stream.voiceTransportSnapshot().authNeeded || stream.operatorVideoSession()?.scope !== scopeHash && !!stream.operatorVideoSession();
      await save({error:identityLost ? denied : code || (entry.dispatched ? 'video_unconfirmed' : 'video_interrupted')});
    }
  } finally { active.delete(id); notify(); }
}
