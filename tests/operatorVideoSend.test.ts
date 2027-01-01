import { connect, flush, mockDisk, origin } from './helpers/outboxTransport';

const movie = require('../pentacle-chat-core/tests/fixtures/chat_video_attachment_v1.json').valid[0].attachment;
const agent = {stream_id:'hostb:agent',host:'hostb',session_name:'agent',provider:'codex',online:true,session_generation:'one'};
const uri='file:///picker/example.mov';
const file={name:'example.mov',bytes:524290,durationMs:12300};
const sessions=[origin,agent];
const active={operator_videos_v1:true};
type Journey = Awaited<ReturnType<typeof connect>>;
function snapshot(j:Journey, capabilities:Record<string,boolean> = active, list:Record<string,unknown>[] = sessions) {
  j.socket.message({type:'snapshot',sessions:list,events:[],capabilities});
}
function setup(j:Journey) {
  const worker = require('../src/services/operatorVideoSend') as typeof import('../src/services/operatorVideoSend');
  const store = (require('../src/services/outboxStore') as typeof import('../src/services/outboxStore')).outboxStore;
  const {socket} = j;
  const send=socket.send.bind(socket);
  const control={ready:true,hold:false,refuse:false,revoke:false,drop:false,stale:false,receipt:'absent',assignment:'target-A',chat:undefined as undefined|{stream_id:string;generation:string}};
  socket.send=raw=>{
    const f=JSON.parse(raw), request_id=f.request_id, video_id=movie.upload_id;
    // The shared socket always answers receipt reads. Supply exactly one answer here.
    if (f.type==='send.receipt.get') socket.sent.push(f);
    else send(raw);
    const respond=(fields:Record<string,unknown>)=>socket.message({type:f.type+'.ok',request_id,...fields});
    void Promise.resolve().then(()=>{
      if (f.type==='send.receipt.get') {
        if (control.receipt==='error') return socket.message({type:'send.receipt.get.error',request_id});
        if (control.receipt==='absent') return respond({found:false,receipts:[]});
        const to_stream_id=control.receipt==='wrong'?'elsewhere':f.to_stream_id;
        return respond({found:true,receipts:[{request_id,to_stream_id,state:control.receipt==='pending'?'pending':'landed'}]});
      }
      if (f.type==='chat_video.limits') respond({upload:true,receiver_ready:control.ready,max_bytes:200000000});
      if (f.type==='chat_video.begin' && control.revoke) return socket.message({type:'chat_video.begin.error',request_id,error_code:'operator_video_sender_unverified'});
      if (f.type==='chat_video.begin') respond({state:'receiving',video_id,next_offset:0});
      if (f.type==='chat_video.append' && !control.hold)
        respond({video_id,next_offset:f.offset+Buffer.from(f.data_b64,'base64').length});
      if (f.type==='chat_video.finish') respond({state:'preparing',video_id});
      if (f.type==='chat_video.get') respond({state:'ready',video_id,video:{...movie,stored:true}});
      if (f.type==='chat_video.cancel') respond({video_id});
      if (f.type==='thread_ledger.thread.show') respond({thread_id:f.thread_id,canonical_thread_id:f.thread_id,title:'Example',
        merged_into:null,state:'open',append_protocol:'composite_v2',media_protocol:'thread_media_v1',operator_video_target:control.assignment,
        ...(control.chat && {lead_qualifies:true,lead:control.chat,chat:control.chat})});
      if (f.type==='thread_ledger.thread.append.v2') respond({thread_id:f.thread_id,state:'saved',dispatch_id:'dispatch-1'});
      if (f.type==='send' && control.stale) return socket.message({type:'send.error',request_id,ok:false,error_code:'thread_chat_stale'});
      if (f.type==='send' && !control.drop) socket.message({type:'send.result',request_id,to_stream_id:f.stream_id ?? agent.stream_id,
        ...(f.msg_id && {assistant_composite:{message_id:f.msg_id}}),
        ...(control.refuse ? {delivery:'not_landed',reason:'chat_video_away'} : {delivery:'landed'})});
    });
  };
  mockDisk.set(uri,Buffer.alloc(file.bytes));
  const frames=(type:string)=>socket.sent.filter(f=>f.type===type);
  const row=()=>store.snapshot().entries.find(e=>e.kind==='video');
  snapshot(j);
  return {worker,store,control,frames,row};
}

