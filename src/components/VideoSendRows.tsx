import React, {useEffect, useState, useSyncExternalStore} from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import { chatVideoAttachment, chatVideoDurationLabel, chatVideoFilename, chatVideoSizeLabel } from 'pentacle-chat-core';
import { Spinner } from './ArcaneAtoms';
import { SendDiscardButton, SendFailedRow } from './SendStatusRow';
import { Tokens } from '../../constants/Colors';
import { resolveImageAttachment } from '../services/attachmentFetch';
import { outboxStore, type OutboxVideo, type ThreadIntentEntry } from '../services/outboxStore';
import { cancelVideo, retryVideo, subscribeVideoWork, videoProgress, waitsIn, type VideoDestination } from '../services/operatorVideoSend';
import { videoPair } from '../services/threadSendProtocol';
import type { VideoFile } from '../services/operatorVideoUpload';
import { chatRegistrationError, usePentacleStreamSelectorWhen, videoEcho } from '../services/pentacleStream';

export function videoDetails(file:VideoFile) {
  const size=chatVideoSizeLabel(file.bytes);
  return file.durationMs ? chatVideoDurationLabel(file.durationMs)+' · '+size : size;
}

type Controls = {accent:string};
function VideoRow({entry,accent}: Controls & {entry:OutboxVideo}) {
  const running=useSyncExternalStore(subscribeVideoWork,()=>videoProgress(entry.id));
  const progress=running;
  const failed=progress===undefined;
  const echo=usePentacleStreamSelectorWhen(!!entry.attempt?.state && entry.target.kind!=='thread',()=>videoEcho(entry));
  const [still,setStill]=useState<string>();
  useEffect(()=>{
    if (echo && failed && entry.scopeHash===outboxStore.scopeHash())
      void outboxStore.remove(entry.id,e=>e.kind==='video' && videoPair(e).request===videoPair(entry).request).catch(()=>undefined);
  },[echo,failed,entry]);
  useEffect(()=>{
    if (!entry.video) return;
    let live=true;
    void resolveImageAttachment(entry.video.still).then(uri=>{ if(live) setStill(uri); }).catch(()=>undefined);
    return ()=>{live=false;};
  },[entry.video]);
  if (echo) return null;
  // The row remains available if a local retry or discard cannot finish.
  const action=(run:typeof retryVideo)=>()=>{void run(entry).catch(()=>undefined);};
  const palette=Tokens.palette;
  return <View style={{marginHorizontal:6,marginVertical:4,flexDirection:'row',alignItems:'center',gap:10,
    padding:10,borderRadius:12,borderWidth:1,borderColor:palette.line,backgroundColor:palette.panel}}>
    {still && <Image source={{uri:still}} style={{width:58,height:58,borderRadius:8}} />}
    <View style={{flex:1,gap:2}}>
      <Text numberOfLines={1} style={{color:palette.text,fontWeight:'600'}}>{entry.file.name}</Text>
      <Text style={{color:palette.dim,fontSize:12}}>{videoDetails(entry.file)}</Text>
      {!!entry.caption && <Text numberOfLines={2} style={{color:palette.text}}>{entry.caption}</Text>}
      {failed && entry.error==='chat_agent_changed' && <Text style={{color:palette.text}}>{chatRegistrationError(entry.error)}</Text>}
      {failed ? <SendFailedRow testID="video-retry" label="Retry" accent={accent}
        onRetry={action(retryVideo)} onDiscard={action(cancelVideo)} /> :
        <View style={{flexDirection:'row',alignItems:'center',gap:5}}>
          <Spinner size={13} color={accent} strokeWidth={2} />
          <Text style={{color:accent}}>Sending</Text>
          {progress!=='sending' && <SendDiscardButton onPress={action(cancelVideo)} />}
        </View>}
    </View>
  </View>;
}

/** A video that an earlier app gave to its thread. Its film is gone, so the agent's own chat offers only to delete it. */
function LeftVideoRow({entry:{id,intent}}: {entry:ThreadIntentEntry}) {
  const palette=Tokens.palette, film=chatVideoAttachment(intent.attachments?.[0]);
  return <View style={{marginHorizontal:6,marginVertical:4,flexDirection:'row',alignItems:'center',gap:10,
    padding:10,borderRadius:12,borderWidth:1,borderColor:palette.line,backgroundColor:palette.panel}}>
    <View style={{flex:1,gap:2}}>
      <Text numberOfLines={1} style={{color:palette.text,fontWeight:'600'}}>{chatVideoFilename(film?.filename)}</Text>
      {film && <Text style={{color:palette.dim,fontSize:12}}>{videoDetails({name:film.filename,bytes:film.size,durationMs:film.duration_ms})}</Text>}
      {!!intent.input && <Text numberOfLines={2} style={{color:palette.text}}>{intent.input}</Text>}
    </View>
    <SendDiscardButton onPress={()=>{void outboxStore.remove(id).catch(()=>undefined);}} />
  </View>;
}

export function VideoSendRows({destination,...controls}: Controls & {destination:VideoDestination}) {
  const snapshot=useSyncExternalStore(outboxStore.subscribe,outboxStore.snapshot);
  const rows=snapshot.entries.filter((e): e is OutboxVideo => e.kind==='video' && waitsIn(e,destination));
  const thread='thread' in destination && destination.thread;
  const left=thread ? snapshot.threadIntents.filter(({intent,state})=>intent.threadId===thread && !!intent.operator_video_target && !state) : [];
  if (!rows.length && !left.length) return null;
  return <ScrollView style={{maxHeight:180}} keyboardShouldPersistTaps="handled">
    {left.map(entry=><LeftVideoRow key={entry.id} entry={entry} />)}
    {rows.map(entry=><VideoRow key={entry.id} entry={entry} {...controls} />)}
  </ScrollView>;
}
