import { readVoiceRange } from './voiceUpload';
import { VIDEO_FORMAT, VideoFileRefusedError } from './operatorVideoUpload';

type Box = { type:string; start:number; end:number };
const fail = (): never => { throw new VideoFileRefusedError(VIDEO_FORMAT); };

/** Check sample descriptions before upload. Skip payloads by offset, including
 * when moov is after mdat. The service independently probes the actual streams. */
export async function checkVideoTracks(uri:string, size:number) {
  let remaining = 1024;
  const read = async (start:number,length:number,end:number) => {
    if (--remaining < 0 || start+length > end) return fail();
    const bytes = await readVoiceRange(uri,start,length);
    return new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  };
  const four = (data:DataView,offset:number) => String.fromCharCode(
    data.getUint8(offset),data.getUint8(offset+1),data.getUint8(offset+2),data.getUint8(offset+3));
  async function children({start,end}:Box, skip=0) {
    const boxes:Box[] = [];
    for (let at=start+skip; at<end;) {
      const header=await read(at,8,end);
      const n=header.getUint32(0);
      const body=at+(n===1 ? 16 : 8);
      let next=n===0 ? end : at+n;
      if (n===1) {
        const large=await read(at+8,8,end);
        next=at+large.getUint32(0)*4294967296+large.getUint32(4);
      }
      if (next<body || next>end) fail();
      boxes.push({start:body,end:next,type:four(header,4)});
      at=next;
    }
    return boxes;
  }
  const child = async (box:Box,type:string) => (await children(box)).find(b=>b.type===type) ?? fail();
  const movie=await child({start:0,end:size,type:'file'},'moov');
  let picture=false, sound=false, aac=false;
  for (const track of (await children(movie)).filter(b=>b.type==='trak')) {
    const media=await child(track,'mdia');
    const handler=await child(media,'hdlr');
    const kind=four(await read(handler.start+8,4,handler.end),0);
    if (kind !== 'vide' && kind !== 'soun') continue;
    const table=await child(await child(media,'minf'),'stbl');
    const descriptions=await child(table,'stsd');
    const count=(await read(descriptions.start+4,4,descriptions.end)).getUint32(0);
    const samples=await children(descriptions,8);
    if (!count || count!==samples.length) fail();
    if (kind==='vide') {
      if (samples.some(b=>!['avc1','avc3','hvc1','hev1'].includes(b.type))) fail();
      picture=true;
    } else {
      // A separate spatial track is optional. The service selects the AAC track.
      sound=true;
      if (samples.every(b=>b.type==='mp4a')) aac=true;
      else if (samples.some(b=>b.type!=='apac')) fail();
    }
  }
  if (!picture || (sound && !aac)) fail();
}