test('old and withdrawn capabilities do not allow uploading',async()=>{
  const j=await connect(sessions);
  try {
    const {worker,frames,row}=setup(j);
    snapshot(j,{chat_videos_v1:true});
    expect(await worker.videoOffer({streamId:agent.stream_id})).toBeUndefined();
    snapshot(j);
    const offer=await worker.videoOffer({streamId:agent.stream_id});
    snapshot(j,{});
    const taken=jest.fn();
    await worker.sendVideo({uri,file,offer:offer!},'keep',taken);
    expect(taken).toHaveBeenCalledTimes(1);
    expect(row()).toMatchObject({caption:'keep',error:expect.any(String)});
    expect(frames('chat_video.begin')).toHaveLength(0);
  } finally {j.cleanup();}
});

test.each([agent.stream_id,origin.stream_id])('send one file in %s and explicitly retry the same prepared upload',async streamId=>{
  const j=await connect(sessions);
  try {
    const {worker,frames,row,control}=setup(j);
    const offer=await worker.videoOffer({streamId});
    control.refuse=true;
    const admitted=jest.fn();
    await worker.sendVideo({uri,file,offer:offer!},'',admitted);
    expect(admitted).toHaveBeenCalledTimes(1);
    expect(row()?.video?.upload_id).toBe(movie.upload_id);
    const frame=frames('send')[0];
    expect(frame.attachments).toEqual([{key:movie.key,mime:'video/mp4',upload_id:movie.upload_id}]);
    expect(JSON.stringify(frame)).not.toContain('file:');
    if (streamId===agent.stream_id) expect(frame).toMatchObject({expected_session_generation:'one',host:'hostb',session_name:'agent',text:''});
    else {expect(frame).toMatchObject({stream_id:streamId,message:'',msg_id:expect.any(String)});expect(frame.expected_session_generation).toBeUndefined();}
    control.refuse=false;
    await worker.retryVideo(row()!);
    expect(frames('send')).toEqual([frame,frame]);
    expect(frames('chat_video.begin')).toHaveLength(1);
    expect(frames('chat_video.append').map(f=>f.offset)).toEqual([0,524288]);
    expect(frames('upload_blob_init')).toHaveLength(0);
    expect(row()).toBeUndefined();
    expect(mockDisk.has(uri)).toBe(true);
  } finally {j.cleanup();}
});

test('cancel stops a held append without sending or deleting the original',async()=>{
  const j=await connect(sessions);
  try {
    const {worker,frames,row,control}=setup(j);
    const offer=await worker.videoOffer({streamId:agent.stream_id});
    control.hold=true;
    const pending=worker.sendVideo({uri,file,offer:offer!},'abc',jest.fn());
    await flush();
    const append=frames('chat_video.append')[0];
    await worker.cancelVideo(row()!);
    j.socket.message({type:'chat_video.append.ok',request_id:append.request_id,video_id:movie.upload_id,next_offset:524288});
    await pending;
    expect(frames('chat_video.cancel')).toHaveLength(1);
    expect(frames('chat_video.append')).toHaveLength(1);
    expect(frames('send')).toHaveLength(0);
    expect(mockDisk.has(uri)).toBe(true);
  } finally {j.cleanup();}
});

test('a replacement generation cannot receive an earlier selection',async()=>{
  const j=await connect(sessions);
  try {
    const {worker,frames}=setup(j);
    const offer=await worker.videoOffer({streamId:agent.stream_id});
    snapshot(j,active,[origin,{...agent,session_generation:'two'}]);
    await worker.sendVideo({uri,file,offer:offer!},'caption',jest.fn());
    expect(frames('chat_video.begin')).toHaveLength(0);
  } finally {j.cleanup();}
});

