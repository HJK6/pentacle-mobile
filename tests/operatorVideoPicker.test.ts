import { ImageFileRefusedError, captureImageFromCamera, pickImagesFromLibrary } from '../src/services/imageCapture';
import { uploadStagedAttachments } from '../src/services/attachmentUpload';
import * as tracks from '../src/services/videoTracks';
import * as fs from 'expo-file-system/legacy';
import { Alert } from 'react-native';
import { launchCameraAsync, launchImageLibraryAsync } from 'expo-image-picker';

jest.mock('expo-image-picker', () => ({
  launchCameraAsync:jest.fn(), requestCameraPermissionsAsync:async () => ({granted:true}),
  launchImageLibraryAsync:jest.fn(), requestMediaLibraryPermissionsAsync:async () => ({granted:true}),
  VideoExportPreset:{Passthrough:0,H264_1920x1080:7},UIImagePickerPreferredAssetRepresentationMode:{Current:'current'},
}));
jest.mock('expo-file-system/legacy',()=>({__esModule:true,EncodingType:{Base64:'base64'},readAsStringAsync:async(_:string,o:{position:number,length:number})=>mockSample.subarray(o.position,o.position+o.length).toString('base64'), getInfoAsync:async()=>({exists:true,size:mockLength}),deleteAsync:async()=>undefined}));
jest.mock('expo-image-manipulator',()=>({}));
jest.mock('../src/services/pentacleStream',()=>({}));
const mockSave=jest.fn(), mockAllowed=jest.fn(async (_writeOnly:boolean)=>({granted:true}));
const mockConvert=jest.fn(async (uri:string)=>({uri,width:1,height:1}));
jest.mock('../modules/pentacle-video-export',()=>({videoExportModule:()=>({convert:(uri:string)=>mockConvert(uri)})}));
jest.mock('expo-media-library',()=>({requestPermissionsAsync:(writeOnly:boolean)=>mockAllowed(writeOnly),saveToLibraryAsync:async(uri:string)=>mockSave(uri)}));
const choose = (assets:unknown[]) => (launchImageLibraryAsync as jest.Mock).mockResolvedValueOnce({assets});
const clip={uri:'file:///pick.mov',fileName:'pick.mov',duration:24500,type:'video',mimeType:'video/quicktime',fileSize:1};
const offer={scope:'account',socket:1,epoch:1,maxBytes:320000000,target:{kind:'thread' as const,id:'t1',assignment:'a'}};

test('only an eligible library selection offers video and uses actual exported size',async()=>{
  choose([clip]);
  const selected=await pickImagesFromLibrary(5,offer);
  expect(launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({mediaTypes:['images','videos'],videoExportPreset:7,preferredAssetRepresentationMode:'current'}));
  expect(selected[0].video).toEqual({offer,uri:clip.uri,file:{bytes:mockLength,name:'pick.mov',durationMs:24500}});
  await expect(uploadStagedAttachments(selected)).rejects.toThrow('one video');
  choose([clip]);
  mockLength=200000001;
  await expect(pickImagesFromLibrary(5,{...offer,maxBytes:200000000})).rejects.toThrow('This video is 201 MB. A video can be up to 200 MB.');
  choose([clip]);
  await expect(pickImagesFromLibrary(5)).rejects.toThrow();
  expect(launchImageLibraryAsync).toHaveBeenLastCalledWith(expect.objectContaining({mediaTypes:['images']}));
});

test('mixed and multiple videos are refused before truncation or photo processing',async()=>{
  for (const assets of [[clip,clip],[{type:'image'},clip]]) {
    choose(assets);
    await expect(pickImagesFromLibrary(1,offer)).rejects.toThrow('one video');
  }
});

