import { orderedDestination } from '../../services/sendOrder';
import React, { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Fonts } from '../../../constants/Colors';
import Bevel from '../Bevel';
import { uuid } from 'expo-modules-core';
import { canWriteThreadRecord, type ThreadMedia } from 'pentacle-chat-core';
import { useActiveTheme } from '../../../constants/themes';
import { ThreadMark } from '../threads/ThreadMark';
import * as stream from '../../services/pentacleStream';
import { ASSISTANT_STREAM_ID } from '../../services/assistantIdentity';
import { hasStagedAttachments } from '../../services/composerAttachments';
import { draftText, holdDraft } from '../../services/composerDrafts';
import { outboxStore } from '../../services/outboxStore';
import { registeredDraftKey, supportsThreadMedia, threadPhotoInput, type RecordSend } from '../../services/threadSendProtocol';
import { useVoiceDelivery, voiceDelivery } from '../../services/voiceDelivery';
import { holdReplyLine, voiceTakeStore } from '../../services/voiceTakeStore';
import { voiceRecorder } from '../../services/voiceRecordingEngine';
import { useVoiceSendTime, voiceSendNeedsAttention } from '../../services/voiceSendStatus';
import { destinationKey, noteThreadRecord, readDestination, tapScope, writable, type Destination } from './useThreadLabels';

type Binding = Awaited<ReturnType<typeof stream.createThreadSendBinding>>;
type Address = {
  /** The tap on Reply that opened this label. Edits keep it. */
  tap: number; committed?: boolean; locked?: boolean; target: Destination; access: ReturnType<typeof stream.threadAccess>; account: number;
  /** The tapped line. The reply is then an ordinary assistant message, written in the assistant's own box. */
  home?: string;
  binding?: Binding; draftKey: string; revision: string; text: string; media?: ThreadMedia;
};
const newId = () => 'thread-' + uuid.v4();
const stale = 'Thread changed. Choose the thread again.';
const notSent = 'Message was not sent. Try again.';
const checkDelivery = 'Check delivery in the thread.';
// The label can close between the two halves of a double tap. The second half
// belongs to the reply, not to the composer that is now under the finger.
const SECOND_TAP_MS = 500;

// Only an unprotected assistant without the offer can open a thread composer.
function replyDestination() {
  const offered = stream.homeReplyOffered();
  if (offered === undefined) return undefined;
  if (offered) return 'home';
  const home = stream.getPentacleStreamState().sessions.find(session => session.stream_id === ASSISTANT_STREAM_ID);
  return home?.capabilities?.protected_home_v1 === true ? 'refused' : 'thread';
}

/** A reply that was taken over. Its own record says whether it got through. */
type Sent = {kind: 'row' | 'record' | 'voice'; id: string; account: number; unclear?: boolean; dismissed?: boolean;
  target?: Destination; retry?: () => Promise<unknown>};