test('the current assignment is pinned for an ordinary append, never a start',async()=>{
  const j=await connect(sessions);
  try {
    const {worker,frames,control,row}=setup(j);
    const offer=await worker.videoOffer({threadId:'t1'});
    control.assignment='target-B';
    const taken=jest.fn();
    await worker.sendVideo({uri,file,offer:offer!},'keep',taken);
    expect(taken).toHaveBeenCalledTimes(1);
    expect(row()).toMatchObject({caption:'keep',error:expect.any(String)});
    expect(frames('chat_video.begin')).toHaveLength(0);
    const next=await worker.videoOffer({threadId:'t1'});
    await worker.sendVideo({uri,file,offer:next!},'ok',jest.fn());
    expect(frames('thread_ledger.thread.append.v2')).toEqual([expect.objectContaining({
      thread_id:'t1',input:'ok',operator_video_target:'target-B',attachments:[expect.objectContaining({upload_id:movie.upload_id,key:movie.key})],
    })]);
    expect(frames('thread_ledger.thread.start.v2')).toHaveLength(0);
    expect(frames('send')).toHaveLength(0);
  } finally {j.cleanup();}
});

test.each(['absent','landed','pending','wrong','error'])('an unconfirmed video checks its receipt before retry after restart (%s)',async receipt=>{
  const first=await connect(sessions);
  let sent:Record<string,unknown>;
  try {
    const {worker,frames,control}=setup(first);
    const offer=await worker.videoOffer({streamId:agent.stream_id});
    control.drop=true;
    const pending=worker.sendVideo({uri,file,offer:offer!},'caption',jest.fn());
    await flush();
    expect(frames('send')).toHaveLength(1);
    sent=frames('send')[0];
    first.socket.close();
    await pending;
  } finally {first.cleanup();}
  const next=await connect(sessions);
  try {
    const {worker,frames,row,control}=setup(next);
    control.receipt=receipt;
    await flush();
    expect(frames('send')).toHaveLength(0);
    expect(row()?.video?.key).toBe(movie.key);
    await worker.retryVideo(row()!);
    expect(frames('send.receipt.get')).toEqual([expect.objectContaining({request_id:sent.request_id,to_stream_id:agent.stream_id})]);
    expect(frames('send')).toEqual(receipt==='absent'?[sent]:[]);
    expect(frames('chat_video.begin')).toHaveLength(0);
    if (receipt==='absent' || receipt==='landed') expect(row()).toBeUndefined();
    else expect(row()).toMatchObject({id:sent.request_id,dispatched:true,caption:'caption'});
  } finally {next.cleanup();}
});

test('an upload refusal stays failed without a background retry',async()=>{
  const j=await connect(sessions);
  try {
    const {worker,frames,row,control}=setup(j);
    const offer=await worker.videoOffer({streamId:agent.stream_id});
    control.revoke=true;
    await worker.sendVideo({uri,file,offer:offer!},'caption',jest.fn());
    expect(row()?.error).toBe('operator_video_sender_unverified');
    snapshot(j);
    await flush();
    expect(frames('chat_video.begin')).toHaveLength(1);
    expect(frames('send')).toHaveLength(0);
    expect(mockDisk.has(uri)).toBe(true);
  } finally {j.cleanup();}
});

test('same captions including empty captions receive distinct logical message identities',async()=>{
  const j=await connect(sessions);
  try {
    const {worker,frames}=setup(j);
    const offer=await worker.videoOffer({streamId:origin.stream_id});
    for (const caption of ['same','same','','']) await worker.sendVideo({uri,file,offer:offer!},caption,jest.fn());
    expect(new Set(frames('send').map(f=>f.msg_id)).size).toBe(4);
    expect(frames('send').map(f=>f.message)).toEqual(['same','same','','']);
  } finally {j.cleanup();}
});

