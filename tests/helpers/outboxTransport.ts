// Lost voice send frame recovery (spec_pentacle_mobile__voice_checking_delivery_stuck_recovery_2026_10).
// native file/UUID access and the external socket are synthetic boundaries.
import type { VoiceAnswersItem } from '../../src/components/questions/voice/voiceAnswersBinding';

export const mockDisk = new Map<string, Buffer>();
const mockDirectories = new Set<string>();
let mockUuidCounter = 0;
jest.mock('expo-notifications', () => ({}));
jest.mock('../../src/config/pentacle', () => ({
  getDefaultPentacleWsUrl: () => 'ws://default.example/ws',
}));
jest.mock('expo-modules-core', () => ({
  ...jest.requireActual('expo-modules-core'),
  uuid: {
    v4: () => `123e4567-e89b-42d3-a456-${String(++mockUuidCounter).padStart(12, '0')}`,
  },
}));
jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///documents/',
  cacheDirectory: 'file:///cache/',
  EncodingType: { Base64: 'base64' },
  getInfoAsync: jest.fn(async (uri: string) => ({
    exists: mockDisk.has(uri) || mockDirectories.has(uri) || mockDirectories.has(`${uri}/`),
    size: mockDisk.get(uri)?.length ?? 0,
    isDirectory: mockDirectories.has(uri) || mockDirectories.has(`${uri}/`),
  })),
  readDirectoryAsync: jest.fn(async (uri: string) => [
    ...new Set(
      [...mockDisk.keys(), ...mockDirectories]
        .filter((key) => key.startsWith(uri) && key !== uri)
        .map((key) => key.slice(uri.length).split('/')[0]),
    ),
  ]),
  makeDirectoryAsync: jest.fn(async (uri: string) => {
    for (let i = 8; i < uri.length; i++)
      if (uri[i] === '/') mockDirectories.add(uri.slice(0, i + 1));
    mockDirectories.add(uri);
  }),
  readAsStringAsync: jest.fn(
    async (uri: string, options?: { encoding?: string; position?: number; length?: number }) => {
      const bytes = mockDisk.get(uri);
      if (!bytes) throw Error('ENOENT');
      const start = options?.position ?? 0;
      return bytes
        .subarray(start, options?.length === undefined ? undefined : start + options.length)
        .toString(options?.encoding === 'base64' ? 'base64' : 'utf8');
    },
  ),
  writeAsStringAsync: jest.fn(async (uri: string, text: string) => {
    mockDisk.set(uri, Buffer.from(text));
  }),
  moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
    const bytes = mockDisk.get(from);
    if (!bytes) throw Error('ENOENT');
    mockDisk.set(to, bytes);
    mockDisk.delete(from);
  }),
  copyAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
    const bytes = mockDisk.get(from);
    if (!bytes) throw Error('ENOENT');
    mockDisk.set(to, Buffer.from(bytes));
  }),
  deleteAsync: jest.fn(async (uri: string) => {
    const prefix = uri.endsWith('/') ? uri : `${uri}/`;
    for (const key of mockDisk.keys())
      if (key === uri || key.startsWith(prefix)) mockDisk.delete(key);
    for (const key of mockDirectories)
      if (key === uri || key.startsWith(prefix)) mockDirectories.delete(key);
  }),
  getFreeDiskStorageAsync: jest.fn(async () => 1024 * 1024 * 1024),
}));