function box(name:string,...body:Buffer[]) {
  const header=Buffer.alloc(8);
  header.write(name,4);
  header.writeUInt32BE(8+body.reduce((total,b)=>total+b.length,0));
  return Buffer.concat([header,...body]);
}
function example(video:string,...audio:string[]) {
  const track=(handler:string,codec:string)=>box('trak',box('mdia',
    box('hdlr',Buffer.alloc(8),Buffer.from(handler)),box('minf',box('stbl',
      box('stsd',Buffer.from([0,0,0,0,0,0,0,1]),box(codec))))));
  return Buffer.concat([box('ftyp',Buffer.from('isom')), box('mdat',Buffer.alloc(16384)),
    box('moov',track('vide',video),...audio.map(codec=>track('soun',codec)))]);
}
let mockSample=example('avc1','mp4a');
let mockLength=mockSample.length;
test('a renamed movie with an unsupported picture or sound track fails before upload',async()=>{
  for (const sample of [example('vp09'),example('avc1','ac-3'),Buffer.alloc(64)]) {
    mockSample=sample; mockLength=sample.length;
    choose([clip]);
    await expect(pickImagesFromLibrary(5,offer)).rejects.toThrow('This video cannot be played in chat. Try another video.');
  }
  mockSample=example('hvc1'); mockLength=mockSample.length;
  choose([clip]);
  await expect(pickImagesFromLibrary(5,offer)).resolves.toHaveLength(1);
});

test.each([['mp4a'], ['apac','mp4a'], ['mp4a','apac']])('accepts an exported MP4 with stereo AAC and optional spatial audio (%s)',async(...audio)=>{
  mockSample=example('avc1',...audio);
  mockLength=mockSample.length;
  const exported={...clip,uri:'file:///cache/export.mp4',fileName:'camera.mp4',mimeType:'video/mp4',fileSize:300000000};
  choose([exported]);
  const [picked]=await pickImagesFromLibrary(5,{...offer,maxBytes:200000000});
  expect(picked.video).toEqual({offer:{...offer,maxBytes:200000000},uri:exported.uri,
    file:{name:'camera.mp4',bytes:mockLength,durationMs:24500}});
});

test('spatial audio alone is refused, as is an incompatible export',async()=>{
  mockSample=example('avc1','apac');
  mockLength=mockSample.length;
  choose([clip]);
  await expect(pickImagesFromLibrary(5,offer)).rejects.toThrow('Try another video.');
  for (const code of ['ERR_UNSUPPORTED_VIDEO_EXPORT_PRESET','ERR_FAILED_TO_TRANSCODE_VIDEO']) {
    (launchImageLibraryAsync as jest.Mock).mockRejectedValueOnce({code});
    await expect(pickImagesFromLibrary(5,offer)).rejects.toThrow('Try another video.');
  }
});

test.each(['ERR_FAILED_TO_PICK_VIDEO','ERR_FAILED_TO_READ_VIDEO','ERR_FAILED_TO_READ_VIDEO_SIZE',
  'ENOSPC','provider_unavailable'])('passes %s to the library failure handler',async code=>{
  const error=Object.assign(new Error('picker failed'),{code});
  (launchImageLibraryAsync as jest.Mock).mockRejectedValueOnce(error);
  await expect(pickImagesFromLibrary(1,offer)).rejects.toBe(error);
});

test('an unavailable export is not a format refusal',async()=>{
  for (const info of [{exists:false},{exists:true,isDirectory:true},{exists:true,isDirectory:false,size:0}]) {
    const stat=jest.spyOn(fs,'getInfoAsync').mockResolvedValueOnce(info as fs.FileInfo);
    try {
      choose([clip]);
      const result=pickImagesFromLibrary(1,offer);
      await expect(result).rejects.toThrow();
      await expect(result).rejects.not.toBeInstanceOf(ImageFileRefusedError);
    } finally { stat.mockRestore(); }
  }
});

