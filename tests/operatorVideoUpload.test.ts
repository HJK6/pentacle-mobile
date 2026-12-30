import { checkedVideo, uploadVideo, type VideoRpc } from '../src/services/operatorVideoUpload';

const movie = require('../pentacle-chat-core/tests/fixtures/chat_video_attachment_v1.json').valid[0].attachment;
const video_id = movie.upload_id;
const file = { name: 'sample.mov', bytes: 524291, durationMs: 24000 };
const picker = { type: 'video', fileName: 'sample.mov', mimeType: 'video/quicktime', duration: 24000, uri: 'file:///picked.mov' };

test('size is measured on disk before upload with decimal units and server limits', () => {
  expect(checkedVideo(picker, file.bytes, file.bytes)).toEqual(file);
  expect(() => checkedVideo(picker, 311000001, 200000000)).toThrow('This video is 312 MB. A video can be up to 200 MB.');
  expect(() => checkedVideo(picker, 1000001, 1000000)).toThrow('This video is 2 MB. A video can be up to 1 MB.');
  for (const bad of [{type:'image'}, {fileName:'a.avi'}, {mimeType:'video/webm'}, {uri:'https://invalid.example/a.mov'}])
    expect(() => checkedVideo({...picker,...bad}, 12, 12)).toThrow('This video cannot be played in chat. Try another video.');
  expect(() => checkedVideo(picker, 0, 12)).toThrow();
});

function harness() {
  const calls: string[] = [], progress: number[] = [];
  const rpc: VideoRpc = async (verb, fields) => {
    calls.push(verb);
    if (verb === 'begin') return { state: 'receiving', video_id, next_offset: 0 };
    if (verb === 'append') return { video_id, next_offset: Number(fields.offset) + Buffer.from(String(fields.data_b64), 'base64').length };
    if (verb === 'finish') return { state: 'preparing', video_id };
    if (verb === 'get') return { state: 'ready', video_id, video: {...movie, stored:true} };
    return {};
  };
  const read = jest.fn(async (offset: number, size: number) => Buffer.alloc(size, offset % 251).toString('base64'));
  const options = {rpc, read, guard: jest.fn(), progress:(n:number) => progress.push(n)};
  return {options, calls, progress};
}

test('reads one bounded piece at a time and waits for exact raw offsets', async () => {
  const {options, calls, progress} = harness();
  const reply = options.rpc;
  let next!: () => void;
  const wait = new Promise<void>(resolve => { next = resolve; });
  const pending = uploadVideo(file, {...options, rpc:async (verb, data) => {
    if (verb === 'append' && data.offset === 0) await wait;
    return reply(verb, data);
  }});
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  expect(options.read.mock.calls).toEqual([[0,524288]]);
  expect(progress).toEqual([]);
  next();
  expect(await pending).toMatchObject({upload_id:video_id, key:movie.key});
  expect(options.read.mock.calls).toEqual([[0,524288],[524288,3]]);
  expect(calls).toEqual(['begin','append','append','finish','get']);
  expect(progress).toEqual([99,100]);
});

test.each(['wrong offset','changed ID','cancelled during read','invalid ready'])('%s stops upload without sending', async fault => {
  const {options,calls} = harness();
  const rpc = options.rpc;
  await expect(uploadVideo(file, {...options, guard() {
    if (fault === 'cancelled during read' && options.read.mock.calls.length) throw new Error('cancelled');
  }, rpc:async (verb,data) => {
    const result = await rpc(verb,data);
    if (verb === 'append' && fault === 'wrong offset') return {...result,next_offset:1};
    if (verb === 'append' && fault === 'changed ID') return {...result,video_id:'another'};
    if (verb === 'get') return {...result,video:{...movie,upload_id:'vid-'+'a'.repeat(32),key:'wrong'}};
    return result;
  }})).rejects.toThrow();
  expect(calls.at(-1)).toBe('cancel');
  if (fault !== 'invalid ready') expect(calls).not.toContain('finish');
});