test('only a canonical echo with the prepared ID, hash and target generation settles a pending direct video',async()=>{
  const j=await connect(sessions);
  try {
    const {worker,frames,row,control}=setup(j);
    const offer=await worker.videoOffer({streamId:agent.stream_id});
    control.refuse=true;
    await worker.sendVideo({uri,file,offer:offer!},'same',jest.fn());
    const entry=row()!;
    const event={...agent,session_id:agent.stream_id,kind:'USER',text:'same',attachments:[movie],optimistic_id:entry.logicalId};
    let seq=0;
    const emit=async(extra:Record<string,unknown>)=>{
      j.socket.message({type:'chat.event',event:{...event,...extra,daemon_seq:++seq,timestamp:new Date(Date.now()).toISOString()}});
      jest.advanceTimersByTime(200);
      await flush();
    };
    await emit({optimistic_id:'other'});
    await emit({attachments:[{...movie,upload_id:'vid-'+'9'.repeat(32)}]});
    await emit({attachments:[{...movie,key:'e'.repeat(64)}]});
    await emit({session_generation:'other'});
    expect(j.stream.videoEcho(entry)).toBe(false);
    await emit({});
    expect(j.stream.videoEcho(entry)).toBe(true);
    await worker.retryVideo(entry);
    expect(frames('send')).toHaveLength(1);
    expect(row()).toBeUndefined();
  } finally {j.cleanup();}
});

test.each([[agent.stream_id,'same'],[origin.stream_id,'same'],[origin.stream_id,'']])('a landed video in %s with text "%s" reads as sent once its row has left the outbox',async (id,text)=>{
  const j=await connect(sessions);
  try {
    const {worker,frames,row}=setup(j);
    const offer=await worker.videoOffer({streamId:id});
    await worker.sendVideo({uri,file,offer:offer!},text,jest.fn());
    expect(row()).toBeUndefined();
    const home=id===origin.stream_id, message=frames('send')[0];
    const optimistic_id=String(home ? message.msg_id : message.optimistic_id);
    j.socket.message({type:'chat.event',event:{...(home ? origin : agent),session_id:id,kind:'USER',text,attachments:[movie],
      optimistic_id,...(home && {message_id:optimistic_id}),daemon_seq:1,timestamp:new Date(Date.now()).toISOString()}});
    jest.advanceTimersByTime(200);
    await flush();
    const core=require('pentacle-chat-core') as typeof import('pentacle-chat-core');
    const items=core.selectSessionDetail(j.stream.getPentacleStreamState(),id,{visibleCount:'all'})?.transcriptItems;
    expect(items?.filter(item=>item.isUser)).toEqual([expect.objectContaining({text,receiptCaption:'sent'})]);
  } finally {j.cleanup();}
});

test.each(['landed','accepted','not_landed','proof_unavailable'].flatMap(receipt=>[[receipt,'wire'],[receipt,'raw']]))('a video copy with the receipt %s (%s) reads as sent unless it was refused or is unproven',async (receipt,shape)=>{
  const j=await connect(sessions);
  try {
    // The service stamps its copy as it arrives. An agent's copy still says accepted then, and is itself the proof.
    const {worker,frames,row,control}=setup(j), landed=receipt==='landed' || receipt==='accepted';
    const offer=await worker.videoOffer({streamId:agent.stream_id});
    control.refuse=!landed;
    await worker.sendVideo({uri,file,offer:offer!},'same',jest.fn());
    const message=frames('send')[0], stamp={receipt_state:receipt,receipt_delivery:receipt};
    j.socket.message({type:'chat.event',event:{...agent,session_id:agent.stream_id,kind:'USER',text:'same',attachments:[movie],
      optimistic_id:message.optimistic_id,request_id:message.request_id,...(shape==='raw' ? {raw:stamp} : stamp),
      daemon_seq:1,timestamp:new Date(Date.now()).toISOString()}});
    jest.advanceTimersByTime(200);
    await flush();
    const core=require('pentacle-chat-core') as typeof import('pentacle-chat-core');
    const mine=core.selectSessionDetail(j.stream.getPentacleStreamState(),agent.stream_id,{visibleCount:'all'})?.transcriptItems.filter(item=>item.isUser);
    expect(mine?.map(item=>item.receiptCaption)).toEqual([landed ? 'sent' : undefined]);
    // The refused or uncertain video keeps its own row with the error and Retry, and the copy does not stand in for it.
    if (landed) return expect(row()).toBeUndefined();
    expect(row()).toMatchObject({error:expect.any(String)});
    expect(j.stream.videoEcho(row() as import('../src/services/outboxStore').OutboxVideo)).toBe(false);
  } finally {j.cleanup();}
});

