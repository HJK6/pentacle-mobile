import { uuid } from 'expo-modules-core';
import { ASSISTANT_STREAM_ID } from './assistantIdentity';
import { inspectVoiceAudio, runVoiceUpload } from './voiceUpload';
import { runVoiceUploadTranscribe, voiceTranscribeFailureMessage, isEmptyTranscript, NOTHING_RECOGNIZED_MESSAGE, type VoiceUnitIO } from './voiceSendUnit';
import { voiceScopeHash, type VoiceTakeManifest } from './voiceTakeStore';
import type { RecordingEngine, VoicePermission } from './voiceRecording';

// Speech to text for design and report reviews. It records, uploads and transcribes
// with the same pieces chat voice uses (runVoiceUpload, transcribeBlob) and returns the words.
// It never enqueues the take for delivery: nothing reaches a chat and no question is answered.

export type DictationEngine = Pick<RecordingEngine, 'requestPermission' | 'start' | 'stop' | 'discard' | 'poll'> & { readonly mime: string };

export type DictationSeams = {
  engine(): DictationEngine;
  // The connection a take is scoped to, and the chat origin the operation names.
  context(): { serverIdentity: string; credentialId: string; origin: { streamId: string; generation: string; label: string } };
  recorderBusy(): boolean;
  inspect: typeof inspectVoiceAudio;
  upload: typeof runVoiceUpload;
  transcribe: VoiceUnitIO['transcribe'];
  now(): number;
  uuid(): string;
};

export type DictationFailure = Error & { code?: string };
export const dictationMessage = (error: unknown) => {
  if (error instanceof Error && error.message === 'microphone_permission_denied') return 'Microphone access is off. Enable it in Settings to dictate.';
  if (error instanceof Error && error.message === 'a_recording_is_already_active') return 'A recording is already active.';
  if ((error as { code?: string } | null)?.code === 'nothing_recognized') return NOTHING_RECOGNIZED_MESSAGE;
  return voiceTranscribeFailureMessage(error);
};

export class Dictation {
  private startedAt = 0;
  private epoch = 0;
  private live = false;
  private pending: number | null = null;
  constructor(private seams: DictationSeams) {}

  get listening() { return this.live; }
  elapsedMs() { return this.live ? Math.max(0, this.seams.now() - this.startedAt) : 0; }

  poll() { return this.seams.engine().poll(); }

  async start(): Promise<void> {
    if (this.live) return;
    if (this.seams.recorderBusy()) throw new Error('a_recording_is_already_active');
    const engine = this.seams.engine();
    const epoch = ++this.epoch;
    const permission: VoicePermission = await engine.requestPermission();
    this.guard(epoch);
    if (permission !== 'granted') throw new Error('microphone_permission_denied');
    this.seams.context();
    try {
      await engine.start(() => this.epoch === epoch);
      this.guard(epoch);
    } catch (failure) {
      // A cancel while the recorder was still starting leaves its take held: let it go, unless a newer take owns the engine now.
      if (this.epoch !== epoch && !this.live && this.pending === null) await engine.discard().catch(() => undefined);
      throw failure;
    }
    this.live = true;
    this.startedAt = this.seams.now();
  }

  // Stops the recording and resolves with the transcript, or rejects. A cancel in between
  // rejects with voice_cancelled and the words are dropped.
  async stop(): Promise<string> {
    return (await this.stopWithDuration()).text;
  }

