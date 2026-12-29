import { pickImagesFromLibrary } from '../src/services/imageCapture';
import { uploadStagedAttachments } from '../src/services/attachmentUpload';
import { launchImageLibraryAsync } from 'expo-image-picker';

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync:jest.fn(), requestMediaLibraryPermissionsAsync:async () => ({granted:true}),
  VideoExportPreset:{Passthrough:0},UIImagePickerPreferredAssetRepresentationMode:{Current:'current'},
}));
jest.mock('expo-file-system/legacy',()=>({EncodingType:{Base64:'base64'},readAsStringAsync:async(_:string,o:{position:number,length:number})=>mockSample.subarray(o.position,o.position+o.length).toString('base64'), getInfoAsync:async()=>({exists:true,size:mockLength})}));
jest.mock('expo-image-manipulator',()=>({}));
jest.mock('../src/services/pentacleStream',()=>({}));
const choose = (assets:unknown[]) => (launchImageLibraryAsync as jest.Mock).mockResolvedValueOnce({assets});
const clip={uri:'file:///pick.mov',fileName:'pick.mov',duration:24500,type:'video',mimeType:'video/quicktime',fileSize:1};
const offer={scope:'account',socket:1,epoch:1,maxBytes:320000000,target:{kind:'thread' as const,id:'t1',assignment:'a'}};

test('only an eligible library selection offers video and uses actual exported size',async()=>{
  choose([clip]);
  const selected=await pickImagesFromLibrary(5,offer);
  expect(launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({mediaTypes:['images','videos'],videoExportPreset:0}));
  expect(selected[0].video).toEqual({offer,uri:clip.uri,file:{bytes:mockLength,name:'pick.mov',durationMs:24500}});
  await expect(uploadStagedAttachments(selected)).rejects.toThrow('one video');
  choose([clip]);
  mockLength=311000001;
  await expect(pickImagesFromLibrary(5,{...offer,maxBytes:200000000})).rejects.toThrow('This video is 312 MB. A video can be up to 200 MB.');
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
function example(video:string,audio?:string) {
  const track=(handler:string,codec:string)=>box('trak',box('mdia',
    box('hdlr',Buffer.alloc(8),Buffer.from(handler)),box('minf',box('stbl',
      box('stsd',Buffer.from([0,0,0,0,0,0,0,1]),box(codec))))));
  return Buffer.concat([box('ftyp',Buffer.from('isom')), box('mdat',Buffer.alloc(16384)),
    box('moov',track('vide',video),...audio?[track('soun',audio)]:[])]);
}
let mockSample=example('avc1','mp4a');
let mockLength=mockSample.length;
test('a renamed movie with an unsupported picture or sound track fails before upload',async()=>{
  for (const sample of [example('vp09'),example('avc1','ac-3'),Buffer.alloc(64)]) {
    mockSample=sample; mockLength=sample.length;
    choose([clip]);
    await expect(pickImagesFromLibrary(5,offer)).rejects.toThrow('Send it as MP4.');
  }
  mockSample=example('hvc1'); mockLength=mockSample.length;
  choose([clip]);
  await expect(pickImagesFromLibrary(5,offer)).resolves.toHaveLength(1);
});