test.each(['agent', 'home', 'thread'])('a video is offered for %s only while its receiver is ready, and stays when that ends meanwhile', async kind => {
  const j=await connect(sessions);
  try {
    const {worker,frames,control}=setup(j);
    const where=kind==='thread' ? {threadId:'t1'} : {streamId:kind==='agent' ? agent.stream_id : origin.stream_id};
    control.ready=false;
    expect(await worker.videoOffer(where)).toBeUndefined();
    control.ready=true;
    const offer=await worker.videoOffer(where);
    expect(offer).toBeDefined();
    control.ready=false;
    expect(await worker.recordingOffer(offer!)).toBe(offer);
    const recipient=kind==='thread' ? {kind,id:'t1',assignment:control.assignment}
      : kind==='home' ? {kind,id:origin.stream_id} : {kind,id:agent.stream_id,generation:agent.session_generation};
    expect(frames('chat_video.limits').map(f=>f.recipient)).toEqual([recipient,recipient]);
    expect(frames('chat_video.begin')).toHaveLength(0);
  } finally {j.cleanup();}
});


test.each([agent.stream_id,origin.stream_id])('a video for %s belongs to its account and recipient, whatever the connection does',async id=>{
  const j=await connect(sessions);
  try {
    const {worker,frames}=setup(j);
    const offer=(await worker.videoOffer({streamId:id}))!;
    expect(await worker.recordingOffer(offer)).toBe(offer);
    snapshot(j,{});
    expect(await worker.recordingOffer(offer)).toBe(offer);
    snapshot(j);
    expect(await worker.recordingOffer(offer)).toBe(offer);
    expect(await worker.recordingOffer({...offer,scope:'another account'})).toBeUndefined();
    // Gone from the list proves nothing.
    snapshot(j,active,[]);
    expect(await worker.recordingOffer(offer)).toBe(offer);
    expect(frames('chat_video.begin')).toHaveLength(0);
  } finally {j.cleanup();}
});

test.each(['one','two'].flatMap(generation=>['online','offline','starting'].map(state=>[generation,state])))('who an agent is does not depend on whether it is ready: generation %s, %s',async(generation,state)=>{
  const j=await connect(sessions);
  try {
    const {worker}=setup(j);
    const offer=(await worker.videoOffer({streamId:agent.stream_id}))!;
    snapshot(j,active,[origin,{...agent,session_generation:generation,online:state!=='offline',...(state==='starting' && {bootstrap_state:'starting'})}]);
    expect(await worker.recordingOffer(offer)).toBe(generation==='one' ? offer : undefined);
  } finally {j.cleanup();}
});

test.each([
  ['the same',{operator_video_target:'target-A'},true], ['another',{operator_video_target:'target-B'},false],
  ['none named',{},true], ['an agent of its own',{chat:{stream_id:agent.stream_id,generation:'one'}},false],
  ['no answer',undefined,true],
] as const)('one look at the thread decides whose video it is: %s',async (_name,answer,stays)=>{
  const j=await connect(sessions);
  try {
    const {worker,frames}=setup(j);
    const offer=(await worker.videoOffer({threadId:'t1'}))!;
    const before=frames('thread_ledger.thread.show').length, send=j.socket.send.bind(j.socket);
    j.socket.send=raw=>{
      const f=JSON.parse(raw);
      if (f.type!=='thread_ledger.thread.show') return send(raw);
      j.socket.sent.push(f);
      void Promise.resolve().then(()=>j.socket.message(answer ? {type:f.type+'.ok',request_id:f.request_id,thread_id:'t1',canonical_thread_id:'t1',title:'Example',
        merged_into:null,state:'open',append_protocol:'composite_v2',media_protocol:'thread_media_v1',...answer}
        : {type:f.type+'.error',request_id:f.request_id,error_code:'service_unavailable'}));
    };
    expect(await worker.recordingOffer(offer)).toBe(stays ? offer : undefined);
    expect(frames('thread_ledger.thread.show').length-before).toBe(1);
  } finally {j.cleanup();}
});

