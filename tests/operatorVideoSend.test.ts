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
  const control={ready:true,hold:false,refuse:false,revoke:false,drop:false,stale:false,receipt:'absent',status:'unknown',append:'saved',run:{session_generation:'one',status:'open'} as Record<string,unknown>,assignment:'target-A',chat:undefined as undefined|{stream_id:string;generation:string},lead:undefined as undefined|{stream_id:string;generation:string}};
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
        return respond({found:true,receipts:[{request_id,to_stream_id,state:['pending','not_landed'].includes(control.receipt)?control.receipt:'landed'}]});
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
        ...((control.chat || control.lead) && {lead_qualifies:true,lead:control.chat ?? control.lead,...(control.chat && {chat:control.chat})})});
      if (f.type==='thread_ledger.thread.append.v2' && control.append==='saved') respond({thread_id:f.thread_id,state:'saved',dispatch_id:'dispatch-1'});
      if (f.type==='thread_ledger.thread.append.v2' && !['saved','lost'].includes(control.append))
        socket.message({type:f.type+'.error',request_id,thread_id:f.thread_id,error_code:control.append});
      if (f.type==='thread_ledger.thread.append.status.v2' && control.status!=='lost') respond({thread_id:f.thread_id,original_request_id:f.original_request_id,
        state:control.status,...(control.status!=='unknown' && {dispatch_id:'dispatch-1'})});
      if (f.type==='inspect_stream') respond({stream_id:f.stream_id,session:control.run});
      if (f.type==='send' && control.stale) return socket.message({type:'send.error',request_id,ok:false,error_code:'thread_chat_stale'});
      if (f.type==='send' && !control.drop) socket.message({type:'send.result',request_id,to_stream_id:f.stream_id ?? f.host+':'+f.session_name,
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
    expect(worker.recordingStays(offer!)).toBe(true);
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
    expect(worker.recordingStays(offer)).toBe(true);
    snapshot(j,{});
    expect(worker.recordingStays(offer)).toBe(true);
    snapshot(j);
    expect(worker.recordingStays(offer)).toBe(true);
    expect(worker.recordingStays({...offer,scope:'another account'})).toBe(false);
    // Gone from the list proves nothing.
    snapshot(j,active,[]);
    expect(worker.recordingStays(offer)).toBe(true);
    expect(frames('chat_video.begin')).toHaveLength(0);
  } finally {j.cleanup();}
});

