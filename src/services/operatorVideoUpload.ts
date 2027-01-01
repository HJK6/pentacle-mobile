import { chatVideoAttachment, chatVideoFilename, chatVideoSizeLabel, type ChatVideo } from 'pentacle-chat-core';

export type VideoFile = { name: string; bytes: number; durationMs: number };
export type VideoTarget =
  /** `thread` is the thread whose own chat this agent has. */
  | { kind: 'agent'; id: string; host: string; session: string; generation: string; thread?: string }
  | { kind: 'home'; id: string; threadHome: boolean; protectedHome: boolean }
  | { kind: 'thread'; id: string; assignment: string; lead?: { stream_id: string; generation: string } };
/** A composer that takes videos. `thread` names the thread whose own chat the agent has. */
export type VideoDestination = { streamId: string; thread?: string } | { threadId: string };
export type VideoOffer = { target: VideoTarget; scope: string; maxBytes: number };
export type PickedVideo = { uri: string; file: VideoFile; offer: VideoOffer };
export type VideoRpc = (verb: 'begin'|'append'|'finish'|'get'|'cancel'|'limits',
  fields: Record<string, unknown>) => Promise<Record<string, unknown>>;

export const ONE_VIDEO = 'Send one video at a time, without other attachments.';
export const VIDEO_FORMAT = 'This video cannot be played in chat. Try another video.';
export class VideoFileRefusedError extends Error {}
export const videoError = (code: string) => Object.assign(new Error(code), {code});
export const videoId = (value: unknown): value is string => typeof value === 'string' && /^vid-[0-9a-f]{32}$/.test(value);

export function checkVideoSize(bytes: number, limit: number) {
  if (!Number.isSafeInteger(limit) || limit <= 0) throw videoError('operator_videos_disabled');
  if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new VideoFileRefusedError(VIDEO_FORMAT);
  if (bytes > limit) throw new VideoFileRefusedError(`This video is ${chatVideoSizeLabel(bytes)}. A video can be up to ${chatVideoSizeLabel(limit)}.`);
}

export function checkedVideo(asset: {type?:string|null; fileName?:string|null; mimeType?:string|null; duration?:number|null; uri:string},
  bytes: number, limit: number): VideoFile {
  checkVideoSize(bytes, limit);
  const name = chatVideoFilename(asset.fileName || asset.uri.split('/').pop());
  if (asset.type !== 'video' || !asset.uri.startsWith('file:///') || !/\.(mp4|mov)$/i.test(name)
    || (asset.mimeType && !/^video\/(mp4|quicktime)$/i.test(asset.mimeType))) throw new VideoFileRefusedError(VIDEO_FORMAT);
  const durationMs = Math.round(asset.duration ?? 0);
  return { name, bytes, durationMs: Number.isSafeInteger(durationMs) && durationMs > 0 ? durationMs : 0 };
}

type Upload = {
  rpc: VideoRpc;
  guard(): void;
  read(offset: number, length: number): Promise<string>;
  progress(percent: number): void;
  signal?: AbortSignal;
};

/** Only one acknowledged piece in flight. An interrupted upload is never resumed. */
export async function uploadVideo(file: VideoFile, {rpc,guard,read,progress,signal}: Upload): Promise<ChatVideo> {
  guard();
  const begin = await rpc('begin', { name:file.name, size_bytes:file.bytes });
  const video_id = begin.video_id;
  if (!videoId(video_id)) throw videoError('invalid_video_reply');
  let cancelled = false;
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    void rpc('cancel', {video_id}).catch(() => undefined);
  };
  signal?.addEventListener('abort', cancel);
  try {
    guard();
    if (begin.state !== 'receiving' || begin.next_offset !== 0) throw videoError('invalid_video_reply');
    for (let offset=0; offset<file.bytes;) {
      guard();
      const length = Math.min(file.bytes-offset, 512*1024);
      const data_b64 = await read(offset,length);
      guard();
      const ack = await rpc('append', {video_id,offset,data_b64});
      guard();
      offset += length;
      if (ack.video_id !== video_id || ack.next_offset !== offset) throw videoError('invalid_video_reply');
      progress(Math.floor(100*offset/file.bytes));
    }
    let result = await rpc('finish',{video_id});
    if (result.video_id !== video_id || result.state !== 'preparing') throw videoError('invalid_video_reply');
    const deadline = Date.now() + 900_000;
    guard();
    while (result.state === 'preparing' && result.video_id === video_id && Date.now() < deadline) {
      result = await rpc('get',{video_id});
      guard();
      if (result.state === 'preparing') {
        await new Promise(resolve => setTimeout(resolve,1000));
        guard();
      }
    }
    const candidate = result.video as (ChatVideo & {stored?:boolean}) | undefined;
    const video = candidate?.stored === true && chatVideoAttachment(candidate);
    if (result.video_id !== video_id || result.state !== 'ready' || !video || video.upload_id !== video_id)
      throw videoError(typeof result.error_code === 'string' ? result.error_code : 'invalid_video_reply');
    return video;
  } catch (error) {
    cancel();
    throw error;
  } finally { signal?.removeEventListener('abort',cancel); }
}