test('a failed range read reaches the library failure handler',async()=>{
  mockSample=example('avc1','mp4a');
  mockLength=mockSample.length;
  const error=new Error('read interrupted');
  const read=jest.spyOn(fs,'readAsStringAsync').mockRejectedValueOnce(error);
  try {
    choose([clip]);
    await expect(pickImagesFromLibrary(1,offer)).rejects.toBe(error);
  } finally { read.mockRestore(); }
});

test('an unexpected validator error cannot supply visible text',async()=>{
  const error=new Error('This video is unavailable');
  const check=jest.spyOn(tracks,'checkVideoTracks').mockRejectedValueOnce(error);
  try {
    choose([clip]);
    await expect(pickImagesFromLibrary(1,offer)).rejects.toBe(error);
  } finally { check.mockRestore(); }
});

test('the camera records only while video is offered and checks the recording like a library video',async()=>{
  const record = (asset:unknown) => (launchCameraAsync as jest.Mock).mockResolvedValueOnce({assets:[asset]});
  mockSample=example('hvc1','mp4a'); mockLength=mockSample.length;
  record(clip);
  await expect(captureImageFromCamera(offer)).resolves.toMatchObject({bytes:mockLength,
    video:{offer,uri:clip.uri,file:{bytes:mockLength,name:'recording.mp4',durationMs:24500}}});
  expect(mockConvert).toHaveBeenCalledWith(clip.uri);
  expect(launchCameraAsync).toHaveBeenLastCalledWith({mediaTypes:['images','videos'],quality:0.9});
  record({uri:'file:///shot.jpg',type:'image',width:4,height:3});
  const photo=await captureImageFromCamera(offer);
  expect(photo).toMatchObject({uri:'file:///shot.jpg',mimeType:'image/jpeg'});
  expect(photo?.video).toBeUndefined();
  record(clip);
  mockLength=200000001;
  await expect(captureImageFromCamera({...offer,maxBytes:200000000})).rejects.toThrow('This video is 201 MB. A video can be up to 200 MB.');
  mockSample=example('vp09'); mockLength=mockSample.length;
  record(clip);
  await expect(captureImageFromCamera(offer)).rejects.toThrow('This video cannot be played in chat. Try another video.');
  record(clip);
  await expect(captureImageFromCamera()).rejects.toThrow('one video');
  expect(launchCameraAsync).toHaveBeenLastCalledWith({mediaTypes:['images'],quality:0.9});
});