  async stopWithDuration() {
    if (!this.live) throw new Error('no_active_recording');
    const epoch = this.epoch;
    const engine = this.seams.engine();
    this.live = false;
    this.pending = epoch;
    try {
      const finished = await engine.stop();
      this.guard(epoch);
      const context = this.seams.context();
      const audio = await this.seams.inspect(finished.uri);
      this.guard(epoch);
      const recordingId = this.seams.uuid();
      const manifest: VoiceTakeManifest = {
        version: 1,
        scopeHash: voiceScopeHash({ serverIdentity: context.serverIdentity, credentialId: context.credentialId }),
        recordingId,
        createdAt: this.seams.now(),
        sendRequestedAt: this.seams.now(),
        epoch,
        storage: 'finalized',
        origin: context.origin,
        draft: { textPrefix: '', images: [] },
        operation: {
          version: 1,
          operation_id: recordingId,
          origin_stream_id: context.origin.streamId,
          origin_generation: context.origin.generation,
          operation_kind: 'voice_chat',
          client_build: 'question-dictation',
        },
        capturedAudioMs: finished.durationMs,
        levels: [],
        audio: { path: finished.uri, mime: engine.mime as 'audio/mp4', bytes: audio.bytes, sha256: audio.sha256, uploadId: this.seams.uuid() },
        delivery: { phase: 'uploading', retryCount: 0, retryAt: null },
        sequence: 1,
      };
      // A one-take store: the same acknowledged-upload contract, never persisted, never queued.
      const store = {
        get: (id: string) => (id === recordingId ? manifest : undefined),
        isCurrent: (id: string, at: number) => id === recordingId && at === epoch && this.epoch === epoch,
        audioUri: () => finished.uri,
        checkpointUpload: async (_id: string, progress: NonNullable<VoiceTakeManifest['upload']>) => { manifest.upload = progress; return manifest; },
      };
      const result = await runVoiceUploadTranscribe({
        recording: { uri: finished.uri, mime: engine.mime, durationS: Math.round(finished.durationMs / 1000), bytes: audio.bytes },
        take: manifest,
        store,
        tags: { stream_id: context.origin.streamId, recording_id: recordingId },
        io: { upload: this.seams.upload, transcribe: this.seams.transcribe },
        isCancelled: () => this.epoch !== epoch,
      });
      this.guard(epoch);
      if (isEmptyTranscript(result.transcript)) throw Object.assign(new Error(NOTHING_RECOGNIZED_MESSAGE), { code: 'nothing_recognized' });
      return {text: result.transcript.text.trim(), duration_s: finished.durationMs / 1000};
    } finally {
      if (this.pending === epoch) this.pending = null;
      // The engine is shared: once a cancel or a newer take has moved the epoch on, whatever it holds is
      // not this take's, so only a take still current discards the recording on its way out.
      if (this.epoch === epoch) void engine.discard().catch(() => undefined);
    }
  }

  // Cancel: stop listening and make a transcript still on its way arrive nowhere. A take still being
  // transcribed is discarded here, since its own cleanup will see it was cancelled and leave the engine alone.
  async cancel(): Promise<void> {
    this.epoch += 1;
    const owned = this.live || this.pending !== null;
    this.live = false;
    this.pending = null;
    if (owned) await this.seams.engine().discard().catch(() => undefined);
  }

  private guard(epoch: number) {
    if (this.epoch !== epoch) throw Object.assign(new Error('voice_cancelled'), { code: 'voice_cancelled' });
  }
}

let production: Dictation | null = null;

// The app's dictation, wired to the native capture engine, the live connection and chat voice's upload.
export function productionDictation(): Dictation {
  if (production) return production;
  const { NativeCaptureEngine, voiceRecorder } = require('./voiceRecordingEngine') as typeof import('./voiceRecordingEngine');
  const stream = require('./pentacleStream') as typeof import('./pentacleStream');
  const identity = require('./assistantIdentity') as typeof import('./assistantIdentity');
  let engine: DictationEngine | null = null;
  production = new Dictation({
    engine: () => (engine ??= new NativeCaptureEngine()),
    context: () => {
      const transport = stream.voiceTransportSnapshot();
      const origin = transport.origins.find((row) => row.stream_id === ASSISTANT_STREAM_ID);
      if (!transport.credentialId || transport.authNeeded || !transport.serverIdentity) throw new Error('auth_needed');
      if (!origin?.session_generation || stream.voiceOriginStatus(ASSISTANT_STREAM_ID, origin.session_generation) !== 'available') {
        throw new Error('The assistant chat is not ready for recording. Check your connection and sign-in.');
      }
      return {
        serverIdentity: transport.serverIdentity,
        credentialId: transport.credentialId,
        origin: {
          streamId: ASSISTANT_STREAM_ID,
          generation: origin.session_generation,
          label: identity.selectAssistantIdentity(stream.getPentacleStreamState()).name,
        },
      };
    },
    recorderBusy: () => voiceRecorder.isActive(),
    inspect: inspectVoiceAudio,
    upload: runVoiceUpload,
    transcribe: stream.transcribeBlob,
    now: () => Date.now(),
    uuid: () => uuid.v4(),
  });
  return production;
}