test.each(['one','two'].flatMap(generation=>['online','offline','starting'].map(state=>[generation,state])))('who an agent is does not depend on whether it is ready: generation %s, %s',async(generation,state)=>{
  const j=await connect(sessions);
  try {
    const {worker}=setup(j);
    const offer=(await worker.videoOffer({streamId:agent.stream_id}))!;
    snapshot(j,active,[origin,{...agent,session_generation:generation,online:state!=='offline',...(state==='starting' && {bootstrap_state:'starting'})}]);
    expect(worker.recordingStays(offer)).toBe(generation==='one');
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
    expect(worker.recordingStays(offer!)).toBe(true);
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
    await worker.sendVideo({uri,file,offer:(await worker.videoOffer(inThread))!},'Again',jest.fn(),undefined,inThread);
    id=row()!.id;
    // An older app skips this row, it would send it without the check of the thread.
    const saved=[...mockDisk].filter(([path])=>path.includes(id) && path.endsWith('manifest.json')).map(([,data])=>JSON.parse(String(data)));
    expect(saved).toEqual([expect.objectContaining({kind:'registered_video',target:expect.objectContaining({thread:'t1'}),composer:inThread})]);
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

const next={stream_id:'hostb:next',host:'hostb',session_name:'next',provider:'codex',online:true,session_generation:'two',bootstrap_state:'ready'};
const nextLead={stream_id:next.stream_id,generation:'two'};
// Both ways a thread takes a video, and both ways its agent can be another one.
test.each(['chat','thread'].flatMap(way=>['before it goes','while it uploads','refused by the service'].map(when=>[way,when])))(
  'another agent gets a video only from Retry under the known words: %s, %s',async(way,when)=>{
  const j=await connect(sessions);
  try {
    const {worker,store,control,frames,row}=setup(j);
    snapshot(j,chats,[...ready,next]);
    if (way==='chat') control.chat=lead; else control.lead=lead;
    const where=way==='chat' ? inThread : {threadId:'t1'};
    const offer=(await worker.videoOffer(where))!;
    const replace=()=>{ control.assignment='target-B'; if (way==='chat') control.chat=nextLead; else control.lead=nextLead; };
    if (when==='before it goes') replace();
    if (when==='while it uploads') control.hold=true;
    if (when==='refused by the service') control.stale=true;
    const sending=worker.sendVideo({uri,file,offer},'For the first agent',jest.fn(),undefined,where);
    if (when==='while it uploads') {
      await flush();
      replace();
      snapshot(j,chats,[origin,next]);
      control.hold=false;
      const f=frames('chat_video.append')[0];
      j.socket.message({type:f.type+'.ok',request_id:f.request_id,video_id:movie.upload_id,next_offset:524288});
    }
    await sending;
    if (way==='thread' && when==='refused by the service') return expect(frames('thread_ledger.thread.append.v2')).toHaveLength(1);
    const before=row()!;
    expect(before).toMatchObject({error:'chat_agent_changed',caption:'For the first agent'});
    const landed=()=>[...frames('send'),...frames('thread_ledger.thread.append.v2')];
    const first=landed().length;
    expect(first).toBe(when==='refused by the service' ? 1 : 0);
    replace(); control.stale=false;
    // Nothing goes by itself, and a tap on a row that did not show the words does not count.
    await worker.retryVideo({...before,error:undefined});
    expect(landed()).toHaveLength(first);
    await worker.retryVideo(row()!);
    expect(landed()).toHaveLength(first+1);
    expect(landed().at(-1)).toMatchObject(way==='chat'
      ? {session_name:'next',text:'For the first agent',expected_session_generation:'two',expected_chat:{thread_id:'t1',generation:'two'}}
      : {thread_id:'t1',input:'For the first agent',operator_video_target:'target-B'});
    if (first) expect(landed()[1].optimistic_id).not.toBe(landed()[0].optimistic_id);
    expect(row()).toBeUndefined();
    expect(store.snapshot().entries.filter(e=>e.kind==='video')).toEqual([]);
  } finally {j.cleanup();}
});

test.each([['thread','chat'],['chat','thread']])('the same agent gets a video without a further tap when its %s became the %s',async(from,to)=>{
  const j=await connect(sessions);
  try {
    const {worker,control,frames,row}=setup(j);
    snapshot(j,chats,ready);
    const show=(way:string)=>{ control.chat=way==='chat' ? lead : undefined; control.lead=way==='chat' ? undefined : lead; };
    show(from);
    const offer=(await worker.videoOffer(from==='chat' ? inThread : {threadId:'t1'}))!;
    show(to); control.assignment='target-after';
    // Its draft went along, so it is sent from the other composer.
    await worker.sendVideo({uri,file,offer},'Same agent',jest.fn(),undefined,to==='chat' ? inThread : {threadId:'t1'});
    expect(row()).toBeUndefined();
    expect([...frames('send'),...frames('thread_ledger.thread.append.v2')]).toEqual([expect.objectContaining(to==='chat'
      ? {text:'Same agent',expected_chat} : {thread_id:'t1',input:'Same agent',operator_video_target:'target-after'})]);
  } finally {j.cleanup();}
});

test('a thread that names nobody for a moment keeps its video, and Retry sends it once the same agent is back',async()=>{
  const j=await connect(sessions);
  try {
    const {worker,control,frames,row}=setup(j);
    snapshot(j,chats,ready); control.chat=lead;
    const offer=(await worker.videoOffer(inThread))!;
    control.chat=undefined; control.assignment='';
    await worker.sendVideo({uri,file,offer},'Later',jest.fn(),undefined,inThread);
    expect(row()).toMatchObject({error:'chat_agent_unknown',target:{thread:'t1',generation:'one'}});
    expect(frames('chat_video.begin')).toHaveLength(0);
    control.chat=lead;
    await worker.retryVideo(row()!);
    expect(row()).toBeUndefined();
    expect(frames('send')).toEqual([expect.objectContaining({text:'Later',expected_chat})]);
  } finally {j.cleanup();}
});

test('a waiting video is listed in its own thread or chat only',async()=>{
  const j=await connect(sessions);
  try {
    const {worker}=setup(j);
    const direct={kind:'agent' as const,id:agent.stream_id,host:'hostb',session:'agent',generation:'one'};
    const places=[inThread,{threadId:'t1'},{streamId:'hostb:next',thread:'t1'},{streamId:agent.stream_id},{streamId:agent.stream_id,thread:'t2'},{threadId:'t2'}];
    const seen=(target:unknown)=>places.map(where=>worker.waitsIn({target} as Parameters<typeof worker.waitsIn>[0],where));
    expect(seen({...direct,thread:'t1'})).toEqual([true,true,true,false,false,false]);
    expect(seen({kind:'thread',id:'t1',assignment:'target-A'})).toEqual([true,true,true,false,false,false]);
    expect(seen(direct)).toEqual([false,false,false,true,false,false]);
  } finally {j.cleanup();}
});

test('a video written in an agent’s direct chat belongs to the thread its draft moved to',async()=>{
  const j=await connect(sessions);
  try {
    const {worker,control,frames,row}=setup(j);
    snapshot(j,chats,ready); control.chat=lead;
    const offer=(await worker.videoOffer({streamId:agent.stream_id}))!;
    expect(offer.target).not.toHaveProperty('thread');
    await worker.sendVideo({uri,file,offer},'Moved',jest.fn(),undefined,inThread);
    expect(frames('send')).toEqual([expect.objectContaining({text:'Moved',expected_chat})]);
    await worker.sendVideo({uri,file,offer:{...offer,target:{...offer.target,thread:'t2'} as typeof offer.target}},'Elsewhere',jest.fn(),undefined,inThread);
    expect(frames('send')).toHaveLength(1);
    expect(row()).toBeUndefined();
  } finally {j.cleanup();}
});

// One record from Send until it has arrived or is deleted.
const appendV2='thread_ledger.thread.append.v2', statusV2='thread_ledger.thread.append.status.v2';
const ways=['chat','thread'] as const;
type Way=typeof ways[number];
const composerOf=(way:Way)=>way==='chat' ? inThread : {threadId:'t1'};
function thread(j:Journey) {
  const kit=setup(j), {control,frames,worker,store}=kit;
  const leads=(way:Way,who:typeof lead,assignment:string)=>{
    control.assignment=assignment; control.chat=way==='chat' ? who : undefined; control.lead=way==='chat' ? undefined : who;
  };
  const landed=()=>[...frames('send'),...frames(appendV2)];
  const videos=()=>store.snapshot().entries.filter(e=>e.kind==='video');
  const send=async(way:Way,words='Words')=>worker.sendVideo({uri,file,offer:(await worker.videoOffer(composerOf(way)))!},words,jest.fn(),undefined,composerOf(way));
  snapshot(j,chats,[...ready,next]);
  return {...kit,leads,landed,videos,send};
}
/** As long as the phone waits for an answer, on a connection that stays up. */
function unanswered(j:Journey) {
  for (let i=0;i<3;i++) { jest.advanceTimersByTime(10_000); j.socket.message({type:'pong'}); }
}
/** The answer to the first write never comes. */
async function lostAnswer(j:Journey, kit:ReturnType<typeof thread>, way:Way) {
  kit.control.drop=true; kit.control.append='lost';
  const sending=kit.send(way);
  await flush();
  expect(kit.landed()).toHaveLength(1);
  unanswered(j);
  await sending;
  kit.control.drop=false; kit.control.append='saved';
}

test.each(ways)('a refused video goes to the next agent as the same row with a new pair: %s',async way=>{
  const j=await connect(sessions);
  try {
    const kit=thread(j), {control,worker,row,landed,videos,leads,frames}=kit;
    leads(way,lead,'target-A');
    control.stale=true; control.append='thread_revision_conflict';
    const sending=kit.send(way);
    await sending;
    if (way==='thread') { leads(way,nextLead,'target-B'); await worker.retryVideo(row()!); }
    const before=row()!;
    expect(before).toMatchObject({error:'chat_agent_changed',attempt:{request:before.id,state:'refused'}});
    leads(way,nextLead,'target-B'); control.stale=false; control.append='lost'; control.drop=true;
    const again=worker.retryVideo(before);
    await flush();
    const pair=row()!.attempt!.request;
    expect(pair).not.toBe(before.id);
    expect(row()).toMatchObject({id:before.id,createdAt:before.createdAt,attempt:{state:'sent'}});
    expect(videos()).toHaveLength(1);
    expect(frames('chat_video.begin')).toHaveLength(2);
    expect(landed().map(f=>f.request_id)).toEqual([before.id,pair]);
    if (way==='chat') expect(landed()[1].optimistic_id).toBe('video-'+pair.slice('send-video-'.length));
    // The late answer to the first attempt changes nothing.
    j.socket.message({type:'send.result',request_id:before.id,to_stream_id:agent.stream_id,delivery:'landed'});
    await flush();
    expect(row()).toMatchObject({attempt:{request:pair,state:'sent'}});
    unanswered(j);
    await again;
  } finally {j.cleanup();}
});

test.each(ways.flatMap(way=>['before the claim','between claim and write'].map(when=>[way,when] as const)))(
  'Cancel before the frame leaves sends nothing and leaves no row: %s, %s',async(way,when)=>{
  const j=await connect(sessions);
  try {
    const kit=thread(j), {control,worker,store,row,landed,videos,leads}=kit;
    leads(way,lead,'target-A');
    const update=store.update.bind(store);
    let tap:Promise<void>|undefined;
    const spy=jest.spyOn(store,'update').mockImplementation(async(id,change)=>{
      const state=(e:{kind:string;attempt?:{state?:string}})=>e.attempt?.state;
      let claims=false;
      const probe=update(id,e=>{
        const to=change(e);
        claims=e.kind==='video' && state(to as never)==='sent' && state(e as never)!=='sent';
        if (claims && when==='before the claim' && !tap) { tap=worker.cancelVideo(row()!); return change(e); }
        return to;
      });
      const saved=await probe;
      if (claims && !tap) tap=worker.cancelVideo(row()!);
      return saved;
    });
    try { await kit.send(way); } finally { spy.mockRestore(); }
    expect(tap).toBeDefined();
    await tap; await flush();
    expect(landed()).toHaveLength(0);
    expect(videos()).toEqual([]);
    expect(store.snapshot().threadIntents).toEqual([]);
    void control;
  } finally {j.cleanup();}
});

test.each(ways)('Cancel while a refused video is on its way to the next agent sends nothing more: %s',async way=>{
  const j=await connect(sessions);
  try {
    const kit=thread(j), {control,worker,row,landed,videos,leads,frames}=kit;
    leads(way,lead,'target-A');
    control.stale=true; control.append='thread_revision_conflict';
    await kit.send(way);
    leads(way,nextLead,'target-B');
    if (way==='thread') await worker.retryVideo(row()!);
    expect(row()).toMatchObject({error:'chat_agent_changed'});
    control.stale=false; control.append='saved'; control.hold=true;
    const retry=worker.retryVideo(row()!);
    await flush();
    expect(frames('chat_video.append').length).toBe(3);
    await worker.cancelVideo(row()!);
    const f=frames('chat_video.append')[2];
    control.hold=false;
    j.socket.message({type:f.type+'.ok',request_id:f.request_id,video_id:movie.upload_id,next_offset:524288});
    await retry; await flush();
    expect(landed()).toHaveLength(1);
    expect(videos()).toEqual([]);
  } finally {j.cleanup();}
});

test('Cancel during the two reads before a thread append sends nothing',async()=>{
  const j=await connect(sessions);
  try {
    const kit=thread(j), {worker,row,landed,videos,leads}=kit;
    leads('thread',lead,'target-A');
    let tap:Promise<void>|undefined;
    const send=j.socket.send.bind(j.socket);
    j.socket.send=raw=>{
      if (row()?.attempt?.state==='sent' && JSON.parse(raw).type==='thread_ledger.thread.show' && !tap) tap=worker.cancelVideo(row()!);
      send(raw);
    };
    await kit.send('thread');
    expect(tap).toBeDefined();
    await tap;
    expect(landed()).toHaveLength(0);
    expect(videos()).toEqual([]);
  } finally {j.cleanup();}
});

test.each(['refused','arrived','no answer'])('a Cancel that comes after the frame is remembered: %s',async answer=>{
  const j=await connect(sessions);
  try {
    const kit=thread(j), {control,worker,row,landed,videos,leads,frames}=kit;
    leads('chat',lead,'target-A');
    control.drop=true;
    const sending=kit.send('chat');
    await flush();
    await worker.cancelVideo(row()!);
    expect(landed()).toHaveLength(1);
    const f=frames('send')[0];
    if (answer==='no answer') unanswered(j);
    else j.socket.message({type:'send.result',request_id:f.request_id,to_stream_id:agent.stream_id,delivery:answer==='arrived' ? 'landed' : 'not_landed',reason:'chat_video_away'});
    await sending;
    expect(videos()).toEqual([]);
    expect(landed()).toHaveLength(1);
  } finally {j.cleanup();}
});

test('a write that fails before the socket puts the attempt back to what it was',async()=>{
  const j=await connect(sessions);
  try {
    const kit=thread(j), {control,worker,row,landed,leads}=kit;
    leads('thread',lead,'target-A');
    const send=j.socket.send.bind(j.socket);
    // The thread names another assignment in the read after the claim.
    j.socket.send=raw=>{ if (row()?.attempt?.state==='sent') control.assignment='target-B'; send(raw); };
    await kit.send('thread');
    expect(landed()).toHaveLength(0);
    expect(row()?.attempt).toBeUndefined();
    expect(row()?.dispatched).toBeUndefined();
    await worker.retryVideo(row()!);
    expect(landed()).toEqual([expect.objectContaining({operator_video_target:'target-B'})]);
  } finally {j.cleanup();}
});

test.each(ways)('a lost answer is no proof while the first agent can still get it: %s',async way=>{
  const j=await connect(sessions);
  try {
    const kit=thread(j), {control,worker,row,landed,leads,videos}=kit;
    leads(way,lead,'target-A');
    await lostAnswer(j,kit,way);
    // The thread goes on to another agent. In an agent's own chat the first frame can still be on its way.
    if (way==='chat') leads(way,nextLead,'target-B');
    else control.assignment='';
    await worker.retryVideo(row()!);
    await worker.retryVideo(row()!);
    expect(landed()).toHaveLength(1);
    expect(row()).toMatchObject({error:'video_unconfirmed',attempt:{state:'sent'}});
    // Back at the first agent the same frame goes again, with the same pair.
    leads(way,lead,'target-A');
    await worker.retryVideo(row()!);
    expect(landed()).toHaveLength(2);
    expect(landed()[1]).toEqual(landed()[0]);
    expect(videos()).toEqual([]);
  } finally {j.cleanup();}
});

test.each([...ways.map(way=>[way,'over']),['chat','another run'],['chat','still open'],['chat','unnamed'],['thread','status lost']] as [Way,string][])(
  'a lost answer lets another agent have it only after the first one is over: %s, %s',async(way,how)=>{
  const j=await connect(sessions);
  try {
    const kit=thread(j), {control,worker,row,landed,leads,frames}=kit;
    leads(way,lead,'target-A');
    await lostAnswer(j,kit,way);
    leads(way,nextLead,'target-B');
    control.run=how==='over' ? {session_generation:'one',status:'closed',closed_at:'2027-01-01T00:00:00Z'}
      : how==='another run' ? {session_generation:'later',status:'open'} : how==='unnamed' ? {status:'closed',closed_at:'2027-01-01T00:00:00Z'} : control.run;
    if (how==='status lost') control.status='lost';
    const read=()=>j.socket.sent.map(f=>f.type).filter(type=>['thread_ledger.thread.show','inspect_stream','send.receipt.get',statusV2].includes(type));
    const from=read().length, retry=worker.retryVideo(row()!);
    if (how==='status lost') { await flush(); unanswered(j); }
    await retry;
    expect(read().slice(from,from+(way==='chat' ? 3 : 2))).toEqual(way==='chat' ? ['thread_ledger.thread.show','inspect_stream','send.receipt.get'] : ['thread_ledger.thread.show',statusV2]);
    const proven=how==='over' || how==='another run';
    expect(landed()).toHaveLength(1);
    expect(row()).toMatchObject({error:proven ? 'chat_agent_changed' : 'video_unconfirmed'});
    const again=worker.retryVideo(row()!);
    if (how==='status lost') { await flush(); unanswered(j); }
    await again;
    expect(landed()).toHaveLength(proven ? 2 : 1);
    if (!proven) return;
    expect(row()).toBeUndefined();
    expect(landed()[1].request_id).not.toBe(landed()[0].request_id);
    expect(frames('chat_video.begin')).toHaveLength(2);
  } finally {j.cleanup();}
});

test.each(['first lost, second refused','first refused, second lost'])('a second write of the same pair is never settled by a refusal: %s',async order=>{
  const first=await connect(sessions);
  try {
    const kit=thread(first), {control,worker,row,landed,leads}=kit;
    leads('chat',lead,'target-A');
    const refuse=async(run:()=>Promise<unknown>)=>{ control.refuse=true; await run(); control.refuse=false; };
    if (order.startsWith('first lost')) { await lostAnswer(first,kit,'chat'); await refuse(()=>worker.retryVideo(row()!)); }
    else {
      await refuse(()=>kit.send('chat'));
      expect(row()).toMatchObject({attempt:{state:'refused'}});
      control.drop=true; control.receipt='not_landed';
      const again=worker.retryVideo(row()!);
      await flush();
      first.socket.close();
      await again;
    }
    expect(landed()).toHaveLength(2);
    expect(landed()[1].request_id).toBe(landed()[0].request_id);
    expect(row()).toMatchObject({attempt:{state:'resent'}});
  } finally {first.cleanup();}
  const after=await connect(sessions);
  try {
    const {control,worker,row,landed,leads}=thread(after);
    await flush();
    // The receipt still shows the first answer, and the run of the first agent goes on.
    control.receipt='not_landed';
    leads('chat',nextLead,'target-B');
    expect(row()).toMatchObject({attempt:{state:'resent'}});
    await worker.retryVideo(row()!);
    await worker.retryVideo(row()!);
    expect(landed()).toHaveLength(0);
    expect(row()).toMatchObject({error:'video_unconfirmed',attempt:{state:'resent'}});
    await worker.cancelVideo(row()!);
    expect(row()).toBeUndefined();
  } finally {after.cleanup();}
});

test('a video that did not land at one agent starts at the next with both numbers new',async()=>{
  const j=await connect(sessions);
  try {
    const kit=thread(j), {control,worker,row,frames,leads}=kit;
    leads('chat',lead,'target-A');
    await lostAnswer(j,kit,'chat');
    control.receipt='not_landed';
    leads('chat',nextLead,'target-B');
    await worker.retryVideo(row()!);
    expect(row()).toMatchObject({error:'chat_agent_changed'});
    await worker.retryVideo(row()!);
    const [one,two]=frames('send');
    expect(two).toMatchObject({session_name:'next'});
    expect([two.request_id,two.optimistic_id]).not.toEqual(expect.arrayContaining([one.request_id]));
    expect(two.optimistic_id).not.toBe(one.optimistic_id);
  } finally {j.cleanup();}
});

test('Retry after a lost answer finds what the thread saved and sends nothing',async()=>{
  const j=await connect(sessions);
  let request='';
  try {
    const kit=thread(j), {control,worker,row,store,landed,leads}=kit;
    leads('thread',lead,'target-A');
    await lostAnswer(j,kit,'thread');
    request=row()!.id;
    const film=()=>[...mockDisk.keys()].filter(path=>path.includes(request) && path.endsWith('video.asset'));
    expect(film()).toHaveLength(1);
    control.status='saved';
    await worker.retryVideo(row()!);
    expect(landed()).toHaveLength(1);
    expect(row()).toBeUndefined();
    expect(film()).toHaveLength(0);
    expect(store.snapshot().threadIntents).toEqual([expect.objectContaining({state:'saved',dispatchId:'dispatch-1',transportStarted:true,
      intent:expect.objectContaining({threadId:'t1',requestId:request,input:'Words',attachments:[expect.objectContaining({key:movie.key})]})})]);
    expect(store.unsent().messages).toBe(false);
  } finally {j.cleanup();}
  const after=await connect(sessions);
  try {
    const {store,landed,videos}=thread(after);
    await flush();
    expect(videos()).toEqual([]);
    expect(store.snapshot().threadIntents).toHaveLength(1);
    // Answered and dropped mean what they mean for a text.
    await store.recordThreadDelivery(request,'t1','dropped','dispatch-1');
    await store.recordThreadDelivery(request,'t1','saved','dispatch-1');
    expect(store.snapshot().threadIntents).toEqual([expect.objectContaining({state:'dropped'})]);
    await expect(store.recordThreadDelivery(request,'t1','answered','dispatch-2')).rejects.toThrow();
    expect(landed()).toHaveLength(0);
  } finally {after.cleanup();}
});

test.each(ways)('a stop after any write leaves one row, and one tap sends once: %s',async way=>{
  const disks:Map<string,Buffer>[]=[], arrived=(disk:Map<string,Buffer>)=>[...disk].some(([path,data])=>path.endsWith('manifest.json') && JSON.parse(String(data)).removed);
  const j=await connect(sessions);
  try {
    const kit=thread(j), {control,worker,row,leads}=kit;
    leads(way,lead,'target-A');
    const fs=require('expo-file-system/legacy'), write=fs.writeAsStringAsync.getMockImplementation();
    fs.writeAsStringAsync.mockImplementation(async(...args:unknown[])=>{ await write(...args); if (row()) disks.push(new Map(mockDisk)); });
    try {
      control.stale=true; control.append='thread_revision_conflict';
      await kit.send(way);
      leads(way,nextLead,'target-B');
      if (way==='thread') await worker.retryVideo(row()!);
      control.stale=false; control.append='saved';
      await worker.retryVideo(row()!);
    } finally { fs.writeAsStringAsync.mockImplementation(write); }
  } finally {j.cleanup();}
  expect(disks.length).toBeGreaterThan(5);
  for (const disk of disks) {
    mockDisk.clear();
    for (const [path,data] of disk) mockDisk.set(path,data);
    const k=await connect(sessions);
    try {
      const {control,worker,row,landed,leads,videos,store}=thread(k);
      leads(way,nextLead,'target-B');
      control.run={session_generation:'one',status:'closed',closed_at:'2027-01-01T00:00:00Z'};
      await flush();
      expect(landed()).toHaveLength(0);
      const turns=store.snapshot().threadIntents.length;
      expect(videos().length+turns).toBe(arrived(disk) ? 0 : 1);
      if (turns || arrived(disk)) continue;
      await worker.retryVideo(row()!);
      if (row()) { expect(row()).toMatchObject({error:'chat_agent_changed'}); expect(landed()).toHaveLength(0); await worker.retryVideo(row()!); }
      expect(landed()).toHaveLength(1);
      expect(videos()).toEqual([]);
    } finally {k.cleanup();}
  }
});

test('a stop between the receipt and the removal of its film leaves no film',async()=>{
  const films=()=>[...mockDisk.keys()].filter(path=>path.endsWith('/video.asset'));
  let cut:Map<string,Buffer>|undefined;
  const j=await connect(sessions);
  try {
    const kit=thread(j), fs=require('expo-file-system/legacy'), remove=fs.deleteAsync.getMockImplementation();
    kit.leads('thread',lead,'target-A');
    fs.deleteAsync.mockImplementation(async(path:string,...args:unknown[])=>{ if (path.endsWith('/video.asset')) cut=new Map(mockDisk); return remove(path,...args); });
    try { await kit.send('thread'); } finally { fs.deleteAsync.mockImplementation(remove); }
  } finally {j.cleanup();}
  mockDisk.clear();
  for (const [path,data] of cut!) mockDisk.set(path,data);
  expect(films()).toHaveLength(1);
  const k=await connect(sessions);
  try {
    const {store,videos,landed}=thread(k);
    await flush();
    expect(store.snapshot().threadIntents).toMatchObject([{state:'saved'}]);
    expect([...videos(),...landed(),...films()]).toEqual([]);
  } finally {k.cleanup();}
});

test('an older app skips a new waiting video of a thread, and what it left behind is read safely',async()=>{
  const j=await connect(sessions);
  let id='', folder='';
  const manifest=()=>JSON.parse(String(mockDisk.get(folder+'manifest.json')));
  try {
    const kit=thread(j);
    kit.leads('thread',lead,'target-A');
    await lostAnswer(j,kit,'thread');
    id=kit.row()!.id;
    folder=[...mockDisk.keys()].find(path=>path.includes(id) && path.endsWith('manifest.json'))!.replace('manifest.json','');
    expect(manifest()).toMatchObject({kind:'registered_video',target:{kind:'thread'},attempt:{state:'sent'}});
  } finally {j.cleanup();}
  // As 90107 wrote it: with its intent the thread has taken it over, without it nothing was written.
  const {attempt:_,...old}=manifest(), scopeDir=folder.slice(0,folder.slice(0,-1).lastIndexOf('/')+1);
  for (const given of [true,false]) {
    mockDisk.set(folder+'manifest.json',Buffer.from(JSON.stringify({...old,kind:'video'})));
    const left='thread-intent-'+id;
    if (given) mockDisk.set(scopeDir+left+'/manifest.json',Buffer.from(JSON.stringify({kind:'thread_intent',id:left,scopeHash:old.scopeHash,createdAt:1,
      intent:{protocol:'composite_v2',threadId:'t1',requestId:id,input:'Words',attachments:[movie],operator_video_target:'target-A',draftRevision:old.draftRevision}})));
    const k=await connect(sessions);
    try {
      const {row,store,landed}=thread(k);
      await flush();
      expect(landed()).toHaveLength(0);
      if (!given) { expect(row()).toMatchObject({id}); expect(row()?.attempt).toBeUndefined(); continue; }
      expect(row()).toBeUndefined();
      expect(store.snapshot().threadIntents).toHaveLength(1);
      await store.remove(left);
      expect(store.snapshot().threadIntents).toEqual([]);
      expect([...mockDisk.keys()].some(path=>path.includes(left))).toBe(false);
    } finally {k.cleanup();}
  }
});