/** The request of a reply, or the newest one that the thread sent again for it. */
function lastRequest(id: string) {
  const intents = outboxStore.snapshot().threadIntents;
  let entry = intents.find(e => e.intent.requestId === id);
  for (let next = entry; next; next = intents.find(e => e.intent.threadId === entry!.intent.threadId && e.intent.retryOf === entry!.intent.requestId)) entry = next;
  return entry;
}
function needsCheck({kind, id, account, unclear, dismissed}: Sent) {
  if (dismissed || account !== stream.voiceTransportSnapshot().scopeGeneration) return false;
  if (kind === 'voice') {
    const take = voiceDelivery.snapshot().takes.find(t => t.recordingId === id);
    return !!take && voiceSendNeedsAttention(take, Date.now());
  }
  if (kind === 'row') {
    const status = stream.getPentacleStreamState().optimisticSends?.[id]?.status;
    return status === 'failed' || status === 'indeterminate' || !!unclear && (status === 'queued' || status === 'dispatched');
  }
  const entry = lastRequest(id);
  return !!unclear && !!entry && (!entry.state || ['not_delivered', 'failed_after_delivery'].includes(entry.state));
}
function waitingReply(row?: {status: string}) {
  return !!row && ['queued', 'dispatched', 'failed', 'indeterminate'].includes(row.status);
}
// An addressed reply belongs to its thread. Until the thread takes it, show its row
// alongside the reply label without adding a second outgoing message to Home.
function ReplyRow({reply}: {reply: Sent}) {
  const {palette} = useActiveTheme();
  const row = stream.usePentacleStreamSelectorWhen(reply.kind === 'row', state => state.optimisticSends?.[reply.id]);
  const entry = useSyncExternalStore(reply.kind === 'record' ? outboxStore.subscribe : idle,
    () => outboxStore.snapshot().threadIntents.find(e => e.intent.requestId === reply.id));
  const [busy, setBusy] = useState(false);
  const trying = useRef(false);
  if (!reply.retry || reply.account !== stream.voiceTransportSnapshot().scopeGeneration) return null;
  if (reply.kind === 'row' ? !waitingReply(row)
      : !entry || !!entry.state) return null;
  const retry = row ? row.status === 'failed' : !!reply.unclear && (!entry?.transportStarted || !!entry.refusalCode);
  const words = row?.text ?? entry?.intent.input;
  const send = async () => {
    if (trying.current) return;
    trying.current = true; setBusy(true);
    try { await reply.retry?.(); } catch { /* The row keeps the failure. */ }
    finally { trying.current = false; setBusy(false); }
  };
  return <View style={{alignItems:'flex-end', gap:3}}>
    <Bevel cut={10} fill={`${palette.green}16`} stroke={retry ? palette.amber : `${palette.green}55`}
      style={{maxWidth:'84%'}} contentStyle={{paddingHorizontal:14, paddingVertical:11}}>
      <ScrollView style={{maxHeight:120}} keyboardShouldPersistTaps="handled">
        <Text selectable style={{fontFamily:Fonts.jetBrainsMono.regular, fontSize:13, lineHeight:20, color:palette.text}}>{words}</Text>
      </ScrollView>
    </Bevel>
    {retry && !busy ? <Pressable accessibilityRole="button" accessibilityLabel="Retry sending" onPress={send}
      style={{minHeight:44, justifyContent:'center'}}><Text style={{color:palette.amber}}>Retry</Text></Pressable>
      : <Text style={{color:palette.dim}}>Sending</Text>}
  </View>;
}
const idle = () => () => {};
type Labels = ReadonlyMap<string, Destination>;
/** Whether the reply has its row here. One that went to an earlier agent, or that its record settled, has none. */
function rowDrawn(reply: Sent, labels: Labels) {
  return !!reply.retry && !!reply.target && labels.get(reply.target.id)?.key === reply.target.key &&
    (reply.kind !== 'record' || !outboxStore.snapshot().threadIntents.find(e => e.intent.requestId === reply.id)?.state);
}
function useSentReplies(labels: Labels) {
  const [sent, setSent] = useState<Sent[]>([]);
  const follow = useCallback((reply: Sent) => setSent(list => [...list.filter(({id}) => id !== reply.id),
    {...list.find(old => old.id === reply.id), ...reply}]), []);
  // A later Send can dismiss a notice, never an earlier message that still needs Retry.
  const dismiss = useCallback(() => setSent(list => list.filter(reply => {
    if (!reply.retry) return !needsCheck(reply);
    if (reply.account !== stream.voiceTransportSnapshot().scopeGeneration) return false;
    if (reply.kind === 'record') {
      const entry = lastRequest(reply.id);
      // Taken over is not the end: an earlier service can still report a failure.
      return !!entry && (!entry.state || entry.state === 'admitted' || entry.state === 'delivered');
    }
    const row = stream.getPentacleStreamState().optimisticSends?.[reply.id];
    return waitingReply(row);
  }).map(reply => !reply.retry && needsCheck(reply) ? {...reply, dismissed:true} : reply)), []);
  // A row with Retry says enough. The line is for a reply without one, such as a photo or a recording.
  const check = () => sent.some(reply => !rowDrawn(reply, labels) && needsCheck(reply));
  const has = (kind: Sent['kind']) => sent.some(reply => reply.kind === kind);
  useVoiceSendTime(useVoiceDelivery().takes.filter(take => sent.some(({id}) => id === take.recordingId)));
  stream.usePentacleStreamSelectorWhen(has('row'), check);
  useSyncExternalStore(has('record') ? outboxStore.subscribe : idle, check, check);
  return {sent, follow, dismiss, unclear: check()};
}
/** Words or photos in the reply box that no message has taken. */
function hasDraft({target, home, binding, draftKey, text, media}: Address) {
  const key = home ? ASSISTANT_STREAM_ID : target.registration ? registeredDraftKey(target.registration) : draftKey;
  return !!(binding ? text : draftText(key)).trim() || !!media?.attachments?.length || hasStagedAttachments(key);
}