describe('a recording is in Photos before anything can refuse it', () => {
  const alert=jest.spyOn(Alert,'alert').mockImplementation(()=>undefined);
  const record = (asset:unknown) => (launchCameraAsync as jest.Mock).mockResolvedValueOnce({assets:[asset]});
  beforeEach(()=>{ mockSave.mockReset(); mockConvert.mockClear(); alert.mockClear(); mockSample=example('hvc1','mp4a'); mockLength=mockSample.length; });
  afterAll(()=>alert.mockRestore());

  test('it is saved once, also when it is too large to send, and a photo is not',async()=>{
    record(clip);
    await expect(captureImageFromCamera(offer)).resolves.toMatchObject({video:{uri:clip.uri}});
    expect(mockAllowed).toHaveBeenLastCalledWith(true);
    expect(mockSave.mock.calls).toEqual([[clip.uri]]);
    record(clip);
    mockLength=200000001;
    await expect(captureImageFromCamera({...offer,maxBytes:200000000})).rejects.toThrow('This video is 201 MB.');
    expect(mockSave).toHaveBeenCalledTimes(2);
    record({uri:'file:///shot.jpg',type:'image',width:4,height:3});
    await captureImageFromCamera(offer);
    expect(mockSave).toHaveBeenCalledTimes(2);
    expect(alert).not.toHaveBeenCalled();
  });

  test.each(['denied','failed'])('when saving is %s it still attaches and says so',async how=>{
    if (how==='denied') mockAllowed.mockResolvedValueOnce({granted:false});
    else mockSave.mockImplementationOnce(()=>{ throw new Error('no room'); });
    record(clip);
    await expect(captureImageFromCamera(offer)).resolves.toMatchObject({video:{uri:clip.uri}});
    expect(alert).toHaveBeenCalledWith('Recording not saved','This recording could not be saved to Photos. Check photo access in Settings.');
  });

  test('it is converted like a film from the library, and only after Photos has the original',async()=>{
    const order:string[]=[];
    mockSave.mockImplementationOnce(()=>{ order.push('photos'); });
    mockConvert.mockImplementationOnce(async (uri:string)=>{ order.push('convert '+uri); return {uri:'file:///cache/recording-1.mp4',width:1080,height:1920}; });
    record({...clip,fileName:null,width:2160,height:3840});
    await expect(captureImageFromCamera(offer)).resolves.toMatchObject({uri:'file:///cache/recording-1.mp4',mimeType:'video/mp4',width:1080,height:1920,
      video:{uri:'file:///cache/recording-1.mp4',file:{name:'recording.mp4',durationMs:24500}}});
    expect(order).toEqual(['photos','convert file:///pick.mov']);
  });

  test('with neither Photos nor the conversion the original is attached, so nothing is lost',async()=>{
    mockAllowed.mockResolvedValueOnce({granted:false});
    mockConvert.mockRejectedValueOnce(new Error('unreadable'));
    record(clip);
    await expect(captureImageFromCamera(offer)).resolves.toMatchObject({uri:clip.uri,video:{uri:clip.uri}});
    expect(alert).toHaveBeenCalledTimes(1);
  });

  test('a recording that cannot be converted stays in Photos and is refused with the known words',async()=>{
    mockConvert.mockRejectedValueOnce(new Error('unreadable'));
    record(clip);
    await expect(captureImageFromCamera(offer)).rejects.toThrow('This video cannot be played in chat. Try another video.');
    expect(mockSave.mock.calls).toEqual([[clip.uri]]);
    expect(alert).not.toHaveBeenCalled();
  });
});
test.each(['large','saved then export fails','export cannot be read','cancel','success'])('our own files of a recording go when nobody needs them: %s',async action=>{
  const cached='file:///cache/recording-id.mp4';
  const del=jest.spyOn(fs,'deleteAsync').mockResolvedValue(undefined);
  const order:string[]=[];
  mockSave.mockClear();
  mockConvert.mockClear();
  mockSample=example('hvc1','mp4a'); mockLength=action==='large'?200000001:mockSample.length;
  (launchCameraAsync as jest.Mock).mockResolvedValueOnce(action==='cancel'?{canceled:true}:{assets:[clip]});
  try {
    if (action==='cancel') {
      expect(await captureImageFromCamera(offer)).toBeNull();
      expect(mockSave).not.toHaveBeenCalled(); expect(mockConvert).not.toHaveBeenCalled(); return;
    }
    let saved=false;
    mockSave.mockImplementationOnce(async (uri:string)=>{await Promise.resolve(); order.push(uri);saved=true;});
    mockConvert.mockImplementationOnce(async (uri:string)=>{order.push(saved?'after save':'before save');if(action==='saved then export fails')throw new Error('could not convert');return {uri:cached,width:1920,height:1080};});
    const unread=action==='export cannot be read' && jest.spyOn(fs,'getInfoAsync').mockRejectedValueOnce(new Error('gone'));
    const call=captureImageFromCamera({...offer,maxBytes:200000000});
    if(action==='success') expect(await call).toMatchObject({uri:cached});
    else await expect(call).rejects.toThrow(action==='large'?'201 MB':unread?'gone':'cannot be played');
    if (unread) unread.mockRestore();
    expect(order).toEqual([clip.uri,'after save']);
    expect(del.mock.calls.map(call=>call[0]).sort()).toEqual((action==='large' || unread ? [clip.uri,cached] : [clip.uri]).sort());
  } finally {del.mockRestore();}
});
