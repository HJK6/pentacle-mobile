import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { uuid } from 'expo-modules-core';
import { canWriteThreadRecord, type ThreadMedia } from 'pentacle-chat-core';
import { useActiveTheme } from '../../../constants/themes';
import { ThreadMark } from '../threads/ThreadMark';
import * as stream from '../../services/pentacleStream';
import { ASSISTANT_STREAM_ID } from '../../services/assistantIdentity';
import { supportsThreadMedia, threadPhotoInput, type RecordSend } from '../../services/threadSendProtocol';
import { destinationKey, noteThreadRecord, readDestination, tapScope, writable, type Destination } from './useThreadLabels';

type Binding = Awaited<ReturnType<typeof stream.createThreadSendBinding>>;
type Address = {
  locked?: boolean; target: Destination; access: ReturnType<typeof stream.threadAccess>; account: number;
  binding?: Binding; draftKey: string; revision: string; text: string; media?: ThreadMedia;
};
const newId = () => 'thread-' + uuid.v4();
const stale = 'Thread changed. Choose the thread again.';

export function useThreadReply(labels: ReadonlyMap<string, Destination>) {
  const {palette} = useActiveTheme();
  const live = useRef(labels);
  live.current = labels;
  const generation = useRef(0);
  const [address, setAddress] = useState<Address>();
  const selected = useRef(address);
  selected.current = address;
  const [notice, setNotice] = useState('');
  const cancel = useCallback(() => {
    generation.current++;
    selected.current = undefined;
    setAddress(undefined);
    setNotice('');
  }, []);
  useLayoutEffect(() => () => { generation.current++; selected.current = undefined; }, []);
  const select = useCallback(async (id: string) => {
    const target = live.current.get(id);
    if (!target?.writable) return;
    const attempt = ++generation.current;
    const access = stream.threadAccess(id);
    const scope = stream.voiceTransportSnapshot();
    const from = tapScope();
    try {
      // The record this tap reads replaces the held label, so a refusal leaves the arrow right for the next tap.
      if (target.registration) await stream.verifyChatRegistration(target.registration, access, show => noteThreadRecord(id, show, from));
      else {
        const fresh = await readDestination(id);
        if (fresh && access.current()) noteThreadRecord(id, fresh, from);
        if (!fresh || !writable(fresh, ASSISTANT_STREAM_ID) || destinationKey(fresh) !== target.key) throw new Error(stale);
      }
      const draftKey = JSON.stringify(['thread-reply',target.key]);
      const binding = target.registration ? undefined : await stream.createThreadSendBinding(() => {
        const current = live.current.get(id);
        return current?.key === target.key && current.writable && access.current()
          ? {show:current.show, socketGeneration:scope.socketGeneration, scopeGeneration:scope.scopeGeneration} : null;
      }, id, draftKey);
      // A persisted intent owns its exact revision, even after an interrupted clear.
      const snapshot = binding?.snapshot();
      const revision = snapshot?.threadDraftRevisions[draftKey];
      if (revision && snapshot?.threadIntents.some(({intent}) => intent.threadId === id && intent.draftRevision === revision))
        await binding?.clearDraftIfRevision(revision);
      if (attempt !== generation.current) return;
      // A tap begun for another front desk identity selects nothing.
      if (!access.current() || stream.assistantHomeIdentity() !== from.home || live.current.get(id)?.key !== target.key ||
          (binding && !binding.isCurrent())) throw new Error(stale);
      const saved = binding?.snapshot();
      const next = {target, binding, access, account:scope.scopeGeneration, draftKey,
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
  }, []);
  const label = address && labels.get(address.target.id);
  const valid = !!address && !address.locked && !!label?.writable && label.key === address.target.key &&
    address.access.current() && (!address.binding || address.binding.isCurrent());
  // A refresh can restore the old registration. Only another tap may unlock it.
  const lock = () => {
    const current = selected.current;
    if (!current || current.locked || current.target !== address?.target) return;
    selected.current = {...current, locked:true};
    setAddress(selected.current);
  };
  useLayoutEffect(() => { if (address && !valid) lock(); }, [address, valid]);
  const sameAccount = address && address.account === stream.voiceTransportSnapshot().scopeGeneration;
  const binding = address?.binding;
  const edit = (text: string, media = address?.media) => {
    const current = selected.current;
    if (!valid || !binding || current?.binding !== binding || current.locked) return;
    const next = {...current, text, revision:newId(), media};
    selected.current = next;
    setAddress(next);
    setNotice('');
    void binding.setDraft(text, next.revision, media).catch(() => {
      if (selected.current === next) setNotice('Draft could not be saved.');
    });
  };
  const send: RecordSend = async (text, consumed, media, claim) => {
    if (!address || !valid || !binding || selected.current !== address) throw new Error(stale);
    const {id, key} = address.target;
    // Text keeps its words beside the draft from the tap until the intent is durable.
    const submitted = !media && !claim;
    if (submitted) binding.submitDraft(text, address.revision);
    // An edit during the lookup keeps the send. Another destination or binding ends it.
    const same = () => selected.current?.binding === binding && selected.current.target === address.target && !selected.current.locked;
    // Words without a durable intent return ahead of anything typed since.
    const settle = () => {
      const back = submitted ? binding.settleDraft(address.revision) : undefined;
      const current = selected.current;
      if (!back || current?.binding !== binding) return;
      const next = {...current, text:back.text, revision:back.revision};
      selected.current = next;
      setAddress(next);
    };
    try {
      const fresh = await readDestination(id).catch(() => null);
      if (!fresh || !writable(fresh, ASSISTANT_STREAM_ID) || destinationKey(fresh) !== key ||
          !binding.isCurrent() || live.current.get(id)?.key !== key) {
        lock();
        return;
      }
      if (submitted ? !same() : selected.current !== address) return;
      if (!submitted) {
        await binding.setDraft(text, address.revision, address.media);
        if (selected.current !== address || !binding.isCurrent()) return;
      }
      const requestId = claim?.requestId ?? newId();
      try {
        await binding.coordinator.send({threadId:id, requestId, input:threadPhotoInput(text, media),
          draftRevision:address.revision, ...media, ...(canWriteThreadRecord(fresh,id,true)
            ? {protocol:'composite_v2' as const} : {expectedLead:fresh.append_target!})}, () => {
          if (selected.current !== address) return;
          consumed?.();
          const next = {...address, revision:newId(), text:'', media:undefined};
          selected.current = next;
          setAddress(next);
        }, claim?.onPersisted);
      } catch {
        if (selected.current?.binding === binding) setNotice('Check delivery in the thread.');
      }
    } finally { settle(); }
  };
  const record = address && binding ? {
    value: sameAccount ? address.text : '', edit, send,
    media:{stagingKey:address.draftKey, revision:address.revision, currentRevision:() => selected.current?.revision,
      enabled:valid && supportsThreadMedia(label?.show), saved:sameAccount ? address.media : undefined,
      remove:(index: number) => edit(address.text, {attachments:address.media?.attachments?.filter((_,i) => i !== index)})},
  } : undefined;
  const banner = address ? <View style={{flexDirection:'row', minHeight:44, alignItems:'center', gap:6}}>
    {valid && <ThreadMark path={label.mark} color={label.color} />}
    <View style={{flex:1}}>
      <Text numberOfLines={1} style={{color:palette.text}}>{valid ? 'Reply in ' + label.title : stale}</Text>
      {!!notice && valid && <Text accessibilityRole="alert" style={{color:palette.amber}}>{notice}</Text>}
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel="Cancel thread reply" onPress={cancel}
      style={{minWidth:56,minHeight:44,justifyContent:'center'}}><Text style={{color:palette.dim}}>Cancel</Text></Pressable>
  </View> : notice ? <Text accessibilityRole="alert" style={{color:palette.amber}}>{notice}</Text> : null;
  return { select, banner, target:address?.target, valid, record, lock,
    current:() => valid && !!address && address === selected.current && address.access.current() &&
      live.current.get(address.target.id)?.key === address.target.key && !!live.current.get(address.target.id)?.writable };
}