export function useThreadReply(labels: Labels, composer: string) {
  const {palette} = useActiveTheme();
  const live = useRef(labels);
  live.current = labels;
  const generation = useRef(0);
  const [address, setAddress] = useState<Address>();
  const selected = useRef(address);
  selected.current = address;
  const [notice, setNotice] = useState('');
  const clearExpired = useCallback(() => setNotice(previous => previous === notSent ? '' : previous), []);
  useLayoutEffect(() => {
    clearExpired();
    return () => { generation.current++; };
  }, [composer, clearExpired]);
  // A new tap clears the timeout. A cancelled reply cannot notify Home.
  const checkDestination = async <T,>(key: string, read: () => Promise<T>) => {
    const tap = generation.current, account = stream.voiceTransportSnapshot().scopeGeneration;
    clearExpired();
    const checked = await orderedDestination(key, read);
    if (!checked && tap === generation.current && account === stream.voiceTransportSnapshot().scopeGeneration)
      setNotice(notSent);
    return checked;
  };
  // Send was tapped without a connection. The line lasts until the connection is back.
  const [offline, setOffline] = useState(false);
  const {sent: replies, follow, dismiss, unclear} = useSentReplies(labels);
  const closedAt = useRef(-Infinity);
  // Only the label that sent closes, and only when nothing newer is in its box.
  const close = useCallback((tap: number) => {
    const current = selected.current;
    if (current?.tap !== tap || hasDraft(current)) return;
    selected.current = undefined;
    closedAt.current = Date.now();
    setAddress(undefined);
    setNotice('');
    setOffline(false);
  }, []);
  const cancel = useCallback(() => {
    generation.current++;
    selected.current = undefined;
    setAddress(undefined);
    setNotice('');
    setOffline(false);
  }, []);
  const recordings = useRef(new Map<string, () => void>());
  // The label that was open at the tap on Send. Only this one closes with the recording.
  const taps = useRef(new Map<string, number>());
  // Reply and Cancel decide for a recording that waits for its Send. Leaving the chat decides nothing.
  const choice = useRef<{line?: string} | undefined>(undefined);
  const choose = useCallback((line?: string) => {
    const last = selected.current?.home, live = voiceRecorder.snapshot()?.recordingId;
    choice.current = {line};
    for (const {recordingId, replyToMessageId, sendRequestedAt} of voiceTakeStore.snapshot().takes)
      if (sendRequestedAt === null && (recordingId === live || last && replyToMessageId === last)) voiceTakeStore.chooseReplyLine(recordingId, line);
  }, []);
  useLayoutEffect(() => () => {
    selected.current = undefined;
    for (const stop of recordings.current.values()) stop();
    taps.current.clear();
  }, []);
  const bind = useCallback((target: Destination, draftKey: string) => {
    const scope = stream.voiceTransportSnapshot();
    const access = stream.threadAccess(target.id);
    return stream.createThreadSendBinding(() => {
      const current = live.current.get(target.id);
      return current?.key === target.key && current.writable && access.current()
        ? {show:current.show, socketGeneration:scope.socketGeneration, scopeGeneration:scope.scopeGeneration} : null;
    }, target.id, draftKey);
  }, []);
  const select = useCallback(async (id: string, messageId?: string) => {
    const target = live.current.get(id);
    if (!target?.writable) return;
    const attempt = ++generation.current;
    closedAt.current = -Infinity;
    setOffline(false);
    dismiss();
    const access = stream.threadAccess(id);
    const scope = stream.voiceTransportSnapshot();
    const destination = replyDestination();
    if (messageId && destination !== 'thread') {
      const next = {tap:attempt, target, access, account:scope.scopeGeneration, home:messageId, locked:destination !== 'home', draftKey:'', revision:'', text:''};
      choose(messageId);
      selected.current = next;
      setAddress(next);
      setNotice('');
      return;
    }
    const from = tapScope();
    try {
      if (destination !== 'thread') throw new Error(stale);
      // The record this tap reads replaces the held label, so a refusal leaves the arrow right for the next tap.
      // Only the latest tap's record does: an earlier tap answering after it places nothing.
      const latest = () => attempt === generation.current;
      if (target.registration) await stream.verifyChatRegistration(target.registration, access,
        show => { if (latest()) noteThreadRecord(id, show, from); });
      else {
        const fresh = await readDestination(id);
        if (fresh && access.current() && latest()) noteThreadRecord(id, fresh, from);
        if (!fresh || !writable(fresh, ASSISTANT_STREAM_ID) || destinationKey(fresh) !== target.key) throw new Error(stale);
      }
      const draftKey = JSON.stringify(['thread-reply',target.key]);
      const binding = target.registration ? undefined : await bind(target, draftKey);
      // A persisted intent owns its exact revision, even after an interrupted clear.
      const snapshot = binding?.snapshot();
      const revision = snapshot?.threadDraftRevisions[draftKey];
      if (revision && snapshot?.threadIntents.some(({intent}) => intent.threadId === id && intent.draftRevision === revision))
        await binding?.clearDraftIfRevision(revision);
      if (attempt !== generation.current) return;
      // A tap begun for another front desk identity selects nothing.
      if (replyDestination() !== 'thread' || !access.current() || stream.assistantHomeIdentity() !== from.home ||
          live.current.get(id)?.key !== target.key || (binding && !binding.isCurrent())) throw new Error(stale);
      const saved = binding?.snapshot();
      const next = {tap:attempt, target, binding, access, account:scope.scopeGeneration, draftKey,
        revision:saved?.threadDraftRevisions[draftKey] ?? newId(),
        text:saved?.threadDrafts[draftKey] ?? '', media:saved?.threadDraftMedia?.[draftKey]};
      selected.current = next;
      setAddress(next);
      setNotice('');
    } catch {
      if (attempt === generation.current) {
        if (selected.current?.target.id === id) {
          selected.current = {...selected.current, locked:true};
          setAddress(selected.current);
        }
        setNotice(stale);
      }
    }
  }, [dismiss, choose, bind]);
  // The way is chosen at the tap. The service picks the receiver of a home reply,
  // so only the offer or the account can end it, not a change of the thread's lead.
  stream.usePentacleStreamSelectorWhen(!!address, () => address && replyDestination() + ':' + stream.voiceTransportSnapshot().scopeGeneration);
  const waiting = !!stream.usePentacleStreamSelectorWhen(offline && !!address, () => offline && stream.homeReplyGate() === 'wait');
  useLayoutEffect(() => { if (!waiting) setOffline(false); }, [waiting]);
  const label = address && (labels.get(address.target.id) ?? (address.home ? address.target : undefined));
  const sameWay = ({home, account}: Address) => {
    const destination = replyDestination();
    return (destination === undefined || destination === (home ? 'home' : 'thread')) && account === stream.voiceTransportSnapshot().scopeGeneration;
  };
  const valid = !!address && !address.locked && sameWay(address) && (address.home ? true : !!label?.writable &&
    label.key === address.target.key && address.access.current() && (!address.binding || address.binding.isCurrent()));
  // A refresh can restore the old registration. Only another tap may unlock it.
  const lock = () => {
    const current = selected.current;
    if (!current || current.locked || current.target !== address?.target) return;
    selected.current = {...current, locked:true};
    setAddress(selected.current);
  };
  useLayoutEffect(() => { if (address && !valid) lock(); }, [address, valid]);
  // Text from elsewhere may take an empty box. An unfinished reply keeps its own.
  useLayoutEffect(() => address?.home ? holdDraft(ASSISTANT_STREAM_ID, () => {
    const current = selected.current;
    const capture = voiceRecorder.snapshot()?.recordingId;
    if (current?.home && (hasDraft(current) || capture && recordings.current.has(capture))) {
      setNotice('Finish or cancel the thread reply first.');
      return false;
    }
    cancel();
    return true;
  }) : undefined, [address?.tap, address?.home, cancel]);
  const sameAccount = address && address.account === stream.voiceTransportSnapshot().scopeGeneration;
  const binding = address?.binding;
  const edit = (text: string, media = address?.media) => {
    const current = selected.current;
    if (!valid || !binding || current?.binding !== binding || current.locked) return;
    const next = {...current, text, revision:newId(), media, committed:false};
    selected.current = next;
    setAddress(next);
    setNotice('');
    void binding.setDraft(text, next.revision, media).catch(() => {
      if (selected.current === next) setNotice('Draft could not be saved.');
    });
  };
  const send: RecordSend = async (text, consumed, media, claim) => {
    const typed = !media && !claim;
    if (!address || !valid && !(typed && sameAccount) || !binding || selected.current !== address) throw new Error(stale);
    const {id, key} = address.target;
    const requestId = claim?.requestId ?? newId();
    const sent = {kind:'record' as const, id:requestId, account:address.account};
    const validate = async (retry?: Binding) => {
      const checked = await orderedDestination(address.draftKey, () => readDestination(id)).catch(() => null);
      const fresh = checked?.value;
      if (checked === undefined || !retry && generation.current !== address.tap) return false;
      if (!fresh || !writable(fresh, ASSISTANT_STREAM_ID) || destinationKey(fresh) !== key ||
          !(retry ?? binding).isCurrent() || live.current.get(id)?.key !== key) {
        if (retry) setNotice(stale);
        else lock();
        return false;
      }
      // After validation a transport claim may already be on its way.
      const current = selected.current;
      if (typed && current?.tap === address.tap && !hasDraft(current)) {
        selected.current = {...current, committed:true};
        setAddress(selected.current);
      }
      return true;
    };
    const again = async () => {
      // A socket rotation retires the old binding, never the saved request.
      if (!sameWay(address)) return;
      const fresh = await bind(address.target, address.draftKey).catch(() => null);
      const entry = fresh?.snapshot()?.threadIntents.find(e => e.intent.threadId === id && e.intent.requestId === requestId);
      const target = live.current.get(id);
      if (!fresh?.isCurrent() || !sameWay(address) || !entry || !target?.writable || target.key !== key) {
        if (sameWay(address)) setNotice(stale);
        return;
      }
      const checked = () => validate(fresh);
      const take = () => close(address.tap);
      if (entry.error === 'not_saved') return fresh.coordinator.send(entry.intent, take, undefined, checked);
      return fresh.coordinator.resumeUnstarted(entry.intent, take, checked);
    };
    const target = address.target.show;
    const intent = {threadId:id, requestId, input:threadPhotoInput(text, media),
      draftRevision:address.revision, ...media, ...(canWriteThreadRecord(target,id,true)
        ? {protocol:'composite_v2' as const} : {expectedLead:target.append_target!})};
    if (typed) {
      selected.current = {...address, revision:newId(), text:''};
      setAddress(selected.current);
      consumed?.();
    }
    if (typed && !valid) {
      dismiss();
      follow({...sent, target:address.target, unclear:true, retry:again});
      close(address.tap);
      try {
        await outboxStore.prepareThreadIntent(intent, undefined, address.draftKey);
        await outboxStore.clearThreadDraftIfRevision(address.draftKey, address.revision);
      } catch { setNotice(notSent); }
      return;
    }
    if (!typed) {
      if (!await validate()) { lock(); return; }
      if (selected.current !== address) return;
      await binding.setDraft(text, address.revision, address.media);
      if (selected.current !== address || !binding.isCurrent()) return;
    }
    let taken = false;
    dismiss();
    if (typed) follow({...sent, target:address.target, retry:again});
    try {
      await binding.coordinator.send(intent, () => {
        taken = true;
        follow(sent);
        const current = selected.current;
        if (!typed && current?.draftKey === address.draftKey && current.revision === address.revision) {
          consumed?.();
          selected.current = {...current, revision:newId(), text:'', media:undefined};
          setAddress(selected.current);
        }
        close(address.tap);
      }, claim?.onPersisted, typed ? validate : undefined);
    } catch {
      if (!typed && !taken && selected.current?.binding === binding) setNotice(checkDelivery);
    } finally {
      if (taken || typed) follow({...sent, unclear:true});
    }
  };
  const record = address && binding ? {
    value: sameAccount ? address.text : '', edit, send,
    media:{stagingKey:address.draftKey, revision:address.revision, currentRevision:() => selected.current?.revision,
      enabled:valid && supportsThreadMedia(label?.show), saved:sameAccount ? address.media : undefined,
      remove:(index: number) => edit(address.text, {attachments:address.media?.attachments?.filter((_,i) => i !== index)})},
  } : undefined;
  const sentRow = (id: string) => ({kind:'row' as const, id, account:address!.account});
  // A recording leaves the box when it starts. The label waits for its Send, and a discarded one keeps it.
  const chosen = choice.current;
  const recording = (id: string) => {
    if (choice.current !== chosen) voiceTakeStore.chooseReplyLine(id, choice.current?.line);
    const from = address?.home ? undefined : address;
    let tap = from?.tap;
    let sent = false;
    const end = () => {
      stop();
      recordings.current.delete(id);
      taps.current.delete(id);
    };
    const finish = () => {
      end();
      if (tap !== undefined) close(tap);
    };
    const check = () => {
      if (voiceTakeStore.discarded(id)) {
        end();
        return;
      }
      const take = voiceDelivery.snapshot().takes.find(take => take.recordingId === id);
      if (sent || take?.sendRequestedAt == null) return;
      sent = true;
      dismiss();
      if (from) follow({kind:'voice', id, account:from.account});
      const current = selected.current;
      tap ??= taps.current.get(id);
      const home = !!current?.home && current.tap === tap;
      // Under a locked label a home reply fails first. The label goes once Retry brings it through.
      if (!home || !current.locked) finish();
    };
    const stops = [voiceDelivery.subscribe(check), voiceDelivery.subscribeLanded(({recordingId}) => { if (recordingId === id) finish(); })];
    const stop = () => stops.forEach(end => end());
    recordings.current.set(id, stop);
    check();
  };
  // A recording for the assistant takes the line of the label that is open at the tap on Send.
  useLayoutEffect(() => address?.home ? holdReplyLine(id => {
    if (selected.current?.home) taps.current.set(id, selected.current.tap);
    if (!recordings.current.has(id)) recording(id);
    return selected.current?.home;
  }) : undefined, [address?.tap, address?.home]);
  const line = valid && (offline ? 'Not connected. Try again when the connection is back.' : notice) || (unclear ? checkDelivery : '');
  const unavailable = address?.home && replyDestination() === 'refused' ? stream.homeReplyRefusal().message : stale;
  const labelView = address ? <View style={{flexDirection:'row', minHeight:44, alignItems:'center', gap:6}}>
    {valid && label && <ThreadMark path={label.mark} color={label.color} />}
    <View style={{flex:1}}>
      <Text numberOfLines={1} style={{color:palette.text}}>{valid && label ? 'Reply in ' + label.title : unavailable}</Text>
      {!!line && <Text accessibilityRole="alert" style={{color:palette.amber}}>{line}</Text>}
    </View>
    {!address.committed && <Pressable accessibilityRole="button" accessibilityLabel="Cancel thread reply" onPress={() => { if (address.home) choose(); cancel(); }}
      style={{minWidth:56,minHeight:44,justifyContent:'center'}}><Text style={{color:palette.dim}}>Cancel</Text></Pressable>}
  </View> : notice || line ? <Text accessibilityRole="alert" style={{color:palette.amber}}>{notice || line}</Text> : null;
  const rows = replies.filter(reply => reply.target && labels.get(reply.target.id)?.key === reply.target.key);
  const banner = rows.length ? <View>{rows.map(reply => <ReplyRow key={reply.id} reply={reply} />)}{labelView}</View> : labelView;
  return { select, banner, checkDestination, target:address?.home ? undefined : address?.target, replyTo:address?.home, valid, record, lock, dismiss, recording,
    taken:(id: string) => {
      if (!address) return;
      // A home reply that fails is a failed row in this very chat.
      if (!address.home) follow(sentRow(id));
      close(address.tap);
    },
    /** A home reply needs this connection's own session list before it may start. */
    held:() => {
      if (!address || address.locked || address !== selected.current) return true;
      const gate = stream.homeReplyGate();
      if (gate === 'open' && sameWay(address)) return false;
      if (gate === 'wait' && sameWay(address)) setOffline(true);
      else lock();
      return true;
    },
    started:(id: string) => follow({...sentRow(id), target:address!.target, retry:() => stream.retryOptimisticSend(id)}),
    chosen:() => !!address && generation.current === address.tap && sameWay(address) && address.access.current()
      && live.current.get(address.target.id)?.key === address.target.key && !!live.current.get(address.target.id)?.writable,
    failed:(id: string) => follow(sentRow(id)),
    timedOut:(id: string) => follow({...sentRow(id), unclear:true}),
    secondTap:() => Date.now() - closedAt.current < SECOND_TAP_MS,
    current:() => valid && !!address && address === selected.current && sameWay(address) && address.access.current() &&
      live.current.get(address.target.id)?.key === address.target.key && !!live.current.get(address.target.id)?.writable };
}