function digest(bytes: Buffer) {
  return require('crypto').createHash('sha256').update(bytes).digest('hex') as string;
}
function audioBytes(seconds: number) {
  // Structurally valid synthetic PCM WAV, not native acoustic/device evidence.
  const dataBytes = seconds * 8000 * 2;
  const bytes = Buffer.alloc(44 + dataBytes);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(dataBytes, 40);
  bytes.fill(7, 44);
  return bytes;
}
export class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];
  static uploads = new Map<
    string,
    { bytes: Buffer; sha: string; total: number; complete: boolean }
  >();
  readyState = MockWebSocket.CONNECTING;
  sent: Record<string, any>[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  beforeTranscript?: () => void;
  transcript = 'spoken detail';
  serverSend = false;
  holdImageUploads = false;
  holdAudioChunks = false;
  outboundState = 'pending';
  outboundCode = '';
  outboundDisplayText?: string;
  holdAnswers = false;
  answerError = '';
  commits: string[] = [];
  transcribeErrors: string[] = [];
  receiptState: 'unknown' | 'accepted' | 'not_landed' | 'landed' = 'unknown';
  receiptReason = '';
  constructor(public url: string) {
    MockWebSocket.instances.push(this);
  }
  send(raw: string) {
    const frame = JSON.parse(raw);
    this.sent.push(frame);
    void Promise.resolve().then(() => {
      if (this.readyState !== MockWebSocket.OPEN) return;
      const request_id = frame.request_id;
      if (frame.type === 'outbound.commit') {
        this.commits.push(frame.voice_operation.operation_id);
        this.message({
          type: 'outbound.commit.ok',
          request_id,
          server_send: true,
        });
      }
      if (frame.type === 'outbound.get')
        this.message({
          type: 'outbound.get.ok',
          request_id,
          state: this.outboundState,
          ...(this.outboundDisplayText === undefined ? {} : { display_text: this.outboundDisplayText }),
          milestones: {
            ...(this.outboundCode ? { server_finish_failed_code: this.outboundCode } : {}),
            ...(['committed', 'proved'].includes(this.outboundState)
              ? { send_committed: 'synthetic-time' }
              : {}),
          },
        });
      if (frame.type === 'outbound.cancel')
        this.message({
          type: 'outbound.cancel.ok',
          request_id,
          state: this.outboundState,
        });
      if (frame.type === 'prompt.answer' && !this.holdAnswers)
        this.message({
          type: this.answerError ? 'prompt.answer.error' : 'prompt.answer.ok',
          request_id,
          ...(this.answerError ? { ok: false, error_code: this.answerError, error: this.answerError } : {}),
        });
      if (frame.type === 'question.dismiss')
        this.message({ type: 'question.dismiss.ok', request_id });
      if (frame.type === 'upload_blob_init') {
        if (frame.protocol !== 2 && this.holdImageUploads) return;
        if (frame.protocol !== 2) {
          this.message({ type: 'upload_blob.init.ok', request_id });
          return;
        }
        const prior = MockWebSocket.uploads.get(frame.upload_id);
        if (prior) {
          expect(prior.sha).toBe(frame.sha256);
          expect(prior.total).toBe(frame.total_bytes);
        }
        const upload = prior ?? {
          bytes: Buffer.alloc(0),
          sha: frame.sha256,
          total: frame.total_bytes,
          complete: false,
        };
        MockWebSocket.uploads.set(frame.upload_id, upload);
        this.message({
          type: 'upload_blob.init.ok',
          request_id,
          protocol: 2,
          upload_id: frame.upload_id,
          next_offset: upload.bytes.length,
          complete: upload.complete,
          ...(this.serverSend && frame.send_mandate ? { server_send: true } : {}),
          ...(upload.complete ? { blob_sha: upload.sha } : {}),
        });
      }
      if (frame.type === 'upload_blob_chunk') {
        if (frame.protocol === 2 && this.holdAudioChunks) return;
        const bytes = Buffer.from(frame.data_b64, 'base64');
        if (frame.protocol !== 2) {
          if (frame.final)
            this.message({
              type: 'upload_blob.ok',
              request_id,
              blob_sha: digest(bytes),
            });
          return;
        }
        const upload = MockWebSocket.uploads.get(frame.upload_id)!;
        expect(frame.offset).toBe(upload.bytes.length);
        expect(bytes.length).toBeLessThanOrEqual(65536);
        expect(frame.chunk_sha256).toBe(digest(bytes));
        upload.bytes = Buffer.concat([upload.bytes, bytes]);
        if (frame.final) {
          expect(upload.bytes.length).toBe(upload.total);
          expect(digest(upload.bytes)).toBe(upload.sha);
          upload.complete = true;
        }
        this.message({
          type: 'upload_blob.ok',
          request_id,
          protocol: 2,
          upload_id: frame.upload_id,
          next_offset: upload.bytes.length,
          complete: upload.complete,
          ...(upload.complete ? { blob_sha: upload.sha } : {}),
        });
      }
      if (frame.type === 'transcribe_blob') {
        this.beforeTranscript?.();
        const error = this.transcribeErrors.shift();
        this.message(
          error
            ? { type: 'transcribe_blob.error', request_id, error_code: error }
            : { type: 'transcribe_blob.ok', request_id, text: this.transcript },
        );
      }
      if (frame.type === 'send.receipt.get')
        this.message({
          type: 'send.receipt.get.ok',
          request_id,
          found: this.receiptState !== 'unknown',
          receipts:
            this.receiptState === 'unknown'
              ? []
              : [
                  {
                    request_id,
                    to_stream_id: frame.to_stream_id,
                    state: this.receiptState,
                    ...(this.receiptReason ? { reason: this.receiptReason } : {}),
                  },
                ],
        });
    });
  }
  open() {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.();
  }
  close() {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  }
  message(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
  frames(type: string) {
    return this.sent.filter((frame) => frame.type === type);
  }
  sends() {
    return this.frames('send');
  }
}
export const originId = 'hosta:assistant';
const otherId = 'hostb:other';
export const generation = 'canonical-generation-1';
export const origin = {
  stream_id: originId,
  host: 'hosta',
  session_name: 'assistant',
  provider: 'codex',
  session_kind: 'assistant_composite',
  online: true,
  session_generation: generation,
};
const other = {
  stream_id: otherId,
  host: 'hostb',
  session_name: 'other',
  provider: 'codex',
  online: true,
  session_generation: 'other-generation-1',
};
export const image = {
  uri: 'file:///picker/photo.jpg',
  fileName: 'photo.jpg',
  mimeType: 'image/jpeg',
  width: 10,
  height: 12,
  bytes: 5,
};
const imageBytes = Buffer.from('image');
const credentialId = '123e4567-e89b-12d3-a456-426614174000';
const envelope =
  'pentacle-auth-v2:' +
  Buffer.from(
    JSON.stringify({
      client_kind: 'pentacle-mobile',
      credential_id: credentialId,
      proof_key: Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64url'),
      version: 2,
    }),
  ).toString('base64url');
export const scope = {
  serverIdentity: 'ws://default.example/ws',
  credentialId,
};
export function authenticate(socket: MockWebSocket) {
  socket.open();
  socket.message({
    type: 'welcome',
    auth: {
      operator: {
        protocol_version: 2,
        scheme: 'hmac-sha256-v2',
        nonce: 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8',
        expires_at: Date.now() / 1000 + 10,
      },
    },
  });
}
export async function flush() {
  for (let i = 0; i < 500; i++) await Promise.resolve();
}
async function until(predicate: () => boolean) {
  for (let i = 0; i < 3000 && !predicate(); i++) await Promise.resolve();
  expect(predicate()).toBe(true);
}
export async function connect(
  sessions: Record<string, unknown>[] = [origin, other],
  serverOwned = false,
  events: Record<string, unknown>[] = [],
  beforeInventory?: (stream: typeof import('../../src/services/pentacleStream')) => Promise<void>,
) {
  jest.resetModules();
  global.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  const stream =
    require('../../src/services/pentacleStream') as typeof import('../../src/services/pentacleStream');
  const { voiceDelivery, retryVoiceMessage } =
    require('../../src/services/voiceDelivery') as typeof import('../../src/services/voiceDelivery');
  const { voiceTakeStore: store } =
    require('../../src/services/voiceTakeStore') as typeof import('../../src/services/voiceTakeStore');
  const binding =
    require('../../src/components/questions/voice/voiceAnswersBinding') as typeof import('../../src/components/questions/voice/voiceAnswersBinding');
  stream.setPentacleAuthToken(envelope);
  const unsubscribe = stream.subscribePentacleStream(jest.fn());
  jest.advanceTimersByTime(0);
  const socket = MockWebSocket.instances.at(-1)!;
  socket.serverSend = serverOwned;
  authenticate(socket);
  if (beforeInventory) await beforeInventory(stream);
  socket.message({
    type: 'snapshot',
    sessions,
    events,
    capabilities: { outbound_commit_v1: serverOwned },
  });
  const immediatelyAfterSnapshot = stream.getPentacleStreamState();
  voiceDelivery.setLifecycle({ foreground: true, unlocked: true });
  await voiceDelivery.initialize();
  expect(stream.voiceTransportSnapshot()).toMatchObject({
    ready: true,
    credentialId,
    inventoryFresh: true,
  });
  const unfocus = stream.registerFocusedPentacleStream(originId);
  return {
    stream,
    voiceDelivery,
    retryVoiceMessage,
    store,
    binding,
    socket,
    immediatelyAfterSnapshot,
    cleanup: () => {
      voiceDelivery.dispose();
      unfocus();
      unsubscribe();
      for (const ws of MockWebSocket.instances) ws.close();
    },
  };
}
type Journey = Awaited<ReturnType<typeof connect>>;
export async function retain(
  journey: Journey,
  options: {
    withImage?: boolean;
    prefix?: { textPrefix: string; revision?: string };
    streamId?: string;
    originGeneration?: string;
    seconds?: number;
    answers?: VoiceAnswersItem[];
    replyToMessageId?: string;
  } = {},
) {
  const sendsBefore = journey.socket.sends().length;
  const streamId = options.streamId ?? originId,
    seconds = options.seconds ?? 3;
  const take = await journey.store.create({
    scope,
    origin: {
      streamId,
      generation:
        options.originGeneration ?? (streamId === otherId ? other.session_generation : generation),
      label: 'Original chat',
    },
    draft: {
      textPrefix: options.withImage ? 'Photo note' : '',
      ...options.prefix,
      images: options.withImage ? [image] : [],
    },
    operationKind: options.answers ? 'voice_answer' : 'voice_chat',
    replyToMessageId: options.replyToMessageId,
  });
  const uri = `file:///cache/${take.recordingId}.wav`;
  mockDisk.set(uri, audioBytes(seconds));
  await journey.voiceDelivery.accept({
    streamId,
    recordingId: take.recordingId,
    uri,
    mime: 'audio/wav',
    durationS: seconds,
    levels: [],
    interrupted: false,
  });
  if (options.answers) {
    journey.binding.registerVoiceAnswersBinding(take.recordingId, options.answers);
  }
  expect(journey.store.get(take.recordingId)).toMatchObject({
    storage: 'finalized',
    sendRequestedAt: null,
  });
  expect(journey.socket.sends()).toHaveLength(sendsBefore);
  return journey.store.get(take.recordingId)!;
}
function land(socket: MockWebSocket, frame: Record<string, any>, streamId = originId) {
  socket.message({
    type: 'send.result',
    request_id: frame.request_id,
    to_stream_id: streamId,
    delivery: 'landed',
  });
}
beforeEach(() => {
  jest.useFakeTimers();
  mockDisk.clear();
  mockDirectories.clear();
  mockUuidCounter = 0;
  MockWebSocket.instances = [];
  MockWebSocket.uploads.clear();
  mockDisk.set(image.uri, imageBytes);
  delete process.env.EXPO_PUBLIC_HARNESS;
  delete process.env.EXPO_PUBLIC_HARNESS_FORCE_WS_RECONNECT;
});

afterEach(() => {
  jest.useRealTimers();
  jest.resetModules();
});