test.each([agent.stream_id,origin.stream_id])('local copy failure in %s leaves the draft and picker in charge',async id=>{
  const j=await connect(sessions);
  try {
    const {worker,frames,row,store}=setup(j);
    const draft=require('../src/services/composerDrafts');
    const offer=await worker.videoOffer({streamId:id});
    draft.setDraft(id,'First'); await flush();
    require('expo-file-system/legacy').copyAsync.mockRejectedValueOnce(new Error('copy failed'));
    const take=jest.fn(()=>draft.takeTypedDraft(id));
    await expect(worker.sendVideo({uri,file,offer:offer!},'First',take)).rejects.toThrow();
    expect(take).not.toHaveBeenCalled();
    expect(row()).toBeUndefined();
    expect(mockDisk.has(uri)).toBe(true);
    expect(store.snapshot().drafts[id]).toBe('First');
    expect(draft.draftText(id)).toBe('First');
    expect(frames('send')).toHaveLength(0);
  } finally {j.cleanup();}
  const next=await connect(sessions);
  try {
    const {store,frames,row}=setup(next); await flush();
    expect(store.snapshot().drafts[id]).toBe('First');
    expect(row()).toBeUndefined();
    expect(frames('send')).toHaveLength(0);
  } finally {next.cleanup();}
});

test.each([agent.stream_id,origin.stream_id])('receiver lost after selection in %s keeps a durable message separate from new typing',async id=>{
  const caption='  Cafe\u0301  ';
  const first=await connect(sessions);
  try {
    const {worker,control,frames,row,store}=setup(first);
    const draft=require('../src/services/composerDrafts');
    const offer=await worker.videoOffer({streamId:id});
    draft.setDraft(id,caption); await flush();
    expect(await worker.recordingOffer(offer!)).toBe(offer);
    control.ready=false;
    await worker.sendVideo({uri,file,offer:offer!},caption,()=>{
      expect(store.get(row()!.id)).toMatchObject({caption});
      draft.takeTypedDraft(id);
    });
    draft.setDraft(id,'Second'); await flush();
    expect(frames('chat_video.begin')).toHaveLength(0);
    expect(frames('send')).toHaveLength(0);
  } finally {first.cleanup();}
  const next=await connect(sessions);
  try {
    const {worker,store,frames,row}=setup(next); await flush();
    expect(store.snapshot().drafts[id]).toBe('Second');
    expect(row()?.caption).toBe(caption);
    expect(frames('send')).toHaveLength(0);
    await worker.retryVideo(row()!);
    expect(frames('send')).toHaveLength(1);
    expect(frames('send')[0][id===agent.stream_id?'text':'message']).toBe(caption);
    expect(store.snapshot().drafts[id]).toBe('Second');
  } finally {next.cleanup();}
});

// The agent's own chat shown inside its thread.
const inThread={streamId:agent.stream_id,thread:'t1'}, lead={stream_id:agent.stream_id,generation:'one'};
const expected_chat={thread_id:'t1',generation:'one'};
const chats={...active,expected_chat_v1:true};
const ready=[origin,{...agent,bootstrap_state:'ready'}];
test('a video in a thread’s own agent chat lands once, in that thread, and takes the words of its draft',async()=>{
  const j=await connect(sessions);
  try {
    const {worker,store,control,frames,row}=setup(j);
    snapshot(j,chats,ready); control.chat=lead;
    const draft=JSON.stringify(['thread-chat','t1']);
    await store.setDraft(draft,'For the thread');
    await store.setDraft(agent.stream_id,'For the agent alone');
    const offer=(await worker.videoOffer(inThread))!;
    expect(offer.target).toMatchObject({kind:'agent',id:agent.stream_id,generation:'one',thread:'t1'});
    await worker.sendVideo({uri,file,offer},'For the thread',jest.fn());
    expect(frames('send')).toEqual([expect.objectContaining({host:'hostb',session_name:'agent',text:'For the thread',expected_session_generation:'one',expected_chat})]);
    expect(frames('thread_ledger.thread.append.v2')).toHaveLength(0);
    expect(row()).toBeUndefined();
    await flush();
    expect(store.snapshot().drafts[draft] ?? '').toBe('');
    expect(store.snapshot().drafts[agent.stream_id]).toBe('For the agent alone');
  } finally {j.cleanup();}
});

