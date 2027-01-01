import { uuid } from 'expo-modules-core';
import { isPentacleAssistantCompositeSession, threadVideoTarget } from 'pentacle-chat-core';
import { videoComposer, videoDraftKey, videoPair } from './threadSendProtocol';
import { readPieceBase64 } from './documentSend';
import { takeSendTurn } from './sendOrder';
import { outboxStore, type OutboxEntry, type OutboxVideo } from './outboxStore';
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
const sameTarget = (a:VideoTarget, b:VideoTarget) => a.kind === 'thread' && b.kind === 'thread'
  ? a.id === b.id && a.assignment === b.assignment : same(a,b);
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
 * was made for. No answer, or one that names nobody, proves nothing. `pin` is the thread's assignment now.
 */
async function aim(target:VideoTarget): Promise<{now?:VideoTarget; changed:boolean; pin?:string}> {
  const id = threadOf(target);
  if (!id || target.kind === 'home') return {now:target,changed:false};
  const show = await readShow(id);
  if (!show) return {changed:false};
  const now = threadTarget(id,show), lead = named(show.chat) ?? named(show.lead), pin = threadVideoTarget(show,id);
  const stays = !!now && sameTarget(now,target);
  if (!lead && !stays) return {changed:false,pin};
  const noted = target.kind === 'agent' ? {stream_id:target.id,generation:target.generation} : target.lead;
  return {now,changed:!!lead && !(noted ? same(lead,noted) : stays),pin};
}
async function arrival(entry:OutboxVideo) {
  if (entry.target.kind === 'thread') return stream.queryThreadVideo(entry);
  if (stream.videoEcho(entry)) return 'landed' as const;
  const receipt = await stream.queryVideoReceipt(entry);
  return stream.videoEcho(entry) ? 'landed' as const : receipt;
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

type Work = { percent:number; controller:AbortController; written?:boolean };
const active = new Map<string,Work>();
const listeners = new Set<() => void>();
const notify = () => { for (const fn of listeners) fn(); };
export function subscribeVideoWork(listener:()=>void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** `sending` once it may have left the phone. Until then Cancel stops it. */
export function videoProgress(id:string) {
  const work = active.get(id);
  return work?.written ? 'sending' : work?.percent;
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
  if (entry.scopeHash !== outboxStore.scopeHash()) return;
  work?.controller.abort();
  // What may have left the phone cannot be called back. If it did not arrive, its worker deletes the row.
  if (work?.written) return;
  await outboxStore.remove(entry.id);
}
export async function retryVideo(entry:OutboxVideo) {
  if (entry.scopeHash !== outboxStore.scopeHash()) return;
  const row = outboxStore.get(entry.id);
  if (row?.kind !== 'video' || row.scopeHash !== entry.scopeHash || active.has(row.id)) return;
  await drive(row, entry.error === CHANGED && row.error === CHANGED);
}

/**
 * One record from Send until the video has arrived or is deleted. Its recipient and its request change together in one
 * write, and only once the earlier request provably did not and cannot arrive.
 */
async function drive(entry:OutboxVideo, seen = false) {
  const {id,scopeHash,file} = entry;
  let {target} = entry;
  if (active.has(id)) return;
  const work: Work = {controller:new AbortController(),percent:0};
  active.set(id,work); notify();
  // A late answer to an earlier attempt finds another request here and changes nothing.
  const mine = (e?:OutboxEntry) => e?.kind === 'video' && e.scopeHash === scopeHash && videoPair(e).request === videoPair(entry).request;
  const owned = () => outboxStore.scopeHash() === scopeHash && mine(outboxStore.get(id));
  type Fields = Partial<Pick<OutboxVideo,'target'|'video'|'error'|'attempt'|'dispatched'>>;
  const write = async (fields:Fields, allowed = () => true) => {
    if (!owned()) throw videoError(denied);
    return await outboxStore.update(id,e => {
      if (!mine(e)) throw videoError(denied);
      // A tap on Cancel counts from that moment, before its removal reaches the disk.
      if (!allowed()) throw videoError('cancelled');
      return {...e,...fields} as OutboxVideo;
    }) as OutboxVideo;
  };
  const save = (fields:Fields) => write(fields,() => !work.controller.signal.aborted);
  const goesOn = () => { if (!owned() || work.controller.signal.aborted) throw videoError('cancelled'); };
  const settle = (proof:Extract<Awaited<ReturnType<typeof arrival>>,object>) =>
    outboxStore.recordVideoDelivery(target.id,videoPair(entry).request,proof.state,proof.dispatch_id);
  // Whether another recipient may get it: nothing was sent, or what was sent provably did not arrive.
  let free = !entry.attempt?.state;
  try {
    if (entry.attempt?.state) {
      const {state} = entry.attempt, {now,changed,pin} = await aim(target), stays = !!now && sameTarget(now,target);
      // Only an assignment or a run that cannot come back makes the following "not there" a proof. A refusal needs none.
      const over = !stays && state !== 'refused' && (target.kind === 'thread' ? !!pin && pin !== target.assignment
        : target.kind === 'agent' && await stream.agentRunOver(target.id,target.generation));
      const proof = await arrival(entry);
      goesOn();
      if (typeof proof === 'object') { await settle(proof); return; }
      if (proof === 'landed') { await outboxStore.remove(id,mine); return; }
      free = state === 'refused' || state === 'sent' && proof === 'not_landed' || over && proof === 'absent';
      if (proof === 'unknown' || !stays && !free) throw videoError('video_unconfirmed');
      if (!stays) {
        // The row says so first. Only a tap on Retry under those words sends to the agent there now, as with texts.
        if (changed && (!seen || !now)) throw videoError(CHANGED);
        if (!now) throw videoError('chat_agent_unknown');
        entry = await save({target:now,attempt:{request:'send-video-'+uuid.v4()},video:undefined,dispatched:undefined,error:undefined});
        target = now;
      }
    } else if (stream.operatorVideoSession()?.scope === scopeHash) {
      const {now,changed} = await aim(target);
      goesOn();
      if (changed && (!seen || !now)) throw videoError(CHANGED);
      if (!now) throw videoError('chat_agent_unknown');
      if (!sameTarget(now,target)) {
        entry = await save({target:now,error:undefined});
        target = now;
      }
    }
    const session = await recheck(scopeHash,target,file.bytes);
    const guard = () => {
      goesOn();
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
    // A thread takes its messages in the order of the taps.
    const turn = target.kind === 'thread' ? takeSendTurn(`thread:${scopeHash}:${target.id}`) : undefined;
    try {
      if (turn?.before) { await turn.before; guard(); }
      const {attempt,dispatched} = entry, {request} = videoPair(entry), first = !attempt?.state;
      entry = await save({dispatched:true,error:undefined,attempt:{request,state:first ? 'sent' : 'resent'}});
      const socket = {guard, written:() => { work.written = true; free = false; notify(); turn?.over(); }};
      try {
        if (target.kind === 'thread') await settle(await stream.sendThreadVideo(entry,socket));
        else {
          await stream.sendPreparedVideo(entry,socket);
          await outboxStore.remove(id,mine);
        }
      } catch (error) {
        // Nothing was written, so this claim never was.
        if (!work.written) entry = await write({attempt,dispatched});
        else if (first && (error as {definitive?:boolean})?.definitive) {
          entry = await save({attempt:{request,state:'refused'}});
          free = true;
        }
        throw error;
      }
    } finally { turn?.over(); }
  } catch (error) {
    let code = (error as {code?:string})?.code;
    const aborted = work.controller.signal.aborted;
    if (!aborted && outboxStore.scopeHash() !== scopeHash) await outboxStore.failVideoIdentity(scopeHash,id);
    else if (aborted) { if (owned()) await outboxStore.remove(id,mine); }
    else if (owned()) {
      if (code === 'thread_chat_stale' || code && pinned.includes(code) && (await aim(target)).changed) code = CHANGED;
      // Under those words a tap sends. Without the proof it could not.
      if (code === CHANGED && !free) code = 'video_unconfirmed';
      const identityLost = stream.voiceTransportSnapshot().authNeeded || stream.operatorVideoSession()?.scope !== scopeHash && !!stream.operatorVideoSession();
      await save({error:identityLost ? denied : code || (entry.attempt?.state ? 'video_unconfirmed' : 'video_interrupted')});
    }
  } finally { active.delete(id); notify(); }
}