test('Retry after a restart keeps the thread of a video',async()=>{
  const j=await connect(sessions);
  const {worker,control,row}=setup(j);
  let id='';
  try {
    snapshot(j,chats,ready); control.chat=lead; control.refuse=true;
    await worker.sendVideo({uri,file,offer:(await worker.videoOffer(inThread))!},'Again',jest.fn());
    id=row()!.id;
    // An older app skips this row, it would send it without the check of the thread.
    const saved=[...mockDisk].filter(([path])=>path.includes(id) && path.endsWith('manifest.json')).map(([,data])=>JSON.parse(String(data)));
    expect(saved).toEqual([expect.objectContaining({kind:'registered_video',target:expect.objectContaining({thread:'t1'})})]);
  } finally {j.cleanup();}
  const next=await connect(sessions);
  try {
    const again=setup(next);
    snapshot(next,chats,ready); again.control.chat=lead;
    await flush();
    expect(again.row()).toMatchObject({id,caption:'Again',target:{thread:'t1'}});
    await again.worker.retryVideo(again.row()!);
    expect(again.frames('send')).toEqual([expect.objectContaining({request_id:id,text:'Again',expected_chat})]);
    expect(again.row()).toBeUndefined();
  } finally {next.cleanup();}
});

test.each(['another agent','another generation','no chat now','refused by the service'])('a video never reaches the old agent of a thread: %s',async change=>{
  const j=await connect(sessions);
  try {
    const {worker,control,frames,row}=setup(j);
    snapshot(j,chats,ready); control.chat=lead;
    const offer=(await worker.videoOffer(inThread))!;
    if (change==='another agent') control.chat={stream_id:'hostb:next',generation:'two'};
    if (change==='another generation') control.chat={...lead,generation:'two'};
    if (change==='no chat now') control.chat=undefined;
    if (change==='refused by the service') control.stale=true;
    const proven=change.startsWith('another');
    expect(await worker.recordingOffer(offer)).toBe(proven ? undefined : offer);
    if (proven) expect(worker.recordingRefusal(offer)).toBe('The thread’s agent changed.');
    await worker.sendVideo({uri,file,offer},'For the first agent',jest.fn());
    expect(row()).toMatchObject({error:'chat_agent_changed',caption:'For the first agent',target:{generation:'one',thread:'t1'}});
    expect(frames('send')).toHaveLength(change==='refused by the service' ? 1 : 0);
    await worker.retryVideo(row()!);
    expect(row()).toMatchObject({error:'chat_agent_changed'});
    expect(frames('send').every(f=>f.expected_chat?.generation==='one')).toBe(true);
  } finally {j.cleanup();}
});

test('a video belongs to its composer by thread and agent',async()=>{
  const j=await connect(sessions);
  try {
    const {worker,control}=setup(j);
    control.chat=lead;
    const offer=(await worker.videoOffer(inThread))!, direct=(await worker.videoOffer({streamId:agent.stream_id}))!;
    expect(worker.offerFor(offer,inThread)).toBe(offer);
    expect(worker.offerFor(direct,inThread)).toEqual(offer);
    expect(worker.offerFor(offer,{...inThread,thread:'t2'})).toBeUndefined();
    expect(worker.offerFor(offer,{threadId:'t1'})).toBeUndefined();
    const waiting={target:offer.target} as Parameters<typeof worker.waitsIn>[0];
    expect([inThread,{threadId:'t1'},{streamId:agent.stream_id},{threadId:'t2'},{streamId:'hostb:next',thread:'t1'}].map(where=>worker.waitsIn(waiting,where)))
      .toEqual([true,true,true,false,true]);
  } finally {j.cleanup();}
});
